import { addRisk } from '../risk.ts';
import { Router } from 'express';
import { z } from 'zod';
import { audit, bad, checkPassword, createSession, endAllSessions, endSession, forbidden, hashPassword, HttpError, newCode, newDigits, notFound, rateLimit, requireRole, sha256 } from '../auth.ts';
import { config } from '../config.ts';
import { one, q, tx } from '../db.ts';
import { h, parse, email, password, hhmm, uuid } from '../http.ts';
import { deliverEmailNow, queueEmail } from '../mailer.ts';
import { startCheck } from '../providers/idv.ts';
import { isValidExpoPushToken, registerPushToken, removePushToken } from '../providers/push.ts';
import { deleteImage } from '../providers/storage.ts';
import { publish } from '../realtime.ts';
import { ageFromBirthYear, familyIsActive, getDailyUsage, MAX_AGE, MIN_AGE } from '../services.ts';
import { messageView, type MessageRow } from '../messaging.ts';

export const parents = Router();
const auth = requireRole('parent');
const me = (req: { session?: { subjectId: string } }) => req.session!.subjectId;

async function ownChild(parentId: string, childId: string) {
  const c = await one(`SELECT * FROM children WHERE id = $1 AND parent_id = $2`, [childId, parentId]);
  if (!c) throw notFound('Child not found');
  return c;
}

async function sendEmailCode(parentId: string, to: string) {
  const code = newDigits(6);
  await q(`UPDATE parents SET email_code_hash = $2, email_code_expires = now() + interval '30 minutes' WHERE id = $1`, [parentId, sha256(code)]);
  const mailId = await queueEmail(to, 'Your Peerpod verification code', `Your Peerpod code is ${code}. It expires in 30 minutes.\n\nIf you didn't sign up for Peerpod, ignore this email.`, 'account');
  return deliverEmailNow(mailId);
}

// ---------- Sign up / sign in ----------

parents.post(
  '/register',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(
      z.object({ name: z.string().trim().min(2).max(100), email, password, mobile: z.string().trim().min(8).max(20), offersOptIn: z.boolean().default(false), timezone: z.string().default(config.defaultTimezone) }),
      req.body,
    );
    if (await one(`SELECT 1 FROM parents WHERE email = $1`, [b.email])) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Try signing in.');
    const p = await one<{ id: string }>(
      `INSERT INTO parents (email, password_hash, name, mobile, timezone, offers_opt_in, offers_opt_in_at) VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6 THEN now() END) RETURNING id`,
      [b.email, await hashPassword(b.password), b.name, b.mobile, b.timezone, b.offersOptIn],
    );
    const mail = await sendEmailCode(p!.id, b.email);
    await audit('parent', p!.id, 'register', { offersOptIn: b.offersOptIn });
    return {
      token: await createSession('parent', p!.id),
      parentId: p!.id,
      emailSent: mail.sent,
      ...(mail.sent ? {} : { emailWarning: "We created your account, but couldn't deliver the email right now. Check the server's email settings and tap Send a new code." }),
    };
  }),
);

