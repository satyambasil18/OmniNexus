import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, newId, offsetIstDate, toIstIso } from '../config.ts';
import { logAudit } from './audit.ts';
import { inferApplianceContext } from './catalogue.ts';
import { notifyCustomer } from './notifications.ts';
import { broadcastEvent } from './sseHub.ts';
import { createTicket } from './ticketService.ts';
import { detectSafetyRisk } from './triageEngine.ts';

/**
 * Human support paths: helpline info, callback booking, manual request form and live human handoff.
 * These are the fallback ladder when the AI cannot (or should not) finish the job.
 */

export function helplineInfo() {
  return {
    helpline: CONFIG.HELPLINE_NUMBER,
    hours: CONFIG.HELPLINE_HOURS,
    whatsapp: CONFIG.WHATSAPP_NUMBER,
    email: CONFIG.SUPPORT_EMAIL,
    emergency_note: 'For fire, smoke, gas smell or electric shock: switch off the main power from a safe distance and call 112.',
    demo_notice: 'Demo contact details. Replace with real numbers before production.',
  };
}

function customerOrThrow(db: DatabaseSync, customerId: string) {
  const c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId) as Record<string, unknown> | undefined;
  if (!c) throw new Error('Customer not found.');
  return c;
}

// ---------------------------------------------------------------- callbacks
export function bookCallback(
  db: DatabaseSync,
  input: { customerId: string; reason: string; preferredDate?: string; preferredWindow?: string; language?: string; source: string; sessionId?: string | null; ticketId?: string | null }
) {
  const c = customerOrThrow(db, input.customerId);
  const id = newId('CB');
  const now = toIstIso();
  const urgent = detectSafetyRisk(input.reason);
  const date = input.preferredDate || offsetIstDate(0);
  const window = input.preferredWindow || (urgent ? 'ASAP (within 30 min)' : 'Next available');
  db.prepare(`INSERT INTO callback_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', NULL, NULL, ?, ?)`).run(
    id, input.customerId, String(c.name), String(c.phone_masked), String(c.city), input.language || String(c.preferred_language), date, window, input.reason.slice(0, 500), input.source, input.sessionId ?? null, input.ticketId ?? null, now, now
  );
  logAudit(db, { sessionId: input.sessionId, actor: input.source === 'AI_ASSISTANT' ? 'AI' : 'USER', eventType: 'CALLBACK_BOOKED', action: `${id} for ${c.name}: ${input.reason.slice(0, 80)}` });
  notifyCustomer(db, input.customerId, 'CALLBACK', 'Callback booked', `A FixNexus agent will call you on ${date}, ${window} in ${input.language || c.preferred_language}. Reference ${id}.`, '/support');
  const row = db.prepare('SELECT * FROM callback_requests WHERE callback_id = ?').get(id);
  broadcastEvent('callback_updated', row, { customerId: input.customerId });
  return row as Record<string, unknown>;
}

