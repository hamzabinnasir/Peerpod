// End-to-end tests: rude abbreviations stop the sender until a parent unlocks;
// a reported message must be deleted and apologised for.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@localhost:5433/peerpod_test?host=/tmp';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe a database whose name does not contain "test"');

const { pool, one } = await import('../src/db.ts');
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

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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

test('a rude abbreviation is stopped and the sender is paused until their parent reviews', async () => {
  const r = await ok(api('POST', `/chats/${chat}/messages`, jake.ct, { text: 'omg s t f u mia' }));
  assert.equal(r.verdict, 'hold');
  // Mia never sees it.
  const { messages } = await ok(api('GET', `/chats/${chat}/messages`, mia.ct));
  assert.equal(messages.at(-1).state, 'blocked');
  assert.equal(messages.at(-1).body, null);
  // Jake can't message, add friends or make groups.
  const again = await api('POST', `/chats/${chat}/messages`, jake.ct, { text: 'hello' });
  assert.equal(again.body.error, 'parent_review');
  assert.equal((await api('POST', '/child/friends', jake.ct, { inviteCode: 'ABCDEFGH' })).body.error, 'parent_review');
  assert.equal((await ok(api('GET', '/child/me', jake.ct))).hold, 'parent_review');
  // Jake is NOT suspended for review by the safety team: this is for parents.
  assert.equal((await one(`SELECT status FROM children WHERE id = $1`, [jake.child.id])).status, 'active');
  // Tom sees exactly what was sent.
  const tomAlert = (await ok(api('GET', '/parent/alerts', jake.pt)))[0];
  assert.equal(tomAlert.category, 'Rude abbreviation');
  assert.match(tomAlert.action, /"stfu"/);
  assert.equal(tomAlert.message_text, 'omg s t f u mia');
  const holdsList = await ok(api('GET', `/parent/children/${jake.child.id}/holds`, jake.pt));
  assert.equal(holdsList[0].kind, 'parent_review');
  assert.equal(holdsList[0].sent_to, 'Mia');
  // Other parents can't see or unlock Jake.
  assert.equal((await api('POST', `/parent/children/${jake.child.id}/unlock`, mia.pt)).status, 404);
  assert.equal((await ok(api('GET', '/parent/me', jake.pt))).children[0].holds_to_review, 1);
});

test('the parent unlocks (after Face ID on their phone) and messaging resumes', async () => {
  const u = await ok(api('POST', `/parent/children/${jake.child.id}/unlock`, jake.pt));
  assert.deepEqual(u, { unlocked: 1, apologyStillNeeded: false });
  await ok(api('POST', `/chats/${chat}/messages`, jake.ct, { text: 'sorry about before' }));
});

test("the other child's parent reports it: delete + apology required, even after unlock", async () => {
  const sarahAlert = (await ok(api('GET', '/parent/alerts', mia.pt))).find((a: any) => a.category === 'Rude abbreviation');
  assert.equal(sarahAlert.reportable, true);
  assert.match(sarahAlert.action, /Mia didn't see it/);
  // Jake's own parent can't "report" their own child's alert.
  const tomAlert = (await ok(api('GET', '/parent/alerts', jake.pt))).find((a: any) => a.category === 'Rude abbreviation');
  assert.equal((await api('POST', `/parent/alerts/${tomAlert.id}/report`, jake.pt)).status, 404);
  await ok(api('POST', `/parent/alerts/${sarahAlert.id}/report`, mia.pt));
  assert.equal((await ok(api('POST', `/parent/alerts/${sarahAlert.id}/report`, mia.pt))).status, 'already_reported');
  // Jake is stopped again, with a clear instruction.
  const r = await api('POST', `/chats/${chat}/messages`, jake.ct, { text: 'hi' });
  assert.equal(r.body.error, 'apology_required');
  assert.match(r.body.message, /say sorry to Mia/);
  assert.match((await ok(api('GET', '/parent/alerts', jake.pt)))[0].action, /Mia's parent reported/);
  // Unlocking by Jake's parent doesn't skip the apology.
  const u = await ok(api('POST', `/parent/children/${jake.child.id}/unlock`, jake.pt));
  assert.equal(u.apologyStillNeeded, true);
});

test('apology steps: delete first, must say sorry, must be kind; then both parents told', async () => {
  const [hold] = await ok(api('GET', '/child/holds', jake.ct));
  assert.equal(hold.kind, 'apology');
  assert.equal(hold.recipient, 'Mia');
  assert.equal((await api('POST', `/child/holds/${hold.id}/apologise`, jake.ct, { text: 'Sorry Mia, that was mean.' })).body.error, 'delete_first');
  await ok(api('POST', `/child/holds/${hold.id}/delete-message`, jake.ct));
  // The stopped message has gone from the chat for both children.
  const { messages } = await ok(api('GET', `/chats/${chat}/messages`, mia.ct));
  assert.ok(messages.every((m: any) => m.state !== 'blocked'));
  // It's kept privately as evidence.
  assert.equal((await one(`SELECT held FROM messages WHERE id = (SELECT message_id FROM conduct_holds WHERE id = $1)`, [hold.id])).held, true);
  assert.equal((await api('POST', `/child/holds/${hold.id}/apologise`, jake.ct, { text: 'ok whatever then mia' })).body.error, 'not_apology');
  assert.equal((await api('POST', `/child/holds/${hold.id}/apologise`, jake.ct, { text: 'sorry wtf whatever' })).status, 422);
  const done = await ok(api('POST', `/child/holds/${hold.id}/apologise`, jake.ct, { text: "Sorry Mia, that was mean. I won't do it again." }));
  assert.equal(done.stillStopped, false);
  const after = await ok(api('GET', `/chats/${chat}/messages`, mia.ct));
  assert.equal(after.messages.at(-1).body, "Sorry Mia, that was mean. I won't do it again.");
  assert.match((await ok(api('GET', '/parent/alerts', mia.pt)))[0].action, /apologised to Mia/);
  assert.match((await ok(api('GET', '/parent/alerts', jake.pt)))[0].action, /apologised to Mia/);
  await ok(api('POST', `/chats/${chat}/messages`, jake.ct, { text: 'see you at footy' }));
});
