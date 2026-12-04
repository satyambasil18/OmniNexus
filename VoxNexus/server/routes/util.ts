import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';

/** Wrap async handlers: thrown errors become JSON { ok:false, error } with the error's status (default 400). */
export const h =
  (fn: (req: Request, res: Response) => unknown | Promise<unknown>) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (err) {
      const e = err as Error & { status?: number };
      if (res.headersSent) return next(err);
      res.status(e.status && e.status >= 400 ? e.status : 400).json({ ok: false, error: e.message || 'Request failed' });
    }
  };

export function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const msg = r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw Object.assign(new Error(msg), { status: 400 });
  }
  return r.data;
}
