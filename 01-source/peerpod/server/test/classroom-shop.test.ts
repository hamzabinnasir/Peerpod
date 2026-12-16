// End-to-end tests for the classroom (hand-ins, quizzes, marks) and the school shop.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@localhost:5433/peerpod_test?host=/tmp';
process.env.STORAGE_DIR ??= '/tmp/peerpod-test-storage';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe a database whose name does not contain "test"');

const { pool, q, one } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');

let server: Server;
let base = '';
async function api(method: string, path: string, token?: string | null, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any = text;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json };
}
const ok = async (p: Promise<{ status: number; body: any }>) => {
  const r = await p;
  assert.ok(r.status < 300, `expected success, got ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const Y = new Date().getFullYear();
async function family(name: string, email: string, child: string, age: number) {
  const reg = await ok(api('POST', '/parent/register', null, { name, email, password: 'correct-horse-battery', mobile: '0412345678' }));
  const code = /code is (\d{6})/.exec((await one(`SELECT body FROM email_outbox WHERE to_address = $1 ORDER BY created_at DESC LIMIT 1`, [email])).body)![1];
  await ok(api('POST', '/parent/verify-email', reg.token, { code }));
  await ok(api('POST', '/parent/verification/start', reg.token));
  const c = await ok(api('POST', '/parent/children', reg.token, { firstName: child, birthYear: Y - age, guardianConfirmed: true }));
  await ok(api('POST', `/parent/children/${c.id}/age-check/start`, reg.token));
  await ok(api('POST', '/parent/subscription/dev-start', reg.token, { plan: 'yearly' }));
  const { code: pc } = await ok(api('POST', `/parent/children/${c.id}/pairing-code`, reg.token));
  const { token: ct } = await ok(api('POST', '/child/pair', null, { code: pc }));
  return { pt: reg.token, ct, child: c, email };
}
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cf000000040001017a8a8f0000000049454e44ae426082', 'hex').toString('base64');

let admin = '', teacher = '', classId = '', schoolId = '';
let mia: Awaited<ReturnType<typeof family>>, ava: Awaited<ReturnType<typeof family>>, leo: Awaited<ReturnType<typeof family>>;

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  admin = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;
  mia = await family('Sarah Mitchell', 'sarah@example.com', 'Mia', 12);
  ava = await family('Priya Shah', 'priya@example.com', 'Ava', 11);
  leo = await family('Ana Silva', 'ana@example.com', 'Leo', 13);
  teacher = (await ok(api('POST', '/teacher/register', null, { name: 'Linh Nguyen', email: 'linh@school.test', password: 'teacher-password-1', registrationNumber: '123456', registrationState: 'QLD', schoolName: 'Brookfield State School', schoolContactEmail: 'principal@school.test' }))).token;
  const t = (await ok(api('GET', '/admin/teachers', admin)))[0];
  await ok(api('POST', `/admin/teachers/${t.id}`, admin, { decision: 'approve' }));
  const cl = await ok(api('POST', '/teacher/classes', teacher, { name: '6B Science', yearLevel: 'Year 6', subject: 'Science' }));
  classId = cl.id;
  for (const k of [mia, ava]) await ok(api('POST', `/parent/children/${k.child.id}/classes`, k.pt, { joinCode: cl.join_code }));
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

test('approving a teacher links them to a school record', async () => {
  const schools = await ok(api('GET', '/admin/schools', admin));
  assert.equal(schools.length, 1);
  assert.equal(schools[0].name, 'Brookfield State School');
  schoolId = schools[0].id;
});

test('homework hand-in: private to student, parent and teacher; marked with feedback', async () => {
  const post = await ok(api('POST', `/teacher/classes/${classId}/posts`, teacher, { kind: 'assignment', title: 'Volcano poster', body: 'A3 poster', dueDate: '2026-11-13', maxMark: 10 }));
  const s = await ok(api('POST', `/child/posts/${post.id}/submit`, mia.ct, { text: 'Magma rises through the crust and erupts as lava.', imageBase64: png, mime: 'image/png', devLabel: 'safe' }));
  assert.equal(s.status, 'submitted');
  // Ava (same class) never sees Mia's work.
  const avaView = await ok(api('GET', '/child/classes', ava.ct));
  const avaPost = avaView.classes[0].posts.find((p: any) => p.id === post.id);
  assert.equal(avaPost.submission_id, null);
  assert.equal(avaPost.submission_text, null);
  assert.equal((await fetch(`${base}/submissions/${s.id}/image`, { headers: { authorization: `Bearer ${ava.ct}` } })).status, 404);
  assert.equal((await fetch(`${base}/submissions/${s.id}/image`, { headers: { authorization: `Bearer ${mia.pt}` } })).status, 200); // parent
  assert.equal((await fetch(`${base}/submissions/${s.id}/image`, { headers: { authorization: `Bearer ${teacher}` } })).status, 200); // teacher
  // Teacher sees the class list with who handed in.
  const list = await ok(api('GET', `/teacher/posts/${post.id}/submissions`, teacher));
  assert.equal(list.students.length, 2);
  const miaRow = list.students.find((x: any) => x.first_name === 'Mia');
  assert.equal(miaRow.has_photo, true);
  // Teacher feedback is safety-checked.
  assert.equal((await api('POST', `/teacher/submissions/${miaRow.id}/return`, teacher, { feedback: 'go back to your own country' })).status, 422);
  await ok(api('POST', `/teacher/submissions/${miaRow.id}/return`, teacher, { mark: '8/10', feedback: 'Great labels. Add the vent next time.' }));
  const mine = (await ok(api('GET', '/child/classes', mia.ct))).classes[0].posts.find((p: any) => p.id === post.id);
  assert.equal(mine.mark, '8/10');
  assert.equal(mine.submission_status, 'returned');
  // Can't change work once marked.
  assert.equal((await api('POST', `/child/posts/${post.id}/submit`, mia.ct, { text: 'changed' })).status, 400);
  // Parent homework view.
  const work = await ok(api('GET', `/parent/children/${mia.child.id}/schoolwork`, mia.pt));
  assert.equal(work.find((w: any) => w.id === post.id).mark, '8/10');
  // Other parents can't see Mia's schoolwork.
  assert.equal((await api('GET', `/parent/children/${mia.child.id}/schoolwork`, ava.pt)).status, 404);
});

test('unsafe homework is refused and the parent alerted', async () => {
  const post = await ok(api('POST', `/teacher/classes/${classId}/posts`, teacher, { kind: 'assignment', title: 'Persuasive paragraph', body: 'One paragraph' }));
  const r = await api('POST', `/child/posts/${post.id}/submit`, ava.ct, { text: 'go back to your own country' });
  assert.equal(r.status, 422);
  assert.equal(await one(`SELECT 1 FROM submissions WHERE post_id = $1`, [post.id]), undefined);
  const alerts = await ok(api('GET', '/parent/alerts', ava.pt));
  assert.match(alerts[0].action, /Homework Ava tried to hand in was stopped/);
  const p = await api('POST', `/child/posts/${post.id}/submit`, ava.ct, { imageBase64: png, mime: 'image/png', devLabel: 'nudity' });
  assert.equal(p.status, 422);
});

test('quizzes: answers hidden until done, marked instantly, one attempt', async () => {
  const quiz = [
    { question: 'What is molten rock underground called?', options: ['Lava', 'Magma', 'Ash'], answer: 1 },
    { question: 'Which layer is the hottest?', options: ['Inner core', 'Crust'], answer: 0 },
  ];
  assert.equal((await api('POST', `/teacher/classes/${classId}/posts`, teacher, { kind: 'quiz', title: 'Bad', body: 'x', quiz: [{ question: 'Q?', options: ['a', 'b'], answer: 5 }] })).status, 400);
  const post = await ok(api('POST', `/teacher/classes/${classId}/posts`, teacher, { kind: 'quiz', title: 'Volcano quiz', body: '2 questions', quiz }));
  const before = (await ok(api('GET', '/child/classes', mia.ct))).classes[0].posts.find((p: any) => p.id === post.id);
  assert.equal(before.quiz.length, 2);
  assert.equal(before.quiz[0].answer, undefined); // answers never sent before submitting
  assert.equal(before.correct_answers, undefined);
  const r = await ok(api('POST', `/child/posts/${post.id}/quiz`, mia.ct, { answers: [1, 1] }));
  assert.deepEqual([r.score, r.total, r.results], [1, 2, [true, false]]);
  assert.equal((await api('POST', `/child/posts/${post.id}/quiz`, mia.ct, { answers: [1, 0] })).status, 400);
  const after = (await ok(api('GET', '/child/classes', mia.ct))).classes[0].posts.find((p: any) => p.id === post.id);
  assert.equal(after.mark, '1/2');
  assert.deepEqual(after.correct_answers, [1, 0]);
  const t = await ok(api('GET', `/teacher/posts/${post.id}/submissions`, teacher));
  assert.equal(t.students.find((x: any) => x.first_name === 'Mia').auto_score, 1);
});

test('school shop: staff set-up, ABN required, canteen allergens', async () => {
  assert.equal((await api('GET', '/teacher/shop', teacher)).status, 403); // not a shop manager yet
  const t = (await ok(api('GET', '/admin/teachers', admin)))[0];
  await ok(api('POST', `/admin/teachers/${t.id}/shop-manager`, admin, { enabled: true }));
  assert.equal((await api('PATCH', `/admin/schools/${schoolId}`, admin, { shopEnabled: true })).status, 400); // ABN first
  await ok(api('PATCH', `/admin/schools/${schoolId}`, admin, { abn: '12345678901', shopEnabled: true }));
  assert.equal((await api('POST', '/teacher/shop/items', teacher, { name: 'Lunch wrap', category: 'canteen', priceCents: 650 })).status, 400);
  await ok(api('POST', '/teacher/shop/items', teacher, { name: 'Year 6 camp', description: 'Tallebudgera, 3 days', category: 'excursion', priceCents: 12000, required: true, classId, dueDate: '2026-11-27' }));
  await ok(api('POST', '/teacher/shop/items', teacher, { name: 'School polo', category: 'uniform', priceCents: 3500, options: ['8', '10', '12', '14'] }));
  const shop = await ok(api('GET', '/teacher/shop', teacher));
  assert.equal(shop.items.length, 2);
});

test('children see only what the school needs, without prices, and can tell a parent', async () => {
  const needs = await ok(api('GET', '/child/school-needs', mia.ct));
  assert.equal(needs.length, 1);
  assert.equal(needs[0].name, 'Year 6 camp');
  assert.equal(needs[0].price_cents, undefined);
  const polo = (await ok(api('GET', '/teacher/shop', teacher))).items.find((i: any) => i.name === 'School polo');
  assert.equal((await api('POST', `/child/school-needs/${polo.id}/ask`, mia.ct)).status, 403); // not a "need": no pester power
  await ok(api('POST', `/child/school-needs/${needs[0].id}/ask`, mia.ct));
  const alerts = await ok(api('GET', '/parent/alerts', mia.pt));
  assert.match(alerts[0].action, /Mia let you know Brookfield State School needs: Year 6 camp/);
  // Leo isn't at this school: sees nothing.
  assert.equal((await ok(api('GET', '/child/school-needs', leo.ct))).length, 0);
});

test('parent orders and pays; receipt has the school ABN; staff mark ready', async () => {
  const shop = await ok(api('GET', '/parent/shop', mia.pt));
  assert.equal(shop.schools[0].items.length, 2);
  assert.equal(shop.requests.length, 1);
  const camp = shop.schools[0].items.find((i: any) => i.name === 'Year 6 camp');
  const polo = shop.schools[0].items.find((i: any) => i.name === 'School polo');
  assert.equal((await api('POST', '/parent/orders', mia.pt, { childId: mia.child.id, items: [{ itemId: polo.id, qty: 1 }] })).status, 400); // size needed
  assert.equal((await api('POST', '/parent/orders', leo.pt, { childId: leo.child.id, items: [{ itemId: polo.id, option: '10', qty: 1 }] })).status, 403); // not at this school
  const o = await ok(api('POST', '/parent/orders', mia.pt, { childId: mia.child.id, items: [{ itemId: polo.id, option: '10', qty: 2 }, { itemId: camp.id, qty: 1 }] }));
  assert.equal(o.status, 'paid');
  assert.equal(o.totalCents, 19000);
  const receipt = await one(`SELECT * FROM email_outbox WHERE to_address = 'sarah@example.com' AND subject LIKE 'Receipt%'`);
  assert.match(receipt.body, /Total paid: \$190\.00/);
  assert.match(receipt.body, /ABN 12345678901/);
  assert.equal((await ok(api('GET', '/parent/shop', mia.pt))).requests.length, 0); // request cleared once bought
  const staff = await ok(api('GET', '/teacher/shop', teacher));
  assert.equal(staff.orders[0].child_name, 'Mia');
  await ok(api('POST', `/teacher/shop/orders/${o.orderId}`, teacher, { status: 'ready' }));
  const ready = await one(`SELECT * FROM email_outbox WHERE to_address = 'sarah@example.com' AND subject LIKE '%ready to collect'`);
  assert.ok(ready);
  assert.equal((await ok(api('GET', '/parent/orders', mia.pt)))[0].status, 'ready');
});

test('Face ID fallback password check', async () => {
  assert.equal((await api('POST', '/parent/confirm-password', mia.pt, { password: 'wrong-password-1' })).status, 401);
  await ok(api('POST', '/parent/confirm-password', mia.pt, { password: 'correct-horse-battery' }));
});

test('Stripe webhook must be signed and marks the order paid', async () => {
  const o = await one(`INSERT INTO orders (school_id, parent_id, child_id, child_name, total_cents, payment_provider) SELECT $1, parent_id, id, first_name, 3500, 'stripe' FROM children WHERE id = $2 RETURNING id`, [schoolId, mia.child.id]);
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { payment_status: 'paid', payment_intent: 'pi_test123', metadata: { order_id: o.id } } } });
  const bad = await fetch(base + '/webhooks/payments', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=abc' }, body });
  assert.equal(bad.status, 401);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', 'dev-stripe-secret').update(`${t}.${body}`).digest('hex');
  const good = await fetch(base + '/webhooks/payments', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body });
  assert.equal(good.status, 200);
  const row = await one(`SELECT status, payment_ref FROM orders WHERE id = $1`, [o.id]);
  assert.deepEqual([row.status, row.payment_ref], ['paid', 'pi_test123']);
});

test('switching a school shop off hides it from children and parents', async () => {
  await ok(api('PATCH', `/admin/schools/${schoolId}`, admin, { shopEnabled: false }));
  assert.equal((await ok(api('GET', '/child/school-needs', mia.ct))).length, 0);
  assert.equal((await ok(api('GET', '/parent/shop', mia.pt))).schools.length, 0);
});
