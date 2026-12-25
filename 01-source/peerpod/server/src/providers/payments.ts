import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.ts';
import { fetchWithRetry } from './http.ts';

// School shop payments through Stripe (cards, Apple Pay, Google Pay).
//
// Each school connects its own Stripe account ("Stripe Connect"), so money goes
// straight to the school and Peerpod never holds it. Peerpod can take a small
// platform fee per order (PLATFORM_FEE_PERCENT). Card details never touch
// Peerpod's servers: the parent pays on Stripe's hosted Checkout page.
//
// Uniforms, excursions and canteen orders are physical goods / real-world
// services, which app stores generally allow to be paid outside in-app
// purchase. Re-check the current App Store and Google Play rules before launch.
//
// Field names follow Stripe's documented REST API; verify against Stripe's
// current docs when connecting your account.

export const paymentsConfigured = () => !!config.payments.stripeSecretKey;

export function platformFee(totalCents: number) {
  return Math.round((totalCents * config.payments.platformFeePercent) / 100);
}

export async function createCheckout(o: {
  orderId: string;
  schoolStripeAccount: string;
  parentEmail: string;
  lines: { name: string; unitCents: number; qty: number }[];
  feeCents: number;
  discountCents?: number;
  passStripeFees?: boolean;
}): Promise<{ url: string; id: string }> {
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', `${config.publicUrl}/shop/paid?order=${o.orderId}`);
  form.set('cancel_url', `${config.publicUrl}/shop/cancelled?order=${o.orderId}`);
  form.set('customer_email', o.parentEmail);
  form.set('metadata[order_id]', o.orderId);
  form.set('payment_intent_data[metadata][order_id]', o.orderId);
  if (!o.passStripeFees) {
    form.set('payment_intent_data[transfer_data][destination]', o.schoolStripeAccount);
  }
  if (o.feeCents > 0) form.set('payment_intent_data[application_fee_amount]', String(o.feeCents));
  o.lines.forEach((l, i) => {
    form.set(`line_items[${i}][quantity]`, String(l.qty));
    form.set(`line_items[${i}][price_data][currency]`, 'aud');
    form.set(`line_items[${i}][price_data][unit_amount]`, String(l.unitCents));
    form.set(`line_items[${i}][price_data][product_data][name]`, l.name);
  });
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.payments.stripeSecretKey}`,
    'content-type': 'application/x-www-form-urlencoded',
  };
  // Direct charge on the school's connected account so Stripe processing fees are charged to the school.
  if (o.passStripeFees) headers['Stripe-Account'] = o.schoolStripeAccount;
  const r = await fetchWithRetry('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { id: string; url: string; error?: { message: string } };
  if (!r.ok) throw new Error(`Stripe checkout failed: ${j.error?.message ?? r.status}`);
  return { url: j.url, id: j.id };
}

export async function refund(paymentIntentId: string, opts?: { amountCents?: number; stripeAccount?: string }) {
  const body = new URLSearchParams({ payment_intent: paymentIntentId });
  if (opts?.amountCents && opts.amountCents > 0) body.set('amount', String(opts.amountCents));
  if (!opts?.stripeAccount) {
    body.set('reverse_transfer', 'true');
    body.set('refund_application_fee', 'true');
  }
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.payments.stripeSecretKey}`,
    'content-type': 'application/x-www-form-urlencoded',
  };
  if (opts?.stripeAccount) headers['Stripe-Account'] = opts.stripeAccount;
  const r = await fetchWithRetry('https://api.stripe.com/v1/refunds', {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`Stripe refund failed: ${r.status}`);
}

// Stripe-Signature header: "t=TIMESTAMP,v1=HEX". Signed payload is `${t}.${rawBody}`.
export function verifyStripeSignature(raw: Buffer, header: string | undefined, toleranceSec = 300): boolean {
  if (!header || !config.payments.stripeWebhookSecret) return false;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const want = createHmac('sha256', config.payments.stripeWebhookSecret).update(`${t}.${raw.toString('utf8')}`).digest('hex');
  const sigs = header.split(',').filter((kv) => kv.startsWith('v1=')).map((kv) => kv.slice(3));
  return sigs.some((s) => s.length === want.length && timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}
