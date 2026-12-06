import crypto from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import type { LiveConnectConfig, LiveServerMessage, Session } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import { apiKeys, liveClientFor } from './gemini.ts';

interface ProxyTicket {
  model: string;
  config: LiveConnectConfig;
  expireAt: number;
  usesLeft: number;
}

const tickets = new Map<string, ProxyTicket>();

function pruneExpiredTickets(): void {
  const now = Date.now();
  for (const [k, v] of tickets) {
    if (v.expireAt <= now || v.usesLeft <= 0) tickets.delete(k);
  }
}

/** Issues a short-lived server-locked ticket used by the browser to open /api/live/ws in Vertex AI mode. */
export function createLiveProxyTicket(model: string, config: LiveConnectConfig, ttlMs = 30 * 60 * 1000): { ticket: string; expireTime: string } {
  pruneExpiredTickets();
  const ticket = crypto.randomBytes(24).toString('base64url');
  const expireAt = Date.now() + ttlMs;
  tickets.set(ticket, { model, config, expireAt, usesLeft: 3 });
  return { ticket, expireTime: new Date(expireAt).toISOString() };
}

function consumeTicket(ticket: string): ProxyTicket | null {
  pruneExpiredTickets();
  const entry = tickets.get(ticket);
  if (!entry || entry.expireAt <= Date.now() || entry.usesLeft <= 0) return null;
  entry.usesLeft -= 1;
  if (entry.usesLeft <= 0) tickets.delete(ticket);
  return entry;
}

/** Attaches the /api/live/ws WebSocket relay onto the HTTP server for Vertex AI Live voice/video sessions. */
export function attachLiveProxy(server: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname !== '/api/live/ws') return;

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      const ticketId = url.searchParams.get('ticket') || '';
      const handle = url.searchParams.get('handle') || '';
      const entry = consumeTicket(ticketId);
      if (!entry) {
        clientWs.close(4401, 'Invalid or expired live session ticket');
        return;
      }

      const keys = apiKeys();
      if (!keys.length) {
        clientWs.close(4503, 'Gemini backend is not configured');
        return;
      }

      let upstream: Session | null = null;
      let closed = false;
      const pendingMessages: Array<Record<string, unknown>> = [];

      const forwardToUpstream = (session: Session, msg: Record<string, unknown>) => {
        if (msg.type === 'realtimeInput' && msg.input) session.sendRealtimeInput(msg.input as Parameters<Session['sendRealtimeInput']>[0]);
        else if (msg.type === 'clientContent' && msg.content) session.sendClientContent(msg.content as Parameters<Session['sendClientContent']>[0]);
        else if (msg.type === 'toolResponse' && msg.response) session.sendToolResponse(msg.response as Parameters<Session['sendToolResponse']>[0]);
      };

      clientWs.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (upstream) forwardToUpstream(upstream, msg);
          else if (pendingMessages.length < 64) pendingMessages.push(msg);
        } catch {
          /* ignore malformed frames */
        }
      });

      const closeBoth = (code = 1000, reason = '') => {
        if (closed) return;
        closed = true;
        try {
          upstream?.close();
        } catch {
          /* already closed */
        }
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close(code, reason);
        }
      };

      clientWs.on('close', () => closeBoth());
      clientWs.on('error', () => closeBoth(1011, 'Client socket error'));

      const ai = liveClientFor(keys[0]);
      const connectConfig: LiveConnectConfig = {
        ...entry.config,
        ...(handle ? { sessionResumption: { handle } } : {}),
      };

      ai.live
        .connect({
          model: entry.model,
          config: connectConfig,
          callbacks: {
            onmessage: (msg: LiveServerMessage) => {
              if (!closed && clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(JSON.stringify(msg));
              }
            },
            onerror: (ev) => {
              console.warn('[live-proxy] upstream error:', ev?.message || ev);
              closeBoth(1011, ev?.message ? String(ev.message).slice(0, 120) : 'Upstream error');
            },
            onclose: (ev) => {
              closeBoth(ev?.code || 1000, ev?.reason ? String(ev.reason).slice(0, 120) : '');
            },
          },
        })
        .then((session) => {
          if (closed) {
            try {
              session.close();
            } catch {
              /* ignore */
            }
            return;
          }
          upstream = session;
          while (pendingMessages.length) {
            const msg = pendingMessages.shift()!;
            forwardToUpstream(session, msg);
          }
        })
        .catch((err) => {
          console.warn('[live-proxy] connect failed:', err instanceof Error ? err.message : String(err));
          closeBoth(1011, err instanceof Error ? err.message.slice(0, 120) : 'Could not connect to Gemini Live');
        });
    });
  });
}
