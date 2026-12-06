import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { newId, offsetIstDate, toIstIso } from '../config.ts';
import { logAudit } from './audit.ts';
import { cleanField, inferApplianceContext, typeRow } from './catalogue.ts';
import { addDevice } from './customerService.ts';
import { notifyCustomer } from './notifications.ts';
import { createSupportRequest, updateSupportRequest } from './supportService.ts';
import { analyzeInvoiceForensics, decodeDataUrl, type InvoiceForensics, type StickerResult } from './visionService.ts';

/**
 * Guided "add a device" flow.
 *   1. identify  : camera photo of the sticker/product (Gemini Vision) or a typed description -> catalogue match
 *   2. confirm   : the customer confirms the exact product, type and variant (nothing is saved to the wallet yet)
 *   3. invoice   : invoice is read and checked (deterministic checks + Gemini visual inspection + file-metadata signals)
 *   4. commit    : only after an explicit yes the device is written to the wallet, with a warranty basis and an audit trail
 * Gemini reads and reports; the verdict, warranty and product-life numbers are computed by code.
 * An authenticity check cannot PROVE forgery: it produces a risk score, and doubtful invoices go to staff review.
 */

export type Verdict = 'NONE' | 'VERIFIED' | 'REVIEW' | 'REJECTED';
export type WarrantyBasis = 'VERIFIED_INVOICE' | 'PROVISIONAL' | 'SELF_DECLARED';

export interface Check {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  detail: string;
  points: number;
}

type Row = Record<string, unknown>;

const err = (message: string, status = 400) => Object.assign(new Error(message), { status });
const norm = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const SQL_NORM = `REPLACE(REPLACE(REPLACE(REPLACE(UPPER(model_number), '-', ''), '/', ''), ' ', ''), '.', '')`;

function draftOrThrow(db: DatabaseSync, customerId: string, draftId: string): Row {
  const d = db.prepare('SELECT * FROM device_registrations WHERE draft_id = ? AND customer_id = ?').get(draftId, customerId) as Row | undefined;
  if (!d) throw err('This add-device session was not found. Start again.', 404);
  if (d.status === 'COMMITTED') throw err('This device was already added to your wallet.', 409);
  if (d.status === 'CANCELLED') throw err('This add-device session was cancelled. Start again.', 409);
  return d;
}

const touch = (db: DatabaseSync, draftId: string, set: Record<string, unknown>) => {
  const keys = Object.keys(set);
  db.prepare(`UPDATE device_registrations SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE draft_id = ?`).run(...keys.map((k) => (set[k] === undefined ? null : (set[k] as never))), toIstIso(), draftId);
};

// ---------------------------------------------------------------- 1. identify
function modelCandidates(db: DatabaseSync, brand: string, type: string, model: string) {
  const out: Row[] = [];
  const n = norm(model);
  const exact = n ? (db.prepare(`SELECT * FROM models WHERE ${SQL_NORM} = ?`).get(n) as Row | undefined) : undefined;
  if (exact) out.push(exact);
  if (n.length >= 5) {
    const like = db
      .prepare(`SELECT * FROM models WHERE ${SQL_NORM} LIKE ? ${brand ? 'AND LOWER(brand) = LOWER(?)' : ''} ${type ? 'AND appliance_type = ?' : ''} LIMIT 6`)
      .all(...([`${n.slice(0, Math.min(8, n.length))}%`, ...(brand ? [brand] : []), ...(type ? [type] : [])] as never[])) as Row[];
    for (const m of like) if (!out.some((o) => o.model_id === m.model_id)) out.push(m);
  }
  const first = out[0];
  const series = String(first?.series ?? '');
  const variantBrand = String(first?.brand ?? brand);
  const variantType = String(first?.appliance_type ?? type);
  const variants =
    variantBrand && variantType
      ? (db.prepare(`SELECT * FROM models WHERE LOWER(brand) = LOWER(?) AND appliance_type = ? ${series ? 'ORDER BY (series = ?) DESC, mrp_inr' : 'ORDER BY mrp_inr'} LIMIT 10`).all(...([variantBrand, variantType, ...(series ? [series] : [])] as never[])) as Row[])
      : [];
  return { exact: Boolean(exact), candidates: out.slice(0, 6), variants };
}

