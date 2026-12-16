// node:crypto for the browser demo.
import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';

const toBytes = (d: unknown) => (typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(d as ArrayBufferLike));
const out = (b: Uint8Array, enc?: string) => (enc ? Buffer.from(b).toString(enc as BufferEncoding) : Buffer.from(b));

export function createHash(_alg: string) {
  const parts: Uint8Array[] = [];
  const o = {
    update(d: unknown) { parts.push(toBytes(d)); return o; },
    digest(enc?: string) { const all = Buffer.concat(parts.map((p) => Buffer.from(p))); return out(sha256(all), enc); },
  };
  return o;
}
export function createHmac(_alg: string, key: unknown) {
  const parts: Uint8Array[] = [];
  const o = {
    update(d: unknown) { parts.push(toBytes(d)); return o; },
    digest(enc?: string) { const all = Buffer.concat(parts.map((p) => Buffer.from(p))); return out(hmac(sha256, toBytes(key), all), enc); },
  };
  return o;
}
export function randomBytes(n: number) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return Buffer.from(b);
}
export function randomInt(a: number, b?: number) {
  const [min, max] = b === undefined ? [0, a] : [a, b];
  const r = new Uint32Array(1);
  crypto.getRandomValues(r);
  return min + (r[0] % (max - min));
}
export const randomUUID = () => crypto.randomUUID();
export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
// Demo only: a fast stand-in for scrypt (the real server uses Node's scrypt).
export function scrypt(pw: string, salt: Uint8Array, len: number, cb: (e: unknown, k?: Buffer) => void) {
  let block = sha256(Buffer.concat([Buffer.from(salt), Buffer.from(pw)]));
  const outB: number[] = [];
  while (outB.length < len) { outB.push(...block); block = sha256(block); }
  setTimeout(() => cb(null, Buffer.from(outB.slice(0, len))), 0);
}
export default { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual, scrypt };
