import { Router, type Request } from 'express';
import { z } from 'zod';
import { audit, bad, checkPassword, createSession, endAllSessions, endSession, forbidden, HttpError, notFound, rateLimit, requireRole } from '../auth.ts';
import { one, q } from '../db.ts';
import { h, parse, email, uuid } from '../http.ts';
import { queueEmail } from '../mailer.ts';
import { isValidExpoPushToken, registerPushToken, removePushToken } from '../providers/push.ts';
import { importClassrooms, importStudents } from './imports.ts';

// School administrator (Phase 2): a school's own staff member who approves
// that school's teachers and runs bulk imports for that school only. This is
// a separate role from the platform 'admin' safety team: a school admin
// session cannot call any /admin/* endpoint, and every query here is scoped
// to the admin's school. Platform admins create/disable these accounts via
// /admin/school-admins (see admin.ts).
//
// Teacher-to-school matching: teachers register with a free-text school_name
// and are linked to schools.id (teachers.school_id) on first approval. A
// pending teacher therefore belongs to this school when school_id matches, or
// when school_id is still null and the registered name matches the school's
// name (case-insensitive). Approving sets school_id so later checks are exact.

export const schoolAdmin = Router();
const auth = requireRole('school_admin');
const me = (req: Request) => req.session!.subjectId;

async function currentAdmin(req: Request) {
  const a = await one(`SELECT sa.id, sa.email, sa.name, sa.school_id, sa.active, s.name AS school_name
                         FROM school_admins sa JOIN schools s ON s.id = sa.school_id WHERE sa.id = $1`, [me(req)]);
  if (!a || !a.active) throw forbidden('This school administrator account is disabled.');
  return a;
}

schoolAdmin.post(
  '/login',
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const b = parse(z.object({ email, password: z.string() }), req.body);
    const a = await one<{ id: string; password_hash: string; active: boolean }>(`SELECT id, password_hash, active FROM school_admins WHERE email = $1`, [b.email]);
    if (!a || !(await checkPassword(b.password, a.password_hash))) throw new HttpError(401, 'bad_login', 'Email or password is incorrect.');
    if (!a.active) throw forbidden('This school administrator account is disabled.');
    return { token: await createSession('school_admin', a.id) };
  }),
);

schoolAdmin.post('/logout', auth, h(async (req) => {
  const token = typeof req.body?.pushToken === 'string' ? req.body.pushToken : undefined;
  if (token) await removePushToken(token, me(req));
  return endSession(req.token!);
}));

schoolAdmin.post(
  '/push-token',
  auth,
  h(async (req) => {
    await currentAdmin(req);
    const b = parse(z.object({ token: z.string().trim().min(10).max(200), platform: z.string().max(20).optional() }), req.body);
    if (!isValidExpoPushToken(b.token)) throw bad('bad_push_token', 'Invalid push token.');
    await registerPushToken('school_admin', me(req), b.token, b.platform);
  }),
);

schoolAdmin.get('/me', auth, h(async (req) => {
  const a = await currentAdmin(req);
  return { id: a.id, email: a.email, name: a.name, schoolId: a.school_id, schoolName: a.school_name };
}));

// Teachers for this school only. Defaults to the pending approval queue.
schoolAdmin.get(
  '/teachers',
  auth,
  h(async (req) => {
    const a = await currentAdmin(req);
    const status = parse(z.enum(['pending', 'approved', 'rejected', 'suspended', 'all']).default('pending'), req.query.status ?? 'pending');
    return q(
      `SELECT id, name, email, registration_number, registration_state, school_name, school_contact_email, status, can_manage_shop, school_id, created_at
         FROM teachers
        WHERE (school_id = $1 OR (school_id IS NULL AND lower(school_name) = lower($2)))
          AND ($3 = 'all' OR status = $3)
        ORDER BY created_at`,
      [a.school_id, a.school_name, status],
    );
  }),
);

schoolAdmin.post(
  '/teachers/:id',
  auth,
  h(async (req) => {
    const a = await currentAdmin(req);
    const { decision } = parse(z.object({ decision: z.enum(['approve', 'reject']) }), req.body);
    const t = await one(`SELECT id, email, name, status, school_id, school_name FROM teachers WHERE id = $1`, [parse(uuid, req.params.id)]);
    if (!t) throw notFound('Teacher not found');
    const belongs = t.school_id === a.school_id || (!t.school_id && t.school_name.trim().toLowerCase() === a.school_name.trim().toLowerCase());
    if (!belongs) throw forbidden('That teacher belongs to another school.');
    if (t.status !== 'pending') throw new HttpError(409, 'already_decided', `This teacher account is already ${t.status}.`);
    const status = decision === 'approve' ? 'approved' : 'rejected';
    await q(
      `UPDATE teachers SET status = $2, school_id = $3, approved_at = CASE WHEN $2 = 'approved' THEN now() ELSE approved_at END WHERE id = $1`,
      [t.id, status, a.school_id],
    );
    if (decision !== 'approve') await endAllSessions(t.id);
    await queueEmail(
      t.email,
      'Your Peerpod teacher account',
      decision === 'approve'
        ? `Hi ${t.name}, your teacher account at ${a.school_name} is approved. You can now create classes.`
        : `Hi ${t.name}, your teacher account at ${a.school_name} was not approved. Reply to this email if you think this is a mistake.`,
      'account',
    );
    await audit('school_admin', a.id, `teacher_${decision}`, { teacherId: t.id, schoolId: a.school_id });
    return { ok: true, status };
  }),
);

// Bulk imports, scoped to this school. See imports.ts for CSV formats.
const csvBody = z.object({ csv: z.string().min(1).max(512_000) });

schoolAdmin.post(
  '/import/classrooms',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const a = await currentAdmin(req);
    const { csv } = parse(csvBody, req.body);
    return importClassrooms({ type: 'school_admin', id: a.id, schoolId: a.school_id }, csv);
  }),
);

schoolAdmin.post(
  '/import/students',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const a = await currentAdmin(req);
    const { csv } = parse(csvBody, req.body);
    return importStudents({ type: 'school_admin', id: a.id, schoolId: a.school_id }, csv);
  }),
);