const slimModel = (m: Row) => ({ modelId: m.model_id, brand: m.brand, applianceType: m.appliance_type, modelNumber: m.model_number, series: m.series, launchYear: m.launch_year, mrpInr: m.mrp_inr });

function createDraft(db: DatabaseSync, customerId: string, source: 'CAMERA' | 'TEXT', detected: Record<string, unknown>) {
  const id = newId('REG');
  const now = toIstIso();
  db.prepare(`INSERT INTO device_registrations (draft_id, customer_id, status, source, detected_json, created_at, updated_at) VALUES (?, ?, 'DRAFT', ?, ?, ?, ?)`).run(id, customerId, source, JSON.stringify(detected), now, now);
  logAudit(db, { actor: 'USER', eventType: 'DEVICE_DRAFT', action: `${customerId} started add-device ${id} via ${source}` });
  return id;
}

export function identifyFromSticker(db: DatabaseSync, customerId: string, sticker: StickerResult, meta: { modelUsed?: string; latencyMs?: number } = {}) {
  const ctx = inferApplianceContext(db, `${sticker.brand} ${sticker.appliance_type}`, sticker.brand, sticker.appliance_type);
  const brand = ctx.brand || cleanField(sticker.brand);
  const applianceType = ctx.applianceType || cleanField(sticker.appliance_type);
  const cand = modelCandidates(db, brand, applianceType, sticker.model_number);
  const matched = cand.candidates[0] ?? null;
  const detected = {
    brand: matched ? String(matched.brand) : brand,
    applianceType: matched ? String(matched.appliance_type) : applianceType,
    modelNumber: matched && cand.exact ? String(matched.model_number) : cleanField(sticker.model_number),
    serialNumber: cleanField(sticker.serial_number),
    mfgDate: cleanField(sticker.mfg_date),
    confidence: Number(sticker.confidence) || 0,
    imageQuality: sticker.image_quality,
    qualityTip: sticker.quality_tip || '',
    boxes: sticker.boxes || [],
    exactModelMatch: cand.exact,
    notAppliance: !sticker.is_appliance,
    unlistedModel: !matched,
    candidates: cand.candidates.map(slimModel),
    variants: cand.variants.map(slimModel),
    modelUsed: meta.modelUsed ?? null,
    latencyMs: meta.latencyMs ?? null,
  };
  const draftId = createDraft(db, customerId, 'CAMERA', detected);
  return { draftId, detected, needsConfirmation: true as const };
}

export function identifyFromText(db: DatabaseSync, customerId: string, text: string) {
  const t = text.trim();
  if (t.length < 3) throw err('Describe the product, for example "Daikin 1.5 ton inverter AC FTKM50".');
  const ctx = inferApplianceContext(db, t, null, null);
  const tokens = t.split(/[\s,]+/).filter((x) => /\d/.test(x) && /[A-Za-z]/.test(x) && x.length >= 5);
  let cand = modelCandidates(db, ctx.brand, ctx.applianceType, tokens[0] || '');
  for (const tok of tokens.slice(1)) if (!cand.candidates.length) cand = modelCandidates(db, ctx.brand, ctx.applianceType, tok);
  const matched = cand.candidates[0] ?? null;
  const detected = {
    brand: matched ? String(matched.brand) : ctx.brand,
    applianceType: matched ? String(matched.appliance_type) : ctx.applianceType,
    modelNumber: matched && cand.exact ? String(matched.model_number) : tokens[0] || '',
    serialNumber: '',
    mfgDate: '',
    confidence: matched ? 0.8 : ctx.brand || ctx.applianceType ? 0.5 : 0.2,
    imageQuality: 'good',
    qualityTip: '',
    boxes: [],
    exactModelMatch: cand.exact,
    notAppliance: false,
    unlistedModel: !matched,
    candidates: cand.candidates.map(slimModel),
    variants: cand.variants.map(slimModel),
    modelUsed: null,
    latencyMs: null,
    typedDescription: t.slice(0, 200),
  };
  const draftId = createDraft(db, customerId, 'TEXT', detected);
  return { draftId, detected, needsConfirmation: true as const };
}

