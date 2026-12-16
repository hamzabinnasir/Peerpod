// End-to-end tests: protections against adults posing as children (Nov 2026).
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

const send = (token: string, text: string) => api('POST', `/chats/${chat}/messages`, token, { text });
const alertsFor = async (pt: string, category: string) => (await ok(api('GET', '/parent/alerts', pt))).filter((a: any) => a.category === category);
const score = async (childId: string) => (await one(`SELECT COALESCE(sum(weight),0)::int AS n FROM risk_events WHERE child_id = $1`, [childId])).n;

test('asking where a child lives is never delivered; BOTH parents are told once; it counts as a warning sign', async () => {
  const before = (await ok(api('GET', `/chats/${chat}/messages`, mia.ct))).messages.length;
  const r = await ok(send(jake.ct, 'where do you live?'));
  assert.equal(r.verdict, 'protect');
  assert.equal(r.message, null);
  assert.equal((await ok(api('GET', `/chats/${chat}/messages`, mia.ct))).messages.length, before); // Mia sees nothing
  const sarah = await alertsFor(mia.pt, 'Personal details, secrets or meeting up');
  assert.equal(sarah.length, 1);
  assert.match(sarah[0].action, /Jake tried to send Mia/);
  assert.equal((await alertsFor(jake.pt, 'Personal details, secrets or meeting up')).length, 1);
  assert.equal(await score(jake.child.id), 3);
  // A second attempt the same day doesn't flood the parents.
  await ok(send(jake.ct, 'add me on snap'));
  assert.equal((await alertsFor(mia.pt, 'Personal details, secrets or meeting up')).length, 1);
});

test('the other child sees a safety notice once an account shows warning signs', async () => {
  const c = (await ok(api('GET', '/chats', mia.ct))).find((x: any) => x.id === chat);
  assert.equal(c.caution, true); // score 6 >= 5
});

test('enough warning signs pause the account until the parent re-checks age; passing clears it', async () => {
  await ok(send(jake.ct, 'meet me at the park'));
  const r = await ok(send(jake.ct, 'come to my house'));
  assert.equal(r.verdict, 'protect'); // score now 12 >= 10
  const blocked = await send(jake.ct, 'hi');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'age_recheck');
  assert.equal((await alertsFor(jake.pt, 'Age re-check needed')).length, 1);
  const cases = await ok(api('GET', '/admin/cases', admin));
  assert.ok(cases.some((c: any) => c.category === 'Age re-check required'));
  const me = await ok(api('GET', '/parent/me', jake.pt));
  assert.ok(me.children[0].recheck_reason);
  // Parent runs the selfie age check (the development provider passes at once).
  assert.equal((await ok(api('POST', `/parent/children/${jake.child.id}/age-check/start`, jake.pt))).status, 'passed');
  assert.equal((await ok(send(jake.ct, 'hi again'))).verdict, 'allow');
  // Old warning signs no longer count, so one more small sign doesn't trigger another re-check.
  await ok(send(jake.ct, 'what school do you go to'));
  assert.equal((await ok(send(jake.ct, 'ok'))).verdict, 'allow');
  assert.equal((await ok(api('GET', '/chats', mia.ct))).find((x: any) => x.id === chat).caution, false);
});

test('grooming words are blocked, the sender suspended, and the account flagged for a re-check', async () => {
  const r = await ok(send(jake.ct, 'are your parents home?'));
  assert.equal(r.verdict, 'block');
  assert.equal(r.category, 'Grooming or sexual contact');
  assert.equal((await send(jake.ct, 'hi')).body.error, 'suspended');
  assert.equal((await one(`SELECT recheck_reason IS NOT NULL AS r FROM children WHERE id = $1`, [jake.child.id])).r, true);
});

test('signing a child in on a second phone alerts the parent', async () => {
  const { code } = await ok(api('POST', `/parent/children/${mia.child.id}/pairing-code`, mia.pt));
  await ok(api('POST', '/child/pair', null, { code, deviceLabel: 'Unknown tablet' }));
  const a = await alertsFor(mia.pt, 'New phone signed in');
  assert.equal(a.length, 1);
  assert.match(a[0].action, /Unknown tablet/);
});

test('blocking by another family counts as a warning sign', async () => {
  const before = await score(jake.child.id);
  const fr = (await ok(api('GET', '/parent/me', mia.pt))).children[0];
  const friendships = await ok(api('GET', `/parent/children/${fr.id}/overview`, mia.pt));
  const f = (friendships.friends ?? []).find((x: any) => x.first_name === 'Jake');
  await ok(api('POST', `/parent/children/${mia.child.id}/friends/${f.friendship_id}/block`, mia.pt));
  assert.equal(await score(jake.child.id), before + 4);
});

test('hidden location data is removed from photos before anyone sees them', async () => {
  // A tiny JPEG with an EXIF/GPS block, then picture data.
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from('GPSLatitude=-27.47 GPSLongitude=153.02', 'latin1')]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(exif.length + 2) >> 8, (exif.length + 2) & 255]), exif]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sos]);
  // Ava and Leo are new friends so the photo chat isn't affected by Jake's block.
  const ava = await family('Priya Shah', 'priya@example.com', 'Ava');
  const leo = await family('Ana Silva', 'ana@example.com', 'Leo');
  const fr = await ok(api('POST', '/child/friends', ava.ct, { inviteCode: leo.child.invite_code }));
  await ok(api('POST', `/parent/approvals/${fr.friendshipId}`, ava.pt, { decision: 'approve' }));
  await ok(api('POST', `/parent/approvals/${fr.friendshipId}`, leo.pt, { decision: 'approve' }));
  const ch = (await ok(api('GET', '/chats', ava.ct)))[0].id;
  const r = await ok(api('POST', `/chats/${ch}/messages`, ava.ct, { imageBase64: jpeg.toString('base64'), mime: 'image/jpeg', devLabel: 'safe' }));
  const img = await fetch(base + r.message.imageUrl, { headers: { authorization: `Bearer ${leo.ct}` } });
  const bytes = Buffer.from(await img.arrayBuffer());
  assert.equal(bytes.includes(Buffer.from('GPSLatitude')), false);
  assert.equal(bytes.includes(Buffer.from('Exif')), false);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]); // still a JPEG
});

test("five friend requests in a day: the sender's parent is told and it counts as a warning sign", async () => {
  const kids = [];
  for (let i = 0; i < 5; i++) kids.push(await family(`Parent ${i}`, `p${i}@example.com`, `Kid${i}`));
  const sender = kids[0];
  for (const k of kids.slice(1)) await ok(api('POST', '/child/friends', sender.ct, { inviteCode: k.child.invite_code }));
  const leo = await family('Extra Parent', 'extra@example.com', 'Extra');
  await ok(api('POST', '/child/friends', sender.ct, { inviteCode: leo.child.invite_code }));
  assert.equal((await alertsFor(sender.pt, 'Many friend requests')).length, 1);
  assert.equal(await score(sender.child.id), 4);
});
