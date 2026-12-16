import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.ts';
import { newToken } from '../auth.ts';

// Identity / age checks are done by an accredited outside provider.
// Peerpod never receives the licence, passport or face images: only a result.
//
// Two modes:
//  - mock:   development only. Approves at once.
//  - hosted: we create a reference, send the user to the provider's hosted
//            check page (IDV_START_URL), and the provider calls
//            POST /webhooks/idv with a signed result.

export type CheckType = 'adult' | 'under16';

export interface StartResult {
  ref: string;
  immediate?: 'verified' | 'passed';
  url?: string;
}

export function startCheck(check: CheckType): StartResult {
  const ref = 'IDV-' + newToken().slice(0, 12).toUpperCase();
  if (config.idv.provider === 'mock') {
    if (config.isProd) throw new Error('Mock ID checks are disabled in production');
    return { ref, immediate: check === 'adult' ? 'verified' : 'passed' };
  }
  if (!config.idv.startUrl) throw new Error('IDV_START_URL is not set');
  return { ref, url: config.idv.startUrl.replace('{ref}', encodeURIComponent(ref)).replace('{type}', check) };
}

// Webhook signature: hex HMAC-SHA256 of the raw body using IDV_WEBHOOK_SECRET,
// sent in the X-Signature header. Adjust to your provider's scheme.
export function verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean {
  if (!signature || !config.idv.webhookSecret) return false;
  const want = createHmac('sha256', config.idv.webhookSecret).update(rawBody).digest('hex');
  const a = Buffer.from(want);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