// ---------------------------------------------------------------- 2. confirm product
export function confirmProduct(
  db: DatabaseSync,
  customerId: string,
  draftId: string,
  input: { brand: string; applianceType: string; modelNumber?: string; variant?: string; serialNumber?: string; confirmed: boolean }
) {
  const d = draftOrThrow(db, customerId, draftId);
  if (input.confirmed !== true) throw err('Please confirm that this is the exact product.');
  const ctx = inferApplianceContext(db, `${input.brand} ${input.applianceType}`, input.brand, input.applianceType);
  if (!ctx.applianceType) throw err('Choose the product type.');
  const brand = ctx.brand || cleanField(input.brand);
  if (!brand) throw err('Enter the brand.');
  const model = cleanField(input.modelNumber);
  const known = model ? (db.prepare(`SELECT * FROM models WHERE ${SQL_NORM} = ?`).get(norm(model)) as Row | undefined) : undefined;
  const confirmed = {
    brand,
    applianceType: ctx.applianceType,
    modelNumber: known ? String(known.model_number) : model,
    variant: cleanField(input.variant) || (known ? String(known.series) : ''),
    serialNumber: cleanField(input.serialNumber),
    catalogued: Boolean(known),
    launchYear: known ? Number(known.launch_year) : null,
    mrpInr: known ? Number(known.mrp_inr) : null,
  };
  touch(db, draftId, { status: 'PRODUCT_CONFIRMED', confirmed_json: JSON.stringify(confirmed) });
  logAudit(db, { actor: 'USER', eventType: 'DEVICE_PRODUCT_CONFIRMED', action: `${draftId} ${brand} ${ctx.applianceType} ${confirmed.modelNumber || 'no model'}` });
  void d;
  return { draftId, confirmed };
}

