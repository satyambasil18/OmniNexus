import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import { AudioEngine } from '../audio/AudioEngine';
import { getToken } from '../lib/api';
import type { TurnState } from '../lib/types';

/**
 * Browser side of Gemini Live.
 * - The server mints a short-lived, locked ephemeral token (model, system prompt and tools fixed server-side).
 * - The browser streams mic PCM (16 kHz) and camera frames straight to Gemini and plays 24 kHz audio back.
 * - Every tool call is forwarded to our API, executed and audited there, and the result is sent back to Gemini.
 * Works for both the customer assistant (role USER) and the support console voice copilot (role ADMIN).
 */
export interface LiveHooks {
  onState: (s: TurnState) => void;
  onLevels?: (inputRms: number, outputRms: number) => void;
  onTranscript: (speaker: 'USER' | 'AI', text: string, final: boolean) => void;
  onInterim?: (text: string) => void;
  onInterrupted?: () => void;
  onTool?: (name: string, result: Record<string, unknown>, session?: Record<string, unknown>) => void;
  onLatency?: (ms: number) => void;
  onError: (msg: string) => void;
  onNotice?: (msg: string | null) => void;
}

interface StartOptions {
  role: 'USER' | 'ADMIN';
  sessionId?: string;
  withMic: boolean;
  voiceName?: string;
  noisyRoom?: boolean;
}

export class GeminiLiveClient {
  setMuted(muted: boolean): void { this.audio.setMuted(muted); }
  /** Cut the assistant off mid-sentence, like talking over it. */
  interrupt(): void { this.audio.stopPlaybackImmediately(); this.hooks?.onInterrupted?.(); this.setState('listening'); }

  private session: Session | null = null;
  private audio = new AudioEngine();
  private hooks: LiveHooks | null = null;
  private opts: StartOptions | null = null;
  private resumptionHandle: string | null = null;
  private closedByUser = false;
  private reconnects = 0;
  private lastSpeechAt = 0;
  private waitingFirstByte = false;
  private toolPending = false;
  private inRms = 0;
  private state: TurnState = 'idle';
  private userBuf = '';
  private aiBuf = '';

  constructor() {
    this.audio.onOutputRms = (out) => {
      this.hooks?.onLevels?.(this.inRms, out);
      if (out === 0 && this.state === 'speaking' && !this.toolPending) this.setState('listening');
    };
  }

  private setState(s: TurnState) {
    this.state = s;
    this.hooks?.onState(s);
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const t = getToken();
    if (t) h.Authorization = `Bearer ${t}`;
    return h;
  }

  private base() {
    return this.opts?.role === 'ADMIN' ? '/api/admin' : '/api/me';
  }

  isConnected() {
    return Boolean(this.session && !this.closedByUser);
  }

