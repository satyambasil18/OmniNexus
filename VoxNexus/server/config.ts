import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

const env = (k: string, d = '') => (process.env[k] ?? d).trim();
/** Under `node --test` the suite must stay offline and deterministic, even if .env holds a real key. */
const UNDER_TEST = Boolean(process.env.NODE_TEST_CONTEXT);

export const CONFIG = {
  PORT: Number(process.env.PORT || 3002),
  NODE_ENV: env('NODE_ENV', 'development'),
  GEMINI_API_KEY: UNDER_TEST ? '' : env('GEMINI_API_KEY'),
  /** Optional backup keys (comma-separated, e.g. from a second AI Studio project) used when the main key hits its quota. */
  GEMINI_FALLBACK_API_KEYS: UNDER_TEST ? '' : env('GEMINI_FALLBACK_API_KEYS'),
  /** Gemini Live (native audio) model used for real-time voice + video. Override per environment. */
  GEMINI_LIVE_MODEL: env('GEMINI_LIVE_MODEL', 'gemini-3.8-live'),
  GEMINI_VISION_MODEL: env('GEMINI_VISION_MODEL', 'gemini-3.5-flash'),
  GEMINI_TEXT_MODEL: env('GEMINI_TEXT_MODEL', 'gemini-3.5-flash'),
  GEMINI_FALLBACK_MODEL: env('GEMINI_FALLBACK_MODEL', 'gemini-3.5-flash-lite'),
  /** More text models to rotate through when one hits its per-minute quota (free tier is 5 requests/min per model). */
  GEMINI_EXTRA_MODELS: env('GEMINI_EXTRA_MODELS', 'gemini-3-flash-preview,gemini-3.1-flash-lite'),
  GOOGLE_GENAI_USE_VERTEXAI: UNDER_TEST ? false : env('GOOGLE_GENAI_USE_VERTEXAI', 'false') === 'true',
  GOOGLE_CLOUD_PROJECT: UNDER_TEST ? '' : env('GOOGLE_CLOUD_PROJECT', env('GCLOUD_PROJECT')),
  GOOGLE_CLOUD_LOCATION: env('GOOGLE_CLOUD_LOCATION', 'global'),
  GOOGLE_CLOUD_LIVE_LOCATION: env('GOOGLE_CLOUD_LIVE_LOCATION', 'us-central1'),
  DB_PATH: env('DB_PATH') || path.resolve(process.cwd(), 'data', 'fixnexus.db'),
  /** Re-seed the database on every boot (useful on Cloud Run where the disk is ephemeral). */
  RESEED_ON_BOOT: env('RESEED_ON_BOOT', 'false') === 'true',
  CORS_ORIGIN: env('CORS_ORIGIN', '*'),
  /** Demo mode exposes persona/staff demo credentials on the login screen. Set false in production. */
  DEMO_MODE: env('DEMO_MODE', 'true') === 'true',

  // Human support fallback (synthetic demo values; replace for a real deployment)
  HELPLINE_NUMBER: env('HELPLINE_NUMBER', '1800-000-3496'),
  HELPLINE_HOURS: env('HELPLINE_HOURS', '8 AM - 10 PM IST, all days'),
  WHATSAPP_NUMBER: env('WHATSAPP_NUMBER', '+91 00000 34966'),
  SUPPORT_EMAIL: env('SUPPORT_EMAIL', 'care@fixnexus.demo'),

  // Deterministic business rules
  FIXNEXUS_DISCOUNT_MULTIPLIER: 0.8, // fixnexus_price = round(authorised_price * 0.80)
  REPAIR_VS_REPLACE_COST_RATIO: 0.5,
  MAX_SELFFIX_STEPS_BEFORE_DISPATCH: 6,
  STANDARD_TAT_HOURS: 4,
  HIGH_PRIORITY_TAT_HOURS: 2,
  MAX_TOOL_FAILURES_BEFORE_HANDOFF: 2,
  SESSION_TTL_HOURS: 12,
  PENDING_ACTION_TTL_MINUTES: 10,
  MAX_PASSWORD_ATTEMPTS: 3,
} as const;

export function hasVertexAi(): boolean {
  return Boolean(CONFIG.GOOGLE_GENAI_USE_VERTEXAI && CONFIG.GOOGLE_CLOUD_PROJECT);
}

export function hasGeminiKey(): boolean {
  return hasVertexAi() || Boolean(CONFIG.GEMINI_API_KEY && CONFIG.GEMINI_API_KEY !== 'your_gemini_api_key_here');
}

export function toIstIso(date: Date = new Date()): string {
  const istMs = date.getTime() + 330 * 60 * 1000;
  const d = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+05:30`;
}

export function offsetIstIso(offsetMinutes: number): string {
  return toIstIso(new Date(Date.now() + offsetMinutes * 60 * 1000));
}

export function offsetIstDate(offsetDays: number): string {
  return toIstIso(new Date(Date.now() + offsetDays * 86400 * 1000)).slice(0, 10);
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 46656)
    .toString(36)
    .toUpperCase()
    .padStart(3, '0')}`;
}
