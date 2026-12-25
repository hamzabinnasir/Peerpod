import { createHash, randomBytes, randomInt, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';
import { one, q } from './db.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const bad = (code: string, msg: string) => new HttpError(400, code, msg);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, 'forbidden', msg);
export const notFound = (what = 'Not found') => new HttpError(404, 'not_found', what);

// ---------- Passwords ----------

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const key = await scrypt(pw, Buffer.from(saltB64, 'base64'), 64);
  const want = Buffer.from(keyB64, 'base64');
  return want.length === key.length && timingSafeEqual(want, key);
}

// ---------- Tokens & codes ----------

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

// No 0/O/1/I/L so codes can be read out loud and typed by kids.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newCode(len = 8): string {
  let s = '';
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}
export const newDigits = (len = 6) => Array.from({ length: len }, () => randomInt(10)).join('');

// ---------- Sessions ----------

export type Role = 'parent' | 'child' | 'teacher' | 'admin' | 'school_admin';
export interface Session {
  role: Role;
  subjectId: string;
}

export async function createSession(role: Role, subjectId: string, deviceLabel?: string): Promise<string> {
  const token = newToken();
  const days = role === 'child' ? config.sessionDays.child : config.sessionDays.adult;
  await q(`INSERT INTO sessions (token_hash, role, subject_id, device_label, expires_at) VALUES ($1,$2,$3,$4, now() + ($5 || ' days')::interval)`, [
    sha256(token),
    role,
    subjectId,
    deviceLabel ?? null,
    String(days),
  ]);
  return token;
}

export async function sessionFromToken(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const row = await one<{ role: Role; subject_id: string }>(`SELECT role, subject_id FROM sessions WHERE token_hash = $1 AND expires_at > now()`, [sha256(token)]);
  return row ? { role: row.role, subjectId: row.subject_id } : null;
}

export async function endSession(token: string) {
  await q(`DELETE FROM sessions WHERE token_hash = $1`, [sha256(token)]);
}

export const endAllSessions = async (subjectId: string) => {
  await q(`DELETE FROM sessions WHERE subject_id = $1`, [subjectId]);
  await q(`DELETE FROM push_tokens WHERE subject_id = $1`, [subjectId]);
};

function bearer(req: Request): string | undefined {
  const h = req.header('authorization');
  return h?.startsWith('Bearer ') ? h.slice(7) : undefined;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      session?: Session;
      token?: string;
    }
  }
}

export function requireRole(...roles: Role[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = bearer(req);
      const s = await sessionFromToken(token);
      if (!s) throw new HttpError(401, 'unauthenticated', 'Please sign in again.');
      if (!roles.includes(s.role)) throw forbidden();
      req.session = s;
      req.token = token;
      next();
    } catch (e) {
      next(e);
    }
  };
}

// ---------- Simple in-memory rate limit ----------
// Schools put hundreds of phones behind ONE internet address, so limits are
// counted per person, not per address:
//  - signed in: per account (each child, parent or teacher has their own limit);
//  - signing up / in: per address AND email or code, so one family's mistakes
//    don't lock out the rest of the school;
//  - plus a much higher ceiling per address (max × 40) to stop real attacks.
// For more than one server instance, move this to Redis or the load balancer.

const hits = new Map<string, { n: number; reset: number }>();
function over(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    return false;
  }
  h.n++;
  return h.n > max;
}
export const SHARED_NETWORK_FACTOR = 40;
export function rateLimit(max: number, windowMs: number) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const route = `${req.baseUrl}${req.path}`;
    const tooMany = () => next(new HttpError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes.'));
    if (req.session) {
      if (over(`u:${req.session.subjectId}|${route}`, max, windowMs)) return tooMany();
      return next();
    }
    const b = (req.body ?? {}) as { email?: unknown; code?: unknown };
    const id = String(b.email ?? b.code ?? '').trim().toLowerCase().slice(0, 120);
    if (over(`ip:${req.ip}|${id}|${route}`, max, windowMs)) return tooMany();
    if (over(`net:${req.ip}|${route}`, max * SHARED_NETWORK_FACTOR, windowMs)) return tooMany();
    next();
  };
}
export const resetRateLimits = () => hits.clear();

export async function audit(actorType: string, actorId: string | null, action: string, detail?: object) {
  await q(`INSERT INTO audit_log (actor_type, actor_id, action, detail) VALUES ($1,$2,$3,$4)`, [actorType, actorId, action, detail ? JSON.stringify(detail) : null]);
}
