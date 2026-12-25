// Injected into every module of the in-browser server: Node globals it expects.
import { Buffer as B } from 'buffer';

// The browser Buffer polyfill has no "base64url"; add it.
const proto = B.prototype as any;
if (!proto.__b64url) {
  const toStr = proto.toString;
  proto.toString = function (enc?: string, ...rest: unknown[]) {
    if (enc === 'base64url') return toStr.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return toStr.call(this, enc, ...rest);
  };
  const from = B.from as any;
  (B as any).from = function (v: unknown, enc?: unknown, ...rest: unknown[]) {
    if (enc === 'base64url' && typeof v === 'string') return from.call(B, v.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return from.call(B, v, enc, ...rest);
  };
  const isEnc = B.isEncoding;
  B.isEncoding = (e: string) => e === 'base64url' || isEnc(e);
  proto.__b64url = true;
}
export const Buffer = B;
export const process = { env: { NODE_ENV: 'demo' }, argv: [] as string[], exit() {}, on() {} };
