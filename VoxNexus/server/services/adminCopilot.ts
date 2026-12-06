import { reviewRegistration } from './deviceRegistration.ts';
import { Type, type FunctionDeclaration } from '@google/genai';
import { DatabaseSync } from 'node:sqlite';
import { CONFIG, newId, offsetIstIso, toIstIso } from '../config.ts';
import { TICKET_STATUSES, type TicketStatus } from '../db/schema.ts';
import { adminSystemInstruction } from './agentPrompts.ts';
import { logAudit } from './audit.ts';
import { fastThinking, gemini, withModelFallback, withTimeout } from './gemini.ts';
import { verifyPassword } from './security.ts';
import { broadcastEvent } from './sseHub.ts';
import { convertRequestToTicket, updateCallback } from './supportService.ts';
import { addTicketNote, changeStatus, getTicket, OPEN_STATUSES, reassignTechnician, slaState, TRANSITIONS } from './ticketService.ts';
import { findTechnicians } from './triageEngine.ts';

/**
 * Support-admin copilot: read tools answer from the database; write tools only PROPOSE an action.
 * A proposed action executes after the staff member re-enters their password (max 3 attempts, 10 min expiry).
 */

const S = Type.STRING;
const N = Type.NUMBER;
const B = Type.BOOLEAN;
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: Type.OBJECT, properties, required } as never);

export const ADMIN_TOOLS: FunctionDeclaration[] = [
  { name: 'search_tickets', description: 'Search tickets by status, city, brand, appliance, priority, SLA risk, customer name or free text.', parameters: obj({ status: { type: S, enum: ['OPEN', ...TICKET_STATUSES], description: 'OPEN = every unresolved ticket (NEW, BOOKED, ASSIGNED, ON_THE_WAY, IN_PROGRESS, AWAITING_PARTS, ESCALATED). Use OPEN whenever the user says open, pending, active or unresolved.' }, city: { type: S }, brand: { type: S }, appliance_type: { type: S }, priority: { type: S }, sla: { type: S, enum: ['BREACHED', 'AT_RISK', 'ON_TRACK'] }, text: { type: S }, limit: { type: N } }) },
  { name: 'get_ticket_details', description: 'Full record and timeline of one ticket.', parameters: obj({ ticket_id: { type: S } }, ['ticket_id']) },
  { name: 'get_dashboard_stats', description: 'Live KPIs: open tickets by status, SLA breaches, callbacks waiting, requests, handoffs, low stock, today volume, average rating.', parameters: obj({}) },
  { name: 'list_callbacks', description: 'Callback requests, newest first. Filter by status (REQUESTED, SCHEDULED, CALLED, NO_ANSWER, CLOSED; "waiting" = REQUESTED or SCHEDULED), language or city.', parameters: obj({ status: { type: S }, language: { type: S }, city: { type: S } }) },
  { name: 'list_support_requests', description: 'Manual support form requests.', parameters: obj({ status: { type: S }, urgency: { type: S } }) },
  { name: 'list_live_handoffs', description: 'Customers waiting for or chatting with a human agent.', parameters: obj({}) },
  { name: 'find_technicians_for_ticket', description: 'Best alternative technicians for a ticket.', parameters: obj({ ticket_id: { type: S } }, ['ticket_id']) },
  { name: 'check_part_stock', description: 'Spare part stock by SKU, part name, brand, appliance, or stock status. Use status=OUT_OF_STOCK (or NEEDS_ORDER) for zero-stock / out-of-stock items, or status=LOW_STOCK for low stock.', parameters: obj({ query: { type: S }, status: { type: S, enum: ['OUT_OF_STOCK', 'NEEDS_ORDER', 'LOW_STOCK', 'IN_STOCK'] }, limit: { type: N } }) },
  { name: 'propose_ticket_status_change', description: 'Prepare a status change (e.g. RESOLVED, CLOSED, CANCELLED, ON_THE_WAY). Needs password confirmation.', parameters: obj({ ticket_id: { type: S }, new_status: { type: S, enum: [...TICKET_STATUSES] }, note: { type: S } }, ['ticket_id', 'new_status']) },
  { name: 'propose_ticket_reassign', description: 'Prepare a technician reassignment. Needs password confirmation.', parameters: obj({ ticket_id: { type: S }, tech_id: { type: S } }, ['ticket_id', 'tech_id']) },
  { name: 'propose_customer_note', description: 'Prepare a note on a ticket (customer-visible or internal). Needs password confirmation.', parameters: obj({ ticket_id: { type: S }, note: { type: S }, visible_to_customer: { type: B } }, ['ticket_id', 'note']) },
  { name: 'propose_callback_update', description: 'Prepare a callback status change (SCHEDULED, CALLED, NO_ANSWER, CLOSED). Needs password confirmation.', parameters: obj({ callback_id: { type: S }, status: { type: S, enum: ['SCHEDULED', 'CALLED', 'NO_ANSWER', 'CLOSED'] }, notes: { type: S } }, ['callback_id', 'status']) },
  { name: 'propose_convert_request', description: 'Prepare converting a manual support request into a ticket. Needs password confirmation.', parameters: obj({ request_id: { type: S } }, ['request_id']) },
  { name: 'ticket_breakdown', description: 'Aggregate tickets into a table: counts, open, resolved, SLA breached, average rating, revenue and customer savings grouped by one dimension. Use for "how many", "which city/brand has most", trends by day and comparisons.', parameters: obj({ group_by: { type: S, enum: ['status', 'priority', 'city', 'brand', 'appliance_type', 'provider_type', 'technician', 'created_day', 'warranty_status', 'channel', 'customer_language'] }, status: { type: S, enum: ['OPEN', ...TICKET_STATUSES], description: 'OPEN = every unresolved ticket (NEW, BOOKED, ASSIGNED, ON_THE_WAY, IN_PROGRESS, AWAITING_PARTS, ESCALATED). Use OPEN whenever the user says open, pending, active or unresolved.' }, city: { type: S }, brand: { type: S }, appliance_type: { type: S }, priority: { type: S }, days: { type: N }, sort_by: { type: S, enum: ['tickets', 'open', 'sla_breached', 'avg_rating', 'revenue_inr'] }, limit: { type: N } }, ['group_by']) },
  { name: 'run_readonly_sql', description: 'Run ONE read-only SQLite SELECT over the support database when the other tools cannot answer (joins, custom filters, rankings). Tables: tickets, ticket_events, technicians, tech_slots, parts_inventory (stock_status is IN_STOCK, LOW_STOCK, or NEEDS_ORDER when stock_qty = 0 / out of stock), purchase_orders, callback_requests, support_requests, handoffs, customers (no passwords), orders, brands, appliance_types, warranty_offers, care_plans, subscriptions. Returns up to 50 rows.', parameters: obj({ sql: { type: S }, purpose: { type: S } }, ['sql']) },
  { name: 'draft_customer_reply', description: 'Draft a short message to the customer of a ticket in their language (not sent).', parameters: obj({ ticket_id: { type: S }, intent: { type: S } }, ['ticket_id', 'intent']) },
];

export interface StaffCtx {
  staffId: string;
  username: string;
  displayName: string;
  role: string;
}

// ------------------------------------------------------------------ pending actions
export function proposeAction(db: DatabaseSync, staff: StaffCtx, type: string, targetId: string, payload: Record<string, unknown>, summary: string, source: string) {
  const id = newId('ACT');
  db.prepare(`INSERT INTO pending_actions VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?, NULL)`).run(id, staff.staffId, type, targetId, JSON.stringify(payload), summary, source, toIstIso(), offsetIstIso(CONFIG.PENDING_ACTION_TTL_MINUTES));
  logAudit(db, { actor: staff.username, eventType: 'ACTION_PROPOSED', action: `${id}: ${summary} (via ${source})` });
  const action = { action_id: id, action_type: type, target_id: targetId, summary, status: 'PENDING', expires_in_minutes: CONFIG.PENDING_ACTION_TTL_MINUTES };
  broadcastEvent('action_pending', { ...action, staff_id: staff.staffId }, { staffOnly: true });
  return action;
}

