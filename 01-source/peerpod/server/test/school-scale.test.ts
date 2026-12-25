// End-to-end tests: a whole school behind one internet address (shared wifi).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@localhost:5433/peerpod_test?host=/tmp';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe a database whose name does not contain "test"');

const { pool, one, q } = await import('../src/db.ts');
const { hashPassword } = await import('../src/auth.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');

let server: Server;
let base = '';
async function api(method: string, path: string, token?: string | null, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let json: any = t;
  try { json = JSON.parse(t); } catch {}
  return { status: r.status, body: json };
}
const ok = async (p: Promise<{ status: number; body: any }>) => {
  const r = await p;
  assert.ok(r.status < 300, `expected success, got ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const Y = new Date().getFullYear();
async function family(name: string, email: string, child: string) {
  const reg = await ok(api('POST', '/parent/register', null, { name, email, password: 'correct-horse-battery', mobile: '0412345678' }));
  const code = /code is (\d{6})/.exec((await one(`SELECT body FROM email_outbox WHERE to_address = $1 ORDER BY created_at DESC LIMIT 1`, [email])).body)![1];
  await ok(api('POST', '/parent/verify-email', reg.token, { code }));
  await ok(api('POST', '/parent/verification/start', reg.token));
  const c = await ok(api('POST', '/parent/children', reg.token, { firstName: child, birthYear: Y - 12, guardianConfirmed: true }));
  await ok(api('POST', `/parent/children/${c.id}/age-check/start`, reg.token));
  await ok(api('POST', '/parent/subscription/dev-start', reg.token, { plan: 'yearly' }));
  const { code: pc } = await ok(api('POST', `/parent/children/${c.id}/pairing-code`, reg.token));
  const { token: ct } = await ok(api('POST', '/child/pair', null, { code: pc }));
  return { pt: reg.token, ct, child: c };
}

let admin = '';
let teacher = '';
let classId = '';
let joinCode = '';

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  admin = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;
  teacher = (await ok(api('POST', '/teacher/register', null, { name: 'Linh Nguyen', email: 'linh@school.test', password: 'teacher-password-1', registrationNumber: '123456', registrationState: 'QLD', schoolName: 'Brookfield State School', schoolContactEmail: 'principal@school.test' }))).token;
  const t = (await ok(api('GET', '/admin/teachers', admin)))[0];
  await ok(api('POST', `/admin/teachers/${t.id}`, admin, { decision: 'approve' }));
  const cl = await ok(api('POST', '/teacher/classes', teacher, { name: '6B', yearLevel: 'Year 6', subject: 'Science' }));
  classId = cl.id;
  joinCode = cl.join_code;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

// Everything in these tests comes from ONE internet address, like a school's wifi.
test('a whole class (30 families) can sign up and link phones from the same school network', async () => {
  const kids: { ct: string }[] = [];
  for (let i = 0; i < 30; i++) {
    const f = await family(`Parent ${i}`, `parent${i}@example.com`, `Kid${i}`);
    await ok(api('POST', `/parent/children/${f.child.id}/classes`, f.pt, { joinCode }));
    kids.push(f);
  }
  assert.equal(kids.length, 30);
  // The whole class chats at once: 30 children × 3 messages in under a minute (90 > the old shared limit of 60).
  const chats = await ok(api('GET', '/chats', kids[0].ct));
  const classChat = chats.find((c: any) => c.kind === 'class').id;
  let sent = 0;
  for (let round = 0; round < 3; round++) for (const k of kids) sent += (await ok(api('POST', `/chats/${classChat}/messages`, k.ct, { text: 'hi everyone' }))) ? 1 : 0;
  assert.equal(sent, 90);
});

test('limits still stop someone hammering one account', async () => {
  let blocked = 0;
  for (let i = 0; i < 12; i++) {
    const r = await api('POST', '/parent/login', null, { email: 'parent1@example.com', password: 'wrong-password-' + i });
    if (r.status === 429) blocked++;
  }
  assert.ok(blocked >= 1, 'repeated wrong passwords for one account are slowed down');
  // ...but other families on the same network can still sign in.
  assert.equal((await api('POST', '/parent/login', null, { email: 'parent2@example.com', password: 'correct-horse-battery' })).status, 200);
});
