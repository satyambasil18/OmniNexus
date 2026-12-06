import { registrationForOrder } from './deviceRegistration.ts';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, toIstIso } from '../config.ts';
import { brandMultiplier, cleanField, inferApplianceContext, isUnknownBrand, typeRow } from './catalogue.ts';

/**
 * Deterministic decision engine. Gemini proposes, this code decides: prices, warranty,
 * triage outcome, technician ranking and slot booking never come from the LLM.
 */

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
}

export function ensureSession(db: DatabaseSync, sessionId: string, customerId: string, channel = 'VOICE'): void {
  const exists = db.prepare('SELECT session_id FROM triage_sessions WHERE session_id = ?').get(sessionId);
  if (exists) return;
  const cust = db.prepare('SELECT preferred_language FROM customers WHERE customer_id = ?').get(customerId) as { preferred_language: string } | undefined;
  const now = toIstIso();
  db.prepare(
    `INSERT INTO triage_sessions (session_id, customer_id, channel, customer_language, tech_language, created_at, updated_at)
     VALUES (?, ?, ?, 'Auto', ?, ?, ?)`
  ).run(sessionId, customerId, channel, cust?.preferred_language && cust.preferred_language !== 'English' ? cust.preferred_language : 'Hindi', now, now);
}

export function getSession(db: DatabaseSync, sessionId: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM triage_sessions WHERE session_id = ?').get(sessionId) as Record<string, unknown> | undefined;
}

