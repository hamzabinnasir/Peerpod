import { Router } from 'express';
import { z } from 'zod';
import { audit, bad, checkPassword, createSession, endSession, forbidden, hashPassword, HttpError, newCode, notFound, rateLimit, requireRole } from '../auth.ts';
import { one, q, tx } from '../db.ts';
import { h, parse, email, password, uuid } from '../http.ts';
import { queueEmail } from '../mailer.ts';
import { isValidExpoPushToken, registerPushToken, removePushToken, sendPush } from '../providers/push.ts';
import { publish } from '../realtime.ts';
import { quizSchema } from './classroom.ts';

export const teachers = Router();
const auth = requireRole('teacher');
const me = (req: { session?: { subjectId: string } }) => req.session!.subjectId;

const STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT'] as const;

// Teachers sign up, then the Peerpod team checks their registration with the
// state teacher regulator and confirms employment with the school before approving.
teachers.post(
  '/register',
  rateLimit(10, 60 * 60_000),
  h(async (req) => {
    const b = parse(
      z.object({
        name: z.string().trim().min(2).max(100),
        email,
        password,
        registrationNumber: z.string().trim().min(3).max(30),
        registrationState: z.enum(STATES),
        schoolName: z.string().trim().min(2).max(120),
        schoolContactEmail: email,
      }),
      req.body,
    );
    if (await one(`SELECT 1 FROM teachers WHERE email = $1`, [b.email])) throw new HttpError(409, 'email_taken', 'An account with this email already exists.');
    const t = await one<{ id: string }>(
      `INSERT INTO teachers (email, password_hash, name, registration_number, registration_state, school_name, school_contact_email) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [b.email, await hashPassword(b.password), b.name, b.registrationNumber, b.registrationState, b.schoolName, b.schoolContactEmail],
    );
    await queueEmail(
      b.schoolContactEmail,
      `Please confirm ${b.name} teaches at ${b.schoolName}`,
      `${b.name} (${b.email}) has asked to use Peerpod with students at ${b.schoolName}.\n\nPlease reply to this email to confirm they work at your school. They can't reach students until we've checked their teacher registration (${b.registrationState} ${b.registrationNumber}) and heard from you.`,
      'approval',
    );
    // Tell the school's own administrators (Phase 2) straight away so the
    // approval queue does not sit unseen: push + email to each active admin
    // of the school whose name matches the registration.
    const schoolAdmins = await q<{ id: string; email: string }>(
      `SELECT sa.id, sa.email FROM school_admins sa JOIN schools s ON s.id = sa.school_id
        WHERE sa.active AND lower(s.name) = lower($1)`,
      [b.schoolName],
    );
    if (schoolAdmins.length) {
      await sendPush(schoolAdmins.map((a) => a.id), {
        title: 'Teacher awaiting approval',
        body: `${b.name} has asked to use Peerpod at ${b.schoolName}.`,
        data: { type: 'teacher_pending' },
      }).catch(() => 0);
      for (const a of schoolAdmins) {
        await queueEmail(a.email, `Teacher awaiting approval at ${b.schoolName}`,
          `${b.name} (${b.email}) has registered as a teacher at ${b.schoolName} and is waiting in your Peerpod school administrator approval queue. They cannot reach students until approved.`,
          'approval');
      }
    }
    await audit('teacher', t!.id, 'register');
    return { token: await createSession('teacher', t!.id), status: 'pending' };
  }),
);

teachers.post(
  '/login',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ email, password: z.string() }), req.body);
    const t = await one<{ id: string; password_hash: string; status: string }>(`SELECT id, password_hash, status FROM teachers WHERE email = $1`, [b.email]);
    if (!t || !(await checkPassword(b.password, t.password_hash))) throw new HttpError(401, 'bad_login', 'Email or password is incorrect.');
    if (t.status === 'rejected') throw forbidden('This teacher account was not approved.');
    return { token: await createSession('teacher', t.id) };
  }),
);

teachers.post('/logout', auth, h(async (req) => {
  const token = typeof req.body?.pushToken === 'string' ? req.body.pushToken : undefined;
  if (token) await removePushToken(token, me(req));
  return endSession(req.token!);
}));

teachers.post(
  '/push-token',
  auth,
  h(async (req) => {
    const b = parse(z.object({ token: z.string().trim().min(10).max(200), platform: z.string().max(20).optional() }), req.body);
    if (!isValidExpoPushToken(b.token)) throw bad('bad_push_token', 'Invalid push token.');
    await registerPushToken('teacher', me(req), b.token, b.platform);
  }),
);

teachers.get(
  '/me',
  auth,
  h(async (req) => one(`SELECT id, name, email, school_name, registration_state, status, offers_opt_in, can_manage_shop FROM teachers WHERE id = $1`, [me(req)])),
);

teachers.patch(
  '/me',
  auth,
  h(async (req) => {
    const { offersOptIn } = parse(z.object({ offersOptIn: z.boolean() }), req.body);
    await q(`UPDATE teachers SET offers_opt_in = $2 WHERE id = $1`, [me(req), offersOptIn]);
  }),
);

async function approved(id: string) {
  const t = await one<{ status: string; school_name: string }>(`SELECT status, school_name FROM teachers WHERE id = $1`, [id]);
  if (t?.status !== 'approved') throw forbidden('Your teacher account is waiting for approval.');
  return t;
}

async function ownClass(teacherId: string, classId: string) {
  const c = await one(`SELECT * FROM classes WHERE id = $1 AND teacher_id = $2`, [classId, teacherId]);
  if (!c) throw notFound('Class not found');
  return c;
}

teachers.get(
  '/classes',
  auth,
  h(async (req) => {
    const classes = await q(
      `SELECT cl.id, cl.name, cl.year_level, cl.subject, cl.join_code, ch.id AS chat_id, (SELECT count(*)::int FROM class_enrolments e WHERE e.class_id = cl.id) AS students
         FROM classes cl LEFT JOIN chats ch ON ch.class_id = cl.id WHERE cl.teacher_id = $1 ORDER BY cl.created_at`,
      [me(req)],
    );
    return classes;
  }),
);

teachers.post(
  '/classes',
  auth,
  h(async (req) => {
    await approved(me(req));
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), yearLevel: z.string().trim().min(1).max(20), subject: z.string().trim().min(2).max(40) }), req.body);
    return tx(async (db) => {
      const cl = await one(`INSERT INTO classes (teacher_id, name, year_level, subject, join_code) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, join_code`, [me(req), b.name, b.yearLevel, b.subject, newCode(6)], db);
      const ch = await one(`INSERT INTO chats (kind, title, avatar, class_id) VALUES ('class',$1,'🏫',$2) RETURNING id`, [b.name, cl.id], db);
      await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'teacher',$2)`, [ch.id, me(req)], db);
      return { ...cl, chatId: ch.id };
    });
  }),
);

