import { listPendingReviews } from '../services/deviceRegistration.ts';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { offsetIstDate } from '../config.ts';
import { cancelAction, confirmAction, dashboardStats, executeAdminTool, proposeDirect, runCopilot, searchTickets, type StaffCtx } from '../services/adminCopilot.ts';
import { requireStaff } from '../services/auth.ts';
import { publicCustomer } from '../services/customerService.ts';
import { mintLiveToken } from '../services/liveTokens.ts';
import { transcribeAudio } from '../services/speechService.ts';
import { handoffMessages, postHandoffMessage, updateHandoff, updateSupportRequest } from '../services/supportService.ts';
import { changeStatus, getTicket, slaState, ticketEvents, TRANSITIONS } from '../services/ticketService.ts';
import { findTechnicians } from '../services/triageEngine.ts';
import { h, parse } from './util.ts';

export function adminRoutes(db: DatabaseSync): Router {
  const r = Router();
  r.use(requireStaff);
  const staff = (req: { auth?: { subjectId: string; username: string; displayName: string; role: string } }): StaffCtx => ({
    staffId: req.auth!.subjectId, username: req.auth!.username, displayName: req.auth!.displayName, role: req.auth!.role,
  });
  const agentScope = (req: { auth?: { subjectId: string; username: string; displayName: string; role: string } }): string | undefined =>
    staff(req).role === 'AGENT' ? staff(req).username : undefined;
  const requireAdmin = (req: { auth?: { subjectId: string; username: string; displayName: string; role: string } }): void => {
    if (staff(req).role !== 'ADMIN') throw Object.assign(new Error('Admin access required for global operations data.'), { status: 403 });
  };

  // ---------------------------------------------------------- overview & analytics
  r.get('/overview', h((req) => {
    const agent = agentScope(req);
    const tWhere = agent ? ' WHERE assigned_agent = ?' : '';
    const tAnd = agent ? ' AND assigned_agent = ?' : '';
    const tPs = agent ? [agent] : [];
    const days = Array.from({ length: 14 }, (_, i) => offsetIstDate(i - 13));
    const created = Object.fromEntries((db.prepare(`SELECT substr(created_at,1,10) AS d, COUNT(*) AS c FROM tickets WHERE substr(created_at,1,10) >= ?${tAnd} GROUP BY d`).all(days[0], ...tPs) as Array<{ d: string; c: number }>).map((x) => [x.d, x.c]));
    const resolved = Object.fromEntries((db.prepare(`SELECT substr(resolved_at,1,10) AS d, COUNT(*) AS c FROM tickets WHERE resolved_at IS NOT NULL AND substr(resolved_at,1,10) >= ?${tAnd} GROUP BY d`).all(days[0], ...tPs) as Array<{ d: string; c: number }>).map((x) => [x.d, x.c]));
    const group = (col: string, limit = 10) => db.prepare(`SELECT ${col} AS k, COUNT(*) AS c FROM tickets${tWhere} GROUP BY ${col} ORDER BY c DESC LIMIT ${limit}`).all(...tPs);
    const openRows = db.prepare(`SELECT * FROM tickets WHERE status NOT IN ('RESOLVED','CLOSED','CANCELLED')${tAnd}`).all(...tPs) as Array<Record<string, unknown>>;
    const slaMix = { ON_TRACK: 0, AT_RISK: 0, BREACHED: 0 } as Record<string, number>;
    openRows.forEach((t) => (slaMix[slaState(t).state] = (slaMix[slaState(t).state] || 0) + 1));
    const urgent = openRows
      .map((t) => ({ ...t, sla: slaState(t) }))
      .sort((a, b) => ((a as Record<string, unknown>).priority === (b as Record<string, unknown>).priority ? a.sla.minutesLeft - b.sla.minutesLeft : String((a as Record<string, unknown>).priority).localeCompare(String((b as Record<string, unknown>).priority))))
      .slice(0, 8);
    return {
      ok: true,
      stats: dashboardStats(db, agent),
      trend: days.map((d) => ({ date: d, created: created[d] || 0, resolved: resolved[d] || 0 })),
      byStatus: group('status'),
      byCity: group('customer_city', 14),
      byLanguage: group('customer_language', 14),
      byChannel: group('channel'),
      byBrand: group('brand', 8),
      byCategory: db.prepare(`SELECT a.category AS k, COUNT(*) AS c FROM tickets t JOIN appliance_types a ON a.name = t.appliance_type${agent ? ' WHERE t.assigned_agent = ?' : ''} GROUP BY a.category ORDER BY c DESC`).all(...tPs),
      slaMix,
      urgent,
      ratingMix: db.prepare(`SELECT rating AS k, COUNT(*) AS c FROM tickets WHERE rating IS NOT NULL${tAnd} GROUP BY rating ORDER BY rating DESC`).all(...tPs),
      techLoad: agent ? [] : db.prepare(`SELECT city AS k, ROUND(AVG(active_load),2) AS c, COUNT(*) AS n FROM technicians GROUP BY city ORDER BY c DESC`).all(),
    };
  }));

  // ---------------------------------------------------------- tickets
  r.get('/tickets', h((req) => {
    const q = req.query as Record<string, string>;
    const agent = agentScope(req);
    const res = searchTickets(db, { status: q.status, city: q.city, brand: q.brand, priority: q.priority, sla: q.sla, text: q.q, limit: 150 }, agent);
    const ids = res.tickets.map((t) => t.ticket_id as string);
    const full = ids.length ? (db.prepare(`SELECT * FROM tickets WHERE ticket_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at DESC`).all(...ids) as Array<Record<string, unknown>>) : [];
    return { ok: true, total: res.total_matches, tickets: full.map((t) => { const { evidence_photos_json, ...rest } = t; void evidence_photos_json; return { ...rest, sla: slaState(t) }; }) };
  }));
  r.get('/tickets/:id', h((req) => {
    const t = getTicket(db, String(req.params.id));
    if (!t) throw Object.assign(new Error('Ticket not found.'), { status: 404 });
    const agent = agentScope(req);
    if (agent && t.assigned_agent !== agent) throw Object.assign(new Error('This ticket is not assigned to your agent queue.'), { status: 403 });
    const c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(String(t.customer_id)) as Record<string, unknown>;
    const techOptions = findTechnicians(db, { city: String(c.city), lat: Number(c.lat), lng: Number(c.lng), appliance_type: String(t.appliance_type), brand: String(t.brand), preferred_language: String(t.tech_language), limit: 5 }).all;
    const tech = t.tech_id ? db.prepare('SELECT * FROM technicians WHERE tech_id = ?').get(String(t.tech_id)) : null;
    const transcript = t.session_id ? db.prepare('SELECT speaker, channel, language, text, created_at FROM chat_messages WHERE session_id = ? ORDER BY created_at').all(String(t.session_id)) : [];
    const order = t.order_id ? db.prepare('SELECT * FROM orders WHERE order_id = ?').get(String(t.order_id)) : null;
    return { ok: true, ticket: { ...t, sla: slaState(t) }, allowedNext: TRANSITIONS[String(t.status) as keyof typeof TRANSITIONS], events: ticketEvents(db, String(req.params.id)), customer: publicCustomer(c), technician: tech, techOptions, transcript, order };
  }));

  r.get('/device-reviews', h((req) => {
    requireAdmin(req);
    return { ok: true, reviews: listPendingReviews(db) };
  }));

  // ---------------------------------------------------------- password-gated actions
  r.get('/actions', h((req) => ({ ok: true, actions: db.prepare(`SELECT * FROM pending_actions WHERE staff_id = ? ORDER BY created_at DESC LIMIT 30`).all(staff(req).staffId) })));
  r.post('/actions', h((req) => {
    const b = parse(z.object({ type: z.enum(['TICKET_STATUS', 'TICKET_REASSIGN', 'TICKET_NOTE', 'CALLBACK_UPDATE', 'CONVERT_REQUEST', 'PURCHASE_ORDER', 'DEVICE_REVIEW']), payload: z.record(z.unknown()), source: z.string().optional() }), req.body);
    return { ok: true, action: proposeDirect(db, staff(req), b.type, b.payload, b.source || 'CONSOLE_UI') };
  }));
  r.post('/actions/:id/confirm', h((req) => {
    const b = parse(z.object({ password: z.string().min(1) }), req.body);
    return { ok: true, ...confirmAction(db, staff(req), String(req.params.id), b.password) };
  }));
  r.post('/actions/:id/cancel', h((req) => ({ ok: true, ...cancelAction(db, staff(req), String(req.params.id)) })));

  // ---------------------------------------------------------- queues
  r.get('/callbacks', h((req) => {
    const st = String(req.query.status || '');
    const agent = agentScope(req);
    const conds: string[] = [];
    const ps: string[] = [];
    if (st) (conds.push('status = ?'), ps.push(st));
    if (agent) (conds.push('assigned_agent = ?'), ps.push(agent));
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    return { ok: true, callbacks: db.prepare(`SELECT * FROM callback_requests ${where} ORDER BY CASE status WHEN 'REQUESTED' THEN 0 WHEN 'SCHEDULED' THEN 1 ELSE 2 END, created_at DESC LIMIT 150`).all(...ps) };
  }));
  r.get('/requests', h((req) => {
    const st = String(req.query.status || '');
    const agent = agentScope(req);
    const conds: string[] = [];
    const ps: string[] = [];
    if (st) (conds.push('status = ?'), ps.push(st));
    if (agent) (conds.push('assigned_agent = ?'), ps.push(agent));
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    return { ok: true, requests: db.prepare(`SELECT * FROM support_requests ${where} ORDER BY CASE urgency WHEN 'EMERGENCY' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END, created_at DESC LIMIT 150`).all(...ps) };
  }));
  r.post('/requests/:id/review', h((req) => ({ ok: true, request: updateSupportRequest(db, String(req.params.id), 'IN_REVIEW', staff(req).username) })));
  r.get('/handoffs', h((req) => {
    const agent = agentScope(req);
    if (agent) {
      return { ok: true, handoffs: db.prepare(`SELECT * FROM handoffs WHERE claimed_by = ? OR claimed_by LIKE ? ORDER BY CASE status WHEN 'WAITING' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END, CASE priority WHEN 'URGENT' THEN 0 ELSE 1 END, created_at DESC LIMIT 60`).all(agent, `%${agent.replace(/^agent\./, '')}%`) };
    }
    return { ok: true, handoffs: db.prepare(`SELECT * FROM handoffs ORDER BY CASE status WHEN 'WAITING' THEN 0 WHEN 'ACTIVE' THEN 1 ELSE 2 END, CASE priority WHEN 'URGENT' THEN 0 ELSE 1 END, created_at DESC LIMIT 60`).all() };
  }));
  r.get('/handoffs/:id', h((req) => ({ ok: true, handoff: db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(String(req.params.id)), messages: handoffMessages(db, String(req.params.id)) })));
  r.post('/handoffs/:id/claim', h((req) => ({ ok: true, handoff: updateHandoff(db, String(req.params.id), 'ACTIVE', staff(req).username) })));
  r.post('/handoffs/:id/close', h((req) => ({ ok: true, handoff: updateHandoff(db, String(req.params.id), 'RESOLVED', staff(req).username) })));
  r.post('/handoffs/:id/messages', h((req) => {
    const b = parse(z.object({ text: z.string().min(1).max(2000) }), req.body);
    return { ok: true, message: postHandoffMessage(db, String(req.params.id), 'AGENT', `${staff(req).displayName.split(' (')[0]} (Support)`, b.text) };
  }));

  // ---------------------------------------------------------- fleet, inventory, customers, knowledge, audit
  r.get('/technicians', h((req) => {
    requireAdmin(req);
    const city = String(req.query.city || '');
    const rows = db.prepare(`SELECT * FROM technicians ${city ? 'WHERE city = ?' : ''} ORDER BY active_load DESC, rating DESC LIMIT 200`).all(...(city ? [city] : []));
    const summary = db.prepare(`SELECT city, COUNT(*) AS total, SUM(CASE WHEN provider_type='FIXNEXUS' THEN 1 ELSE 0 END) AS fixnexus, ROUND(AVG(rating),2) AS rating, SUM(active_load) AS load FROM technicians GROUP BY city ORDER BY city`).all();
    return { ok: true, technicians: rows, summary };
  }));
  r.get('/technicians/:id/jobs', h((req) => {
    requireAdmin(req);
    const id = String(req.params.id);
    const tech = db.prepare('SELECT * FROM technicians WHERE tech_id = ?').get(id);
    if (!tech) throw Object.assign(new Error('Technician not found.'), { status: 404 });
    const jobs = db.prepare(`SELECT ticket_id, customer_name, customer_city, customer_phone, appliance_type, brand, model_number, error_code, issue_summary, priority, status, slot_date, slot_window, tech_language, tech_brief_translated, otp_code, probable_sku, part_name, final_price_inr, created_at FROM tickets WHERE tech_id = ? ORDER BY CASE WHEN status NOT IN ('RESOLVED','CLOSED','CANCELLED') THEN 0 ELSE 1 END, created_at DESC LIMIT 30`).all(id) as Array<Record<string, unknown>>;
    return { ok: true, technician: tech, jobs: jobs.map((j) => ({ ...j, sla: slaState(j) })) };
  }));
  r.post('/technicians/:id/jobs/:ticketId/status', h((req) => {
    requireAdmin(req);
    const b = parse(z.object({ status: z.enum(['ON_THE_WAY', 'IN_PROGRESS', 'RESOLVED']), otp: z.string().optional(), notes: z.string().optional() }), req.body);
    const t = getTicket(db, String(req.params.ticketId));
    if (!t || t.tech_id !== String(req.params.id)) throw Object.assign(new Error('Job not assigned to this technician.'), { status: 404 });
    if (b.status === 'IN_PROGRESS' && b.otp && String(t.otp_code) !== b.otp.trim()) throw Object.assign(new Error('Customer Visit OTP does not match.'), { status: 422 });
    const updated = changeStatus(db, String(t.ticket_id), b.status, `TECH:${req.params.id}`, b.notes || `Technician updated status to ${b.status}`);
    return { ok: true, ticket: updated };
  }));
  r.get('/inventory', h((req) => {
    requireAdmin(req);
    const q = req.query as Record<string, string>;
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(100, Math.max(5, Number(q.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const conds: string[] = [];
    const ps: string[] = [];
    if (q.status && q.status !== 'ALL') (conds.push('stock_status = ?'), ps.push(q.status));
    if (q.q) (conds.push('(sku LIKE ? OR part_name LIKE ? OR brand LIKE ? OR appliance_type LIKE ?)'), ps.push(...Array(4).fill(`%${q.q}%`)));
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const summary = db.prepare(`SELECT stock_status AS k, COUNT(*) AS c FROM parts_inventory GROUP BY stock_status`).all();
    const total = (db.prepare(`SELECT COUNT(*) AS c FROM parts_inventory ${where}`).get(...ps) as { c: number }).c;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    return {
      ok: true,
      summary,
      total,
      page,
      pageSize,
      totalPages,
      items: db.prepare(`SELECT * FROM parts_inventory ${where} ORDER BY CASE stock_status WHEN 'NEEDS_ORDER' THEN 0 WHEN 'LOW_STOCK' THEN 1 ELSE 2 END, sku LIMIT ? OFFSET ?`).all(...ps, pageSize, offset),
      purchaseOrders: db.prepare('SELECT * FROM purchase_orders ORDER BY created_at DESC LIMIT 25').all(),
    };
  }));
  r.get('/customers', h((req) => {
    requireAdmin(req);
    const q = String(req.query.q || '');
    const rows = db.prepare(`SELECT * FROM customers ${q ? 'WHERE name LIKE ? OR city LIKE ? OR customer_id LIKE ?' : ''} ORDER BY is_persona DESC, member_since DESC LIMIT 80`).all(...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [])) as Array<Record<string, unknown>>;
    const devCount = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE customer_id = ?');
    const tktCount = db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE customer_id = ?');
    return { ok: true, customers: rows.map((c) => ({ ...publicCustomer(c), devices: (devCount.get(String(c.customer_id)) as { c: number }).c, tickets: (tktCount.get(String(c.customer_id)) as { c: number }).c })) };
  }));
  r.get('/knowledge', h((req) => {
    const q = String(req.query.q || '');
    const manuals = db.prepare(`SELECT * FROM manuals ${q ? 'WHERE brand LIKE ? OR appliance_type LIKE ? OR title LIKE ?' : ''} ORDER BY brand, appliance_type LIMIT 120`).all(...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : []));
    const gaps = db.prepare(`SELECT action, created_at FROM audit_logs WHERE event_type = 'RAG_ANSWER' AND (action LIKE '%CLARIFY%' OR action LIKE '%? ?%') ORDER BY created_at DESC LIMIT 15`).all();
    return { ok: true, manuals, gaps, totals: { manuals: (db.prepare('SELECT COUNT(*) AS c FROM manuals').get() as { c: number }).c, chunks: (db.prepare('SELECT COUNT(*) AS c FROM manual_chunks').get() as { c: number }).c, errorCodes: (db.prepare('SELECT COUNT(*) AS c FROM error_codes').get() as { c: number }).c } };
  }));
  r.get('/knowledge/:docId', h((req) => ({ ok: true, manual: db.prepare('SELECT * FROM manuals WHERE doc_id = ?').get(String(req.params.docId)), chunks: db.prepare('SELECT * FROM manual_chunks WHERE doc_id = ? ORDER BY page').all(String(req.params.docId)) })));
  r.get('/audit', h((req) => {
    const t = String(req.query.type || '');
    return { ok: true, logs: db.prepare(`SELECT * FROM audit_logs ${t ? 'WHERE event_type LIKE ?' : ''} ORDER BY created_at DESC LIMIT 200`).all(...(t ? [`%${t}%`] : [])) };
  }));

  // ---------------------------------------------------------- copilot (text, voice)
  r.post('/copilot', h(async (req) => {
    const b = parse(z.object({
      message: z.string().min(1).max(1500),
      conversationId: z.string().default('default'),
      history: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(2000) })).max(20).optional(),
    }), req.body);
    return { ok: true, ...(await runCopilot(db, staff(req), b.message, b.conversationId, b.history)) };
  }));
  r.post('/transcribe', h(async (req) => {
    const b = parse(z.object({ dataUrl: z.string().min(50), purpose: z.enum(['ADMIN_COMMAND', 'NOTE']).default('ADMIN_COMMAND') }), req.body);
    return await transcribeAudio(b);
  }));
  r.post('/live/token', h(async (req) => {
    const s = staff(req);
    return { ok: true, ...(await mintLiveToken(db, { role: 'ADMIN', staffName: s.displayName, staffRole: s.role })) };
  }));
  r.post('/tools/:name', h(async (req) => {
    const b = parse(z.object({ args: z.record(z.unknown()).default({}) }), req.body);
    return { ok: true, result: await executeAdminTool(db, staff(req), String(req.params.name), b.args, 'COPILOT_VOICE') };
  }));

  return r;
}