// ---------------------------------------------------------------- 3. invoice authenticity
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN format and checksum (state code, PAN pattern, entity number, "Z", check character). */
export function gstinStatus(raw: string): 'valid' | 'bad_format' | 'bad_checksum' | 'missing' {
  const g = String(raw || '').toUpperCase().replace(/\s+/g, '');
  if (!g) return 'missing';
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return 'bad_format';
  const state = Number(g.slice(0, 2));
  if (state < 1 || state > 99) return 'bad_format';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(g[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === g[14] ? 'valid' : 'bad_checksum';
}

/** Cheap, honest file signals: editors and generators leave names in the bytes. Absence proves nothing. */
export function fileSignals(bytes: Buffer): { ai: string[]; editor: string[]; pdfProducer: string } {
  const text = bytes.subarray(0, Math.min(bytes.length, 600_000)).toString('latin1');
  const ai = Array.from(new Set((text.match(/trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|midjourney|dall[-· ]?e|stable ?diffusion|adobe firefly|openai|imagen|made with google ai|synthid/gi) || []).map((s) => s.toLowerCase())));
  const editor = Array.from(new Set((text.match(/photoshop|photopea|gimp|canva|picsart|snapseed|pixlr|lightroom|affinity photo|illustrator/gi) || []).map((s) => s.toLowerCase())));
  const pdfProducer = (/\/Producer\s*\(([^)]{1,80})\)/.exec(text)?.[1] || '').trim();
  return { ai, editor, pdfProducer };
}

function addMonths(isoDate: string, months: number) {
  const d = new Date(isoDate + 'T00:00:00+05:30');
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function warrantyPreview(db: DatabaseSync, brand: string, applianceType: string, purchaseDate: string) {
  const policy = db.prepare('SELECT standard_months, extended_months, clause_id FROM warranty_policies WHERE LOWER(brand) = LOWER(?) AND appliance_type = ?').get(brand, applianceType) as { standard_months: number; extended_months: number; clause_id: string } | undefined;
  const months = policy?.standard_months ?? 12;
  const end = addMonths(purchaseDate, months);
  const daysLeft = Math.ceil((new Date(end + 'T23:59:59+05:30').getTime() - Date.now()) / 86400000);
  return { standardMonths: months, warrantyEndDate: end, daysLeft, status: daysLeft >= 0 ? ('in_warranty' as const) : ('expired' as const), clauseId: policy?.clause_id ?? 'GLOBAL-FIXNEXUS', basis: policy ? 'brand policy' : 'FixNexus default (12 months)' };
}

export function lifeEstimate(db: DatabaseSync, applianceType: string, purchaseDate: string) {
  const t = typeRow(db, applianceType);
  const expectedYears = Number(t?.expected_lifespan_years ?? 8);
  const serviceEvery = Number(t?.service_interval_months ?? 12);
  const ageMonths = Math.max(0, Math.floor((Date.now() - new Date(purchaseDate + 'T00:00:00+05:30').getTime()) / (86400000 * 30.4375)));
  const usedPct = Math.min(150, Math.round((ageMonths / (expectedYears * 12)) * 100));
  const remainingMonths = Math.max(0, expectedYears * 12 - ageMonths);
  let next = addMonths(purchaseDate, serviceEvery);
  let guard = 0;
  while (next < offsetIstDate(0) && guard++ < 60) next = addMonths(next, serviceEvery);
  const band = usedPct >= 100 ? 'Past typical life' : usedPct >= 75 ? 'Late life' : usedPct >= 35 ? 'Mid life' : 'Early life';
  return { ageMonths, expectedLifeYears: expectedYears, remainingMonths, usedPercent: usedPct, band, serviceEveryMonths: serviceEvery, nextServiceDue: next };
}

export type InvoiceAnalyzer = typeof analyzeInvoiceForensics;

export async function assessInvoice(db: DatabaseSync, customerId: string, draftId: string, dataUrl: string, analyzer: InvoiceAnalyzer = analyzeInvoiceForensics) {
  const d = draftOrThrow(db, customerId, draftId);
  if (d.status === 'DRAFT') throw err('Confirm the product first.', 409);
  const confirmed = JSON.parse(String(d.confirmed_json)) as Record<string, unknown>;
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded) throw err('Upload a photo (png, jpeg, webp) or a PDF of the invoice.');
  if (decoded.bytes.length > 9_000_000) throw err('The file is too large. Use a photo under 9 MB.');
  const sha = crypto.createHash('sha256').update(decoded.bytes).digest('hex');
  const productHint = `${confirmed.brand} ${confirmed.applianceType} ${confirmed.modelNumber || ''}`.trim();
  const read = await analyzer(dataUrl, productHint);
  if (!read.ok) return { ok: false as const, error: read.error, canAddWithoutInvoice: true };
  const x = read.result as InvoiceForensics;
  const checks: Check[] = [];
  const add = (id: string, label: string, status: Check['status'], detail: string, points = 0) => checks.push({ id, label, status, detail, points: status === 'pass' || status === 'info' ? 0 : points });
  let hardBlock: string | null = null;

  // is it an invoice at all
  if (!x.is_invoice) {
    hardBlock = 'This does not look like a purchase invoice.';
    add('is_invoice', 'Document type', 'fail', 'The file does not look like a purchase invoice or bill.', 100);
  } else add('is_invoice', 'Document type', 'pass', 'Looks like a purchase invoice.');

  add('readable', 'Readability', x.confidence >= 0.6 ? 'pass' : 'warn', x.confidence >= 0.6 ? `Fields were read with ${Math.round(x.confidence * 100)}% confidence.` : 'Parts of the invoice are hard to read. A clearer photo helps.', 10);

  // product consistency
  const invBrand = x.brand ? inferApplianceContext(db, x.brand, x.brand, null).brand || x.brand : '';
  if (invBrand && confirmed.brand && norm(invBrand) !== norm(confirmed.brand)) add('product_brand', 'Brand matches', 'fail', `Invoice says "${x.brand}", you confirmed "${confirmed.brand}".`, 35);
  else add('product_brand', 'Brand matches', invBrand ? 'pass' : 'info', invBrand ? `Brand "${confirmed.brand}" matches the invoice.` : 'The invoice does not show a brand.');
  const m1 = norm(x.model_number);
  const m2 = norm(confirmed.modelNumber);
  if (m1 && m2) {
    const ok = m1 === m2 || m1.includes(m2.slice(0, 6)) || m2.includes(m1.slice(0, 6)) || (m1.length >= 5 && m2.includes(m1)) || (m2.length >= 5 && m1.includes(m2));
    add('product_model', 'Model matches', ok ? 'pass' : 'fail', ok ? `Model ${confirmed.modelNumber} matches the invoice.` : `Invoice model "${x.model_number}" differs from the confirmed "${confirmed.modelNumber}".`, 30);
  } else add('product_model', 'Model matches', 'info', 'The model number is not on the invoice or not confirmed, so it was not compared.');

  // GSTIN
  const g = gstinStatus(x.seller_gstin);
  if (g === 'valid') add('gstin', 'Seller GSTIN', 'pass', `GSTIN ${x.seller_gstin} has a valid format and check digit. (Format check only; it is not looked up on the GST portal.)`);
  else if (g === 'missing') add('gstin', 'Seller GSTIN', 'warn', 'No seller GSTIN found. Bills from registered sellers normally print one.', 8);
  else add('gstin', 'Seller GSTIN', 'fail', g === 'bad_format' ? `GSTIN "${x.seller_gstin}" is not in the valid format.` : `GSTIN "${x.seller_gstin}" has a wrong check digit.`, 25);

  // maths
  if (x.subtotal_inr > 0 && x.total_inr > 0) {
    const diff = Math.abs(x.subtotal_inr + x.tax_inr - x.total_inr);
    add('math', 'Totals add up', diff <= Math.max(2, x.total_inr * 0.01) ? 'pass' : 'fail', diff <= Math.max(2, x.total_inr * 0.01) ? 'Subtotal + tax equals the total.' : `Subtotal ${x.subtotal_inr} + tax ${x.tax_inr} does not equal total ${x.total_inr}.`, 20);
  } else add('math', 'Totals add up', 'info', 'Subtotal and total were not both readable, so the arithmetic was not checked.');

  // date
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(x.purchase_date) && !Number.isNaN(new Date(x.purchase_date).getTime());
  if (!dateOk) add('date', 'Purchase date', 'warn', 'No readable purchase date.', 15);
  else if (x.purchase_date > offsetIstDate(0)) add('date', 'Purchase date', 'fail', `The invoice date ${x.purchase_date} is in the future.`, 40);
  else if (confirmed.launchYear && Number(x.purchase_date.slice(0, 4)) < Number(confirmed.launchYear) - 1) add('date', 'Purchase date', 'fail', `The invoice is dated ${x.purchase_date}, before this model existed (launched ${confirmed.launchYear}).`, 30);
  else add('date', 'Purchase date', 'pass', `Purchase date ${x.purchase_date} is plausible.`);

  // price vs catalogue price
  const price = x.total_inr || x.price_inr;
  if (price > 0 && confirmed.mrpInr) {
    const mrp = Number(confirmed.mrpInr);
    const out = price > mrp * 1.25 || price < mrp * 0.25;
    add('price', 'Price is plausible', out ? 'warn' : 'pass', out ? `Paid ₹${Math.round(price)}, catalogue price about ₹${mrp}.` : `Paid ₹${Math.round(price)}, in line with the catalogue price (about ₹${mrp}).`, 12);
  } else add('price', 'Price is plausible', 'info', 'No catalogue price to compare with.');

  // duplicates across accounts
  const otherHash = db.prepare(`SELECT customer_id FROM device_registrations WHERE invoice_sha256 = ? AND customer_id != ? AND status IN ('INVOICE_CHECKED','COMMITTED') LIMIT 1`).get(sha, customerId);
  if (otherHash) {
    hardBlock = hardBlock || 'This exact invoice file was already used by another account.';
    add('dup_file', 'Invoice not reused', 'fail', 'The same invoice file was already submitted by another account.', 60);
  } else add('dup_file', 'Invoice not reused', 'pass', 'This file has not been used by another account.');
  if (x.invoice_no && x.seller) {
    const regs = db.prepare(`SELECT customer_id, invoice_json FROM device_registrations WHERE customer_id != ? AND invoice_json IS NOT NULL AND status IN ('INVOICE_CHECKED','COMMITTED')`).all(customerId) as Row[];
    const dupNo = regs.some((r) => {
      try {
        const j = JSON.parse(String(r.invoice_json)) as InvoiceForensics;
        return norm(j.invoice_no) === norm(x.invoice_no) && norm(j.seller) === norm(x.seller);
      } catch {
        return false;
      }
    });
    add('dup_no', 'Invoice number unique', dupNo ? 'fail' : 'pass', dupNo ? `Invoice ${x.invoice_no} from ${x.seller} was already submitted by another account.` : 'This seller and invoice number were not seen on another account.', 50);
    if (dupNo) hardBlock = hardBlock || 'This invoice number was already used by another account.';
  } else add('dup_no', 'Invoice number unique', 'warn', 'No invoice number or seller to compare.', 8);
  const serial = cleanField(String(confirmed.serialNumber || x.serial_number));
  if (serial && db.prepare('SELECT 1 FROM orders WHERE UPPER(serial_number) = UPPER(?) AND customer_id != ?').get(serial, customerId)) add('serial_owner', 'Serial number free', 'fail', `Serial ${serial} is already registered to another account.`, 40);
  else if (serial) add('serial_owner', 'Serial number free', 'pass', `Serial ${serial} is not registered to another account.`);

  // file signals
  const sig = fileSignals(decoded.bytes);
  if (sig.ai.length) add('file_ai', 'File origin', 'fail', `The file's metadata mentions an AI image tool (${sig.ai.slice(0, 2).join(', ')}).`, 45);
  else if (sig.editor.length || /canva|photoshop|illustrator/i.test(sig.pdfProducer)) add('file_ai', 'File origin', 'warn', `The file was saved by a design or photo-editing tool (${[...sig.editor, sig.pdfProducer].filter(Boolean).slice(0, 2).join(', ')}). Genuine bills are usually made by billing software.`, 20);
  else add('file_ai', 'File origin', 'info', 'No editing or AI-tool marks in the file metadata. (Metadata can be removed, so this is not proof of authenticity.)');

  // Gemini visual inspection
  const sevPts = { low: 4, medium: 12, high: 25 } as const;
  const flagPts = Math.min(50, x.visual_flags.reduce((s, f) => s + (sevPts[f.severity] ?? 4), 0));
  const impPts = x.impression === 'likely_fabricated' ? 30 : x.impression === 'suspicious' && flagPts >= 12 ? 15 : 0;
  if (flagPts > 0 || impPts > 0) {
    add('visual', 'Visual inspection', x.impression === 'authentic_looking' && flagPts < 12 ? 'warn' : 'fail', `${x.summary || 'Possible signs of editing.'} ${x.visual_flags.map((f) => `${f.kind.replace(/_/g, ' ')} (${f.severity})`).join(', ')}`.trim(), flagPts + impPts);
  } else add('visual', 'Visual inspection', 'pass', x.summary || 'No signs of editing or generation were seen.');

  const riskScore = Math.min(100, checks.reduce((s, c) => s + c.points, 0));
  let verdict: Verdict = riskScore < 25 ? 'VERIFIED' : riskScore < 55 ? 'REVIEW' : 'REJECTED';
  if (hardBlock) verdict = 'REJECTED';

  const purchaseDate = dateOk && x.purchase_date <= offsetIstDate(0) ? x.purchase_date : '';
  const warranty = purchaseDate ? warrantyPreview(db, String(confirmed.brand), String(confirmed.applianceType), purchaseDate) : null;
  const life = purchaseDate ? lifeEstimate(db, String(confirmed.applianceType), purchaseDate) : null;
  const message =
    verdict === 'VERIFIED'
      ? 'The invoice checks passed. Your warranty will be marked as verified.'
      : verdict === 'REVIEW'
        ? 'A few things on this invoice need a quick look by our team. You can add the device now; the warranty stays "pending verification" (no free visit) until staff approve it.'
        : hardBlock
          ? `We could not accept this invoice: ${hardBlock} You can add the device without an invoice, or contact support.`
          : 'We could not verify this invoice. You can upload a clearer or original copy, add the device without an invoice, or contact support.';

  const assessment = { verdict, riskScore, checks, message, extracted: { ...x, purchase_date: dateOk ? x.purchase_date : '' }, warranty, life, modelUsed: read.modelUsed, latencyMs: read.latencyMs };
  touch(db, draftId, {
    status: 'INVOICE_CHECKED',
    invoice_json: JSON.stringify(x),
    invoice_sha256: sha,
    authenticity_json: JSON.stringify({ verdict, riskScore, checks, fileSignals: sig }),
    risk_score: riskScore,
    verdict,
  });
  logAudit(db, { actor: 'USER', eventType: 'DEVICE_INVOICE_CHECKED', action: `${draftId} verdict ${verdict} risk ${riskScore}`, details: { flags: checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => c.id) } });
  return { ok: true as const, ...assessment, canAddWithInvoice: verdict !== 'REJECTED' && Boolean(purchaseDate), canAddWithoutInvoice: true };
}