parents.post(
  '/login',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ email, password: z.string() }), req.body);
    const p = await one<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM parents WHERE email = $1`, [b.email]);
    if (!p || !(await checkPassword(b.password, p.password_hash))) throw new HttpError(401, 'bad_login', 'Email or password is incorrect.');
    return { token: await createSession('parent', p.id) };
  }),
);

parents.post('/logout', auth, h(async (req) => {
  const token = typeof req.body?.pushToken === 'string' ? req.body.pushToken : undefined;
  if (token) await removePushToken(token, me(req));
  return endSession(req.token!);
}));

parents.post(
  '/push-token',
  auth,
  h(async (req) => {
    const b = parse(z.object({ token: z.string().trim().min(10).max(200), platform: z.string().max(20).optional() }), req.body);
    if (!isValidExpoPushToken(b.token)) throw bad('bad_push_token', 'Invalid push token.');
    await registerPushToken('parent', me(req), b.token, b.platform);
  }),
);

parents.post(
  '/verify-email',
  auth,
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const ok = await one(`UPDATE parents SET email_verified_at = now(), email_code_hash = NULL WHERE id = $1 AND email_code_hash = $2 AND email_code_expires > now() RETURNING id`, [me(req), sha256(b.code)]);
    if (!ok) throw bad('bad_code', 'That code is wrong or has expired.');
  }),
);

parents.post(
  '/resend-email-code',
  auth,
  rateLimit(3, 15 * 60_000),
  h(async (req) => {
    const p = await one<{ email: string }>(`SELECT email FROM parents WHERE id = $1`, [me(req)]);
    const mail = await sendEmailCode(me(req), p!.email);
    if (!mail.sent) {
      throw new HttpError(502, 'email_delivery_failed', "We couldn't send the verification email right now. Please check the server's email settings or try again.");
    }
    return { sent: true, mode: mail.mode };
  }),
);

// ---------- Profile ----------

parents.get(
  '/me',
  auth,
  h(async (req) => {
    const p = await one(
      `SELECT id, name, email, mobile, timezone, email_verified_at, idv_status, idv_ref, idv_verified_at, offers_opt_in FROM parents WHERE id = $1`,
      [me(req)],
    );
    const children = await q(
      `SELECT id, first_name, birth_year, avatar, age_check_status, recheck_reason, status, invite_code, quiet_from, quiet_to, daily_limit_mins, location_sharing_enabled,
              (SELECT count(*)::int FROM conduct_holds h WHERE h.child_id = children.id AND h.status = 'open' AND h.kind = 'parent_review') AS holds_to_review,
              (SELECT count(*)::int FROM conduct_holds h WHERE h.child_id = children.id AND h.status = 'open' AND h.kind = 'apology') AS apologies_owed
         FROM children WHERE parent_id = $1 ORDER BY created_at`,
      [me(req)],
    );
    const subscription = await one(`SELECT plan, status, expires_at FROM subscriptions WHERE parent_id = $1`, [me(req)]);
    const unread = await one<{ n: number }>(`SELECT count(*)::int AS n FROM alerts WHERE parent_id = $1 AND read_at IS NULL`, [me(req)]);
    const latestMail = p && !p.email_verified_at
      ? await one<{ sent_at: string | null; last_error: string | null }>(
          `SELECT sent_at, last_error FROM email_outbox WHERE to_address = $1 AND category = 'account' ORDER BY created_at DESC LIMIT 1`,
          [p.email],
        )
      : null;
    const emailDeliveryStatus = !p || p.email_verified_at
      ? 'sent'
      : latestMail?.sent_at
        ? 'sent'
        : latestMail?.last_error
          ? 'failed'
          : 'pending';
    return { parent: p ? { ...p, emailDeliveryStatus } : null, children, subscription: subscription ?? null, planActive: await familyIsActive(me(req)), unreadAlerts: unread!.n };
  }),
);

parents.patch(
  '/me',
  auth,
  h(async (req) => {
    const b = parse(z.object({ offersOptIn: z.boolean().optional(), timezone: z.string().optional(), name: z.string().trim().min(2).optional() }), req.body);
    if (b.offersOptIn !== undefined) {
      await q(`UPDATE parents SET offers_opt_in = $2, offers_opt_in_at = CASE WHEN $2 THEN now() ELSE offers_opt_in_at END WHERE id = $1`, [me(req), b.offersOptIn]);
      await audit('parent', me(req), b.offersOptIn ? 'offers_opt_in' : 'offers_opt_out');
    }
    if (b.timezone) await q(`UPDATE parents SET timezone = $2 WHERE id = $1`, [me(req), b.timezone]);
    if (b.name) await q(`UPDATE parents SET name = $2 WHERE id = $1`, [me(req), b.name]);
  }),
);

// ---------- Adult ID check ----------

parents.post(
  '/verification/start',
  auth,
  h(async (req) => {
    const p = await one<{ email_verified_at: string | null; idv_status: string }>(`SELECT email_verified_at, idv_status FROM parents WHERE id = $1`, [me(req)]);
    if (!p!.email_verified_at) throw forbidden('Please confirm your email first.');
    if (p!.idv_status === 'verified') return { status: 'verified' };
    const s = await startCheck('adult');
    if (s.immediate) {
      await q(`UPDATE parents SET idv_status = 'verified', idv_ref = $2, idv_verified_at = now() WHERE id = $1`, [me(req), s.ref]);
      return { status: 'verified', ref: s.ref };
    }
    await q(`UPDATE parents SET idv_status = 'pending', idv_ref = $2 WHERE id = $1`, [me(req), s.ref]);
    return { status: 'pending', url: s.url };
  }),
);

// ---------- Children ----------

parents.post(
  '/children',
  auth,
  h(async (req) => {
    const b = parse(z.object({ firstName: z.string().trim().min(1).max(40), birthYear: z.number().int(), avatar: z.string().max(8).default('🦊'), guardianConfirmed: z.literal(true) }), req.body);
    const p = await one<{ idv_status: string }>(`SELECT idv_status FROM parents WHERE id = $1`, [me(req)]);
    if (p!.idv_status !== 'verified') throw forbidden('Please finish your ID check first.');
    const age = ageFromBirthYear(b.birthYear);
    if (age < MIN_AGE || age > MAX_AGE) throw bad('age', `Peerpod is for ages ${MIN_AGE} to ${MAX_AGE}.`);
    const c = await one(`INSERT INTO children (parent_id, first_name, birth_year, avatar, invite_code) VALUES ($1,$2,$3,$4,$5) RETURNING id, first_name, birth_year, avatar, invite_code, age_check_status, status`, [
      me(req),
      b.firstName,
      b.birthYear,
      b.avatar,
      newCode(8),
    ]);
    await audit('parent', me(req), 'add_child', { childId: c.id });
    return c;
  }),
);

parents.patch(
  '/children/:id',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const b = parse(
      z.object({
        avatar: z.string().max(8).optional(),
        quietFrom: hhmm.optional(),
        quietTo: hhmm.optional(),
        dailyLimitMins: z.number().int().min(15).max(600).optional(),
        locationSharingEnabled: z.boolean().optional(),
      }),
      req.body,
    );
    await q(
      `UPDATE children
          SET avatar = COALESCE($2, avatar),
              quiet_from = COALESCE($3, quiet_from),
              quiet_to = COALESCE($4, quiet_to),
              daily_limit_mins = COALESCE($5, daily_limit_mins),
              location_sharing_enabled = COALESCE($6, location_sharing_enabled)
        WHERE id = $1`,
      [c.id, b.avatar ?? null, b.quietFrom ?? null, b.quietTo ?? null, b.dailyLimitMins ?? null, b.locationSharingEnabled ?? null],
    );
    if (b.locationSharingEnabled !== undefined) {
      await audit('parent', me(req), b.locationSharingEnabled ? 'location_sharing_enabled' : 'location_sharing_disabled', { childId: c.id });
      publish([c.id], { type: 'location:toggle', enabled: b.locationSharingEnabled });
    }
  }),
);

// Authorised parent/guardian location check-ins for their own child only.
parents.get(
  '/children/:id/location',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const history = await q(
      `SELECT id, lat, lng, accuracy_m, label, recorded_at
         FROM child_locations
        WHERE child_id = $1
        ORDER BY recorded_at DESC
        LIMIT 10`,
      [c.id],
    );
    return { enabled: !!c.location_sharing_enabled, latest: history[0] ?? null, history };
  }),
);

parents.delete(
  '/children/:id/location',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    await q(`DELETE FROM child_locations WHERE child_id = $1`, [c.id]);
    await audit('parent', me(req), 'clear_child_locations', { childId: c.id });
    return { ok: true };
  }),
);

parents.post(
  '/children/:id/age-check/start',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    if (c.age_check_status === 'passed') return { status: 'passed' };
    const s = await startCheck('under16');
    if (s.immediate) {
      await q(`UPDATE children SET age_check_status = 'passed', age_check_ref = $2, recheck_cleared_at = CASE WHEN recheck_reason IS NOT NULL THEN now() ELSE recheck_cleared_at END, recheck_reason = NULL WHERE id = $1`, [c.id, s.ref]);
      return { status: 'passed' };
    }
    await q(`UPDATE children SET age_check_status = 'pending', age_check_ref = $2 WHERE id = $1`, [c.id, s.ref]);
    return { status: 'pending', url: s.url };
  }),
);

// A one-time code the parent shows/reads to the child to sign in their phone.
parents.post(
  '/children/:id/pairing-code',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    if (c.age_check_status !== 'passed') throw forbidden('Finish the age check first.');
    if (!(await familyIsActive(me(req)))) throw forbidden('Start your family plan first.');
    const code = newCode(8);
    await q(`INSERT INTO pairing_codes (code_hash, child_id, expires_at) VALUES ($1,$2, now() + interval '15 minutes')`, [sha256(code), c.id]);
    return { code, expiresInMinutes: 15 };
  }),
);

parents.post(
  '/children/:id/sign-out-devices',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    await endAllSessions(c.id);
  }),
);

// Everything a parent can see about their child's activity.
parents.get(
  '/children/:id/overview',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const friends = await q(
      `SELECT f.id AS friendship_id, f.status, o.id AS child_id, o.first_name, o.avatar, o.status AS child_status
         FROM friendships f JOIN children o ON o.id = CASE WHEN f.child_a = $1 THEN f.child_b ELSE f.child_a END
        WHERE (f.child_a = $1 OR f.child_b = $1) AND f.status IN ('active','pending','blocked') ORDER BY o.first_name`,
      [c.id],
    );
    const chats = await q(
      `SELECT ch.id, ch.kind, ch.title, (SELECT count(*)::int FROM chat_members m2 WHERE m2.chat_id = ch.id) AS members
         FROM chats ch JOIN chat_members m ON m.chat_id = ch.id WHERE m.member_type = 'child' AND m.member_id = $1`,
      [c.id],
    );
    const classes = await q(
      `SELECT cl.id, cl.name, cl.year_level, t.name AS teacher, t.school_name FROM class_enrolments e JOIN classes cl ON cl.id = e.class_id JOIN teachers t ON t.id = cl.teacher_id WHERE e.child_id = $1`,
      [c.id],
    );
    const strikes = await one<{ n: number }>(`SELECT count(*)::int AS n FROM strikes WHERE child_id = $1 AND at > now() - interval '30 days'`, [c.id]);
    const usage = await getDailyUsage(c.id);
    return { child: c, friends, chats, classes, warnings30d: strikes!.n, usage };
  }),
);

// ---------- Friend approvals ----------

parents.get(
  '/approvals',
  auth,
  h(async (req) => {
    return q(
      `SELECT DISTINCT ON (f.id) f.id, f.created_at, mine.id AS child_id, mine.first_name AS child_name, other.first_name AS friend_name, other.avatar AS friend_avatar,
              op.idv_status = 'verified' AS friend_parent_verified, other.age_check_status = 'passed' AS friend_age_checked
         FROM friendships f
         JOIN children mine ON mine.parent_id = $1 AND mine.id IN (f.child_a, f.child_b)
         JOIN children other ON other.id = CASE WHEN f.child_a = mine.id THEN f.child_b ELSE f.child_a END
         JOIN parents op ON op.id = other.parent_id
        WHERE f.status = 'pending' AND ((f.child_a = mine.id AND NOT f.a_parent_approved) OR (f.child_b = mine.id AND NOT f.b_parent_approved))
        ORDER BY f.id, f.created_at`,
      [me(req)],
    );
  }),
);

parents.post(
  '/approvals/:id',
  auth,
  h(async (req) => {
    const { decision } = parse(z.object({ decision: z.enum(['approve', 'decline']) }), req.body);
    const id = parse(uuid, req.params.id);
    return tx(async (db) => {
      const f = await one(
        `SELECT f.*, a.parent_id AS a_parent, b.parent_id AS b_parent, a.first_name AS a_name, b.first_name AS b_name, a.avatar AS a_avatar, b.avatar AS b_avatar
           FROM friendships f JOIN children a ON a.id = f.child_a JOIN children b ON b.id = f.child_b WHERE f.id = $1 FOR UPDATE OF f`,
        [id],
        db,
      );
      if (!f || f.status !== 'pending' || (f.a_parent !== me(req) && f.b_parent !== me(req))) throw notFound();
      if (decision === 'decline') {
        await q(`UPDATE friendships SET status = 'declined' WHERE id = $1`, [id], db);
        publish([f.child_a, f.child_b], { type: 'friends:update' });
        return { status: 'declined' };
      }
      const sameParent = f.a_parent === f.b_parent;
      const u = sameParent
        ? await one(
            `UPDATE friendships SET a_parent_approved = true, b_parent_approved = true WHERE id = $1 RETURNING a_parent_approved, b_parent_approved`,
            [id],
            db,
          )
        : await one(
            `UPDATE friendships SET ${f.a_parent === me(req) ? 'a_parent_approved' : 'b_parent_approved'} = true WHERE id = $1 RETURNING a_parent_approved, b_parent_approved`,
            [id],
            db,
          );
      if (u.a_parent_approved && u.b_parent_approved) {
        await q(`UPDATE friendships SET status = 'active' WHERE id = $1`, [id], db);
        const chat = await one(`INSERT INTO chats (kind, friendship_id) VALUES ('friend', $1) ON CONFLICT (friendship_id) DO UPDATE SET kind = 'friend' RETURNING id`, [id], db);
        await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2),($1,'child',$3) ON CONFLICT DO NOTHING`, [chat.id, f.child_a, f.child_b], db);
        publish([f.child_a, f.child_b], { type: 'friends:update' });
        return { status: 'active' };
      }
      return { status: 'waiting_for_other_parent' };
    });
  }),
);

