import { Type } from '@google/genai';
import { CONFIG } from '../config.ts';
import { generateJson } from './gemini.ts';

/** Gemini vision: read rating stickers / error displays, and invoices (to auto-register warranty). */

export interface StickerResult {
  is_appliance: boolean;
  appliance_type: string;
  brand: string;
  model_number: string;
  serial_number: string;
  mfg_date: string;
  error_code: string;
  led_state: string;
  damage_or_symptom: string;
  image_quality: 'good' | 'fair' | 'poor';
  quality_tip: string;
  confidence: number;
  safety_concern: boolean;
  boxes: Array<{ label: string; value: string; box_2d: [number, number, number, number] }>;
}

export interface InvoiceResult {
  is_invoice: boolean;
  brand: string;
  appliance_type: string;
  model_number: string;
  serial_number: string;
  purchase_date: string; // YYYY-MM-DD
  price_inr: number;
  seller: string;
  invoice_no: string;
  confidence: number;
}

const STICKER_SYSTEM = `You are the vision inspector of FixNexus AI. You see ONE photo or camera frame of a home appliance, gadget, accessory, rating sticker, display or indicator LED.
- Read only what is clearly visible. Never invent a model or serial number. Use "" for anything not visible (never "unknown").
- appliance_type must be one of the FixNexus categories (e.g. "Air Conditioner (Split)", "Television", "Wi-Fi Router", "Washing Machine (Top & Front Load)", "Refrigerator (Single & Double Door)").
- Detect error codes on displays (E1, U4, OE, 90B...) and LED states ("blinking green timer LED").
- If blurry, glare or cut off: image_quality fair/poor, confidence below 0.65, and a short quality_tip.
- safety_concern=true if you see smoke, scorch marks, melted plastic, sparks, swollen battery or water near sockets.
- boxes: [ymin, xmin, ymax, xmax] scaled 0..1000 for sticker text, error display or fault area.`;

const STICKER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    is_appliance: { type: Type.BOOLEAN }, appliance_type: { type: Type.STRING }, brand: { type: Type.STRING }, model_number: { type: Type.STRING },
    serial_number: { type: Type.STRING }, mfg_date: { type: Type.STRING }, error_code: { type: Type.STRING }, led_state: { type: Type.STRING },
    damage_or_symptom: { type: Type.STRING }, image_quality: { type: Type.STRING, enum: ['good', 'fair', 'poor'] }, quality_tip: { type: Type.STRING },
    confidence: { type: Type.NUMBER }, safety_concern: { type: Type.BOOLEAN },
    boxes: { type: Type.ARRAY, items: { type: Type.OBJECT, properties: { label: { type: Type.STRING }, value: { type: Type.STRING }, box_2d: { type: Type.ARRAY, items: { type: Type.NUMBER } } }, required: ['label', 'value', 'box_2d'] } },
  },
  required: ['is_appliance', 'appliance_type', 'brand', 'model_number', 'serial_number', 'error_code', 'led_state', 'damage_or_symptom', 'image_quality', 'confidence', 'safety_concern', 'boxes'],
};

const INVOICE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    is_invoice: { type: Type.BOOLEAN }, brand: { type: Type.STRING }, appliance_type: { type: Type.STRING }, model_number: { type: Type.STRING }, serial_number: { type: Type.STRING },
    purchase_date: { type: Type.STRING }, price_inr: { type: Type.NUMBER }, seller: { type: Type.STRING }, invoice_no: { type: Type.STRING }, confidence: { type: Type.NUMBER },
  },
  required: ['is_invoice', 'brand', 'appliance_type', 'model_number', 'purchase_date', 'price_inr', 'confidence'],
};

const clean = (v?: string | null) => {
  const s = (v || '').trim();
  return /^(unknown|n\/a|na|none|null|-)$/i.test(s) ? '' : s;
};

function parseDataUrl(dataUrl: string): { mime: string; data: string } | null {
  const m = /^data:(image\/[a-zA-Z+.-]+|application\/pdf);base64,(.+)$/s.exec(dataUrl);
  return m ? { mime: m[1], data: m[2] } : null;
}

const visionModels = () => Array.from(new Set([CONFIG.GEMINI_VISION_MODEL, CONFIG.GEMINI_FALLBACK_MODEL]));

