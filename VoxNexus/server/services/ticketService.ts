import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, newId, offsetIstIso, toIstIso } from '../config.ts';
import type { TicketStatus } from '../db/schema.ts';
import { logAudit } from './audit.ts';
import { cleanField, inferApplianceContext, isUnknownBrand } from './catalogue.ts';
import { notifyCustomer } from './notifications.ts';
import { otpFor } from './security.ts';
import { broadcastEvent } from './sseHub.ts';
import { buildTemplateBrief, refineBriefWithGemini } from './translateService.ts';
import { bookSlotAtomic, checkWarranty, findTechnicians, getAvailableSlots, lookupManual, quotePrice, releaseSlotForTicket } from './triageEngine.ts';

/** Allowed lifecycle moves. Anything else is rejected with a clear message. */
export const TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  NEW: ['BOOKED', 'ASSIGNED', 'CANCELLED', 'ESCALATED'],
  BOOKED: ['ASSIGNED', 'CANCELLED', 'ESCALATED'],
  ASSIGNED: ['ON_THE_WAY', 'IN_PROGRESS', 'CANCELLED', 'ESCALATED', 'BOOKED'],
  ON_THE_WAY: ['IN_PROGRESS', 'ASSIGNED', 'ESCALATED', 'CANCELLED'],
  IN_PROGRESS: ['AWAITING_PARTS', 'RESOLVED', 'ESCALATED'],
  AWAITING_PARTS: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'ESCALATED', 'CANCELLED'],
  RESOLVED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
  CANCELLED: [],
  ESCALATED: ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CANCELLED'],
};

export const OPEN_STATUSES: TicketStatus[] = ['NEW', 'BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS', 'AWAITING_PARTS', 'ESCALATED'];

const CUSTOMER_STATUS_COPY: Record<string, string> = {
  BOOKED: 'Your repair is booked.',
  ASSIGNED: 'A technician has been assigned.',
  ON_THE_WAY: 'Your technician is on the way. Share the OTP only when they arrive.',
  IN_PROGRESS: 'Repair has started.',
  AWAITING_PARTS: 'Waiting for a spare part. We will schedule the next visit.',
  RESOLVED: 'Repair completed. Please rate your experience.',
  CLOSED: 'Ticket closed. Thank you!',
  CANCELLED: 'Your ticket was cancelled.',
  ESCALATED: 'A senior support specialist is handling your ticket.',
};

export function getTicket(db: DatabaseSync, ticketId: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM tickets WHERE ticket_id = ?').get(ticketId) as Record<string, unknown> | undefined;
}

export function ticketEvents(db: DatabaseSync, ticketId: string, customerView = false) {
  return db
    .prepare(`SELECT * FROM ticket_events WHERE ticket_id = ? ${customerView ? 'AND visible_to_customer = 1' : ''} ORDER BY created_at ASC, event_id ASC`)
    .all(ticketId);
}

export function slaState(t: Record<string, unknown>): { state: 'MET' | 'ON_TRACK' | 'AT_RISK' | 'BREACHED'; minutesLeft: number } {
  const deadline = new Date(String(t.tat_deadline)).getTime();
  const done = ['RESOLVED', 'CLOSED', 'CANCELLED'].includes(String(t.status));
  const ref = done ? new Date(String(t.resolved_at || t.updated_at)).getTime() : Date.now();
  const minutesLeft = Math.round((deadline - ref) / 60000);
  if (done) return { state: minutesLeft >= 0 ? 'MET' : 'BREACHED', minutesLeft };
  if (minutesLeft < 0) return { state: 'BREACHED', minutesLeft };
  if (minutesLeft < 60) return { state: 'AT_RISK', minutesLeft };
  return { state: 'ON_TRACK', minutesLeft };
}

