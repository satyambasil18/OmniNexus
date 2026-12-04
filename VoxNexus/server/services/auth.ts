import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG, newId, offsetIstIso, toIstIso } from '../config.ts';
import { LEGACY_USER_ALIAS } from '../seed/personas.ts';
import { logAudit } from './audit.ts';
import { publicCustomer } from './customerService.ts';
import { hashPassword, randomToken, verifyPassword } from './security.ts';

export interface AuthCtx {
  role: 'USER' | 'ADMIN' | 'AGENT';
  subjectId: string; // customer_id or staff_id
  username: string;
  displayName: string;
  customerId: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthCtx;
  }
}

function issue(db: DatabaseSync, role: AuthCtx['role'], subjectId: string): string {
  const token = randomToken();
  db.prepare('INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?)').run(token, role, subjectId, toIstIso(), offsetIstIso(CONFIG.SESSION_TTL_HOURS * 60));
  return token;
}

export function login(db: DatabaseSync, username: string, password: string, portal: 'USER' | 'STAFF') {
  const u = username.trim().toLowerCase();
  if (portal === 'STAFF') {
    const s = db.prepare('SELECT * FROM staff_users WHERE LOWER(username) = ?').get(u) as Record<string, string> | undefined;
    if (!s || !verifyPassword(password, s.password_hash, s.password_salt)) {
      logAudit(db, { actor: u, eventType: 'LOGIN_FAILED', action: 'Staff login failed' });
      return null;
    }
    const token = issue(db, s.role as 'ADMIN' | 'AGENT', s.staff_id);
    logAudit(db, { actor: s.username, eventType: 'LOGIN', action: `${s.display_name} signed in to the support console` });
    return { token, user: { role: s.role, username: s.username, displayName: s.display_name, staffId: s.staff_id, languages: JSON.parse(s.languages_json) } };
  }
  let c: Record<string, unknown> | undefined;
  if (u === LEGACY_USER_ALIAS.username && password === LEGACY_USER_ALIAS.password) c = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(LEGACY_USER_ALIAS.customerId) as Record<string, unknown>;
  else {
    c = db.prepare('SELECT * FROM customers WHERE LOWER(username) = ?').get(u) as Record<string, unknown> | undefined;
    if (c && !verifyPassword(password, c.password_hash as string, c.password_salt as string)) c = undefined;
  }
  if (!c) {
    logAudit(db, { actor: u, eventType: 'LOGIN_FAILED', action: 'Customer login failed' });
    return null;
  }
  const token = issue(db, 'USER', String(c.customer_id));
  logAudit(db, { actor: String(c.customer_id), eventType: 'LOGIN', action: `${c.name} signed in` });
  return { token, user: { role: 'USER', username: String(c.username ?? u), displayName: String(c.name), customer: publicCustomer(c) } };
}

export function signup(db: DatabaseSync, input: { name: string; username: string; password: string; city: string; language: string; phone?: string }) {
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,24}$/.test(username)) throw Object.assign(new Error('Username: 3-24 letters, numbers, dot, dash or underscore.'), { status: 400 });
  if (input.password.length < 6) throw Object.assign(new Error('Password must be at least 6 characters.'), { status: 400 });
  if (db.prepare('SELECT 1 FROM customers WHERE LOWER(username) = ?').get(username) || db.prepare('SELECT 1 FROM staff_users WHERE LOWER(username) = ?').get(username))
    throw Object.assign(new Error('That username is taken.'), { status: 409 });
  const city = db.prepare('SELECT city, lat, lng, pincode FROM customers WHERE city = ? LIMIT 1').get(input.city) as { city: string; lat: number; lng: number; pincode: string } | undefined;
  if (!city) throw Object.assign(new Error('Choose one of the service cities.'), { status: 400 });
  const { hash, salt } = hashPassword(input.password);
  const id = newId('CUST');
  const phone = input.phone ? input.phone.replace(/\d(?=\d{3})/g, 'X') : '+91 XXXXX-XX000';
  db.prepare(`INSERT INTO customers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '#22D3EE', 'FREE', 0, NULL, ?)`).run(
    id, input.name.trim().slice(0, 60), username, hash, salt, `${username}@fixnexus.demo`, phone, city.city, city.pincode, city.city, city.lat, city.lng, input.language || 'Auto', toIstIso().slice(0, 10)
  );
  logAudit(db, { actor: id, eventType: 'SIGNUP', action: `New customer ${input.name} (${city.city})` });
  return login(db, username, input.password, 'USER');
}

export function resolveToken(db: DatabaseSync, token: string | undefined): AuthCtx | null {
  if (!token) return null;
  const s = db.prepare('SELECT * FROM auth_sessions WHERE token = ?').get(token) as Record<string, string> | undefined;
  if (!s || s.expires_at < toIstIso()) return null;
  if (s.role === 'USER') {
    const c = db.prepare('SELECT customer_id, name, username FROM customers WHERE customer_id = ?').get(s.subject_id) as Record<string, string> | undefined;
    return c ? { role: 'USER', subjectId: c.customer_id, username: c.username || c.customer_id, displayName: c.name, customerId: c.customer_id } : null;
  }
  const st = db.prepare('SELECT staff_id, username, display_name, role FROM staff_users WHERE staff_id = ?').get(s.subject_id) as Record<string, string> | undefined;
  return st ? { role: st.role as 'ADMIN' | 'AGENT', subjectId: st.staff_id, username: st.username, displayName: st.display_name, customerId: null } : null;
}

export function logout(db: DatabaseSync, token?: string) {
  if (token) db.prepare('DELETE FROM auth_sessions WHERE token = ?').run(token);
}

export function tokenFrom(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return typeof req.query.token === 'string' ? req.query.token : undefined;
}

export function authMiddleware(db: DatabaseSync) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.auth = resolveToken(db, tokenFrom(req)) ?? undefined;
    next();
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) return res.status(401).json({ ok: false, error: 'Please sign in as a customer.' });
  if (req.auth.role !== 'USER') return res.status(403).json({ ok: false, error: 'This area is for customer accounts.' });
  next();
}

export function requireStaff(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) return res.status(401).json({ ok: false, error: 'Support staff sign-in required.' });
  if (req.auth.role === 'USER') return res.status(403).json({ ok: false, error: 'Support staff sign-in required.' });
  next();
}

export function requireAny(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) return res.status(401).json({ ok: false, error: 'Please sign in.' });
  next();
}