// ---------------------------------------------------------------- 4. commit
export function commitRegistration(
  db: DatabaseSync,
  customerId: string,
  draftId: string,
  input: { confirmed: boolean; path: 'INVOICE' | 'WITHOUT_INVOICE'; acknowledgeReview?: boolean; nickname?: string; room?: string; purchaseDate?: string; purchasePrice?: number }
) {
  const d = draftOrThrow(db, customerId, draftId);
  if (input.confirmed !== true) throw err('Please confirm before adding the device to your wallet.');
  if (d.status === 'DRAFT') throw err('Confirm the product first.', 409);
  const c = JSON.parse(String(d.confirmed_json)) as Record<string, unknown>;
  let basis: WarrantyBasis = 'SELF_DECLARED';
  let purchaseDate = input.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate) && input.purchaseDate <= offsetIstDate(0) ? input.purchaseDate : undefined;
  let price = input.purchasePrice;
  let invoiceNo: string | undefined;
  let seller: string | undefined;
  let serial = String(c.serialNumber || '');
  let verdict = String(d.verdict) as Verdict;

  if (input.path === 'INVOICE') {
    if (d.status !== 'INVOICE_CHECKED' || !d.invoice_json) throw err('Upload and check the invoice first.', 409);
    if (verdict === 'REJECTED') throw err('This invoice could not be verified, so it cannot be used. You can add the device without an invoice.', 422);
    const inv = JSON.parse(String(d.invoice_json)) as InvoiceForensics;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.purchase_date)) throw err('The invoice has no readable purchase date.', 422);
    if (verdict === 'REVIEW' && !input.acknowledgeReview) throw err('Please acknowledge that the warranty stays pending until our team verifies the invoice.', 422);
    purchaseDate = inv.purchase_date;
    price = inv.total_inr || inv.price_inr || undefined;
    invoiceNo = inv.invoice_no || undefined;
    seller = inv.seller || undefined;
    serial = serial || inv.serial_number || '';
    basis = verdict === 'VERIFIED' ? 'VERIFIED_INVOICE' : 'PROVISIONAL';
  } else {
    verdict = 'NONE';
  }

  db.exec('BEGIN');
  let device: Record<string, unknown>;
  let requestId: string | null = null;
  try {
    device = addDevice(db, customerId, {
      brand: String(c.brand), applianceType: String(c.applianceType), modelNumber: String(c.modelNumber || ''), serialNumber: serial || undefined, purchaseDate, purchasePrice: price,
      nickname: input.nickname, room: input.room, invoiceNo, seller, source: input.path === 'INVOICE' ? 'INVOICE_SCAN' : 'SELF_ADDED',
    }) as unknown as Record<string, unknown>;
    if (basis === 'PROVISIONAL') {
      const checks = (JSON.parse(String(d.authenticity_json || '{}')) as { checks?: Check[] }).checks || [];
      const req = createSupportRequest(db, {
        customerId, orderId: String(device.order_id), category: 'Invoice verification', urgency: 'LOW',
        description: `Please verify the invoice for registration ${draftId} (device ${device.order_id}). Risk score ${d.risk_score}/100. Points to check: ${checks.filter((k) => k.status === 'fail' || k.status === 'warn').map((k) => `${k.label}: ${k.detail}`).join(' | ').slice(0, 1200)}`,
        descriptionLanguage: 'English', contactPreference: 'CHAT', preferredWindow: 'Anytime',
      });
      requestId = String(req.request_id);
    }
    touch(db, draftId, { status: 'COMMITTED', order_id: String(device.order_id), warranty_basis: basis, review_status: basis === 'PROVISIONAL' ? 'PENDING' : 'NOT_NEEDED', request_id: requestId, verdict, committed_at: toIstIso() });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  logAudit(db, { actor: 'USER', eventType: 'DEVICE_REGISTERED', action: `${draftId} -> ${device.order_id} basis ${basis}` });
  notifyCustomer(
    db, customerId, 'DEVICE',
    basis === 'VERIFIED_INVOICE' ? 'Device added and warranty verified' : basis === 'PROVISIONAL' ? 'Device added, invoice under review' : 'Device added, warranty not verified',
    basis === 'VERIFIED_INVOICE' ? `${c.brand} ${c.applianceType} is in your wallet with a verified invoice.` : basis === 'PROVISIONAL' ? 'Our team will verify your invoice. Free brand visits unlock once it is approved.' : 'Upload your invoice any time to verify the warranty.',
    `/devices/${device.order_id}`
  );
  return { ok: true as const, device, warrantyBasis: basis, verdict, reviewRequestId: requestId };
}