// Parent blocks one of their child's friends for good.
parents.post(
  '/children/:id/friends/:friendshipId/block',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const r = await one(`UPDATE friendships SET status = 'blocked' WHERE id = $1 AND $2 IN (child_a, child_b) RETURNING child_a, child_b`, [parse(uuid, req.params.friendshipId), c.id]);
    if (!r) throw notFound();
    await addRisk(r.child_a === c.id ? r.child_b : r.child_a, 'blocked_by_family', null);
    publish([r.child_a, r.child_b], { type: 'friends:update' });
    await audit('parent', me(req), 'block_friend', { friendshipId: req.params.friendshipId });
  }),
);

// ---------- Classes ----------

parents.post(
  '/children/:id/classes',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const { joinCode } = parse(z.object({ joinCode: z.string().trim().toUpperCase() }), req.body);
    const cl = await one(`SELECT cl.id, cl.name FROM classes cl JOIN teachers t ON t.id = cl.teacher_id WHERE cl.join_code = $1 AND t.status = 'approved'`, [joinCode]);
    if (!cl) throw notFound('No class with that code.');
    await tx(async (db) => {
      await q(`INSERT INTO class_enrolments (class_id, child_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [cl.id, c.id], db);
      const chat = await one(`SELECT id FROM chats WHERE class_id = $1`, [cl.id], db);
      if (chat) await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2) ON CONFLICT DO NOTHING`, [chat.id, c.id], db);
    });
    publish([c.id], { type: 'class:update' });
    return { classId: cl.id, name: cl.name };
  }),
);

