import type { DatabaseSync } from 'node:sqlite';
import { newId, toIstIso } from '../config.ts';

export interface AuditEntry {
  sessionId?: string | null;
  ticketId?: string | null;
  actor: string;
  eventType: string;
  action: string;
  details?: unknown;
  durationMs?: number | null;
}

/** Append-only audit log: every AI tool call, staff action and login is recorded. */
export function logAudit(db: DatabaseSync, entry: AuditEntry): void {
  db.prepare(
    `INSERT INTO audit_logs (audit_id, session_id, ticket_id, actor, event_type, action, details_json, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('AUD'),
    entry.sessionId ?? null,
    entry.ticketId ?? null,
    entry.actor,
    entry.eventType,
    entry.action.slice(0, 500),
    entry.details ? JSON.stringify(entry.details).slice(0, 4000) : null,
    entry.durationMs ?? null,
    toIstIso()
  );
}
