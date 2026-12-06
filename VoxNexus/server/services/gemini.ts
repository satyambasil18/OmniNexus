import { FunctionCallingConfigMode, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { CONFIG, hasGeminiKey, hasVertexAi } from '../config.ts';

/**
 * Shared Gemini helpers with a model fallback chain and hard timeouts, so a slow or
 * unavailable model degrades to the next one (and finally to deterministic code) instead of hanging.
 */
const VERTEX_KEY = '__vertexai__';
const clients = new Map<string, GoogleGenAI>();
const cooldownUntil = new Map<string, number>();

/** Vertex AI sentinel when enabled, otherwise main key first then backup keys. */
export function apiKeys(): string[] {
  if (hasVertexAi()) return [VERTEX_KEY];
  if (!hasGeminiKey()) return [];
  return Array.from(new Set([CONFIG.GEMINI_API_KEY, ...CONFIG.GEMINI_FALLBACK_API_KEYS.split(',').map((s) => s.trim())].filter((k) => k && k !== 'your_gemini_api_key_here')));
}

function getOrCreateClient(cacheKey: string, key: string, location: string): GoogleGenAI {
  let c = clients.get(cacheKey);
  if (!c) {
    c =
      key === VERTEX_KEY
        ? new GoogleGenAI({ vertexai: true, project: CONFIG.GOOGLE_CLOUD_PROJECT, location })
        : new GoogleGenAI({ apiKey: key });
    clients.set(cacheKey, c);
  }
  return c;
}

export function clientFor(key: string): GoogleGenAI {
  return getOrCreateClient(key, key, CONFIG.GOOGLE_CLOUD_LOCATION);
}

/** Live API client (Vertex AI Live models are hosted on regional endpoints such as us-central1). */
export function liveClientFor(key: string): GoogleGenAI {
  const loc = CONFIG.GOOGLE_CLOUD_LIVE_LOCATION;
  return getOrCreateClient(`${key}|live|${loc}`, key, loc);
}

function allModels(): string[] {
  return Array.from(new Set([CONFIG.GEMINI_TEXT_MODEL, CONFIG.GEMINI_FALLBACK_MODEL, ...CONFIG.GEMINI_EXTRA_MODELS.split(',').map((s) => s.trim())].filter(Boolean)));
}
const ready = (key: string, model: string) => (cooldownUntil.get(`${key}|${model}`) ?? 0) <= Date.now();

/** The key to use right now: the first one that still has a model outside its quota cooldown. */
function activeKey(): string | undefined {
  const keys = apiKeys();
  return keys.find((k) => allModels().some((m) => ready(k, m))) ?? keys[0];
}

export function gemini(): GoogleGenAI | null {
  const k = activeKey();
  return k ? clientFor(k) : null;
}

/** Is this a "try another model" error (quota, overload, timeout) rather than a bad request? */
export function isRetryable(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /\b(429|500|503|504)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|timed out|high demand|fetch failed|ECONNRESET/i.test(m);
}

/** Remember that a model is rate-limited (uses the API's own "retry in Ns" hint) so we skip it for a while. */
export function noteModelFailure(model: string, err: unknown, key: string | undefined = activeKey()): void {
  const m = err instanceof Error ? err.message : String(err);
  if (!isRetryable(err) || !key) return;
  const secs = Number(m.match(/retry in ([\d.]+)s/i)?.[1] ?? m.match(/"retryDelay":"(\d+)s"/)?.[1] ?? (/429|RESOURCE_EXHAUSTED/.test(m) ? 30 : 10));
  cooldownUntil.set(`${key}|${model}`, Date.now() + Math.min(90, Math.max(2, secs)) * 1000);
}

/** Text models in preference order for the active key, skipping any that are cooling down. */
export function textModels(): string[] {
  const key = activeKey();
  const all = allModels();
  if (!key) return all;
  const ok = all.filter((m) => ready(key, m));
  return ok.length ? ok : [all.sort((a, b) => (cooldownUntil.get(`${key}|${a}`) ?? 0) - (cooldownUntil.get(`${key}|${b}`) ?? 0))[0]];
}

/** Every (key, model) pair that is not cooling down, main key first. Used by multi-turn chats. */
export function modelCandidates(): Array<{ key: string; model: string; ai: GoogleGenAI }> {
  const out: Array<{ key: string; model: string; ai: GoogleGenAI }> = [];
  for (const key of apiKeys()) for (const model of allModels()) if (ready(key, model)) out.push({ key, model, ai: clientFor(key) });
  if (!out.length && apiKeys().length) out.push({ key: apiKeys()[0], model: allModels()[0], ai: clientFor(apiKeys()[0]) });
  return out;
}

/** Run one Gemini request, moving across models and then across backup keys on quota/overload errors. */
export async function withModelFallback<T>(run: (model: string, ai: GoogleGenAI) => Promise<T>, label = 'Gemini'): Promise<{ value: T; model: string }> {
  let last: unknown = new Error('No Gemini model available');
  const keys = apiKeys();
  for (const [ki, key] of keys.entries()) {
    const models = allModels().filter((m) => ready(key, m));
    for (const model of models) {
      try {
        return { value: await run(model, clientFor(key)), model };
      } catch (err) {
        last = err;
        noteModelFailure(model, err, key);
        console.warn(`[${label}] key ${ki + 1}/${keys.length} ${model} failed:`, (err instanceof Error ? err.message : String(err)).slice(0, 140));
        // Non-quota errors (e.g. a model that rejects an option) also move on to the next model; only quota errors cool a model down.
      }
    }
  }
  throw last;
}

/**
 * Low thinking for Gemini 3.x Flash models: tool-using chat turns come back in ~2 s instead of 20+ s.
 * Lite models and older families keep their defaults (some reject thinking levels).
 */
export function fastThinking(model: string): Record<string, unknown> {
  return /^gemini-3/.test(model) && !/lite/.test(model) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {};
}

/** Config for the last tool round: forces a written answer instead of another function call. */
export const ANSWER_NOW = { toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.NONE } } };