  async start(opts: StartOptions, hooks: LiveHooks): Promise<void> {
    this.opts = opts;
    this.hooks = hooks;
    this.closedByUser = false;
    this.reconnects = 0;
    this.resumptionHandle = null;
    this.setState('connecting');
    await this.audio.ensurePlayback();
    this.audio.setNoise(Boolean(opts.noisyRoom), 0.45);
    if (opts.withMic) {
      try {
        await this.audio.initCapture();
      } catch (err) {
        hooks.onError(`Microphone unavailable (${err instanceof Error ? err.message : 'permission denied'}). You can still type.`);
      }
    }
    this.audio.onPcmChunk = (b64, rms) => {
      this.inRms = rms;
      this.hooks?.onLevels?.(rms, 0);
      if (rms > 0.028) {
        this.lastSpeechAt = performance.now();
        this.waitingFirstByte = true;
      }
      if (this.session && !this.closedByUser) {
        try {
          this.session.sendRealtimeInput({ audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } });
        } catch {
          /* transient */
        }
      }
    };
    await this.connect();
  }

  private async connect(): Promise<void> {
    const o = this.opts!;
    const resp = await fetch(`${this.base()}/live/token`, { method: 'POST', headers: this.headers(), body: JSON.stringify(o.role === 'USER' ? { sessionId: o.sessionId, voiceName: o.voiceName } : {}) });
    const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; mode?: 'ephemeral' | 'proxy'; wsPath?: string; token?: string; model?: string; error?: string };
    if (!resp.ok || !data.ok || !data.token) throw new Error(data.error || 'Could not start Gemini Live.');

    const handleClose = (code?: number, reason?: string) => {
      if (this.closedByUser) return this.setState('idle');
      if ((code === 1000 || code === 1006 || code === 1011) && this.reconnects < 3) {
        this.reconnects++;
        this.setState('reconnecting');
        this.hooks?.onNotice?.(`Reconnecting voice (${this.reconnects}/3)…`);
        window.setTimeout(() => void this.connect().catch((e) => {
          this.hooks?.onError(`Reconnect failed: ${e instanceof Error ? e.message : String(e)}`);
          this.setState('error');
        }), 800 * this.reconnects);
      } else {
        this.hooks?.onError(`Voice session closed (${code || 'unknown'}). ${reason || ''} Switch to text chat to continue.`.trim());
        this.setState('error');
      }
    };

    if (data.mode === 'proxy') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = new URLSearchParams({ ticket: data.token, ...(this.resumptionHandle ? { handle: this.resumptionHandle } : {}) });
      const ws = new WebSocket(`${proto}//${window.location.host}${data.wsPath || '/api/live/ws'}?${qs.toString()}`);
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => {
          this.reconnects = 0;
          this.hooks?.onNotice?.(null);
          resolve();
        };
        ws.onerror = () => {
          this.hooks?.onError('Gemini Live error: socket error');
          reject(new Error('Could not connect to Live WebSocket proxy.'));
        };
        ws.onmessage = (ev) => {
          try {
            void this.onMessage(JSON.parse(String(ev.data)) as LiveServerMessage);
          } catch {
            /* ignore malformed frames */
          }
        };
        ws.onclose = (ev) => handleClose(ev.code, ev.reason);
      });
      const sendFrame = (payload: Record<string, unknown>) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
      };
      this.session = {
        sendRealtimeInput: (input: Parameters<Session['sendRealtimeInput']>[0]) => sendFrame({ type: 'realtimeInput', input }),
        sendClientContent: (content: Parameters<Session['sendClientContent']>[0]) => sendFrame({ type: 'clientContent', content }),
        sendToolResponse: (response: Parameters<Session['sendToolResponse']>[0]) => sendFrame({ type: 'toolResponse', response }),
        close: () => ws.close(),
      } as unknown as Session;
      this.setState('listening');
      return;
    }

    const ai = new GoogleGenAI({ apiKey: data.token, httpOptions: { apiVersion: 'v1alpha' } });
    this.session = await ai.live.connect({
      model: data.model || 'gemini-3.8-live',
      config: { responseModalities: [Modality.AUDIO], ...(this.resumptionHandle ? { sessionResumption: { handle: this.resumptionHandle } } : {}) },
      callbacks: {
        onopen: () => {
          this.reconnects = 0;
          this.hooks?.onNotice?.(null);
        },
        onmessage: (m) => void this.onMessage(m),
        onerror: (e) => this.hooks?.onError(`Gemini Live error: ${e?.message || 'socket error'}`),
        onclose: (ev) => handleClose(ev?.code, ev?.reason),
      },
    });
    this.setState('listening');
  }

  private persist(speaker: 'USER' | 'AI', text: string) {
    if (this.opts?.role !== 'USER' || !text.trim()) return;
    void fetch('/api/me/messages', { method: 'POST', headers: this.headers(), body: JSON.stringify({ sessionId: this.opts.sessionId, speaker, text: text.trim() }) }).catch(() => {});
  }

  private async onMessage(msg: LiveServerMessage) {
    if (msg.setupComplete) this.setState('listening');
    if (msg.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) this.resumptionHandle = msg.sessionResumptionUpdate.newHandle;
    if (msg.goAway) this.hooks?.onNotice?.('Refreshing the voice session…');

    if (msg.toolCall?.functionCalls?.length) {
      this.toolPending = true;
      this.setState('thinking');
      const responses: Array<{ id: string; name: string; response: Record<string, unknown> }> = [];
      for (const fc of msg.toolCall.functionCalls) {
        const name = fc.name || '';
        try {
          const body = this.opts?.role === 'USER' ? { sessionId: this.opts.sessionId, args: fc.args || {} } : { args: fc.args || {} };
          const r = await fetch(`${this.base()}/tools/${encodeURIComponent(name)}`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) });
          const d = (await r.json()) as { ok: boolean; result?: Record<string, unknown>; session?: Record<string, unknown>; error?: string };
          const result = d.result ?? { status: 'error', message: d.error || 'Tool failed' };
          this.hooks?.onTool?.(name, result, d.session);
          if (name === 'confirm_booking_and_create_ticket' && result.status === 'ticket_created') this.audio.playCue(780);
          responses.push({ id: fc.id || `${name}-${Date.now()}`, name, response: result });
        } catch (err) {
          responses.push({ id: fc.id || `${name}-${Date.now()}`, name, response: { status: 'error', message: err instanceof Error ? err.message : 'Tool failed' } });
        }
      }
      this.toolPending = false;
      this.session?.sendToolResponse({ functionResponses: responses });
      return;
    }

    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) {
      this.audio.stopPlaybackImmediately();
      this.hooks?.onInterrupted?.();
      if (this.aiBuf) this.persist('AI', this.aiBuf);
      this.aiBuf = '';
      this.setState('interrupted');
      window.setTimeout(() => this.state === 'interrupted' && this.setState('listening'), 600);
      return;
    }
    for (const part of sc.modelTurn?.parts || []) {
      if (part.inlineData?.data) {
        if (this.waitingFirstByte && this.lastSpeechAt > 0) {
          this.hooks?.onLatency?.(performance.now() - this.lastSpeechAt);
          this.waitingFirstByte = false;
        }
        this.setState('speaking');
        await this.audio.enqueuePcm24k(part.inlineData.data);
      }
    }
    if (sc.inputTranscription) {
      const t = sc.inputTranscription.text || '';
      this.hooks?.onInterim?.('');
      if (t) {
        this.userBuf += t;
        this.hooks?.onTranscript('USER', t, Boolean(sc.inputTranscription.finished));
      }
      if (sc.inputTranscription.finished) {
        this.persist('USER', this.userBuf);
        this.userBuf = '';
      }
    }
    if (sc.outputTranscription) {
      const t = sc.outputTranscription.text || '';
      if (t) {
        // first AI words close the user's turn
        if (this.userBuf) {
          this.hooks?.onTranscript('USER', '', true);
          this.persist('USER', this.userBuf);
          this.userBuf = '';
        }
        this.aiBuf += t;
        this.hooks?.onTranscript('AI', t, Boolean(sc.outputTranscription.finished));
      }
      if (sc.outputTranscription.finished) {
        this.persist('AI', this.aiBuf);
        this.aiBuf = '';
      }
    }
    if (sc.turnComplete) {
      if (this.aiBuf) {
        this.hooks?.onTranscript('AI', '', true);
        this.persist('AI', this.aiBuf);
        this.aiBuf = '';
      }
      if (!this.audio.isPlaying() && !this.toolPending) this.setState('listening');
    }
  }

  sendVideoFrame(b64Jpeg: string) {
    if (!this.session || this.closedByUser) return;
    try {
      this.session.sendRealtimeInput({ video: { data: b64Jpeg, mimeType: 'image/jpeg' } });
    } catch {
      /* ignore */
    }
  }

  sendText(text: string) {
    if (!this.session) return;
    this.lastSpeechAt = performance.now();
    this.waitingFirstByte = true;
    this.persist('USER', text);
    this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true });
  }

  sendImage(prompt: string, b64: string, mimeType = 'image/jpeg') {
    if (!this.session) return;
    this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { data: b64, mimeType } }] }], turnComplete: true });
  }

  async stop() {
    this.closedByUser = true;
    try {
      this.session?.close();
    } catch {
      /* ignore */
    }
    this.session = null;
    await this.audio.shutdown();
    this.setState('idle');
  }
}

export const customerLive = new GeminiLiveClient();
export const adminLive = new GeminiLiveClient();
