import crypto from 'node:crypto';

/** scrypt password hashing (no external deps). Returns hex hash + salt. */
export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): { hash: string; salt: string } {
  const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string | null | undefined, salt: string | null | undefined): boolean {
  if (!hash || !salt || !password) return false;
  const candidate = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hash, 'hex');
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Deterministic 4-digit OTP derived from a ticket id (demo only). */
export function otpFor(seed: string): string {
  const h = crypto.createHash('sha256').update(seed).digest();
  return String(1000 + (h.readUInt16BE(0) % 9000));
}