function validateProposal(db: DatabaseSync, type: string, payload: Record<string, unknown>): string | null {
  if (type === 'TICKET_STATUS') {
    const t = getTicket(db, String(payload.ticket_id));
    if (!t) return `Ticket ${payload.ticket_id} not found.`;
    const to = String(payload.new_status) as TicketStatus;
    if (!TRANSITIONS[String(t.status) as TicketStatus]?.includes(to)) return `${t.ticket_id} is ${t.status}; it cannot move to ${to}. Allowed: ${TRANSITIONS[String(t.status) as TicketStatus].join(', ') || 'none'}.`;
  }
  if (type === 'TICKET_REASSIGN' || type === 'TICKET_NOTE') {
    if (!getTicket(db, String(payload.ticket_id))) return `Ticket ${payload.ticket_id} not found.`;
  }
  if (type === 'TICKET_REASSIGN' && !db.prepare('SELECT 1 FROM technicians WHERE tech_id = ?').get(String(payload.tech_id))) return `Technician ${payload.tech_id} not found.`;
  if (type === 'CALLBACK_UPDATE' && !db.prepare('SELECT 1 FROM callback_requests WHERE callback_id = ?').get(String(payload.callback_id))) return `Callback ${payload.callback_id} not found.`;
  if (type === 'CONVERT_REQUEST') {
    const r = db.prepare('SELECT ticket_id FROM support_requests WHERE request_id = ?').get(String(payload.request_id)) as { ticket_id: string | null } | undefined;
    if (!r) return `Request ${payload.request_id} not found.`;
    if (r.ticket_id) return `${payload.request_id} is already ticket ${r.ticket_id}.`;
  }
  if (type === 'DEVICE_REVIEW') {
    if (!['APPROVE', 'REJECT'].includes(String(payload.decision))) return 'Decision must be APPROVE or REJECT.';
    const r = db.prepare('SELECT review_status FROM device_registrations WHERE draft_id = ?').get(String(payload.draft_id)) as { review_status: string } | undefined;
    if (!r) return `Registration ${payload.draft_id} not found.`;
    if (r.review_status !== 'PENDING') return `${payload.draft_id} is not waiting for review.`;
  }
  if (type === 'PURCHASE_ORDER') {
    if (!db.prepare('SELECT 1 FROM parts_inventory WHERE sku = ?').get(String(payload.sku))) return `SKU ${payload.sku} not found.`;
    const q = Number(payload.qty);
    if (!Number.isFinite(q) || q < 1 || q > 200) return 'Quantity must be between 1 and 200.';
  }
  return null;
}

export function placePurchaseOrder(db: DatabaseSync, sku: string, qty: number, actor: string) {
  const part = db.prepare('SELECT * FROM parts_inventory WHERE sku = ?').get(sku) as Record<string, unknown>;
  const poId = newId('PO');
  db.prepare(`INSERT INTO purchase_orders VALUES (?, ?, ?, ?, ?, ?, 'ORDERED', ?, ?)`).run(poId, sku, String(part.part_name), String(part.warehouse_city), qty, String(part.supplier_name), actor, toIstIso());
  db.prepare('UPDATE parts_inventory SET pending_po_qty = pending_po_qty + ? WHERE sku = ?').run(qty, sku);
  logAudit(db, { actor, eventType: 'PURCHASE_ORDER', action: `${poId}: ${qty} x ${part.part_name} (${sku}) for ${part.warehouse_city}` });
  const updated = db.prepare('SELECT * FROM parts_inventory WHERE sku = ?').get(sku);
  broadcastEvent('inventory_updated', updated, { staffOnly: true });
  return { po_id: poId, item: updated };
}

const SUMMARIES: Record<string, (p: Record<string, unknown>) => string> = {
  TICKET_STATUS: (p) => `Change ${p.ticket_id} to ${p.new_status}${p.note ? ` ("${String(p.note).slice(0, 60)}")` : ''}`,
  TICKET_REASSIGN: (p) => `Reassign ${p.ticket_id} to technician ${p.tech_id}`,
  TICKET_NOTE: (p) => `Add ${p.visible_to_customer === false ? 'internal' : 'customer-visible'} note on ${p.ticket_id}: "${String(p.note).slice(0, 80)}"`,
  CALLBACK_UPDATE: (p) => `Mark callback ${p.callback_id} as ${p.status}`,
  CONVERT_REQUEST: (p) => `Convert request ${p.request_id} into a repair ticket`,
  PURCHASE_ORDER: (p) => `Order ${p.qty} x ${p.sku}`,
  DEVICE_REVIEW: (p) => `${p.decision === 'APPROVE' ? 'Approve' : 'Reject'} invoice verification ${p.draft_id}`,
};

/** Used by the console UI buttons: same password-gated pipeline as the copilot. */
export function proposeDirect(db: DatabaseSync, staff: StaffCtx, type: string, payload: Record<string, unknown>, source = 'CONSOLE_UI') {
  if (!SUMMARIES[type]) throw Object.assign(new Error('Unknown action type.'), { status: 400 });
  const err = validateProposal(db, type, payload);
  if (err) throw Object.assign(new Error(err), { status: 422 });
  const target = String(payload.ticket_id || payload.callback_id || payload.request_id || payload.sku || payload.draft_id || '');
  return proposeAction(db, staff, type, target, payload, SUMMARIES[type](payload), source);
}

export function proposeFromTool(db: DatabaseSync, staff: StaffCtx, name: string, args: Record<string, unknown>, source: string) {
  const map: Record<string, { type: string; target: () => string; summary: () => string }> = {
    propose_ticket_status_change: { type: 'TICKET_STATUS', target: () => String(args.ticket_id), summary: () => `Change ${args.ticket_id} to ${args.new_status}${args.note ? ` ("${args.note}")` : ''}` },
    propose_ticket_reassign: { type: 'TICKET_REASSIGN', target: () => String(args.ticket_id), summary: () => `Reassign ${args.ticket_id} to technician ${args.tech_id}` },
    propose_customer_note: { type: 'TICKET_NOTE', target: () => String(args.ticket_id), summary: () => `Add ${args.visible_to_customer === false ? 'internal' : 'customer-visible'} note on ${args.ticket_id}: "${String(args.note).slice(0, 80)}"` },
    propose_callback_update: { type: 'CALLBACK_UPDATE', target: () => String(args.callback_id), summary: () => `Mark callback ${args.callback_id} as ${args.status}` },
    propose_convert_request: { type: 'CONVERT_REQUEST', target: () => String(args.request_id), summary: () => `Convert request ${args.request_id} into a repair ticket` },
  };
  const m = map[name];
  if (!m) throw new Error(`Unknown proposal ${name}`);
  const normalised = { ...args, ticket_id: args.ticket_id ? String(args.ticket_id).toUpperCase().replace(/^TKT\s?-?/, 'TKT-') : undefined };
  const err = validateProposal(db, m.type, normalised);
  if (err) return { status: 'invalid', message: err };
  const action = proposeAction(db, staff, m.type, m.target().toUpperCase(), normalised, m.summary().replace(String(args.ticket_id), String(normalised.ticket_id ?? args.ticket_id)), source);
  return { ...action, status: 'password_required', message: 'Pending. The staff member must confirm with their password before this runs.' };
}

