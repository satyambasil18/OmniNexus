import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, offsetIstDate, offsetIstIso, toIstIso } from '../config.ts';
import { openFreshDb } from '../db/connection.ts';
import { initSchema, type TicketStatus } from '../db/schema.ts';
import { computeHealth } from '../services/healthScore.ts';
import { hashPassword, otpFor } from '../services/security.ts';
import { ALL_BRANDS, APPLIANCE_TYPES, CITIES, TYPE_ICONS, UNKNOWN_BRANDS } from './catalogueExtra.ts';
import { PERSONAS, STAFF } from './personas.ts';

/** Deterministic PRNG so every seed produces the same demo world. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_NAMES: Record<string, string[]> = {
  Hindi: ['Rajesh', 'Ananya', 'Vikram', 'Kavita', 'Rohan', 'Pooja', 'Amit', 'Neha', 'Saurabh', 'Ritu', 'Manish', 'Divya'],
  Marathi: ['Sanket', 'Aditi', 'Omkar', 'Gauri', 'Prasad', 'Shruti', 'Ninad', 'Rutuja'],
  Kannada: ['Darshan', 'Kavya', 'Manjunath', 'Shwetha', 'Prajwal', 'Bhavana'],
  Tamil: ['Karthik', 'Divya', 'Senthil', 'Lakshmi', 'Arun', 'Revathi'],
  Telugu: ['Srinivas', 'Harika', 'Venkat', 'Sravani', 'Naveen', 'Mounika'],
  Bengali: ['Arindam', 'Ishita', 'Souvik', 'Moumita', 'Debashish', 'Tania'],
  Gujarati: ['Hardik', 'Nidhi', 'Bhavesh', 'Krupa', 'Chirag', 'Hetal'],
  Malayalam: ['Arjun', 'Anjali', 'Vishnu', 'Lekshmi', 'Nikhil', 'Aswathy'],
  Punjabi: ['Gurpreet', 'Simran', 'Jaskaran', 'Navneet', 'Harjot', 'Amanpreet'],
  Odia: ['Subhrajit', 'Pragyan', 'Debasis', 'Sasmita', 'Biswajit', 'Lipsa'],
  Assamese: ['Bhaskar', 'Gitanjali', 'Pranjal', 'Jahnavi', 'Rituraj', 'Nilakshi'],
  Urdu: ['Imran', 'Ayesha', 'Faisal', 'Sana', 'Zeeshan', 'Rukhsar'],
  English: ['Rahul', 'Sara', 'Kevin', 'Maria', 'Nikhil', 'Priyanka'],
  Hinglish: ['Rohit', 'Simran', 'Varun', 'Tanvi', 'Aakash', 'Megha'],
};
const LAST_NAMES: Record<string, string[]> = {
  Hindi: ['Sharma', 'Verma', 'Gupta', 'Singh', 'Mishra', 'Yadav', 'Agarwal'],
  Marathi: ['Kulkarni', 'Deshpande', 'Patil', 'Joshi', 'Shinde'],
  Kannada: ['Gowda', 'Rao', 'Hegde', 'Shetty'],
  Tamil: ['Iyer', 'Subramanian', 'Krishnan', 'Raman'],
  Telugu: ['Reddy', 'Naidu', 'Chowdary', 'Varma'],
  Bengali: ['Banerjee', 'Chatterjee', 'Das', 'Mukherjee', 'Sen'],
  Gujarati: ['Patel', 'Shah', 'Mehta', 'Desai'],
  Malayalam: ['Nair', 'Menon', 'Pillai', 'Kurian'],
  Punjabi: ['Kaur', 'Gill', 'Sandhu', 'Dhillon'],
  Odia: ['Mohanty', 'Patnaik', 'Behera', 'Sahoo'],
  Assamese: ['Baruah', 'Gogoi', 'Saikia', 'Bora'],
  Urdu: ['Khan', 'Shaikh', 'Siddiqui', 'Ansari'],
  English: ['Fernandes', 'DSouza', 'Thomas', 'Mathew'],
  Hinglish: ['Kapoor', 'Malhotra', 'Arora', 'Khanna'],
};
const SELLERS = ['Amazon India', 'Flipkart', 'Croma', 'Reliance Digital', 'Vijay Sales', 'Brand e-Store', 'Local dealer'];
const SUPPLIERS = ['Apex Spares India', 'Metro Components', 'Bharat OEM Parts', 'Deccan Electro Supply', 'PrimeHVAC Distributors', 'Eastern Spares Hub', 'NorthStar Components'];
export const SLOT_WINDOWS = ['09:00-11:00', '11:00-13:00', '13:00-15:00', '15:00-17:00', '17:00-19:00'];
const ROOMS = ['Living room', 'Bedroom', 'Kitchen', 'Study', 'Balcony', 'Utility area', 'Kids room', 'Office'];
const AVATAR_COLORS = ['#22D3EE', '#8B5CF6', '#F472B6', '#F59E0B', '#10B981', '#60A5FA', '#FB7185', '#A3E635'];
const SYNTHETIC = 'Synthetic demo content, not an official brand manual.';
// Keep the demo world broad enough to exercise the same flows at twice the scale.
const SEED_SCALE = 2;

const SERVICE_INTERVAL: Record<string, number> = {
  'Air Conditioner (Split)': 6, 'Window AC': 6, 'Water Purifier (RO)': 6, Chimney: 6, 'Washing Machine (Top & Front Load)': 12,
  'Refrigerator (Single & Double Door)': 12, Geyser: 12, 'Air Cooler': 12, Dishwasher: 12, 'Air Purifier': 6, Inverter: 6,
};

export function brandCode(brand: string): string {
  return brand.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'GEN';
}

export interface SeedStats {
  [k: string]: number;
}

export function seedDatabase(dbPath: string = CONFIG.DB_PATH, options: { exportSamples?: boolean; quiet?: boolean } = {}): { db: DatabaseSync; stats: SeedStats } {
  const t0 = Date.now();
  const db = openFreshDb(dbPath);
  initSchema(db);
  const rand = mulberry32(20261204);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)];
  const randInt = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
  const chance = (p: number) => rand() < p;
  const typeByName = new Map(APPLIANCE_TYPES.map((t) => [t.name, t]));
  const brandMult = new Map(ALL_BRANDS.map((b) => [b.name, b.mult]));
  const now = toIstIso();

  db.exec('BEGIN');
  try {
    // ------------------------------------------------------------------ appliance types
    const insType = db.prepare(`INSERT INTO appliance_types VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const t of APPLIANCE_TYPES) {
      insType.run(t.typeId, t.name, t.category, TYPE_ICONS[t.name] || 'Package', t.expectedLifespanYears, t.avgRepairMins, SERVICE_INTERVAL[t.name] || 12, t.appName);
    }

    // ------------------------------------------------------------------ brands
    const insBrand = db.prepare(`INSERT INTO brands VALUES (?, ?, ?, ?, ?, ?, ?)`);
    ALL_BRANDS.forEach((b, i) => {
      insBrand.run(`BRD-${String(i + 1).padStart(3, '0')}`, b.name, 1, b.mult, b.origin, JSON.stringify(b.types), 'Brand-authorised and FixNexus multi-brand service available.');
    });
    UNKNOWN_BRANDS.forEach((name, i) => {
      insBrand.run(`BRD-UNK-${i + 1}`, name, 0, 1.0, 'Unknown', '[]', 'New / white-label brand: no authorised network, routed to FixNexus specialists.');
    });

    // ------------------------------------------------------------------ pricing rules (type x service)
    const insPrice = db.prepare(`INSERT INTO pricing_rules VALUES (?, ?, ?, ?)`);
    for (const t of APPLIANCE_TYPES) {
      const svcs: Array<[string, number]> = [
        ['Inspection Visit', t.baseVisitPriceInr],
        ['General Maintenance', t.baseServicePriceInr],
        ['Part / Gas Repair', t.baseRepairPriceInr],
        ['Installation / Uninstall', t.baseInstallPriceInr || t.baseVisitPriceInr],
      ];
      svcs.forEach(([svc, price], i) => insPrice.run(`PRC-${t.typeId}-${i + 1}`, t.name, svc, price));
    }

    // ------------------------------------------------------------------ models (1,000+)
    const insModel = db.prepare(`INSERT INTO models VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const models: Array<{ brand: string; type: string; model: string; mrp: number; year: number }> = [];
    const modelSet = new Set<string>();
    let modelSeq = 1;
    const addModel = (brand: string, type: string, model: string, mrp: number, year: number, series: string) => {
      if (modelSet.has(model)) return;
      const td = typeByName.get(type);
      if (!td) return;
      modelSet.add(model);
      const sticker = `${brand.toUpperCase()} | MODEL: ${model} | S/N: ${brandCode(brand).slice(0, 2)}${String(year).slice(2)}IN${randInt(100000, 999999)} | MFG ${year}-${String(randInt(1, 12)).padStart(2, '0')} | 230V~ 50Hz`;
      insModel.run(`MOD-${String(modelSeq++).padStart(4, '0')}`, brand, type, model, series, sticker, year, mrp, JSON.stringify(td.parts.map((p) => p.code)));
      models.push({ brand, type, model, mrp, year });
    };
    // Iconic demo models used by personas and the pitch deck
    const iconic: Array<[string, string, string, number, number]> = [
      ['Daikin', 'Air Conditioner (Split)', 'FTKM50TV16U', 44500, 2024],
      ['TP-Link', 'Wi-Fi Router', 'ARCHER-C6-V4', 2999, 2024],
      ['LG', 'Washing Machine (Top & Front Load)', 'FHM1207SDM', 32990, 2021],
      ['Havells', 'Geyser', 'MONZA-EC-25L', 11490, 2023],
      ['Samsung', 'Refrigerator (Single & Double Door)', 'RT28C3032S8', 28900, 2023],
      ['Sony', 'Television', 'KD-55X74L', 58900, 2023],
      ['HP', 'Printer', 'SMART-TANK-580', 15499, 2022],
      ['Dell', 'Laptop', 'INSPIRON-5430', 68500, 2023],
      ['boAt', 'TWS Earbuds', 'AIRDOPES-141', 1499, 2024],
      ['Kent', 'Water Purifier (RO)', 'GRAND-PLUS-RO', 18500, 2022],
      ['Voltas', 'Window AC', '183-VECTRA-ELITE', 31990, 2020],
      ['Xiaomi', 'Mobile Phone', 'REDMI-NOTE-13-PRO', 24999, 2024],
      ['Sony', 'Gaming Console', 'PS5-SLIM-CFI2008', 54990, 2024],
      ['Atomberg', 'Ceiling Fan', 'RENESA-PLUS-1200', 4199, 2023],
      ['Bosch', 'Dishwasher', 'SMS66GI01I', 52990, 2022],
      ['Apple', 'Mobile Phone', 'IPHONE-15-128', 79900, 2023],
      ['Canon', 'Printer', 'PIXMA-G3770', 16995, 2021],
      ['Blue Star', 'Air Conditioner (Split)', 'IC518DNU', 41990, 2022],
      ['Prestige', 'Induction Cooktop', 'PIC-20-V3', 2799, 2023],
      ['Philips', 'Air Fryer', 'HD9252-90', 7995, 2024],
      ['Yale', 'Smart Door Lock', 'YDME-100-NXT', 21990, 2024],
      ['Epson', 'Projector', 'EH-TW750', 79990, 2023],
      ['Dell', 'Mouse', 'MS3320W', 1599, 2024],
      ['Dell', 'Mouse', 'MS116-OPTICAL', 499, 2024],
      ['Logitech', 'Mouse', 'MX-MASTER-3S', 9495, 2023],
      ['Logitech', 'Keyboard', 'MX-KEYS-S', 11495, 2024],
      ['Keychron', 'Keyboard', 'K2-PRO-RGB', 9999, 2024],
      ['Dell', 'Monitor', 'S2722QC-4K', 34999, 2023],
      ['Logitech', 'Webcam', 'BRIO-4K-PRO', 17995, 2023],
      ['Nothing', 'TWS Earbuds', 'EAR-2-ANC', 9999, 2024],
      ['DeLonghi', 'Espresso Machine', 'DEDICA-EC685', 22990, 2023],
      ['Ultrahuman', 'Smart Ring', 'RING-AIR-GEN2', 28499, 2024],
      ['Meta', 'VR Headset', 'QUEST-3-128', 49990, 2024],
    ];
    for (const [b, t, m, mrp, y] of iconic) addModel(b, t, m, mrp, y, 'Flagship');
    const SERIES = ['Pro', 'Neo', 'Smart', 'Eco', 'Max', 'Plus', 'Lite', 'Ultra', 'Prime', 'Air'];
    for (const b of ALL_BRANDS) {
      for (const type of b.types) {
        const td = typeByName.get(type);
        if (!td) continue;
        const count = (b.mult >= 1.1 ? 3 : 2) * SEED_SCALE;
        for (let k = 0; k < count; k++) {
          const series = SERIES[(k * 3 + b.name.length + td.typeId.length) % SERIES.length];
          const model = `${brandCode(b.name).slice(0, 3)}-${td.typeId.slice(4)}${series.slice(0, 1)}${randInt(100, 999)}${k === 0 ? 'X' : k === 1 ? 'S' : 'Z'}`;
          const mrp = Math.round((td.baseRepairPriceInr * (8 + k * 4) + randInt(1500, 18000)) * b.mult / 10) * 10;
          addModel(b.name, type, model, mrp, randInt(2019, 2025), series);
        }
      }
    }

    // ------------------------------------------------------------------ parts inventory (one SKU per brand x type x part)
    const insPart = db.prepare(`INSERT INTO parts_inventory VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const skuIndex = new Map<string, string>(); // `${brand}|${type}|${partCode}` -> sku
    let skuSeq = 1;
    const forcedStock: Record<string, number> = {
      'Daikin|AC-THERMISTOR': 14,
      'Daikin|AC-PCB-INDOOR': 0,
      'LG|WM-DRAIN-PUMP': 2,
    };
    for (const b of ALL_BRANDS) {
      for (const type of b.types) {
        const td = typeByName.get(type);
        if (!td) continue;
        const compat = models.filter((m) => m.brand === b.name && m.type === type).map((m) => m.model).slice(0, 4);
        for (const p of td.parts) {
          const sku = `SKU-${String(skuSeq++).padStart(5, '0')}`;
          const threshold = randInt(3, 6);
          const forced = forcedStock[`${b.name}|${p.code}`];
          let qty: number;
          if (forced !== undefined) qty = forced;
          else {
            const r = rand();
            qty = r < 0.12 ? 0 : r < 0.3 ? randInt(1, threshold) : randInt(threshold + 2, 48);
          }
          const status = qty === 0 ? 'NEEDS_ORDER' : qty <= threshold ? 'LOW_STOCK' : 'IN_STOCK';
          const city = CITIES[(skuSeq + b.name.length) % CITIES.length].city;
          insPart.run(
            sku, p.code, `${b.name} ${p.name}`, b.name, type, JSON.stringify(compat.length ? compat : [`${brandCode(b.name)}-ALL`]),
            Math.round(p.basePrice * b.mult), qty, threshold, city, SUPPLIERS[skuSeq % SUPPLIERS.length], randInt(2, 7), status,
            status === 'NEEDS_ORDER' && chance(0.4) ? 10 : 0, offsetIstIso(-randInt(1440, 1440 * 40))
          );
          skuIndex.set(`${b.name}|${type}|${p.code}`, sku);
        }
      }
    }
    // Generic FixNexus multi-brand spares (for unknown brands)
    for (const td of APPLIANCE_TYPES) {
      for (const p of td.parts) {
        const sku = `SKU-${String(skuSeq++).padStart(5, '0')}`;
        insPart.run(sku, p.code, `FixNexus Universal ${p.name}`, 'FixNexus Universal', td.name, '["MULTI-BRAND"]', Math.round(p.basePrice * 0.85), randInt(6, 30), 4, CITIES[skuSeq % CITIES.length].city, 'FixNexus Central Hub', 3, 'IN_STOCK', 0, offsetIstIso(-randInt(1440, 1440 * 20)));
        skuIndex.set(`FixNexus Universal|${td.name}|${p.code}`, sku);
      }
    }

    // Give each spare a second independent stock record in another service hub.
    // This doubles inventory choice without changing the compatible part codes.
    const seededParts = db.prepare('SELECT * FROM parts_inventory ORDER BY sku').all() as Array<Record<string, unknown>>;
    for (const row of seededParts) {
      const sku = `SKU-${String(skuSeq++).padStart(5, '0')}`;
      const city = CITIES[(skuSeq + String(row.brand).length + 5) % CITIES.length].city;
      const qty = randInt(0, 48);
      const threshold = Number(row.reorder_threshold);
      const status = qty === 0 ? 'NEEDS_ORDER' : qty <= threshold ? 'LOW_STOCK' : 'IN_STOCK';
      insPart.run(sku, String(row.part_code), `${row.part_name} · ${city} hub`, String(row.brand), String(row.appliance_type), String(row.compatible_models_json),
        Number(row.unit_price_inr), qty, threshold, city, SUPPLIERS[skuSeq % SUPPLIERS.length], randInt(2, 7), status,
        status === 'NEEDS_ORDER' && chance(0.4) ? 10 : 0, offsetIstIso(-randInt(1440, 1440 * 40)));
    }

    // ------------------------------------------------------------------ manuals, chunks, error codes, warranty policies (brand-specific)
    const insManual = db.prepare(`INSERT INTO manuals VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insChunk = db.prepare(`INSERT INTO manual_chunks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insErr = db.prepare(`INSERT INTO error_codes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insPolicy = db.prepare(`INSERT INTO warranty_policies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    let chunkSeq = 1;
    let errSeq = 1;
    const chunk = (docId: string, brand: string, type: string, kind: 'DEVICE' | 'APPLICATION', page: number, clause: string, section: string, title: string, content: string, tags: string) => {
      const values = [brand, type, kind, page, clause, section, title, `${content} ${SYNTHETIC}`, tags.toLowerCase(), SYNTHETIC] as const;
      insChunk.run(`CHK-${String(chunkSeq++).padStart(5, '0')}`, docId, ...values);
      insChunk.run(`CHK-${String(chunkSeq++).padStart(5, '0')}`, `${docId}-FIELD-2026`, ...values);
    };

    const GENERIC_CODES = [
      { code: 'PWR-DEAD', symptom: 'No power LED and no response when switched on', meaning: 'Supply issue, blown fuse or standby rail failure', selfFixable: true, safetyCritical: false, steps: ['Test another appliance in the same socket to confirm power.', 'Check the plug, cord and any stabiliser or extension board for loose contacts.', 'Switch off for 2 minutes and plug directly into the wall socket.'] },
      { code: 'APP-OFFLINE', symptom: 'Companion app shows device offline or cannot pair', meaning: '2.4 GHz Wi-Fi mismatch, phone permissions or stale pairing token', selfFixable: true, safetyCritical: false, steps: ['Connect the phone to the same 2.4 GHz Wi-Fi the device uses.', 'Allow Location and Nearby Devices permissions for the app.', 'Hold the device Wi-Fi/Reset button for 5 seconds until the LED blinks fast, then re-pair in the app.'] },
      { code: 'EARTH-TRIP', symptom: 'Trips the home MCB/RCCB or gives a mild shock on the body', meaning: 'Insulation breakdown or moisture ingress', selfFixable: false, safetyCritical: true, steps: [] },
    ];

    for (const b of ALL_BRANDS) {
      const bc = brandCode(b.name);
      for (const type of b.types) {
        const td = typeByName.get(type);
        if (!td) continue;
        const docId = `${bc}-${td.typeId.replace('APP-', 'T')}-MAN-2025`;
        const appDocId = `${bc}-${td.typeId.replace('APP-', 'T')}-APP-2025`;
        insManual.run(docId, b.name, type, 'DEVICE', `${b.name} ${type} Service & User Manual`, `v${randInt(2, 6)}.${randInt(0, 9)}`, 24 + randInt(0, 30), offsetIstDate(-randInt(30, 400)));
        insManual.run(appDocId, b.name, type, 'APPLICATION', `${b.name} ${td.appName} Guide`, `v${randInt(1, 4)}.${randInt(0, 9)}`, 8 + randInt(0, 8), offsetIstDate(-randInt(10, 200)));
        insManual.run(`${docId}-FIELD-2026`, b.name, type, 'DEVICE', `${b.name} ${type} Field Diagnostics & Repair Guide`, 'v1.0', 24 + randInt(0, 30), offsetIstDate(-randInt(0, 45)));
        insManual.run(`${appDocId}-FIELD-2026`, b.name, type, 'APPLICATION', `${b.name} ${td.appName} Extended Digital Guide`, 'v1.0', 8 + randInt(0, 8), offsetIstDate(-randInt(0, 45)));

        chunk(docId, b.name, type, 'DEVICE', 3, '1.1', 'Safety', `${b.name} ${type}: electrical and thermal safety`,
          `Before opening any cover on the ${b.name} ${type}, switch off the wall MCB. If there is a burning smell, sparks, smoke, gas/refrigerant hiss, water near live parts or any shock, stop all self-help steps, isolate power from a safe distance and contact a certified technician.`,
          `${b.name} ${type} safety burning sparks smoke shock gas mcb`);
        chunk(docId, b.name, type, 'DEVICE', 5, '2.3', 'Installation & care', `${b.name} ${type}: placement, voltage and care`,
          `Operate on a grounded 230 V, 50 Hz supply with at least 15 cm ventilation clearance. Preventive maintenance every ${SERVICE_INTERVAL[type] || 12} months keeps the ${b.name} warranty valid; keep the invoice for claims.`,
          `${b.name} ${type} installation ventilation voltage maintenance care`);
        chunk(docId, b.name, type, 'DEVICE', 7, '3.2', 'Warranty', `${b.name} ${type}: what the warranty covers`,
          `${b.name} covers manufacturing defects in the ${type} for the standard warranty period from the invoice date. Physical damage, liquid damage, voltage surges without a stabiliser and unauthorised repairs are excluded. Onsite visits are free while in warranty.`,
          `${b.name} ${type} warranty coverage exclusions invoice claim`);
        chunk(appDocId, b.name, type, 'APPLICATION', 2, 'A.1', 'App pairing', `${td.appName} (${b.name}): pairing and offline fixes`,
          `To pair the ${b.name} ${type} with ${td.appName}, enable Bluetooth and location, join 2.4 GHz Wi-Fi, then hold the reset/Wi-Fi key for 5 seconds. If the app shows offline, restart the router, update the app and re-add the device.`,
          `${b.name} ${type} app pairing offline wifi bluetooth firmware ${td.appName}`);
        chunk(appDocId, b.name, type, 'APPLICATION', 4, 'A.3', 'Firmware', `${td.appName} (${b.name}): firmware updates and account`,
          `Firmware updates run from ${td.appName} > Device > Update. Keep the device powered and within strong Wi-Fi range during updates. Login loops are fixed by clearing app cache and signing in again.`,
          `${b.name} ${type} firmware update ota login account cache ${td.appName}`);

        // Brand-specific error codes (type codes + generic codes)
        const allCodes = [...td.errorCodes.map((e) => ({ ...e })), ...GENERIC_CODES.map((g) => ({ ...g, partCode: td.parts[0].code }))];
        allCodes.forEach((e, idx) => {
          const page = 12 + idx * 2;
          const clause = `6.${idx + 1}`;
          const sku = skuIndex.get(`${b.name}|${type}|${e.partCode}`) || skuIndex.get(`FixNexus Universal|${type}|${e.partCode}`) || 'N/A';
          const tat = e.safetyCritical ? CONFIG.HIGH_PRIORITY_TAT_HOURS : e.selfFixable ? 24 : CONFIG.STANDARD_TAT_HOURS;
          const sop = { tools: ['Multimeter', 'Insulated screwdriver set'], checks: [`Verify ${e.code} on display/LED`, 'Check supply voltage'], safety: e.safetyCritical ? 'Isolate power, PPE mandatory' : 'Standard ESD care' };
          insErr.run(`ERR-${String(errSeq++).padStart(5, '0')}`, type, b.name, e.code, e.symptom, e.meaning, e.partCode, sku, e.selfFixable ? 1 : 0, e.safetyCritical ? 1 : 0, td.avgRepairMins + randInt(-10, 20), tat, docId, page, clause, JSON.stringify(e.steps), JSON.stringify(sop));
          insErr.run(`ERR-${String(errSeq++).padStart(5, '0')}`, type, b.name, e.code, e.symptom, e.meaning, e.partCode, sku, e.selfFixable ? 1 : 0, e.safetyCritical ? 1 : 0, td.avgRepairMins + randInt(-10, 20), tat, `${docId}-FIELD-2026`, page, clause, JSON.stringify(e.steps), JSON.stringify(sop));
          chunk(docId, b.name, type, 'DEVICE', page, clause, 'Error codes', `${b.name} ${type} error ${e.code}`,
            `Code ${e.code}: ${e.symptom}. Meaning: ${e.meaning}. ${e.safetyCritical ? 'SAFETY: isolate power and call a technician, no self-repair.' : e.selfFixable ? `Customer self-help: ${e.steps.join(' ')}` : 'Requires a technician visit; probable part ' + e.partCode + '.'}`,
            `${b.name} ${type} ${e.code} ${e.symptom} ${e.meaning}`);
        });

        const stdMonths = type.includes('Air Conditioner') || type === 'Window AC' ? 12 : ['Mobile Phone', 'TWS Earbuds', 'Smartwatch', 'Fitness Band', 'Power Bank', 'Hair Dryer & Trimmer'].includes(type) ? 12 : 24;
        insPolicy.run(`POL-${bc}-${td.typeId}`, b.name, type, stdMonths, 24, JSON.stringify(['Manufacturing defects', 'Electrical components', 'Free onsite visits']), JSON.stringify(['Physical / liquid damage', 'Voltage surge without stabiliser', 'Consumables (filters, batteries)', 'Unauthorised repair']), 'Valid invoice or registered serial number', 1, 0, 30, `W-${bc}-${td.typeId.slice(4)}.1`);
      }
    }
    insPolicy.run('GLOBAL-FIXNEXUS', 'ALL', 'ALL', 0, 0, '["FixNexus 30-day repair guarantee"]', '["Pre-existing damage"]', 'FixNexus job card', 0, 299, 30, 'FNX-POL-1.0');
    for (const td of APPLIANCE_TYPES) {
      // generic FixNexus manual so unknown brands still get cited guidance
      const docId = `FNX-${td.typeId.replace('APP-', 'T')}-UNIVERSAL-2025`;
      insManual.run(docId, 'FixNexus Universal', td.name, 'DEVICE', `FixNexus Multi-brand ${td.name} Field Guide`, 'v1.0', 20, offsetIstDate(-60));
      insManual.run(`${docId}-FIELD-2026`, 'FixNexus Universal', td.name, 'DEVICE', `FixNexus Multi-brand ${td.name} Diagnostic Playbook`, 'v1.0', 20, offsetIstDate(-15));
      td.errorCodes.forEach((e, idx) => {
        const usku = skuIndex.get(`FixNexus Universal|${td.name}|${e.partCode}`) || 'N/A';
        const tat = e.safetyCritical ? CONFIG.HIGH_PRIORITY_TAT_HOURS : e.selfFixable ? 24 : CONFIG.STANDARD_TAT_HOURS;
        insErr.run(`ERR-${String(errSeq++).padStart(5, '0')}`, td.name, 'FixNexus Universal', e.code, e.symptom, e.meaning, e.partCode, usku, e.selfFixable ? 1 : 0, e.safetyCritical ? 1 : 0, td.avgRepairMins, tat, docId, 10 + idx, `U${idx + 1}`, JSON.stringify(e.steps), '{}');
        insErr.run(`ERR-${String(errSeq++).padStart(5, '0')}`, td.name, 'FixNexus Universal', e.code, e.symptom, e.meaning, e.partCode, usku, e.selfFixable ? 1 : 0, e.safetyCritical ? 1 : 0, td.avgRepairMins, tat, `${docId}-FIELD-2026`, 10 + idx, `U${idx + 1}`, JSON.stringify(e.steps), '{}');
        chunk(docId, 'FixNexus Universal', td.name, 'DEVICE', 10 + idx, `U${idx + 1}`, 'Multi-brand faults', `${td.name}: ${e.symptom}`,
          `Common multi-brand fault: ${e.symptom}. Likely cause: ${e.meaning}. ${e.safetyCritical ? 'Isolate power and escalate.' : e.selfFixable ? e.steps.join(' ') : 'Technician visit required.'}`, `${td.name} ${e.code} ${e.symptom} universal multi-brand`);
      });
    }

    // ------------------------------------------------------------------ staff
    const insStaff = db.prepare(`INSERT INTO staff_users VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const s of STAFF) {
      const { hash, salt } = hashPassword(s.password);
      insStaff.run(s.staffId, s.username, s.displayName, s.role, hash, salt, JSON.stringify(s.languages), now);
    }

    // ------------------------------------------------------------------ customers (14 login personas + 586 synthetic)
    const insCust = db.prepare(`INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const customers: Array<{ id: string; name: string; city: (typeof CITIES)[number]; lat: number; lng: number; lang: string; phone: string; persona: boolean }> = [];
    PERSONAS.forEach((p, i) => {
      const city = CITIES.find((c) => c.city === p.city)!;
      const { hash, salt } = hashPassword(p.password);
      const lat = city.lat + (rand() - 0.5) * 0.05;
      const lng = city.lng + (rand() - 0.5) * 0.05;
      const phone = `+91 9${randInt(1, 9)}XXX-XX${randInt(100, 999)}`;
      insCust.run(p.customerId, p.name, p.username, hash, salt, `${p.username}@fixnexus.demo`, phone, p.city, `${city.pincodePrefix}${String(randInt(1, 99)).padStart(2, '0')}`, p.address, lat, lng, p.language, AVATAR_COLORS[i % AVATAR_COLORS.length], p.plan, 1, p.tagline, offsetIstDate(-randInt(120, 900)));
      customers.push({ id: p.customerId, name: p.name, city, lat, lng, lang: p.language, phone, persona: true });
    });
      for (let i = customers.length + 1; i <= 600 * SEED_SCALE; i++) {
      const city = CITIES[i % CITIES.length];
      const lang = pick(city.langs);
      const firsts = FIRST_NAMES[lang] || FIRST_NAMES.Hindi;
      const lasts = LAST_NAMES[lang] || LAST_NAMES.Hindi;
      const name = `${pick(firsts)} ${pick(lasts)}`;
      const lat = city.lat + (rand() - 0.5) * 0.12;
      const lng = city.lng + (rand() - 0.5) * 0.12;
      const id = `CUST-${String(i).padStart(4, '0')}`;
      const phone = `+91 9${randInt(1, 9)}XXX-XX${randInt(100, 999)}`;
      const plan = chance(0.12) ? 'CARE_PLUS' : chance(0.04) ? 'CARE_MAX' : 'FREE';
      insCust.run(id, name, null, null, null, `${name.toLowerCase().replace(/[^a-z]/g, '.')}${i}@mail.demo`, phone, city.city, `${city.pincodePrefix}${String(randInt(1, 99)).padStart(2, '0')}`, `${randInt(1, 400)}, Sector ${randInt(1, 40)}, ${city.city}`, lat, lng, lang, pick(AVATAR_COLORS), plan, 0, null, offsetIstDate(-randInt(30, 1500)));
      customers.push({ id, name, city, lat, lng, lang, phone, persona: false });
    }

    // ------------------------------------------------------------------ orders (wallet)
    const insOrder = db.prepare(`INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const orders: Array<{ id: string; customerId: string; brand: string; type: string; model: string; serial: string; purchaseDate: string; price: number; warrantyEnd: string }> = [];
    let orderSeq = 1;
    const serialSet = new Set<string>();
    const addOrder = (cust: (typeof customers)[number], brand: string, type: string, model: string, opts: { serial?: string; purchaseDaysAgo?: number; warrantyEndOffsetDays?: number; nickname?: string; room?: string; usage?: 'LIGHT' | 'MODERATE' | 'HEAVY'; lastServiceDaysAgo?: number | null; extended?: { endOffsetDays: number; provider: string } | null; price?: number } = {}) => {
      const td = typeByName.get(type);
      if (!td) return;
      if (model === 'AUTO') model = models.find((x) => x.brand === brand && x.type === type)?.model || `${brandCode(brand)}-GEN`;
      const daysAgo = opts.purchaseDaysAgo ?? randInt(40, 365 * 7);
      const purchaseDate = offsetIstDate(-daysAgo);
      const stdMonths = type.includes('Air Conditioner') || type === 'Window AC' ? 12 : 24;
      const warrantyEnd = opts.warrantyEndOffsetDays !== undefined ? offsetIstDate(opts.warrantyEndOffsetDays) : (() => {
        const d = new Date(purchaseDate + 'T00:00:00+05:30');
        d.setMonth(d.getMonth() + stdMonths);
        return d.toISOString().slice(0, 10);
      })();
      let serial = opts.serial || `${brandCode(brand).slice(0, 2)}${purchaseDate.slice(2, 4)}IN${randInt(100000, 999999)}`;
      while (serialSet.has(serial)) serial = `${brandCode(brand).slice(0, 2)}${purchaseDate.slice(2, 4)}IN${randInt(100000, 999999)}`;
      serialSet.add(serial);
      const m = models.find((x) => x.model === model);
      const price = opts.price ?? m?.mrp ?? 10000;
      const usage = opts.usage ?? pick(['LIGHT', 'MODERATE', 'MODERATE', 'HEAVY'] as const);
      const lastService = opts.lastServiceDaysAgo === null ? null : opts.lastServiceDaysAgo !== undefined ? offsetIstDate(-opts.lastServiceDaysAgo) : chance(0.6) ? offsetIstDate(-randInt(20, Math.min(daysAgo, 600))) : null;
      const ext = opts.extended ? offsetIstDate(opts.extended.endOffsetDays) : null;
      const health = computeHealth({
        purchaseDate, expectedLifespanYears: td.expectedLifespanYears, warrantyEndDate: warrantyEnd, extendedWarrantyEndDate: ext,
        lastServiceDate: lastService, serviceIntervalMonths: SERVICE_INTERVAL[type] || 12, usageLevel: usage, repairsLast12Months: 0, openTickets: 0,
      }).score;
      const id = `ORD-${String(orderSeq++).padStart(5, '0')}`;
      insOrder.run(id, cust.id, type, brand, model, serial, opts.nickname || `${brand} ${type.split(' (')[0]}`, opts.room || pick(ROOMS), purchaseDate, `INV-${purchaseDate.slice(0, 4)}-${randInt(10000, 99999)}`, price, pick(SELLERS), warrantyEnd, ext, opts.extended?.provider ?? null, lastService, usage, health, 'ORDER_HISTORY');
      orders.push({ id, customerId: cust.id, brand, type, model, serial, purchaseDate, price, warrantyEnd });
    };

    for (const p of PERSONAS) {
      const cust = customers.find((c) => c.id === p.customerId)!;
      for (const d of p.devices) {
        addOrder(cust, d.brand, d.type, d.model, {
          serial: d.serial, purchaseDaysAgo: d.purchaseDaysAgo, warrantyEndOffsetDays: d.warrantyEndOffsetDays, nickname: d.nickname, room: d.room,
          usage: d.usage, lastServiceDaysAgo: d.lastServiceDaysAgo, extended: d.extended ?? null,
        });
      }
    }
    for (const c of customers.filter((x) => !x.persona)) {
      const n = randInt(1, 5);
      for (let k = 0; k < n; k++) {
        const m = pick(models);
        addOrder(c, m.brand, m.type, m.model, { extended: chance(0.08) ? { endOffsetDays: randInt(30, 700), provider: pick(['SureShield Protect', 'CoverKart Care', 'HomeGuard Plus']) } : null });
      }
    }

    // ------------------------------------------------------------------ technicians (75 per city) + slots
    const insTech = db.prepare(`INSERT INTO technicians VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insSlot = db.prepare(`INSERT INTO tech_slots VALUES (?, ?, ?, ?, ?, NULL, NULL)`);
    const techs: Array<{ id: string; name: string; city: string; provider: string; brand: string | null; lat: number; lng: number; langs: string[]; skills: string[]; rating: number }> = [];
    let techSeq = 1;
    const topBrands = ALL_BRANDS.filter((b) => b.mult >= 0.95).map((b) => b.name);
    const baseBrandNames = ALL_BRANDS.slice(0, 25).map((b) => b.name);
    for (const city of CITIES) {
      // 50 FixNexus multi-brand techs + one authorised tech for each of the 25 core brands + 12 more authorised partners
      const extraAuth = Array.from({ length: 12 }, () => pick(topBrands.filter((b) => !baseBrandNames.includes(b))));
      const authBrands = [...baseBrandNames, ...extraAuth];
      const scaledAuthBrands = [...authBrands, ...baseBrandNames, ...extraAuth];
      for (let k = 0; k < 100 + scaledAuthBrands.length; k++) {
        const provider = k < 100 ? 'FIXNEXUS' : 'AUTHORISED';
        const lang = pick(city.langs);
        const name = `${pick(FIRST_NAMES[lang] || FIRST_NAMES.Hindi)} ${pick(LAST_NAMES[lang] || LAST_NAMES.Hindi)}`;
        const brandAuth = provider === 'AUTHORISED' ? scaledAuthBrands[k - 100] : null;
        const brandTypes = brandAuth ? ALL_BRANDS.find((b) => b.name === brandAuth)?.types || [] : [];
        const skills = provider === 'FIXNEXUS'
          ? Array.from(new Set(Array.from({ length: randInt(5, 10) }, () => pick(APPLIANCE_TYPES).name)))
          : brandTypes;
        const langs = Array.from(new Set([lang, ...(chance(0.7) ? ['Hindi'] : []), ...(chance(0.6) ? ['English'] : []), pick(city.langs)]));
        const id = `TECH-${String(techSeq++).padStart(4, '0')}`;
        const lat = city.lat + (rand() - 0.5) * 0.1;
        const lng = city.lng + (rand() - 0.5) * 0.1;
        const rating = Number((3.9 + rand() * 1.1).toFixed(2));
        insTech.run(id, name, provider, brandAuth, city.city, `${city.pincodePrefix}${String(randInt(1, 99)).padStart(2, '0')}`, lat, lng, JSON.stringify(skills), JSON.stringify(langs), rating, randInt(1, 15), randInt(40, 2400), `+91 8${randInt(1, 9)}XXX-XX${randInt(100, 999)}`, randInt(0, 4), chance(0.04) ? 'ON_LEAVE' : 'ACTIVE');
        techs.push({ id, name, city: city.city, provider, brand: brandAuth, lat, lng, langs, skills, rating });
        for (let day = 0; day < 10; day++) {
          const date = offsetIstDate(day);
          SLOT_WINDOWS.forEach((w) => insSlot.run(`SLT-${id.slice(5)}-${date.replace(/-/g, '')}-${w.slice(0, 2)}`, id, date, w, chance(0.22) ? 'BOOKED' : 'AVAILABLE'));
        }
      }
    }

    // ------------------------------------------------------------------ historical tickets with events
    const insTicket = db.prepare(`INSERT INTO tickets (ticket_id, session_id, customer_id, customer_name, customer_city, customer_phone, order_id, appliance_type, brand, model_number, serial_number, error_code, issue_summary, channel, priority, triage_decision, rule_triggered, warranty_status, warranty_clause, manual_citation, provider_type, tech_id, tech_name, assignment_reason, distance_km, slot_date, slot_window, customer_language, tech_language, tech_brief_translated, authorised_price_inr, final_price_inr, saving_inr, probable_sku, part_name, part_stock_status, part_stock_qty, tat_hours, est_repair_mins, tat_deadline, est_resolution_at, otp_code, status, assigned_agent, resolution_notes, rating, feedback, evidence_photos_json, resolved_at, created_at, updated_at) VALUES (${Array(51).fill('?').join(',')})`);
    const insEvent = db.prepare(`INSERT INTO ticket_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const errStmt = db.prepare(`SELECT * FROM error_codes WHERE brand = ? AND appliance_type = ? AND safety_critical = ? ORDER BY error_id`);
    const partStmt = db.prepare(`SELECT * FROM parts_inventory WHERE sku = ?`);
    const priceStmt = db.prepare(`SELECT base_price_inr FROM pricing_rules WHERE appliance_type = ? AND service_type = 'Part / Gas Repair'`);
    let ticketSeq = 1001;
    let eventSeq = 1;
    const flowFor = (final: TicketStatus): TicketStatus[] => {
      const base: TicketStatus[] = ['BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];
      if (final === 'CANCELLED') return ['BOOKED', 'ASSIGNED', 'CANCELLED'];
      if (final === 'ESCALATED') return ['BOOKED', 'ESCALATED'];
      if (final === 'AWAITING_PARTS') return ['BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS', 'AWAITING_PARTS'];
      return base.slice(0, base.indexOf(final) + 1);
    };
    const statusNotes: Record<string, string> = {
      BOOKED: 'Ticket booked after spoken read-back and customer confirmation.',
      ASSIGNED: 'Technician auto-assigned by distance, skill, language and rating.',
      ON_THE_WAY: 'Technician is on the way. Share OTP only on arrival.',
      IN_PROGRESS: 'Technician verified OTP and started the repair.',
      AWAITING_PARTS: 'Spare part ordered from the warehouse; revisit will be scheduled.',
      RESOLVED: 'Repair completed and tested with the customer.',
      CLOSED: 'Ticket closed after customer feedback.',
      CANCELLED: 'Cancelled at customer request.',
      ESCALATED: 'Escalated to the human support team for safety review.',
    };
    const targets: TicketStatus[] = [];
    for (let i = 0; i < 480 * SEED_SCALE; i++) {
      const r = rand();
      targets.push(r < 0.42 ? 'CLOSED' : r < 0.55 ? 'RESOLVED' : r < 0.64 ? 'ASSIGNED' : r < 0.7 ? 'ON_THE_WAY' : r < 0.76 ? 'IN_PROGRESS' : r < 0.82 ? 'AWAITING_PARTS' : r < 0.87 ? 'BOOKED' : r < 0.93 ? 'CANCELLED' : 'ESCALATED');
    }
    const personaTicketPlan: Array<[string, TicketStatus, number]> = [
      ['CUST-001', 'ON_THE_WAY', 4], ['CUST-001', 'CLOSED', 2], ['CUST-001', 'RESOLVED', 3], ['CUST-002', 'IN_PROGRESS', 0], ['CUST-003', 'AWAITING_PARTS', 1],
      ['CUST-004', 'CLOSED', 0], ['CUST-005', 'ASSIGNED', 0], ['CUST-006', 'CLOSED', 1], ['CUST-007', 'BOOKED', 0], ['CUST-008', 'RESOLVED', 0],
    ];
    const ticketPlans: Array<{ order: (typeof orders)[number]; status: TicketStatus; daysAgo: number }> = [];
    for (let copy = 0; copy < SEED_SCALE; copy++) {
      for (const [cid, st, idx] of personaTicketPlan) {
        const ords = orders.filter((o) => o.customerId === cid);
        if (ords[idx]) ticketPlans.push({ order: ords[idx], status: st, daysAgo: st === 'CLOSED' || st === 'RESOLVED' ? randInt(20, 200) : randInt(0, 2) });
      }
    }
    const personaIds = new Set(PERSONAS.map((p) => p.customerId));
    const nonPersonaOrders = orders.filter((x) => !personaIds.has(x.customerId));
    targets.forEach((st) => {
      const o = pick(nonPersonaOrders);
      ticketPlans.push({ order: o, status: st, daysAgo: ['CLOSED', 'RESOLVED', 'CANCELLED'].includes(st) ? (chance(0.6) ? randInt(1, 13) : randInt(14, 150)) : randInt(1, 3) });
    });

    for (const plan of ticketPlans) {
      const o = plan.order;
      const cust = customers.find((c) => c.id === o.customerId)!;
      const errRows = errStmt.all(o.brand, o.type, plan.status === 'ESCALATED' || chance(0.03) ? 1 : 0) as Array<Record<string, unknown>>;
      const err = errRows.length ? pick(errRows) : undefined;
      if (!err) continue;
      const ticketId = `TKT-${ticketSeq++}`;
      const openFresh = ['BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS'].includes(plan.status) || (plan.status === 'ESCALATED' && chance(0.6));
      const createdMs = openFresh ? Date.now() - randInt(15, 60 * 60) * 60000 : Date.now() - plan.daysAgo * 86400000 - randInt(0, 10) * 3600000;
      // SLA counts from the booked visit: upcoming visits are mostly on track, in-flight ones are close to their deadline.
      const deadlineMs = openFresh ? Date.now() + (['BOOKED', 'ASSIGNED'].includes(plan.status) ? randInt(60, 2000) : randInt(-90, 480)) * 60000 : 0;
      const slack = openFresh ? Math.max(0, deadlineMs - createdMs - Number(err.tat_hours) * 3600000) : 0;
      const created = toIstIso(new Date(createdMs));
      const inWarranty = o.warrantyEnd >= created.slice(0, 10);
      const safety = Number(err.safety_critical) === 1;
      const status: TicketStatus = safety && !['CLOSED', 'RESOLVED'].includes(plan.status) ? 'ESCALATED' : plan.status;
      const cityTechs = techs.filter((t) => t.city === cust.city.city);
      const authorised = cityTechs.filter((t) => t.provider === 'AUTHORISED' && t.brand === o.brand);
      const provider = authorised.length && (inWarranty || chance(0.3)) ? 'AUTHORISED' : 'FIXNEXUS';
      const pool = provider === 'AUTHORISED' ? authorised : cityTechs.filter((t) => t.provider === 'FIXNEXUS');
      const tech = pick(pool.length ? pool : cityTechs);
      const dist = Number((Math.hypot(tech.lat - cust.lat, tech.lng - cust.lng) * 111).toFixed(1));
      const base = Math.round(((priceStmt.get(o.type) as { base_price_inr: number } | undefined)?.base_price_inr || 1500) * (brandMult.get(o.brand) || 1));
      const fx = Math.round(base * CONFIG.FIXNEXUS_DISCOUNT_MULTIPLIER);
      const authPrice = inWarranty ? 0 : base;
      const final = provider === 'AUTHORISED' ? authPrice : fx;
      const part = partStmt.get(String(err.probable_sku)) as Record<string, unknown> | undefined;
      const lang = cust.lang;
      const techLang = tech.langs.includes(lang) ? lang : tech.langs[0];
      const tat = Number(err.tat_hours);
      const flow = flowFor(status);
      const resolvedAt = ['RESOLVED', 'CLOSED'].includes(status) ? toIstIso(new Date(createdMs + (chance(0.88) ? randInt(60, Number(err.tat_hours) * 60 - 5) : randInt(Number(err.tat_hours) * 60 + 20, Number(err.tat_hours) * 60 + 600)) * 60000)) : null;
      const rating = status === 'CLOSED' ? pick([5, 5, 5, 4, 4, 4, 3, 5, 2]) : null;
      const feedback = rating ? pick(['Quick and polite technician.', 'Fixed in one visit, thank you!', 'Explained the issue in my language.', 'Arrived a little late but solved it.', 'Price was clear upfront.', 'Had to wait for the part.']) : null;
      const priority = safety ? 'P1' : inWarranty ? 'P3' : Number(err.self_fixable) ? 'P4' : 'P2';
      const channel = pick(['VOICE', 'VOICE', 'VIDEO', 'TEXT', 'FORM', 'CALLBACK']);
      const brief = `[${techLang} brief] ${o.brand} ${o.type} (${o.model}) code ${err.code}: ${err.symptom}. Carry ${part?.part_name || 'inspection kit'}.`;
      const assignedAgent = status === 'ESCALATED'
        ? (ticketSeq % 2 === 0 ? 'agent.neha' : 'agent.vikram')
        : (ticketSeq % 4 === 0 ? 'agent.neha' : ticketSeq % 4 === 1 ? 'agent.vikram' : null);
      insTicket.run(
        ticketId, null, cust.id, cust.name, cust.city.city, cust.phone, o.id, o.type, o.brand, o.model, o.serial, String(err.code), String(err.symptom), channel, priority,
        safety ? 'ESCALATE_TO_HUMAN' : 'DISPATCH', safety ? 'SAFETY_TRIGGER_RULE' : 'NON_SELFFIXABLE_FAULT', inWarranty ? 'in_warranty' : 'expired', `W-${brandCode(o.brand)}`,
        `[Manual: ${err.manual_doc_id}, p.${err.manual_page}, clause ${err.manual_clause_id}]`, provider, tech.id, tech.name,
        `Auto-assigned in ${cust.city.city}: ${dist} km away, ${tech.rating} rating, speaks ${techLang}.`, dist,
        openFresh ? offsetIstDate(['BOOKED', 'ASSIGNED'].includes(status) ? randInt(0, 1) : 0) : offsetIstDate(-plan.daysAgo), pick(SLOT_WINDOWS), lang, techLang, brief,
        base, final, provider === 'FIXNEXUS' ? base - fx : 0, part ? String(part.sku) : null, part ? String(part.part_name) : null, String(part?.stock_status || 'IN_STOCK'), Number(part?.stock_qty ?? 5),
        tat, Number(err.est_repair_mins), toIstIso(new Date(createdMs + slack + tat * 3600000)), toIstIso(new Date(createdMs + slack + (tat - 1) * 3600000)), otpFor(ticketId),
        status, assignedAgent, resolvedAt ? 'Replaced faulty part and tested for 15 minutes.' : null, rating, feedback, '[]', resolvedAt, created, resolvedAt || created
      );
      let prev: string | null = null;
      flow.forEach((st, k) => {
        const ts = toIstIso(new Date(createdMs + k * randInt(20, 180) * 60000));
        insEvent.run(`EVT-${String(eventSeq++).padStart(6, '0')}`, ticketId, 'STATUS', prev, st, k === 0 ? 'AI' : k === 1 ? 'SYSTEM' : st === 'ESCALATED' ? (assignedAgent || 'agent.neha') : 'TECHNICIAN', statusNotes[st] || st, 1, ts);
        prev = st;
      });
      if (rating) insEvent.run(`EVT-${String(eventSeq++).padStart(6, '0')}`, ticketId, 'FEEDBACK', null, null, 'CUSTOMER', `Rated ${rating}/5: ${feedback}`, 1, resolvedAt || created);
    }

    // ------------------------------------------------------------------ callbacks, support requests, handoffs
    const insCb = db.prepare(`INSERT INTO callback_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const cbReasons = ['AI could not identify my model', 'Want to discuss warranty claim', 'Technician did not arrive', 'Need help choosing extended warranty', 'Billing question on my last repair', 'App keeps logging me out', 'Prefer to talk to a person about the AC noise'];
    for (let i = 0; i < 70 * SEED_SCALE; i++) {
      const c = pick(customers);
      const st = pick(['REQUESTED', 'REQUESTED', 'SCHEDULED', 'CALLED', 'NO_ANSWER', 'CLOSED'] as const);
      const created = offsetIstIso(-randInt(10, 60 * 24 * 6));
      insCb.run(`CB-${String(2001 + i)}`, c.id, c.name, c.phone, c.city.city, c.lang, offsetIstDate(randInt(0, 3)), pick(SLOT_WINDOWS), pick(cbReasons), pick(['AI_ASSISTANT', 'SUPPORT_PAGE', 'HELPLINE_IVR']), null, null, st, st === 'REQUESTED' ? null : pick(['agent.neha', 'agent.vikram']), st === 'CALLED' ? 'Explained warranty terms; customer satisfied.' : null, created, created);
    }
    const insReq = db.prepare(`INSERT INTO support_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const reqTexts = ['Fridge making loud humming noise at night, started last week.', 'Washing machine door not opening after cycle ends.', 'Geyser water is lukewarm even after 30 minutes.', 'TV turns on but no picture, only sound.', 'Router lights blinking orange, no internet since morning.', 'Laptop battery drains in one hour.', 'AC remote not working, tried new batteries.', 'Water purifier leaking from the bottom.'];
    for (let i = 0; i < 55 * SEED_SCALE; i++) {
      const o = pick(orders);
      const c = customers.find((x) => x.id === o.customerId)!;
      const st = pick(['NEW', 'NEW', 'IN_REVIEW', 'CALLBACK_SCHEDULED', 'CONVERTED', 'CLOSED'] as const);
      const created = offsetIstIso(-randInt(10, 60 * 24 * 8));
      insReq.run(`REQ-${String(3001 + i)}`, c.id, c.name, c.city.city, o.id, o.type, o.brand, o.model, pick(['Repair', 'Installation', 'Warranty claim', 'App / software', 'Billing']), pick(['LOW', 'MEDIUM', 'MEDIUM', 'HIGH']), pick(reqTexts), c.lang, pick(['PHONE_CALL', 'WHATSAPP', 'EMAIL']), pick(SLOT_WINDOWS), '[]', st, null, st === 'NEW' ? null : 'agent.vikram', created, created);
    }
    const insHand = db.prepare(`INSERT INTO handoffs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insHandMsg = db.prepare(`INSERT INTO handoff_messages VALUES (?, ?, ?, ?, ?, ?)`);
    const handoffSeeds: Array<[number, string, 'NORMAL' | 'URGENT', 'WAITING' | 'ACTIVE' | 'RESOLVED']> = [
      [20, 'Customer insists the AC was installed wrong; wants a person.', 'NORMAL', 'WAITING'],
      [33, 'Burning smell from the microwave reported to the AI.', 'URGENT', 'WAITING'],
      [47, 'AI could not read the model sticker after 3 tries.', 'NORMAL', 'ACTIVE'],
      [58, 'Dispute about the repair price.', 'NORMAL', 'RESOLVED'],
      [81, 'Customer needs a Tamil-speaking technician for a water purifier leak.', 'NORMAL', 'WAITING'],
      [94, 'Customer reports a mild shock from a washing machine cabinet.', 'URGENT', 'ACTIVE'],
      [127, 'Warranty invoice photo is unclear; agent is helping with the claim.', 'NORMAL', 'ACTIVE'],
      [163, 'Customer wants a human to review a repeat repair visit.', 'NORMAL', 'RESOLVED'],
    ];
    handoffSeeds.forEach(([ci, reason, pr, st], i) => {
      const c = customers[ci];
      const created = offsetIstIso(-randInt(3, 90));
      const hid = `HND-${4001 + i}`;
      const hAgent = st === 'WAITING' ? null : (i % 2 === 0 ? 'agent.neha' : 'agent.vikram');
      insHand.run(hid, c.id, c.name, null, reason, c.lang, pr, st, hAgent, JSON.stringify([{ speaker: 'USER', text: reason }]), created, created);
      insHandMsg.run(`HM-${hid}-1`, hid, 'SYSTEM', 'FixNexus AI', `Transferred from AI assistant: ${reason}`, created);
      if (st !== 'WAITING') {
        const agentLabel = hAgent === 'agent.vikram' ? 'Vikram Rao (Support)' : 'Neha (Support)';
        const agentFirst = hAgent === 'agent.vikram' ? 'Vikram' : 'Neha';
        insHandMsg.run(`HM-${hid}-2`, hid, 'AGENT', agentLabel, `Hi, I am ${agentFirst} from FixNexus support. I have your details, let me help.`, created);
      }
    });

    // ------------------------------------------------------------------ plans & warranty offers
    const insPlan = db.prepare(`INSERT INTO care_plans VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insPlan.run('PLAN-FREE', 'FREE', 'FixNexus Free', 0, 0, 5, 0, 24, JSON.stringify(['Unlimited AI voice, video and text triage', 'Appliance wallet and Health Score', 'Warranty alerts', 'Pay-per-visit repairs (20% below brand price)']));
    insPlan.run('PLAN-CARE-PLUS', 'CARE_PLUS', 'FixNexus Care+', 99, 999, 15, 2, 4, JSON.stringify(['Everything in Free', '2 free technician visits / year', '4-hour priority SLA', 'Family wallet up to 15 devices', '10% off spare parts', 'Priority human callback']));
    insPlan.run('PLAN-CARE-MAX', 'CARE_MAX', 'FixNexus Care Max', 249, 2499, 40, 6, 2, JSON.stringify(['Everything in Care+', '6 free visits incl. AC service', '2-hour emergency SLA', 'Annual maintenance for 2 ACs', 'Dedicated support agent', 'Extended warranty at partner cost']));
    const insOffer = db.prepare(`INSERT INTO warranty_offers VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const partners = [['SureShield Protect', 4.5], ['CoverKart Care', 4.2], ['HomeGuard Plus', 4.4], ['SureShield Protect Plus', 4.6], ['CoverKart Home Complete', 4.3], ['HomeGuard Total Care', 4.5]] as const;
    let offerSeq = 1;
    for (const td of APPLIANCE_TYPES) {
      partners.forEach(([partner, rating], pi) => {
        [12, 24].forEach((months) => {
          const price = Math.round((td.baseRepairPriceInr * (months === 12 ? 0.55 : 0.95) * (1 + pi * 0.07)) / 10) * 10;
          insOffer.run(`OFR-${String(offerSeq++).padStart(4, '0')}`, partner, td.name, months, price, JSON.stringify(['Parts and labour', 'Unlimited claims up to limit', pi === 2 ? 'Accidental damage (1 claim)' : 'Doorstep service']), td.baseRepairPriceInr * 6, rating);
        });
      });
    }
    const insSub = db.prepare(`INSERT INTO subscriptions VALUES (?, ?, ?, ?, ?, ?, ?)`);
    PERSONAS.filter((p) => p.plan !== 'FREE').forEach((p, i) => insSub.run(`SUB-${5001 + i}`, p.customerId, p.plan === 'CARE_MAX' ? 'PLAN-CARE-MAX' : 'PLAN-CARE-PLUS', 'YEARLY', 'ACTIVE', offsetIstIso(-60 * 24 * 90), offsetIstIso(60 * 24 * 275)));

    // ------------------------------------------------------------------ notifications for personas
    const insNote = db.prepare(`INSERT INTO notifications VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    let noteSeq = 1;
    for (const p of PERSONAS) {
      const ords = orders.filter((o) => o.customerId === p.customerId);
      for (const o of ords) {
        const daysLeft = Math.ceil((new Date(o.warrantyEnd + 'T23:59:59+05:30').getTime() - Date.now()) / 86400000);
        if (daysLeft > 0 && daysLeft <= 45) {
          insNote.run(`NTF-${noteSeq++}`, p.customerId, 'WARRANTY', `${o.brand} ${o.type.split(' (')[0]} warranty ends in ${daysLeft} days`, 'Book a free check-up before it expires or extend cover from partners.', `/devices/${o.id}`, 0, offsetIstIso(-randInt(30, 600)));
        }
      }
      insNote.run(`NTF-${noteSeq++}`, p.customerId, 'TIP', 'Talk to FixNexus in your language', 'Just start speaking: the assistant detects your language automatically.', null, 0, offsetIstIso(-randInt(600, 2000)));
    }

    // ------------------------------------------------------------------ purchase orders + audit
    const insPo = db.prepare(`INSERT INTO purchase_orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const lowParts = db.prepare(`SELECT * FROM parts_inventory WHERE stock_status = 'NEEDS_ORDER' LIMIT 50`).all() as Array<Record<string, unknown>>;
    lowParts.forEach((p, i) => insPo.run(`PO-${7001 + i}`, String(p.sku), String(p.part_name), String(p.warehouse_city), randInt(10, 40), String(p.supplier_name), pick(['ORDERED', 'IN_TRANSIT', 'RECEIVED']), 'admin', offsetIstIso(-randInt(60, 60 * 24 * 10))));
    const insAudit = db.prepare(`INSERT INTO audit_logs VALUES (?, NULL, NULL, ?, ?, ?, NULL, NULL, ?)`);
    insAudit.run('AUD-SEED', 'SYSTEM', 'SEED', 'Synthetic FixNexus world generated', now);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;
  const stats: SeedStats = {
    applianceTypes: count('appliance_types'),
    brands: count('brands'),
    models: count('models'),
    manuals: count('manuals'),
    manualChunks: count('manual_chunks'),
    errorCodes: count('error_codes'),
    parts: count('parts_inventory'),
    customers: count('customers'),
    orders: count('orders'),
    technicians: count('technicians'),
    slots: count('tech_slots'),
    tickets: count('tickets'),
    ticketEvents: count('ticket_events'),
    callbacks: count('callback_requests'),
    supportRequests: count('support_requests'),
    handoffs: count('handoffs'),
    purchaseOrders: count('purchase_orders'),
    warrantyOffers: count('warranty_offers'),
    seedMs: Date.now() - t0,
  };

  if (options.exportSamples) {
    const outDir = path.resolve(path.dirname(dbPath), 'exports');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'seed_stats.json'), JSON.stringify(stats, null, 2));
    fs.writeFileSync(path.join(outDir, 'personas.json'), JSON.stringify(db.prepare('SELECT customer_id, name, username, city, preferred_language, plan_tier FROM customers WHERE is_persona = 1').all(), null, 2));
    fs.writeFileSync(path.join(outDir, 'brands.json'), JSON.stringify(db.prepare('SELECT name, origin, segments_json FROM brands ORDER BY name').all(), null, 2));
  }
  if (!options.quiet) console.log('[FixNexus] Seed complete', stats);
  return { db, stats };
}

// CLI: `npm run seed`
if (process.argv[1] && /seed\.ts$/.test(process.argv[1])) {
  seedDatabase(CONFIG.DB_PATH, { exportSamples: true });
}
