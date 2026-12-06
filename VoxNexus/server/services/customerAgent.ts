import { Type, type FunctionDeclaration } from '@google/genai';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, toIstIso } from '../config.ts';
import { detectLanguageFromText, getLanguageConfig } from '../config/languages.ts';
import { customerSystemInstruction } from './agentPrompts.ts';
import { logAudit } from './audit.ts';
import { cleanField, inferApplianceContext, isUnknownBrand } from './catalogue.ts';
import { ANSWER_NOW, fastThinking, gemini, modelCandidates, noteModelFailure, withTimeout } from './gemini.ts';
import { runRag } from './ragService.ts';
import { bookCallback, createSupportRequest, helplineInfo, startHandoff } from './supportService.ts';
import { createTicket, getTicket, OPEN_STATUSES, slaState, ticketEvents } from './ticketService.ts';
import {
  checkWarranty, detectSafetyRisk, ensureSession, findTechnicians, getAvailableSlots, getSession, holdSlot, identifyAppliance, lookupManual, quotePrice, triageDecision, updateSession,
} from './triageEngine.ts';

const S = Type.STRING;
const B = Type.BOOLEAN;
const N = Type.NUMBER;
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: Type.OBJECT, properties, required } as never);

export const CUSTOMER_TOOLS: FunctionDeclaration[] = [
  { name: 'get_customer_appliances', description: "Lists the customer's registered appliances (wallet) with warranty days left and health score.", parameters: obj({}) },
  { name: 'identify_appliance', description: 'Matches brand / model / serial / appliance type against the catalogue and the customer wallet.', parameters: obj({ brand: { type: S }, model_number: { type: S }, serial_number: { type: S }, appliance_type: { type: S }, order_id: { type: S } }) },
  { name: 'read_sticker_from_frame', description: 'Records what you read from the model sticker / display in the camera frame. Use confidence below 0.65 when unsure.', parameters: obj({ observed_brand: { type: S }, observed_model: { type: S }, observed_serial: { type: S }, observed_error_code: { type: S }, observed_appliance_type: { type: S }, confidence: { type: N } }, ['confidence']) },
  { name: 'lookup_error_code', description: "Finds the fault in the device brand's manual by error code or symptom: page, clause, self-fixable and safety flags, probable spare part stock.", parameters: obj({ appliance_type: { type: S }, brand: { type: S }, error_code: { type: S }, symptom: { type: S } }) },
  { name: 'search_knowledge_rag', description: 'Searches the brand manuals and companion-app guides with a natural-language question. Returns cited answer and steps.', parameters: obj({ query: { type: S }, appliance_type: { type: S }, brand: { type: S } }, ['query']) },
  { name: 'get_fixing_guideline', description: 'Gets the step-by-step self-fix guideline for the identified safe fault.', parameters: obj({ appliance_type: { type: S }, brand: { type: S }, error_code: { type: S } }) },
  { name: 'next_selffix_step', description: 'Marks the current self-fix step done and returns the next step.', parameters: obj({}) },
  { name: 'record_selffix_result', description: 'Records whether self-fix solved the problem. resolved=false moves to technician dispatch.', parameters: obj({ resolved: { type: B }, notes: { type: S } }, ['resolved']) },
  { name: 'check_warranty', description: 'Deterministic warranty check (days left, coverage, exclusions) from the wallet / serial.', parameters: obj({ order_id: { type: S }, serial_number: { type: S }, brand: { type: S }, appliance_type: { type: S }, physical_or_liquid_damage: { type: B } }) },
  { name: 'get_triage_decision', description: 'Runs the triage rule engine: SELF_FIX, DISPATCH, DISPATCH_FIXNEXUS_ONLY or ESCALATE_TO_HUMAN.', parameters: obj({ user_text: { type: S } }) },
  { name: 'get_price_options', description: 'Brand-authorised vs FixNexus (20% lower) price, recommendation and repair-vs-replace advice.', parameters: obj({ service_type: { type: S, enum: ['Inspection Visit', 'General Maintenance', 'Part / Gas Repair', 'Installation / Uninstall'] } }) },
  { name: 'find_technicians', description: 'Nearest qualified technicians (FixNexus and brand-authorised) ranked by distance, skill, language and rating.', parameters: obj({ preferred_language: { type: S } }) },
  { name: 'get_available_slots', description: 'Free 2-hour slots for a technician over the next days.', parameters: obj({ tech_id: { type: S } }, ['tech_id']) },
  { name: 'hold_slot', description: 'Temporarily holds a slot while you read back the booking.', parameters: obj({ slot_id: { type: S } }, ['slot_id']) },
  {
    name: 'confirm_booking_and_create_ticket',
    description: 'Creates the repair ticket ONLY after the customer said yes to the read-back.',
    parameters: obj(
      { user_confirmed: { type: B }, provider_type: { type: S, enum: ['FIXNEXUS', 'AUTHORISED'] }, tech_id: { type: S }, slot_id: { type: S }, brand: { type: S }, appliance_type: { type: S }, model_number: { type: S }, serial_number: { type: S }, error_code: { type: S }, issue_summary: { type: S }, diagnostic_reason: { type: S } },
      ['user_confirmed', 'issue_summary']
    ),
  },
  { name: 'set_language_preferences', description: 'Records the language you are now speaking with the customer and/or the technician brief language.', parameters: obj({ customer_language: { type: S }, tech_language: { type: S } }) },
  { name: 'escalate_to_human', description: 'Immediate safety escalation (smoke, sparks, gas, shock). Creates an urgent human handoff.', parameters: obj({ reason: { type: S } }, ['reason']) },
  { name: 'get_my_tickets', description: "Lists the customer's recent tickets with status, technician and slot.", parameters: obj({}) },
  { name: 'get_ticket_status', description: 'Detailed status and timeline of one ticket.', parameters: obj({ ticket_id: { type: S } }, ['ticket_id']) },
  { name: 'book_callback', description: 'Books a call-back from a human support agent.', parameters: obj({ reason: { type: S }, preferred_date: { type: S, description: 'YYYY-MM-DD' }, preferred_window: { type: S, description: 'e.g. 15:00-17:00' } }, ['reason']) },
  { name: 'raise_support_request', description: 'Creates a written support request for the support team when the customer prefers it.', parameters: obj({ description: { type: S }, category: { type: S }, urgency: { type: S, enum: ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'] } }, ['description']) },
  { name: 'transfer_to_human_agent', description: 'Starts a live chat with a human support agent, passing the conversation so far.', parameters: obj({ reason: { type: S } }, ['reason']) },
  { name: 'get_support_contacts', description: 'Helpline number, hours, WhatsApp and email.', parameters: obj({}) },
];

function devicesSummary(db: DatabaseSync, customerId: string): string {
  const rows = db.prepare('SELECT order_id, nickname, brand, appliance_type, model_number, warranty_end_date, extended_warranty_end_date FROM orders WHERE customer_id = ? LIMIT 15').all(customerId) as Array<Record<string, string>>;
  return rows.map((r) => `${r.nickname} = ${r.brand} ${r.appliance_type} ${r.model_number} [${r.order_id}]`).join('; ');
}

export function buildCustomerInstruction(db: DatabaseSync, customerId: string, languageMode: string, techLanguage: string, channel: 'VOICE' | 'TEXT'): string {
  const c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId) as Record<string, string>;
  return customerSystemInstruction({
    customerName: c.name, city: c.city, plan: c.plan_tier, preferredLanguage: c.preferred_language, languageMode, techLanguage,
    devicesSummary: devicesSummary(db, customerId), channel,
  });
}

function sessionDevice(db: DatabaseSync, ses: Record<string, unknown>, args: Record<string, unknown>) {
  const ctx = inferApplianceContext(db, String(args.symptom || args.query || args.user_text || ses.issue_summary || ''), (args.brand as string) || (ses.brand as string), (args.appliance_type as string) || (ses.appliance_type as string));
  return { brand: ctx.brand, type: ctx.applianceType };
}

/** Executes one customer-agent tool. Every call is audited; results are plain JSON for Gemini. */
/**
 * When the conversation has identified a brand + device type that matches exactly one device in the
 * customer's wallet, link it: the case panel, warranty check and ticket then use that device's serial.
 */
function autoLinkWallet(db: DatabaseSync, sessionId: string, customerId: string): void {
  const s = getSession(db, sessionId);
  if (!s || s.order_id || !s.brand || !s.appliance_type) return;
  const rows = db.prepare('SELECT order_id, model_number, serial_number FROM orders WHERE customer_id = ? AND LOWER(brand) = LOWER(?) AND appliance_type = ?').all(customerId, String(s.brand), String(s.appliance_type)) as Array<Record<string, string>>;
  if (rows.length === 1) updateSession(db, sessionId, { order_id: rows[0].order_id, model_number: (s.model_number as string) || rows[0].model_number, serial_number: (s.serial_number as string) || rows[0].serial_number });
}

function isSessionSafetyLocked(db: DatabaseSync, sessionId: string): boolean {
  const ses = getSession(db, sessionId);
  if (!ses || Number(ses.safety_triggered) !== 1) return false;
  const openHandoff = db.prepare(`SELECT status FROM handoffs WHERE session_id = ? ORDER BY created_at DESC LIMIT 1`).get(sessionId) as { status: string } | undefined;
  return !openHandoff || openHandoff.status !== 'RESOLVED';
}

export async function executeCustomerTool(db: DatabaseSync, sessionId: string, customerId: string, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  ensureSession(db, sessionId, customerId);
  const ses = getSession(db, sessionId)!;
  const cust = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId) as Record<string, unknown>;
  const t0 = performance.now();
  let result: Record<string, unknown>;
  try {
    if (isSessionSafetyLocked(db, sessionId) && ['hold_slot', 'confirm_booking_and_create_ticket', 'get_fixing_guideline', 'next_selffix_step'].includes(name)) {
      result = { status: 'safety_locked', message: 'This chat is locked to a human safety handoff until a support agent releases it. Do not hold slots or give repair steps.' };
    } else {
      result = await runTool();
    }
    updateSession(db, sessionId, { failed_tool_calls: 0 });
    autoLinkWallet(db, sessionId, customerId);
  } catch (err) {
    const failures = Number(ses.failed_tool_calls || 0) + 1;
    updateSession(db, sessionId, { failed_tool_calls: failures });
    result = {
      status: 'error',
      message: err instanceof Error ? err.message : 'Tool failed',
      guidance: failures >= CONFIG.MAX_TOOL_FAILURES_BEFORE_HANDOFF ? 'Tool failed repeatedly: apologise and offer transfer_to_human_agent, book_callback or the helpline.' : 'Retry once with corrected arguments.',
    };
  }
  logAudit(db, { sessionId, actor: 'AI', eventType: `TOOL_${name.toUpperCase()}`, action: `${name}(${JSON.stringify(args).slice(0, 160)}) -> ${String(result.status ?? 'ok')}`, durationMs: Math.round(performance.now() - t0) });
  return result;

  async function runTool(): Promise<Record<string, unknown>> {
    switch (name) {
      case 'get_customer_appliances': {
        const rows = db.prepare('SELECT order_id, nickname, brand, appliance_type, model_number, serial_number, warranty_end_date, extended_warranty_end_date, health_score FROM orders WHERE customer_id = ?').all(customerId) as Array<Record<string, unknown>>;
        return {
          status: 'ok',
          appliances: rows.map((r) => {
            const end = String(r.extended_warranty_end_date && String(r.extended_warranty_end_date) > String(r.warranty_end_date) ? r.extended_warranty_end_date : r.warranty_end_date);
            return { ...r, warranty_days_left: Math.ceil((new Date(end + 'T23:59:59+05:30').getTime() - Date.now()) / 86400000) };
          }),
        };
      }
      case 'identify_appliance': {
        const res = identifyAppliance(db, { ...(args as Record<string, string>), customer_id: customerId });
        updateSession(db, sessionId, { brand: res.brand || null, appliance_type: res.appliance_type || null, model_number: res.model_number, serial_number: res.serial_number, order_id: res.order_id });
        return res as unknown as Record<string, unknown>;
      }
      case 'read_sticker_from_frame': {
        const conf = Number(args.confidence ?? 0.8);
        if (conf < 0.65) return { status: 'low_confidence', requires_reshow: true, message: 'Ask the customer to hold the phone 10 cm from the sticker, avoid glare, and keep it steady.' };
        const brand = cleanField(args.observed_brand as string);
        const model = cleanField(args.observed_model as string);
        const serial = cleanField(args.observed_serial as string);
        const code = cleanField(args.observed_error_code as string);
        const type = cleanField(args.observed_appliance_type as string);
        updateSession(db, sessionId, { brand: brand || (ses.brand as string) || null, model_number: model || (ses.model_number as string) || null, serial_number: serial || (ses.serial_number as string) || null, error_code: code || (ses.error_code as string) || null, appliance_type: type || (ses.appliance_type as string) || null, sticker_verified: 0 });
        const ident = identifyAppliance(db, { brand, model_number: model, serial_number: serial, appliance_type: type, customer_id: customerId });
        return { status: 'ok', ai_read_requires_confirmation: true, read: { brand, model, serial, code }, identification: ident };
      }
      case 'lookup_error_code': {
        const d = sessionDevice(db, ses, args);
        const res = lookupManual(db, { appliance_type: d.type, brand: d.brand, error_code: args.error_code as string, symptom: args.symptom as string });
        if (res.found) updateSession(db, sessionId, { brand: res.brand || d.brand || null, appliance_type: res.appliance_type, error_code: res.error_code, issue_summary: (args.symptom as string) || res.symptom, manual_citation_json: res });
        const { part_stock, ...rest } = res;
        return { status: res.found ? 'ok' : 'not_found', ...rest, part: part_stock ? { sku: part_stock.sku, name: part_stock.part_name, stock: part_stock.stock_qty, stock_status: part_stock.stock_status, city: part_stock.warehouse_city } : null };
      }
      case 'search_knowledge_rag': {
        const d = sessionDevice(db, ses, args);
        const rag = await runRag(db, { query: String(args.query || ''), brand: d.brand, applianceType: d.type, orderId: (ses.order_id as string) || undefined, language: String(ses.detected_language || ses.customer_language || 'Auto'), sessionId });
        if (rag.detected.applianceType) updateSession(db, sessionId, { brand: rag.detected.brand || null, appliance_type: rag.detected.applianceType, issue_summary: (ses.issue_summary as string) || String(args.query).slice(0, 200) });
        return { status: 'ok', answer: rag.answer, recommended_action: rag.recommendedAction, steps: rag.steps, citations: rag.citations.slice(0, 3).map((c) => `[Manual: ${c.docId}, p.${c.page}, clause ${c.clauseId}]`), matched_error: rag.matchedErrorCode, part: rag.partStock, mode: rag.mode, ...(rag.webSources?.length ? { web_sources: rag.webSources } : {}) };
      }
      case 'get_fixing_guideline': {
        const d = sessionDevice(db, ses, args);
        const m = lookupManual(db, { appliance_type: d.type, brand: d.brand, error_code: (args.error_code as string) || (ses.error_code as string) || undefined, symptom: (ses.issue_summary as string) || undefined });
        if (!m.found || !m.self_fixable) return { status: 'not_self_fixable', citation: m.citation, message: 'No safe self-fix for this fault. Move to technician booking.' };
        updateSession(db, sessionId, { current_step_index: 0, steps_completed_json: [], manual_citation_json: m, error_code: m.error_code });
        return { status: 'ok', citation: m.citation, total_steps: m.steps.length, current_step_index: 0, current_step: m.steps[0], all_steps: m.steps };
      }
      case 'next_selffix_step': {
        const m = ses.manual_citation_json ? (JSON.parse(String(ses.manual_citation_json)) as { steps: string[] }) : { steps: [] };
        const next = Number(ses.current_step_index || 0) + 1;
        const done = JSON.parse(String(ses.steps_completed_json || '[]')) as number[];
        done.push(next - 1);
        updateSession(db, sessionId, { current_step_index: next, steps_completed_json: Array.from(new Set(done)) });
        if (next >= m.steps.length) return { status: 'all_steps_done', message: 'All steps done. Ask if the problem is solved, then call record_selffix_result.' };
        return { status: 'ok', current_step_index: next, current_step: m.steps[next], remaining: m.steps.length - next - 1 };
      }
      case 'record_selffix_result': {
        const resolved = Boolean(args.resolved);
        updateSession(db, sessionId, { steps_failed: resolved ? 0 : 1, triage_decision: resolved ? 'SELF_FIX' : 'DISPATCH', rule_triggered: resolved ? 'SELFFIX_RESOLVED' : 'SELFFIX_EXHAUSTED_DISPATCH' });
        return { status: 'ok', resolved, next_action: resolved ? 'Congratulate, offer care tips, end politely.' : 'Proceed to warranty, price and technician booking.' };
      }
      case 'check_warranty': {
        const d = sessionDevice(db, ses, args);
        const res = checkWarranty(db, { order_id: (args.order_id as string) || (ses.order_id as string) || undefined, serial_number: (args.serial_number as string) || (ses.serial_number as string) || undefined, brand: d.brand, appliance_type: d.type, physical_or_liquid_damage: Boolean(args.physical_or_liquid_damage), customer_id: customerId });
        updateSession(db, sessionId, { warranty_json: res, order_id: res.order_id || (ses.order_id as string) || null });
        return { ...res };
      }
      case 'get_triage_decision': {
        const m = ses.manual_citation_json ? (JSON.parse(String(ses.manual_citation_json)) as { self_fixable?: boolean; safety_critical?: boolean; steps?: string[] }) : {};
        const res = triageDecision({
          user_text: (args.user_text as string) || (ses.issue_summary as string) || '', safety_critical: Boolean(m.safety_critical), self_fixable: Boolean(m.self_fixable),
          steps_total: m.steps?.length ?? 0, steps_completed: Number(ses.current_step_index || 0), steps_failed: Number(ses.steps_failed) === 1, unknown_brand: Boolean(ses.brand) && isUnknownBrand(db, String(ses.brand)),
        });
        updateSession(db, sessionId, { triage_decision: res.decision, rule_triggered: res.rule_triggered, safety_triggered: res.decision === 'ESCALATE_TO_HUMAN' ? 1 : 0 });
        return { status: 'ok', ...res };
      }
      case 'get_price_options': {
        const d = sessionDevice(db, ses, args);
        if (!d.type) return { status: 'need_device', message: 'Identify the appliance first.' };
        const w = ses.warranty_json ? (JSON.parse(String(ses.warranty_json)) as ReturnType<typeof checkWarranty>) : checkWarranty(db, { order_id: (ses.order_id as string) || undefined, brand: d.brand, appliance_type: d.type, customer_id: customerId });
        const m = ses.manual_citation_json ? (JSON.parse(String(ses.manual_citation_json)) as { part_stock?: { unit_price_inr?: number } }) : {};
        const q = quotePrice(db, { appliance_type: d.type, brand: d.brand, service_type: args.service_type as string, in_warranty_covered: w.covered, unknown_brand: isUnknownBrand(db, d.brand), purchase_price_inr: w.purchase_price_inr, purchase_date: w.purchase_date, part_price_inr: m.part_stock?.unit_price_inr ?? null });
        updateSession(db, sessionId, { quote_json: q });
        return { status: 'ok', warranty_status: w.status, ...q };
      }
      case 'find_technicians': {
        const d = sessionDevice(db, ses, args);
        if (!d.type) return { status: 'need_device', message: 'Identify the appliance first.' };
        const lang = String(args.preferred_language || ses.tech_language || 'Hindi');
        const res = findTechnicians(db, { city: String(cust.city), lat: Number(cust.lat), lng: Number(cust.lng), appliance_type: d.type, brand: d.brand, preferred_language: lang, unknown_brand: isUnknownBrand(db, d.brand), limit: 3 });
        return { status: 'ok', city: cust.city, authorised: res.authorised, fixnexus: res.fixnexus };
      }
      case 'get_available_slots': {
        const slots = getAvailableSlots(db, String(args.tech_id), 4);
        return { status: slots.length ? 'ok' : 'no_slots', tech_id: args.tech_id, slots: slots.slice(0, 8) };
      }
      case 'hold_slot': {
        const res = holdSlot(db, String(args.slot_id), sessionId);
        if (res.ok) updateSession(db, sessionId, { held_slot_id: String(args.slot_id) });
        return { status: res.ok ? 'held' : 'unavailable', ...res };
      }
      case 'confirm_booking_and_create_ticket': {
        if (!args.user_confirmed) return { status: 'confirmation_required', message: 'Read back device, price, slot, technician and language, and get an explicit yes first.' };
        const d = sessionDevice(db, ses, args);
        // Resolve the order_id for the requested device (in case the customer switched to another device in the same session).
        let targetOrderId: string | null = (ses.order_id as string) || null;
        if ((args.brand || args.appliance_type) && (String(args.brand || '').toLowerCase() !== String(ses.brand || '').toLowerCase() || String(args.appliance_type || '') !== String(ses.appliance_type || ''))) {
          const matchedOrders = db.prepare('SELECT order_id, model_number, serial_number FROM orders WHERE customer_id = ? AND LOWER(brand) = LOWER(?) AND appliance_type = ?').all(customerId, d.brand, d.type) as Array<Record<string, string>>;
          targetOrderId = matchedOrders.length >= 1 ? matchedOrders[0].order_id : null;
          updateSession(db, sessionId, { order_id: targetOrderId, brand: d.brand, appliance_type: d.type, model_number: (args.model_number as string) || matchedOrders[0]?.model_number || null, serial_number: (args.serial_number as string) || matchedOrders[0]?.serial_number || null });
        }
        // If this device already has an open ticket, allow creating a new ticket and link the earlier ticket as reference.
        let referencedTicketId: string | null = null;
        if (targetOrderId) {
          const open = db.prepare(`SELECT ticket_id FROM tickets WHERE order_id = ? AND customer_id = ? AND status NOT IN ('RESOLVED','CLOSED','CANCELLED') ORDER BY created_at DESC LIMIT 1`).get(targetOrderId, customerId) as { ticket_id: string } | undefined;
          if (open) referencedTicketId = open.ticket_id;
        }
        if (!referencedTicketId && ses.ticket_id) {
          const existing = getTicket(db, String(ses.ticket_id));
          if (existing && OPEN_STATUSES.includes(String(existing.status) as never) && String(existing.brand).toLowerCase() === d.brand.toLowerCase() && String(existing.appliance_type) === d.type) {
            referencedTicketId = String(existing.ticket_id);
          }
        }
        const baseIssue = String(args.issue_summary || ses.issue_summary || 'Repair requested');
        const issueWithRef = referencedTicketId ? `${baseIssue} [Ref: ${referencedTicketId}]` : baseIssue;
        const diagWithRef = referencedTicketId
          ? `${args.diagnostic_reason ? `${String(args.diagnostic_reason)} · ` : ''}Follow-up ticket referencing ${referencedTicketId}`
          : (args.diagnostic_reason as string);
        const ticket = createTicket(db, {
          sessionId, customerId, orderId: targetOrderId, applianceType: d.type, brand: d.brand,
          modelNumber: (args.model_number as string) || (ses.model_number as string), serialNumber: (args.serial_number as string) || (ses.serial_number as string),
          errorCode: (args.error_code as string) || (ses.error_code as string), issueSummary: issueWithRef, diagnosticReason: diagWithRef,
          channel: String(ses.channel || 'VOICE') === 'TEXT' ? 'TEXT' : 'VOICE', triageDecision: (ses.triage_decision as string) || undefined, ruleTriggered: (ses.rule_triggered as string) || undefined,
          providerType: (args.provider_type as 'FIXNEXUS' | 'AUTHORISED') || null, techId: (args.tech_id as string) || null, slotId: (args.slot_id as string) || (ses.held_slot_id as string) || null,
          customerLanguage: String(ses.detected_language || ses.customer_language), techLanguage: String(ses.tech_language), evidencePhotos: JSON.parse(String(ses.evidence_photos_json || '[]')), createdBy: 'AI',
        });
        updateSession(db, sessionId, { held_slot_id: null });
        return {
          status: 'ticket_created',
          ...(referencedTicketId ? { referenced_ticket_id: referencedTicketId } : {}),
          ticket: { ticket_id: ticket.ticket_id, status: ticket.status, tech_name: ticket.tech_name, slot_date: ticket.slot_date, slot_window: ticket.slot_window, final_price_inr: ticket.final_price_inr, provider_type: ticket.provider_type, otp_on_screen: true, ...(referencedTicketId ? { referenced_ticket_id: referencedTicketId } : {}) },
        };
      }
      case 'set_language_preferences': {
        const cl = args.customer_language ? getLanguageConfig(String(args.customer_language)).code : null;
        const tl = args.tech_language ? getLanguageConfig(String(args.tech_language)).code : null;
        updateSession(db, sessionId, { detected_language: cl && cl !== 'Auto' ? cl : (ses.detected_language as string) || null, tech_language: tl && tl !== 'Auto' ? tl : String(ses.tech_language) });
        return { status: 'ok', customer_language: cl || ses.detected_language, tech_language: tl || ses.tech_language };
      }
      case 'escalate_to_human': {
        updateSession(db, sessionId, { safety_triggered: 1, triage_decision: 'ESCALATE_TO_HUMAN', rule_triggered: 'SAFETY_TRIGGER_RULE' });
        const h = startHandoff(db, { customerId, reason: `SAFETY: ${String(args.reason || 'safety risk')}`, sessionId, language: String(ses.detected_language || ses.customer_language), transcript: recentTranscript(db, sessionId) });
        return { status: 'escalated', handoff_id: h.handoff.handoff_id, queue_position: h.queuePosition, safe_instruction: 'Switch off the main power/MCB from a safe distance, keep everyone away, do not touch the appliance. If there is fire, smoke spreading or injury, call 112 now.', helpline: CONFIG.HELPLINE_NUMBER };
      }
      case 'get_my_tickets': {
        const rows = db.prepare('SELECT ticket_id, brand, appliance_type, status, tech_name, slot_date, slot_window, final_price_inr, created_at FROM tickets WHERE customer_id = ? ORDER BY created_at DESC LIMIT 6').all(customerId);
        return { status: 'ok', tickets: rows };
      }
      case 'get_ticket_status': {
        const t = getTicket(db, String(args.ticket_id || '').toUpperCase());
        if (!t || t.customer_id !== customerId) return { status: 'not_found', message: 'No ticket with that ID on this account.' };
        const ev = ticketEvents(db, String(t.ticket_id), true) as Array<Record<string, unknown>>;
        return { status: 'ok', ticket_id: t.ticket_id, state: t.status, tech_name: t.tech_name, slot: `${t.slot_date ?? ''} ${t.slot_window ?? ''}`.trim(), sla: slaState(t), last_update: ev[ev.length - 1]?.note ?? null };
      }
      case 'book_callback': {
        const cb = bookCallback(db, { customerId, reason: String(args.reason || 'Customer requested a call'), preferredDate: args.preferred_date as string, preferredWindow: args.preferred_window as string, language: String(ses.detected_language || cust.preferred_language), source: 'AI_ASSISTANT', sessionId });
        return { status: 'callback_booked', callback_id: cb.callback_id, date: cb.preferred_date, window: cb.preferred_window };
      }
      case 'raise_support_request': {
        const d = sessionDevice(db, ses, args);
        const r = createSupportRequest(db, { customerId, orderId: (ses.order_id as string) || null, applianceType: d.type, brand: d.brand, category: String(args.category || 'Repair'), urgency: String(args.urgency || 'MEDIUM'), description: String(args.description), descriptionLanguage: String(ses.detected_language || cust.preferred_language), contactPreference: 'PHONE_CALL', preferredWindow: 'Any time' });
        return { status: 'request_created', request_id: r.request_id };
      }
      case 'transfer_to_human_agent': {
        const h = startHandoff(db, { customerId, reason: String(args.reason || 'Customer asked for a human'), sessionId, language: String(ses.detected_language || cust.preferred_language), transcript: recentTranscript(db, sessionId) });
        return { status: 'transferred', handoff_id: h.handoff.handoff_id, queue_position: h.queuePosition, message: 'Tell the customer a support agent will join the chat on their Support screen shortly.' };
      }
      case 'get_support_contacts':
        return { status: 'ok', ...helplineInfo() };
      default:
        return { status: 'unknown_tool', message: `Unknown tool ${name}` };
    }
  }
}

function recentTranscript(db: DatabaseSync, sessionId: string, limit = 16) {
  return (db.prepare('SELECT speaker, text FROM chat_messages WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(sessionId, limit) as Array<{ speaker: string; text: string }>).reverse();
}

/** Formats persisted chat_messages into strictly alternating user/model Content turns for Gemini chats.create({ history }). */
function buildGeminiHistory(db: DatabaseSync, sessionId: string, currentUserText: string): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const rows = recentTranscript(db, sessionId, 18);
  // /api/me/chat saves the current USER message right before calling runChatTurn; drop that trailing copy so we don't duplicate it.
  if (rows.length && rows[rows.length - 1].speaker === 'USER' && rows[rows.length - 1].text === currentUserText) {
    rows.pop();
  }
  const turns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const r of rows) {
    const text = (r.text || '').trim();
    if (!text) continue;
    const role: 'user' | 'model' = r.speaker === 'AI' ? 'model' : 'user';
    const formatted = r.speaker === 'SYSTEM' ? `[System event] ${text}` : text;
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += `\n${formatted}`;
    } else {
      turns.push({ role, parts: [{ text: formatted }] });
    }
  }
  // Gemini history should start with 'user' and end with 'model' before the next sendMessage('user').
  while (turns.length && turns[0].role !== 'user') turns.shift();
  if (turns.length && turns[turns.length - 1].role === 'user') {
    turns.push({ role: 'model', parts: [{ text: 'Understood, continuing from that context.' }] });
  }
  return turns;
}

/** Compact conversation summary injected into Live Voice system instructions on connect/reconnect. */
export function recentConversationSummary(db: DatabaseSync, sessionId: string): string {
  const rows = recentTranscript(db, sessionId, 10).filter((r) => (r.text || '').trim().length > 0);
  if (!rows.length) return '';
  return rows.map((r) => `${r.speaker}: ${r.text.slice(0, 300)}`).join('\n');
}

export function saveMessage(db: DatabaseSync, m: { sessionId: string; customerId: string; speaker: 'USER' | 'AI' | 'SYSTEM'; channel: 'VOICE' | 'TEXT' | 'RAG' | 'VISION'; language: string; text: string; citations?: unknown }): void {
  db.prepare(`INSERT INTO chat_messages VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`).run(
    `MSG-${Date.now()}-${Math.floor(Math.random() * 1e6)}`, m.sessionId, m.customerId, m.speaker, m.channel, m.language, m.text.slice(0, 4000), m.citations ? JSON.stringify(m.citations) : null, toIstIso()
  );
  // Invalidate cached text chat if a voice/vision/rag message arrived so the next text turn includes it.
  if (m.channel !== 'TEXT') chats.delete(m.sessionId);
}

// ------------------------------------------------------------------ typed chat turn (Gemini text w/ tools -> deterministic router)
export interface ChatTurnResult {
  reply: string;
  mode: 'GEMINI' | 'OFFLINE_RULES';
  language: string;
  tools: Array<{ name: string; result: Record<string, unknown> }>;
  suggestedActions: Array<'BOOK_TECHNICIAN' | 'TALK_TO_HUMAN' | 'BOOK_CALLBACK' | 'OPEN_TICKETS' | 'START_SELF_FIX' | 'CALL_HELPLINE' | 'ADD_DEVICE'>;
  safetyLocked?: boolean;
  latencyMs: number;
}

const chats = new Map<string, { chat: ReturnType<NonNullable<ReturnType<typeof gemini>>['chats']['create']>; model: string; key: string; at: number }>();
/** A text reply never waits longer than this for Gemini; after it the instant rules engine answers. */
const CHAT_BUDGET_MS = 30000;

export async function runChatTurn(
  db: DatabaseSync,
  sessionId: string,
  customerId: string,
  text: string,
  onEvent?: (ev: { type: 'tool'; name: string } | { type: 'delta'; text: string }) => void
): Promise<ChatTurnResult> {
  const t0 = performance.now();
  ensureSession(db, sessionId, customerId, 'TEXT');
  updateSession(db, sessionId, { channel: 'TEXT' });
  const ses = getSession(db, sessionId)!;
  const detected = detectLanguageFromText(text);
  const languageMode = String(ses.customer_language || 'Auto');
  const language = languageMode === 'Auto' ? detected : languageMode;
  if (languageMode === 'Auto') updateSession(db, sessionId, { detected_language: detected });
  const tools: ChatTurnResult['tools'] = [];

  if (isSessionSafetyLocked(db, sessionId)) {
    const hing = language === 'Hinglish' || language === 'Hindi';
    const reply = hing
      ? `⚠️ Yeh chat safety escalation ki wajah se abhi human support agent ke paas locked hai. Kripya MCB/main power band rakhein aur device ko haath na lagayein. Emergency: Fire Brigade **101**, Ambulance **102 / 108**, Emergency **112**, ya Support Helpline **${CONFIG.HELPLINE_NUMBER}** par call karein.`
      : `⚠️ This chat is locked to a human safety handoff until a support agent releases it. Keep the main MCB/power off and stay away from the appliance. Emergency: Fire Brigade **101**, Ambulance **102 / 108**, Emergency **112**, or Support Helpline **${CONFIG.HELPLINE_NUMBER}**.`;
    onEvent?.({ type: 'delta', text: reply });
    return { reply, mode: 'OFFLINE_RULES', language, tools, suggestedActions: ['CALL_HELPLINE', 'TALK_TO_HUMAN'], safetyLocked: true, latencyMs: Math.round(performance.now() - t0) };
  }

  if (gemini()) {
    const toolCache = new Map<string, Record<string, unknown>>();
    // Try every model on the main key, then on backup keys, inside one overall time budget.
    for (const { model, key, ai } of modelCandidates()) {
      const left = () => CHAT_BUDGET_MS - (performance.now() - t0);
      if (left() < 3000) break;
      const limit = () => Math.max(2000, Math.min(15000, left()));
      try {
        let entry = chats.get(sessionId);
        if (!entry || entry.model !== model || entry.key !== key || Date.now() - entry.at > 30 * 60000) {
          const history = buildGeminiHistory(db, sessionId, text);
          entry = {
            model,
            key,
            at: Date.now(),
            chat: ai.chats.create({ model, history, config: { systemInstruction: buildCustomerInstruction(db, customerId, languageMode, String(ses.tech_language), 'TEXT'), tools: [{ functionDeclarations: CUSTOMER_TOOLS }], temperature: 0.4, ...fastThinking(model) } }),
          };
          chats.set(sessionId, entry);
        }
        let resp = await withTimeout(entry.chat.sendMessage({ message: text }), limit());
        const MAX_HOPS = 6;
        for (let hop = 0; hop < MAX_HOPS && resp.functionCalls?.length; hop++) {
          const parts = await Promise.all(
            resp.functionCalls.map(async (fc) => {
              const fname = fc.name || '';
              const fargs = (fc.args || {}) as Record<string, unknown>;
              const cacheKey = `${fname}:${JSON.stringify(fargs)}`;
              let r = toolCache.get(cacheKey);
              if (!r) {
                r = await executeCustomerTool(db, sessionId, customerId, fname, fargs);
                toolCache.set(cacheKey, r);
                tools.push({ name: fname, result: r });
                onEvent?.({ type: 'tool', name: fname });
              }
              return { functionResponse: { name: fname, response: r } };
            })
          );
          resp = await withTimeout(entry.chat.sendMessage({ message: parts, ...(hop === MAX_HOPS - 1 || left() < 6000 ? { config: ANSWER_NOW } : {}) }), limit());
        }
        if (resp.text) {
          const reply = resp.text.trim();
          onEvent?.({ type: 'delta', text: reply });
          const locked = isSessionSafetyLocked(db, sessionId);
          return { reply, mode: 'GEMINI', language, tools, suggestedActions: suggestFrom(tools, text), ...(locked ? { safetyLocked: true } : {}), latencyMs: Math.round(performance.now() - t0) };
        }
      } catch (err) {
        noteModelFailure(model, err, key);
        console.warn(`[chat] ${model} failed, trying next:`, (err instanceof Error ? err.message : String(err)).slice(0, 160));
        chats.delete(sessionId);
      }
    }
  }
  const off = await offlineRouter(db, sessionId, customerId, text, language, tools, t0);
  onEvent?.({ type: 'delta', text: off.reply });
  return off;
}

function suggestFrom(tools: ChatTurnResult['tools'], text: string): ChatTurnResult['suggestedActions'] {
  const names = tools.map((t) => t.name);
  const out = new Set<ChatTurnResult['suggestedActions'][number]>();
  if (names.includes('escalate_to_human')) {
    out.add('CALL_HELPLINE');
    out.add('TALK_TO_HUMAN');
  }
  if (names.includes('transfer_to_human_agent') || names.includes('get_support_contacts')) {
    out.add('TALK_TO_HUMAN');
    out.add('CALL_HELPLINE');
  }
  const triage = tools.find((t) => t.name === 'get_triage_decision')?.result.decision;
  if (triage === 'SELF_FIX') out.add('START_SELF_FIX');
  if (triage === 'DISPATCH' || triage === 'DISPATCH_FIXNEXUS_ONLY' || names.includes('get_price_options')) out.add('BOOK_TECHNICIAN');
  if (/human|agent|person|insaan|baat|call me|callback|support/i.test(text)) {
    out.add('TALK_TO_HUMAN');
    out.add('CALL_HELPLINE');
    out.add('BOOK_CALLBACK');
  }
  return Array.from(out);
}

/** Offline rules used when Gemini is not configured or every model failed: still useful, still grounded. */
async function offlineRouter(db: DatabaseSync, sessionId: string, customerId: string, text: string, language: string, tools: ChatTurnResult['tools'], t0: number): Promise<ChatTurnResult> {
  const hing = language === 'Hinglish' || language === 'Hindi';
  const done = (reply: string, suggestedActions: ChatTurnResult['suggestedActions']): ChatTurnResult => ({ reply, mode: 'OFFLINE_RULES', language, tools, suggestedActions, latencyMs: Math.round(performance.now() - t0) });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await executeCustomerTool(db, sessionId, customerId, name, args);
    tools.push({ name, result: r });
    return r;
  };

  if (detectSafetyRisk(text)) {
    const r = await call('escalate_to_human', { reason: text });
    return done(
      hing
        ? `SAFETY ALERT: turant main MCB/power door se band kijiye aur appliance se door rahiye. Aag ya injury ho to 112 call karein. Maine aapko human specialist se connect kar diya hai (queue #${r.queue_position}). Helpline: ${CONFIG.HELPLINE_NUMBER}.`
        : `SAFETY ALERT: switch off the main power/MCB from a safe distance and keep away from the appliance. If there is fire or injury call 112. A human specialist has been alerted (queue #${r.queue_position}). Helpline: ${CONFIG.HELPLINE_NUMBER}.`,
      ['CALL_HELPLINE', 'TALK_TO_HUMAN']
    );
  }
  if (/\b(human|agent|person|insaan|real person|baat karni|call me|callback|call back|supervisor|manager)\b/i.test(text)) {
    return done(
      hing ? `Bilkul. Aap abhi live agent se chat kar sakte hain, apne time pe callback book kar sakte hain, ya helpline ${CONFIG.HELPLINE_NUMBER} (${CONFIG.HELPLINE_HOURS}) par call kar sakte hain.` : `Of course. You can chat with a live agent now, book a callback at a time that suits you, or call the helpline ${CONFIG.HELPLINE_NUMBER} (${CONFIG.HELPLINE_HOURS}).`,
      ['TALK_TO_HUMAN', 'BOOK_CALLBACK', 'CALL_HELPLINE']
    );
  }
  const tktMatch = text.match(/\bTKT-?\s?(\d{4})\b/i);
  if (tktMatch || /\b(ticket|status|kab aayega|technician kab|where is|track)\b/i.test(text)) {
    if (tktMatch) {
      const r = await call('get_ticket_status', { ticket_id: `TKT-${tktMatch[1]}` });
      if (r.status === 'ok') return done(`${r.ticket_id}: ${String(r.state).replace(/_/g, ' ').toLowerCase()}${r.tech_name ? `, technician ${r.tech_name}` : ''}${r.slot ? `, slot ${r.slot}` : ''}. ${r.last_update ?? ''}`, ['OPEN_TICKETS']);
    }
    const r = await call('get_my_tickets', {});
    const list = (r.tickets as Array<Record<string, unknown>>) || [];
    if (!list.length) return done(hing ? 'Aapka abhi koi ticket nahi hai. Problem batayein, main help karta hoon.' : 'You have no tickets yet. Tell me the problem and I will help.', []);
    return done(
      `${hing ? 'Aapke recent tickets' : 'Your recent tickets'}: ${list.slice(0, 3).map((t) => `${t.ticket_id} ${t.brand} ${String(t.appliance_type).split(' (')[0]} - ${String(t.status).replace(/_/g, ' ').toLowerCase()}`).join('; ')}.`,
      ['OPEN_TICKETS']
    );
  }

  // Device problem: identify -> manual -> triage -> warranty/price
  const ses = getSession(db, sessionId)!;
  const ctx = inferApplianceContext(db, text, ses.brand as string, ses.appliance_type as string);
  if (!ctx.applianceType) {
    return done(hing ? 'Kaunsa appliance hai aur brand kya hai? Aap wallet se device chun sakte hain ya sticker ki photo bhej sakte hain.' : 'Which appliance is it, and which brand? You can pick it from your wallet or send a photo of the model sticker.', ['ADD_DEVICE']);
  }
  await call('identify_appliance', { brand: ctx.brand, appliance_type: ctx.applianceType });
  const code = (text.match(/\b([A-Z]{1,3}\d{1,3}|[A-Z]{2,}-[A-Z0-9-]{2,})\b/) || [])[1];
  const look = await call('lookup_error_code', { appliance_type: ctx.applianceType, brand: ctx.brand, error_code: code, symptom: text });
  const tri = await call('get_triage_decision', { user_text: text });
  const fresh = getSession(db, sessionId)!;
  const deviceName = `${fresh.brand || ctx.brand || ''} ${fresh.appliance_type || ctx.applianceType}`.trim();
  if (tri.decision === 'SELF_FIX') {
    const g = await call('get_fixing_guideline', {});
    return done(
      `${deviceName}: ${look.meaning ?? 'this fault'} ${look.citation ?? ''}. ${hing ? 'Ye aap khud safely theek kar sakte hain. Step 1' : 'You can fix this safely yourself. Step 1'}: ${g.current_step ?? ''}`,
      ['START_SELF_FIX', 'BOOK_TECHNICIAN']
    );
  }
  const w = await call('check_warranty', {});
  const q = await call('get_price_options', {});
  if (w.status === 'unknown' || w.status === 'not_found' || !fresh.brand) {
    const est = `FixNexus Rs ${q.fixnexus_price_inr ?? '—'}${q.authorised_available === false ? '' : ` vs brand-authorised Rs ${q.authorised_base_inr ?? '—'}`}`;
    return done(
      hing
        ? `${deviceName}: ${look.meaning ?? 'technician check zaroori hai'} ${look.citation ?? ''}. Ye device aapke wallet mein nahi hai, isliye warranty check nahi ho payi. Brand batayein ya sticker/invoice ki photo bhejein. Andaza: ${est}.`
        : `${deviceName}: ${look.meaning ?? 'needs a technician check'} ${look.citation ?? ''}. This device isn't in your wallet, so I couldn't check its warranty. Tell me the brand or send a photo of the sticker or invoice. Estimate: ${est}.`,
      ['BOOK_TECHNICIAN', 'ADD_DEVICE', 'TALK_TO_HUMAN']
    );
  }
  const priceLine = w.covered
    ? hing ? `Warranty active hai (${w.days_left} din baaki), to brand-authorised visit free hai.` : `Warranty is active (${w.days_left} days left), so the brand-authorised visit is free.`
    : `${hing ? 'Warranty khatam ho chuki hai.' : 'Warranty has expired.'} FixNexus Rs ${q.fixnexus_price_inr} vs brand Rs ${q.authorised_base_inr} (${hing ? '20% kam' : '20% less'}).`;
  return done(`${deviceName}: ${look.meaning ?? (hing ? 'technician check zaroori hai' : 'needs a technician check')} ${look.citation ?? ''}. ${priceLine} ${hing ? 'Technician book karun?' : 'Shall I book a technician?'}`, ['BOOK_TECHNICIAN', 'TALK_TO_HUMAN']);
}