export function updateCallback(db: DatabaseSync, id: string, status: string, agent: string, notes?: string) {
  const row = db.prepare('SELECT * FROM callback_requests WHERE callback_id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Callback ${id} not found.`);
  db.prepare('UPDATE callback_requests SET status = ?, assigned_agent = ?, agent_notes = COALESCE(?, agent_notes), updated_at = ? WHERE callback_id = ?').run(status, agent, notes ?? null, toIstIso(), id);
  logAudit(db, { actor: agent, eventType: 'CALLBACK_UPDATED', action: `${id} -> ${status}` });
  if (status === 'SCHEDULED') notifyCustomer(db, String(row.customer_id), 'CALLBACK', 'Callback confirmed', `${agent} will call you on ${row.preferred_date}, ${row.preferred_window}.`, '/support');
  const updated = db.prepare('SELECT * FROM callback_requests WHERE callback_id = ?').get(id) as Record<string, unknown>;
  broadcastEvent('callback_updated', updated, { customerId: String(row.customer_id) });
  return updated;
}

// ---------------------------------------------------------------- manual support request form
export function createSupportRequest(
  db: DatabaseSync,
  input: {
    customerId: string; orderId?: string | null; applianceType?: string; brand?: string; modelNumber?: string | null; category: string; urgency: string;
    description: string; descriptionLanguage: string; contactPreference: string; preferredWindow: string; attachments?: string[];
  }
) {
  const c = customerOrThrow(db, input.customerId);
  let type = input.applianceType || '';
  let brand = input.brand || '';
  let model = input.modelNumber || null;
  if (input.orderId) {
    const o = db.prepare('SELECT * FROM orders WHERE order_id = ? AND customer_id = ?').get(input.orderId, input.customerId) as Record<string, unknown> | undefined;
    if (o) {
      type = String(o.appliance_type);
      brand = String(o.brand);
      model = String(o.model_number);
    }
  }
  const ctx = inferApplianceContext(db, input.description, brand, type);
  const urgency = detectSafetyRisk(input.description) ? 'EMERGENCY' : input.urgency;
  const id = newId('REQ');
  const now = toIstIso();
  db.prepare(`INSERT INTO support_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', NULL, NULL, ?, ?)`).run(
    id, input.customerId, String(c.name), String(c.city), input.orderId ?? null, ctx.applianceType || 'Not specified', ctx.brand || 'Not specified', model, input.category, urgency,
    input.description.slice(0, 2000), input.descriptionLanguage, input.contactPreference, input.preferredWindow, JSON.stringify((input.attachments || []).slice(0, 3)), now, now
  );
  logAudit(db, { actor: 'USER', eventType: 'SUPPORT_REQUEST', action: `${id} (${urgency}) ${ctx.brand} ${ctx.applianceType}` });
  notifyCustomer(db, input.customerId, 'REQUEST', 'Request received', `Reference ${id}. Our team will ${input.contactPreference === 'PHONE_CALL' ? 'call' : 'message'} you ${urgency === 'EMERGENCY' ? 'right away' : `in the ${input.preferredWindow} window`}.`, '/support');
  const row = db.prepare('SELECT * FROM support_requests WHERE request_id = ?').get(id) as Record<string, unknown>;
  broadcastEvent('request_updated', row, { customerId: input.customerId });
  return row;
}

export function updateSupportRequest(db: DatabaseSync, id: string, status: string, agent: string) {
  const row = db.prepare('SELECT * FROM support_requests WHERE request_id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) throw new Error(`Request ${id} not found.`);
  db.prepare('UPDATE support_requests SET status = ?, assigned_agent = ?, updated_at = ? WHERE request_id = ?').run(status, agent, toIstIso(), id);
  logAudit(db, { actor: agent, eventType: 'SUPPORT_REQUEST_UPDATED', action: `${id} -> ${status}` });
  const updated = db.prepare('SELECT * FROM support_requests WHERE request_id = ?').get(id) as Record<string, unknown>;
  broadcastEvent('request_updated', updated, { customerId: String(row.customer_id) });
  return updated;
}

/** Turn a manual request into a real ticket (technician auto-assigned by the same engine). */
export function convertRequestToTicket(db: DatabaseSync, id: string, agent: string) {
  const r = db.prepare('SELECT * FROM support_requests WHERE request_id = ?').get(id) as Record<string, unknown> | undefined;
  if (!r) throw new Error(`Request ${id} not found.`);
  if (r.ticket_id) throw new Error(`${id} is already converted to ${r.ticket_id}.`);
  const c = customerOrThrow(db, String(r.customer_id));
  const ticket = createTicket(db, {
    customerId: String(r.customer_id), orderId: (r.order_id as string) || null, applianceType: String(r.appliance_type), brand: String(r.brand), modelNumber: (r.model_number as string) || null,
    issueSummary: String(r.description), channel: 'FORM', customerLanguage: String(r.description_language), techLanguage: String(c.preferred_language === 'English' ? 'Hindi' : c.preferred_language),
    createdBy: agent, triageDecision: r.urgency === 'EMERGENCY' ? 'ESCALATE_TO_HUMAN' : undefined,
  });
  db.prepare(`UPDATE support_requests SET status = 'CONVERTED', ticket_id = ?, assigned_agent = ?, updated_at = ? WHERE request_id = ?`).run(String(ticket.ticket_id), agent, toIstIso(), id);
  broadcastEvent('request_updated', { ...r, status: 'CONVERTED', ticket_id: ticket.ticket_id }, { customerId: String(r.customer_id) });
  return ticket;
}

// ---------------------------------------------------------------- live human handoff
export function startHandoff(db: DatabaseSync, input: { customerId: string; reason: string; sessionId?: string | null; language?: string; transcript?: Array<{ speaker: string; text: string }> }) {
  const c = customerOrThrow(db, input.customerId);
  const existing = db.prepare(`SELECT * FROM handoffs WHERE customer_id = ? AND status IN ('WAITING','ACTIVE') ORDER BY created_at DESC LIMIT 1`).get(input.customerId) as Record<string, unknown> | undefined;
  if (existing) return { handoff: existing, queuePosition: queuePosition(db, String(existing.handoff_id)), reused: true };
  const id = newId('HND');
  const now = toIstIso();
  const urgent = detectSafetyRisk(input.reason) || (input.transcript || []).some((m) => detectSafetyRisk(m.text));
  db.prepare(`INSERT INTO handoffs VALUES (?, ?, ?, ?, ?, ?, ?, 'WAITING', NULL, ?, ?, ?)`).run(
    id, input.customerId, String(c.name), input.sessionId ?? null, input.reason.slice(0, 400), input.language || String(c.preferred_language), urgent ? 'URGENT' : 'NORMAL', JSON.stringify((input.transcript || []).slice(-20)), now, now
  );
  db.prepare(`INSERT INTO handoff_messages VALUES (?, ?, 'SYSTEM', 'FixNexus AI', ?, ?)`).run(newId('HM'), id, `Transferred from the AI assistant. Reason: ${input.reason}`, now);
  logAudit(db, { sessionId: input.sessionId, actor: 'AI', eventType: 'HUMAN_HANDOFF', action: `${id} ${urgent ? 'URGENT ' : ''}${c.name}: ${input.reason.slice(0, 80)}` });
  const handoff = db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(id) as Record<string, unknown>;
  broadcastEvent('handoff_updated', handoff, { customerId: input.customerId });
  return { handoff, queuePosition: queuePosition(db, id), reused: false };
}

export function queuePosition(db: DatabaseSync, handoffId: string): number {
  const rows = db.prepare(`SELECT handoff_id FROM handoffs WHERE status = 'WAITING' ORDER BY CASE priority WHEN 'URGENT' THEN 0 ELSE 1 END, created_at`).all() as Array<{ handoff_id: string }>;
  const idx = rows.findIndex((r) => r.handoff_id === handoffId);
  return idx < 0 ? 0 : idx + 1;
}

export function handoffMessages(db: DatabaseSync, handoffId: string) {
  return db.prepare('SELECT * FROM handoff_messages WHERE handoff_id = ? ORDER BY created_at, msg_id').all(handoffId);
}

export function postHandoffMessage(db: DatabaseSync, handoffId: string, speaker: 'USER' | 'AGENT' | 'SYSTEM', author: string, text: string) {
  const h = db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(handoffId) as Record<string, unknown> | undefined;
  if (!h) throw new Error('Conversation not found.');
  if (h.status === 'RESOLVED') throw new Error('This conversation is closed. Start a new one from Support.');
  const now = toIstIso();
  const id = newId('HM');
  db.prepare(`INSERT INTO handoff_messages VALUES (?, ?, ?, ?, ?, ?)`).run(id, handoffId, speaker, author, text.slice(0, 2000), now);
  if (speaker === 'AGENT' && h.status === 'WAITING') db.prepare(`UPDATE handoffs SET status = 'ACTIVE', claimed_by = ?, updated_at = ? WHERE handoff_id = ?`).run(author, now, handoffId);
  else db.prepare('UPDATE handoffs SET updated_at = ? WHERE handoff_id = ?').run(now, handoffId);
  const msg = { msg_id: id, handoff_id: handoffId, speaker, author, text, created_at: now };
  broadcastEvent('handoff_message', msg, { customerId: String(h.customer_id) });
  return msg;
}

export function updateHandoff(db: DatabaseSync, handoffId: string, status: 'ACTIVE' | 'RESOLVED' | 'CALLBACK', agent: string) {
  const h = db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(handoffId) as Record<string, unknown> | undefined;
  if (!h) throw new Error('Conversation not found.');
  if (h.status === 'RESOLVED') throw new Error('Conversation already closed.');
  const note = status === 'ACTIVE' ? `${agent} joined the conversation.` : status === 'RESOLVED' ? `${agent} closed the conversation.` : `${agent} scheduled a callback.`;
  postHandoffMessage(db, handoffId, 'SYSTEM', 'FixNexus', note);
  db.prepare('UPDATE handoffs SET status = ?, claimed_by = COALESCE(claimed_by, ?), updated_at = ? WHERE handoff_id = ?').run(status, agent, toIstIso(), handoffId);
  if (status === 'RESOLVED' && h.session_id) {
    db.prepare('UPDATE triage_sessions SET safety_triggered = 0 WHERE session_id = ?').run(String(h.session_id));
    broadcastEvent('session_updated', { sessionId: String(h.session_id), safetyReleased: true }, { customerId: String(h.customer_id) });
  }
  logAudit(db, { actor: agent, eventType: 'HANDOFF_UPDATED', action: `${handoffId} -> ${status}` });
  const updated = db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(handoffId) as Record<string, unknown>;
  broadcastEvent('handoff_updated', updated, { customerId: String(h.customer_id) });
  return updated;
}
