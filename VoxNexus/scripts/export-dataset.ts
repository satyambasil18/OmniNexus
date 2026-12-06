import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seedDatabase } from '../server/seed/seed.ts';

const OUT = path.resolve(process.cwd(), 'data', 'exports', 'gcp');
const TABLES_DIR = path.join(OUT, 'tables');
const MANUALS_DIR = path.join(OUT, 'manuals');
const SEED_DIR = path.join(OUT, 'seed');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(TABLES_DIR, { recursive: true });
fs.mkdirSync(MANUALS_DIR, { recursive: true });
fs.mkdirSync(SEED_DIR, { recursive: true });

const tmpDb = path.join(os.tmpdir(), `fx-export-${Date.now()}.db`);
const { db } = seedDatabase(tmpDb, { quiet: true });

const tables = (
  db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all() as Array<{ name: string }>
).map((r) => r.name);

const manifestTables: Record<string, { rows: number; sha256: string; bytes: number }> = {};

for (const table of tables) {
  const rows = db.prepare(`SELECT * FROM "${table}"`).all() as Array<Record<string, unknown>>;
  const jsonl = rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
  const outPath = path.join(TABLES_DIR, `${table}.jsonl`);
  fs.writeFileSync(outPath, jsonl, 'utf8');
  const buf = Buffer.from(jsonl, 'utf8');
  manifestTables[table] = {
    rows: rows.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

// Export all manuals as Markdown documents organized by brand
const manuals = db
  .prepare(`SELECT doc_id, brand, appliance_type, title, version, domain_kind FROM manuals ORDER BY brand, doc_id`)
  .all() as Array<{ doc_id: string; brand: string; appliance_type: string; title: string; version: string; domain_kind: string }>;
const chunksStmt = db.prepare(`SELECT page, clause_id, section, content FROM manual_chunks WHERE doc_id = ? ORDER BY page, chunk_id`);

const safeDir = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';

for (const m of manuals) {
  const brandDir = path.join(MANUALS_DIR, safeDir(m.brand));
  fs.mkdirSync(brandDir, { recursive: true });
  const chunks = chunksStmt.all(m.doc_id) as Array<{ page: number; clause_id: string; section: string; content: string }>;
  const lines = [
    `# ${m.title}`,
    '',
    `- **Document ID:** \`${m.doc_id}\``,
    `- **Brand:** ${m.brand}`,
    `- **Appliance Type:** ${m.appliance_type}`,
    `- **Domain:** ${m.domain_kind}`,
    `- **Version:** ${m.version}`,
    '',
    ...chunks.flatMap((c) => [`## Page ${c.page} · Clause ${c.clause_id} — ${c.section}`, '', c.content, '']),
  ];
  fs.writeFileSync(path.join(brandDir, `${m.doc_id}.md`), lines.join('\n'), 'utf8');
}

const manifest = {
  version: '2.1.0',
  exportedAt: new Date().toISOString(),
  counts: {
    tables: tables.length,
    manuals: manuals.length,
    applianceTypes: manifestTables.appliance_types?.rows ?? 0,
    brands: manifestTables.brands?.rows ?? 0,
    models: manifestTables.models?.rows ?? 0,
    manualChunks: manifestTables.manual_chunks?.rows ?? 0,
    errorCodes: manifestTables.error_codes?.rows ?? 0,
    tickets: manifestTables.tickets?.rows ?? 0,
    customers: manifestTables.customers?.rows ?? 0,
    orders: manifestTables.orders?.rows ?? 0,
  },
  tables: manifestTables,
};
fs.writeFileSync(path.join(SEED_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

db.close();
fs.rmSync(tmpDb, { force: true });

console.log('[FixNexus] Exported GCP dataset to', OUT);
console.log(JSON.stringify(manifest.counts, null, 2));
