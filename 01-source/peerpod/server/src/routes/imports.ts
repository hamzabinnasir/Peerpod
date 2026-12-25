import { audit, bad, newCode } from '../auth.ts';
import { one, q, tx } from '../db.ts';
import { ageFromBirthYear, MAX_AGE, MIN_AGE } from '../services.ts';

// Bulk imports (Phase 2). A platform admin may import for any school; a school
// admin is scoped to their own school (schoolId set). CSV arrives as JSON
// { csv: "..." } with a header row. Every row is processed independently:
// one bad row never aborts the batch, and the caller gets a per-row report.
//
// Safety rules for student imports:
//  - Parents are never created and passwords are never invented. The parents
//    table requires a password hash and mobile, and a parent must complete
//    email/ID verification and the guardian declaration themselves, so rows
//    for unknown parents are reported as errors.
//  - Children are never created either (age check + guardian declaration are
//    the parent's job). Only an existing child of that parent is enrolled.

export interface ImportActor {
  type: 'admin' | 'school_admin';
  id: string;
  schoolId?: string; // set for school admins: imports are limited to this school
}

export interface RowResult {
  row: number;
  status: 'created' | 'enrolled' | 'exists' | 'error';
  error?: string;
  [key: string]: unknown;
}

const MAX_ROWS = 500;

// Minimal RFC-4180-style CSV parser: quoted fields, embedded commas/newlines,
// doubled quotes, CRLF and a UTF-8 BOM.
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const normHeader = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');

function records(csv: string, aliases: Record<string, string[]>): { row: number; get: (key: string) => string }[] {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw bad('empty_csv', 'The CSV needs a header row and at least one data row.');
  const headers = rows[0].map(normHeader);
  const index = new Map<string, number>();
  for (const [canonical, names] of Object.entries(aliases)) {
    const i = headers.findIndex((h) => names.includes(h));
    if (i >= 0) index.set(canonical, i);
  }
  const data = rows.slice(1);
  if (data.length > MAX_ROWS) throw bad('too_many_rows', `Import at most ${MAX_ROWS} rows at a time.`);
  return data.map((cells, i) => ({
    row: i + 2, // spreadsheet row number (header is row 1)
    get: (key: string) => {
      const idx = index.get(key);
      return idx === undefined ? '' : (cells[idx] ?? '').trim();
    },
  }));
}

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200;

// A teacher belongs to a school when linked by school_id, or (before first
// approval links them) when the free-text school name they registered with
// matches the school's name.
async function schoolName(schoolId?: string): Promise<string | null> {
  if (!schoolId) return null;
  const s = await one<{ name: string }>(`SELECT name FROM schools WHERE id = $1`, [schoolId]);
  return s?.name ?? null;
}
const inScope = (actor: ImportActor, scopeName: string | null, t: { school_id: string | null; school_name: string }) =>
  !actor.schoolId || t.school_id === actor.schoolId || (!t.school_id && scopeName !== null && t.school_name.trim().toLowerCase() === scopeName.trim().toLowerCase());

function summary(results: RowResult[]) {
  return {
    total: results.length,
    ok: results.filter((r) => r.status !== 'error').length,
    failed: results.filter((r) => r.status === 'error').length,
    results,
  };
}