// Roster shows first names and avatars only.
teachers.get(
  '/classes/:id',
  auth,
  h(async (req) => {
    const cl = await ownClass(me(req), parse(uuid, req.params.id));
    const students = await q(`SELECT c.first_name, c.avatar FROM class_enrolments e JOIN children c ON c.id = e.child_id WHERE e.class_id = $1 ORDER BY c.first_name`, [cl.id]);
    const posts = await q(
      `SELECT p.id, p.kind, p.title, p.body, p.due_date, p.max_mark, p.quiz, p.created_at, jsonb_array_length(COALESCE(p.quiz, '[]')) AS questions,
              (SELECT count(*)::int FROM post_done d WHERE d.post_id = p.id) AS done_count,
              (SELECT count(*)::int FROM submissions s WHERE s.post_id = p.id) AS handed_in,
              (SELECT count(*)::int FROM submissions s WHERE s.post_id = p.id AND s.status = 'submitted') AS to_mark
         FROM class_posts p WHERE p.class_id = $1 ORDER BY p.created_at DESC`,
      [cl.id],
    );
    const assigned = await q(`SELECT i.id, i.title, i.format, i.emoji FROM class_assignments a JOIN library_items i ON i.id = a.item_id WHERE a.class_id = $1`, [cl.id]);
    return { class: cl, students, posts, assigned };
  }),
);

teachers.post(
  '/classes/:id/posts',
  auth,
  h(async (req) => {
    await approved(me(req));
    const cl = await ownClass(me(req), parse(uuid, req.params.id));
    const b = parse(
      z.object({
        kind: z.enum(['lesson', 'assignment', 'announcement', 'quiz']),
        title: z.string().trim().min(2).max(120),
        body: z.string().trim().min(1).max(4000),
        dueDate: z.string().date().optional(),
        maxMark: z.number().int().min(1).max(1000).optional(),
        quiz: quizSchema.optional(),
      }),
      req.body,
    );
    if (b.kind === 'quiz' && !b.quiz) throw bad('quiz_missing', 'Add at least one question.');
    const p = await one(`INSERT INTO class_posts (class_id, kind, title, body, due_date, max_mark, quiz) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, kind, title, body, due_date, max_mark, created_at`, [
      cl.id,
      b.kind,
      b.title,
      b.body,
      b.dueDate ?? null,
      b.maxMark ?? null,
      b.kind === 'quiz' ? JSON.stringify(b.quiz) : null,
    ]);
    const kids = await q<{ child_id: string }>(`SELECT child_id FROM class_enrolments WHERE class_id = $1`, [cl.id]);
    publish(kids.map((k) => k.child_id), { type: 'class:update' });
    return p;
  }),
);

