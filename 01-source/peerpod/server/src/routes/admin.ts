import { Router } from 'express';
import { z } from 'zod';
import { audit, checkPassword, createSession, endAllSessions, hashPassword, HttpError, notFound, rateLimit, requireRole, bad } from '../auth.ts';
import { one, q, tx } from '../db.ts';
import { h, parse, email, password, uuid } from '../http.ts';
import { queueEmail } from '../mailer.ts';
import { readImage } from '../providers/storage.ts';
import { publish } from '../realtime.ts';
import { createAlert, publicUrl } from '../services.ts';
import { runJobs } from '../jobs.ts';
import { importClassrooms, importStudents } from './imports.ts';

// Peerpod's own safety & operations team.
export const admin = Router();
const auth = requireRole('admin');
const me = (req: { session?: { subjectId: string } }) => req.session!.subjectId;

// Offers each publisher may send per calendar month, by plan. Adjust to your pricing.
export const OFFER_CAPS: Record<string, number> = { starter: 1, growth: 3, school_partner: 3 };

admin.post(
  '/login',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ email, password: z.string() }), req.body);
    const a = await one<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM admins WHERE email = $1`, [b.email]);
    if (!a || !(await checkPassword(b.password, a.password_hash))) throw new HttpError(401, 'bad_login', 'Email or password is incorrect.');
    return { token: await createSession('admin', a.id) };
  }),
);

// ---------- Safety review queue ----------

admin.get(
  '/cases',
  auth,
  h(async (req) => {
    const status = req.query.status === 'closed' ? ['confirmed', 'dismissed'] : ['open'];
    return q(
      `SELECT mc.*, m.body, m.image_key, m.chat_id, m.created_at AS message_at,
              COALESCE(c.first_name, t.name) AS subject_name, c.parent_id AS subject_parent_id,
              mc.due_by < now() AND mc.status = 'open' AS overdue
         FROM moderation_cases mc LEFT JOIN messages m ON m.id = mc.message_id
         LEFT JOIN children c ON mc.subject_type = 'child' AND c.id = mc.subject_id
         LEFT JOIN teachers t ON mc.subject_type = 'teacher' AND t.id = mc.subject_id
        WHERE mc.status = ANY($1) ORDER BY mc.due_by LIMIT 200`,
      [status],
    );
  }),
);

admin.post(
  '/cases/:id/resolve',
  auth,
  h(async (req) => {
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ decision: z.enum(['confirm', 'dismiss']), notes: z.string().max(2000).optional() }), req.body);
    const c = await one(`SELECT * FROM moderation_cases WHERE id = $1 AND status = 'open'`, [id]);
    if (!c) throw notFound('Open case not found');
    await tx(async (db) => {
      await q(`UPDATE moderation_cases SET status = $2, notes = COALESCE($3, notes), resolved_by = $4, resolved_at = now() WHERE id = $1`, [id, b.decision === 'confirm' ? 'confirmed' : 'dismissed', b.notes ?? null, me(req)], db);
      if (c.tier === 'support') return; // wellbeing follow-up, no account action
      if (c.subject_type === 'child') {
        const child = await one(`SELECT id, parent_id, first_name FROM children WHERE id = $1`, [c.subject_id], db);
        if (!child) return;
        if (b.decision === 'confirm') {
          await q(`UPDATE children SET status = 'banned' WHERE id = $1`, [child.id], db);
          await q(`UPDATE friendships SET status = 'blocked' WHERE (child_a = $1 OR child_b = $1) AND status = 'active'`, [child.id], db);
          await createAlert({ parentId: child.parent_id, childId: child.id, kind: 'safety', tier: c.tier, category: c.category, action: `Our safety team reviewed ${child.first_name}'s account and confirmed a serious breach of the safety rules (${String(c.category).toLowerCase()}). The account is now closed for messaging.`, nextStep: 'Reply to this email if you would like to appeal.' }, db);
        } else {
          // Restore only if no other open case is pending for them.
          const other = await one(`SELECT 1 FROM moderation_cases WHERE subject_id = $1 AND status = 'open' AND id <> $2 AND tier <> 'support'`, [child.id, id], db);
          if (!other) await q(`UPDATE children SET status = 'active' WHERE id = $1 AND status = 'suspended'`, [child.id], db);
          await createAlert({ parentId: child.parent_id, childId: child.id, kind: 'account', action: `Our safety team reviewed ${child.first_name}'s account. No further action: ${other ? 'one other review is still open.' : 'messaging is back on.'}`, email: true }, db);
        }
        publish([child.id], { type: 'friends:update' });
      } else {
        await q(`UPDATE teachers SET status = $2 WHERE id = $1`, [c.subject_id, b.decision === 'confirm' ? 'rejected' : 'approved'], db);
        if (b.decision === 'confirm') await endAllSessions(c.subject_id);
      }
    });
    await audit('admin', me(req), 'resolve_case', { caseId: id, decision: b.decision });
  }),
);