// Columns: teacher_email, class_name, year_level, subject
export async function importClassrooms(actor: ImportActor, csv: string) {
  const rows = records(csv, {
    teacherEmail: ['teacher_email', 'teacheremail', 'email'],
    className: ['class_name', 'classname', 'name', 'class'],
    yearLevel: ['year_level', 'yearlevel', 'year'],
    subject: ['subject'],
  });
  const scopeName = await schoolName(actor.schoolId);
  const results: RowResult[] = [];
  for (const r of rows) {
    try {
      const teacherEmail = r.get('teacherEmail').toLowerCase();
      const className = r.get('className');
      const yearLevel = r.get('yearLevel');
      const subject = r.get('subject');
      if (!isEmail(teacherEmail)) throw new Error('teacher_email is missing or not an email address');
      if (className.length < 2 || className.length > 60) throw new Error('class_name must be 2-60 characters');
      if (!yearLevel || yearLevel.length > 20) throw new Error('year_level is missing or too long');
      if (subject.length < 2 || subject.length > 40) throw new Error('subject must be 2-40 characters');
      const teacher = await one(`SELECT id, status, school_id, school_name FROM teachers WHERE email = $1`, [teacherEmail]);
      if (!teacher) throw new Error(`no teacher account for ${teacherEmail}`);
      if (teacher.status !== 'approved') throw new Error(`teacher ${teacherEmail} is not approved yet`);
      if (!inScope(actor, scopeName, teacher)) throw new Error(`teacher ${teacherEmail} belongs to another school`);
      const existing = await one(
        `SELECT id, join_code FROM classes WHERE teacher_id = $1 AND lower(name) = lower($2) AND lower(subject) = lower($3)`,
        [teacher.id, className, subject],
      );
      if (existing) {
        results.push({ row: r.row, status: 'exists', classId: existing.id, joinCode: existing.join_code });
        continue;
      }
      let joinCode = newCode(6);
      for (let attempt = 0; attempt < 5 && (await one(`SELECT 1 FROM classes WHERE join_code = $1`, [joinCode])); attempt++) joinCode = newCode(6);
      const cl = await tx(async (db) => {
        const c = await one(`INSERT INTO classes (teacher_id, name, year_level, subject, join_code) VALUES ($1,$2,$3,$4,$5) RETURNING id, join_code`, [teacher.id, className, yearLevel, subject, joinCode], db);
        const ch = await one(`INSERT INTO chats (kind, title, avatar, class_id) VALUES ('class',$1,'🏫',$2) RETURNING id`, [className, c.id], db);
        await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'teacher',$2)`, [ch.id, teacher.id], db);
        return c;
      });
      results.push({ row: r.row, status: 'created', classId: cl.id, joinCode: cl.join_code });
    } catch (e) {
      results.push({ row: r.row, status: 'error', error: (e as Error).message });
    }
  }
  const out = summary(results);
  await audit(actor.type, actor.id, 'import_classrooms', { total: out.total, ok: out.ok, failed: out.failed });
  return out;
}

function rowAge(r: { get: (k: string) => string }): { age: number; birthYear: number | null } {
  const dob = r.get('dateOfBirth');
  if (dob) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
    if (!m) throw new Error('date_of_birth must be YYYY-MM-DD');
    const born = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (Number.isNaN(born.getTime())) throw new Error('date_of_birth is not a real date');
    const now = new Date();
    let age = now.getUTCFullYear() - born.getUTCFullYear();
    if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) age--;
    return { age, birthYear: born.getUTCFullYear() };
  }
  const birthYear = r.get('birthYear');
  if (birthYear) {
    const y = Number(birthYear);
    if (!Number.isInteger(y) || y < 1900 || y > new Date().getFullYear()) throw new Error('birth_year is not a valid year');
    return { age: ageFromBirthYear(y), birthYear: y };
  }
  const ageRaw = r.get('age');
  if (ageRaw) {
    const age = Number(ageRaw);
    if (!Number.isInteger(age)) throw new Error('age must be a whole number');
    return { age, birthYear: null };
  }
  throw new Error('one of date_of_birth, birth_year or age is required');
}

// Columns: parent_email, child_first_name, date_of_birth|birth_year|age,
//          class_join_code (preferred) or class_name (+ optional teacher_email)
export async function importStudents(actor: ImportActor, csv: string) {
  const rows = records(csv, {
    parentEmail: ['parent_email', 'parentemail'],
    firstName: ['child_first_name', 'first_name', 'child_name', 'name'],
    dateOfBirth: ['date_of_birth', 'dob', 'birth_date'],
    birthYear: ['birth_year', 'birthyear'],
    age: ['age'],
    joinCode: ['class_join_code', 'join_code', 'class_code'],
    className: ['class_name', 'classname', 'class'],
    teacherEmail: ['teacher_email', 'teacheremail'],
  });
  const scopeName = await schoolName(actor.schoolId);
  const results: RowResult[] = [];
  for (const r of rows) {
    try {
      const parentEmail = r.get('parentEmail').toLowerCase();
      const firstName = r.get('firstName');
      if (!isEmail(parentEmail)) throw new Error('parent_email is missing or not an email address');
      if (!firstName || firstName.length > 40) throw new Error('child_first_name is missing or too long');
      const { age, birthYear } = rowAge(r);
      if (age < MIN_AGE || age > MAX_AGE) throw new Error(`child age ${age} is outside the ${MIN_AGE}-${MAX_AGE} range`);
      const parent = await one<{ id: string }>(`SELECT id FROM parents WHERE email = $1`, [parentEmail]);
      if (!parent) throw new Error(`no parent account for ${parentEmail} (parents must sign up themselves first)`);
      const children = await q(
        `SELECT id, first_name, birth_year FROM children WHERE parent_id = $1 AND lower(first_name) = lower($2) AND ($3::int IS NULL OR birth_year = $3)`,
        [parent.id, firstName, birthYear],
      );
      if (children.length === 0) throw new Error(`no child named ${firstName} under ${parentEmail} (the parent must add the child first)`);
      if (children.length > 1) throw new Error(`more than one child named ${firstName} under ${parentEmail}; add date_of_birth to tell them apart`);
      const child = children[0];

      const joinCode = r.get('joinCode').toUpperCase();
      const className = r.get('className');
      const teacherEmail = r.get('teacherEmail').toLowerCase();
      let classes: any[];
      if (joinCode) {
        classes = await q(
          `SELECT cl.id, cl.name, t.school_id, t.school_name FROM classes cl JOIN teachers t ON t.id = cl.teacher_id WHERE cl.join_code = $1 AND t.status = 'approved'`,
          [joinCode],
        );
        if (!classes.length) throw new Error(`no class with join code ${joinCode}`);
      } else if (className) {
        classes = await q(
          `SELECT cl.id, cl.name, t.school_id, t.school_name FROM classes cl JOIN teachers t ON t.id = cl.teacher_id
            WHERE lower(cl.name) = lower($1) AND t.status = 'approved' AND ($2 = '' OR t.email = $2)`,
          [className, teacherEmail],
        );
        if (!classes.length) throw new Error(`no class named ${className}${teacherEmail ? ` for teacher ${teacherEmail}` : ''}`);
        if (classes.length > 1) throw new Error(`more than one class named ${className}; use class_join_code instead`);
      } else throw new Error('class_join_code or class_name is required');
      const cl = classes[0];
      if (!inScope(actor, scopeName, cl)) throw new Error('that class belongs to another school');

      const already = await one(`SELECT 1 FROM class_enrolments WHERE class_id = $1 AND child_id = $2`, [cl.id, child.id]);
      if (already) {
        results.push({ row: r.row, status: 'exists', childId: child.id, classId: cl.id });
        continue;
      }
      await tx(async (db) => {
        await q(`INSERT INTO class_enrolments (class_id, child_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [cl.id, child.id], db);
        const chat = await one(`SELECT id FROM chats WHERE class_id = $1`, [cl.id], db);
        if (chat) await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2) ON CONFLICT DO NOTHING`, [chat.id, child.id], db);
      });
      results.push({ row: r.row, status: 'enrolled', childId: child.id, classId: cl.id });
    } catch (e) {
      results.push({ row: r.row, status: 'error', error: (e as Error).message });
    }
  }
  const out = summary(results);
  await audit(actor.type, actor.id, 'import_students', { total: out.total, ok: out.ok, failed: out.failed });
  return out;
}
