import fs from 'node:fs';
import { CONFIG, hasGeminiKey } from './config.ts';
import { createApp } from './app.ts';
import { getDb } from './db/connection.ts';
import { seedDatabase } from './seed/seed.ts';

// On first boot (or when RESEED_ON_BOOT=true, e.g. on Cloud Run's ephemeral disk) build the synthetic world.
if (CONFIG.RESEED_ON_BOOT || !fs.existsSync(CONFIG.DB_PATH)) {
  console.log(`[FixNexus] Seeding synthetic database at ${CONFIG.DB_PATH} ...`);
  seedDatabase(CONFIG.DB_PATH, { quiet: false }).db.close();
}

const db = getDb(CONFIG.DB_PATH);
const app = createApp(db, { serveStatic: CONFIG.NODE_ENV === 'production' || process.argv.includes('--static') });

const server = app.listen(CONFIG.PORT, () => {
  console.log(`[FixNexus] API on http://localhost:${CONFIG.PORT} (Gemini key: ${hasGeminiKey() ? 'configured' : 'missing - offline rules mode'}, live model ${CONFIG.GEMINI_LIVE_MODEL})`);
});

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