// Reviewers can view flagged photos, except matches against known abuse
// material, which are preserved for police and never displayed.
admin.get('/media/:caseId', auth, async (req, res, next) => {
  try {
    const c = await one(`SELECT m.image_key, mc.category FROM moderation_cases mc JOIN messages m ON m.id = mc.message_id WHERE mc.id = $1`, [req.params.caseId]);
    if (!c?.image_key || c.category === 'Known child abuse material') throw notFound();
    await audit('admin', me(req), 'view_flagged_media', { caseId: req.params.caseId });
    res.setHeader('content-type', c.image_key.endsWith('.png') ? 'image/png' : 'image/jpeg');
    res.send(await readImage(c.image_key));
  } catch (e) {
    next(e);
  }
});

// ---------- Teachers ----------

admin.get('/teachers', auth, h(async () => q(`SELECT id, name, email, registration_number, registration_state, school_name, school_contact_email, status, can_manage_shop, school_id, created_at FROM teachers ORDER BY status = 'pending' DESC, created_at DESC`)));

// The school asks (in writing) which staff may run its shop.
admin.post(
  '/teachers/:id/shop-manager',
  auth,
  h(async (req) => {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    const t = await one(`UPDATE teachers SET can_manage_shop = $2 WHERE id = $1 AND school_id IS NOT NULL RETURNING id`, [parse(uuid, req.params.id), enabled]);
    if (!t) throw notFound('Approve the teacher first.');
    await audit('admin', me(req), 'shop_manager', { teacherId: req.params.id, enabled });
  }),
);

// ---------- Schools ----------
admin.get('/schools', auth, h(async () => q(`SELECT s.*, (SELECT count(*)::int FROM teachers t WHERE t.school_id = s.id) AS teachers FROM schools s ORDER BY s.name`)));

admin.patch(
  '/schools/:id',
  auth,
  h(async (req) => {
    const b = parse(
      z.object({
        abn: z.string().regex(/^\d{11}$/, 'must be 11 digits').optional(),
        contactEmail: email.optional(),
        stripeAccountId: z.string().regex(/^acct_\w+$/, 'must look like acct_...').optional(),
        shopEnabled: z.boolean().optional(),
        passStripeFees: z.boolean().optional(),
        deliveryEnabled: z.boolean().optional(),
        deliveryFeeCents: z.number().int().min(0).max(100_000).optional(),
      }),
      req.body,
    );
    const id = parse(uuid, req.params.id);
    const cur = await one(`SELECT abn FROM schools WHERE id = $1`, [id]);
    if (!cur) throw notFound();
    if (b.shopEnabled && !(b.abn ?? cur.abn)) throw bad('abn_needed', 'Add the school ABN before switching the shop on (it appears on receipts).');
    const s = await one(
      `UPDATE schools SET abn = COALESCE($2, abn), contact_email = COALESCE($3, contact_email), stripe_account_id = COALESCE($4, stripe_account_id), shop_enabled = COALESCE($5, shop_enabled), pass_stripe_fees = COALESCE($6, pass_stripe_fees), delivery_enabled = COALESCE($7, delivery_enabled), delivery_fee_cents = COALESCE($8, delivery_fee_cents) WHERE id = $1 RETURNING *`,
      [id, b.abn ?? null, b.contactEmail ?? null, b.stripeAccountId ?? null, b.shopEnabled ?? null, b.passStripeFees ?? null, b.deliveryEnabled ?? null, b.deliveryFeeCents ?? null],
    );
    await audit('admin', me(req), 'update_school', { schoolId: s.id, ...b });
    return s;
  }),
);