export async function analyzeSticker(dataUrl: string, contextHint?: string) {
  const img = parseDataUrl(dataUrl);
  if (!img) return { ok: false as const, error: 'Image must be a base64 data URL (png, jpeg or webp).' };
  const res = await generateJson<StickerResult>({
    prompt: [{ role: 'user', parts: [{ text: `Context: ${contextHint || 'customer appliance inspection'}. Extract sticker fields, error/LED state, visible fault and boxes.` }, { inlineData: { mimeType: img.mime, data: img.data } }] }],
    schema: STICKER_SCHEMA,
    system: STICKER_SYSTEM,
    temperature: 0.1,
    timeoutMs: 15000,
    models: visionModels(),
  });
  if (!res.ok || !res.data) return { ok: false as const, error: res.error?.includes('not configured') ? 'Vision needs a Gemini API key. Type the model number instead.' : 'Could not read the photo right now. Try again or type the model number.' };
  const r = res.data;
  return {
    ok: true as const,
    modelUsed: res.model,
    latencyMs: res.latencyMs,
    result: {
      ...r,
      appliance_type: clean(r.appliance_type), brand: clean(r.brand), model_number: clean(r.model_number), serial_number: clean(r.serial_number), mfg_date: clean(r.mfg_date),
      error_code: clean(r.error_code), led_state: clean(r.led_state), damage_or_symptom: clean(r.damage_or_symptom), quality_tip: clean(r.quality_tip),
      confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)),
      boxes: (r.boxes || []).slice(0, 6).map((b) => ({ label: String(b.label || 'Detected'), value: String(b.value || ''), box_2d: [0, 1, 2, 3].map((i) => Number(b.box_2d?.[i] ?? 0)) as [number, number, number, number] })),
    },
  };
}

export async function analyzeInvoice(dataUrl: string) {
  const img = parseDataUrl(dataUrl);
  if (!img) return { ok: false as const, error: 'Upload a photo or PDF of the invoice.' };
  const res = await generateJson<InvoiceResult>({
    prompt: [{ role: 'user', parts: [{ text: 'Extract the purchased appliance from this invoice. Dates as YYYY-MM-DD. Price in INR as a number. Use "" when not visible.' }, { inlineData: { mimeType: img.mime, data: img.data } }] }],
    schema: INVOICE_SCHEMA,
    temperature: 0.1,
    timeoutMs: 15000,
    models: visionModels(),
  });
  if (!res.ok || !res.data) return { ok: false as const, error: res.error?.includes('not configured') ? 'Invoice scan needs a Gemini API key. Fill the form manually.' : 'Could not read the invoice. Fill the form manually.' };
  const r = res.data;
  return { ok: true as const, result: { ...r, brand: clean(r.brand), appliance_type: clean(r.appliance_type), model_number: clean(r.model_number), serial_number: clean(r.serial_number), purchase_date: clean(r.purchase_date), seller: clean(r.seller), invoice_no: clean(r.invoice_no) } };
}

// ---------------------------------------------------------------- invoice forensics (guided add-device flow)
export interface VisualFlag {
  kind: 'font_inconsistency' | 'misaligned_text' | 'pasted_region' | 'blur_mismatch' | 'template_or_sample' | 'ai_generated_look' | 'math_error' | 'missing_fields' | 'screen_photo' | 'other';
  severity: 'low' | 'medium' | 'high';
  note: string;
}

export interface InvoiceForensics {
  is_invoice: boolean;
  brand: string;
  appliance_type: string;
  model_number: string;
  serial_number: string;
  purchase_date: string; // YYYY-MM-DD
  price_inr: number;
  seller: string;
  seller_gstin: string;
  invoice_no: string;
  subtotal_inr: number;
  tax_inr: number;
  total_inr: number;
  confidence: number;
  impression: 'authentic_looking' | 'suspicious' | 'likely_fabricated';
  summary: string;
  visual_flags: VisualFlag[];
}