export function confirmAction(db: DatabaseSync, staff: StaffCtx, actionId: string, password: string) {
  const a = db.prepare('SELECT * FROM pending_actions WHERE action_id = ?').get(actionId) as Record<string, unknown> | undefined;
  if (!a || a.staff_id !== staff.staffId) throw Object.assign(new Error('Action not found.'), { status: 404 });
  if (a.status !== 'PENDING') throw Object.assign(new Error(`Action is already ${String(a.status).toLowerCase()}.`), { status: 409 });
  if (String(a.expires_at) < toIstIso()) {
    db.prepare(`UPDATE pending_actions SET status = 'EXPIRED' WHERE action_id = ?`).run(actionId);
    throw Object.assign(new Error('Action expired. Ask the copilot again.'), { status: 410 });
  }
  const row = db.prepare('SELECT password_hash, password_salt FROM staff_users WHERE staff_id = ?').get(staff.staffId) as { password_hash: string; password_salt: string };
  if (!verifyPassword(password, row.password_hash, row.password_salt)) {
    const attempts = Number(a.attempts) + 1;
    const lock = attempts >= CONFIG.MAX_PASSWORD_ATTEMPTS;
    db.prepare(`UPDATE pending_actions SET attempts = ?, status = ? WHERE action_id = ?`).run(attempts, lock ? 'FAILED' : 'PENDING', actionId);
    logAudit(db, { actor: staff.username, eventType: 'ACTION_PASSWORD_FAILED', action: `${actionId} attempt ${attempts}` });
    throw Object.assign(new Error(lock ? 'Too many wrong passwords. The action was cancelled.' : `Wrong password. ${CONFIG.MAX_PASSWORD_ATTEMPTS - attempts} attempt(s) left.`), { status: 403 });
  }
  const p = JSON.parse(String(a.payload_json)) as Record<string, unknown>;
  const actor = staff.username;
  let result: unknown;
  try {
    switch (a.action_type) {
      case 'TICKET_STATUS':
        result = changeStatus(db, String(p.ticket_id), String(p.new_status) as TicketStatus, actor, p.note ? String(p.note) : undefined);
        break;
      case 'TICKET_REASSIGN':
        result = reassignTechnician(db, String(p.ticket_id), String(p.tech_id), actor);
        break;
      case 'TICKET_NOTE':
        addTicketNote(db, String(p.ticket_id), actor, String(p.note), p.visible_to_customer !== false);
        result = getTicket(db, String(p.ticket_id));
        break;
      case 'CALLBACK_UPDATE':
        result = updateCallback(db, String(p.callback_id), String(p.status), actor, p.notes ? String(p.notes) : undefined);
        break;
      case 'CONVERT_REQUEST':
        result = convertRequestToTicket(db, String(p.request_id), actor);
        break;
      case 'DEVICE_REVIEW':
        result = reviewRegistration(db, String(p.draft_id), String(p.decision) as 'APPROVE' | 'REJECT', actor, p.note ? String(p.note) : undefined);
        break;
      case 'PURCHASE_ORDER':
        result = placePurchaseOrder(db, String(p.sku), Number(p.qty), actor);
        break;
      default:
        throw new Error('Unsupported action.');
    }
  } catch (err) {
    db.prepare(`UPDATE pending_actions SET status = 'FAILED', executed_at = ? WHERE action_id = ?`).run(toIstIso(), actionId);
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), { status: 422 });
  }
  db.prepare(`UPDATE pending_actions SET status = 'EXECUTED', executed_at = ? WHERE action_id = ?`).run(toIstIso(), actionId);
  logAudit(db, { actor, eventType: 'ACTION_EXECUTED', action: `${actionId}: ${a.summary}` });
  broadcastEvent('action_executed', { action_id: actionId, summary: a.summary }, { staffOnly: true });
  return { status: 'EXECUTED', action_id: actionId, summary: a.summary, result };
}

export function cancelAction(db: DatabaseSync, staff: StaffCtx, actionId: string) {
  db.prepare(`UPDATE pending_actions SET status = 'CANCELLED' WHERE action_id = ? AND staff_id = ? AND status = 'PENDING'`).run(actionId, staff.staffId);
  logAudit(db, { actor: staff.username, eventType: 'ACTION_CANCELLED', action: actionId });
  return { status: 'CANCELLED', action_id: actionId };
}

// ------------------------------------------------------------------ read tools
export function dashboardStats(db: DatabaseSync, assignedAgent?: string) {
  const tWhere = assignedAgent ? ' WHERE assigned_agent = ?' : '';
  const tAnd = assignedAgent ? ' AND assigned_agent = ?' : '';
  const tPs = assignedAgent ? [assignedAgent] : [];
  const byStatus = db.prepare(`SELECT status, COUNT(*) AS c FROM tickets${tWhere} GROUP BY status`).all(...tPs) as Array<{ status: string; c: number }>;
  const open = db.prepare(`SELECT * FROM tickets WHERE status IN (${OPEN_STATUSES.map(() => '?').join(',')})${tAnd}`).all(...OPEN_STATUSES, ...tPs) as Array<Record<string, unknown>>;
  const sla = open.map(slaState);
  const today = toIstIso().slice(0, 10);
  const q = (sql: string, ...a: string[]) => (db.prepare(sql).get(...a) as { c: number }).c;
  const hAgentCond = assignedAgent ? ` AND (claimed_by = ? OR claimed_by LIKE ?)` : '';
  const hAgentPs = assignedAgent ? [assignedAgent, `%${assignedAgent.replace(/^agent\./, '')}%`] : [];
  return {
    total_tickets: byStatus.reduce((s, r) => s + r.c, 0),
    open_tickets: open.length,
    by_status: Object.fromEntries(byStatus.map((r) => [r.status, r.c])),
    sla_breached: sla.filter((s) => s.state === 'BREACHED').length,
    sla_at_risk: sla.filter((s) => s.state === 'AT_RISK').length,
    p1_open: open.filter((t) => t.priority === 'P1').length,
    created_today: q(`SELECT COUNT(*) AS c FROM tickets WHERE substr(created_at,1,10) = ?${tAnd}`, today, ...tPs),
    resolved_today: q(`SELECT COUNT(*) AS c FROM tickets WHERE substr(resolved_at,1,10) = ?${tAnd}`, today, ...tPs),
    callbacks_waiting: q(`SELECT COUNT(*) AS c FROM callback_requests WHERE status IN ('REQUESTED','SCHEDULED')${tAnd}`, ...tPs),
    requests_new: q(`SELECT COUNT(*) AS c FROM support_requests WHERE status IN ('NEW','IN_REVIEW')${tAnd}`, ...tPs),
    handoffs_waiting: assignedAgent ? 0 : q(`SELECT COUNT(*) AS c FROM handoffs WHERE status = 'WAITING'`),
    handoffs_active: q(`SELECT COUNT(*) AS c FROM handoffs WHERE status = 'ACTIVE'${hAgentCond}`, ...hAgentPs),
    parts_needs_order: assignedAgent ? 0 : q(`SELECT COUNT(*) AS c FROM parts_inventory WHERE stock_status = 'NEEDS_ORDER'`),
    parts_low: assignedAgent ? 0 : q(`SELECT COUNT(*) AS c FROM parts_inventory WHERE stock_status = 'LOW_STOCK'`),
    avg_rating: Number(((db.prepare(`SELECT AVG(rating) AS a FROM tickets WHERE rating IS NOT NULL${tAnd}`).get(...tPs) as { a: number | null }).a ?? 0).toFixed(2)),
    total_saved_inr: (db.prepare(`SELECT SUM(saving_inr) AS s FROM tickets${tWhere}`).get(...tPs) as { s: number | null }).s ?? 0,
  };
}

export function searchTickets(db: DatabaseSync, f: Record<string, unknown>, assignedAgent?: string) {
  const where: string[] = [];
  const params: string[] = [];
  const add = (sql: string, v: unknown) => {
    if (v === undefined || v === null || v === '') return;
    where.push(sql);
    params.push(String(v));
  };
  if (assignedAgent) add('assigned_agent = ?', assignedAgent);
  const status = f.status ? String(f.status).toUpperCase().replace(/\s+/g, '_') : '';
  if (status === 'OPEN') where.push(`status IN (${OPEN_STATUSES.map((s) => `'${s}'`).join(',')})`);
  else add('status = ?', status);
  add('LOWER(customer_city) = LOWER(?)', f.city);
  add('LOWER(brand) = LOWER(?)', f.brand);
  add('LOWER(appliance_type) LIKE LOWER(?)', f.appliance_type ? `%${f.appliance_type}%` : '');
  add('priority = ?', f.priority);
  if (f.text) {
    where.push('(LOWER(issue_summary) LIKE LOWER(?) OR LOWER(customer_name) LIKE LOWER(?) OR LOWER(brand) LIKE LOWER(?) OR ticket_id = UPPER(?))');
    params.push(`%${f.text}%`, `%${f.text}%`, `%${f.text}%`, String(f.text));
  }
  let rows = db.prepare(`SELECT * FROM tickets ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 400`).all(...params) as Array<Record<string, unknown>>;
  if (f.sla) rows = rows.filter((t) => slaState(t).state === f.sla);
  const limit = Math.min(Number(f.limit) || 10, 200);
  return {
    total_matches: rows.length,
    tickets: rows.slice(0, limit).map((t) => ({ ticket_id: t.ticket_id, status: t.status, priority: t.priority, customer: t.customer_name, city: t.customer_city, device: `${t.brand} ${t.appliance_type}`, issue: String(t.issue_summary).slice(0, 90), tech: t.tech_name, slot: `${t.slot_date ?? ''} ${t.slot_window ?? ''}`.trim(), sla: slaState(t).state, created_at: t.created_at })),
  };
}

const GROUPS: Record<string, string> = {
  status: 'status', priority: 'priority', city: 'customer_city', brand: 'brand', appliance_type: 'appliance_type', provider_type: 'provider_type',
  technician: "COALESCE(tech_name, 'Unassigned')", created_day: 'substr(created_at,1,10)', warranty_status: 'warranty_status', channel: 'channel', customer_language: 'customer_language',
};

