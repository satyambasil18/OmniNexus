import { Type } from '@google/genai';
import type { DatabaseSync } from 'node:sqlite';
import { detectLanguageFromText } from '../config/languages.ts';
import { logAudit } from './audit.ts';
import { inferApplianceContext, isUnknownBrand } from './catalogue.ts';
import { gemini, generateGroundedWebAnswer, generateJson } from './gemini.ts';
import { detectSafetyRisk, lookupManual } from './triageEngine.ts';

/**
 * Hybrid retrieval over brand-specific manuals:
 *  1. detect brand + appliance from the question (or the selected wallet device),
 *  2. restrict candidates to that brand's documents (FixNexus universal guide for unknown brands),
 *  3. BM25-style keyword scoring with Hinglish synonym expansion,
 *  4. Gemini writes the grounded answer with inline citations; deterministic synthesis if Gemini is unavailable.
 */

export interface RagCitation {
  chunkId: string;
  docId: string;
  brand: string;
  title: string;
  page: number;
  clauseId: string;
  domainKind: 'DEVICE' | 'APPLICATION';
  applianceType: string;
  quote: string;
  score: number;
}

export interface RagResponse {
  query: string;
  answer: string;
  language: string;
  detected: { brand: string; applianceType: string; brandSpecific: boolean };
  domainDetected: 'DEVICE' | 'APPLICATION' | 'MIXED';
  recommendedAction: 'SELF_FIX' | 'DISPATCH' | 'ESCALATE_TO_HUMAN' | 'CLARIFY';
  steps: string[];
  citations: RagCitation[];
  matchedErrorCode: { code: string; meaning: string; selfFixable: boolean; safetyCritical: boolean; estRepairMins: number; tatHours: number } | null;
  partStock: { sku: string; partName: string; stockQty: number; stockStatus: string; warehouseCity: string; unitPriceInr: number } | null;
  followUps: string[];
  webSources?: Array<{ title: string; uri: string }>;
  mode: 'HYBRID_RAG' | 'GEMINI_RAG' | 'GOOGLE_GROUNDED' | 'LOCAL_RAG';
  latencyMs: number;
}

const chunkEmbedCache = new Map<string, number[]>();

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

async function embedText(text: string): Promise<number[] | null> {
  const ai = gemini();
  if (!ai) return null;
  try {
    const res = await ai.models.embedContent({ model: 'text-embedding-004', contents: text.slice(0, 1200) });
    const vals = (res as { embeddings?: Array<{ values?: number[] }>; embedding?: { values?: number[] } }).embeddings?.[0]?.values
      ?? (res as { embedding?: { values?: number[] } }).embedding?.values;
    return Array.isArray(vals) && vals.length ? vals : null;
  } catch {
    return null;
  }
}

const SYNONYMS: Array<[RegExp, string[]]> = [
  [/thanda|cool|garam hawa|warm air|not cooling/i, ['cooling', 'cool', 'thermistor', 'gas', 'filter', 'e1']],
  [/paani|water|drain|tapak|leak|drip/i, ['drain', 'water', 'pump', 'leak', 'drip', 'oe']],
  [/hil|shake|vibrat|awaz|noise|sound/i, ['vibration', 'noise', 'unbalanced', 'mounting']],
  [/wifi|wi-fi|internet|net nahi|offline|connect|app|pair/i, ['wifi', 'offline', 'app', 'pairing', 'firmware', 'internet']],
  [/print|spooler|paper|jam|ink/i, ['printer', 'jam', 'ink', 'spooler', 'offline']],
  [/blink|flash|led|light|lal|green|red/i, ['led', 'blink', 'flash', 'indicator', 'light']],
  [/jal|burn|smoke|dhua|spark|shock|current|gas leak|aag/i, ['safety', 'burning', 'smoke', 'sparks', 'shock']],
  [/garam nahi|heat|cold water|thanda paani/i, ['heating', 'thermostat', 'element', 'hot']],
  [/hang|slow|boot|start nahi|band|dead|no power|chalu nahi/i, ['power', 'boot', 'dead', 'no power', 'reset']],
  [/battery|charge|charging/i, ['battery', 'charging', 'charge']],
  [/remote/i, ['remote', 'ir', 'pair']],
  [/warranty|guarantee|claim/i, ['warranty', 'coverage', 'claim', 'invoice']],
  [/login|password|account|update/i, ['login', 'account', 'firmware', 'update']],
];

