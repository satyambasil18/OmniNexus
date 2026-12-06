import { assessInvoice, cancelRegistration, commitRegistration, confirmProduct, identifyFromSticker, identifyFromText } from '../services/deviceRegistration.ts';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { newId } from '../config.ts';
import { detectLanguageFromText, getLanguageConfig } from '../config/languages.ts';
import { requireUser } from '../services/auth.ts';
import { cleanField, inferApplianceContext, isUnknownBrand } from '../services/catalogue.ts';
import { executeCustomerTool, runChatTurn, saveMessage } from '../services/customerAgent.ts';
import { addDevice, buyExtendedWarranty, customerDashboard, deviceDetail, listNotifications, markNotificationsRead, plansAndOffers, subscribePlan, updateProfile } from '../services/customerService.ts';
import { mintLiveToken } from '../services/liveTokens.ts';
import { runRag } from '../services/ragService.ts';
import { transcribeAudio } from '../services/speechService.ts';
import { broadcastEvent } from '../services/sseHub.ts';
import {
  bookCallback, createSupportRequest, handoffMessages, helplineInfo, postHandoffMessage, queuePosition, startHandoff,
} from '../services/supportService.ts';
import { createTicket, getTicket, rateTicket, rescheduleTicket, changeStatus, ticketEvents, slaState } from '../services/ticketService.ts';
import { checkWarranty, ensureSession, findTechnicians, getAvailableSlots, getSession, quotePrice, updateSession } from '../services/triageEngine.ts';
import { analyzeInvoiceForensics, analyzeSticker } from '../services/visionService.ts';
import { h, parse } from './util.ts';