const FORENSIC_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    is_invoice: { type: Type.BOOLEAN }, brand: { type: Type.STRING }, appliance_type: { type: Type.STRING }, model_number: { type: Type.STRING }, serial_number: { type: Type.STRING },
    purchase_date: { type: Type.STRING }, price_inr: { type: Type.NUMBER }, seller: { type: Type.STRING }, seller_gstin: { type: Type.STRING }, invoice_no: { type: Type.STRING },
    subtotal_inr: { type: Type.NUMBER }, tax_inr: { type: Type.NUMBER }, total_inr: { type: Type.NUMBER }, confidence: { type: Type.NUMBER },
    impression: { type: Type.STRING, enum: ['authentic_looking', 'suspicious', 'likely_fabricated'] }, summary: { type: Type.STRING },
    visual_flags: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kind: { type: Type.STRING, enum: ['font_inconsistency', 'misaligned_text', 'pasted_region', 'blur_mismatch', 'template_or_sample', 'ai_generated_look', 'math_error', 'missing_fields', 'screen_photo', 'other'] },
          severity: { type: Type.STRING, enum: ['low', 'medium', 'high'] }, note: { type: Type.STRING },
        },
        required: ['kind', 'severity', 'note'],
      },
    },
  },
  required: ['is_invoice', 'brand', 'appliance_type', 'model_number', 'purchase_date', 'price_inr', 'seller', 'invoice_no', 'confidence', 'impression', 'summary', 'visual_flags'],
};

const FORENSIC_SYSTEM = `You are the invoice inspector of FixNexus AI. You see ONE purchase invoice (photo or PDF) for a home appliance.
1) Extract fields exactly as printed. Use "" or 0 when not visible. Never guess. Dates as YYYY-MM-DD. Amounts in INR.
2) Then look for observable signs that the document was edited, fabricated or generated by AI: inconsistent fonts or sizes inside one field, text not aligned with its line or table, pasted-over regions, mismatched blur or noise, sample or template wording, impossible or inconsistent totals, missing mandatory invoice fields (seller, date, invoice number, taxes), garbled or nonsense text and logos, unnaturally perfect or repeated patterns, or a photo of a phone or laptop screen.
3) You cannot prove forgery. Report only what you can see, as visual_flags with a severity, and an honest impression. Say authentic_looking when you see no problems. Do not accuse anyone. Keep notes short and factual.`;

export async function analyzeInvoiceForensics(dataUrl: string, productHint: string) {
  const img = parseDataUrl(dataUrl);
  if (!img) return { ok: false as const, error: 'Upload a photo (png, jpeg, webp) or a PDF of the invoice.' };
  const res = await generateJson<InvoiceForensics>({
    prompt: [{ role: 'user', parts: [{ text: `The customer says this invoice is for: ${productHint}. Extract the fields and inspect the document for signs of editing or generation.` }, { inlineData: { mimeType: img.mime, data: img.data } }] }],
    schema: FORENSIC_SCHEMA,
    system: FORENSIC_SYSTEM,
    temperature: 0.1,
    timeoutMs: 25000,
    models: visionModels(),
  });
  if (!res.ok || !res.data) {
    return { ok: false as const, error: res.error?.includes('not configured') ? 'Invoice check needs a Gemini API key. You can add the device without an invoice, or ask support to verify it.' : 'Could not read the invoice right now. Try a clearer photo, or add the device without an invoice.' };
  }
  const r = res.data;
  return {
    ok: true as const,
    modelUsed: res.model,
    latencyMs: res.latencyMs,
    result: {
      ...r,
      brand: clean(r.brand), appliance_type: clean(r.appliance_type), model_number: clean(r.model_number), serial_number: clean(r.serial_number), purchase_date: clean(r.purchase_date),
      seller: clean(r.seller), seller_gstin: clean(r.seller_gstin).toUpperCase().replace(/\s+/g, ''), invoice_no: clean(r.invoice_no), summary: clean(r.summary).slice(0, 400),
      price_inr: Math.max(0, Number(r.price_inr) || 0), subtotal_inr: Math.max(0, Number(r.subtotal_inr) || 0), tax_inr: Math.max(0, Number(r.tax_inr) || 0), total_inr: Math.max(0, Number(r.total_inr) || 0),
      confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)),
      visual_flags: (r.visual_flags || []).slice(0, 8).map((f) => ({ kind: f.kind || 'other', severity: f.severity || 'low', note: String(f.note || '').slice(0, 200) })),
    } as InvoiceForensics,
  };
}

/** Exposed for the guided flow: decode a data URL into bytes + mime. */
export function decodeDataUrl(dataUrl: string): { mime: string; bytes: Buffer } | null {
  const d = parseDataUrl(dataUrl);
  return d ? { mime: d.mime, bytes: Buffer.from(d.data, 'base64') } : null;
}