/** Grouped ticket analytics for the copilot (the model turns the rows into a table). */
export function ticketBreakdown(db: DatabaseSync, f: Record<string, unknown>, assignedAgent?: string) {
  const dim = GROUPS[String(f.group_by)] ?? 'status';
  const where: string[] = [];
  const ps: Array<string | number> = [];
  if (assignedAgent) (where.push('assigned_agent = ?'), ps.push(assignedAgent));
  const st = f.status ? String(f.status).toUpperCase().replace(/\s+/g, '_') : '';
  if (st === 'OPEN') where.push(`status IN (${OPEN_STATUSES.map((s) => `'${s}'`).join(',')})`);
  else if (st) (where.push('status = ?'), ps.push(st));
  if (f.city) (where.push('LOWER(customer_city) = LOWER(?)'), ps.push(String(f.city)));
  if (f.brand) (where.push('LOWER(brand) = LOWER(?)'), ps.push(String(f.brand)));
  if (f.appliance_type) (where.push('LOWER(appliance_type) LIKE LOWER(?)'), ps.push(`%${f.appliance_type}%`));
  if (f.priority) (where.push('priority = ?'), ps.push(String(f.priority).toUpperCase()));
  if (Number(f.days) > 0) (where.push('created_at >= ?'), ps.push(offsetIstIso(-Number(f.days) * 1440)));
  const rows = db.prepare(`SELECT ${dim} AS grp, * FROM tickets ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`).all(...ps) as Array<Record<string, unknown>>;
  const agg = new Map<string, { group: string; tickets: number; open: number; resolved: number; sla_breached: number; ratings: number[]; revenue_inr: number; saved_inr: number }>();
  for (const t of rows) {
    const g = String(t.grp ?? '-');
    const a = agg.get(g) ?? { group: g, tickets: 0, open: 0, resolved: 0, sla_breached: 0, ratings: [], revenue_inr: 0, saved_inr: 0 };
    a.tickets++;
    const open = OPEN_STATUSES.includes(String(t.status) as TicketStatus);
    if (open) a.open++;
    if (['RESOLVED', 'CLOSED'].includes(String(t.status))) a.resolved++;
    if (open && slaState(t).state === 'BREACHED') a.sla_breached++;
    if (t.rating != null) a.ratings.push(Number(t.rating));
    a.revenue_inr += Number(t.final_price_inr) || 0;
    a.saved_inr += Number(t.saving_inr) || 0;
    agg.set(g, a);
  }
  const out = [...agg.values()]
    .map(({ ratings, ...a }) => ({ ...a, avg_rating: ratings.length ? Number((ratings.reduce((s, r) => s + r, 0) / ratings.length).toFixed(2)) : null }))
    .sort((a, b) => {
      if (dim.startsWith('substr') && !f.sort_by) return a.group.localeCompare(b.group);
      const k = (['open', 'sla_breached', 'avg_rating', 'revenue_inr'].includes(String(f.sort_by)) ? String(f.sort_by) : 'tickets') as 'tickets';
      return (Number(b[k]) || 0) - (Number(a[k]) || 0);
    });
  return { group_by: f.group_by, total_tickets: rows.length, groups: out.slice(0, Math.min(Number(f.limit) || 25, 60)) };
}

const BLOCKED_SQL = /\b(insert|update|delete|drop|alter|create|replace|attach|detach|pragma|vacuum|reindex|analyze|begin|commit|rollback|savepoint|load_extension)\b/i;
const SECRET_SQL = /\b(password_hash|password_salt|auth_sessions|staff_users|otp_code|token)\b/i;
let roDb: { path: string; db: DatabaseSync } | null = null;

/**
 * Read-only SQL for the copilot. Three layers keep it safe: a single SELECT/WITH statement only,
 * no secret tables/columns, and execution on a separate connection opened with readOnly: true.
 */
export function runReadonlySql(db: DatabaseSync, sqlIn: string): Record<string, unknown> {
  const sql = sqlIn.trim().replace(/;\s*$/, '');
  if (!/^(select|with)\b/i.test(sql) || sql.includes(';')) return { status: 'rejected', message: 'Only one SELECT statement is allowed.' };
  if (BLOCKED_SQL.test(sql)) return { status: 'rejected', message: 'Only read-only queries are allowed.' };
  if (SECRET_SQL.test(sql) || /select\s+\*\s+from\s+customers\b/i.test(sql)) return { status: 'rejected', message: 'That table or column is not available to the copilot. Select named customer columns instead.' };
  const file = (db as unknown as { location?: () => string | null }).location?.() || CONFIG.DB_PATH;
  try {
    if (!roDb || roDb.path !== file) roDb = { path: file, db: new DatabaseSync(file, { readOnly: true }) };
    const rows = (roDb.db.prepare(`SELECT * FROM (${sql}) LIMIT 50`).all() as Array<Record<string, unknown>>)
      // Defence in depth: never hand secrets to the model even via "t.*" style selects.
      .map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !/password|salt|token|otp/i.test(k))));
    return { status: 'ok', row_count: rows.length, rows };
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}