teachers.patch(
  '/posts/:id',
  auth,
  h(async (req) => {
    await approved(me(req));
    const id = parse(uuid, req.params.id);
    const post = await one<{ class_id: string; kind: string; quiz: { question: string; options: string[]; answer: number }[] | null }>(
      `SELECT p.class_id, p.kind, p.quiz FROM class_posts p JOIN classes cl ON cl.id = p.class_id WHERE p.id = $1 AND cl.teacher_id = $2`,
      [id, me(req)],
    );
    if (!post) throw notFound('Post not found.');
    const b = parse(
      z.object({
        title: z.string().trim().min(2).max(120),
        body: z.string().trim().min(1).max(4000),
        dueDate: z.string().date().nullable().optional(),
        maxMark: z.number().int().min(1).max(1000).nullable().optional(),
        quiz: quizSchema.optional(),
      }),
      req.body,
    );
    if (post.kind === 'quiz' && !b.quiz) throw bad('quiz_missing', 'Add at least one question.');
    if (post.kind !== 'quiz' && b.quiz) throw bad('not_quiz', 'Only quiz posts can include questions.');
    const quizChanged =
      post.kind === 'quiz' &&
      b.quiz !== undefined &&
      JSON.stringify((post.quiz ?? []).map((q) => [q.question, q.options, q.answer])) !==
        JSON.stringify(b.quiz.map((q) => [q.question, q.options, q.answer]));
    if (quizChanged) {
      const attempts = await one(`SELECT 1 FROM submissions WHERE post_id = $1 LIMIT 1`, [id]);
      if (attempts) throw bad('quiz_has_attempts', 'Quiz questions cannot change after a student has attempted the quiz.');
    }
    await q(
      `UPDATE class_posts SET title = $2, body = $3,
          due_date = CASE WHEN $4::boolean THEN $5::date ELSE due_date END,
          max_mark = CASE WHEN $6::boolean THEN $7::int ELSE max_mark END,
          quiz = CASE WHEN $8::boolean THEN $9::jsonb ELSE quiz END
        WHERE id = $1`,
      [
        id,
        b.title,
        b.body,
        b.dueDate !== undefined,
        b.dueDate ?? null,
        b.maxMark !== undefined,
        b.maxMark ?? null,
        b.quiz !== undefined,
        b.quiz ? JSON.stringify(b.quiz) : null,
      ],
    );
    const kids = await q<{ child_id: string }>(`SELECT child_id FROM class_enrolments WHERE class_id = $1`, [post.class_id]);
    publish(kids.map((k) => k.child_id), { type: 'class:update' });
    return { ok: true };
  }),
);

teachers.delete(
  '/posts/:id',
  auth,
  h(async (req) => {
    await approved(me(req));
    const id = parse(uuid, req.params.id);
    const post = await one<{ class_id: string }>(
      `SELECT p.class_id FROM class_posts p JOIN classes cl ON cl.id = p.class_id WHERE p.id = $1 AND cl.teacher_id = $2`,
      [id, me(req)],
    );
    if (!post) throw notFound('Post not found.');
    const progress = await one(
      `SELECT 1 FROM submissions WHERE post_id = $1
       UNION ALL SELECT 1 FROM post_done WHERE post_id = $1 LIMIT 1`,
      [id],
    );
    if (progress) throw bad('post_has_progress', 'This post already has student work or completion records and cannot be deleted.');
    await q(`DELETE FROM class_posts WHERE id = $1`, [id]);
    const kids = await q<{ child_id: string }>(`SELECT child_id FROM class_enrolments WHERE class_id = $1`, [post.class_id]);
    publish(kids.map((k) => k.child_id), { type: 'class:update' });
  }),
);

teachers.get(
  '/library',
  auth,
  h(async () =>
    q(
      `SELECT i.id, i.title, i.subject, i.year_level, i.format, i.price_cents, i.emoji, p.name AS publisher FROM library_items i JOIN publishers p ON p.id = i.publisher_id
        WHERE i.approved AND p.verified_at IS NOT NULL ORDER BY i.subject, i.title`,
    ),
  ),
);

teachers.post(
  '/classes/:id/assign',
  auth,
  h(async (req) => {
    await approved(me(req));
    const cl = await ownClass(me(req), parse(uuid, req.params.id));
    const { itemId } = parse(z.object({ itemId: uuid }), req.body);
    const item = await one(`SELECT 1 FROM library_items WHERE id = $1 AND approved`, [itemId]);
    if (!item) throw notFound('Resource not found');
    await q(`INSERT INTO class_assignments (class_id, item_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [cl.id, itemId]);
    const kids = await q<{ child_id: string }>(`SELECT child_id FROM class_enrolments WHERE class_id = $1`, [cl.id]);
    publish(kids.map((k) => k.child_id), { type: 'class:update' });
  }),
);
