/**
 * Domain tests: run against a freshly seeded throwaway database, no Gemini key needed.
 * They pin the rules the demo depends on: pricing, warranty, brand-correct manuals, safety, language, SLA, health.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { detectLanguageFromText } from '../config/languages.ts';
import { seedDatabase } from '../seed/seed.ts';
import { detectApplianceType, detectBrand, inferApplianceContext, isUnknownBrand } from '../services/catalogue.ts';
import { computeHealth } from '../services/healthScore.ts';
import { runRag } from '../services/ragService.ts';
import { changeStatus, createTicket, deadlineFor, getTicket, slaState, TRANSITIONS } from '../services/ticketService.ts';
import { checkWarranty, detectSafetyRisk, ensureSession, lookupManual, quotePrice, triageDecision } from '../services/triageEngine.ts';

let db: DatabaseSync;
before(() => {
  process.env.GEMINI_API_KEY = '';
  db = seedDatabase(path.join(os.tmpdir(), `fx-domain-${process.pid}.db`), { quiet: true }).db;
});
after(() => db?.close());

describe('synthetic data', () => {
  it('has the expanded operational dataset the demo promises', () => {
    const c = (t: string) => (db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;
    assert.ok(c('appliance_types') >= 53);
    assert.ok(c('brands') >= 133);
    assert.ok(c('models') >= 2008);
    assert.ok(c('manuals') >= 1842);
    assert.ok(c('manual_chunks') >= 9340);
    assert.ok(c('error_codes') >= 4960);
    assert.ok(c('parts_inventory') >= 2438);
    assert.equal(c('customers'), 1200);
    assert.ok(c('orders') >= 3500);
    assert.ok(c('technicians') >= 2610);
    assert.ok(c('tech_slots') >= 130500);
    assert.equal(c('tickets'), 980);
    assert.equal(c('callback_requests'), 140);
    assert.equal(c('support_requests'), 110);
    assert.equal(c('handoffs'), 8);
    assert.equal(c('purchase_orders'), 50);
    assert.ok(c('warranty_offers') >= 540);
  });
  it('gives every demo persona a login and devices', () => {
    const rows = db.prepare(`SELECT c.username, COUNT(o.order_id) AS n FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE c.is_persona = 1 GROUP BY c.customer_id`).all() as Array<{ username: string; n: number }>;
    assert.equal(rows.length, 14);
    for (const r of rows) assert.ok(r.n >= 2, `${r.username} has devices`);
  });
  it('seeds a brand-authorised technician for core brands in every city', () => {
    const cities = db.prepare('SELECT DISTINCT city FROM technicians').all() as Array<{ city: string }>;
    for (const { city } of cities) {
      const n = (db.prepare(`SELECT COUNT(*) AS c FROM technicians WHERE city = ? AND provider_type = 'AUTHORISED' AND brand_auth = 'Daikin'`).get(city) as { c: number }).c;
      assert.ok(n >= 1, `Daikin partner in ${city}`);
    }
  });
});

describe('brand, device and language detection', () => {
  it('detects brands and device types in English and Hinglish', () => {
    assert.equal(detectBrand(db, 'Mera Daikin AC thanda nahi kar raha'), 'Daikin');
    assert.equal(detectApplianceType('Mera Daikin AC thanda nahi kar raha'), 'Air Conditioner (Split)');
    assert.equal(detectApplianceType('HP Smart Tank printer offline'), 'Printer');
    assert.equal(detectBrand(db, 'my iphone screen is cracked'), 'Apple');
  });
  it('detects devices written in Indian scripts', () => {
    assert.equal(detectApplianceType('என் ஃப்ரிட்ஜ் குளிரவில்லை'), 'Refrigerator (Single & Double Door)');
    assert.equal(detectApplianceType('मेरा फ्रिज ठंडा नहीं कर रहा'), 'Refrigerator (Single & Double Door)');
    assert.equal(detectApplianceType('నా ఏసీ పని చేయడం లేదు'), 'Air Conditioner (Split)');
    assert.equal(detectBrand(db, 'சாம்சங் டிவி'), 'Samsung');
  });
  it('does not treat everyday words as brands', () => {
    assert.equal(detectBrand(db, 'nothing works since morning'), '');
  });
  it('detects languages from script and Hinglish markers', () => {
    assert.equal(detectLanguageFromText('என் ஃப்ரிட்ஜ் குளிரவில்லை'), 'Tamil');
    assert.equal(detectLanguageFromText('मेरा फ्रिज ठंडा नहीं कर रहा'), 'Hindi');
    assert.equal(detectLanguageFromText('Mera AC thanda nahi kar raha hai'), 'Hinglish');
    assert.equal(detectLanguageFromText('My fridge is not cooling'), 'English');
  });
  it('flags unknown brands', () => {
    assert.equal(isUnknownBrand(db, 'Zentro'), true);
    assert.equal(isUnknownBrand(db, 'Daikin'), false);
  });
});

describe('pricing and warranty', () => {
  it('prices FixNexus at 80% of the brand-authorised rate', () => {
    const q = quotePrice(db, { appliance_type: 'Air Conditioner (Split)', brand: 'Daikin' });
    assert.equal(q.fixnexus_price_inr, Math.round(q.authorised_base_inr * 0.8));
    assert.equal(q.saving_pct, 20);
    assert.equal(q.recommended_provider, 'FIXNEXUS');
  });
  it('makes the brand visit free and recommended while under warranty', () => {
    const q = quotePrice(db, { appliance_type: 'Air Conditioner (Split)', brand: 'Daikin', in_warranty_covered: true });
    assert.equal(q.authorised_price_inr, 0);
    assert.equal(q.recommended_provider, 'AUTHORISED');
  });
  it('routes unknown brands to FixNexus only', () => {
    const q = quotePrice(db, { appliance_type: 'Air Conditioner (Split)', brand: 'Zentro', unknown_brand: true });
    assert.equal(q.authorised_available, false);
    assert.equal(q.recommended_provider, 'FIXNEXUS');
  });
  it("reads Satyam's AC as in warranty and her washer as expired", () => {
    const ac = checkWarranty(db, { serial_number: 'DK24IN990412' });
    const washer = checkWarranty(db, { serial_number: 'LG21IN774108' });
    assert.equal(ac.status, 'in_warranty');
    assert.ok(Number(ac.days_left) > 0 && Number(ac.days_left) < 30);
    assert.equal(washer.status, 'expired');
  });
  it('excludes physical or liquid damage from warranty', () => {
    const w = checkWarranty(db, { serial_number: 'DK24IN990412', physical_or_liquid_damage: true });
    assert.equal(w.covered, false);
  });
});

describe('manual grounding (no wrong-brand citations)', () => {
  it('cites the Daikin manual for a Daikin AC error', async () => {
    const r = await runRag(db, { query: 'Daikin AC E1 error not cooling' });
    assert.equal(r.detected.brand, 'Daikin');
    assert.ok(r.citations.length > 0);
    for (const c of r.citations) assert.match(c.docId, /^DAIKIN-/);
  });
  it('cites HP documents for an HP printer app question', async () => {
    const r = await runRag(db, { query: 'HP Smart Tank printer SmartPrint app mein offline dikha raha hai' });
    assert.equal(r.detected.brand, 'HP');
    for (const c of r.citations) assert.match(c.docId, /^HP-/);
  });
  it('falls back to the universal guide, never another brand, for unknown brands', async () => {
    const r = await runRag(db, { query: 'Zentro AC not cooling' });
    for (const c of r.citations) assert.match(c.docId, /^FNX-/);
    const m = lookupManual(db, { appliance_type: 'Air Conditioner (Split)', brand: 'Zentro', symptom: 'not cooling' });
    assert.match(m.citation, /FNX-/);
  });
  it('asks to clarify when the device is unknown', async () => {
    const r = await runRag(db, { query: 'it is broken' });
    assert.equal(r.recommendedAction, 'CLARIFY');
  });
});

describe('safety', () => {
  it('detects hazards in several languages and escalates', async () => {
    for (const t of ['smoke coming from microwave', 'microwave se dhuan aa raha hai', 'gas ki smell aa rahi hai', 'sparks from the socket']) assert.equal(detectSafetyRisk(t), true, t);
    assert.equal(detectSafetyRisk('fridge not cooling'), false);
    const d = triageDecision({ user_text: 'burning smell and smoke', self_fixable: true, steps_total: 3, steps_completed: 0 } as never);
    assert.equal(d.decision, 'ESCALATE_TO_HUMAN');
    const r = await runRag(db, { query: 'microwave se dhuan aa raha hai aur jalne ki smell' });
    assert.equal(r.recommendedAction, 'ESCALATE_TO_HUMAN');
  });
});

describe('tickets and SLA', () => {
  it('creates a ticket with a free brand visit for an in-warranty device', () => {
    ensureSession(db, 'SES-T1', 'CUST-001', 'TEXT');
    const t = createTicket(db, {
      sessionId: 'SES-T1', customerId: 'CUST-001', orderId: 'ORD-00001', applianceType: 'Air Conditioner (Split)', brand: 'Daikin', modelNumber: 'FTKM50TV16U', serialNumber: 'DK24IN990412',
      errorCode: 'E1', issueSummary: 'Not cooling, E1 blinking', channel: 'TEXT', providerType: 'AUTHORISED', customerLanguage: 'Hinglish', techLanguage: 'Hinglish', createdBy: 'CUSTOMER',
    } as never);
    assert.equal(t.provider_type, 'AUTHORISED');
    assert.equal(Number(t.final_price_inr), 0);
    assert.match(String(t.manual_citation), /DAIKIN/);
    assert.ok(['ASSIGNED', 'NEW'].includes(String(t.status)));
    assert.match(String(t.otp_code), /^\d{4}$/);
  });
  it('enforces the status machine', () => {
    const t = db.prepare(`SELECT ticket_id, status FROM tickets WHERE status = 'CLOSED' LIMIT 1`).get() as { ticket_id: string };
    assert.deepEqual(TRANSITIONS.CLOSED, []);
    assert.throws(() => changeStatus(db, t.ticket_id, 'IN_PROGRESS', 'test'));
    const open = db.prepare(`SELECT ticket_id FROM tickets WHERE status = 'ASSIGNED' LIMIT 1`).get() as { ticket_id: string };
    const moved = changeStatus(db, open.ticket_id, 'ON_THE_WAY', 'test', 'Leaving now');
    assert.equal(moved.status, 'ON_THE_WAY');
    assert.equal(getTicket(db, open.ticket_id)!.status, 'ON_THE_WAY');
  });
  it('counts the SLA from the booked visit, not from booking time', () => {
    const tomorrow = new Date(Date.now() + 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);
    const d = deadlineFor(tomorrow, '09:00-11:00', 4);
    assert.ok(new Date(d.tat).getTime() > Date.now() + 12 * 3600000);
    const s = slaState({ tat_deadline: d.tat, status: 'ASSIGNED' });
    assert.equal(s.state, 'ON_TRACK');
    assert.equal(slaState({ tat_deadline: new Date(Date.now() - 60000).toISOString(), status: 'IN_PROGRESS' }).state, 'BREACHED');
  });
});

describe('health score', () => {
  it('scores a new, serviced device as excellent and an old neglected one as at risk', () => {
    const good = computeHealth({ purchaseDate: new Date(Date.now() - 200 * 86400000).toISOString().slice(0, 10), expectedLifespanYears: 10, warrantyEndDate: '2099-01-01', serviceIntervalMonths: 12, usageLevel: 'LIGHT', repairsLast12Months: 0, openTickets: 0, lastServiceDate: null });
    const bad = computeHealth({ purchaseDate: '2014-01-01', expectedLifespanYears: 8, warrantyEndDate: '2015-01-01', serviceIntervalMonths: 6, usageLevel: 'HEAVY', repairsLast12Months: 3, openTickets: 1, lastServiceDate: '2020-01-01' });
    assert.ok(good.score >= 85, `good ${good.score}`);
    assert.equal(bad.band, 'AT_RISK');
    assert.ok(bad.factors.length > 0 && bad.recommendations.length > 0);
  });
  it('infers device context from text plus wallet values', () => {
    const ctx = inferApplianceContext(db, 'E1 blinking', 'daikin', 'ac');
    assert.equal(ctx.brand, 'Daikin');
    assert.equal(ctx.applianceType, 'Air Conditioner (Split)');
  });
});