export async function executeAdminTool(db: DatabaseSync, staff: StaffCtx, name: string, args: Record<string, unknown>, source: string): Promise<Record<string, unknown>> {
  const t0 = performance.now();
  const agentOnly = staff.role === 'AGENT' ? staff.username : undefined;
  let out: Record<string, unknown>;
  try {
    out = await run();
  } catch (err) {
    out = { status: 'error', message: err instanceof Error ? err.message : String(err) };
  }
  logAudit(db, { actor: `COPILOT:${staff.username}`, eventType: `ADMIN_TOOL_${name.toUpperCase()}`, action: `${name}(${JSON.stringify(args).slice(0, 140)})`, durationMs: Math.round(performance.now() - t0) });
  return out;

  async function run(): Promise<Record<string, unknown>> {
    switch (name) {
      case 'search_tickets': {
        const r = searchTickets(db, args, agentOnly);
        return { status: 'ok', ...r, ...(r.total_matches === 0 && args.status && String(args.status).toUpperCase() !== 'OPEN' ? { note: `No tickets have status ${args.status}. For all unresolved tickets use status OPEN.` } : {}) };
      }
      case 'get_ticket_details': {
        const id = String(args.ticket_id).toUpperCase().replace(/^TKT\s?-?/, 'TKT-');
        const t = getTicket(db, id);
        if (!t) return { status: 'not_found', message: `No ticket ${id}.` };
        if (agentOnly && t.assigned_agent !== agentOnly) return { status: 'forbidden', message: `Ticket ${id} is not assigned to ${agentOnly}.` };
        const events = db.prepare('SELECT event_type, to_status, actor, note, created_at FROM ticket_events WHERE ticket_id = ? ORDER BY created_at').all(id);
        const { evidence_photos_json, ...rest } = t;
        void evidence_photos_json;
        return { status: 'ok', ticket: rest, sla: slaState(t), allowed_next_status: TRANSITIONS[String(t.status) as TicketStatus], timeline: events };
      }
      case 'get_dashboard_stats':
        return { status: 'ok', ...dashboardStats(db, agentOnly) };
      case 'list_callbacks': {
        const st = args.status ? String(args.status).toUpperCase() : '';
        const conds: string[] = [];
        const ps: string[] = [];
        if (agentOnly) (conds.push('assigned_agent = ?'), ps.push(agentOnly));
        if (st === 'WAITING' || st === 'PENDING' || st === 'OPEN') conds.push(`status IN ('REQUESTED','SCHEDULED')`);
        else if (st) (conds.push('status = ?'), ps.push(st));
        if (args.language) (conds.push('LOWER(language) = LOWER(?)'), ps.push(String(args.language)));
        if (args.city) (conds.push('LOWER(city) = LOWER(?)'), ps.push(String(args.city)));
        const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
        const total = (db.prepare(`SELECT COUNT(*) AS c FROM callback_requests ${where}`).get(...ps) as { c: number }).c;
        return { status: 'ok', total_matches: total, callbacks: db.prepare(`SELECT callback_id, customer_name, city, language, preferred_date, preferred_window, reason, status, assigned_agent FROM callback_requests ${where} ORDER BY preferred_date, preferred_window LIMIT 20`).all(...ps) };
      }
      case 'list_support_requests': {
        const conds: string[] = [];
        const ps: string[] = [];
        if (agentOnly) (conds.push('assigned_agent = ?'), ps.push(agentOnly));
        if (args.status) (conds.push('status = ?'), ps.push(String(args.status).toUpperCase()));
        if (args.urgency) (conds.push('urgency = ?'), ps.push(String(args.urgency).toUpperCase()));
        return { status: 'ok', requests: db.prepare(`SELECT request_id, customer_name, city, brand, appliance_type, category, urgency, substr(description,1,120) AS description, status FROM support_requests ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''} ORDER BY created_at DESC LIMIT 15`).all(...ps) };
      }
      case 'list_live_handoffs': {
        if (agentOnly) {
          return { status: 'ok', handoffs: db.prepare(`SELECT handoff_id, customer_name, reason, language, priority, status, claimed_by, created_at FROM handoffs WHERE status IN ('WAITING','ACTIVE') AND (claimed_by = ? OR claimed_by LIKE ?) ORDER BY priority DESC, created_at`).all(agentOnly, `%${agentOnly.replace(/^agent\./, '')}%`) };
        }
        return { status: 'ok', handoffs: db.prepare(`SELECT handoff_id, customer_name, reason, language, priority, status, claimed_by, created_at FROM handoffs WHERE status IN ('WAITING','ACTIVE') ORDER BY priority DESC, created_at`).all() };
      }
      case 'find_technicians_for_ticket': {
        if (agentOnly) return { status: 'forbidden', message: 'Technician fleet routing is restricted to Admin / Support Lead.' };
        const t = getTicket(db, String(args.ticket_id).toUpperCase());
        if (!t) return { status: 'not_found' };
        const c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(String(t.customer_id)) as Record<string, unknown>;
        const res = findTechnicians(db, { city: String(c.city), lat: Number(c.lat), lng: Number(c.lng), appliance_type: String(t.appliance_type), brand: String(t.brand), preferred_language: String(t.tech_language), limit: 4 });
        return { status: 'ok', current_tech: t.tech_id, options: res.all.slice(0, 6).map((x) => ({ tech_id: x.tech_id, name: x.name, provider: x.provider_type, why: x.why, slots: x.available_slots_count })) };
      }
      case 'check_part_stock': {
        if (agentOnly) return { status: 'forbidden', message: 'Inventory data is restricted to Admin / Support Lead.' };
        const rawQ = String(args.query || '').trim();
        const statusArg = String(args.status || '').toUpperCase();
        const lim = Math.min(Math.max(Number(args.limit) || 12, 1), 25);
        const outCount = Number((db.prepare(`SELECT COUNT(*) AS c FROM parts_inventory WHERE stock_qty = 0 OR stock_status = 'NEEDS_ORDER'`).get() as { c: number }).c);
        const lowCount = Number((db.prepare(`SELECT COUNT(*) AS c FROM parts_inventory WHERE stock_status = 'LOW_STOCK'`).get() as { c: number }).c);
        const isOut = statusArg === 'OUT_OF_STOCK' || statusArg === 'NEEDS_ORDER' || /\b(out\s*of\s*stock|zero\s*stock|needs\s*order|empty|stockout)\b/i.test(rawQ);
        const isLow = statusArg === 'LOW_STOCK' || /\blow\s*stock\b/i.test(rawQ);
        if (isOut) {
          const parts = db.prepare(`SELECT sku, part_name, brand, appliance_type, stock_qty, stock_status, warehouse_city, pending_po_qty FROM parts_inventory WHERE stock_qty = 0 OR stock_status = 'NEEDS_ORDER' ORDER BY pending_po_qty ASC, part_name ASC LIMIT ?`).all(lim);
          return { status: 'ok', filter: 'OUT_OF_STOCK (stock_qty = 0 / NEEDS_ORDER)', total_out_of_stock: outCount, total_low_stock: lowCount, parts };
        }
        if (isLow) {
          const parts = db.prepare(`SELECT sku, part_name, brand, appliance_type, stock_qty, stock_status, warehouse_city, pending_po_qty FROM parts_inventory WHERE stock_status = 'LOW_STOCK' ORDER BY stock_qty ASC, part_name ASC LIMIT ?`).all(lim);
          return { status: 'ok', filter: 'LOW_STOCK', total_out_of_stock: outCount, total_low_stock: lowCount, parts };
        }
        if (statusArg === 'IN_STOCK') {
          const parts = db.prepare(`SELECT sku, part_name, brand, appliance_type, stock_qty, stock_status, warehouse_city, pending_po_qty FROM parts_inventory WHERE stock_status = 'IN_STOCK' ORDER BY stock_qty DESC LIMIT ?`).all(lim);
          return { status: 'ok', filter: 'IN_STOCK', total_out_of_stock: outCount, total_low_stock: lowCount, parts };
        }
        const qy = `%${rawQ}%`;
        return { status: 'ok', total_out_of_stock: outCount, total_low_stock: lowCount, parts: db.prepare(`SELECT sku, part_name, brand, appliance_type, stock_qty, stock_status, warehouse_city, pending_po_qty FROM parts_inventory WHERE sku LIKE ? OR part_name LIKE ? OR brand LIKE ? OR appliance_type LIKE ? ORDER BY stock_qty ASC LIMIT ?`).all(qy, qy, qy, qy, lim) };
      }
      case 'ticket_breakdown': {
        const r = ticketBreakdown(db, args, agentOnly);
        return { status: 'ok', ...r, ...(r.total_tickets === 0 && args.status && String(args.status).toUpperCase() !== 'OPEN' ? { note: `No tickets have status ${args.status}. For all unresolved tickets use status OPEN.` } : {}) };
      }
      case 'run_readonly_sql':
        if (agentOnly) return { status: 'forbidden', message: 'Global SQL analytics are restricted to Support Lead / Admin. Use search_tickets or ticket_breakdown for your assigned cases.' };
        return runReadonlySql(db, String(args.sql || ''));
      case 'draft_customer_reply': {
        const t = getTicket(db, String(args.ticket_id).toUpperCase());
        if (!t) return { status: 'not_found' };
        if (agentOnly && t.assigned_agent !== agentOnly) return { status: 'forbidden', message: `Ticket ${t.ticket_id} is not assigned to ${agentOnly}.` };
        return { status: 'ok', customer_language: t.customer_language, context: { ticket_id: t.ticket_id, customer: t.customer_name, device: `${t.brand} ${t.appliance_type}`, status: t.status, slot: `${t.slot_date} ${t.slot_window}`, tech: t.tech_name }, instruction: `Write the draft in ${t.customer_language} for intent: ${args.intent}. It is NOT sent automatically.` };
      }
      default:
        if (name.startsWith('propose_')) return proposeFromTool(db, staff, name, args, source);
        return { status: 'unknown_tool' };
    }
  }
}

// ------------------------------------------------------------------ copilot chat (text)
export interface CopilotResult {
  reply: string;
  mode: 'GEMINI' | 'OFFLINE_RULES';
  tools: Array<{ name: string; result: Record<string, unknown> }>;
  pendingActions: Array<Record<string, unknown>>;
  latencyMs: number;
}

/** Short text memory per staff conversation (last few Q/A pairs), so follow-ups like "and in Pune?" work. */
const copilotMemory = new Map<string, { at: number; turns: Array<{ q: string; a: string }> }>();

function compact(v: unknown, max = 14000): string {
  const s = JSON.stringify(v, (_k, x) => (typeof x === 'string' && x.length > 300 ? `${x.slice(0, 300)}…` : x));
  return s.length > max ? `${s.slice(0, max)}…(truncated)` : s;
}

/**
 * Gemini copilot in at most 3 requests per question (the free tier allows ~5 requests/min per model):
 *  1. PLAN: Gemini sees the question + recent context and calls the tools it needs (in parallel).
 *  2. A second PLAN round only when the first results are needed to choose the next tool (e.g. a ticket ID).
 *  3. ANSWER: a tool-free request turns the tool results into Markdown (summary line + table).
 * Each request rotates to another Flash model if one is rate-limited, and the deterministic copilot is the last fallback.
 */