// Read-only visibility for parents into class chats their child is enrolled in.
parents.get(
  '/children/:id/classes/:classId/chat',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    const classId = parse(uuid, req.params.classId);
    const enrolled = await one(
      `SELECT cl.name, ch.id AS chat_id FROM class_enrolments e JOIN classes cl ON cl.id = e.class_id LEFT JOIN chats ch ON ch.class_id = cl.id
        WHERE e.child_id = $1 AND e.class_id = $2`,
      [c.id, classId],
    );
    if (!enrolled) throw notFound('Class not found');
    if (!enrolled.chat_id) return { className: enrolled.name, messages: [] };
    const rows = await q<MessageRow & { sender_name: string }>(
      `SELECT m.*, COALESCE(c.first_name, t.name) AS sender_name FROM messages m
         LEFT JOIN children c ON m.sender_type = 'child' AND c.id = m.sender_id
         LEFT JOIN teachers t ON m.sender_type = 'teacher' AND t.id = m.sender_id
        WHERE m.chat_id = $1 AND m.deleted_at IS NULL ORDER BY m.created_at ASC LIMIT 100`,
      [enrolled.chat_id],
    );
    return {
      className: enrolled.name,
      messages: rows.map((m) => messageView(m, { type: 'child', id: c.id })),
    };
  }),
);

