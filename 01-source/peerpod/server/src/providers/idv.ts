import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.ts';
import { newToken } from '../auth.ts';
import { fetchWithRetry } from './http.ts';

// Identity / age checks are done by an accredited outside provider.
// Peerpod never receives the licence, passport or face images: only a result.
// Document data and dates of birth from provider webhooks are used in memory
// to decide the outcome and are never stored.
//
// Modes:
//  - mock:   development only. Approves at once.
//  - hosted: generic provider. We create a reference, send the user to the
//            provider's hosted check page (IDV_START_URL), and the provider
//            calls POST /webhooks/idv with a signed {ref, check, result} body.
//  - veriff: Veriff hosted sessions (POST {VERIFF_BASE_URL}/v1/sessions).
//            The user completes the check on Veriff's page and Veriff sends
//            a signed decision webhook to POST /webhooks/idv. Our reference
//            and check type travel in Veriff's vendorData field so the
//            decision can be matched back to the parent/child row.

export type CheckType = 'adult' | 'under16';

export interface StartResult {
  ref: string;
  immediate?: 'verified' | 'passed';
  url?: string;
}

function hmacHex(secret: string, rawBody: Buffer | string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function signatureMatches(secret: string, rawBody: Buffer, signature: string | undefined): boolean {
  if (!signature || !secret) return false;
  const want = Buffer.from(hmacHex(secret, rawBody));
  const got = Buffer.from(signature.trim().toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function startCheck(check: CheckType): Promise<StartResult> {
  const ref = 'IDV-' + newToken().slice(0, 12).toUpperCase();
  if (config.idv.provider === 'mock') {
    if (config.isProd) throw new Error('Mock ID checks are disabled in production');
    return { ref, immediate: check === 'adult' ? 'verified' : 'passed' };
  }
  if (config.idv.provider === 'veriff') return startVeriffCheck(check, ref);
  if (!config.idv.startUrl) throw new Error('IDV_START_URL is not set');
  return { ref, url: config.idv.startUrl.replace('{ref}', encodeURIComponent(ref)).replace('{type}', check) };
}

async function startVeriffCheck(check: CheckType, ref: string): Promise<StartResult> {
  const { apiKey, sharedSecret, baseUrl } = config.idv.veriff;
  if (!apiKey || !sharedSecret) throw new Error('Veriff is not configured (VERIFF_API_KEY / VERIFF_SHARED_SECRET)');
  // Minimal session: no document type is forced, so Veriff applies the
  // verification flow configured in the client account. vendorData carries
  // only our opaque reference and the check type -- no personal data.
  const verification: Record<string, string> = { vendorData: JSON.stringify({ ref, check }) };
  if (config.idv.callbackUrl) verification.callback = config.idv.callbackUrl;
  const body = JSON.stringify({ verification });
  let res: Response;
  try {
    res = await fetchWithRetry(`${baseUrl.replace(/\/$/, '')}/v1/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-AUTH-CLIENT': apiKey,
        'X-HMAC-SIGNATURE': hmacHex(sharedSecret, body),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('Could not reach the identity verification provider. Please try again.');
  }
  const data = (await res.json().catch(() => null)) as { verification?: { url?: unknown } } | null;
  const url = data?.verification?.url;
  if (!res.ok || typeof url !== 'string' || !url) {
    throw new Error(`Identity verification provider could not start a session (HTTP ${res.status}). Please try again.`);
  }
  return { ref, url };
}

// Generic hosted webhook signature: hex HMAC-SHA256 of the raw body using
// IDV_WEBHOOK_SECRET, sent in the X-Signature header.
export function verifyWebhook(rawBody: Buffer, signature: string | undefined): boolean {
  return signatureMatches(config.idv.webhookSecret, rawBody, signature);
}

// Veriff decision webhook signature: hex HMAC-SHA256 of the raw body using
// the Veriff shared secret, sent in the x-hmac-signature header.
export function verifyVeriffWebhook(rawBody: Buffer, signature: string | undefined): boolean {
  return signatureMatches(config.idv.veriff.sharedSecret, rawBody, signature);
}

export interface VeriffDecision {
  ref: string;
  check: CheckType;
  outcome: 'ok' | 'failed' | 'pending';
}

function ageOn(dateOfBirth: string, now = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = now.getUTCFullYear() - y;
  const month = now.getUTCMonth() + 1;
  if (month < mo || (month === mo && now.getUTCDate() < d)) age -= 1;
  return age;
}

// Parse a Veriff decision webhook body into our ref/check/outcome.
// Returns null when the payload is not a recognisable Veriff decision for us.
export function parseVeriffDecision(body: unknown): VeriffDecision | null {
  const v = (body as { verification?: Record<string, unknown> } | null)?.verification;
  if (!v || typeof v.vendorData !== 'string' || typeof v.status !== 'string') return null;
  let ref = '';
  let check: CheckType | null = null;
  try {
    const parsed = JSON.parse(v.vendorData) as { ref?: unknown; check?: unknown };
    if (typeof parsed.ref === 'string') ref = parsed.ref;
    if (parsed.check === 'adult' || parsed.check === 'under16') check = parsed.check;
  } catch {
    return null;
  }
  if (!ref || !check) return null;

  if (v.status === 'resubmission_requested') return { ref, check, outcome: 'pending' };
  if (v.status === 'declined' || v.status === 'expired' || v.status === 'abandoned') return { ref, check, outcome: 'failed' };
  if (v.status !== 'approved') return { ref, check, outcome: 'pending' };

  // Approved. If Veriff returns the document date of birth, enforce the age
  // band ourselves: adults 18+, children 10-15. The DOB is never stored.
  // If no DOB is returned we rely on the approved status alone -- production
  // age assurance therefore needs a Veriff product/flow that returns DOB or
  // an age-estimation result enabled in the client account.
  const person = v.person as { dateOfBirth?: unknown } | undefined;
  if (typeof person?.dateOfBirth === 'string' && person.dateOfBirth) {
    const age = ageOn(person.dateOfBirth);
    const inBand = age !== null && (check === 'adult' ? age >= 18 : age >= 10 && age <= 15);
    return { ref, check, outcome: inBand ? 'ok' : 'failed' };
  }
  return { ref, check, outcome: 'ok' };
}