export async function runCopilot(
  db: DatabaseSync,
  staff: StaffCtx,
  message: string,
  conversationId: string,
  clientHistory?: Array<{ role: 'user' | 'assistant'; text: string }>
): Promise<CopilotResult> {
  const t0 = performance.now();
  const tools: CopilotResult['tools'] = [];
  const ai = gemini();
  if (ai) {
    const key = `${staff.staffId}:${conversationId}`;
    const mem = copilotMemory.get(key);
    let history: Array<{ q: string; a: string }> = mem && Date.now() - mem.at < 30 * 60000 ? mem.turns.slice(-6) : [];
    if (!history.length && clientHistory?.length) {
      for (let i = 0; i < clientHistory.length; i++) {
        if (clientHistory[i].role === 'user') {
          const next = clientHistory[i + 1];
          history.push({ q: clientHistory[i].text, a: next?.role === 'assistant' ? next.text : '' });
        }
      }
      history = history.slice(-6);
    }
    const system = adminSystemInstruction({ staffName: staff.displayName, role: staff.role, channel: 'TEXT' });
    const context = history.length ? `Earlier in this conversation:\n${history.map((h) => `Staff: ${h.q}\nCopilot: ${h.a.slice(0, 600)}`).join('\n')}\n\n` : '';
    const historyContents: Array<Record<string, unknown>> = [];
    for (const h of history) {
      if (h.q.trim()) historyContents.push({ role: 'user', parts: [{ text: h.q.slice(0, 1200) }] });
      if (h.a.trim()) historyContents.push({ role: 'model', parts: [{ text: h.a.slice(0, 1200) }] });
    }
    try {
      const planContents: Array<Record<string, unknown>> = [
        ...historyContents,
        { role: 'user', parts: [{ text: `Staff question: ${message}\n\nCall every tool you need now (you may call several at once). If no data is needed, just answer.` }] },
      ];
      let direct = '';
      for (let round = 0; round < 2; round++) {
        const { value: resp } = await withModelFallback((model, client) => withTimeout(client.models.generateContent({ model, contents: planContents as never, config: { systemInstruction: system, tools: [{ functionDeclarations: ADMIN_TOOLS }], temperature: 0.1, ...fastThinking(model) } }), 20000), 'copilot-plan');
        const calls = resp.functionCalls ?? [];
        if (!calls.length) { direct = round === 0 ? (resp.text || '').trim() : ''; break; }
        const results: string[] = [];
        for (const fc of calls.slice(0, 6)) {
          const r = await executeAdminTool(db, staff, fc.name || '', (fc.args || {}) as Record<string, unknown>, 'COPILOT_TEXT');
          tools.push({ name: fc.name || '', result: r });
          results.push(`${fc.name}(${JSON.stringify(fc.args || {})}) -> ${compact(r, 6000)}`);
        }
        // A second round only for follow-up lookups or to correct an empty result (keeps quota use low).
        if (round === 0 && !/\b(then|and then|after that|their|its|those)\b/i.test(message) && !results.some((r) => r.includes('"note":'))) break;
        planContents.push({ role: 'user', parts: [{ text: `Tool results so far:\n${results.join('\n')}\nCall any remaining tools you need, or reply DONE.` }] });
      }
      if (direct && !tools.length) return remember(key, history, message, { reply: direct, mode: 'GEMINI', tools, pendingActions: [], latencyMs: Math.round(performance.now() - t0) });
      const topN = Number(message.match(/\b(?:top|first|best|worst|bottom)\s+(\d{1,2})\b/i)?.[1] ?? message.match(/\b(\d{1,2})\s+(?:brands?|cities|city|technicians?|techs?|tickets?|parts?|customers?|callbacks?)\b/i)?.[1] ?? 12);
      const tables = tablesFromTools(tools, Math.min(Math.max(topN, 1), 12));
      const answerContents: Array<Record<string, unknown>> = [
        ...historyContents,
        {
          role: 'user',
          parts: [{ text: `${context}Staff question: ${message}\n\nTool results (the only source of truth):\n${tools.map((x) => `${x.name} -> ${compact(x.result, 9000)}`).join('\n')}\n\nWrite 1-3 short sentences in Markdown that directly answer the question. Bold the key answer. ${tables ? 'Do NOT write a table or list the rows: the app shows a table built from these exact results right below your text.' : 'A short bullet list is fine.'} Use only names and numbers that appear in the tool results. If a tool returned status password_required, say the action is ready and ask them to confirm with their password. If a tool failed or returned nothing, say so plainly.` }],
        },
      ];
      let narrative = '';
      try {
        const { value: ans } = await withModelFallback((model, client) => withTimeout(client.models.generateContent({ model, contents: answerContents as never, config: { systemInstruction: system, temperature: 0.1, ...fastThinking(model) } }), 20000), 'copilot-answer');
        narrative = (ans.text || '').trim();
      } catch (err) {
        console.warn('[copilot] answer step failed, using data-only reply:', (err instanceof Error ? err.message : String(err)).slice(0, 120));
      }
      if (narrative && !numbersGrounded(narrative, message, tools)) {
        console.warn('[copilot] answer mentioned numbers not in the tool results; replaced with a data-only summary');
        narrative = '';
      }
      if (!narrative) narrative = dataSummary(tools);
      return remember(key, history, message, { reply: tables ? `${narrative}\n\n${tables}` : narrative, mode: 'GEMINI', tools, pendingActions: pendingFrom(tools), latencyMs: Math.round(performance.now() - t0) });
    } catch (err) {
      console.warn('[copilot] Gemini unavailable, using rules:', (err instanceof Error ? err.message : String(err)).slice(0, 160));
    }
  }
  // Reuse tool results already fetched (e.g. a proposed action) instead of proposing twice.
  if (tools.some((x) => x.result.status === 'password_required')) {
    const p = pendingFrom(tools)[0];
    return { reply: `**Ready: ${String(p.summary)}.**\n\nPlease confirm with your password to perform this action.`, mode: 'OFFLINE_RULES', tools, pendingActions: pendingFrom(tools), latencyMs: Math.round(performance.now() - t0) };
  }
  return offlineCopilot(db, staff, message, [], t0);
}

function remember(key: string, history: Array<{ q: string; a: string }>, q: string, out: CopilotResult): CopilotResult {
  copilotMemory.set(key, { at: Date.now(), turns: [...history, { q, a: out.reply }].slice(-6) });
  return out;
}

/** Every number the tool results contain (as plain digits), to check the model's sentence against. */
function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''));
}

/** True when every number in the model's sentence appears in the tool results or the question (IDs included). */
export function numbersGrounded(answer: string, question: string, tools: CopilotResult['tools']): boolean {
  const allowed = new Set([...numbersIn(JSON.stringify(tools.map((x) => x.result))), ...numbersIn(question)]);
  return numbersIn(answer).every((n) => allowed.has(n) || Number(n) <= 1);
}

const TABLE_SPECS: Record<string, { key: string; cols: Array<[string, string]> }> = {
  search_tickets: { key: 'tickets', cols: [['ticket_id', 'Ticket'], ['status', 'Status'], ['priority', 'P'], ['customer', 'Customer'], ['city', 'City'], ['device', 'Device'], ['sla', 'SLA']] },
  ticket_breakdown: { key: 'groups', cols: [['group', 'Group'], ['tickets', 'Tickets'], ['open', 'Open'], ['sla_breached', 'SLA breached'], ['resolved', 'Resolved'], ['avg_rating', 'Avg rating']] },
  list_callbacks: { key: 'callbacks', cols: [['callback_id', 'ID'], ['customer_name', 'Customer'], ['city', 'City'], ['language', 'Language'], ['preferred_date', 'Date'], ['preferred_window', 'Window'], ['status', 'Status']] },
  list_support_requests: { key: 'requests', cols: [['request_id', 'ID'], ['customer_name', 'Customer'], ['city', 'City'], ['brand', 'Brand'], ['appliance_type', 'Device'], ['urgency', 'Urgency'], ['status', 'Status']] },
  list_live_handoffs: { key: 'handoffs', cols: [['handoff_id', 'ID'], ['customer_name', 'Customer'], ['priority', 'Priority'], ['status', 'Status'], ['language', 'Language'], ['reason', 'Reason']] },
  check_part_stock: { key: 'parts', cols: [['sku', 'SKU'], ['part_name', 'Part'], ['brand', 'Brand'], ['stock_qty', 'Qty'], ['stock_status', 'Status'], ['warehouse_city', 'Warehouse']] },
  find_technicians_for_ticket: { key: 'options', cols: [['tech_id', 'Tech'], ['name', 'Name'], ['provider', 'Provider'], ['slots', 'Free slots'], ['why', 'Why']] },
};

