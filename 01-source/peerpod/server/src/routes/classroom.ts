import { stripImageMetadata } from '../images.ts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { moderateText, maskSwearing } from '../../../shared/moderation.ts';
import { bad, HttpError, notFound, rateLimit, requireRole } from '../auth.ts';
import { one, q } from '../db.ts';
import { h, parse, uuid } from '../http.ts';
import { classifyImage } from '../providers/classifiers.ts';
import { readImage, saveImage } from '../providers/storage.ts';
import { publish } from '../realtime.ts';
import { assertChildCanUse, caseDueBy, createAlert } from '../services.ts';

// Classroom: lessons, homework hand-ins, self-marking quizzes, teacher marks
// and feedback, and the parent homework view.
//
// Privacy rule: a student's work, marks and feedback are visible ONLY to that
// student, their parents and the class teacher. Never to classmates. There are
// no leaderboards, likes or comments on other students' work.

export const classroom = Router();
const me = (req: Request) => req.session!.subjectId;

export const quizSchema = z
  .array(z.object({ question: z.string().trim().min(2).max(300), options: z.array(z.string().trim().min(1).max(120)).min(2).max(4), answer: z.number().int().min(0) }))
  .min(1)
  .max(20)
  .refine((qs) => qs.every((x) => x.answer < x.options.length), 'each answer must point at one of its options');

// Strip quiz answers before anything is sent to a student.
export const publicQuiz = (quiz: { question: string; options: string[] }[] | null) => quiz?.map(({ question, options }) => ({ question, options })) ?? null;

async function postForChild(postId: string, childId: string) {
  const p = await one(
    `SELECT p.*, cl.teacher_id, cl.name AS class_name FROM class_posts p JOIN classes cl ON cl.id = p.class_id
       JOIN class_enrolments e ON e.class_id = p.class_id AND e.child_id = $2 WHERE p.id = $1`,
    [postId, childId],
  );
  if (!p) throw notFound('Not found');
  return p;
}

