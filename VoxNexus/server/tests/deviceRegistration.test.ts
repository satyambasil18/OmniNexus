/** Guided add-device flow: product confirmation, invoice authenticity scoring, warranty gating, staff review. No Gemini key needed (the invoice reader is stubbed). */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { seedDatabase } from '../seed/seed.ts';
import { assessInvoice, commitRegistration, confirmProduct, fileSignals, gstinStatus, identifyFromText, listPendingReviews, reviewRegistration, type InvoiceAnalyzer } from '../services/deviceRegistration.ts';
import { checkWarranty } from '../services/triageEngine.ts';
import { offsetIstDate } from '../config.ts';

let db: DatabaseSync;
let cust: string;
before(() => {
  process.env.GEMINI_API_KEY = '';
  db = seedDatabase(path.join(os.tmpdir(), `fx-devreg-${process.pid}.db`), { quiet: true }).db;
  cust = (db.prepare('SELECT customer_id FROM customers LIMIT 1').get() as { customer_id: string }).customer_id;
});
after(() => db?.close());

// a tiny valid PNG data URL, different bytes per call so duplicate-hash logic is controllable
const png = (tag: string) => 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(tag.padEnd(80, '.'))]).toString('base64');

/** Build a valid GSTIN by computing its check character. */
function makeGstin(body14: string) {
  const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = C.indexOf(body14[i]) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36); }
  return body14 + C[(36 - (sum % 36)) % 36];
}
const GOOD_GSTIN = makeGstin('27ABCDE1234F1Z');
const recent = () => offsetIstDate(-60);

const stub = (over: Record<string, unknown> = {}): InvoiceAnalyzer => async () => ({
  ok: true as const, modelUsed: 'stub', latencyMs: 1,
  result: {
    is_invoice: true, brand: 'Daikin', appliance_type: 'Air Conditioner', model_number: '', serial_number: '', purchase_date: recent(), price_inr: 40000, seller: 'Croma', seller_gstin: GOOD_GSTIN,
    invoice_no: 'INV-1001', subtotal_inr: 33898, tax_inr: 6102, total_inr: 40000, confidence: 0.9, impression: 'authentic_looking', summary: 'Looks normal.', visual_flags: [], ...over,
  } as never,
});

function draft(text = 'Daikin split air conditioner') {
  const d = identifyFromText(db, cust, text);
  const type = String(d.detected.applianceType || 'Air Conditioner');
  confirmProduct(db, cust, d.draftId, { brand: String(d.detected.brand || 'Daikin'), applianceType: type, modelNumber: '', confirmed: true });
  return d.draftId;
}

describe('helpers', () => {
  it('validates GSTIN format and checksum', () => {
    assert.equal(gstinStatus(GOOD_GSTIN), 'valid');
    assert.equal(gstinStatus(GOOD_GSTIN.slice(0, 14) + (GOOD_GSTIN[14] === '0' ? '1' : '0')), 'bad_checksum');
    assert.equal(gstinStatus('NOTAGSTIN'), 'bad_format');
    assert.equal(gstinStatus(''), 'missing');
  });
  it('spots AI and editor names in file bytes', () => {
    assert.deepEqual(fileSignals(Buffer.from('xx trainedAlgorithmicMedia yy')).ai, ['trainedalgorithmicmedia']);
    assert.ok(fileSignals(Buffer.from('Adobe Photoshop 25')).editor.includes('photoshop'));
    assert.equal(fileSignals(Buffer.from('plain bytes')).ai.length, 0);
  });
});

