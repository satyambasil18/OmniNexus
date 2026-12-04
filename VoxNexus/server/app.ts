import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG } from './config.ts';
import { adminRoutes } from './routes/adminRoutes.ts';
import { customerRoutes } from './routes/customerRoutes.ts';
import { publicRoutes } from './routes/publicRoutes.ts';
import { authMiddleware } from './services/auth.ts';

/** Builds the Express app. Kept separate from index.ts so tests can mount it on a temp database. */
export function createApp(db: DatabaseSync, opts: { serveStatic?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(cors({ origin: CONFIG.CORS_ORIGIN === '*' ? true : CONFIG.CORS_ORIGIN.split(',') }));
  app.use(express.json({ limit: '12mb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self)');
    next();
  });
  // Brute-force guard on sign-in: 10 tries per IP+username per 5 minutes (in-memory; one instance on Cloud Run).
  const attempts = new Map<string, { n: number; until: number }>();
  app.use('/api/auth/login', (req, res, next) => {
    const key = `${req.ip}|${String(req.body?.username || '').toLowerCase()}`;
    const now = Date.now();
    const a = attempts.get(key);
    if (a && a.until > now && a.n >= 10) return res.status(429).json({ ok: false, error: 'Too many sign-in attempts. Try again in a few minutes.' });
    attempts.set(key, a && a.until > now ? { n: a.n + 1, until: a.until } : { n: 1, until: now + 5 * 60000 });
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    next();
  });
  app.use('/api', authMiddleware(db));
  app.use('/api', publicRoutes(db));
  app.use('/api/me', customerRoutes(db));
  app.use('/api/admin', adminRoutes(db));
  app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: 'Unknown API route.' }));
  // Malformed JSON or anything thrown outside the route wrapper still answers in JSON.
  app.use('/api', (err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.type === 'entity.parse.failed' ? 400 : err.type === 'entity.too.large' ? 413 : err.status || 500;
    if (status >= 500) console.error('[FixNexus] unhandled', err);
    res.status(status).json({ ok: false, error: status === 400 ? 'Invalid JSON body.' : status === 413 ? 'Upload too large (max 12 MB).' : status >= 500 ? 'Server error. Please try again.' : err.message });
  });

  if (opts.serveStatic) {
    const dist = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(path.join(dist, 'index.html'))) {
      // Hashed bundles are immutable; index.html must always be fresh so new deploys load at once.
      app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '365d' }));
      app.use(express.static(dist, { index: false, maxAge: '1h' }));
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(dist, 'index.html'));
      });
    }
  }
  return app;
}
