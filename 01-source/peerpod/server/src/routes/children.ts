import { addRisk, firstTime } from '../risk.ts';
import { Router } from 'express';
import { z } from 'zod';
import { audit, bad, createSession, endSession, forbidden, HttpError, notFound, rateLimit, requireRole, sha256 } from '../auth.ts';
import { one, q, tx } from '../db.ts';
import { h, parse, uuid } from '../http.ts';
import { isValidExpoPushToken, registerPushToken, removePushToken } from '../providers/push.ts';
import { publish } from '../realtime.ts';
import { assertChildCanUse, assertNoHolds, createAlert, familyIsActive, getDailyUsage, recordUsageSeconds } from '../services.ts';
import { publicQuiz } from './classroom.ts';

export const children = Router();
const auth = requireRole('child');
const me = (req: { session?: { subjectId: string } }) => req.session!.subjectId;

// Child's phone signs in with the one-time code from the parent app.
children.post(
  '/pair',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ code: z.string().trim().toUpperCase().min(6).max(12), deviceLabel: z.string().max(60).optional() }), req.body);
    const pc = await one<{ child_id: string }>(`UPDATE pairing_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING child_id`, [sha256(b.code)]);
    if (!pc) throw bad('bad_code', 'That code is wrong or has expired. Ask your parent for a new one.');
    await assertChildCanUse(pc.child_id);
    await audit('child', pc.child_id, 'pair_device', { device: b.deviceLabel });
    // Another phone already signed in: tell the parent (someone else may be using the account).
    const others = await one<{ n: number; parent_id: string; first_name: string }>(
      `SELECT (SELECT count(*)::int FROM sessions WHERE subject_id = c.id AND role = 'child' AND expires_at > now()) AS n, c.parent_id, c.first_name FROM children c WHERE c.id = $1`,
      [pc.child_id],
    );
    if (others && others.n > 0) {
      await addRisk(pc.child_id, 'new_device', b.deviceLabel ?? null);
      await createAlert({ parentId: others.parent_id, childId: pc.child_id, kind: 'safety', tier: null, category: 'New phone signed in', action: `${others.first_name}'s account was just signed in on another phone${b.deviceLabel ? ` ("${b.deviceLabel}")` : ''}.`, nextStep: `If that wasn't you, go to Family and tap "Sign out all phones", then let us know.` });
    }
    return { token: await createSession('child', pc.child_id, b.deviceLabel) };
  }),
);

children.post('/logout', auth, h(async (req) => {
  const token = typeof req.body?.pushToken === 'string' ? req.body.pushToken : undefined;
  if (token) await removePushToken(token, me(req));
  return endSession(req.token!);
}));

children.post(
  '/push-token',
  auth,
  h(async (req) => {
    const b = parse(z.object({ token: z.string().trim().min(10).max(200), platform: z.string().max(20).optional() }), req.body);
    if (!isValidExpoPushToken(b.token)) throw bad('bad_push_token', 'Invalid push token.');
    await registerPushToken('child', me(req), b.token, b.platform);
  }),
);

children.post(
  '/usage',
  auth,
  rateLimit(120, 60 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ seconds: z.number().int().min(1).max(300) }), req.body);
    return recordUsageSeconds(me(req), b.seconds);
  }),
);

// Child safety-help action. It creates a human-review case and alerts the
// child's parent without exposing personal details beyond the parent app.
children.post(
  '/help',
  auth,
  rateLimit(10, 60 * 60_000),
  h(async (req) => {
    const b = parse(
      z.object({
        category: z.enum(['bullying', 'grooming', 'self-harm', 'unsafe-person', 'other']),
        details: z.string().trim().min(5).max(1000),
      }),
      req.body,
    );
    const c = await one<{ parent_id: string; first_name: string }>(
      `SELECT parent_id, first_name FROM children WHERE id = $1`,
      [me(req)],
    );
    if (!c) throw notFound();
    const critical = b.category === 'grooming' || b.category === 'unsafe-person';
    const category = {
      bullying: 'Child requested help: bullying or harm',
      grooming: 'Child requested help: possible grooming',
      'self-harm': 'Child requested help: wellbeing or self-harm',
      'unsafe-person': 'Child requested help: unsafe person or pressure',
      other: 'Child requested help',
    }[b.category];
    await q(
      `INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, reported_by, due_by, notes)
       VALUES ('child',$1,$2,$3,'report',$1,
         CASE WHEN $2 = 'critical' THEN now() + interval '1 hour' ELSE now() + interval '24 hours' END,
         $4)`,
      [me(req), critical ? 'critical' : b.category === 'self-harm' ? 'support' : 'high', category, b.details],
    );
    await createAlert({
      parentId: c.parent_id,
      childId: me(req),
      kind: b.category === 'self-harm' ? 'wellbeing' : 'safety',
      tier: critical ? 'critical' : b.category === 'self-harm' ? 'support' : 'high',
      category,
      action: `${c.first_name} used the Help button and asked for support.`,
      nextStep: critical
        ? 'Check on your child now and contact the safety team or emergency services if they may be in immediate danger.'
        : 'Talk with your child privately and open the Safety section for next steps.',
      email: true,
    });
  }),
);