describe('guided add-device flow', () => {
  it('needs product confirmation before an invoice check', async () => {
    const d = identifyFromText(db, cust, 'LG washing machine');
    await assert.rejects(() => assessInvoice(db, cust, d.draftId, png('a'), stub()), /Confirm the product first/);
    assert.throws(() => confirmProduct(db, cust, d.draftId, { brand: 'LG', applianceType: 'Washing Machine', confirmed: false }), /confirm/i);
  });

  it('verifies a clean invoice and commits a VERIFIED_INVOICE device that is covered', async () => {
    const id = draft();
    const a = await assessInvoice(db, cust, id, png('clean1'), stub({ invoice_no: 'INV-CLEAN-1' }));
    assert.ok(a.ok);
    if (!a.ok) return;
    assert.equal(a.verdict, 'VERIFIED');
    assert.ok(a.warranty && a.life);
    const out = commitRegistration(db, cust, id, { confirmed: true, path: 'INVOICE' });
    assert.equal(out.warrantyBasis, 'VERIFIED_INVOICE');
    const w = checkWarranty(db, { order_id: String(out.device.order_id) });
    assert.equal(w.covered, true);
    assert.equal((db.prepare('SELECT status FROM device_registrations WHERE draft_id = ?').get(id) as { status: string }).status, 'COMMITTED');
  });

  it('rejects an invoice with a bad GSTIN, wrong totals and AI metadata, and blocks commit', async () => {
    const id = draft();
    const bad = png('ai').replace(/.*/, 'data:image/png;base64,' + Buffer.from('xx midjourney trainedAlgorithmicMedia yy' + 'z'.repeat(60)).toString('base64'));
    const a = await assessInvoice(db, cust, id, bad, stub({ seller_gstin: '27ABCDE1234F1Z0', total_inr: 99999, invoice_no: 'INV-BAD-1', impression: 'likely_fabricated', visual_flags: [{ kind: 'font_inconsistency', severity: 'high', note: 'amount font differs' }] }));
    assert.ok(a.ok);
    if (!a.ok) return;
    assert.equal(a.verdict, 'REJECTED');
    assert.throws(() => commitRegistration(db, cust, id, { confirmed: true, path: 'INVOICE' }), /could not be verified/);
  });

  it('blocks an invoice file already used by another account', async () => {
    const other = (db.prepare('SELECT customer_id FROM customers WHERE customer_id != ? LIMIT 1').get(cust) as { customer_id: string }).customer_id;
    const d1 = identifyFromText(db, other, 'Daikin split air conditioner');
    confirmProduct(db, other, d1.draftId, { brand: 'Daikin', applianceType: String(d1.detected.applianceType || 'Air Conditioner'), confirmed: true });
    await assessInvoice(db, other, d1.draftId, png('shared-file'), stub({ invoice_no: 'INV-SHARED' }));
    const id = draft();
    const a = await assessInvoice(db, cust, id, png('shared-file'), stub({ invoice_no: 'INV-OTHER' }));
    assert.ok(a.ok);
    if (a.ok) assert.equal(a.verdict, 'REJECTED');
  });

  it('REVIEW verdict: needs acknowledgement, no free visit until staff approve', async () => {
    const id = draft();
    const a = await assessInvoice(db, cust, id, png('review1'), stub({ invoice_no: 'INV-REV-1', seller_gstin: '', visual_flags: [{ kind: 'blur_mismatch', severity: 'medium', note: 'soft region' }], impression: 'suspicious' }));
    assert.ok(a.ok);
    if (!a.ok) return;
    assert.equal(a.verdict, 'REVIEW');
    assert.throws(() => commitRegistration(db, cust, id, { confirmed: true, path: 'INVOICE' }), /acknowledge/i);
    const out = commitRegistration(db, cust, id, { confirmed: true, path: 'INVOICE', acknowledgeReview: true });
    assert.equal(out.warrantyBasis, 'PROVISIONAL');
    assert.ok(out.reviewRequestId);
    const w = checkWarranty(db, { order_id: String(out.device.order_id) });
    assert.equal(w.covered, false);
    assert.equal(w.status, 'in_warranty');
    assert.ok(listPendingReviews(db).some((r) => (r as unknown as { draft_id: string }).draft_id === id));
    reviewRegistration(db, id, 'APPROVE', 'STAFF-TEST', 'looks fine');
    assert.equal(checkWarranty(db, { order_id: String(out.device.order_id) }).covered, true);
  });

  it('adding without an invoice is allowed but never grants a free visit', () => {
    const id = draft('Bosch washing machine');
    const out = commitRegistration(db, cust, id, { confirmed: true, path: 'WITHOUT_INVOICE', purchaseDate: recent() });
    assert.equal(out.warrantyBasis, 'SELF_DECLARED');
    assert.equal(checkWarranty(db, { order_id: String(out.device.order_id) }).covered, false);
  });

  it('seeded devices are unaffected by gating', () => {
    const o = db.prepare(`SELECT order_id FROM orders WHERE order_id NOT IN (SELECT order_id FROM device_registrations WHERE order_id IS NOT NULL) AND warranty_end_date > date('now') LIMIT 1`).get() as { order_id: string };
    assert.equal(checkWarranty(db, { order_id: o.order_id }).covered, true);
  });
});