export function cancelRegistration(db: DatabaseSync, customerId: string, draftId: string) {
  draftOrThrow(db, customerId, draftId);
  touch(db, draftId, { status: 'CANCELLED' });
  return { ok: true as const };
}

// ---------------------------------------------------------------- staff review and lookups
export function registrationForOrder(db: DatabaseSync, orderId: string) {
  try {
    const r = db.prepare(`SELECT draft_id, warranty_basis, verdict, risk_score, review_status FROM device_registrations WHERE order_id = ? AND status = 'COMMITTED'`).get(orderId) as Row | undefined;
    return r ? { draftId: String(r.draft_id), warrantyBasis: String(r.warranty_basis) as WarrantyBasis, verdict: String(r.verdict), riskScore: r.risk_score == null ? null : Number(r.risk_score), reviewStatus: String(r.review_status) } : null;
  } catch {
    return null; // table missing on a very old database
  }
}

export function listPendingReviews(db: DatabaseSync) {
  return db
    .prepare(`SELECT r.draft_id, r.customer_id, r.order_id, r.risk_score, r.verdict, r.authenticity_json, r.committed_at, o.brand, o.appliance_type, o.model_number, o.invoice_no, o.seller, c.name AS customer_name, c.city
              FROM device_registrations r JOIN orders o ON o.order_id = r.order_id JOIN customers c ON c.customer_id = r.customer_id
              WHERE r.review_status = 'PENDING' ORDER BY r.committed_at DESC LIMIT 50`)
    .all()
    .map((r) => ({ ...(r as Row), checks: (JSON.parse(String((r as Row).authenticity_json || '{}')) as { checks?: Check[] }).checks || [], authenticity_json: undefined }));
}