export function withTimeout<T>(p: Promise<T>, ms: number, label = 'Gemini'): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms} ms`)), ms))]);
}

export interface GenResult<T> {
  ok: boolean;
  data?: T;
  model?: string;
  error?: string;
  latencyMs: number;
}

/** Model/key pairs to try for a one-shot request, honouring an optional model allow-list. */
function oneShotCandidates(models?: string[]) {
  const all = modelCandidates();
  return models?.length ? all.filter((c) => models.includes(c.model)).concat(all.filter((c) => !models.includes(c.model))) : all;
}

/** Structured JSON generation with schema, trying each model and backup key within one time budget. */
export async function generateJson<T>(opts: {
  prompt: string | Array<Record<string, unknown>>;
  schema: Record<string, unknown>;
  system?: string;
  temperature?: number;
  timeoutMs?: number;
  models?: string[];
}): Promise<GenResult<T>> {
  const t0 = performance.now();
  if (!gemini()) return { ok: false, error: 'GEMINI_API_KEY not configured', latencyMs: 0 };
  const per = opts.timeoutMs ?? 9000;
  const budget = Math.min(25000, per * 2.5);
  let lastErr = '';
  for (const { model, key, ai } of oneShotCandidates(opts.models)) {
    const left = budget - (performance.now() - t0);
    if (left < 1500) break;
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model,
          contents: opts.prompt as never,
          config: {
            responseMimeType: 'application/json',
            responseSchema: opts.schema as never,
            temperature: opts.temperature ?? 0.2,
            ...fastThinking(model),
            ...(opts.system ? { systemInstruction: opts.system } : {}),
          },
        }),
        Math.min(per, left)
      );
      const data = JSON.parse((resp.text || '').trim()) as T;
      return { ok: true, data, model, latencyMs: Math.round(performance.now() - t0) };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      noteModelFailure(model, err, key);
    }
  }
  return { ok: false, error: lastErr || 'All models failed', latencyMs: Math.round(performance.now() - t0) };
}

export async function generateText(opts: { prompt: string; system?: string; temperature?: number; timeoutMs?: number }): Promise<GenResult<string>> {
  const t0 = performance.now();
  if (!gemini()) return { ok: false, error: 'GEMINI_API_KEY not configured', latencyMs: 0 };
  const per = opts.timeoutMs ?? 9000;
  const budget = Math.min(25000, per * 2.5);
  let lastErr = '';
  for (const { model, key, ai } of oneShotCandidates()) {
    const left = budget - (performance.now() - t0);
    if (left < 1500) break;
    try {
      const resp = await withTimeout(
        ai.models.generateContent({ model, contents: opts.prompt, config: { temperature: opts.temperature ?? 0.3, ...fastThinking(model), ...(opts.system ? { systemInstruction: opts.system } : {}) } }),
        Math.min(per, left)
      );
      if (resp.text) return { ok: true, data: resp.text.trim(), model, latencyMs: Math.round(performance.now() - t0) };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      noteModelFailure(model, err, key);
    }
  }
  return { ok: false, error: lastErr || 'All models failed', latencyMs: Math.round(performance.now() - t0) };
}

export interface GroundedWebResult {
  answer: string;
  sources: Array<{ title: string; uri: string }>;
}

/** Out-of-context / web fallback grounded with Google Search (`tools: [{ googleSearch: {} }]`). */
export async function generateGroundedWebAnswer(opts: { prompt: string; system?: string; timeoutMs?: number }): Promise<GenResult<GroundedWebResult>> {
  const t0 = performance.now();
  if (!gemini()) return { ok: false, error: 'GEMINI_API_KEY not configured', latencyMs: 0 };
  const per = opts.timeoutMs ?? 12000;
  const budget = Math.min(25000, per * 2.2);
  let lastErr = '';
  for (const { model, key, ai } of oneShotCandidates()) {
    const left = budget - (performance.now() - t0);
    if (left < 1500) break;
    try {
      const resp = await withTimeout(
        ai.models.generateContent({
          model,
          contents: opts.prompt,
          config: {
            temperature: 0.2,
            tools: [{ googleSearch: {} }],
            ...fastThinking(model),
            ...(opts.system ? { systemInstruction: opts.system } : {}),
          },
        }),
        Math.min(per, left)
      );
      if (resp.text) {
        const chunks = (resp.candidates?.[0] as { groundingMetadata?: { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> } } | undefined)?.groundingMetadata?.groundingChunks ?? [];
        const sources = chunks
          .map((c) => c.web)
          .filter((w): w is { title?: string; uri: string } => Boolean(w?.uri))
          .slice(0, 4)
          .map((w) => ({ title: w.title || 'Google Search', uri: w.uri }));
        return { ok: true, data: { answer: resp.text.trim(), sources }, model, latencyMs: Math.round(performance.now() - t0) };
      }
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      noteModelFailure(model, err, key);
    }
  }
  return { ok: false, error: lastErr || 'All models failed', latencyMs: Math.round(performance.now() - t0) };
}