children.get(
  '/me',
  auth,
  h(async (req) => {
    const c = await one(
      `SELECT c.id, c.first_name, c.avatar, c.invite_code, c.status, c.quiet_from, c.quiet_to, c.daily_limit_mins, c.location_sharing_enabled, c.parent_id FROM children c WHERE c.id = $1`,
      [me(req)],
    );
    if (!c) throw notFound();
    const planActive = await familyIsActive(c.parent_id);
    const hold = await one(`SELECT kind FROM conduct_holds WHERE child_id = $1 AND status = 'open' ORDER BY kind = 'apology' DESC LIMIT 1`, [me(req)]);
    const usage = await getDailyUsage(me(req));
    delete c.parent_id;
    return { ...c, planActive, hold: hold?.kind ?? null, usage };
  }),
);

// Share child's current GPS check-in with their verified parent/guardian only.
children.post(
  '/location',
  auth,
  rateLimit(120, 60 * 60_000),
  h(async (req) => {
    const b = parse(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracyM: z.number().min(0).max(50_000).nullable().optional(),
        label: z.string().trim().max(160).nullable().optional(),
      }),
      req.body,
    );
    const c = await one<{ parent_id: string; location_sharing_enabled: boolean }>(
      `SELECT parent_id, location_sharing_enabled FROM children WHERE id = $1`,
      [me(req)],
    );
    if (!c) throw notFound();
    if (!c.location_sharing_enabled) {
      throw forbidden('Location sharing with your parent is turned off.');
    }
    const row = await one(
      `INSERT INTO child_locations (child_id, lat, lng, accuracy_m, label) VALUES ($1,$2,$3,$4,$5) RETURNING id, lat, lng, accuracy_m, label, recorded_at`,
      [me(req), b.lat, b.lng, b.accuracyM ?? null, b.label || null],
    );
    publish([c.parent_id], { type: 'location:update', childId: me(req) });
    return row;
  }),
);

// ---------- Friends ----------

children.get(
  '/friends',
  auth,
  h(async (req) => {
    return q(
      `SELECT f.id, f.status, f.requested_by = $1 AS requested_by_me, o.id AS child_id, o.first_name, o.avatar, o.status AS child_status
         FROM friendships f JOIN children o ON o.id = CASE WHEN f.child_a = $1 THEN f.child_b ELSE f.child_a END
        WHERE (f.child_a = $1 OR f.child_b = $1) AND f.status IN ('active','pending') ORDER BY f.status, o.first_name`,
      [me(req)],
    );
  }),
);