// ---------- Student: hand in homework ----------
classroom.post(
  '/child/posts/:id/submit',
  requireRole('child'),
  rateLimit(30, 60 * 60_000),
  h(async (req) => {
    const childId = me(req);
    await assertChildCanUse(childId);
    const post = await postForChild(parse(uuid, req.params.id), childId);
    if (post.kind !== 'assignment') throw bad('not_assignment', 'This post does not take hand-ins.');
    const b = parse(
      z.object({ text: z.string().max(5000).optional(), imageBase64: z.string().max(7_000_000).optional(), mime: z.enum(['image/jpeg', 'image/png']).optional(), devLabel: z.enum(['safe', 'nudity', 'violence', 'known_abuse_match']).optional() }),
      req.body,
    );
    const text = b.text?.trim();
    if (!text && !b.imageBase64) throw bad('empty', 'Add some writing or a photo of your work.');
    const existing = await one(`SELECT status FROM submissions WHERE post_id = $1 AND child_id = $2`, [post.id, childId]);
    if (existing?.status === 'returned') throw bad('already_marked', 'Your teacher has already marked this.');

    // Homework goes through the same safety checks as messages.
    const child = await one<{ parent_id: string; first_name: string }>(`SELECT parent_id, first_name FROM children WHERE id = $1`, [childId]);
    let imageKey: string | null = null;
    if (b.imageBase64) {
      const bytes = stripImageMetadata(Buffer.from(b.imageBase64, 'base64'), b.mime ?? 'image/jpeg');
      if (bytes.length > 5 * 1024 * 1024) throw bad('too_large', 'Photos must be under 5 MB.');
      const verdict = await classifyImage(bytes, b.mime ?? 'image/jpeg', b.devLabel);
      if (verdict !== 'safe') {
        const tier = verdict === 'violence' ? 'high' : 'critical';
        const category = verdict === 'nudity' ? 'Nudity' : verdict === 'violence' ? 'Violent image' : 'Known child abuse material';
        const key = await saveImage(bytes, b.mime === 'image/png' ? 'png' : 'jpg'); // kept as evidence, never shown
        await q(`INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, due_by, notes) VALUES ('child',$1,$2,$3,'auto', ${caseDueBy(tier)}, $4)`, [childId, tier, category, `Homework photo blocked. Evidence file: ${key}`]);
        if (tier === 'critical') await q(`UPDATE children SET status = 'suspended' WHERE id = $1`, [childId]);
        await createAlert({ parentId: child!.parent_id, childId, kind: 'safety', tier, category, action: `A homework photo ${child!.first_name} tried to hand in was blocked (${category.toLowerCase()}). It was not sent to the teacher.`, nextStep: 'Our safety team will review it. Please talk with your child.' });
        throw new HttpError(422, 'blocked', "That photo can't be handed in because it breaks Peerpod's safety rules. Your parent has been told.");
      }
      imageKey = await saveImage(bytes, b.mime === 'image/png' ? 'png' : 'jpg');
    }
    let body = text ?? null;
    if (text) {
      const r = moderateText(text);
      // Put-downs and rude abbreviations are stopped in homework too.
      if (r.verdict === 'block' || r.verdict === 'hold') {
        r.tier ??= 'medium';
        await q(`INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, due_by, notes) VALUES ('child',$1,$2,$3,'auto', ${caseDueBy(r.tier!)}, $4)`, [childId, r.tier, r.category, `Homework text: ${text.slice(0, 500)}`]);
        await createAlert({ parentId: child!.parent_id, childId, kind: 'safety', tier: r.tier, category: r.category, action: `Homework ${child!.first_name} tried to hand in was stopped (${r.category!.toLowerCase()}).`, nextStep: 'It was not sent to the teacher. Our safety team will review it.' });
        throw new HttpError(422, 'blocked', "This can't be handed in because it breaks Peerpod's safety rules. Your parent has been told.");
      }
      if (r.verdict === 'mask') body = maskSwearing(text);
      if (r.verdict === 'support') {
        await q(`INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, due_by, notes) VALUES ('child',$1,'support',$2,'auto', now() + interval '1 hour', 'From a homework hand-in')`, [childId, r.category]);
        await createAlert({ parentId: child!.parent_id, childId, kind: 'wellbeing', tier: 'support', category: r.category, action: `Something ${child!.first_name} wrote in their homework suggests they may be struggling.`, nextStep: 'Please check in with them today. Kids Helpline: 1800 55 1800. If they are in danger, call 000.' });
      }
    }
    const s = await one(
      `INSERT INTO submissions (post_id, child_id, body, image_key, status) VALUES ($1,$2,$3,$4,'submitted')
       ON CONFLICT (post_id, child_id) DO UPDATE SET body = $3, image_key = COALESCE($4, submissions.image_key), submitted_at = now()
       RETURNING id, status, submitted_at`,
      [post.id, childId, body, imageKey],
    );
    publish([post.teacher_id], { type: 'class:update' });
    return s;
  }),
);

// ---------- Student: take a quiz (marked instantly, one attempt) ----------
classroom.post(
  '/child/posts/:id/quiz',
  requireRole('child'),
  h(async (req) => {
    const childId = me(req);
    const post = await postForChild(parse(uuid, req.params.id), childId);
    if (post.kind !== 'quiz' || !post.quiz) throw bad('not_quiz', 'This is not a quiz.');
    const { answers } = parse(z.object({ answers: z.array(z.number().int().min(0)).length(post.quiz.length) }), req.body);
    if (await one(`SELECT 1 FROM submissions WHERE post_id = $1 AND child_id = $2`, [post.id, childId])) throw bad('already_done', 'You have already done this quiz.');
    const results = post.quiz.map((qq: { answer: number }, i: number) => qq.answer === answers[i]);
    const score = results.filter(Boolean).length;
    await q(
      `INSERT INTO submissions (post_id, child_id, quiz_answers, auto_score, status, mark, returned_at) VALUES ($1,$2,$3,$4,'returned',$5, now())`,
      [post.id, childId, JSON.stringify(answers), score, `${score}/${post.quiz.length}`],
    );
    publish([post.teacher_id], { type: 'class:update' });
    // After submitting, the student may see which ones were right.
    return { score, total: post.quiz.length, results, correctAnswers: post.quiz.map((qq: { answer: number }) => qq.answer) };
  }),
);

// ---------- Teacher: see hand-ins and mark them ----------
async function ownPost(teacherId: string, postId: string) {
  const p = await one(`SELECT p.* FROM class_posts p JOIN classes cl ON cl.id = p.class_id WHERE p.id = $1 AND cl.teacher_id = $2`, [postId, teacherId]);
  if (!p) throw notFound('Post not found');
  return p;
}