export function reviewRegistration(db: DatabaseSync, draftId: string, decision: 'APPROVE' | 'REJECT', actor: string, note?: string) {
  const r = db.prepare('SELECT * FROM device_registrations WHERE draft_id = ?').get(draftId) as Row | undefined;
  if (!r || r.review_status !== 'PENDING') throw err('This registration is not waiting for review.', 409);
  const approve = decision === 'APPROVE';
  touch(db, draftId, { review_status: approve ? 'APPROVED' : 'REJECTED', warranty_basis: approve ? 'VERIFIED_INVOICE' : 'SELF_DECLARED', review_note: (note || '').slice(0, 300) });
  if (r.request_id) updateSupportRequest(db, String(r.request_id), 'CLOSED', actor);
  logAudit(db, { actor, eventType: approve ? 'DEVICE_REVIEW_APPROVED' : 'DEVICE_REVIEW_REJECTED', action: `${draftId} (${r.order_id})${note ? `: ${note.slice(0, 120)}` : ''}` });
  notifyCustomer(db, String(r.customer_id), 'DEVICE', approve ? 'Invoice verified' : 'Invoice could not be verified', approve ? 'Your warranty is now verified. Free brand visits apply while it lasts.' : 'We could not verify your invoice. Contact support with the original bill if you want us to look again.', `/devices/${r.order_id}`);
  return { draft_id: draftId, order_id: r.order_id, review_status: approve ? 'APPROVED' : 'REJECTED' };
}