export function updateSession(db: DatabaseSync, sessionId: string, fields: Record<string, unknown>): void {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`).join(', ');
  db.prepare(`UPDATE triage_sessions SET ${sets}, updated_at = ? WHERE session_id = ?`).run(
    ...keys.map((k) => (fields[k] === null ? null : typeof fields[k] === 'object' ? JSON.stringify(fields[k]) : (fields[k] as string | number))),
    toIstIso(),
    sessionId
  );
}

// ---------------------------------------------------------------- identify
export function identifyAppliance(
  db: DatabaseSync,
  params: { brand?: string; model_number?: string; serial_number?: string; appliance_type?: string; customer_id?: string; order_id?: string }
) {
  const serial = cleanField(params.serial_number);
  const model = cleanField(params.model_number);
  let order: Record<string, unknown> | undefined;
  if (params.order_id) order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(params.order_id) as Record<string, unknown> | undefined;
  if (!order && serial) order = db.prepare('SELECT * FROM orders WHERE UPPER(serial_number) = UPPER(?)').get(serial) as Record<string, unknown> | undefined;
  if (!order && model && params.customer_id)
    order = db.prepare('SELECT * FROM orders WHERE customer_id = ? AND UPPER(model_number) = UPPER(?)').get(params.customer_id, model) as Record<string, unknown> | undefined;
  if (order && params.customer_id && order.customer_id !== params.customer_id) order = undefined; // never expose another customer's device
  if (!order && params.customer_id && (params.brand || params.appliance_type)) {
    const ctx = inferApplianceContext(db, '', params.brand, params.appliance_type);
    if (ctx.brand && ctx.applianceType)
      order = db.prepare('SELECT * FROM orders WHERE customer_id = ? AND LOWER(brand) = LOWER(?) AND appliance_type = ?').get(params.customer_id, ctx.brand, ctx.applianceType) as Record<string, unknown> | undefined;
    else if (ctx.applianceType)
      order = db.prepare('SELECT * FROM orders WHERE customer_id = ? AND appliance_type = ?').get(params.customer_id, ctx.applianceType) as Record<string, unknown> | undefined;
  }

  const ctx = inferApplianceContext(db, '', params.brand || (order?.brand as string), params.appliance_type || (order?.appliance_type as string));
  const effModel = model || (order?.model_number as string) || '';
  const modelRow = effModel ? (db.prepare('SELECT * FROM models WHERE UPPER(model_number) = UPPER(?)').get(effModel) as Record<string, unknown> | undefined) : undefined;
  const brand = (modelRow?.brand as string) || ctx.brand;
  const type = (modelRow?.appliance_type as string) || ctx.applianceType;
  const unknownBrand = brand ? isUnknownBrand(db, brand) : false;

  const base = {
    brand,
    appliance_type: type,
    model_number: effModel || null,
    serial_number: serial || (order?.serial_number as string) || null,
    order_id: (order?.order_id as string) || null,
    owned_by_customer: Boolean(order && order.customer_id === params.customer_id),
    purchase_date: (order?.purchase_date as string) || null,
    mrp_inr: modelRow ? Number(modelRow.mrp_inr) : null,
  };
  if (!brand && !type) return { status: 'not_identified' as const, ...base, authorised_supported: false, note: 'Ask the customer which appliance and brand, or to show the model sticker to the camera.' };
  if (unknownBrand)
    return { status: 'unknown_brand' as const, ...base, authorised_supported: false, note: `${brand} has no authorised service network in our catalogue. FixNexus multi-brand specialists will handle it.` };
  if (modelRow) return { status: 'known' as const, ...base, authorised_supported: true, note: 'Exact model found in the FixNexus catalogue.' };
  return {
    status: 'unknown_model' as const,
    ...base,
    authorised_supported: Boolean(brand),
    note: `${brand || 'Brand'} ${type || ''} is supported, but the exact model was not confirmed. Ask to show the sticker or confirm from the wallet.`,
  };
}

// ---------------------------------------------------------------- manuals
export interface ManualLookup {
  found: boolean;
  brand: string;
  appliance_type: string;
  error_code?: string;
  symptom?: string;
  meaning?: string;
  probable_part_code?: string;
  probable_sku?: string | null;
  part_stock: Record<string, unknown> | null;
  self_fixable: boolean;
  safety_critical: boolean;
  est_repair_mins: number;
  tat_hours: number;
  manual_doc_id?: string;
  manual_page?: number;
  manual_clause_id?: string;
  citation: string;
  steps: string[];
  brand_specific: boolean;
}

const SYMPTOM_HINTS: Array<[RegExp, RegExp, number]> = [
  [/remote|ir|pair|button/, /remote|ir|pair/, 6],
  [/not cool|thanda|warm|garam hawa|cooling/, /cool|warm|e1|gas/, 4],
  [/blink|flash|led|light/, /blink|led|e1|light/, 3],
  [/drain|water|paani|leak|tapak/, /drain|oe|water|leak|drip/, 4],
  [/shake|vibrat|noise|awaz|sound/, /shake|ue|vibrat|noise/, 4],
  [/offline|app|wifi|wi-fi|internet|pair/, /offline|app|wifi|pair|internet/, 4],
  [/no power|dead|not turning on|band|chalu nahi/, /power|dead/, 5],
];

export function lookupManual(db: DatabaseSync, params: { appliance_type?: string; error_code?: string; symptom?: string; brand?: string }): ManualLookup {
  const ctx = inferApplianceContext(db, `${params.symptom || ''} ${params.error_code || ''}`, params.brand, params.appliance_type);
  const type = ctx.applianceType;
  const brand = ctx.brand;
  const code = cleanField(params.error_code).toUpperCase();
  const symptom = cleanField(params.symptom).toLowerCase();

  // 1. Prefer the exact brand's manual, then FixNexus universal knowledge via any brand of the same type.
  const brandRows = brand && type ? (db.prepare('SELECT * FROM error_codes WHERE brand = ? AND appliance_type = ?').all(brand, type) as Array<Record<string, unknown>>) : [];
  // Unknown / unlisted brands fall back to the FixNexus multi-brand field guide (never another brand's manual).
  const typeRows = type ? (db.prepare(`SELECT * FROM error_codes WHERE appliance_type = ? AND brand = 'FixNexus Universal'`).all(type) as Array<Record<string, unknown>>) : [];
  const candidates = brandRows.length ? brandRows : typeRows;
  const brandSpecific = brandRows.length > 0;

  let best: Record<string, unknown> | undefined;
  if (code) best = candidates.find((c) => String(c.code).toUpperCase() === code);
  if (!best && code && !candidates.length) best = db.prepare('SELECT * FROM error_codes WHERE UPPER(code) = ? LIMIT 1').get(code) as Record<string, unknown> | undefined;
  if (!best && symptom) {
    let bestScore = 0;
    const words = symptom.split(/\s+/).filter((w) => w.length > 2);
    for (const c of candidates) {
      const hay = `${c.code} ${c.symptom} ${c.meaning}`.toLowerCase();
      let score = words.reduce((s, w) => s + (hay.includes(w) ? 2 : 0), 0);
      for (const [q, h, bonus] of SYMPTOM_HINTS) if (q.test(symptom) && h.test(hay)) score += bonus;
      if (/burn|spark|smoke|dhua|aag|shock|gas leak|jal/.test(symptom) && Number(c.safety_critical) === 1) score += 12;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
  }

  if (!best) {
    const docId = brandRows[0]?.manual_doc_id || typeRows[0]?.manual_doc_id;
    return {
      found: false,
      brand,
      appliance_type: type,
      part_stock: null,
      self_fixable: false,
      safety_critical: false,
      est_repair_mins: typeRow(db, type)?.avg_repair_mins ?? 45,
      tat_hours: CONFIG.STANDARD_TAT_HOURS,
      citation: docId ? `[Manual: ${docId}, p.5, clause 2.3]` : '[Manual: FNX-GENERAL-2025, p.1, clause 1.0]',
      steps: [],
      brand_specific: brandSpecific,
    };
  }

  const effBrand = String(best.brand);
  const part =
    (db.prepare('SELECT * FROM parts_inventory WHERE sku = ?').get(String(best.probable_sku)) as Record<string, unknown> | undefined) ||
    (db.prepare(`SELECT * FROM parts_inventory WHERE appliance_type = ? AND part_code = ? AND brand = 'FixNexus Universal'`).get(String(best.appliance_type), String(best.probable_part_code)) as Record<string, unknown> | undefined) ||
    null;
  return {
    found: true,
    brand: brandSpecific ? effBrand : brand || effBrand,
    appliance_type: String(best.appliance_type),
    error_code: String(best.code),
    symptom: String(best.symptom),
    meaning: String(best.meaning),
    probable_part_code: String(best.probable_part_code),
    probable_sku: part ? String(part.sku) : null,
    part_stock: part,
    self_fixable: Number(best.self_fixable) === 1,
    safety_critical: Number(best.safety_critical) === 1,
    est_repair_mins: Number(best.est_repair_mins),
    tat_hours: Number(best.tat_hours),
    manual_doc_id: String(best.manual_doc_id),
    manual_page: Number(best.manual_page),
    manual_clause_id: String(best.manual_clause_id),
    citation: `[Manual: ${best.manual_doc_id}, p.${best.manual_page}, clause ${best.manual_clause_id}]`,
    steps: JSON.parse(String(best.steps_json || '[]')) as string[],
    brand_specific: brandSpecific,
  };
}

// ---------------------------------------------------------------- warranty
export function checkWarranty(db: DatabaseSync, params: { serial_number?: string; order_id?: string; brand?: string; appliance_type?: string; physical_or_liquid_damage?: boolean; customer_id?: string }) {
  let order: Record<string, unknown> | undefined;
  if (params.order_id) order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(params.order_id) as Record<string, unknown> | undefined;
  if (!order && params.serial_number) order = db.prepare('SELECT * FROM orders WHERE UPPER(serial_number) = UPPER(?)').get(params.serial_number) as Record<string, unknown> | undefined;
  if (!order && params.customer_id && params.brand && params.appliance_type)
    order = db.prepare('SELECT * FROM orders WHERE customer_id = ? AND LOWER(brand) = LOWER(?) AND appliance_type = ?').get(params.customer_id, params.brand, params.appliance_type) as Record<string, unknown> | undefined;
  // Privacy: never reveal another customer's purchase (price, dates) from a typed or read serial number.
  if (order && params.customer_id && order.customer_id !== params.customer_id) order = undefined;

  const brand = (order?.brand as string) || params.brand || '';
  const type = (order?.appliance_type as string) || params.appliance_type || '';
  const policy =
    (db.prepare('SELECT * FROM warranty_policies WHERE LOWER(brand) = LOWER(?) AND appliance_type = ?').get(brand, type) as Record<string, unknown> | undefined) ||
    (db.prepare(`SELECT * FROM warranty_policies WHERE policy_id = 'GLOBAL-FIXNEXUS'`).get() as Record<string, unknown>);

  if (!order) {
    return {
      status: 'unknown' as const,
      covered: false,
      days_left: 0,
      order_id: null,
      reason: 'No registered invoice or serial found. The customer can add the device with an invoice photo; until then standard pricing applies.',
      clause_id: String(policy.clause_id),
      warranty_end_date: null as string | null,
      extended: false,
      purchase_price_inr: null as number | null,
      purchase_date: null as string | null,
      excluded: JSON.parse(String(policy.excluded_json || '[]')) as string[],
    };
  }
  const end = String(order.extended_warranty_end_date && String(order.extended_warranty_end_date) > String(order.warranty_end_date) ? order.extended_warranty_end_date : order.warranty_end_date);
  const extended = end === order.extended_warranty_end_date;
  const daysLeft = Math.ceil((new Date(end + 'T23:59:59+05:30').getTime() - Date.now()) / 86400000);
  const common = {
    order_id: String(order.order_id),
    clause_id: String(policy.clause_id),
    warranty_end_date: end,
    extended,
    purchase_price_inr: Number(order.purchase_price_inr),
    purchase_date: String(order.purchase_date),
    excluded: JSON.parse(String(policy.excluded_json || '[]')) as string[],
  };
  if (params.physical_or_liquid_damage)
    return { status: daysLeft >= 0 ? ('in_warranty' as const) : ('expired' as const), covered: false, days_left: daysLeft, reason: `Physical or liquid damage is excluded (clause ${policy.clause_id}). A paid repair quote applies.`, ...common };
  // Guided add-device flow: a warranty that rests on an unverified invoice (or none) must not grant a free brand visit.
  if (daysLeft >= 0) {
    const reg = registrationForOrder(db, String(order.order_id));
    if (reg && reg.warrantyBasis !== 'VERIFIED_INVOICE')
      return {
        status: 'in_warranty' as const,
        covered: false,
        days_left: daysLeft,
        reason: reg.warrantyBasis === 'PROVISIONAL'
          ? `Warranty runs to ${end} on paper, but the invoice is still being verified by our team (clause ${policy.clause_id}). Free brand visits unlock once it is approved; until then standard pricing applies.`
          : `Warranty would run to ${end} if you bought it then, but no verified invoice is on file (clause ${policy.clause_id}). Upload the invoice to verify it; until then standard pricing applies.`,
        verification: reg.warrantyBasis,
        ...common,
      };
  }
  if (daysLeft >= 0)
    return {
      status: 'in_warranty' as const,
      covered: true,
      days_left: daysLeft,
      reason: `Covered under ${extended ? `extended warranty (${order.extended_warranty_provider})` : 'the standard brand warranty'}: ${daysLeft} days left (clause ${policy.clause_id}). The brand-authorised visit is free.`,
      ...common,
    };
  return {
    status: 'expired' as const,
    covered: false,
    days_left: daysLeft,
    reason: `Warranty expired ${Math.abs(daysLeft)} days ago on ${end} (clause ${policy.clause_id}). FixNexus technicians cost 20% less than brand-authorised service.`,
    ...common,
  };
}

// ---------------------------------------------------------------- safety + triage
/** Safety words in English, Hinglish and major Indian scripts. Any hit forces human escalation. */
const SAFETY_LATIN = /\b(burn|burning|burnt|spark|sparks|sparking|smoke|smoking|dhua|dhuan|dhuaan|jal raha|jal rahi|jalne|aag|fire|flames?|gas leak|gas smell|hiss|hissing|shock|current lag|current maar|bijli ka jhatka|short circuit|electrocut\w*|blast|explod\w*|bulging|swollen battery|melting|melted|chingari)\b/i;
const SAFETY_SCRIPTS = /(आग|धुआं|धुआँ|चिंगारी|करंट|जल रहा|झटका|धूर|ठिणगी|ধোঁয়া|আগুন|পোড়া|புகை|தீ |மின்சார அதிர்ச்சி|పొగ|మంట|షాక్|ಹೊಗೆ|ಬೆಂಕಿ|ಶಾಕ್|പുക|തീ |ഷോക്ക്|ધુમાડો|આગ|ਧੂੰਆਂ|ਅੱਗ|ଧୂଆଁ|ନିଆଁ|ধোঁৱা|জুই|دھواں|آگ|کرنٹ)/;

/** Gas / LPG odour in any word order ("gas ki smell", "smell of gas", "LPG leak", "गैस की बदबू"). */
const GAS_ODOUR = /\b(gas|lpg|cylinder)\b[^.!?]{0,25}\b(smell|smells|odou?r|leak\w*|badbu|boo|baas)\b|\b(smell|odou?r|badbu)\b[^.!?]{0,15}\b(gas|lpg)\b|(गैस|गॅस|எரிவாயு|గ్యాస్|ಗ್ಯಾಸ್|ഗ്യാസ്|গ্যাস|ગેસ)[^।.!?]{0,20}(बदबू|गंध|वास|வாசனை|కంపు|ವಾಸನೆ|മണം|গন্ধ|ગંધ|लीक)/i;

export function detectSafetyRisk(text?: string | null): boolean {
  if (!text) return false;
  return SAFETY_LATIN.test(text) || SAFETY_SCRIPTS.test(text) || GAS_ODOUR.test(text);
}

export type TriageOutcome = 'ESCALATE_TO_HUMAN' | 'SELF_FIX' | 'DISPATCH' | 'DISPATCH_FIXNEXUS_ONLY';

export function triageDecision(params: {
  user_text?: string;
  safety_critical: boolean;
  self_fixable: boolean;
  steps_total: number;
  steps_completed: number;
  steps_failed: boolean;
  unknown_brand: boolean;
}): { decision: TriageOutcome; rule_triggered: string; rationale: string } {
  if (params.safety_critical || detectSafetyRisk(params.user_text)) {
    return { decision: 'ESCALATE_TO_HUMAN', rule_triggered: 'SAFETY_TRIGGER_RULE', rationale: 'Safety hazard (smoke, sparks, burning, gas, shock or water near power). Isolate power from a safe distance; a human specialist takes over.' };
  }
  if (params.self_fixable && !params.steps_failed && params.steps_total > 0 && params.steps_completed < Math.min(params.steps_total, CONFIG.MAX_SELFFIX_STEPS_BEFORE_DISPATCH)) {
    return { decision: 'SELF_FIX', rule_triggered: 'SELFFIX_GUIDELINE_RULE', rationale: `Safe, self-fixable fault (${params.steps_completed}/${params.steps_total} steps done). Guide one step at a time.` };
  }
  if (params.unknown_brand) {
    return { decision: 'DISPATCH_FIXNEXUS_ONLY', rule_triggered: 'UNKNOWN_BRAND_DEFAULT_FIXNEXUS', rationale: 'Brand has no authorised network; routing to a FixNexus multi-brand specialist.' };
  }
  return {
    decision: 'DISPATCH',
    rule_triggered: params.steps_failed ? 'SELFFIX_EXHAUSTED_DISPATCH' : 'NON_SELFFIXABLE_FAULT',
    rationale: params.steps_failed ? 'Guided self-fix did not resolve it; dispatching a technician with the probable part.' : 'Component fault needs a certified technician visit.',
  };
}

// ---------------------------------------------------------------- pricing
export function quotePrice(
  db: DatabaseSync,
  params: { appliance_type: string; brand: string; service_type?: string; in_warranty_covered?: boolean; unknown_brand?: boolean; purchase_price_inr?: number | null; purchase_date?: string | null; part_price_inr?: number | null }
) {
  const svc = params.service_type || 'Part / Gas Repair';
  const row =
    (db.prepare('SELECT base_price_inr FROM pricing_rules WHERE appliance_type = ? AND LOWER(service_type) = LOWER(?)').get(params.appliance_type, svc) as { base_price_inr: number } | undefined) ||
    (db.prepare(`SELECT base_price_inr FROM pricing_rules WHERE appliance_type = ? AND service_type = 'Part / Gas Repair'`).get(params.appliance_type) as { base_price_inr: number } | undefined);
  const mult = params.unknown_brand ? 1 : brandMultiplier(db, params.brand);
  const authorisedBase = Math.round((row?.base_price_inr ?? 1500) * mult);
  const fixnexus = Math.round(authorisedBase * CONFIG.FIXNEXUS_DISCOUNT_MULTIPLIER);
  const covered = Boolean(params.in_warranty_covered) && !params.unknown_brand;
  const authorisedPrice = covered ? 0 : authorisedBase;
  const recommended: 'AUTHORISED' | 'FIXNEXUS' = params.unknown_brand ? 'FIXNEXUS' : covered ? 'AUTHORISED' : 'FIXNEXUS';

  let replaceAdvice: string | null = null;
  const lifespan = typeRow(db, params.appliance_type)?.expected_lifespan_years ?? 8;
  const ageYears = params.purchase_date ? Number(((Date.now() - new Date(params.purchase_date).getTime()) / (365.25 * 86400000)).toFixed(1)) : 0;
  const repairTotal = fixnexus + (params.part_price_inr ?? 0);
  if (params.purchase_price_inr && repairTotal > params.purchase_price_inr * CONFIG.REPAIR_VS_REPLACE_COST_RATIO)
    replaceAdvice = `Repair (about Rs ${repairTotal.toLocaleString('en-IN')} incl. part) is over 50% of the purchase price (Rs ${params.purchase_price_inr.toLocaleString('en-IN')}). An exchange offer may be better value.`;
  else if (ageYears >= lifespan) replaceAdvice = `The device is ${ageYears} years old (expected life ${lifespan} years). Compare repair with an exchange offer.`;

  return {
    service_type: svc,
    authorised_base_inr: authorisedBase,
    authorised_price_inr: authorisedPrice,
    authorised_available: !params.unknown_brand,
    authorised_note: params.unknown_brand ? 'No brand-authorised network for this brand.' : covered ? 'Free under active warranty (visit and covered parts).' : 'Standard brand-authorised rate.',
    fixnexus_price_inr: fixnexus,
    fixnexus_note: '20% below brand rate, 30-day FixNexus repair guarantee.',
    part_price_inr: params.part_price_inr ?? null,
    saving_inr: covered ? 0 : authorisedBase - fixnexus,
    saving_pct: covered ? 0 : 20,
    recommended_provider: recommended,
    recommendation_reason: covered
      ? 'Warranty is active, so the brand-authorised visit is free. FixNexus recommends it.'
      : params.unknown_brand
        ? 'Only FixNexus specialists service this brand.'
        : `FixNexus saves Rs ${(authorisedBase - fixnexus).toLocaleString('en-IN')} (20%) out of warranty.`,
    repair_vs_replace_advice: replaceAdvice,
  };
}

// ---------------------------------------------------------------- technicians & slots
export function findTechnicians(
  db: DatabaseSync,
  params: { city: string; lat: number; lng: number; appliance_type: string; brand: string; preferred_language: string; unknown_brand?: boolean; limit?: number }
) {
  const rows = db.prepare(`SELECT * FROM technicians WHERE LOWER(city) = LOWER(?) AND status = 'ACTIVE'`).all(params.city) as Array<Record<string, unknown>>;
  const slotCount = db.prepare(`SELECT COUNT(*) AS c FROM tech_slots WHERE tech_id = ? AND status = 'AVAILABLE'`);
  const scored = rows
    .filter((t) => {
      if (t.provider_type === 'AUTHORISED') return !params.unknown_brand && String(t.brand_auth || '').toLowerCase() === params.brand.toLowerCase();
      return true;
    })
    .map((t) => {
      const skills = JSON.parse(String(t.skills_json || '[]')) as string[];
      const langs = JSON.parse(String(t.languages_json || '[]')) as string[];
      const dist = haversineKm(params.lat, params.lng, Number(t.lat), Number(t.lng));
      const hasSkill = t.provider_type === 'AUTHORISED' || skills.includes(params.appliance_type);
      const hasLang = langs.some((l) => l.toLowerCase() === params.preferred_language.toLowerCase());
      const avail = (slotCount.get(String(t.tech_id)) as { c: number }).c;
      const score = (hasSkill ? 30 : 0) + (hasLang ? 20 : 0) + Number(t.rating) * 10 - dist * 2.5 - Number(t.active_load) * 1.5 + Math.min(avail, 10);
      const reasons = [`${dist} km away`, `${Number(t.rating).toFixed(1)} rating`, hasSkill ? `${params.appliance_type} skill` : 'general multi-brand skill', hasLang ? `speaks ${params.preferred_language}` : `speaks ${langs.join('/')}`];
      return {
        tech_id: String(t.tech_id),
        name: String(t.name),
        provider_type: String(t.provider_type) as 'FIXNEXUS' | 'AUTHORISED',
        brand_auth: t.brand_auth ? String(t.brand_auth) : null,
        city: String(t.city),
        distance_km: dist,
        eta_mins: Math.max(15, Math.round(dist * 6 + 12)),
        rating: Number(t.rating),
        experience_years: Number(t.experience_years),
        completed_jobs: Number(t.completed_jobs),
        languages: langs,
        has_skill_match: hasSkill,
        has_language_match: hasLang,
        available_slots_count: avail,
        active_load: Number(t.active_load),
        score: Number(score.toFixed(2)),
        why: reasons.join(', '),
      };
    })
    .sort((a, b) => b.score - a.score);
  const limit = params.limit ?? 5;
  const fixnexus = scored.filter((t) => t.provider_type === 'FIXNEXUS').slice(0, limit);
  const authorised = params.unknown_brand ? [] : scored.filter((t) => t.provider_type === 'AUTHORISED').slice(0, 3);
  return { fixnexus, authorised, all: [...authorised, ...fixnexus] };
}

export function getAvailableSlots(db: DatabaseSync, techId: string, days = 10) {
  const nowIst = toIstIso();
  const today = nowIst.slice(0, 10);
  const hourNow = Number(nowIst.slice(11, 13));
  const rows = db
    .prepare(`SELECT slot_id, tech_id, slot_date, slot_window, status FROM tech_slots WHERE tech_id = ? AND status = 'AVAILABLE' AND slot_date >= ? ORDER BY slot_date, slot_window LIMIT ?`)
    .all(techId, today, days * 5 + 5) as Array<{ slot_id: string; tech_id: string; slot_date: string; slot_window: string; status: string }>;
  // Hide windows that already started today (a slot must begin at least 1 hour from now).
  return rows.filter((r) => r.slot_date !== today || Number(r.slot_window.slice(0, 2)) >= hourNow + 1).slice(0, days * 5);
}

export function holdSlot(db: DatabaseSync, slotId: string, sessionId: string): { ok: boolean; message: string; slot?: Record<string, unknown> } {
  const slot = db.prepare('SELECT * FROM tech_slots WHERE slot_id = ?').get(slotId) as Record<string, unknown> | undefined;
  if (!slot) return { ok: false, message: 'Slot not found. Fetch slots again.' };
  if (slot.status === 'BOOKED') return { ok: false, message: 'That slot was just booked by someone else. Offer the next free slot.' };
  if (slot.status === 'HELD' && slot.held_session_id !== sessionId) return { ok: false, message: 'Slot is being held in another session. Offer another slot.' };
  // release any other slot this session was holding
  db.prepare(`UPDATE tech_slots SET status = 'AVAILABLE', held_session_id = NULL WHERE held_session_id = ? AND status = 'HELD' AND slot_id <> ?`).run(sessionId, slotId);
  db.prepare(`UPDATE tech_slots SET status = 'HELD', held_session_id = ? WHERE slot_id = ?`).run(sessionId, slotId);
  return { ok: true, message: 'Slot held for confirmation.', slot: { ...slot, status: 'HELD' } };
}

export function bookSlotAtomic(db: DatabaseSync, slotId: string, sessionId: string | null, ticketId: string) {
  const res = db
    .prepare(`UPDATE tech_slots SET status = 'BOOKED', ticket_id = ?, held_session_id = ? WHERE slot_id = ? AND (status = 'AVAILABLE' OR (status = 'HELD' AND (held_session_id = ? OR held_session_id IS NULL)))`)
    .run(ticketId, sessionId, slotId, sessionId);
  if (res.changes === 0) return { ok: false as const, message: 'Slot clash: that slot is no longer available. Please pick another.' };
  const slot = db.prepare('SELECT slot_id, tech_id, slot_date, slot_window FROM tech_slots WHERE slot_id = ?').get(slotId) as { slot_id: string; tech_id: string; slot_date: string; slot_window: string };
  return { ok: true as const, message: 'Slot booked.', slot };
}

export function releaseSlotForTicket(db: DatabaseSync, ticketId: string): void {
  db.prepare(`UPDATE tech_slots SET status = 'AVAILABLE', ticket_id = NULL, held_session_id = NULL WHERE ticket_id = ?`).run(ticketId);
}
