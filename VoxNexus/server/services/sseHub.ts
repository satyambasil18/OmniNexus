import type { Response } from 'express';

interface SseClient {
  res: Response;
  role: 'USER' | 'ADMIN' | 'AGENT';
  customerId: string | null;
}

const clients = new Set<SseClient>();

export function addSseClient(res: Response, role: SseClient['role'], customerId: string | null): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  const client: SseClient = { res, role, customerId };
  clients.add(client);
  // Heartbeat keeps Cloud Run / proxies from closing idle streams.
  const timer = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(timer);
    }
  }, 25000);
  res.on('close', () => {
    clearInterval(timer);
    clients.delete(client);
  });
}

/**
 * Broadcast an event. Staff always receive everything; a customer only receives events
 * addressed to their own customerId (never other customers' data).
 */
export function broadcastEvent(event: string, payload: unknown, scope: { customerId?: string | null; staffOnly?: boolean } = {}): void {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const c of clients) {
    const isStaff = c.role !== 'USER';
    if (!isStaff) {
      if (scope.staffOnly) continue;
      if (!scope.customerId || scope.customerId !== c.customerId) continue;
    }
    try {
      c.res.write(msg);
    } catch {
      clients.delete(c);
    }
  }
}

export function sseClientCount(): number {
  return clients.size;
}