// ---------- Alerts ----------

parents.get(
  '/alerts',
  auth,
  h(async (req) => {
    // Parents can read the text of a blocked message about their own child.
    // Blocked photos are never shown to parents (only to the safety team / police).
    return q(
      `SELECT a.id, a.kind, a.tier, a.category, a.sender_label, a.action, a.next_step, a.read_at, a.created_at, a.child_id, a.reportable, a.reported_at,
              CASE WHEN m.image_key IS NULL THEN m.body END AS message_text, m.image_key IS NOT NULL AS was_photo
         FROM alerts a LEFT JOIN messages m ON m.id = a.message_id WHERE a.parent_id = $1 ORDER BY a.created_at DESC LIMIT 200`,
      [me(req)],
    );
  }),
);

parents.post('/alerts/read', auth, h(async (req) => q(`UPDATE alerts SET read_at = now() WHERE parent_id = $1 AND read_at IS NULL`, [me(req)]).then(() => ({ ok: true }))));

// ---------- Learning ----------

parents.get(
  '/learning',
  auth,
  h(async (req) => {
    const library = await q(
      `SELECT i.id, i.title, i.subject, i.year_level, i.format, i.price_cents, i.url, i.emoji, p.name AS publisher, p.verified_at IS NOT NULL AS publisher_verified
         FROM library_items i JOIN publishers p ON p.id = i.publisher_id WHERE i.approved AND p.verified_at IS NOT NULL ORDER BY i.created_at DESC LIMIT 100`,
    );
    const requests = await q(
      `SELECT r.created_at, c.first_name AS child_name, i.id AS item_id, i.title, i.price_cents, i.format, i.url, p.name AS publisher, t.name AS teacher
         FROM parent_requests r JOIN children c ON c.id = r.child_id AND c.parent_id = $1
         JOIN library_items i ON i.id = r.item_id JOIN publishers p ON p.id = i.publisher_id
         JOIN classes cl ON cl.id = r.class_id JOIN teachers t ON t.id = cl.teacher_id ORDER BY r.created_at DESC`,
      [me(req)],
    );
    const p = await one<{ offers_opt_in: boolean }>(`SELECT offers_opt_in FROM parents WHERE id = $1`, [me(req)]);
    const offers = p!.offers_opt_in
      ? await q(
          `SELECT o.id, o.title, o.body, o.audience_year, o.audience_subject, o.sent_at, d.opened_at, pb.name AS publisher
             FROM offer_deliveries d JOIN offers o ON o.id = d.offer_id JOIN publishers pb ON pb.id = o.publisher_id
            WHERE d.recipient_type = 'parent' AND d.recipient_id = $1 ORDER BY o.sent_at DESC LIMIT 50`,
          [me(req)],
        )
      : [];
    return { library, requests, offersOptIn: p!.offers_opt_in, offers };
  }),
);