classroom.get(
  '/teacher/posts/:id/submissions',
  requireRole('teacher'),
  h(async (req) => {
    const post = await ownPost(me(req), parse(uuid, req.params.id));
    const rows = await q(
      `SELECT c.first_name, c.avatar, s.id, s.body, s.image_key IS NOT NULL AS has_photo, CASE WHEN s.image_key LIKE 'http%' THEN s.image_key END AS image_url, s.auto_score, s.status, s.mark, s.feedback, s.submitted_at, s.returned_at
         FROM class_enrolments e JOIN children c ON c.id = e.child_id
         LEFT JOIN submissions s ON s.post_id = $1 AND s.child_id = e.child_id
        WHERE e.class_id = $2 ORDER BY s.submitted_at NULLS LAST, c.first_name`,
      [post.id, post.class_id],
    );
    return { post: { ...post, quiz: post.quiz }, students: rows };
  }),
);

classroom.post(
  '/teacher/submissions/:id/return',
  requireRole('teacher'),
  h(async (req) => {
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ mark: z.string().trim().max(20).optional(), feedback: z.string().trim().max(2000).optional() }), req.body);
    const s = await one(
      `SELECT s.id, s.child_id, cl.teacher_id FROM submissions s JOIN class_posts p ON p.id = s.post_id JOIN classes cl ON cl.id = p.class_id WHERE s.id = $1`,
      [id],
    );
    if (!s || s.teacher_id !== me(req)) throw notFound();
    // Teacher feedback is checked too: same rules for every adult.
    // Teacher feedback is held to the same standard: no put-downs, no blame, no swearing.
    if (b.feedback && moderateText(b.feedback).verdict !== 'allow') throw new HttpError(422, 'blocked', 'This feedback breaks the safety rules and was not sent. Please keep feedback kind and about the work.');
    await q(`UPDATE submissions SET status = 'returned', mark = $2, feedback = $3, returned_at = now() WHERE id = $1`, [id, b.mark ?? null, b.feedback ?? null]);
    publish([s.child_id], { type: 'class:update' });
  }),
);

// ---------- Parent: homework view ----------
classroom.get(
  '/parent/children/:id/schoolwork',
  requireRole('parent'),
  h(async (req) => {
    const childId = parse(uuid, req.params.id);
    const c = await one(`SELECT id FROM children WHERE id = $1 AND parent_id = $2`, [childId, me(req)]);
    if (!c) throw notFound();
    return q(
      `SELECT p.id, p.class_id, p.kind, p.title, p.body, p.due_date, p.created_at, cl.name AS class_name, t.name AS teacher,
              s.id AS submission_id, s.status, s.mark, s.feedback, s.submitted_at, s.returned_at, s.image_key IS NOT NULL AS has_photo,
              d.done_at IS NOT NULL AS lesson_done,
              CASE WHEN p.kind IN ('assignment','quiz') AND s.id IS NULL AND p.due_date < current_date THEN true ELSE false END AS overdue
         FROM class_posts p JOIN class_enrolments e ON e.class_id = p.class_id AND e.child_id = $1
         JOIN classes cl ON cl.id = p.class_id JOIN teachers t ON t.id = cl.teacher_id
         LEFT JOIN submissions s ON s.post_id = p.id AND s.child_id = $1
         LEFT JOIN post_done d ON d.post_id = p.id AND d.child_id = $1
        ORDER BY p.due_date NULLS LAST, p.created_at DESC`,
      [childId],
    );
  }),
);

// ---------- Photos of handed-in work ----------
// Shown only to the student, their parent and the class teacher.
classroom.get('/submissions/:id/image', requireRole('child', 'teacher', 'parent'), async (req, res, next) => {
  try {
    const s = await one(
      `SELECT s.image_key, s.child_id, c.parent_id, cl.teacher_id FROM submissions s JOIN children c ON c.id = s.child_id
         JOIN class_posts p ON p.id = s.post_id JOIN classes cl ON cl.id = p.class_id WHERE s.id = $1`,
      [String(req.params.id)],
    );
    const who = req.session!;
    const allowed = s && ((who.role === 'child' && s.child_id === who.subjectId) || (who.role === 'parent' && s.parent_id === who.subjectId) || (who.role === 'teacher' && s.teacher_id === who.subjectId));
    if (!allowed || !s.image_key) throw notFound();
    res.setHeader('content-type', s.image_key.endsWith('.png') ? 'image/png' : 'image/jpeg');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.send(await readImage(s.image_key));
  } catch (e) {
    next(e);
  }
});

