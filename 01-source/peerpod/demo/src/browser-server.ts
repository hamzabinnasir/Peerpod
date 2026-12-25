// Peerpod demo: the REAL Peerpod server (server/src) running inside the browser.
// PGlite stands in for PostgreSQL; everything else (routes, moderation, holds,
// alerts, classroom, shop) is the production code, unchanged.
import { initDb, type DbFiles } from './shims/pg.ts';
import { makeReqRes, type DemoResult } from './shims/express.ts';
import { subscribe as busSubscribe } from './shims/realtime.ts';
import { migrate } from '../../server/src/migrate.ts';
import { buildApp } from '../../server/src/app.ts';
import { hashPassword, resetRateLimits } from '../../server/src/auth.ts';
import { q, one } from '../../server/src/db.ts';

export const DEMO_PASSWORD = 'peerpod-demo-1';

let app: any;
let chain: Promise<unknown> = Promise.resolve();
// One request at a time: PGlite has a single connection, and this keeps transactions safe.
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

function dispatch(method: string, url: string, headers: Record<string, string>, body: unknown): Promise<DemoResult> {
  return serial(async () => {
    const { req, res, done } = makeReqRes(method, url, headers, body);
    app.handle(req, res, (err: unknown) => {
      if (!res.headersSent) res.status(err ? 500 : 404).json({ error: err ? 'server_error' : 'not_found', message: err ? String(err) : 'Not found' });
    });
    return done;
  });
}

// fetch()-compatible entry point used by the app in demo mode.
export async function demoFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  new Headers(init.headers as HeadersInit).forEach((v, k) => (headers[k] = v));
  let body: unknown = undefined;
  if (typeof init.body === 'string' && init.body.length) {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = init.body;
    }
  }
  const r = await dispatch(init.method ?? 'GET', new URL(url).pathname + new URL(url).search, headers, body ?? {});
  const noBody = r.status === 204 || r.status === 304;
  return new Response(noBody ? null : (r.body as BodyInit | null), { status: r.status, headers: r.headers });
}

async function call(method: string, path: string, token: string | null, body?: unknown) {
  const r = await dispatch(method, path, token ? { authorization: `Bearer ${token}` } : {}, body ?? {});
  const text = typeof r.body === 'string' ? r.body : '';
  const json = text ? JSON.parse(text) : {};
  if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${text}`);
  return json;
}

const Y = new Date().getFullYear();
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function family(name: string, email: string, child: string, age: number, avatar: string, offersOptIn = false) {
  const reg = await call('POST', '/parent/register', null, { name, email, password: DEMO_PASSWORD, mobile: '0412345678', offersOptIn });
  const mail = await one(`SELECT body FROM email_outbox WHERE to_address = $1 ORDER BY created_at DESC LIMIT 1`, [email]);
  const code = /code is (\d{6})/.exec(mail.body)![1];
  await call('POST', '/parent/verify-email', reg.token, { code });
  await call('POST', '/parent/verification/start', reg.token);
  const c = await call('POST', '/parent/children', reg.token, { firstName: child, birthYear: Y - age, avatar, guardianConfirmed: true });
  await call('POST', `/parent/children/${c.id}/age-check/start`, reg.token);
  await call('POST', '/parent/subscription/dev-start', reg.token, { plan: 'yearly' });
  const { code: pc } = await call('POST', `/parent/children/${c.id}/pairing-code`, reg.token);
  const { token: ct } = await call('POST', '/child/pair', null, { code: pc, deviceLabel: `${child}'s phone` });
  return { pt: reg.token as string, ct: ct as string, child: c };
}

async function befriend(a: { ct: string; pt: string }, b: { pt: string; child: any }) {
  const r = await call('POST', '/child/friends', a.ct, { inviteCode: b.child.invite_code });
  await call('POST', `/parent/approvals/${r.friendshipId}`, a.pt, { decision: 'approve' });
  await call('POST', `/parent/approvals/${r.friendshipId}`, b.pt, { decision: 'approve' });
  const chats = await call('GET', '/chats', a.ct);
  return chats.find((c: any) => c.kind === 'friend' && c.title === b.child.first_name).id as string;
}