parents.post(
  '/offers/:id/open',
  auth,
  h(async (req) => {
    await q(`UPDATE offer_deliveries SET opened_at = COALESCE(opened_at, now()) WHERE offer_id = $1 AND recipient_type = 'parent' AND recipient_id = $2`, [parse(uuid, req.params.id), me(req)]);
  }),
);

// ---------- Subscription ----------

parents.get('/subscription', auth, h(async (req) => (await one(`SELECT plan, status, expires_at, provider FROM subscriptions WHERE parent_id = $1`, [me(req)])) ?? { status: 'none' }));

// Development only: stands in for the App Store / Google Play purchase so the
// whole app can be tested. In production, plans only change via the
// /webhooks/subscriptions call from your billing service.
parents.post(
  '/subscription/dev-start',
  auth,
  h(async (req) => {
    if (config.isProd) throw forbidden('Purchases go through the App Store or Google Play.');
    const { plan } = parse(z.object({ plan: z.enum(['monthly', 'yearly']) }), req.body);
    await q(
      `INSERT INTO subscriptions (parent_id, plan, status, expires_at, provider) VALUES ($1,$2,'trial', now() + interval '14 days','dev')
       ON CONFLICT (parent_id) DO UPDATE SET plan = $2, status = 'trial', expires_at = now() + interval '14 days', provider = 'dev', updated_at = now()`,
      [me(req), plan],
    );
    return one(`SELECT plan, status, expires_at FROM subscriptions WHERE parent_id = $1`, [me(req)]);
  }),
);

