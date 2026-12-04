import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { CONFIG, hasGeminiKey } from '../config.ts';
import { SUPPORTED_LANGUAGES, TECH_LANGUAGES } from '../config/languages.ts';
import { CITIES } from '../seed/catalogueExtra.ts';
import { PERSONAS, STAFF } from '../seed/personas.ts';
import { login, logout, resolveToken, signup, tokenFrom } from '../services/auth.ts';
import { publicCustomer } from '../services/customerService.ts';
import { probeLive } from '../services/liveTokens.ts';
import { addSseClient, sseClientCount } from '../services/sseHub.ts';
import { helplineInfo } from '../services/supportService.ts';
import { h, parse } from './util.ts';

export function publicRoutes(db: DatabaseSync): Router {
  const r = Router();
  const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as { c: number }).c;

  r.get('/health', h(async (req) => ({
    ok: true,
    version: '2.0.0',
    hasGeminiKey: hasGeminiKey(),
    models: { live: CONFIG.GEMINI_LIVE_MODEL, text: CONFIG.GEMINI_TEXT_MODEL, vision: CONFIG.GEMINI_VISION_MODEL, fallback: CONFIG.GEMINI_FALLBACK_MODEL },
    liveCheck: req.query.checkLive === '1' ? await probeLive() : null,
    sseClients: sseClientCount(),
    counts: {
      applianceTypes: count('appliance_types'), brands: count('brands'), models: count('models'), manuals: count('manuals'), manualChunks: count('manual_chunks'),
      errorCodes: count('error_codes'), parts: count('parts_inventory'), customers: count('customers'), devices: count('orders'), technicians: count('technicians'), tickets: count('tickets'),
    },
  })));

  r.get('/meta', h(() => ({
    ok: true,
    languages: SUPPORTED_LANGUAGES,
    techLanguages: TECH_LANGUAGES,
    cities: CITIES.map((c) => ({ city: c.city, state: c.state, langs: c.langs })),
    applianceTypes: db.prepare('SELECT name, category, icon FROM appliance_types ORDER BY category, name').all(),
    brands: db.prepare('SELECT name, is_catalogued, origin FROM brands ORDER BY name').all(),
    helpline: helplineInfo(),
    demoMode: CONFIG.DEMO_MODE,
    personas: !CONFIG.DEMO_MODE ? [] : PERSONAS.map((p) => ({ username: p.username, password: p.password, name: p.name, city: p.city, language: p.language, plan: p.plan, tagline: p.tagline })),
    staff: !CONFIG.DEMO_MODE ? [] : STAFF.map((s) => ({ username: s.username, password: s.password, displayName: s.displayName, role: s.role })),
  })));

  r.post('/auth/login', h((req, res) => {
    const b = parse(z.object({ username: z.string().min(1), password: z.string().min(1), portal: z.enum(['USER', 'STAFF']).default('USER') }), req.body);
    const out = login(db, b.username, b.password, b.portal);
    if (!out) {
      res.status(401).json({ ok: false, error: b.portal === 'STAFF' ? 'Wrong staff username or password.' : 'Wrong username or password. Pick a demo persona below to try.' });
      return;
    }
    return { ok: true, ...out };
  }));

  r.post('/auth/signup', h((req) => {
    const b = parse(z.object({ name: z.string().min(2).max(60), username: z.string().min(3), password: z.string().min(6), city: z.string(), language: z.string().default('Auto'), phone: z.string().optional() }), req.body);
    return { ok: true, ...signup(db, b) };
  }));

  r.get('/auth/me', h((req, res) => {
    const a = resolveToken(db, tokenFrom(req));
    if (!a) {
      res.status(401).json({ ok: false, error: 'Session expired. Please sign in again.' });
      return;
    }
    if (a.role === 'USER') return { ok: true, user: { role: 'USER', username: a.username, displayName: a.displayName, customer: publicCustomer(db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(a.subjectId) as Record<string, unknown>) } };
    return { ok: true, user: { role: a.role, username: a.username, displayName: a.displayName, staffId: a.subjectId } };
  }));

  r.post('/auth/logout', h((req) => {
    logout(db, tokenFrom(req));
    return { ok: true };
  }));

  r.get('/events', (req, res) => {
    const a = resolveToken(db, tokenFrom(req));
    if (!a) {
      res.status(401).end();
      return;
    }
    addSseClient(res, a.role, a.customerId);
  });

  return r;
}