const say = (chatId: string, token: string, text: string) => call('POST', `/chats/${chatId}/messages`, token, { text });

export interface DemoAccounts {
  sarah: string;
  mia: string;
  jake: string;
  linh: string;
}

async function seed(progress: (s: string) => void): Promise<DemoAccounts> {
  progress('Creating families…');
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('safety@demo.peerpod','Safety Team',$1)`, [await hashPassword(DEMO_PASSWORD)]);
  const admin = (await call('POST', '/admin/login', null, { email: 'safety@demo.peerpod', password: DEMO_PASSWORD })).token;

  const mia = await family('Sarah Mitchell', 'sarah@demo.peerpod', 'Mia', 11, '🦊', true);
  const jake = await family('Tom Brown', 'tom@demo.peerpod', 'Jake', 12, '🐢');
  const ava = await family('Priya Shah', 'priya@demo.peerpod', 'Ava', 11, '🐼');
  const leo = await family('Ana Silva', 'ana@demo.peerpod', 'Leo', 12, '🦁');

  progress('Setting up the school…');
  const linh = (
    await call('POST', '/teacher/register', null, {
      name: 'Linh Nguyen',
      email: 'linh.nguyen@demo.school',
      password: DEMO_PASSWORD,
      registrationNumber: '123456',
      registrationState: 'QLD',
      schoolName: 'Brookfield State School',
      schoolContactEmail: 'principal@demo.school',
    })
  ).token;
  const t = (await call('GET', '/admin/teachers', admin))[0];
  await call('POST', `/admin/teachers/${t.id}`, admin, { decision: 'approve' });
  await call('POST', `/admin/teachers/${t.id}/shop-manager`, admin, { enabled: true });
  const school = (await call('GET', '/admin/schools', admin))[0];
  await call('PATCH', `/admin/schools/${school.id}`, admin, { abn: '12345678901', shopEnabled: true });
  const cl = await call('POST', '/teacher/classes', linh, { name: '6B', yearLevel: 'Year 6', subject: 'Science' });
  for (const k of [mia, jake, ava]) await call('POST', `/parent/children/${k.child.id}/classes`, k.pt, { joinCode: cl.join_code });

  progress('Adding homework and the school shop…');
  await call('POST', `/teacher/classes/${cl.id}/posts`, linh, { kind: 'announcement', title: 'Museum excursion next Friday', body: 'Bring a hat, water bottle and packed lunch. Permission and payment are in the school shop.' });
  const poster = await call('POST', `/teacher/classes/${cl.id}/posts`, linh, { kind: 'assignment', title: 'Volcano poster', body: 'A3 poster showing the parts of a volcano. Label the magma chamber, vent and crater.', dueDate: inDays(5), maxMark: 10 });
  await call('POST', `/teacher/classes/${cl.id}/posts`, linh, {
    kind: 'quiz',
    title: 'Volcano quiz',
    body: '3 quick questions',
    quiz: [
      { question: 'What is melted rock called underground?', options: ['Lava', 'Magma', 'Ash'], answer: 1 },
      { question: 'Where does lava come out?', options: ['The vent', 'The crust', 'The core'], answer: 0 },
      { question: 'Which of these is a volcano?', options: ['Uluru', 'Mount Fuji', 'The Great Barrier Reef'], answer: 1 },
    ],
  });
  await call('POST', `/child/posts/${poster.id}/submit`, ava.ct, { text: 'My poster shows magma rising from the chamber up through the vent and out of the crater.' });
  await call('POST', `/child/posts/${poster.id}/submit`, jake.ct, { text: 'Done! Labelled the magma chamber, vent, crater and ash cloud.' });
  const subs = await call('GET', `/teacher/posts/${poster.id}/submissions`, linh);
  const avaSub = subs.students.find((s: any) => s.first_name === 'Ava');
  await call('POST', `/teacher/submissions/${avaSub.id}/return`, linh, { mark: '9/10', feedback: 'Excellent labels, Ava. Add an arrow showing the lava flow next time.' });

  await call('POST', '/teacher/shop/items', linh, { name: 'Museum excursion', description: 'Queensland Museum, next Friday. Includes bus and entry.', category: 'excursion', priceCents: 2500, required: true, classId: cl.id, dueDate: inDays(6) });
  await call('POST', '/teacher/shop/items', linh, { name: 'School polo', description: 'Brookfield State School uniform polo', category: 'uniform', priceCents: 3500, options: ['8', '10', '12', '14'] });
  await call('POST', '/teacher/shop/items', linh, { name: 'Science workbook', description: 'Year 6 science activity book', category: 'books', priceCents: 1800 });

  progress('Adding the Learning Library…');
  const pub = await call('POST', '/admin/publishers', admin, { name: 'Bright Minds Education', abn: '98765432109', contactEmail: 'hello@brightminds.example', plan: 'growth', verified: true });
  for (const it of [
    { title: 'Year 6 Maths Workbook', subject: 'Maths', yearLevel: 'Year 6', format: 'Print', priceCents: 2495, emoji: '📐' },
    { title: 'Spelling Stars (Years 5–6)', subject: 'English', yearLevel: 'Year 6', format: 'Online', priceCents: 1500, emoji: '✏️' },
    { title: 'Volcanoes & Earthquakes', subject: 'Science', yearLevel: 'Year 6', format: 'eBook', priceCents: 999, emoji: '🌋' },
  ])
    await call('POST', '/admin/library', admin, { publisherId: pub.id, approved: true, ...it });

  progress('Starting some chats…');
  const miaAva = await befriend(mia, ava);
  const miaJake = await befriend(mia, jake);
  await say(miaAva, mia.ct, 'Hi Ava! Did you finish the volcano poster?');
  await say(miaAva, ava.ct, 'Yes! Ms Nguyen gave me 9 out of 10 😄');
  await say(miaAva, mia.ct, 'Awesome! Can you show me at lunch?');
  await say(miaJake, jake.ct, 'Want to practise for the volcano quiz at lunch?');
  await say(miaJake, mia.ct, 'Yes! Meet at the library 📚');
  await say(miaJake, jake.ct, 'that quiz is gonna be hard af');
  // Tidy up set-up noise (sign-up codes, approvals already given) so the demo starts clean.
  await q(`DELETE FROM alerts`);
  await q(`DELETE FROM email_outbox`);
  await q(`DELETE FROM risk_events`);
  await q(`DELETE FROM notice_log`);
  // Leo asks to be Mia's friend: waits for both parents to approve.
  await call('POST', '/child/friends', leo.ct, { inviteCode: mia.child.invite_code });
  // Mia asks her parent about the excursion (allowed: it's a school need).
  const needs = await call('GET', '/child/school-needs', mia.ct);
  if (needs[0]) await call('POST', `/child/school-needs/${needs[0].id}/ask`, mia.ct);

  resetRateLimits();
  return { sarah: mia.pt, mia: mia.ct, jake: jake.ct, linh };
}

export async function startDemo(progress: (s: string) => void = () => {}, files: DbFiles = {}) {
  progress('Starting the database…');
  await initDb(files);
  await migrate();
  app = buildApp();
  const accounts = await seed(progress);
  progress('Ready');
  return accounts;
}

export const subscribe = (token: string, fn: (e: unknown) => void) => serial(() => busSubscribe(token, fn));
export const emails = () => serial(() => q(`SELECT to_address, subject, body, created_at FROM email_outbox ORDER BY created_at DESC LIMIT 40`));
