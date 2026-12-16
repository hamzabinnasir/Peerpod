// End-to-end tests: put-downs, blame, self-harm encouragement, low self-worth
// and new abbreviations (Nov 2026 safety update).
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

let mia: Awaited<ReturnType<typeof family>>, jake: Awaited<ReturnType<typeof family>>;
let chat = '';
let admin = '';

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  admin = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;
  mia = await family('Sarah Mitchell', 'sarah@example.com', 'Mia');
  jake = await family('Tom Brown', 'tom@example.com', 'Jake');
  const r = await ok(api('POST', '/child/friends', jake.ct, { inviteCode: mia.child.invite_code }));
  await ok(api('POST', `/parent/approvals/${r.friendshipId}`, mia.pt, { decision: 'approve' }));
  await ok(api('POST', `/parent/approvals/${r.friendshipId}`, jake.pt, { decision: 'approve' }));
  chat = (await ok(api('GET', '/chats', jake.ct)))[0].id;
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

const send = (token: string, text: string, confirmed?: boolean) => api('POST', `/chats/${chat}/messages`, token, { text, confirmed });
const unlockJake = async () => ok(api('POST', `/parent/children/${jake.child.id}/unlock`, jake.pt));

test('a put-down is never delivered: sender paused, both parents told, the other parent can ask for an apology', async () => {
  const r = await ok(send(jake.ct, "you're worthless"));
  assert.equal(r.verdict, 'hold');
  assert.equal(r.category, 'Bullying or put-down');
  // Mia never sees the words.
  const { messages } = await ok(api('GET', `/chats/${chat}/messages`, mia.ct));
  assert.equal(messages.at(-1).body, null);
  // Jake can't send until his parent reviews.
  assert.equal((await send(jake.ct, 'hi')).body.error, 'parent_review');
  const tom = (await ok(api('GET', '/parent/alerts', jake.pt)))[0];
  assert.match(tom.action, /sent a put-down \("you re worthless"\)/);
  const sarah = (await ok(api('GET', '/parent/alerts', mia.pt)))[0];
  assert.equal(sarah.reportable, true);
  assert.match(sarah.action, /Mia didn't see it/);
  await unlockJake();
});

test('telling someone to hurt themselves is blocked and the sender suspended', async () => {
  const r = await ok(send(jake.ct, 'nobody would miss u'));
  assert.equal(r.verdict, 'block');
  assert.equal(r.category, 'Telling someone to hurt themselves');
  assert.equal((await send(jake.ct, 'hi')).body.error, 'suspended');
  const [c] = await ok(api('GET', '/admin/cases', admin));
  await ok(api('POST', `/admin/cases/${c.id}/resolve`, admin, { decision: 'dismiss' }));
});

test('blame: nothing is sent until the child chooses; "send anyway" delivers it as a warning', async () => {
  const before = (await ok(api('GET', `/chats/${chat}/messages`, mia.ct))).messages.length;
  const r = await ok(send(jake.ct, "it's all your fault we lost"));
  assert.equal(r.verdict, 'rethink');
  assert.equal(r.message, null);
  assert.equal((await ok(api('GET', `/chats/${chat}/messages`, mia.ct))).messages.length, before); // nothing stored or sent
  const again = await ok(send(jake.ct, "it's all your fault we lost", true));
  assert.equal(again.verdict, 'allow');
  assert.equal(again.warned, true);
  assert.equal((await one(`SELECT count(*)::int AS n FROM strikes WHERE child_id = $1`, [jake.child.id])).n, 1);
});

test('a child putting themselves down gets support, never a penalty', async () => {
  const r = await ok(send(mia.ct, 'i hate myself'));
  assert.equal(r.verdict, 'support');
  const a = (await ok(api('GET', '/parent/alerts', mia.pt)))[0];
  assert.equal(a.kind, 'wellbeing');
  assert.equal((await one(`SELECT count(*)::int AS n FROM strikes WHERE child_id = $1`, [mia.child.id])).n, 0);
});

test('unknown abbreviations: delivered, parent told once, safety team decides, rule applies at once', async () => {
  const r = await ok(send(jake.ct, 'ok bzkt then'));
  assert.equal(r.verdict, 'allow');
  await ok(send(jake.ct, 'bzkt again'));
  const alerts = (await ok(api('GET', '/parent/alerts', jake.pt))).filter((a: any) => a.category === 'New abbreviation');
  assert.equal(alerts.length, 1); // once per word per child
  assert.match(alerts[0].action, /"bzkt"/);
  const { queue } = await ok(api('GET', '/admin/terms', admin));
  assert.equal(queue[0].term, 'bzkt');
  assert.equal(queue[0].times_seen, 2);
  // Safety team decides it's a put-down: from now on it's stopped for everyone.
  await ok(api('POST', '/admin/terms', admin, { term: 'bzkt', action: 'hold' }));
  assert.equal((await ok(api('GET', '/admin/terms', admin))).queue.length, 0);
  const now = await ok(send(mia.ct, 'bzkt'));
  assert.equal(now.verdict, 'hold');
  assert.equal(now.category, 'Bullying or put-down');
  await ok(api('POST', `/parent/children/${mia.child.id}/unlock`, mia.pt));
  // And a word marked fine is no longer flagged.
  await ok(api('POST', '/admin/terms', admin, { term: 'qrst', action: 'allow' }));
  await ok(send(mia.ct, 'qrst'));
  assert.equal((await ok(api('GET', '/parent/alerts', mia.pt))).filter((a: any) => a.category === 'New abbreviation').length, 0);
});

test('ordinary chat is untouched', async () => {
  for (const t of ['see you at footy!', 'ur ugly jumper is my fave haha', "it's my fault we lost, sorry", 'lol brb tbh']) {
    const r = await ok(send(mia.ct, t));
    assert.equal(r.verdict, 'allow', t);
  }
});
