import { GoogleGenAI, Modality, type LiveConnectConfig, type Session } from '@google/genai';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, hasGeminiKey, hasVertexAi } from '../config.ts';
import { apiKeys, liveClientFor } from './gemini.ts';
import { createLiveProxyTicket } from './liveProxy.ts';
import { ADMIN_TOOLS } from './adminCopilot.ts';
import { adminSystemInstruction } from './agentPrompts.ts';
import { buildCustomerInstruction, CUSTOMER_TOOLS, recentConversationSummary } from './customerAgent.ts';

type LiveMintOpts =
  | { role: 'USER'; customerId: string; sessionId: string; languageMode: string; techLanguage: string; voiceName?: string }
  | { role: 'ADMIN'; staffName: string; staffRole: string; voiceName?: string };

function buildLiveConfig(db: DatabaseSync, opts: LiveMintOpts): LiveConnectConfig {
  const prior = opts.role === 'USER' ? recentConversationSummary(db, opts.sessionId) : '';
  const system =
    opts.role === 'USER'
      ? buildCustomerInstruction(db, opts.customerId, opts.languageMode, opts.techLanguage, 'VOICE') +
        `\nActive session id: ${opts.sessionId}.` +
        (prior ? `\n\nRecent conversation in this session (maintain continuity with this):\n${prior}` : '')
      : adminSystemInstruction({ staffName: opts.staffName, role: opts.staffRole, channel: 'VOICE' });

  return {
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
  };
}

/**
 * Mints short-lived Live credentials with the model, system instruction and tools LOCKED server-side.
 * - In Vertex AI mode, issues a server-bound WS ticket for /api/live/ws (browser never sees GCP credentials).
 * - In AI Studio mode, mints an ephemeral v1alpha token for direct browser WebSocket connection.
 */
export async function mintLiveToken(
  db: DatabaseSync,
  opts: LiveMintOpts
): Promise<{ mode: 'ephemeral' | 'proxy'; token: string; wsPath?: string; model: string; expireTime: string }> {
  if (!hasGeminiKey()) throw Object.assign(new Error('Live voice needs Gemini credentials on the server. Typed chat still works.'), { status: 503 });
  const model = CONFIG.GEMINI_LIVE_MODEL;
  const liveConfig = buildLiveConfig(db, opts);

  if (hasVertexAi()) {
    const { ticket, expireTime } = createLiveProxyTicket(model, liveConfig);
    return { mode: 'proxy', token: ticket, wsPath: '/api/live/ws', model, expireTime };
  }

  const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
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
          liveConnectConstraints: { model, config: liveConfig },
        },
      });
      if (!token.name) throw new Error('Ephemeral token creation returned no token.');
      return { mode: 'ephemeral', token: token.name, model, expireTime };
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
    const ai = liveClientFor(apiKeys()[0]);
    let session: Session | undefined;
    let done = false;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Live handshake timed out after 10 s')), 10000);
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
              onclose: (e) => {
                if (e?.code && e.code !== 1000) {
                  clearTimeout(timer);
                  reject(new Error(e?.reason || `closed with code ${e.code}`));
                }
              },
            },
          })
          .then((s) => {
            if (done) {
              try {
                s.close();
              } catch {
                /* already closed */
              }
            } else {
              session = s;
            }
          })
          .catch((e) => {
            clearTimeout(timer);
            reject(e);
          });
      });
    } finally {
      done = true;
      try {
        session?.close();
      } catch {
        /* already closed */
      }
    }
    return { ok: true, model, latencyMs: Math.round(performance.now() - t0) };
  } catch (err) {
    return { ok: false, model, latencyMs: Math.round(performance.now() - t0), error: err instanceof Error ? err.message : String(err) };
  }
}
