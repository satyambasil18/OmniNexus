import fs from 'node:fs';
import { CONFIG, hasGeminiKey, hasVertexAi } from './config.ts';
import { createApp } from './app.ts';
import { getDb } from './db/connection.ts';
import { syncDatabaseFromGcs } from './db/gcsLoader.ts';
import { DEVICE_REGISTRATION_SQL } from './db/schema.ts';
import { seedDatabase } from './seed/seed.ts';
import { attachLiveProxy } from './services/liveProxy.ts';

async function boot() {
  // On first boot (or when RESEED_ON_BOOT=true, e.g. on Cloud Run's ephemeral disk) hydrate from GCS bucket if configured, else build from deterministic seed.
  if (CONFIG.RESEED_ON_BOOT || !fs.existsSync(CONFIG.DB_PATH)) {
    const dataBucket = (process.env.DATA_BUCKET || '').trim();
    const loadedFromGcs = dataBucket ? await syncDatabaseFromGcs(CONFIG.DB_PATH, dataBucket) : false;
    if (!loadedFromGcs) {
      console.log(`[FixNexus] Seeding synthetic database at ${CONFIG.DB_PATH} ...`);
      seedDatabase(CONFIG.DB_PATH, { quiet: false }).db.close();
    }
  }

  const db = getDb(CONFIG.DB_PATH);
  db.exec(DEVICE_REGISTRATION_SQL); // older local databases get the new table without a reseed
  const app = createApp(db, { serveStatic: CONFIG.NODE_ENV === 'production' || process.argv.includes('--static') });

  const server = app.listen(CONFIG.PORT, () => {
    const backend = hasVertexAi()
      ? `Vertex AI (${CONFIG.GOOGLE_CLOUD_PROJECT}/${CONFIG.GOOGLE_CLOUD_LOCATION})`
      : hasGeminiKey()
        ? 'AI Studio key configured'
        : 'missing - offline rules mode';
    console.log(`[FixNexus] API on http://localhost:${CONFIG.PORT} (Gemini: ${backend}, live model ${CONFIG.GEMINI_LIVE_MODEL})`);
  });
  attachLiveProxy(server);

  const shutdown = () => {
    server.close(() => {
      try {
        db.close();
      } catch {
        /* already closed */
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void boot();