/** Builds Markdown tables straight from tool results, so every number shown comes from the database. */
export function tablesFromTools(tools: CopilotResult['tools'], maxRows = 12): string {
  const out: string[] = [];
  for (const { name, result } of tools) {
    if (result.status && result.status !== 'ok') continue;
    const spec = TABLE_SPECS[name];
    if (spec && Array.isArray(result[spec.key]) && (result[spec.key] as unknown[]).length) {
      const rows = result[spec.key] as Array<Record<string, unknown>>;
      let cols = name === 'ticket_breakdown' ? ([[spec.cols[0][0], String(result.group_by ?? 'Group').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())], ...spec.cols.slice(1)] as Array<[string, string]>) : spec.cols;
      // Drop columns that say nothing for this result (e.g. "Resolved" is always 0 when only open tickets were asked for).
      const shown = rows.slice(0, maxRows);
      cols = cols.filter(([k], i) => i < 2 || shown.some((r) => r[k] !== null && r[k] !== undefined && r[k] !== 0 && r[k] !== '' && r[k] !== '-'));
      if (name === 'ticket_breakdown' && shown.every((r) => r.open === r.tickets)) cols = cols.filter(([k]) => k !== 'open');
      out.push(mdTable(rows, cols, maxRows));
    } else if (name === 'run_readonly_sql' && Array.isArray(result.rows) && result.rows.length) {
      const rows = result.rows as Array<Record<string, unknown>>;
      out.push(mdTable(rows, Object.keys(rows[0]).slice(0, 7).map((k) => [k, k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())] as [string, string]), maxRows));
    } else if (name === 'get_ticket_details' && result.ticket) {
      const tk = result.ticket as Record<string, unknown>;
      const sla = result.sla as { state: string; minutesLeft: number } | undefined;
      const rows = [
        ['Ticket', `${tk.ticket_id} · ${tk.priority}`], ['Status', String(tk.status).replace(/_/g, ' ')], ['Customer', `${tk.customer_name}, ${tk.customer_city} (${tk.customer_language})`],
        ['Device', `${tk.brand} ${tk.appliance_type} ${tk.model_number}`], ['Issue', tk.issue_summary], ['Technician', tk.tech_name ? `${tk.tech_name} (${tk.tech_id})` : 'Not assigned'],
        ['Visit', `${tk.slot_date ?? '-'} ${tk.slot_window ?? ''}`.trim()], ['SLA', sla ? `${sla.state.replace(/_/g, ' ')} (${sla.minutesLeft} min)` : '-'],
        ['Warranty / price', `${tk.warranty_status} · ₹${tk.final_price_inr}`], ['Next allowed', ((result.allowed_next_status as string[]) || []).join(', ') || 'none'],
      ].map(([field, value]) => ({ field, value }));
      out.push(mdTable(rows, [['field', 'Field'], ['value', 'Details']], 12));
    } else if (name === 'get_dashboard_stats') {
      const s = result as Record<string, unknown>;
      const rows = [['Open tickets', s.open_tickets], ['P1 open', s.p1_open], ['SLA breached / at risk', `${s.sla_breached} / ${s.sla_at_risk}`], ['Created / resolved today', `${s.created_today} / ${s.resolved_today}`], ['Callbacks waiting', s.callbacks_waiting], ['New form requests', s.requests_new], ['Waiting for a human', s.handoffs_waiting], ['Parts to order', s.parts_needs_order], ['Average rating', s.avg_rating]].map(([metric, value]) => ({ metric, value }));
      out.push(mdTable(rows, [['metric', 'Metric'], ['value', 'Value']], 12));
    }
  }
  return out.join('\n\n');
}

/** Plain summary used when Gemini's sentence is missing or not grounded. */
function dataSummary(tools: CopilotResult['tools']): string {
  const first = tools.find((x) => x.result.status === 'ok') ?? tools[0];
  if (!first) return 'I could not find anything for that.';
  const r = first.result;
  if (r.status === 'password_required') return `**Ready: ${String(r.summary)}.** Please confirm with your password to perform this action.`;
  if (r.status && r.status !== 'ok') return `**${String(r.message || 'Nothing found.')}**`;
  if (first.name === 'ticket_breakdown') { const g = (r.groups as Array<Record<string, unknown>>)[0]; return g ? `**${g.group} is first, with ${g.tickets} ticket(s), ${g.open} open and ${g.sla_breached} SLA breached.**` : '**No tickets match.**'; }
  if (first.name === 'search_tickets') return `**${r.total_matches} ticket(s) match.**`;
  if (first.name === 'get_ticket_details') { const tk = r.ticket as Record<string, unknown>; return `**${tk.ticket_id} is ${String(tk.status).replace(/_/g, ' ').toLowerCase()}.**`; }
  const list = Object.values(r).find((v) => Array.isArray(v)) as unknown[] | undefined;
  return list ? `**${list.length} result(s).**` : '**Here is what the database shows.**';
}

function pendingFrom(tools: CopilotResult['tools']) {
  return tools.filter((t) => t.result.status === 'password_required').map((t) => t.result);
}

const STATUS_WORDS: Array<[RegExp, TicketStatus]> = [
  [/\b(resolve|resolved|fixed|done|complete|completed|solved)\b/i, 'RESOLVED'],
  [/\b(close|closed)\b/i, 'CLOSED'],
  [/\b(cancel|cancelled|canceled)\b/i, 'CANCELLED'],
  [/\b(on the way|en route|dispatched)\b/i, 'ON_THE_WAY'],
  [/\b(in progress|started|working)\b/i, 'IN_PROGRESS'],
  [/\b(awaiting parts|waiting for part|parts pending)\b/i, 'AWAITING_PARTS'],
  [/\b(escalate|escalated)\b/i, 'ESCALATED'],
  [/\b(assign|assigned)\b/i, 'ASSIGNED'],
];

/** Markdown table for offline answers (same shape Gemini is asked to produce). */
function mdTable(rows: Array<Record<string, unknown>>, cols: Array<[string, string]>, max = 10): string {
  if (!rows.length) return '';
  const esc = (v: unknown) => String(v ?? '-').replace(/\|/g, '/').replace(/\n/g, ' ').slice(0, 60);
  const head = `| ${cols.map((c) => c[1]).join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`;
  const body = rows.slice(0, max).map((r) => `| ${cols.map((c) => esc(r[c[0]])).join(' | ')} |`).join('\n');
  return `${head}\n${body}${rows.length > max ? `\n\n_Showing ${max} of ${rows.length}._` : ''}`;
}

