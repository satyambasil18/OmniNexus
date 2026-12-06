import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from './schema.ts';

interface Manifest {
  version: string;
  tables: Record<string, { rows: number; sha256: string; bytes: number }>;
}

async function getAccessToken(): Promise<string> {
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(2500) }
  );
  if (!res.ok) throw new Error(`Metadata token status ${res.status}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error('Missing access_token from metadata server');
  return data.access_token;
}

async function fetchObject(bucket: string, objectPath: string, token: string): Promise<string> {
  const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}?alt=media`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GCS fetch ${objectPath} failed (${res.status})`);
  return res.text();
}

/**
 * Hydrates the local SQLite database from `gs://<DATA_BUCKET>/tables/*.jsonl` using
 * `seed/manifest.json` integrity checks. Returns true on success; caller falls back
 * to `seedDatabase()` if `DATA_BUCKET` is unset or GCS is unreachable.
 */
export async function syncDatabaseFromGcs(dbPath: string, bucket: string): Promise<boolean> {
  if (!bucket) return false;
  const started = Date.now();
  let db: DatabaseSync | null = null;
  try {
    const token = await getAccessToken();
    const manifestRaw = await fetchObject(bucket, 'seed/manifest.json', token);
    const manifest = JSON.parse(manifestRaw) as Manifest;
    const entries = Object.entries(manifest.tables || {});
    if (!entries.length) throw new Error('Empty manifest.tables');

    fs.rmSync(dbPath, { force: true });
    db = new DatabaseSync(dbPath);
    initSchema(db);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');

    for (const [table, meta] of entries) {
      const jsonl = await fetchObject(bucket, `tables/${table}.jsonl`, token);
      const actualHash = crypto.createHash('sha256').update(Buffer.from(jsonl, 'utf8')).digest('hex');
      if (actualHash !== meta.sha256) throw new Error(`Checksum mismatch on ${table}`);

      const lines = jsonl.split('\n').filter((l) => l.trim().length > 0);
      if (lines.length !== meta.rows) throw new Error(`Row count mismatch on ${table}: ${lines.length} vs ${meta.rows}`);
      if (!lines.length) continue;

      const first = JSON.parse(lines[0]) as Record<string, unknown>;
      const cols = Object.keys(first);
      const stmt = db.prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const line of lines) {
        const row = JSON.parse(line) as Record<string, unknown>;
        stmt.run(...cols.map((c) => (row[c] === undefined ? null : (row[c] as never))));
      }
    }

    db.exec('COMMIT');
    db.exec('PRAGMA foreign_keys = ON');
    db.close();
    db = null;
    console.log(`[FixNexus] Synced SQLite from gs://${bucket} (${entries.length} tables in ${Date.now() - started} ms)`);
    return true;
  } catch (err) {
    try {
      db?.close();
    } catch {
      /* ignore */
    }
    fs.rmSync(dbPath, { force: true });
    console.warn(`[FixNexus] GCS sync skipped (${err instanceof Error ? err.message : String(err)}); falling back to built-in seed.`);
    return false;
  }
}
