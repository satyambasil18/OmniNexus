/**
 * HTTP-level tests: the real Express app on an ephemeral port with a seeded temp DB (offline rules mode).
 * Covers auth and data scoping, the AI chat fallback, booking guards, and the password-gated admin actions.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../app.ts';
import { seedDatabase } from '../seed/seed.ts';

let db: DatabaseSync;
let server: Server;
let base = '';
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(method: string, p: string, body?: unknown, token?: string): Promise<{ status: number; json: J }> {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as J };
}
const login = async (username: string, password: string, portal: 'USER' | 'STAFF' = 'USER') => (await call('POST', '/api/auth/login', { username, password, portal })).json.token as string;

before(async () => {
  process.env.GEMINI_API_KEY = '';
  db = seedDatabase(path.join(os.tmpdir(), `fx-api-${process.pid}.db`), { quiet: true }).db;
  server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server?.close();
  db?.close();
});

describe('auth and scoping', () => {
  it('serves health and meta with demo personas', async () => {
    const h = await call('GET', '/api/health');
    assert.equal(h.json.ok, true);
    const m = await call('GET', '/api/meta');
    assert.equal(m.json.personas.length, 14);
    assert.ok(m.json.languages.length >= 30);
    assert.equal(m.json.helpline.helpline, '1800-000-3496');
  });
  it('rejects bad passwords and accepts persona and legacy logins', async () => {
    assert.equal((await call('POST', '/api/auth/login', { username: 'satyam', password: 'nope' })).status, 401);
    assert.ok(await login('satyam', 'satyam123'));
    assert.ok(await login('user', 'user'));
    assert.equal((await call('POST', '/api/auth/login', { username: 'satyam', password: 'satyam123', portal: 'STAFF' })).status, 401);
  });
  it('keeps customers out of the console and out of each other’s tickets', async () => {
    const satyam = await login('satyam', 'satyam123');
    const arjun = await login('arjun', 'arjun123');
    assert.equal((await call('GET', '/api/admin/overview', undefined, satyam)).status, 403);
    assert.equal((await call('GET', '/api/me/dashboard')).status, 401);
    const t = (await call('GET', '/api/me/tickets', undefined, satyam)).json.tickets[0];
    assert.equal((await call('GET', `/api/me/tickets/${t.ticket_id}`, undefined, arjun)).status, 404);
  });
  it("never reveals another customer's device from a typed serial number", async () => {
    const arjun = await login('arjun', 'arjun123');
    const s = (await call('POST', '/api/me/sessions', { channel: 'TEXT' }, arjun)).json.session;
    const r = await call('POST', '/api/me/tools/check_warranty', { sessionId: s.session_id, args: { serial_number: 'DK24IN990412' } }, arjun); // Satyam's AC
    assert.notEqual(r.json.result.order_id, 'ORD-00001');
    assert.equal(r.json.result.purchase_price_inr ?? null, null);
    const p = await call('PATCH', `/api/me/sessions/${s.session_id}`, { orderId: 'ORD-00001' }, arjun);
    assert.equal(p.status, 403);
  });
  it('answers malformed JSON with a JSON error', async () => {
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    assert.equal(r.status, 400);
    assert.equal(((await r.json()) as J).ok, false);
  });
  it('signs up a new customer', async () => {
    const r = await call('POST', '/api/auth/signup', { name: 'Test User', username: 'test.user', password: 'secret1', city: 'Pune', language: 'Marathi' });
    assert.equal(r.json.ok, true);
    const d = await call('GET', '/api/me/dashboard', undefined, r.json.token);
    assert.equal(d.json.stats.devices, 0);
  });
});

describe('customer assistant (offline rules mode)', () => {
  it('answers a Hinglish AC complaint grounded in the Daikin manual, then books it', async () => {
    const tok = await login('satyam', 'satyam123');
    const s = (await call('POST', '/api/me/sessions', { channel: 'TEXT' }, tok)).json.session;
    const chat = await call('POST', '/api/me/chat', { sessionId: s.session_id, text: 'Mera Daikin AC thanda nahi kar raha, E1 blink ho raha hai' }, tok);
    assert.equal(chat.json.mode, 'OFFLINE_RULES');
    assert.equal(chat.json.language, 'Hinglish');
    assert.match(chat.json.reply, /DAIKIN-T03-MAN-2025/);
    assert.ok(chat.json.suggestedActions.includes('BOOK_TECHNICIAN'));
    const q = await call('POST', '/api/me/quote', { sessionId: s.session_id }, tok);
    assert.equal(q.json.warranty.status, 'in_warranty');
    assert.equal(q.json.quote.authorised_price_inr, 0);
    assert.equal(q.json.quote.recommended_provider, 'AUTHORISED');
    // booking needs explicit confirmation
    assert.equal((await call('POST', '/api/me/tickets', { sessionId: s.session_id, providerType: 'AUTHORISED', issueSummary: 'AC not cooling' }, tok)).status, 400);
    const auth = q.json.technicians.find((t: J) => t.provider_type === 'AUTHORISED');
    const b = await call('POST', '/api/me/tickets', { sessionId: s.session_id, providerType: 'AUTHORISED', techId: auth.tech_id, slotId: auth.slots[0].slot_id, issueSummary: 'AC not cooling, E1', userConfirmed: true }, tok);
    assert.equal(b.json.ticket.final_price_inr, 0);
    assert.equal(b.json.ticket.tech_id, auth.tech_id);
    // a second session for the same device does not double-book
    const s2 = (await call('POST', '/api/me/sessions', { channel: 'TEXT', orderId: 'ORD-00001' }, tok)).json.session;
    const dup = await call('POST', '/api/me/tickets', { sessionId: s2.session_id, providerType: 'FIXNEXUS', issueSummary: 'again', userConfirmed: true }, tok);
    assert.equal(dup.json.duplicate, true);
    assert.equal(dup.json.ticket.ticket_id, b.json.ticket.ticket_id);
  });
  it('hands off to a human, books callbacks and takes written requests', async () => {
    const tok = await login('rahul', 'rahul123');
    const s = (await call('POST', '/api/me/sessions', { channel: 'TEXT' }, tok)).json.session;
    const c = await call('POST', '/api/me/chat', { sessionId: s.session_id, text: 'I want to talk to a real person' }, tok);
    assert.ok(c.json.suggestedActions.includes('TALK_TO_HUMAN'));
    const h = await call('POST', '/api/me/handoff', { reason: 'Need a human', sessionId: s.session_id }, tok);
    assert.ok(h.json.handoff.handoff_id);
    const again = await call('POST', '/api/me/handoff', { reason: 'Still waiting' }, tok);
    assert.equal(again.json.handoff.handoff_id, h.json.handoff.handoff_id, 'reuses the open conversation');
    const cb = await call('POST', '/api/me/callbacks', { reason: 'Call me about my cooler', preferredWindow: '15:00-17:00' }, tok);
    assert.equal(cb.json.callback.status, 'REQUESTED');
    const rq = await call('POST', '/api/me/requests', { category: 'Warranty claim', urgency: 'HIGH', description: 'Cooler motor stopped after two weeks', contactPreference: 'WHATSAPP', preferredWindow: '11:00-13:00' }, tok);
    assert.equal(rq.json.request.status, 'NEW');
    assert.equal(rq.json.request.description_language, 'English');
  });
  it('escalates safety hazards in RAG', async () => {
    const tok = await login('satyam', 'satyam123');
    const r = await call('POST', '/api/me/rag', { query: 'microwave se dhuan aa raha hai' }, tok);
    assert.equal(r.json.resolution.recommendedAction, 'ESCALATE_TO_HUMAN');
  });
});

describe('support console: password-gated actions and copilot', () => {
  it('only runs a proposed action after the right password', async () => {
    const tok = await login('admin', '12345', 'STAFF');
    const t = db.prepare(`SELECT ticket_id FROM tickets WHERE status = 'ASSIGNED' LIMIT 1`).get() as { ticket_id: string };
    const p = await call('POST', '/api/admin/actions', { type: 'TICKET_STATUS', payload: { ticket_id: t.ticket_id, new_status: 'ON_THE_WAY' } }, tok);
    const id = p.json.action.action_id;
    assert.equal((db.prepare('SELECT status FROM tickets WHERE ticket_id = ?').get(t.ticket_id) as { status: string }).status, 'ASSIGNED', 'nothing changes before confirmation');
    const wrong = await call('POST', `/api/admin/actions/${id}/confirm`, { password: 'wrong' }, tok);
    assert.equal(wrong.status >= 400, true);
    assert.match(wrong.json.error, /2 attempt/);
    const ok = await call('POST', `/api/admin/actions/${id}/confirm`, { password: '12345' }, tok);
    assert.equal(ok.json.status, 'EXECUTED');
    assert.equal((db.prepare('SELECT status FROM tickets WHERE ticket_id = ?').get(t.ticket_id) as { status: string }).status, 'ON_THE_WAY');
    const replay = await call('POST', `/api/admin/actions/${id}/confirm`, { password: '12345' }, tok);
    assert.equal(replay.status >= 400, true, 'an action runs once');
  });
  it('locks an action after three wrong passwords', async () => {
    const tok = await login('agent.neha', 'neha123', 'STAFF');
    const t = db.prepare(`SELECT ticket_id FROM tickets WHERE status = 'BOOKED' LIMIT 1`).get() as { ticket_id: string };
    const id = (await call('POST', '/api/admin/actions', { type: 'TICKET_NOTE', payload: { ticket_id: t.ticket_id, note: 'Customer asked for morning visit' } }, tok)).json.action.action_id;
    for (let i = 0; i < 3; i++) await call('POST', `/api/admin/actions/${id}/confirm`, { password: 'bad' }, tok);
    const after3 = await call('POST', `/api/admin/actions/${id}/confirm`, { password: 'neha123' }, tok);
    assert.equal(after3.status >= 400, true);
  });
  it('rejects invalid transitions at proposal time', async () => {
    const tok = await login('admin', '12345', 'STAFF');
    const t = db.prepare(`SELECT ticket_id FROM tickets WHERE status = 'CLOSED' LIMIT 1`).get() as { ticket_id: string };
    const r = await call('POST', '/api/admin/actions', { type: 'TICKET_STATUS', payload: { ticket_id: t.ticket_id, new_status: 'IN_PROGRESS' } }, tok);
    assert.equal(r.status, 422);
  });
  it('copilot answers from the DB and turns commands into pending actions', async () => {
    const tok = await login('admin', '12345', 'STAFF');
    const q = await call('POST', '/api/admin/copilot', { message: 'show open tickets in Pune that breached SLA' }, tok);
    assert.match(q.json.reply, /ticket/i);
    const t = db.prepare(`SELECT ticket_id FROM tickets WHERE status = 'IN_PROGRESS' LIMIT 1`).get() as { ticket_id: string };
    const c = await call('POST', '/api/admin/copilot', { message: `mark ${t.ticket_id} as resolved` }, tok);
    assert.equal(c.json.pendingActions.length, 1);
    assert.equal(c.json.pendingActions[0].status, 'password_required');
    assert.equal((db.prepare('SELECT status FROM tickets WHERE ticket_id = ?').get(t.ticket_id) as { status: string }).status, 'IN_PROGRESS');
  });
  it('serves the console views', async () => {
    const tok = await login('admin', '12345', 'STAFF');
    for (const p of ['/api/admin/overview', '/api/admin/tickets?status=OPEN', '/api/admin/callbacks', '/api/admin/requests', '/api/admin/handoffs', '/api/admin/technicians', '/api/admin/inventory', '/api/admin/customers', '/api/admin/knowledge', '/api/admin/audit']) {
      const r = await call('GET', p, undefined, tok);
      assert.equal(r.status, 200, p);
    }
  });
});

describe('guided add-device flow over HTTP', () => {
  it('identifies by text, confirms, adds without invoice, and is isolated per customer', async () => {
    const tok = await login('satyam', 'satyam123');
    const idf = await call('POST', '/api/me/devices/register/identify', { description: 'Daikin 1.5 ton inverter split AC' }, tok);
    assert.equal(idf.status, 200);
    assert.ok(idf.json.draftId);
    const id = idf.json.draftId as string;
    // must confirm product before an invoice check
    assert.equal((await call('POST', `/api/me/devices/register/${id}/invoice`, { dataUrl: 'data:image/png;base64,' + 'A'.repeat(80) }, tok)).status, 409);
    // another account cannot touch this draft
    const other = await login('arjun', 'arjun123');
    assert.equal((await call('POST', `/api/me/devices/register/${id}/confirm`, { brand: 'Daikin', applianceType: 'Air Conditioner', confirmed: true }, other)).status, 404);
    assert.equal((await call('POST', `/api/me/devices/register/${id}/confirm`, { brand: 'Daikin', applianceType: 'Air Conditioner', confirmed: false }, tok)).status, 400);
    const ok = await call('POST', `/api/me/devices/register/${id}/confirm`, { brand: 'Daikin', applianceType: String(idf.json.detected.applianceType || 'Air Conditioner'), confirmed: true }, tok);
    assert.equal(ok.status, 200);
    const commit = await call('POST', `/api/me/devices/register/${id}/commit`, { confirmed: true, path: 'WITHOUT_INVOICE' }, tok);
    assert.equal(commit.status, 200);
    assert.equal(commit.json.warrantyBasis, 'SELF_DECLARED');
    const detail = await call('GET', `/api/me/devices/${commit.json.device.order_id}`, undefined, tok);
    assert.equal(detail.json.registration.warrantyBasis, 'SELF_DECLARED');
    assert.equal(detail.json.warranty.covered, false);
    // committing twice is refused
    assert.equal((await call('POST', `/api/me/devices/register/${id}/commit`, { confirmed: true, path: 'WITHOUT_INVOICE' }, tok)).status, 409);
  });
  it('staff can list pending invoice reviews', async () => {
    const staff = await login('admin', '12345', 'STAFF');
    const r = await call('GET', '/api/admin/device-reviews', undefined, staff);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.json.reviews));
  });
});