admin.post(
  '/teachers/:id',
  auth,
  h(async (req) => {
    const { decision } = parse(z.object({ decision: z.enum(['approve', 'reject', 'suspend']) }), req.body);
    const status = { approve: 'approved', reject: 'rejected', suspend: 'suspended' }[decision];
    const t = await one(`UPDATE teachers SET status = $2, approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END WHERE id = $1 RETURNING email, name, school_name, school_id`, [parse(uuid, req.params.id), status]);
    if (!t) throw notFound();
    // Link the teacher to their school record (created on first approval).
    if (decision === 'approve' && !t.school_id) {
      const school = await one(`INSERT INTO schools (name) VALUES ($1) ON CONFLICT ((lower(name))) DO UPDATE SET name = schools.name RETURNING id`, [t.school_name]);
      await q(`UPDATE teachers SET school_id = $2 WHERE id = $1`, [req.params.id, school.id]);
    }
    if (decision !== 'approve') await endAllSessions(String(req.params.id));
    await queueEmail(t.email, `Your Peerpod teacher account`, decision === 'approve' ? `Hi ${t.name}, your teacher account is approved. You can now create classes.` : `Hi ${t.name}, your teacher account is ${status}. Reply to this email if you think this is a mistake.`, 'account');
    await audit('admin', me(req), `teacher_${decision}`, { teacherId: req.params.id });
  }),
);

// ---------- School administrators (Phase 2) ----------
// The platform team creates a school admin for a school; that admin can then
// approve the school's teachers and run bulk imports for that school only
// (see school-admin.ts). Disabling revokes their sessions immediately.

admin.get('/school-admins', auth, h(async () => q(`SELECT sa.id, sa.email, sa.name, sa.active, sa.school_id, s.name AS school_name, sa.created_at FROM school_admins sa JOIN schools s ON s.id = sa.school_id ORDER BY s.name, sa.name`)));

admin.post(
  '/school-admins',
  auth,
  h(async (req) => {
    const b = parse(z.object({ schoolId: uuid, email, name: z.string().trim().min(2).max(100), password }), req.body);
    const school = await one(`SELECT id, name FROM schools WHERE id = $1`, [b.schoolId]);
    if (!school) throw notFound('School not found');
    if (await one(`SELECT 1 FROM school_admins WHERE email = $1`, [b.email])) throw new HttpError(409, 'email_taken', 'A school administrator with this email already exists.');
    const a = await one(
      `INSERT INTO school_admins (school_id, email, password_hash, name) VALUES ($1,$2,$3,$4) RETURNING id, email, name, active, school_id, created_at`,
      [b.schoolId, b.email, await hashPassword(b.password), b.name],
    );
    await audit('admin', me(req), 'create_school_admin', { schoolAdminId: a.id, schoolId: b.schoolId });
    return { ...a, school_name: school.name };
  }),
);

admin.patch(
  '/school-admins/:id',
  auth,
  h(async (req) => {
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    const a = await one(`UPDATE school_admins SET active = $2 WHERE id = $1 RETURNING id, email, name, active, school_id`, [parse(uuid, req.params.id), active]);
    if (!a) throw notFound('School administrator not found');
    if (!active) await endAllSessions(a.id);
    await audit('admin', me(req), active ? 'enable_school_admin' : 'disable_school_admin', { schoolAdminId: a.id });
    return a;
  }),
);

// ---------- Bulk imports (Phase 2, platform-wide) ----------
// School admins get the same endpoints scoped to their school under
// /school-admin/import/*. CSV formats are documented in imports.ts.

const csvBody = z.object({ csv: z.string().min(1).max(512_000) });

admin.post(
  '/import/classrooms',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => importClassrooms({ type: 'admin', id: me(req) }, parse(csvBody, req.body).csv)),
);

admin.post(
  '/import/students',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => importStudents({ type: 'admin', id: me(req) }, parse(csvBody, req.body).csv)),
);

// ---------- Publishers, library, offers ----------

admin.get('/publishers', auth, h(async () => q(`SELECT * FROM publishers ORDER BY created_at DESC LIMIT 200`)));

admin.post(
  '/publishers',
  auth,
  h(async (req) => {
    const b = parse(z.object({ name: z.string().min(2), abn: z.string().regex(/^\d{11}$/, 'must be 11 digits'), contactEmail: email, plan: z.enum(['starter', 'growth', 'school_partner']), verified: z.boolean().default(false) }), req.body);
    return one(`INSERT INTO publishers (name, abn, contact_email, plan, verified_at) VALUES ($1,$2,$3,$4, CASE WHEN $5 THEN now() END) RETURNING *`, [b.name, b.abn, b.contactEmail, b.plan, b.verified]);
  }),
);

admin.post('/publishers/:id/verify', auth, h(async (req) => q(`UPDATE publishers SET verified_at = now() WHERE id = $1`, [parse(uuid, req.params.id)]).then(() => ({ ok: true }))));

admin.get(
  '/library',
  auth,
  h(async () =>
    q(`SELECT l.*, p.name AS publisher_name FROM library_items l JOIN publishers p ON p.id = l.publisher_id ORDER BY l.created_at DESC LIMIT 200`),
  ),
);

