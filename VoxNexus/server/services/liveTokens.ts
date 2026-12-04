import { GoogleGenAI, Modality } from '@google/genai';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, hasGeminiKey } from '../config.ts';
import { apiKeys, clientFor } from './gemini.ts';
import { ADMIN_TOOLS } from './adminCopilot.ts';
import { adminSystemInstruction } from './agentPrompts.ts';
import { buildCustomerInstruction, CUSTOMER_TOOLS } from './customerAgent.ts';

/**
 * Mints a short-lived Gemini Live ephemeral token with the model, system instruction and tools LOCKED
 * server-side. The browser connects straight to Gemini Live for lowest latency, but never sees the API key
 * and cannot change the agent's instructions or tool list.
 */
export async function mintLiveToken(
  db: DatabaseSync,
  opts: { role: 'USER'; customerId: string; sessionId: string; languageMode: string; techLanguage: string; voiceName?: string } | { role: 'ADMIN'; staffName: string; staffRole: string; voiceName?: string }
): Promise<{ token: string; model: string; expireTime: string }> {
  if (!hasGeminiKey()) throw Object.assign(new Error('Live voice needs GEMINI_API_KEY on the server. Typed chat still works.'), { status: 503 });
  const model = CONFIG.GEMINI_LIVE_MODEL;
  const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const system =
    opts.role === 'USER'
      ? buildCustomerInstruction(db, opts.customerId, opts.languageMode, opts.techLanguage, 'VOICE') + `\nActive session id: ${opts.sessionId}.`
      : adminSystemInstruction({ staffName: opts.staffName, role: opts.staffRole, channel: 'VOICE' });
  // Try the main key, then backup keys (separate projects have separate Live quotas).
  let lastErr: unknown;
  for (const key of apiKeys()) {
    const ai = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: 'v1alpha' } });
    try {
  const token = await ai.authTokens.create({
    config: {
      uses: 3,
      expireTime,
      newSessionExpireTime: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
      liveConnectConstraints: {
        model,
        config: {
          responseModalities: [Modality.AUDIO],
          temperature: opts.role === 'USER' ? 0.6 : 0.3,
          // Native-audio Live models pick the spoken language themselves; we steer it via the system instruction.
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voiceName || (opts.role === 'USER' ? 'Aoede' : 'Charon') } } },
          systemInstruction: { parts: [{ text: system }] },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { triggerTokens: '25600', slidingWindow: { targetTokens: '12800' } },
          sessionResumption: {},
          tools: [{ functionDeclarations: opts.role === 'USER' ? CUSTOMER_TOOLS : ADMIN_TOOLS }],
        },
      },
    },
  });
  if (!token.name) throw new Error('Ephemeral token creation returned no token.');
  return { token: token.name, model, expireTime };
    } catch (err) {
      lastErr = err;
      console.warn('[live] token mint failed on one key, trying next:', (err instanceof Error ? err.message : String(err)).slice(0, 140));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Could not start Gemini Live.');
}

/** Optional connectivity probe used by /api/health?checkLive=1. */
export async function probeLive(): Promise<{ ok: boolean; model: string; latencyMs: number; error?: string }> {
  const t0 = performance.now();
  const model = CONFIG.GEMINI_LIVE_MODEL;
  if (!hasGeminiKey()) return { ok: false, model, latencyMs: 0, error: 'GEMINI_API_KEY not set' };
  try {
    const ai = clientFor(apiKeys()[0]);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Live handshake timed out after 7 s')), 7000);
      ai.live
        .connect({
          model,
          config: { responseModalities: [Modality.AUDIO] },
          callbacks: {
            onmessage: (m) => {
              if (m.setupComplete) {
                clearTimeout(timer);
                resolve();
              }
            },
            onerror: (e) => {
              clearTimeout(timer);
              reject(new Error(e?.message || 'socket error'));
            },
            onclose: () => undefined,
          },
        })
        .then((s) => setTimeout(() => s.close(), 50))
        .catch((e) => {
          clearTimeout(timer);
          reject(e);
        });
    });
    return { ok: true, model, latencyMs: Math.round(performance.now() - t0) };
  } catch (err) {
    return { ok: false, model, latencyMs: Math.round(performance.now() - t0), error: err instanceof Error ? err.message : String(err) };
  }
}