export function customerRoutes(db: DatabaseSync): Router {
  const r = Router();
  r.use(requireUser);
  const cid = (req: { auth?: { customerId: string | null } }) => req.auth!.customerId!;
  const ownSession = (sessionId: string, customerId: string) => {
    const s = getSession(db, sessionId);
    if (s && s.customer_id !== customerId) throw Object.assign(new Error('Session belongs to another account.'), { status: 403 });
    ensureSession(db, sessionId, customerId);
    return getSession(db, sessionId)!;
  };

  // ---------------------------------------------------------- dashboard, devices, profile
  r.get('/dashboard', h((req) => ({ ok: true, ...customerDashboard(db, cid(req)) })));
  r.get('/devices/:orderId', h((req) => ({ ok: true, ...deviceDetail(db, cid(req), String(req.params.orderId)) })));
  r.post('/devices', h((req) => {
    const b = parse(z.object({ brand: z.string().min(1), applianceType: z.string().min(2), modelNumber: z.string().optional(), serialNumber: z.string().optional(), purchaseDate: z.string().optional(), purchasePrice: z.number().optional(), nickname: z.string().optional(), room: z.string().optional(), invoiceNo: z.string().optional(), source: z.string().optional() }), req.body);
    return { ok: true, device: addDevice(db, cid(req), b) };
  }));
  r.post('/devices/scan-invoice', h(async (req) => {
    const b = parse(z.object({ dataUrl: z.string().min(50) }), req.body);
    const out = await analyzeInvoiceForensics(b.dataUrl, '');
    if (!out.ok) return { ok: false, error: out.error };
    const x = out.result;
    const ctx = inferApplianceContext(db, `${x.brand} ${x.appliance_type} ${x.model_number}`, x.brand, x.appliance_type);
    return {
      ok: true,
      result: {
        brand: ctx.brand || x.brand || '',
        appliance_type: ctx.applianceType || x.appliance_type || '',
        model_number: x.model_number || '',
        serial_number: x.serial_number || '',
        purchase_date: x.purchase_date || '',
        price_inr: x.total_inr || x.price_inr || 0,
        invoice_no: x.invoice_no || '',
        seller: x.seller || '',
        seller_gstin: x.seller_gstin || '',
      },
      modelUsed: out.modelUsed,
      latencyMs: out.latencyMs,
    };
  }));
  // ---------------------------------------------------------- guided add-device flow (scan -> confirm -> invoice check -> wallet)
  r.post('/devices/register/identify', h(async (req) => {
    const b = parse(z.object({ dataUrl: z.string().min(50).optional(), description: z.string().max(300).optional() }), req.body);
    if (b.dataUrl) {
      const out = await analyzeSticker(b.dataUrl, b.description);
      if (!out.ok) return { ok: false, error: out.error, canTypeInstead: true };
      return { ok: true, ...identifyFromSticker(db, cid(req), out.result, { modelUsed: out.modelUsed, latencyMs: out.latencyMs }) };
    }
    if (b.description) return { ok: true, ...identifyFromText(db, cid(req), b.description) };
    return { ok: false, error: 'Take a photo of the product sticker or describe the product.', canTypeInstead: true };
  }));
  r.post('/devices/register/:draftId/confirm', h((req) => {
    const b = parse(z.object({ brand: z.string().min(1), applianceType: z.string().min(2), modelNumber: z.string().optional(), variant: z.string().optional(), serialNumber: z.string().optional(), confirmed: z.boolean() }), req.body);
    return { ok: true, ...confirmProduct(db, cid(req), String(req.params.draftId), b) };
  }));
  r.post('/devices/register/:draftId/invoice', h(async (req) => {
    const b = parse(z.object({ dataUrl: z.string().min(50) }), req.body);
    return assessInvoice(db, cid(req), String(req.params.draftId), b.dataUrl);
  }));
  r.post('/devices/register/:draftId/commit', h((req) => {
    const b = parse(z.object({ confirmed: z.boolean(), path: z.enum(['INVOICE', 'WITHOUT_INVOICE']), acknowledgeReview: z.boolean().optional(), nickname: z.string().max(60).optional(), room: z.string().max(40).optional(), purchaseDate: z.string().optional(), purchasePrice: z.number().optional() }), req.body);
    return commitRegistration(db, cid(req), String(req.params.draftId), b);
  }));
  r.delete('/devices/register/:draftId', h((req) => cancelRegistration(db, cid(req), String(req.params.draftId))));
  r.patch('/profile', h((req) => ({ ok: true, customer: updateProfile(db, cid(req), parse(z.object({ preferred_language: z.string().optional(), address: z.string().optional() }), req.body)) })));
  r.get('/notifications', h((req) => ({ ok: true, notifications: listNotifications(db, cid(req)) })));
  r.post('/notifications/read', h((req) => {
    markNotificationsRead(db, cid(req), parse(z.object({ ids: z.array(z.string()).optional() }), req.body).ids);
    return { ok: true };
  }));

  // ---------------------------------------------------------- plans & extended warranty
  r.get('/plans', h((req) => ({ ok: true, ...plansAndOffers(db, cid(req)) })));
  r.post('/plans/subscribe', h((req) => {
    const b = parse(z.object({ planId: z.string(), billing: z.enum(['MONTHLY', 'YEARLY']).default('YEARLY'), confirm: z.literal(true) }), req.body);
    return { ok: true, ...subscribePlan(db, cid(req), b.planId, b.billing) };
  }));
  r.post('/warranty/extend', h((req) => {
    const b = parse(z.object({ orderId: z.string(), offerId: z.string(), confirm: z.literal(true) }), req.body);
    return { ok: true, ...buyExtendedWarranty(db, cid(req), b.orderId, b.offerId) };
  }));

  // ---------------------------------------------------------- assistant sessions
  r.post('/sessions', h((req) => {
    const b = parse(z.object({ channel: z.enum(['VOICE', 'TEXT', 'VIDEO']).default('VOICE'), languageMode: z.string().default('Auto'), techLanguage: z.string().optional(), orderId: z.string().optional() }), req.body);
    const sessionId = newId('SES');
    ensureSession(db, sessionId, cid(req), b.channel);
    const patch: Record<string, unknown> = { customer_language: getLanguageConfig(b.languageMode).code };
    if (b.techLanguage) patch.tech_language = getLanguageConfig(b.techLanguage).code;
    if (b.orderId) {
      const o = db.prepare('SELECT * FROM orders WHERE order_id = ? AND customer_id = ?').get(b.orderId, cid(req)) as Record<string, unknown> | undefined;
      if (o) Object.assign(patch, { order_id: o.order_id, brand: o.brand, appliance_type: o.appliance_type, model_number: o.model_number, serial_number: o.serial_number });
    }
    updateSession(db, sessionId, patch);
    return { ok: true, session: getSession(db, sessionId) };
  }));
  r.get('/sessions/:id', h((req) => {
    const s = ownSession(String(req.params.id), cid(req));
    return { ok: true, session: s, messages: db.prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at').all(String(req.params.id)) };
  }));
  r.patch('/sessions/:id', h((req) => {
    ownSession(String(req.params.id), cid(req));
    const b = parse(z.object({ languageMode: z.string().optional(), techLanguage: z.string().optional(), brand: z.string().optional(), applianceType: z.string().optional(), modelNumber: z.string().optional(), serialNumber: z.string().optional(), errorCode: z.string().optional(), issueSummary: z.string().optional(), orderId: z.string().nullable().optional(), stickerVerified: z.boolean().optional() }), req.body);
    if (b.orderId && !db.prepare('SELECT 1 FROM orders WHERE order_id = ? AND customer_id = ?').get(b.orderId, cid(req))) throw Object.assign(new Error('That device is not in your wallet.'), { status: 403 });
    const ctx = b.brand || b.applianceType ? inferApplianceContext(db, b.issueSummary || '', b.brand, b.applianceType) : null;
    updateSession(db, String(req.params.id), {
      customer_language: b.languageMode ? getLanguageConfig(b.languageMode).code : undefined,
      tech_language: b.techLanguage ? getLanguageConfig(b.techLanguage).code : undefined,
      brand: ctx?.brand || undefined,
      appliance_type: ctx?.applianceType || undefined,
      model_number: b.modelNumber !== undefined ? cleanField(b.modelNumber) || null : undefined,
      serial_number: b.serialNumber !== undefined ? cleanField(b.serialNumber) || null : undefined,
      error_code: b.errorCode !== undefined ? cleanField(b.errorCode) || null : undefined,
      issue_summary: b.issueSummary,
      order_id: b.orderId === null ? null : b.orderId,
      sticker_verified: b.stickerVerified === undefined ? undefined : b.stickerVerified ? 1 : 0,
    });
    return { ok: true, session: getSession(db, String(req.params.id)) };
  }));

  /** Ephemeral Gemini Live token (voice + camera). */
  r.post('/live/token', h(async (req) => {
    const b = parse(z.object({ sessionId: z.string(), voiceName: z.string().optional() }), req.body);
    const s = ownSession(b.sessionId, cid(req));
    return { ok: true, ...(await mintLiveToken(db, { role: 'USER', customerId: cid(req), sessionId: b.sessionId, languageMode: String(s.customer_language), techLanguage: String(s.tech_language), voiceName: b.voiceName })) };
  }));

  /** Tool calls coming from the browser's Gemini Live session are executed here (server-side, audited). */
  r.post('/tools/:name', h(async (req) => {
    const b = parse(z.object({ sessionId: z.string(), args: z.record(z.unknown()).default({}) }), req.body);
    ownSession(b.sessionId, cid(req));
    const result = await executeCustomerTool(db, b.sessionId, cid(req), String(req.params.name), b.args);
    const session = getSession(db, b.sessionId);
    broadcastEvent('session_updated', { sessionId: b.sessionId, tool: String(req.params.name) }, { staffOnly: true });
    return { ok: true, result, session };
  }));

  r.post('/chat', h(async (req) => {
    const b = parse(z.object({ sessionId: z.string(), text: z.string().min(1).max(2000) }), req.body);
    const s = ownSession(b.sessionId, cid(req));
    const lang = String(s.customer_language) === 'Auto' ? detectLanguageFromText(b.text) : String(s.customer_language);
    saveMessage(db, { sessionId: b.sessionId, customerId: cid(req), speaker: 'USER', channel: 'TEXT', language: lang, text: b.text });
    const voiceUsed = db.prepare(`SELECT 1 FROM chat_messages WHERE session_id = ? AND channel = 'VOICE' LIMIT 1`).get(b.sessionId);
    if (!voiceUsed && s.channel !== 'TEXT') updateSession(db, b.sessionId, { channel: 'TEXT' });
    const out = await runChatTurn(db, b.sessionId, cid(req), b.text);
    saveMessage(db, { sessionId: b.sessionId, customerId: cid(req), speaker: 'AI', channel: 'TEXT', language: out.language, text: out.reply });
    return { ok: true, ...out, session: getSession(db, b.sessionId) };
  }));

  r.post('/chat/stream', async (req, res) => {
    try {
      const b = parse(z.object({ sessionId: z.string(), text: z.string().min(1).max(2000) }), req.body);
      const s = ownSession(b.sessionId, cid(req));
      const lang = String(s.customer_language) === 'Auto' ? detectLanguageFromText(b.text) : String(s.customer_language);
      saveMessage(db, { sessionId: b.sessionId, customerId: cid(req), speaker: 'USER', channel: 'TEXT', language: lang, text: b.text });
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      const out = await runChatTurn(db, b.sessionId, cid(req), b.text, (ev) => {
        res.write(`${JSON.stringify(ev)}\n`);
      });
      saveMessage(db, { sessionId: b.sessionId, customerId: cid(req), speaker: 'AI', channel: 'TEXT', language: out.language, text: out.reply });
      res.write(`${JSON.stringify({ type: 'done', ok: true, ...out, session: getSession(db, b.sessionId) })}\n`);
      res.end();
    } catch (e) {
      const err = e as { status?: number; message?: string };
      res.status(err.status || 400).json({ ok: false, error: err.message || 'Stream failed' });
    }
  });

  r.post('/messages', h((req) => {
    const b = parse(z.object({ sessionId: z.string(), speaker: z.enum(['USER', 'AI']), text: z.string().min(1), language: z.string().optional() }), req.body);
    ownSession(b.sessionId, cid(req));
    const language = b.language && b.language !== 'Auto' ? b.language : detectLanguageFromText(b.text);
    saveMessage(db, { sessionId: b.sessionId, customerId: cid(req), speaker: b.speaker, channel: 'VOICE', language, text: b.text });
    if (b.speaker === 'USER') updateSession(db, b.sessionId, { detected_language: language, channel: 'VOICE' });
    return { ok: true, language };
  }));

  r.post('/vision/sticker', h(async (req) => {
    const b = parse(z.object({ sessionId: z.string(), dataUrl: z.string().min(50), contextHint: z.string().optional() }), req.body);
    const s = ownSession(b.sessionId, cid(req));
    const out = await analyzeSticker(b.dataUrl, b.contextHint);
    const photos = JSON.parse(String(s.evidence_photos_json || '[]')) as string[];
    photos.unshift(b.dataUrl.length < 600_000 ? b.dataUrl : b.dataUrl.slice(0, 64));
    updateSession(db, b.sessionId, { evidence_photos_json: photos.slice(0, 4) });
    if (out.ok) {
      const ctx = inferApplianceContext(db, `${out.result.damage_or_symptom} ${out.result.led_state}`, out.result.brand, out.result.appliance_type);
      updateSession(db, b.sessionId, {
        brand: ctx.brand || undefined, appliance_type: ctx.applianceType || undefined, model_number: out.result.model_number || undefined, serial_number: out.result.serial_number || undefined,
        error_code: out.result.error_code || undefined, issue_summary: out.result.damage_or_symptom || undefined, sticker_verified: 0,
      });
    }
    return { ...out, session: getSession(db, b.sessionId) };
  }));

  r.post('/rag', h(async (req) => {
    const b = parse(z.object({ query: z.string().min(2).max(1000), orderId: z.string().optional(), brand: z.string().optional(), applianceType: z.string().optional(), language: z.string().optional() }), req.body);
    const sessionId = newId('SES-RAG');
    ensureSession(db, sessionId, cid(req), 'TEXT');
    const out = await runRag(db, { ...b, sessionId, actor: cid(req) });
    saveMessage(db, { sessionId, customerId: cid(req), speaker: 'USER', channel: 'RAG', language: out.language, text: b.query });
    saveMessage(db, { sessionId, customerId: cid(req), speaker: 'AI', channel: 'RAG', language: out.language, text: out.answer, citations: out.citations });
    return { ok: true, sessionId, resolution: out };
  }));

  r.post('/transcribe', h(async (req) => {
    const b = parse(z.object({ dataUrl: z.string().min(50), purpose: z.enum(['FORM_DESCRIPTION', 'NOTE']).default('FORM_DESCRIPTION'), languageHint: z.string().optional() }), req.body);
    return await transcribeAudio(b);
  }));

  // ---------------------------------------------------------- quote + booking (UI booking panel)
  r.post('/quote', h((req) => {
    const b = parse(z.object({ sessionId: z.string(), serviceType: z.string().optional(), techLanguage: z.string().optional() }), req.body);
    const s = ownSession(b.sessionId, cid(req));
    const c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(cid(req)) as Record<string, unknown>;
    const ctx = inferApplianceContext(db, String(s.issue_summary || ''), s.brand as string, s.appliance_type as string);
    if (!ctx.applianceType) throw Object.assign(new Error('Tell the assistant which appliance first, or pick it from your wallet.'), { status: 422 });
    const unknown = isUnknownBrand(db, ctx.brand);
    const warranty = checkWarranty(db, { order_id: (s.order_id as string) || undefined, serial_number: (s.serial_number as string) || undefined, brand: ctx.brand, appliance_type: ctx.applianceType, customer_id: cid(req) });
    const quote = quotePrice(db, { appliance_type: ctx.applianceType, brand: ctx.brand, service_type: b.serviceType, in_warranty_covered: warranty.covered, unknown_brand: unknown, purchase_price_inr: warranty.purchase_price_inr, purchase_date: warranty.purchase_date });
    const lang = b.techLanguage || String(s.tech_language);
    const techs = findTechnicians(db, { city: String(c.city), lat: Number(c.lat), lng: Number(c.lng), appliance_type: ctx.applianceType, brand: ctx.brand, preferred_language: lang, unknown_brand: unknown, limit: 4 });
    const withSlots = techs.all.slice(0, 6).map((t) => ({ ...t, slots: getAvailableSlots(db, t.tech_id, 4).slice(0, 10) }));
    updateSession(db, b.sessionId, { warranty_json: warranty, quote_json: quote, order_id: warranty.order_id || (s.order_id as string) || null });
    return { ok: true, device: { brand: ctx.brand, applianceType: ctx.applianceType, unknownBrand: unknown }, warranty, quote, technicians: withSlots };
  }));

  r.post('/tickets', h((req) => {
    const b = parse(z.object({ sessionId: z.string(), providerType: z.enum(['FIXNEXUS', 'AUTHORISED']), techId: z.string().optional(), slotId: z.string().optional(), issueSummary: z.string().min(3), techLanguage: z.string().optional(), userConfirmed: z.literal(true) }), req.body);
    const s = ownSession(b.sessionId, cid(req));
    if (s.ticket_id) {
      const t = getTicket(db, String(s.ticket_id));
      if (t && !['CLOSED', 'CANCELLED', 'RESOLVED'].includes(String(t.status))) return { ok: true, ticket: t, duplicate: true };
    }
    // Same device already has an open repair: don't double-book, return it instead.
    if (s.order_id) {
      const open = db.prepare(`SELECT ticket_id FROM tickets WHERE order_id = ? AND customer_id = ? AND status NOT IN ('RESOLVED','CLOSED','CANCELLED') ORDER BY created_at DESC LIMIT 1`).get(String(s.order_id), cid(req)) as { ticket_id: string } | undefined;
      if (open) return { ok: true, ticket: getTicket(db, open.ticket_id), duplicate: true };
    }
    const ticket = createTicket(db, {
      sessionId: b.sessionId, customerId: cid(req), orderId: (s.order_id as string) || null, applianceType: String(s.appliance_type || ''), brand: String(s.brand || ''), modelNumber: s.model_number as string, serialNumber: s.serial_number as string,
      errorCode: s.error_code as string, issueSummary: b.issueSummary, channel: s.channel === 'TEXT' ? 'TEXT' : 'VOICE', triageDecision: (s.triage_decision as string) || undefined, ruleTriggered: (s.rule_triggered as string) || undefined,
      providerType: b.providerType, techId: b.techId, slotId: b.slotId, customerLanguage: String(s.detected_language || s.customer_language), techLanguage: b.techLanguage || String(s.tech_language),
      evidencePhotos: JSON.parse(String(s.evidence_photos_json || '[]')), createdBy: 'CUSTOMER',
    });
    return { ok: true, ticket };
  }));

  r.get('/tickets', h((req) => ({ ok: true, tickets: (db.prepare('SELECT * FROM tickets WHERE customer_id = ? ORDER BY created_at DESC').all(cid(req)) as Array<Record<string, unknown>>).map((t) => ({ ...t, sla: slaState(t) })) })));
  r.get('/tickets/:id', h((req) => {
    const t = getTicket(db, String(req.params.id));
    if (!t || t.customer_id !== cid(req)) throw Object.assign(new Error('Ticket not found.'), { status: 404 });
    const tech = t.tech_id ? db.prepare('SELECT tech_id, name, provider_type, rating, experience_years, completed_jobs, languages_json, phone_masked, lat, lng FROM technicians WHERE tech_id = ?').get(String(t.tech_id)) : null;
    const cust = db.prepare('SELECT lat, lng FROM customers WHERE customer_id = ?').get(cid(req));
    const slots = t.tech_id ? getAvailableSlots(db, String(t.tech_id), 5).slice(0, 12) : [];
    return { ok: true, ticket: { ...t, sla: slaState(t) }, events: ticketEvents(db, String(req.params.id), true), technician: tech, customerLocation: cust, rescheduleSlots: slots };
  }));
  r.post('/tickets/:id/cancel', h((req) => {
    const b = parse(z.object({ reason: z.string().min(2).max(300) }), req.body);
    const t = getTicket(db, String(req.params.id));
    if (!t || t.customer_id !== cid(req)) throw Object.assign(new Error('Ticket not found.'), { status: 404 });
    return { ok: true, ticket: changeStatus(db, String(req.params.id), 'CANCELLED', 'CUSTOMER', `Cancelled by customer: ${b.reason}`) };
  }));
  r.post('/tickets/:id/reschedule', h((req) => {
    const b = parse(z.object({ slotId: z.string() }), req.body);
    const t = getTicket(db, String(req.params.id));
    if (!t || t.customer_id !== cid(req)) throw Object.assign(new Error('Ticket not found.'), { status: 404 });
    return { ok: true, ticket: rescheduleTicket(db, String(req.params.id), b.slotId, 'CUSTOMER') };
  }));
  r.post('/tickets/:id/rate', h((req) => {
    const b = parse(z.object({ rating: z.number().min(1).max(5), feedback: z.string().max(500).default('') }), req.body);
    return { ok: true, ticket: rateTicket(db, String(req.params.id), cid(req), b.rating, b.feedback) };
  }));

  // ---------------------------------------------------------- human support
  r.get('/support', h((req) => ({
    ok: true,
    helpline: helplineInfo(),
    callbacks: db.prepare('SELECT * FROM callback_requests WHERE customer_id = ? ORDER BY created_at DESC LIMIT 10').all(cid(req)),
    requests: db.prepare('SELECT * FROM support_requests WHERE customer_id = ? ORDER BY created_at DESC LIMIT 10').all(cid(req)),
    handoff: (() => {
      const hnd = db.prepare(`SELECT * FROM handoffs WHERE customer_id = ? ORDER BY CASE WHEN status IN ('WAITING','ACTIVE') THEN 0 ELSE 1 END, created_at DESC LIMIT 1`).get(cid(req)) as Record<string, unknown> | undefined;
      return hnd ? { ...hnd, messages: handoffMessages(db, String(hnd.handoff_id)), queuePosition: queuePosition(db, String(hnd.handoff_id)) } : null;
    })(),
  })));
  r.post('/callbacks', h((req) => {
    const b = parse(z.object({ reason: z.string().min(3).max(500), preferredDate: z.string().optional(), preferredWindow: z.string().optional(), language: z.string().optional(), sessionId: z.string().optional(), ticketId: z.string().optional() }), req.body);
    return { ok: true, callback: bookCallback(db, { ...b, customerId: cid(req), source: 'SUPPORT_PAGE' }) };
  }));
  r.post('/requests', h((req) => {
    const b = parse(z.object({ orderId: z.string().optional(), applianceType: z.string().optional(), brand: z.string().optional(), modelNumber: z.string().optional(), category: z.string(), urgency: z.enum(['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY']), description: z.string().min(10).max(2000), descriptionLanguage: z.string().default('Auto'), contactPreference: z.enum(['PHONE_CALL', 'WHATSAPP', 'EMAIL']), preferredWindow: z.string(), attachments: z.array(z.string()).max(3).optional() }), req.body);
    const lang = b.descriptionLanguage === 'Auto' ? detectLanguageFromText(b.description) : b.descriptionLanguage;
    return { ok: true, request: createSupportRequest(db, { ...b, customerId: cid(req), descriptionLanguage: lang }) };
  }));
  r.post('/handoff', h((req) => {
    const b = parse(z.object({ reason: z.string().min(2).max(400), sessionId: z.string().optional(), language: z.string().optional() }), req.body);
    const transcript = b.sessionId ? (db.prepare('SELECT speaker, text FROM chat_messages WHERE session_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 12').all(b.sessionId, cid(req)) as Array<{ speaker: string; text: string }>).reverse() : [];
    const out = startHandoff(db, { customerId: cid(req), reason: b.reason, sessionId: b.sessionId, language: b.language, transcript });
    return { ok: true, ...out, messages: handoffMessages(db, String(out.handoff.handoff_id)) };
  }));
  r.post('/handoff/:id/messages', h((req) => {
    const b = parse(z.object({ text: z.string().min(1).max(2000) }), req.body);
    const hnd = db.prepare('SELECT * FROM handoffs WHERE handoff_id = ?').get(String(req.params.id)) as Record<string, unknown> | undefined;
    if (!hnd || hnd.customer_id !== cid(req)) throw Object.assign(new Error('Conversation not found.'), { status: 404 });
    return { ok: true, message: postHandoffMessage(db, String(req.params.id), 'USER', String(req.auth!.displayName), b.text) };
  }));

  return r;
}