admin.post(
  '/library',
  auth,
  h(async (req) => {
    const b = parse(
      z.object({ publisherId: uuid, title: z.string().min(2), subject: z.string(), yearLevel: z.string(), format: z.string(), priceCents: z.number().int().min(0), url: z.string().url().optional(), emoji: z.string().max(8).default('📘'), approved: z.boolean().default(false) }),
      req.body,
    );
    return one(`INSERT INTO library_items (publisher_id, title, subject, year_level, format, price_cents, url, emoji, approved) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [
      b.publisherId,
      b.title,
      b.subject,
      b.yearLevel,
      b.format,
      b.priceCents,
      b.url ?? null,
      b.emoji,
      b.approved,
    ]);
  }),
);

admin.post('/library/:id/approve', auth, h(async (req) => q(`UPDATE library_items SET approved = true WHERE id = $1`, [parse(uuid, req.params.id)]).then(() => ({ ok: true }))));

// Offers are written by the publisher, checked by Peerpod, and sent BY Peerpod
// to people who opted in. Publishers only ever get counts.
admin.get(
  '/offers',
  auth,
  h(async () =>
    q(
      `SELECT o.*, p.name AS publisher_name,
              (SELECT count(*)::int FROM offer_deliveries d WHERE d.offer_id = o.id) AS delivered,
              (SELECT count(*)::int FROM offer_deliveries d WHERE d.offer_id = o.id AND d.opened_at IS NOT NULL) AS opened
         FROM offers o JOIN publishers p ON p.id = o.publisher_id ORDER BY o.created_at DESC LIMIT 200`,
    ),
  ),
);

admin.post(
  '/offers',
  auth,
  h(async (req) => {
    const b = parse(
      z.object({ publisherId: uuid, title: z.string().min(4).max(120), body: z.string().min(10).max(2000), audienceRole: z.enum(['parent', 'teacher']), audienceYear: z.number().int().min(1).max(12).optional(), audienceSubject: z.string().max(40).optional(), expiresAt: z.string().datetime().optional() }),
      req.body,
    );
    const pub = await one(`SELECT plan, verified_at FROM publishers WHERE id = $1`, [b.publisherId]);
    if (!pub?.verified_at) throw bad('unverified', 'Publisher is not verified.');
    return one(`INSERT INTO offers (publisher_id, title, body, audience_role, audience_year, audience_subject, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [
      b.publisherId,
      b.title,
      b.body,
      b.audienceRole,
      b.audienceYear ? `Year ${b.audienceYear}` : null,
      b.audienceSubject ?? null,
      b.expiresAt ?? null,
    ]);
  }),
);

admin.post(
  '/offers/:id/send',
  auth,
  h(async (req) => {
    const offer = await one(`SELECT o.*, p.plan, p.name AS publisher FROM offers o JOIN publishers p ON p.id = o.publisher_id WHERE o.id = $1`, [parse(uuid, req.params.id)]);
    if (!offer) throw notFound();
    if (offer.sent_at) throw bad('already_sent', 'This offer was already sent.');
    if (offer.expires_at && new Date(offer.expires_at).getTime() < Date.now()) throw bad('offer_expired', 'This offer has expired and can no longer be sent.');
    const sentThisMonth = await one<{ n: number }>(`SELECT count(*)::int AS n FROM offers WHERE publisher_id = $1 AND sent_at >= date_trunc('month', now())`, [offer.publisher_id]);
    if (sentThisMonth!.n >= (OFFER_CAPS[offer.plan] ?? 1)) throw bad('cap_reached', `This publisher's plan allows ${OFFER_CAPS[offer.plan]} offer(s) a month.`);

    let recipients: { id: string; email: string; unsubscribe_token: string }[];
    if (offer.audience_role === 'parent') {
      // Year level is estimated from birth year (Year N ≈ age N+5 or N+6). No tracking, no profiling.
      const year = offer.audience_year ? Number(String(offer.audience_year).replace(/\D/g, '')) : null;
      recipients = await q(
        `SELECT DISTINCT p.id, p.email, p.unsubscribe_token FROM parents p JOIN children c ON c.parent_id = p.id
          WHERE p.offers_opt_in AND ($1::int IS NULL OR (extract(year from now())::int - c.birth_year) BETWEEN $1 + 5 AND $1 + 6)`,
        [year],
      );
    } else {
      recipients = await q(`SELECT id, email, unsubscribe_token FROM teachers WHERE offers_opt_in AND status = 'approved'`);
    }
    await tx(async (db) => {
      await q(`UPDATE offers SET sent_at = now() WHERE id = $1`, [offer.id], db);
      for (const r of recipients) {
        await q(`INSERT INTO offer_deliveries (offer_id, recipient_type, recipient_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [offer.id, offer.audience_role, r.id], db);
      }
    });
    for (const r of recipients) {
      await queueEmail(r.email, `${offer.title} (from ${offer.publisher})`, offer.body, 'offer', publicUrl(`/unsubscribe/${offer.audience_role}/${r.unsubscribe_token}`));
    }
    await audit('admin', me(req), 'send_offer', { offerId: offer.id, recipients: recipients.length });
    return { delivered: recipients.length };
  }),
);

// What a publisher is allowed to see: counts only.
admin.get(
  '/offers/:id/stats',
  auth,
  h(async (req) => one(`SELECT count(*)::int AS delivered, count(opened_at)::int AS opened FROM offer_deliveries WHERE offer_id = $1`, [parse(uuid, req.params.id)])),
);

// Email outbox health: pending/due/dead-letter counts (never message bodies,
// which can contain safety-alert detail) plus a dead-letter retry.
admin.get('/outbox', auth, h(async () => {
  const counts = await one(
    `SELECT count(*) FILTER (WHERE sent_at IS NULL AND attempts < 8)::int AS pending,
            count(*) FILTER (WHERE sent_at IS NULL AND attempts < 8 AND (next_attempt_at IS NULL OR next_attempt_at <= now()))::int AS due,
            count(*) FILTER (WHERE sent_at IS NULL AND attempts >= 8)::int AS dead,
            count(*) FILTER (WHERE sent_at > now() - interval '24 hours')::int AS sent_24h,
            min(created_at) FILTER (WHERE sent_at IS NULL) AS oldest_pending_at
       FROM email_outbox`,
  );
  const dead = await q(
    `SELECT id, to_address, subject, category, attempts, last_error, created_at FROM email_outbox
      WHERE sent_at IS NULL AND attempts >= 8 ORDER BY created_at LIMIT 50`,
  );
  return { ...counts, deadLetters: dead };
}));

admin.post('/outbox/retry', auth, h(async (req) => {
  const rows = await q(
    `UPDATE email_outbox SET attempts = 0, next_attempt_at = NULL, last_error = NULL
      WHERE sent_at IS NULL AND attempts >= 8 RETURNING id`,
  );
  await audit('admin', me(req), 'outbox_retry_dead', { count: rows.length });
  return { requeued: rows.length };
}));

admin.post('/jobs/run', auth, h(async () => runJobs()));

admin.get('/waitlist', auth, h(async () => q(`SELECT id, email, marketing_consent, consented_at, created_at FROM waitlist ORDER BY created_at DESC LIMIT 500`)));

// ---------- New words (slang the filter doesn't know yet) ----------
// Abbreviations kids use that aren't on any list are delivered, flagged to the
// sender's parent, and queued here. Deciding on one applies to every message
// from then on (see applyTermRules in messaging.ts).

admin.get(
  '/terms',
  auth,
  h(async () => ({
    queue: await q(`SELECT term, times_seen, children_count, example, first_seen, last_seen FROM new_terms WHERE reviewed_at IS NULL ORDER BY children_count DESC, times_seen DESC LIMIT 200`),
    rules: await q(`SELECT term, action, category, created_at FROM term_rules ORDER BY created_at DESC LIMIT 500`),
  })),
);

admin.post(
  '/terms',
  auth,
  h(async (req) => {
    const b = parse(
      z.object({
        term: z.string().trim().toLowerCase().regex(/^[a-z]{2,20}$/, 'letters only'),
        action: z.enum(['allow', 'rethink', 'mask', 'hold', 'block']),
        category: z.string().trim().max(60).optional(),
      }),
      req.body,
    );
    const category = b.category || { allow: null, rethink: 'Unkind or blaming', mask: 'Swearing', hold: 'Bullying or put-down', block: 'Blocked word' }[b.action];
    await q(
      `INSERT INTO term_rules (term, action, category, decided_by) VALUES ($1,$2,$3,$4)
       ON CONFLICT (term) DO UPDATE SET action = $2, category = $3, decided_by = $4, created_at = now()`,
      [b.term, b.action, category, req.session!.subjectId],
    );
    await q(`UPDATE new_terms SET reviewed_at = now(), example = NULL WHERE term = $1`, [b.term]);
    await audit('admin', req.session!.subjectId, 'term_rule', { term: b.term, action: b.action });
    return { ok: true };
  }),
);

admin.delete(
  '/terms/:term',
  auth,
  h(async (req) => {
    await q(`DELETE FROM term_rules WHERE term = $1`, [String(req.params.term).toLowerCase()]);
    return { ok: true };
  }),
);