function addEvent(db: DatabaseSync, ticketId: string, type: string, actor: string, note: string, from: string | null = null, to: string | null = null, visible = true): void {
  db.prepare(`INSERT INTO ticket_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId('EVT'), ticketId, type, from, to, actor, note.slice(0, 600), visible ? 1 : 0, toIstIso());
}

function nextTicketId(db: DatabaseSync): string {
  const row = db.prepare(`SELECT MAX(CAST(SUBSTR(ticket_id, 5) AS INTEGER)) AS m FROM tickets`).get() as { m: number | null };
  return `TKT-${(row.m ?? 1000) + 1}`;
}

/** SLA clock: from the booked visit start when there is a slot (customer chose it), otherwise from now. */
export function deadlineFor(slotDate: string | null | undefined, slotWindow: string | null | undefined, tatHours: number, estRepairMins = 60): { tat: string; eta: string } {
  const base = slotDate && slotWindow && /^\d{2}:\d{2}/.test(slotWindow) ? new Date(`${slotDate}T${slotWindow.slice(0, 5)}:00+05:30`).getTime() : Date.now();
  const start = Math.max(base, Date.now());
  return { tat: toIstIso(new Date(start + tatHours * 3600000)), eta: toIstIso(new Date(start + (slotDate ? 30 : 60) * 60000 + estRepairMins * 60000)) };
}

export interface CreateTicketInput {
  sessionId?: string | null;
  customerId: string;
  orderId?: string | null;
  applianceType: string;
  brand: string;
  modelNumber?: string | null;
  serialNumber?: string | null;
  errorCode?: string | null;
  issueSummary: string;
  diagnosticReason?: string | null;
  channel: 'VOICE' | 'VIDEO' | 'TEXT' | 'FORM' | 'CALLBACK' | 'ADMIN';
  triageDecision?: string;
  ruleTriggered?: string;
  providerType?: 'FIXNEXUS' | 'AUTHORISED' | null;
  techId?: string | null;
  slotId?: string | null;
  customerLanguage: string;
  techLanguage: string;
  evidencePhotos?: string[];
  createdBy: string;
  initialStatus?: TicketStatus;
}

export function createTicket(db: DatabaseSync, input: CreateTicketInput): Record<string, unknown> {
  const cust = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(input.customerId) as Record<string, unknown> | undefined;
  if (!cust) throw new Error('Customer not found.');
  const ctx = inferApplianceContext(db, `${input.issueSummary} ${input.diagnosticReason || ''}`, input.brand, input.applianceType);
  const brand = ctx.brand || 'Unlisted brand';
  const type = ctx.applianceType || 'General Appliance';
  const unknownBrand = isUnknownBrand(db, brand);
  const summary = cleanField(input.diagnosticReason) && !input.issueSummary.toLowerCase().includes(String(input.diagnosticReason).toLowerCase())
    ? `${input.issueSummary} (${input.diagnosticReason})`
    : input.issueSummary;

  const warranty = checkWarranty(db, { order_id: input.orderId || undefined, serial_number: cleanField(input.serialNumber) || undefined, brand, appliance_type: type, customer_id: input.customerId });
  const manual = lookupManual(db, { appliance_type: type, brand, error_code: cleanField(input.errorCode) || undefined, symptom: summary });
  const safety = manual.safety_critical || input.triageDecision === 'ESCALATE_TO_HUMAN';

  const quote = quotePrice(db, {
    appliance_type: type, brand, in_warranty_covered: warranty.covered, unknown_brand: unknownBrand,
    purchase_price_inr: warranty.purchase_price_inr, purchase_date: warranty.purchase_date,
  });
  const provider: 'FIXNEXUS' | 'AUTHORISED' = unknownBrand ? 'FIXNEXUS' : input.providerType || quote.recommended_provider;

  const ranked = findTechnicians(db, {
    city: String(cust.city), lat: Number(cust.lat), lng: Number(cust.lng), appliance_type: type, brand,
    preferred_language: input.techLanguage, unknown_brand: unknownBrand,
  });
  const pool = provider === 'AUTHORISED' ? ranked.authorised : ranked.fixnexus;
  const tech = (input.techId ? ranked.all.find((t) => t.tech_id === input.techId) : undefined) || pool[0] || (provider === 'FIXNEXUS' ? ranked.all[0] : undefined);
  const ticketId = nextTicketId(db);
  const effectiveProvider = tech?.provider_type ?? provider;

  let slotDate: string | null = null;
  let slotWindow: string | null = null;
  if (tech && !safety) {
    const slotId = input.slotId || getAvailableSlots(db, tech.tech_id, 3)[0]?.slot_id;
    if (slotId) {
      const res = bookSlotAtomic(db, slotId, input.sessionId ?? null, ticketId);
      if (!res.ok) throw new Error(res.message);
      slotDate = res.slot.slot_date;
      slotWindow = res.slot.slot_window;
    }
  }

  const tat = safety ? CONFIG.HIGH_PRIORITY_TAT_HOURS : manual.tat_hours && manual.tat_hours < 24 ? manual.tat_hours : CONFIG.STANDARD_TAT_HOURS;
  const priority = safety ? 'P1' : cust.plan_tier !== 'FREE' ? 'P2' : warranty.covered ? 'P3' : 'P3';
  const part = manual.part_stock as Record<string, unknown> | null;
  const finalPrice = effectiveProvider === 'AUTHORISED' ? quote.authorised_price_inr : quote.fixnexus_price_inr; // brand-free under warranty
  const status: TicketStatus = input.initialStatus ?? (safety ? 'ESCALATED' : tech ? 'ASSIGNED' : 'NEW');
  const now = toIstIso();
  const briefInput = {
    ticketId, brand, applianceType: type, modelNumber: cleanField(input.modelNumber) || 'Not confirmed', errorCode: manual.error_code || cleanField(input.errorCode) || null,
    issueSummary: summary, partName: part ? String(part.part_name) : null, partSku: part ? String(part.sku) : null, stockStatus: part ? String(part.stock_status) : 'N/A',
    techLanguage: input.techLanguage, customerLanguage: input.customerLanguage, citation: manual.citation,
  };
  const assignment = tech
    ? `${effectiveProvider === 'AUTHORISED' ? `${brand}-authorised` : 'FixNexus'} technician ${tech.name}: ${tech.why}.`
    : provider === 'AUTHORISED'
      ? `No ${brand}-authorised technician is free nearby; the support team will book the brand visit and call you.`
      : 'No technician free in the city right now; the support team will assign one and call you.';

  db.prepare(
    `INSERT INTO tickets (ticket_id, session_id, customer_id, customer_name, customer_city, customer_phone, order_id, appliance_type, brand, model_number, serial_number, error_code, issue_summary, channel, priority, triage_decision, rule_triggered, warranty_status, warranty_clause, manual_citation, provider_type, tech_id, tech_name, assignment_reason, distance_km, slot_date, slot_window, customer_language, tech_language, tech_brief_translated, authorised_price_inr, final_price_inr, saving_inr, probable_sku, part_name, part_stock_status, part_stock_qty, tat_hours, est_repair_mins, tat_deadline, est_resolution_at, otp_code, status, assigned_agent, resolution_notes, rating, feedback, evidence_photos_json, resolved_at, created_at, updated_at)
     VALUES (${Array(51).fill('?').join(',')})`
  ).run(
    ticketId, input.sessionId ?? null, String(cust.customer_id), String(cust.name), String(cust.city), String(cust.phone_masked), warranty.order_id, type, brand,
    briefInput.modelNumber, cleanField(input.serialNumber) || 'Not verified', briefInput.errorCode, summary, input.channel, priority,
    input.triageDecision || (safety ? 'ESCALATE_TO_HUMAN' : 'DISPATCH'), input.ruleTriggered || (safety ? 'SAFETY_TRIGGER_RULE' : 'NON_SELFFIXABLE_FAULT'),
    warranty.status, warranty.clause_id, manual.citation, effectiveProvider, tech?.tech_id ?? null, tech?.name ?? null, assignment, tech?.distance_km ?? 0,
    slotDate, slotWindow, input.customerLanguage, input.techLanguage, buildTemplateBrief(briefInput), quote.authorised_base_inr, finalPrice,
    effectiveProvider === 'FIXNEXUS' ? quote.authorised_base_inr - finalPrice : 0, part ? String(part.sku) : null, part ? String(part.part_name) : null,
    part ? String(part.stock_status) : 'IN_STOCK', part ? Number(part.stock_qty) : 0, tat, manual.est_repair_mins, deadlineFor(slotDate, slotWindow, tat).tat,
    deadlineFor(slotDate, slotWindow, tat, manual.est_repair_mins).eta, otpFor(ticketId), status, safety ? null : null, null, null, null,
    JSON.stringify((input.evidencePhotos || []).slice(0, 4)), null, now, now
  );
  if (tech) db.prepare('UPDATE technicians SET active_load = active_load + 1 WHERE tech_id = ?').run(tech.tech_id);
  if (input.sessionId) db.prepare('UPDATE triage_sessions SET ticket_id = ?, brand = ?, appliance_type = ?, updated_at = ? WHERE session_id = ?').run(ticketId, brand, type, now, input.sessionId);

  addEvent(db, ticketId, 'STATUS', input.createdBy, `Ticket created via ${input.channel.toLowerCase()} (${priority}). ${manual.citation}`, null, 'BOOKED');
  if (status !== 'BOOKED') addEvent(db, ticketId, 'STATUS', 'SYSTEM', status === 'ESCALATED' ? 'Safety risk: routed to a human specialist (P1).' : assignment, 'BOOKED', status);
  logAudit(db, { sessionId: input.sessionId, ticketId, actor: input.createdBy, eventType: 'TICKET_CREATED', action: `${ticketId} ${brand} ${type} -> ${status} (${tech?.name ?? 'unassigned'})`, details: { finalPrice, provider: effectiveProvider, warranty: warranty.status } });

  notifyCustomer(db, String(cust.customer_id), 'TICKET', `${ticketId} ${status === 'ESCALATED' ? 'escalated to a specialist' : 'booked'}`, `${brand} ${type}: ${slotDate ? `${slotDate}, ${slotWindow}` : 'we will call you to schedule'}. OTP ${otpFor(ticketId)}.`, `/tickets/${ticketId}`);
  const ticket = getTicket(db, ticketId)!;
  broadcastEvent('ticket_updated', ticket, { customerId: String(cust.customer_id) });
  void refineBriefWithGemini(db, briefInput).catch(() => undefined);
  return ticket;
}

export function changeStatus(db: DatabaseSync, ticketId: string, to: TicketStatus, actor: string, note?: string, opts: { force?: boolean } = {}): Record<string, unknown> {
  const t = getTicket(db, ticketId);
  if (!t) throw new Error(`Ticket ${ticketId} not found.`);
  const from = String(t.status) as TicketStatus;
  if (from === to) return t;
  if (!opts.force && !TRANSITIONS[from].includes(to)) throw new Error(`Cannot move ${ticketId} from ${from} to ${to}. Allowed: ${TRANSITIONS[from].join(', ') || 'none (final state)'}.`);
  const now = toIstIso();
  db.prepare(`UPDATE tickets SET status = ?, updated_at = ?, resolved_at = CASE WHEN ? IN ('RESOLVED','CLOSED') THEN COALESCE(resolved_at, ?) ELSE resolved_at END, resolution_notes = CASE WHEN ? = 'RESOLVED' AND ? <> '' THEN ? ELSE resolution_notes END WHERE ticket_id = ?`).run(
    to, now, to, now, to, note || '', note || '', ticketId
  );
  if (['CANCELLED', 'RESOLVED', 'CLOSED'].includes(to) && !['CANCELLED', 'RESOLVED', 'CLOSED'].includes(from) && t.tech_id) {
    db.prepare('UPDATE technicians SET active_load = MAX(0, active_load - 1) WHERE tech_id = ?').run(String(t.tech_id));
  }
  if (to === 'CANCELLED') releaseSlotForTicket(db, ticketId);
  addEvent(db, ticketId, 'STATUS', actor, note || CUSTOMER_STATUS_COPY[to] || to, from, to);
  logAudit(db, { ticketId, actor, eventType: 'TICKET_STATUS', action: `${ticketId}: ${from} -> ${to}${note ? ` (${note})` : ''}` });
  notifyCustomer(db, String(t.customer_id), 'TICKET', `${ticketId}: ${to.replace(/_/g, ' ').toLowerCase()}`, CUSTOMER_STATUS_COPY[to] || note || to, `/tickets/${ticketId}`);
  const updated = getTicket(db, ticketId)!;
  broadcastEvent('ticket_updated', updated, { customerId: String(t.customer_id) });
  return updated;
}

export function addTicketNote(db: DatabaseSync, ticketId: string, actor: string, note: string, visibleToCustomer: boolean): void {
  const t = getTicket(db, ticketId);
  if (!t) throw new Error(`Ticket ${ticketId} not found.`);
  addEvent(db, ticketId, 'NOTE', actor, note, null, null, visibleToCustomer);
  db.prepare('UPDATE tickets SET updated_at = ? WHERE ticket_id = ?').run(toIstIso(), ticketId);
  if (visibleToCustomer) notifyCustomer(db, String(t.customer_id), 'TICKET', `Update on ${ticketId}`, note, `/tickets/${ticketId}`);
  broadcastEvent('ticket_note', { ticket_id: ticketId, actor, note, visibleToCustomer }, { customerId: visibleToCustomer ? String(t.customer_id) : null });
}

export function reassignTechnician(db: DatabaseSync, ticketId: string, techId: string, actor: string): Record<string, unknown> {
  const t = getTicket(db, ticketId);
  if (!t) throw new Error(`Ticket ${ticketId} not found.`);
  if (['CLOSED', 'CANCELLED', 'RESOLVED'].includes(String(t.status))) throw new Error(`${ticketId} is ${t.status}; reopen it before reassigning.`);
  const tech = db.prepare('SELECT * FROM technicians WHERE tech_id = ?').get(techId) as Record<string, unknown> | undefined;
  if (!tech) throw new Error(`Technician ${techId} not found.`);
  releaseSlotForTicket(db, ticketId);
  const slot = getAvailableSlots(db, techId, 3)[0];
  let slotDate: string | null = null;
  let slotWindow: string | null = null;
  if (slot) {
    const res = bookSlotAtomic(db, slot.slot_id, null, ticketId);
    if (res.ok) {
      slotDate = res.slot.slot_date;
      slotWindow = res.slot.slot_window;
    }
  }
  if (t.tech_id) db.prepare('UPDATE technicians SET active_load = MAX(0, active_load - 1) WHERE tech_id = ?').run(String(t.tech_id));
  db.prepare('UPDATE technicians SET active_load = active_load + 1 WHERE tech_id = ?').run(techId);
  db.prepare(`UPDATE tickets SET tech_id = ?, tech_name = ?, provider_type = ?, slot_date = ?, slot_window = ?, assignment_reason = ?, status = CASE WHEN status IN ('NEW','BOOKED','ESCALATED') THEN 'ASSIGNED' ELSE status END, updated_at = ? WHERE ticket_id = ?`).run(
    techId, String(tech.name), String(tech.provider_type), slotDate, slotWindow, `Reassigned by ${actor} to ${tech.name} (${tech.rating} rating).`, toIstIso(), ticketId
  );
  addEvent(db, ticketId, 'ASSIGNMENT', actor, `Technician changed to ${tech.name}${slotDate ? ` for ${slotDate} ${slotWindow}` : ''}.`);
  logAudit(db, { ticketId, actor, eventType: 'TICKET_REASSIGNED', action: `${ticketId} -> ${techId}` });
  notifyCustomer(db, String(t.customer_id), 'TICKET', `${ticketId}: new technician`, `${tech.name} will visit${slotDate ? ` on ${slotDate}, ${slotWindow}` : ''}.`, `/tickets/${ticketId}`);
  const updated = getTicket(db, ticketId)!;
  broadcastEvent('ticket_updated', updated, { customerId: String(t.customer_id) });
  return updated;
}

export function rescheduleTicket(db: DatabaseSync, ticketId: string, slotId: string, actor: string): Record<string, unknown> {
  const t = getTicket(db, ticketId);
  if (!t) throw new Error(`Ticket ${ticketId} not found.`);
  if (!['NEW', 'BOOKED', 'ASSIGNED', 'AWAITING_PARTS'].includes(String(t.status))) throw new Error(`Only upcoming visits can be rescheduled (current status ${t.status}).`);
  const slot = db.prepare('SELECT * FROM tech_slots WHERE slot_id = ?').get(slotId) as Record<string, unknown> | undefined;
  if (!slot) throw new Error('Slot not found.');
  if (t.tech_id && slot.tech_id !== t.tech_id) throw new Error('Pick a slot of the assigned technician.');
  releaseSlotForTicket(db, ticketId);
  const res = bookSlotAtomic(db, slotId, null, ticketId);
  if (!res.ok) throw new Error(res.message);
  const dl = deadlineFor(res.slot.slot_date, res.slot.slot_window, Number(t.tat_hours || 4), Number(t.est_repair_mins || 60));
  db.prepare('UPDATE tickets SET slot_date = ?, slot_window = ?, tat_deadline = ?, est_resolution_at = ?, updated_at = ? WHERE ticket_id = ?').run(res.slot.slot_date, res.slot.slot_window, dl.tat, dl.eta, toIstIso(), ticketId);
  addEvent(db, ticketId, 'RESCHEDULED', actor, `Visit moved to ${res.slot.slot_date}, ${res.slot.slot_window}.`);
  logAudit(db, { ticketId, actor, eventType: 'TICKET_RESCHEDULED', action: `${ticketId} -> ${res.slot.slot_date} ${res.slot.slot_window}` });
  const updated = getTicket(db, ticketId)!;
  broadcastEvent('ticket_updated', updated, { customerId: String(t.customer_id) });
  return updated;
}

export function rateTicket(db: DatabaseSync, ticketId: string, customerId: string, rating: number, feedback: string): Record<string, unknown> {
  const t = getTicket(db, ticketId);
  if (!t || t.customer_id !== customerId) throw new Error('Ticket not found.');
  if (!['RESOLVED', 'CLOSED'].includes(String(t.status))) throw new Error('You can rate a ticket once the repair is completed.');
  const r = Math.max(1, Math.min(5, Math.round(rating)));
  db.prepare('UPDATE tickets SET rating = ?, feedback = ?, updated_at = ? WHERE ticket_id = ?').run(r, feedback.slice(0, 500), toIstIso(), ticketId);
  addEvent(db, ticketId, 'FEEDBACK', 'CUSTOMER', `Rated ${r}/5${feedback ? `: ${feedback}` : ''}`);
  if (t.status === 'RESOLVED') return changeStatus(db, ticketId, 'CLOSED', 'CUSTOMER', 'Closed after customer feedback.');
  return getTicket(db, ticketId)!;
}
