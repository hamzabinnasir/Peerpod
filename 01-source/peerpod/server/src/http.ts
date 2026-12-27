import type { NextFunction, Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError } from './auth.ts';

// Wrap async route handlers so thrown errors reach the error handler.
export const h =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) =>
    fn(req, res).then(
      (out) => {
        if (!res.headersSent) res.json(out ?? { ok: true });
      },
      (e) => next(e),
    );

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new HttpError(400, 'invalid', `${first.path.join('.') || 'input'}: ${first.message}`);
  }
  return r.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, message: err.message });
  if ((err as { type?: string })?.type === 'entity.too.large') return res.status(413).json({ error: 'too_large', message: 'That file is too big.' });
  console.error(err);
  res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
}

export const uuid = z.string().uuid();
export const email = z.string().trim().toLowerCase().email().max(200);
export const password = z.string().min(10, 'must be at least 10 characters').max(200);
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM');
export const isoDate = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().replace(/\//g, '-') : v),
  z.string().date('must be YYYY-MM-DD (e.g. 2026-12-26)'),
);