/** Deterministic copilot: understands the common support questions and commands without Gemini. */
async function offlineCopilot(db: DatabaseSync, staff: StaffCtx, message: string, tools: CopilotResult['tools'], t0: number): Promise<CopilotResult> {
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await executeAdminTool(db, staff, name, args, 'COPILOT_OFFLINE');
    tools.push({ name, result: r });
    return r;
  };
  const done = (reply: string): CopilotResult => ({ reply, mode: 'OFFLINE_RULES', tools, pendingActions: pendingFrom(tools), latencyMs: Math.round(performance.now() - t0) });
  const m = message.trim();
  const tkt = m.match(/\bTKT[\s-]?(\d{3,5})\b/i);
  const ticketId = tkt ? `TKT-${tkt[1]}` : null;
  const cb = m.match(/\bCB-[A-Z0-9]+\b/i)?.[0]?.toUpperCase();
  const req = m.match(/\bREQ-[A-Z0-9]+\b/i)?.[0]?.toUpperCase();
  const isCommand = /\b(mark|set|change|update|move|make|cancel|close|resolve|reassign|convert|note)\b/i.test(m);

  if (ticketId && isCommand) {
    const tech = m.match(/\bTECH-\d{4}\b/i)?.[0]?.toUpperCase();
    if (/reassign|assign to/i.test(m) && tech) {
      const r = await call('propose_ticket_reassign', { ticket_id: ticketId, tech_id: tech });
      return done(r.status === 'password_required' ? `Ready: ${r.summary}. Please confirm with your password to perform this action.` : String(r.message));
    }
    const noteMatch = m.match(/note[:\s]+(.+)$/i);
    if (/\bnote\b/i.test(m) && noteMatch) {
      const r = await call('propose_customer_note', { ticket_id: ticketId, note: noteMatch[1], visible_to_customer: !/internal/i.test(m) });
      return done(r.status === 'password_required' ? `Ready: ${r.summary}. Please confirm with your password.` : String(r.message));
    }
    const target = STATUS_WORDS.find(([rx]) => rx.test(m))?.[1];
    if (target) {
      const r = await call('propose_ticket_status_change', { ticket_id: ticketId, new_status: target, note: `Updated by ${staff.displayName} via copilot.` });
      return done(r.status === 'password_required' ? `Ready: ${r.summary}. Please confirm with your password to perform this action.` : String(r.message));
    }
  }
  if (cb && isCommand) {
    const st = /no answer|not answer/i.test(m) ? 'NO_ANSWER' : /close/i.test(m) ? 'CLOSED' : /schedule/i.test(m) ? 'SCHEDULED' : 'CALLED';
    const r = await call('propose_callback_update', { callback_id: cb, status: st });
    return done(r.status === 'password_required' ? `Ready: ${r.summary}. Please confirm with your password.` : String(r.message));
  }
  if (req && /convert|ticket/i.test(m)) {
    const r = await call('propose_convert_request', { request_id: req });
    return done(r.status === 'password_required' ? `Ready: ${r.summary}. Please confirm with your password.` : String(r.message));
  }
  if (ticketId) {
    const r = await call('get_ticket_details', { ticket_id: ticketId });
    if (r.status !== 'ok') return done(`I could not find ${ticketId}.`);
    const t = r.ticket as Record<string, unknown>;
    const sla = r.sla as { state: string; minutesLeft: number };
    return done(`${t.ticket_id} (${t.priority}) is ${String(t.status).replace(/_/g, ' ').toLowerCase()}: ${t.customer_name}, ${t.customer_city}, ${t.brand} ${t.appliance_type} - ${t.issue_summary}. Technician ${t.tech_name ?? 'not assigned'}${t.slot_date ? ` on ${t.slot_date} ${t.slot_window}` : ''}. SLA ${sla.state.replace('_', ' ').toLowerCase()} (${sla.minutesLeft} min). Next allowed: ${(r.allowed_next_status as string[]).join(', ') || 'none'}.`);
  }
  if (/callback/i.test(m)) {
    const r = await call('list_callbacks', { status: /waiting|pending|new|requested/i.test(m) ? 'REQUESTED' : undefined });
    const list = r.callbacks as Array<Record<string, unknown>>;
    return done(list.length ? `**${list.length} callback(s)**\n\n${mdTable(list, [['callback_id', 'ID'], ['customer_name', 'Customer'], ['city', 'City'], ['language', 'Language'], ['preferred_date', 'Date'], ['preferred_window', 'Window'], ['status', 'Status']])}` : '**No callbacks match.**');
  }
  if (/handoff|live chat|waiting for (an )?agent|human/i.test(m)) {
    const r = await call('list_live_handoffs', {});
    const list = r.handoffs as Array<Record<string, unknown>>;
    return done(list.length ? `**${list.length} live conversation(s)**\n\n${mdTable(list, [['handoff_id', 'ID'], ['customer_name', 'Customer'], ['priority', 'Priority'], ['status', 'Status'], ['language', 'Language'], ['reason', 'Reason']])}` : '**No customers are waiting for a human right now.**');
  }
  if (/request|form/i.test(m)) {
    const r = await call('list_support_requests', { status: /new/i.test(m) ? 'NEW' : undefined, urgency: /emergency|urgent/i.test(m) ? 'EMERGENCY' : undefined });
    const list = r.requests as Array<Record<string, unknown>>;
    return done(list.length ? `**${list.length} request(s)**\n\n${mdTable(list, [['request_id', 'ID'], ['customer_name', 'Customer'], ['city', 'City'], ['brand', 'Brand'], ['appliance_type', 'Device'], ['urgency', 'Urgency'], ['status', 'Status']])}` : '**No requests match.**');
  }
  if (/stock|part|sku|inventory/i.test(m)) {
    const isOut = /\b(out\s*of\s*stock|zero\s*stock|needs\s*order|empty|stockout)\b/i.test(m);
    const isLow = /\blow\s*stock\b/i.test(m);
    const q = m.replace(/.*\b(stock|part|sku|inventory)( of| for)?\b/i, '').trim() || m;
    const r = await call('check_part_stock', isOut ? { status: 'OUT_OF_STOCK', limit: 12 } : isLow ? { status: 'LOW_STOCK', limit: 12 } : { query: q.split(/\s+/).slice(0, 3).join(' ') });
    const list = r.parts as Array<Record<string, unknown>>;
    const label = isOut ? `${r.total_out_of_stock} out-of-stock part(s) (NEEDS_ORDER)` : isLow ? `${r.total_low_stock} low-stock part(s)` : `${list.length} matching part(s), lowest stock first`;
    return done(list.length ? `**${label}**\n\n${mdTable(list, [['sku', 'SKU'], ['part_name', 'Part'], ['brand', 'Brand'], ['stock_qty', 'Qty'], ['stock_status', 'Status'], ['warehouse_city', 'Warehouse']])}` : '**No matching parts.**');
  }
  const by = m.match(/\b(?:by|per|across|each)\s+(city|cities|brand|brands|status|priority|technician|technicians|tech|day|days|device|devices|appliance|warranty|channel|language)\b/i)?.[1]?.toLowerCase();
  if (by) {
    const g = by.startsWith('cit') ? 'city' : by.startsWith('brand') ? 'brand' : by.startsWith('tech') ? 'technician' : by.startsWith('day') ? 'created_day' : by.startsWith('dev') || by.startsWith('app') ? 'appliance_type' : by.startsWith('warr') ? 'warranty_status' : by.startsWith('lang') ? 'customer_language' : by;
    const r = await call('ticket_breakdown', { group_by: g, status: /\bopen\b/i.test(m) ? 'OPEN' : undefined, days: /week/i.test(m) ? 7 : /month/i.test(m) ? 30 : undefined, limit: 12 });
    const groups = r.groups as Array<Record<string, unknown>>;
    return done(`**${r.total_tickets} ticket(s) by ${g.replace('_', ' ')}${groups[0] ? `: ${groups[0].group} leads with ${groups[0].tickets}` : ''}.**\n\n${mdTable(groups, [['group', g === 'created_day' ? 'Day' : g.replace('_', ' ').replace(/^./, (c) => c.toUpperCase())], ['tickets', 'Tickets'], ['open', 'Open'], ['resolved', 'Resolved'], ['sla_breached', 'SLA breached'], ['avg_rating', 'Avg rating']], 12)}`);
  }
  const filters: Record<string, unknown> = {};
  const city = (db.prepare('SELECT DISTINCT city FROM customers').all() as Array<{ city: string }>).map((r) => r.city).find((c) => new RegExp(`\\b${c}\\b`, 'i').test(m));
  if (city) filters.city = city;
  const st = [...TICKET_STATUSES].find((s) => new RegExp(`\\b${s.replace(/_/g, '[ _]')}\\b`, 'i').test(m));
  if (st) filters.status = st;
  else if (/\bopen\b|pending|active/i.test(m)) filters.status = 'OPEN';
  if (/breach/i.test(m)) filters.sla = 'BREACHED';
  else if (/at risk|risk/i.test(m)) filters.sla = 'AT_RISK';
  if (/\bP1\b|urgent|safety/i.test(m)) filters.priority = 'P1';
  const brand = (db.prepare('SELECT name FROM brands').all() as Array<{ name: string }>).map((r) => r.name).sort((a, b) => b.length - a.length).find((b) => new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(m));
  if (brand) filters.brand = brand;
  if (Object.keys(filters).length || /ticket/i.test(m)) {
    const r = await call('search_tickets', { ...filters, limit: 10 });
    const list = r.tickets as Array<Record<string, unknown>>;
    const head = `**${r.total_matches} ticket(s) match${Object.keys(filters).length ? ` (${Object.entries(filters).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}**`;
    return done(list.length ? `${head}\n\n${mdTable(list, [['ticket_id', 'Ticket'], ['status', 'Status'], ['priority', 'P'], ['customer', 'Customer'], ['city', 'City'], ['device', 'Device'], ['sla', 'SLA']])}${Number(r.total_matches) > list.length ? `\n\n_Showing ${list.length} of ${r.total_matches}._` : ''}` : head);
  }
  const s = await call('get_dashboard_stats', {});
  return done(`**Right now: ${s.open_tickets} open tickets, ${s.sla_breached} SLA breached.**\n\n| Metric | Value |\n| --- | --- |\n| Open tickets | ${s.open_tickets} |\n| P1 open | ${s.p1_open} |\n| SLA breached / at risk | ${s.sla_breached} / ${s.sla_at_risk} |\n| Callbacks waiting | ${s.callbacks_waiting} |\n| New form requests | ${s.requests_new} |\n| Waiting for a human | ${s.handoffs_waiting} |\n| Parts to order | ${s.parts_needs_order} |\n\nTry "open tickets in Gurugram", "status of TKT-1001" or "mark TKT-1001 resolved".`);
}