const STOP = new Set(['the', 'is', 'my', 'and', 'not', 'nahi', 'hai', 'kar', 'raha', 'rahi', 'mera', 'meri', 'what', 'how', 'why', 'with', 'for', 'this', 'that', 'from', 'are', 'was', 'kya', 'kaise', 'please', 'help']);

function expandTerms(query: string): string[] {
  const base = query.toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w));
  const extra: string[] = [];
  for (const [rx, words] of SYNONYMS) if (rx.test(query)) extra.push(...words);
  return Array.from(new Set([...base, ...extra]));
}

const ANSWER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    recommended_action: { type: Type.STRING, enum: ['SELF_FIX', 'DISPATCH', 'ESCALATE_TO_HUMAN', 'CLARIFY'] },
    steps: { type: Type.ARRAY, items: { type: Type.STRING } },
    follow_ups: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['answer', 'recommended_action', 'steps'],
};

export async function runRag(
  db: DatabaseSync,
  input: { query: string; applianceType?: string; brand?: string; orderId?: string; language?: string; sessionId?: string; actor?: string }
): Promise<RagResponse> {
  const t0 = performance.now();
  let brandHint = input.brand;
  let typeHint = input.applianceType;
  if (input.orderId) {
    const o = db.prepare('SELECT brand, appliance_type FROM orders WHERE order_id = ?').get(input.orderId) as { brand: string; appliance_type: string } | undefined;
    if (o) {
      brandHint = brandHint || o.brand;
      typeHint = typeHint || o.appliance_type;
    }
  }
  const ctx = inferApplianceContext(db, input.query, brandHint, typeHint);
  const unknown = ctx.brand ? isUnknownBrand(db, ctx.brand) : false;
  const language = input.language && input.language !== 'Auto' ? input.language : detectLanguageFromText(input.query);
  const terms = expandTerms(input.query);

  // Candidate pool: the brand's own docs first. Never mix in another brand's manual.
  let pool: Array<Record<string, unknown>> = [];
  let brandSpecific = false;
  if (ctx.brand && !unknown) {
    pool = db.prepare(`SELECT * FROM manual_chunks WHERE brand = ? ${ctx.applianceType ? 'AND appliance_type = ?' : ''}`).all(...(ctx.applianceType ? [ctx.brand, ctx.applianceType] : [ctx.brand])) as Array<Record<string, unknown>>;
    brandSpecific = pool.length > 0;
  }
  if (!pool.length && ctx.applianceType) pool = db.prepare(`SELECT * FROM manual_chunks WHERE brand = 'FixNexus Universal' AND appliance_type = ?`).all(ctx.applianceType) as Array<Record<string, unknown>>;
  if (!pool.length) pool = db.prepare(`SELECT * FROM manual_chunks WHERE brand = 'FixNexus Universal'`).all() as Array<Record<string, unknown>>;

  const appIntent = /\b(app|application|login|firmware|ota|update|pair|pairing|sync|offline|account|password)\b/i.test(input.query);
  const bm25 = pool
    .map((c) => {
      const tags = String(c.tags);
      const hay = `${c.title} ${c.content}`.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (tags.includes(term)) score += 4;
        else if (hay.includes(term)) score += 2;
      }
      if (appIntent && c.domain_kind === 'APPLICATION') score += 6;
      if (!appIntent && c.domain_kind === 'DEVICE' && String(c.section) === 'Error codes') score += 1;
      return { row: c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 16);

  // Hybrid retrieval: re-rank top keyword candidates with Gemini embedding cosine similarity when online.
  let hybridUsed = false;
  if (bm25.length > 1 && gemini()) {
    const qVec = await embedText(`${ctx.brand || ''} ${ctx.applianceType || ''} ${input.query}`);
    if (qVec) {
      await Promise.all(
        bm25.slice(0, 8).map(async (item) => {
          const cid = String(item.row.chunk_id);
          let cVec = chunkEmbedCache.get(cid);
          if (!cVec) {
            const emb = await embedText(`${item.row.brand} ${item.row.appliance_type} ${item.row.title} ${String(item.row.content).slice(0, 400)}`);
            if (emb) {
              if (chunkEmbedCache.size > 1000) chunkEmbedCache.clear();
              chunkEmbedCache.set(cid, emb);
              cVec = emb;
            }
          }
          if (cVec) {
            item.score = Number((item.score + cosineSim(qVec, cVec) * 10).toFixed(2));
            hybridUsed = true;
          }
        })
      );
      bm25.sort((a, b) => b.score - a.score);
    }
  }
  const scored = bm25.slice(0, 5);

  const citations: RagCitation[] = scored.map(({ row, score }) => ({
    chunkId: String(row.chunk_id), docId: String(row.doc_id), brand: String(row.brand), title: String(row.title), page: Number(row.page), clauseId: String(row.clause_id),
    domainKind: row.domain_kind as 'DEVICE' | 'APPLICATION', applianceType: String(row.appliance_type), quote: String(row.content).replace(/Synthetic demo content.*$/, '').slice(0, 260), score,
  }));

  const manual = ctx.applianceType ? lookupManual(db, { appliance_type: ctx.applianceType, brand: ctx.brand, symptom: input.query, error_code: findErrorCode(db, input.query, ctx.applianceType, ctx.brand) }) : null;
  const safety = detectSafetyRisk(input.query) || Boolean(manual?.safety_critical);
  const needsClarify = !ctx.applianceType;
  const part = manual?.part_stock as Record<string, unknown> | null | undefined;
  const partStock = part ? { sku: String(part.sku), partName: String(part.part_name), stockQty: Number(part.stock_qty), stockStatus: String(part.stock_status), warehouseCity: String(part.warehouse_city), unitPriceInr: Number(part.unit_price_inr) } : null;
  const defaultAction: RagResponse['recommendedAction'] = safety ? 'ESCALATE_TO_HUMAN' : needsClarify ? 'CLARIFY' : manual?.found && manual.self_fixable ? 'SELF_FIX' : 'DISPATCH';
  const appVotes = citations.filter((c) => c.domainKind === 'APPLICATION').length;
  const domainDetected: RagResponse['domainDetected'] = citations.length && appVotes === citations.length ? 'APPLICATION' : appVotes ? 'MIXED' : 'DEVICE';

  let answer = '';
  let steps = manual?.steps ?? [];
  let action = defaultAction;
  let followUps: string[] = [];
  let webSources: Array<{ title: string; uri: string }> | undefined;
  let mode: RagResponse['mode'] = 'LOCAL_RAG';

  if (citations.length && !needsClarify) {
    const res = await generateJson<{ answer: string; recommended_action: RagResponse['recommendedAction']; steps: string[]; follow_ups?: string[] }>({
      prompt: `Customer question (${language}): "${input.query}"
Device: ${ctx.brand || 'unknown brand'} ${ctx.applianceType}.
Retrieved manual excerpts (ONLY use these):
${citations.map((c) => `[Manual: ${c.docId}, p.${c.page}, clause ${c.clauseId}] ${c.quote}`).join('\n')}
${manual?.found ? `Matched fault: ${manual.error_code} - ${manual.meaning}. self_fixable=${manual.self_fixable}, safety_critical=${manual.safety_critical}. Steps: ${manual.steps.join(' | ')}` : ''}
${partStock ? `Probable part ${partStock.partName} (${partStock.sku}) stock ${partStock.stockQty} ${partStock.stockStatus} in ${partStock.warehouseCity}.` : ''}

Rules: answer in ${language} (match the customer's style; Hinglish stays Hinglish). 2-4 sentences, cite inline as [Manual: DOC, p.X, clause Y].
Never cite a document that is not listed. If safety risk, recommended_action=ESCALATE_TO_HUMAN and only give power-isolation advice.
Steps: short numbered actions in ${language}. follow_ups: 2 short suggested next questions.`,
      schema: ANSWER_SCHEMA,
      timeoutMs: 9000,
    });
    if (res.ok && res.data?.answer) {
      answer = res.data.answer;
      action = safety ? 'ESCALATE_TO_HUMAN' : res.data.recommended_action || defaultAction;
      if (res.data.steps?.length && !safety) steps = res.data.steps;
      followUps = res.data.follow_ups || [];
      mode = hybridUsed ? 'HYBRID_RAG' : 'GEMINI_RAG';
    }
  }
  const manualDidNotAnswer = !answer || /do not contain|not covered in|not mentioned in|no information.*manual|does not explain/i.test(answer);
  if (!safety && manualDidNotAnswer && (citations.length === 0 || !manual?.found || /do not contain|not covered in|not mentioned in|no information.*manual|does not explain/i.test(answer))) {
    const web = await generateGroundedWebAnswer({
      prompt: `Answer this customer question in ${language} (2-4 concise sentences, helpful and accurate, grounded in Google Search results). Question: "${input.query}"${ctx.brand || ctx.applianceType ? ` (Context device: ${ctx.brand || ''} ${ctx.applianceType || ''})` : ''}. Do NOT invent FixNexus prices, warranty dates, or manual clause numbers.`,
      timeoutMs: 9000,
    });
    if (web.ok && web.data?.answer) {
      answer = web.data.answer;
      webSources = web.data.sources;
      mode = 'GOOGLE_GROUNDED';
      action = 'CLARIFY';
      steps = [];
      followUps = ctx.applianceType ? ['Book a technician', 'Talk to a support agent'] : [];
    }
  }

  if (!answer) {
    const top = citations[0];
    const cite = top ? `[Manual: ${top.docId}, p.${top.page}, clause ${top.clauseId}]` : manual?.citation || '';
    if (needsClarify) {
      answer = 'Which appliance is this about, and which brand? You can also pick a device from your wallet so I can open the right manual.';
      steps = [];
    } else if (safety) {
      answer = `Safety first: switch off the main power (MCB) from a safe distance and keep away from the appliance. ${cite} says this needs a certified technician, so I am routing you to a human specialist.`;
      steps = ['Switch off the wall socket or main MCB from a safe distance.', 'Do not touch or open the appliance.', 'Wait for the FixNexus specialist to call you.'];
    } else if (manual?.found && manual.self_fixable) {
      answer = `${ctx.brand ? `${ctx.brand} ` : ''}${ctx.applianceType}: ${manual.error_code} means ${manual.meaning}. You can try these safe steps first ${manual.citation}.`;
    } else if (manual?.found) {
      answer = `${ctx.brand ? `${ctx.brand} ` : ''}${ctx.applianceType}: this looks like ${manual.meaning} (${manual.error_code}) ${manual.citation}. A technician visit is recommended${partStock ? `; the likely part ${partStock.partName} is ${partStock.stockStatus.replace('_', ' ').toLowerCase()}` : ''}.`;
    } else {
      answer = `${top?.quote || 'I could not find an exact match in the manual.'} ${cite}`.trim();
    }
    followUps = needsClarify ? [] : ['Book a technician', 'Talk to a support agent'];
  }

  logAudit(db, { sessionId: input.sessionId ?? null, actor: input.actor || 'AI', eventType: 'RAG_ANSWER', action: `"${input.query.slice(0, 70)}" -> ${ctx.brand || '?'} ${ctx.applianceType || '?'} ${action} (${mode})`, durationMs: Math.round(performance.now() - t0) });

  return {
    query: input.query,
    answer,
    language,
    detected: { brand: ctx.brand, applianceType: ctx.applianceType, brandSpecific },
    domainDetected,
    recommendedAction: action,
    steps,
    citations,
    matchedErrorCode: manual?.found ? { code: manual.error_code!, meaning: manual.meaning!, selfFixable: manual.self_fixable, safetyCritical: manual.safety_critical, estRepairMins: manual.est_repair_mins, tatHours: manual.tat_hours } : null,
    partStock,
    followUps,
    ...(webSources?.length ? { webSources } : {}),
    mode,
    latencyMs: Math.round(performance.now() - t0),
  };
}

/**
 * Picks the error code the user typed. Letter-only codes like OE, IE, UE or dE have no digit, so we also
 * accept any short token that is a real code for this device type (and brand, when known) in the catalogue.
 */
export function findErrorCode(db: DatabaseSync, query: string, applianceType: string, brand?: string | null): string | undefined {
  const tokens = Array.from(new Set((query.match(/\b[A-Za-z0-9][A-Za-z0-9-]{0,9}\b/g) ?? []).filter((x) => x.length >= 2 && /[A-Z]/.test(x) && (/\d/.test(x) || x === x.toUpperCase() || /^[a-z][A-Z]$/.test(x)))));
  for (const tok of tokens) {
    const row = db.prepare(`SELECT code FROM error_codes WHERE appliance_type = ? AND UPPER(code) = UPPER(?) ${brand ? 'AND (LOWER(brand) = LOWER(?) OR brand = \'FixNexus Universal\')' : ''} LIMIT 1`).get(...(brand ? [applianceType, tok, brand] : [applianceType, tok])) as { code: string } | undefined;
    if (row) return row.code;
  }
  return (query.match(/\b([A-Z]{1,4}-?\d{1,3}[A-Z]?|[A-Z]{2,}-[A-Z0-9-]{2,})\b/) || [])[1];
}