// ---------- Data rights ----------

parents.get(
  '/export',
  auth,
  h(async (req) => {
    const parent = await one(`SELECT id, name, email, mobile, timezone, created_at, idv_status, idv_verified_at, offers_opt_in FROM parents WHERE id = $1`, [me(req)]);
    const children = await q(`SELECT * FROM children WHERE parent_id = $1`, [me(req)]);
    const ids = children.map((c) => c.id);
    const messages = await q(
      `SELECT m.chat_id, m.sender_id AS child_id, c.first_name AS child_name, m.body, m.state, m.category, m.created_at
         FROM messages m JOIN children c ON c.id = m.sender_id
        WHERE m.sender_type = 'child' AND m.sender_id = ANY($1::uuid[]) ORDER BY m.created_at`,
      [ids],
    );
    const alerts = await q(`SELECT kind, tier, category, action, created_at FROM alerts WHERE parent_id = $1 ORDER BY created_at`, [me(req)]);
    const childLocations = await q(
      `SELECT l.child_id, c.first_name AS child_name, l.lat, l.lng, l.accuracy_m, l.label, l.recorded_at
         FROM child_locations l JOIN children c ON c.id = l.child_id
        WHERE c.parent_id = $1 ORDER BY l.recorded_at DESC LIMIT 500`,
      [me(req)],
    );
    const subscription = await one(`SELECT plan, status, expires_at FROM subscriptions WHERE parent_id = $1`, [me(req)]);
    await audit('parent', me(req), 'export');
    return { exportedAt: new Date().toISOString(), parent, children, messagesSentByChildren: messages, childLocations, alerts, subscription };
  }),
);

parents.delete(
  '/children/:id',
  auth,
  h(async (req) => {
    const c = await ownChild(me(req), parse(uuid, req.params.id));
    await deleteChild(c.id);
    await audit('parent', me(req), 'delete_child', { childId: c.id });
  }),
);

parents.delete(
  '/me',
  auth,
  h(async (req) => {
    const kids = await q<{ id: string }>(`SELECT id FROM children WHERE parent_id = $1`, [me(req)]);
    for (const k of kids) await deleteChild(k.id);
    await endAllSessions(me(req));
    await q(`DELETE FROM parents WHERE id = $1`, [me(req)]);
    await audit('parent', me(req), 'delete_account');
  }),
);

// Deletes a child and their messages, except messages held for an open safety case.
async function deleteChild(childId: string) {
  const imgs = await q<{ image_key: string }>(`SELECT image_key FROM messages WHERE sender_type = 'child' AND sender_id = $1 AND image_key IS NOT NULL AND NOT held`, [childId]);
  await tx(async (db) => {
    await q(`DELETE FROM messages WHERE sender_type = 'child' AND sender_id = $1 AND NOT held`, [childId], db);
    await q(`DELETE FROM chat_members WHERE member_type = 'child' AND member_id = $1`, [childId], db);
    await q(`DELETE FROM sessions WHERE subject_id = $1`, [childId], db);
    await q(`DELETE FROM children WHERE id = $1`, [childId], db);
  });
  for (const i of imgs) await deleteImage(i.image_key);
}