// Send a friend request using the other child's invite code (shown as a QR code
// on their phone, so this normally happens in person). Both parents must approve.
children.post(
  '/friends',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    await assertChildCanUse(me(req));
    await assertNoHolds(me(req));
    const { inviteCode } = parse(z.object({ inviteCode: z.string().trim().toUpperCase() }), req.body);
    const other = await one<{ id: string; first_name: string; parent_id: string; status: string; age_check_status: string }>(
      `SELECT id, first_name, parent_id, status, age_check_status FROM children WHERE invite_code = $1`,
      [inviteCode],
    );
    if (!other || other.id === me(req) || other.status !== 'active' || other.age_check_status !== 'passed') throw notFound('No one found with that code.');
    const self = await one<{ first_name: string; parent_id: string; status: string }>(`SELECT first_name, parent_id, status FROM children WHERE id = $1`, [me(req)]);
    if (self!.status !== 'active') throw forbidden('Your account is paused.');
    const [a, b] = me(req) < other.id ? [me(req), other.id] : [other.id, me(req)];
    const existing = await one<{ id: string; status: string }>(`SELECT id, status FROM friendships WHERE child_a = $1 AND child_b = $2`, [a, b]);
    if (existing?.status === 'active') return { status: 'active' };
    if (existing?.status === 'blocked') throw notFound('No one found with that code.');
    // Lots of friend requests in a day is a known warning sign.
    const sentToday = await one<{ n: number }>(`SELECT count(*)::int AS n FROM friendships WHERE requested_by = $1 AND created_at > now() - interval '24 hours'`, [me(req)]);
    if (sentToday!.n >= 10) throw new HttpError(429, 'too_many_requests', "That's a lot of friend requests today. Try again tomorrow.");
    if (sentToday!.n === 4 && (await firstTime(`burst:${me(req)}:${new Date().toISOString().slice(0, 10)}`))) {
      await addRisk(me(req), 'friend_request_burst', null);
      await createAlert({ parentId: self!.parent_id, childId: me(req), kind: 'safety', tier: null, category: 'Many friend requests', action: `${self!.first_name} has sent 5 friend requests today.`, nextStep: 'Each one still needs your approval. Have a quick chat about who they are.' });
    }
    const f = await one<{ id: string }>(
      `INSERT INTO friendships (child_a, child_b, requested_by) VALUES ($1,$2,$3)
       ON CONFLICT (child_a, child_b) DO UPDATE SET status = 'pending', a_parent_approved = false, b_parent_approved = false, requested_by = $3, created_at = now()
       RETURNING id`,
      [a, b, me(req)],
    );
    const sameParent = self!.parent_id === other.parent_id;
    const recipients = sameParent
      ? [[self!.parent_id, me(req), other.first_name] as const]
      : [
          [self!.parent_id, me(req), other.first_name] as const,
          [other.parent_id, other.id, self!.first_name] as const,
        ];
    for (const [parent, child, friend] of recipients) {
      await createAlert({
        parentId: parent,
        childId: child,
        kind: 'approval',
        action: `${friend} wants to be friends on Peerpod. Please approve or decline.`,
        nextStep: sameParent
          ? 'Review and approve this friendship once; both children are under your account.'
          : 'Both families must approve before they can chat.',
        email: true,
      });
      publish([parent], { type: 'approval:new' });
    }
    publish([me(req), other.id], { type: 'friends:update' });
    return { status: 'pending', friendshipId: f!.id, friendName: other.first_name };
  }),
);

