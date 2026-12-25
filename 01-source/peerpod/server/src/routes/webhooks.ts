import express, { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { audit, bad, HttpError, rateLimit } from '../auth.ts';
import { config } from '../config.ts';
import { one, q } from '../db.ts';
import { email, h, parse } from '../http.ts';
import { parseVeriffDecision, verifyVeriffWebhook, verifyWebhook } from '../providers/idv.ts';
import { createAlert } from '../services.ts';

export const webhooks = Router();

// ---------- ID / age check results ----------
// Two signed formats land here:
//  - generic hosted: header x-signature, body {ref, check, result}
//  - Veriff decision: header x-hmac-signature, body {verification:{...}}
// Only the outcome is stored; document/DOB data is never persisted.
async function applyIdvResult(ref: string, check: 'adult' | 'under16', ok: boolean) {
  if (check === 'adult') {
    const p = await one(`UPDATE parents SET idv_status = $2, idv_verified_at = CASE WHEN $2 = 'verified' THEN now() END WHERE idv_ref = $1 RETURNING id`, [ref, ok ? 'verified' : 'failed']);
    if (p) await audit('system', p.id, 'idv_result', { ok });
    return;
  }
  const before = await one<{ recheck_reason: string | null }>(`SELECT recheck_reason FROM children WHERE age_check_ref = $1`, [ref]);
  const c = await one(`UPDATE children SET age_check_status = $2, recheck_cleared_at = CASE WHEN $2 = 'passed' AND recheck_reason IS NOT NULL THEN now() ELSE recheck_cleared_at END, recheck_reason = CASE WHEN $2 = 'passed' THEN NULL ELSE recheck_reason END WHERE age_check_ref = $1 RETURNING id, parent_id, first_name`, [ref, ok ? 'passed' : 'failed']);
  if (c && !ok && before?.recheck_reason) {
    // Failed a re-check after warning signs: possibly an adult on a child account.
    await q(`UPDATE children SET status = 'suspended' WHERE id = $1`, [c.id]);
    await q(`INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, due_by, notes) VALUES ('child',$1,'critical','Failed age re-check: possible adult','auto', now() + interval '1 hour', $2)`, [c.id, before.recheck_reason]);
    await createAlert({ parentId: c.parent_id, childId: c.id, kind: 'safety', tier: 'critical', category: 'Age re-check failed', action: `${c.first_name}'s age re-check did not pass, so the account is suspended.`, nextStep: 'Our safety team will contact you within the hour. If you think someone else has been using the account, please tell us.' });
  } else if (c && !ok) {
    // Possibly an adult trying to get a child account.
    await createAlert({ parentId: c.parent_id, childId: c.id, kind: 'account', action: `${c.first_name}'s age check did not pass, so the account can't be used yet.`, nextStep: 'Our team will contact you to check it manually.', email: true });
  }
}

webhooks.post(
  '/webhooks/idv',
  express.raw({ type: '*/*', limit: '64kb' }),
  h(async (req) => {
    const raw = req.body as Buffer;
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw bad('bad_body', 'Invalid webhook body');
    }
    const veriffSig = req.header('x-hmac-signature');
    if (veriffSig || (body as { verification?: unknown })?.verification) {
      if (!verifyVeriffWebhook(raw, veriffSig)) throw new HttpError(401, 'bad_signature', 'Invalid signature');
      const decision = parseVeriffDecision(body);
      if (!decision) throw bad('bad_body', 'Unrecognised Veriff decision');
      // resubmission_requested / unknown statuses leave the check pending.
      if (decision.outcome === 'pending') return { ok: true, pending: true };
      await applyIdvResult(decision.ref, decision.check, decision.outcome === 'ok');
      return { ok: true };
    }
    if (!verifyWebhook(raw, req.header('x-signature'))) throw new HttpError(401, 'bad_signature', 'Invalid signature');
    const b = body as { ref: string; check: 'adult' | 'under16'; result: string };
    await applyIdvResult(b.ref, b.check, b.result === 'verified' || b.result === 'passed');
    return { ok: true };
  }),
);

// ---------- Subscriptions ----------
// Built for RevenueCat-style webhooks (one service that handles both Apple and
// Google purchases). Check field names against your billing provider's docs.
// Auth: header "Authorization: Bearer SUBS_WEBHOOK_SECRET".
webhooks.post(
  '/webhooks/subscriptions',
  express.json({ limit: '256kb' }),
  h(async (req) => {
    const got = Buffer.from(req.header('authorization') ?? '');
    const want = Buffer.from(`Bearer ${config.subscriptions.webhookSecret}`);
    if (!config.subscriptions.webhookSecret || got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, 'bad_auth', 'Unauthorised');
    const e = (req.body?.event ?? req.body) as { type: string; app_user_id: string; product_id: string; expiration_at_ms?: number; period_type?: string; store?: string; original_transaction_id?: string };
    const parentId = e.app_user_id; // the app sets this to the parent's Peerpod id
    const plan = e.product_id === config.subscriptions.yearlyProductId ? 'yearly' : e.product_id === config.subscriptions.monthlyProductId ? 'monthly' : null;
    if (!plan || !(await one(`SELECT 1 FROM parents WHERE id::text = $1`, [parentId]))) return { ignored: true };
    const expires = e.expiration_at_ms ? new Date(e.expiration_at_ms).toISOString() : null;
    const status =
      e.type === 'EXPIRATION' ? 'expired' : e.type === 'CANCELLATION' ? 'cancelled' : e.period_type === 'TRIAL' ? 'trial' : 'active';
    await q(
      `INSERT INTO subscriptions (parent_id, plan, status, expires_at, provider, provider_ref) VALUES ($1,$2,$3, COALESCE($4::timestamptz, now()), $5, $6)
       ON CONFLICT (parent_id) DO UPDATE SET plan = $2, status = $3, expires_at = COALESCE($4::timestamptz, subscriptions.expires_at), provider = $5, provider_ref = COALESCE($6, subscriptions.provider_ref), updated_at = now()`,
      [parentId, plan, status, expires, e.store ?? 'store', e.original_transaction_id ?? null],
    );
    await audit('system', parentId, 'subscription_event', { type: e.type, plan, status });
  }),
);

// ---------- One-click unsubscribe from learning offers (Spam Act) ----------
webhooks.get(
  '/unsubscribe/:role/:token',
  h(async (req, res) => {
    const table = req.params.role === 'teacher' ? 'teachers' : 'parents';
    await q(`UPDATE ${table} SET offers_opt_in = false WHERE unsubscribe_token = $1`, [String(req.params.token)]);
    res.type('html').send('<p style="font-family:sans-serif">You won\'t get any more learning offers from Peerpod. Safety alerts are not affected.</p>');
  }),
);

// ---------- Public website waitlist (Spam Act consent recorded) ----------
webhooks.post(
  '/waitlist',
  express.json({ limit: '16kb' }),
  rateLimit(10, 60 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ email, consent: z.boolean() }), req.body);
    if (!b.consent) throw bad('consent_required', 'Please confirm you agree to receive launch updates.');
    const ins = await one<{ id: string }>(
      `INSERT INTO waitlist (email, marketing_consent, consented_at) VALUES ($1, true, now())
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [b.email],
    );
    return { ok: true, alreadyJoined: !ins };
  }),
);