// Group chats: only with existing approved friends, max 30 people.
children.post(
  '/groups',
  auth,
  h(async (req) => {
    await assertChildCanUse(me(req));
    await assertNoHolds(me(req));
    const b = parse(z.object({ title: z.string().trim().min(1).max(40), avatar: z.string().max(8).default('💬'), memberIds: z.array(uuid).min(1).max(29) }), req.body);
    const friends = await q<{ id: string }>(
      `SELECT CASE WHEN child_a = $1 THEN child_b ELSE child_a END AS id FROM friendships WHERE (child_a = $1 OR child_b = $1) AND status = 'active'`,
      [me(req)],
    );
    const ok = new Set(friends.map((f) => f.id));
    if (!b.memberIds.every((id) => ok.has(id))) throw forbidden('You can only add approved friends to a group.');
    const chat = await tx(async (db) => {
      const ch = await one(`INSERT INTO chats (kind, title, avatar, created_by) VALUES ('group',$1,$2,$3) RETURNING id`, [b.title, b.avatar, me(req)], db);
      for (const id of [me(req), ...new Set(b.memberIds)]) await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2)`, [ch.id, id], db);
      return ch;
    });
    publish([me(req), ...b.memberIds], { type: 'chat:update' });
    return { chatId: chat.id };
  }),
);

// ---------- School ----------

children.get(
  '/classes',
  auth,
  h(async (req) => {
    const classes = await q(
      `SELECT cl.id, cl.name, cl.year_level, cl.subject, t.name AS teacher, t.school_name, ch.id AS chat_id
         FROM class_enrolments e JOIN classes cl ON cl.id = e.class_id JOIN teachers t ON t.id = cl.teacher_id
         LEFT JOIN chats ch ON ch.class_id = cl.id WHERE e.child_id = $1 ORDER BY cl.name`,
      [me(req)],
    );
    const posts = await q(
      `SELECT p.id, p.class_id, p.kind, p.title, p.body, p.due_date, p.max_mark, p.created_at, p.quiz, d.done_at IS NOT NULL AS done,
              s.id AS submission_id, s.status AS submission_status, s.body AS submission_text, s.image_key IS NOT NULL AS submission_photo,
              s.mark, s.feedback, s.auto_score, s.quiz_answers, s.submitted_at, s.returned_at
         FROM class_posts p JOIN class_enrolments e ON e.class_id = p.class_id AND e.child_id = $1
         LEFT JOIN post_done d ON d.post_id = p.id AND d.child_id = $1
         LEFT JOIN submissions s ON s.post_id = p.id AND s.child_id = $1 ORDER BY p.created_at DESC`,
      [me(req)],
    );
    // Students never receive quiz answers until they've done the quiz.
    for (const p of posts) {
      if (p.quiz && p.submission_id) p.correct_answers = p.quiz.map((x: { answer: number }) => x.answer);
      p.quiz = publicQuiz(p.quiz);
    }
    // Teacher-assigned resources. No prices and no buy buttons for children.
    const assigned = await q(
      `SELECT DISTINCT ON (i.id) i.id, i.title, i.subject, i.format, i.emoji, t.name AS assigned_by, cl.id AS class_id, r.created_at IS NOT NULL AS asked_parent
         FROM class_assignments a JOIN class_enrolments e ON e.class_id = a.class_id AND e.child_id = $1
         JOIN classes cl ON cl.id = a.class_id JOIN teachers t ON t.id = cl.teacher_id
         JOIN library_items i ON i.id = a.item_id AND i.approved
         LEFT JOIN parent_requests r ON r.item_id = i.id AND r.child_id = $1`,
      [me(req)],
    );
    return { classes: classes.map((c) => ({ ...c, posts: posts.filter((p) => p.class_id === c.id) })), assigned };
  }),
);

children.post(
  '/posts/:id/done',
  auth,
  h(async (req) => {
    const id = parse(uuid, req.params.id);
    const ok = await one(`SELECT 1 FROM class_posts p JOIN class_enrolments e ON e.class_id = p.class_id AND e.child_id = $2 WHERE p.id = $1 AND p.kind = 'lesson'`, [id, me(req)]);
    if (!ok) throw notFound();
    const { done } = parse(z.object({ done: z.boolean() }), req.body);
    if (done) await q(`INSERT INTO post_done (post_id, child_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, me(req)]);
    else await q(`DELETE FROM post_done WHERE post_id = $1 AND child_id = $2`, [id, me(req)]);
  }),
);

// "Let my parent know" — only works for items a teacher assigned to the child's class.
children.post(
  '/library/:itemId/ask-parent',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const itemId = parse(uuid, req.params.itemId);
    const a = await one<{ class_id: string; title: string; teacher: string }>(
      `SELECT a.class_id, i.title, t.name AS teacher FROM class_assignments a
         JOIN class_enrolments e ON e.class_id = a.class_id AND e.child_id = $2
         JOIN library_items i ON i.id = a.item_id JOIN classes cl ON cl.id = a.class_id JOIN teachers t ON t.id = cl.teacher_id
        WHERE a.item_id = $1 LIMIT 1`,
      [itemId, me(req)],
    );
    if (!a) throw new HttpError(403, 'not_assigned', 'Only resources your teacher assigned can be shared with your parent.');
    const ins = await one(`INSERT INTO parent_requests (child_id, item_id, class_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`, [me(req), itemId, a.class_id]);
    if (ins) {
      const c = await one<{ parent_id: string; first_name: string }>(`SELECT parent_id, first_name FROM children WHERE id = $1`, [me(req)]);
      await createAlert({ parentId: c!.parent_id, childId: me(req), kind: 'account', action: `${c!.first_name}'s teacher ${a.teacher} assigned "${a.title}". ${c!.first_name} asked you to have a look.`, nextStep: 'See it under Learning. Whether to buy it is up to you.', email: false });
    }
  }),
);
