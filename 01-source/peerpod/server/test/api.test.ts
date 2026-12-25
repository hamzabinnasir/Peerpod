// End-to-end tests against a real PostgreSQL database.
// Run: DATABASE_URL=postgres://... npm test   (the database is wiped first!)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import WebSocket from 'ws';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@localhost:5433/peerpod_test?host=/tmp';
process.env.STORAGE_DIR ??= '/tmp/peerpod-test-storage';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe a database whose name does not contain "test"');

const { pool, q, one } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { attachRealtime } = await import('../src/realtime.ts');
const { hashPassword, resetRateLimits } = await import('../src/auth.ts');
const { runJobs } = await import('../src/jobs.ts');

let server: Server;
let wss: { close: () => void; clients: Set<{ terminate: () => void }> };
let base = '';

async function api(method: string, path: string, token?: string | null, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: any = text;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, body: json };
}
const ok = async (p: Promise<{ status: number; body: any }>) => {
  const r = await p;
  assert.ok(r.status < 300, `expected success, got ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const lastEmailTo = async (to: string) => one(`SELECT * FROM email_outbox WHERE to_address = $1 ORDER BY created_at DESC LIMIT 1`, [to]);
const thisYear = new Date().getFullYear();

// Full parent + child setup through the real API.
async function family(name: string, emailAddr: string, childName: string, age: number, optIn = false) {
  const reg = await ok(api('POST', '/parent/register', null, { name, email: emailAddr, password: 'correct-horse-battery', mobile: '0412345678', offersOptIn: optIn }));
  const pt = reg.token;
  const mail = await lastEmailTo(emailAddr);
  const code = /code is (\d{6})/.exec(mail.body)![1];
  await ok(api('POST', '/parent/verify-email', pt, { code }));
  assert.equal((await ok(api('POST', '/parent/verification/start', pt))).status, 'verified');
  const child = await ok(api('POST', '/parent/children', pt, { firstName: childName, birthYear: thisYear - age, avatar: '🐼', guardianConfirmed: true }));
  await ok(api('POST', `/parent/children/${child.id}/age-check/start`, pt));
  await ok(api('POST', '/parent/subscription/dev-start', pt, { plan: 'yearly' }));
  const { code: pairCode } = await ok(api('POST', `/parent/children/${child.id}/pairing-code`, pt));
  const { token: ct } = await ok(api('POST', '/child/pair', null, { code: pairCode, deviceLabel: 'test phone' }));
  return { pt, ct, child, parentId: reg.parentId as string, email: emailAddr };
}

async function befriend(a: { ct: string; pt: string }, b: { pt: string; child: any }) {
  const r = await ok(api('POST', '/child/friends', a.ct, { inviteCode: b.child.invite_code }));
  await ok(api('POST', `/parent/approvals/${r.friendshipId}`, a.pt, { decision: 'approve' }));
  const done = await ok(api('POST', `/parent/approvals/${r.friendshipId}`, b.pt, { decision: 'approve' }));
  assert.equal(done.status, 'active');
  const chats = await ok(api('GET', '/chats', a.ct));
  return chats.find((c: any) => c.kind === 'friend' && c.title === b.child.first_name).id as string;
}

let adminToken = '';
let mia: Awaited<ReturnType<typeof family>>, jake: Awaited<ReturnType<typeof family>>, leo: Awaited<ReturnType<typeof family>>;
let miaJakeChat = '';

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  wss = attachRealtime(server) as any;
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  adminToken = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;
});

after(async () => {
  for (const c of wss.clients) c.terminate();
  wss.close();
  server.closeAllConnections();
  server.close();
  await pool.end();
});

test('parent sign-up rules: email, ID check, age range', async () => {
  const reg = await ok(api('POST', '/parent/register', null, { name: 'Pat Early', email: 'pat@example.com', password: 'correct-horse-battery', mobile: '0400000000' }));
  // ID check needs a confirmed email first.
  assert.equal((await api('POST', '/parent/verification/start', reg.token)).status, 403);
  // Can't add a child before the ID check.
  assert.equal((await api('POST', '/parent/children', reg.token, { firstName: 'X', birthYear: thisYear - 12, guardianConfirmed: true })).status, 403);
  // Duplicate email refused; short password refused.
  assert.equal((await api('POST', '/parent/register', null, { name: 'Pat', email: 'pat@example.com', password: 'correct-horse-battery', mobile: '0400000000' })).status, 409);
  assert.equal((await api('POST', '/parent/register', null, { name: 'Pat', email: 'p2@example.com', password: 'short', mobile: '0400000000' })).status, 400);
  // Wrong password.
  assert.equal((await api('POST', '/parent/login', null, { email: 'pat@example.com', password: 'nope-nope-nope' })).status, 401);
});

test('full family setup, ages 10–15 only', async () => {
  mia = await family('Sarah Mitchell', 'sarah@example.com', 'Mia', 12, true);
  jake = await family('Tom Brown', 'tom@example.com', 'Jake', 12, false);
  leo = await family('Ana Silva', 'ana@example.com', 'Leo', 13, false);
  assert.equal((await api('POST', '/parent/children', mia.pt, { firstName: 'Tiny', birthYear: thisYear - 8, guardianConfirmed: true })).status, 400);
  assert.equal((await api('POST', '/parent/children', mia.pt, { firstName: 'Big', birthYear: thisYear - 17, guardianConfirmed: true })).status, 400);
  const me = await ok(api('GET', '/child/me', mia.ct));
  assert.equal(me.first_name, 'Mia');
  assert.equal(me.planActive, true);
  // Pairing codes are single-use.
  const { code } = await ok(api('POST', `/parent/children/${mia.child.id}/pairing-code`, mia.pt));
  await ok(api('POST', '/child/pair', null, { code }));
  assert.equal((await api('POST', '/child/pair', null, { code })).status, 400);
});

test('children of the same parent only need one friendship approval', async () => {
  const sibling = await ok(api('POST', '/parent/children', mia.pt, {
    firstName: 'Ruby',
    birthYear: thisYear - 11,
    guardianConfirmed: true,
  }));
  await ok(api('POST', `/parent/children/${sibling.id}/age-check/start`, mia.pt));
  const pairing = await ok(api('POST', `/parent/children/${sibling.id}/pairing-code`, mia.pt));
  const siblingSession = await ok(api('POST', '/child/pair', null, { code: pairing.code, deviceLabel: 'Ruby phone' }));

  const request = await ok(api('POST', '/child/friends', mia.ct, { inviteCode: sibling.invite_code }));
  const approvals = await ok(api('GET', '/parent/approvals', mia.pt));
  const matching = approvals.filter((row: any) => row.id === request.friendshipId);
  assert.equal(matching.length, 1);
  const approved = await ok(api('POST', `/parent/approvals/${request.friendshipId}`, mia.pt, { decision: 'approve' }));
  assert.equal(approved.status, 'active');

  const chats = await ok(api('GET', '/chats', siblingSession.token));
  assert.ok(chats.some((chat: any) => chat.kind === 'friend'));
});

test('child help creates a safety case and parent alert', async () => {
  const result = await ok(api('POST', '/child/help', mia.ct, {
    category: 'bullying',
    details: 'Someone keeps calling me names and sending the messages to our whole class.',
  }));
  assert.equal(result.ok, true);
  const caseRow = await one(
    `SELECT source, category FROM moderation_cases WHERE subject_type = 'child' AND subject_id = $1 AND source = 'report' ORDER BY created_at DESC LIMIT 1`,
    [mia.child.id],
  );
  assert.equal(caseRow.source, 'report');
  assert.match(caseRow.category, /Help/);
  assert.equal((await ok(api('GET', '/parent/alerts', mia.pt))).length > 0, true);
});

test('friends need BOTH parents to approve before chatting', async () => {
  const r = await ok(api('POST', '/child/friends', mia.ct, { inviteCode: jake.child.invite_code }));
  assert.equal(r.status, 'pending');
  assert.equal((await ok(api('GET', '/parent/approvals', jake.pt))).length, 1);
  const half = await ok(api('POST', `/parent/approvals/${r.friendshipId}`, mia.pt, { decision: 'approve' }));
  assert.equal(half.status, 'waiting_for_other_parent');
  assert.equal((await ok(api('GET', '/chats', mia.ct))).length, 0);
  await ok(api('POST', `/parent/approvals/${r.friendshipId}`, jake.pt, { decision: 'approve' }));
  const chats = await ok(api('GET', '/chats', mia.ct));
  assert.equal(chats.length, 1);
  miaJakeChat = chats[0].id;
  // Approval emails went to both parents.
  assert.match((await lastEmailTo('tom@example.com')).body, /wants to be friends/);
});

test('children can manage group members and parents can mark alerts read', async () => {
  const nora = await family('Nora Green', 'nora@example.com', 'Nora', 12);
  const request = await ok(api('POST', '/child/friends', mia.ct, { inviteCode: nora.child.invite_code }));
  await ok(api('POST', `/parent/approvals/${request.friendshipId}`, mia.pt, { decision: 'approve' }));
  await ok(api('POST', `/parent/approvals/${request.friendshipId}`, nora.pt, { decision: 'approve' }));

  const group = await ok(api('POST', '/child/groups', mia.ct, { title: 'Footy team', memberIds: [jake.child.id] }));
  const detail = await ok(api('GET', `/chats/${group.chatId}/messages`, mia.ct));
  assert.equal(detail.members.length, 2);
  assert.equal(detail.group.isOwner, true);
  assert.equal((await api('PATCH', `/chats/${group.chatId}`, jake.ct, { title: 'Not allowed' })).status, 403);

  await ok(api('POST', `/chats/${group.chatId}/members`, mia.ct, { memberIds: [nora.child.id] }));
  assert.equal((await ok(api('GET', `/chats/${group.chatId}/messages`, nora.ct))).members.length, 3);
  await ok(api('DELETE', `/chats/${group.chatId}/members/${nora.child.id}`, mia.ct));
  await ok(api('POST', `/chats/${group.chatId}/leave`, jake.ct));
  assert.equal((await ok(api('GET', '/chats', jake.ct))).some((chat: any) => chat.id === group.chatId), false);
  assert.equal((await api('DELETE', `/chats/${group.chatId}`, jake.ct)).status, 403);
  await ok(api('PATCH', `/chats/${group.chatId}`, mia.ct, { title: 'Footy friends' }));
  await ok(api('DELETE', `/chats/${group.chatId}`, mia.ct));
  assert.equal((await ok(api('GET', '/chats', mia.ct))).some((chat: any) => chat.id === group.chatId), false);

  await ok(api('POST', '/parent/alerts/read', mia.pt));
  assert.equal((await ok(api('GET', '/parent/me', mia.pt))).unreadAlerts, 0);
});

test('a normal message is delivered and pushed live', async () => {
  const ws = new WebSocket(base.replace('http', 'ws') + `/realtime?token=${jake.ct}`);
  const got = new Promise<any>((resolve) => ws.on('message', (d) => { const e = JSON.parse(String(d)); if (e.type === 'message:new') resolve(e); }));
  await new Promise((r) => ws.on('open', r));
  const r = await ok(api('POST', `/chats/${miaJakeChat}/messages`, mia.ct, { text: 'see you at footy!' }));
  assert.equal(r.verdict, 'allow');
  assert.equal((await got).chatId, miaJakeChat);
  ws.close();
  const { messages } = await ok(api('GET', `/chats/${miaJakeChat}/messages`, jake.ct));
  assert.equal(messages.at(-1).body, 'see you at footy!');
});

test('hate speech is blocked before delivery, sender suspended, both parents alerted', async () => {
  const r = await ok(api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'go back to your own country' }));
  assert.equal(r.verdict, 'block');
  // Mia sees only a placeholder: no words.
  const { messages } = await ok(api('GET', `/chats/${miaJakeChat}/messages`, mia.ct));
  assert.equal(messages.at(-1).state, 'blocked');
  assert.equal(messages.at(-1).body, null);
  // Jake is suspended and can't send.
  const again = await api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'hello' });
  assert.equal(again.status, 403);
  assert.equal(again.body.error, 'suspended');
  // Both parents alerted, with email; the email does not contain the message.
  const miaAlerts = await ok(api('GET', '/parent/alerts', mia.pt));
  assert.equal(miaAlerts[0].category, 'Hate speech');
  assert.match(miaAlerts[0].action, /blocked before Mia saw it/);
  const jakeAlerts = await ok(api('GET', '/parent/alerts', jake.pt));
  assert.match(jakeAlerts[0].action, /tried to send was stopped/);
  const email = await lastEmailTo('sarah@example.com');
  assert.match(email.subject, /safety alert for Mia/);
  assert.doesNotMatch(email.body, /own country/);
  // Case is in the review queue with a 24h deadline.
  const cases = await ok(api('GET', '/admin/cases', adminToken));
  assert.equal(cases[0].category, 'Hate speech');
  assert.equal(cases[0].tier, 'high');
});

test('safety team can clear a case and restore the account', async () => {
  const [c] = await ok(api('GET', '/admin/cases', adminToken));
  await ok(api('POST', `/admin/cases/${c.id}/resolve`, adminToken, { decision: 'dismiss', notes: 'Context checked' }));
  await ok(api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'sorry about that' }));
});

test('swearing is masked; 3 strikes in 30 days suspends; confirmed ban blocks friendship', async () => {
  for (let i = 0; i < 2; i++) {
    const r = await ok(api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'that test was shit' }));
    assert.equal(r.verdict, 'mask');
    assert.equal(r.message.body, 'that test was s•••');
  }
  await ok(api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'shit again' }));
  assert.equal((await api('POST', `/chats/${miaJakeChat}/messages`, jake.ct, { text: 'hi' })).body.error, 'suspended');
  const alerts = await ok(api('GET', '/parent/alerts', jake.pt));
  assert.match(alerts[0].action, /3 warnings in 30 days/);
  // Mia's chat is now paused.
  assert.equal((await api('POST', `/chats/${miaJakeChat}/messages`, mia.ct, { text: 'hey' })).body.error, 'paused');
  const open = (await ok(api('GET', '/admin/cases', adminToken))).find((c: any) => c.subject_name === 'Jake');
  await ok(api('POST', `/admin/cases/${open.id}/resolve`, adminToken, { decision: 'confirm' }));
  const jakeChild = await one(`SELECT status FROM children WHERE id = $1`, [jake.child.id]);
  assert.equal(jakeChild.status, 'banned');
  assert.equal((await ok(api('GET', '/chats', mia.ct)))[0].paused, true);
});

test('cry for help: delivered with support, wellbeing alert to parent, urgent case', async () => {
  const leoChat = await befriend(mia, leo);
  const r = await ok(api('POST', `/chats/${leoChat}/messages`, mia.ct, { text: 'i want to kill myself' }));
  assert.equal(r.verdict, 'support');
  const a = (await ok(api('GET', '/parent/alerts', mia.pt)))[0];
  assert.equal(a.kind, 'wellbeing');
  assert.match((await lastEmailTo('sarah@example.com')).subject, /wellbeing check for Mia/);
  // Mia is NOT suspended for asking for help.
  await ok(api('POST', `/chats/${leoChat}/messages`, mia.ct, { text: 'ok thanks' }));
});

test('photos: safe ones delivered to members only; nude photo blocked and never served', async () => {
  const leoChat = (await ok(api('GET', '/chats', leo.ct))).find((c: any) => c.title === 'Mia').id;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cf000000040001017a8a8f0000000049454e44ae426082', 'hex').toString('base64');
  const safe = await ok(api('POST', `/chats/${leoChat}/messages`, leo.ct, { imageBase64: png, mime: 'image/png', devLabel: 'safe' }));
  const url = safe.message.imageUrl;
  assert.equal((await fetch(base + url, { headers: { authorization: `Bearer ${mia.ct}` } })).status, 200);
  assert.equal((await fetch(base + url, { headers: { authorization: `Bearer ${jake.ct}` } })).status, 403); // not in chat
  const bad = await ok(api('POST', `/chats/${leoChat}/messages`, leo.ct, { imageBase64: png, mime: 'image/png', devLabel: 'nudity' }));
  assert.equal(bad.verdict, 'block');
  const row = await one(`SELECT image_key FROM messages WHERE id = $1`, [bad.message.id]);
  assert.equal((await fetch(base + `/media/${row.image_key}`, { headers: { authorization: `Bearer ${mia.ct}` } })).status, 404);
  const alerts = await ok(api('GET', '/parent/alerts', mia.pt));
  assert.equal(alerts[0].category, 'Nudity');
  assert.equal(alerts[0].was_photo, true);
  assert.equal(alerts[0].message_text, null); // parents never see the photo
  const c = (await ok(api('GET', '/admin/cases', adminToken))).find((x: any) => x.category === 'Nudity');
  assert.equal(c.tier, 'critical');
  assert.ok(new Date(c.due_by).getTime() - Date.now() < 61 * 60_000); // 1 hour deadline
});

test('quiet hours stop friend chats', async () => {
  await ok(api('PATCH', `/parent/children/${mia.child.id}`, mia.pt, { quietFrom: '00:00', quietTo: '23:59' }));
  const chats = await ok(api('GET', '/chats', mia.ct));
  const r = await api('POST', `/chats/${chats.find((c: any) => c.title === 'Leo').id}/messages`, mia.ct, { text: 'hi' });
  assert.equal(r.body.error, 'quiet_hours');
  await ok(api('PATCH', `/parent/children/${mia.child.id}`, mia.pt, { quietFrom: '21:00', quietTo: '21:00' }));
});

test('teachers: approval required, class chat, posts, no private messages', async () => {
  const t = await ok(api('POST', '/teacher/register', null, { name: 'Linh Nguyen', email: 'linh@school.test', password: 'teacher-password-1', registrationNumber: '123456', registrationState: 'QLD', schoolName: 'Brookfield State School', schoolContactEmail: 'principal@school.test' }));
  assert.match((await lastEmailTo('principal@school.test')).subject, /confirm Linh Nguyen/);
  assert.equal((await api('POST', '/teacher/classes', t.token, { name: '6B Science', yearLevel: 'Year 6', subject: 'Science' })).status, 403);
  const pending = (await ok(api('GET', '/admin/teachers', adminToken))).find((x: any) => x.email === 'linh@school.test');
  await ok(api('POST', `/admin/teachers/${pending.id}`, adminToken, { decision: 'approve' }));
  const cl = await ok(api('POST', '/teacher/classes', t.token, { name: '6B Science', yearLevel: 'Year 6', subject: 'Science' }));
  await ok(api('POST', `/parent/children/${mia.child.id}/classes`, mia.pt, { joinCode: cl.join_code }));
  const assignment = await ok(api('POST', `/teacher/classes/${cl.id}/posts`, t.token, { kind: 'assignment', title: 'Volcano poster', body: 'A3 poster', dueDate: '2026-11-13' }));
  const lesson = await ok(api('POST', `/teacher/classes/${cl.id}/posts`, t.token, { kind: 'lesson', title: 'Volcano lesson', body: 'Learn how volcanoes form.' }));
  const announcement = await ok(api('POST', `/teacher/classes/${cl.id}/posts`, t.token, { kind: 'announcement', title: 'Field trip notice', body: 'Bring a hat on Friday.' }));
  const { classes } = await ok(api('GET', '/child/classes', mia.ct));
  assert.ok(classes[0].posts.some((p: any) => p.id === assignment.id));
  await ok(api('POST', `/child/posts/${lesson.id}/done`, mia.ct, { done: true }));
  assert.equal((await ok(api('GET', '/child/classes', mia.ct))).classes[0].posts.find((p: any) => p.id === lesson.id).done, true);
  const schoolwork = await ok(api('GET', `/parent/children/${mia.child.id}/schoolwork`, mia.pt));
  assert.equal(schoolwork.find((p: any) => p.id === announcement.id).body, 'Bring a hat on Friday.');

  await ok(api('PATCH', `/teacher/posts/${announcement.id}`, t.token, { title: 'Updated trip notice', body: 'Bring a hat and lunch.', dueDate: null, maxMark: null }));
  const updatedSchoolwork = await ok(api('GET', `/parent/children/${mia.child.id}/schoolwork`, mia.pt));
  assert.equal(updatedSchoolwork.find((p: any) => p.id === announcement.id).title, 'Updated trip notice');
  assert.equal((await api('DELETE', `/teacher/posts/${lesson.id}`, t.token)).status, 400);
  await ok(api('DELETE', `/teacher/posts/${announcement.id}`, t.token));
  await ok(api('PATCH', `/teacher/posts/${assignment.id}`, t.token, { title: 'Updated poster', body: 'A3 poster with labels.', dueDate: '2026-11-20', maxMark: 10 }));
  const quiz = await ok(api('POST', `/teacher/classes/${cl.id}/posts`, t.token, {
    kind: 'quiz',
    title: 'Volcano quiz',
    body: 'Choose the best answer.',
    quiz: [{ question: 'Where does lava come from?', options: ['A volcano', 'A river'], answer: 0 }],
  }));
  const sameQuiz = [{ question: 'Where does lava come from?', options: ['A volcano', 'A river'], answer: 0 }];
  await ok(api('PATCH', `/teacher/posts/${quiz.id}`, t.token, { title: 'Volcano quiz updated', body: 'Choose one.', quiz: sameQuiz }));
  await ok(api('POST', `/child/posts/${quiz.id}/quiz`, mia.ct, { answers: [0] }));
  assert.equal((await api('PATCH', `/teacher/posts/${quiz.id}`, t.token, {
    title: 'Volcano quiz updated',
    body: 'Choose one.',
    quiz: [{ question: 'What is magma?', options: ['Melted rock', 'Rain'], answer: 0 }],
  })).status, 400);
  // Teacher messages the whole class; it goes through the same checks.
  await ok(api('POST', `/chats/${cl.chatId}/messages`, t.token, { text: 'Bring your posters Friday' }));
  const { messages } = await ok(api('GET', `/chats/${cl.chatId}/messages`, mia.ct));
  assert.equal(messages[0].senderName, 'Linh Nguyen');
  // Teacher can't post into a friend chat.
  assert.equal((await api('POST', `/chats/${miaJakeChat}/messages`, t.token, { text: 'hi' })).status, 403);
  // Roster: first names only.
  const detail = await ok(api('GET', `/teacher/classes/${cl.id}`, t.token));
  assert.deepEqual(Object.keys(detail.students[0]).sort(), ['avatar', 'first_name']);
  (globalThis as any).teacher = { token: t.token, classId: cl.id };
});

test('Learning Library: only teacher-assigned items can be sent to a parent', async () => {
  const pub = await ok(api('POST', '/admin/publishers', adminToken, { name: 'Sample Learning Press', abn: '12345678901', contactEmail: 'sales@publisher.test', plan: 'growth', verified: true }));
  const item = await ok(api('POST', '/admin/library', adminToken, { publisherId: pub.id, title: 'Volcanoes & Earth Science', subject: 'Science', yearLevel: 'Year 6', format: 'eBook', priceCents: 995, approved: true }));
  const other = await ok(api('POST', '/admin/library', adminToken, { publisherId: pub.id, title: 'Unassigned Book', subject: 'Maths', yearLevel: 'Year 6', format: 'eBook', priceCents: 1500, approved: true }));
  const { token, classId } = (globalThis as any).teacher;
  await ok(api('POST', `/teacher/classes/${classId}/assign`, token, { itemId: item.id }));
  const { assigned } = await ok(api('GET', '/child/classes', mia.ct));
  assert.equal(assigned[0].title, 'Volcanoes & Earth Science');
  assert.equal(assigned[0].price_cents, undefined); // children never see prices
  await ok(api('POST', `/child/library/${item.id}/ask-parent`, mia.ct));
  assert.equal((await api('POST', `/child/library/${other.id}/ask-parent`, mia.ct)).status, 403);
  const learning = await ok(api('GET', '/parent/learning', mia.pt));
  assert.equal(learning.requests[0].title, 'Volcanoes & Earth Science');
  assert.equal(learning.requests[0].teacher, 'Linh Nguyen');
  (globalThis as any).publisherId = pub.id;
});

test('Learning offers go only to opted-in parents, publishers see counts, unsubscribe works', async () => {
  const offer = await ok(api('POST', '/admin/offers', adminToken, { publisherId: (globalThis as any).publisherId, title: 'Year 6 science pack', body: 'Twenty hands-on experiments for home.', audienceRole: 'parent', audienceYear: 6 }));
  const sent = await ok(api('POST', `/admin/offers/${offer.id}/send`, adminToken));
  assert.equal(sent.delivered, 1); // only Sarah opted in; Tom and Ana did not
  const mail = await lastEmailTo('sarah@example.com');
  assert.match(mail.body, /Your email address was not shared/);
  const unsub = /(\/unsubscribe\/parent\/[a-f0-9]+)/.exec(mail.body)![1];
  assert.equal((await ok(api('GET', '/parent/learning', mia.pt))).offers.length, 1);
  assert.equal((await ok(api('GET', '/parent/learning', jake.pt))).offers.length, 0);
  const stats = await ok(api('GET', `/admin/offers/${offer.id}/stats`, adminToken));
  assert.deepEqual(stats, { delivered: 1, opened: 0 });
  await fetch(base + unsub);
  assert.equal((await ok(api('GET', '/parent/learning', mia.pt))).offersOptIn, false);
});

test('subscriptions: webhook auth, renewal reminder once, expiry locks the child out', async () => {
  const hook = (body: unknown, secret = 'dev-subs-secret') =>
    fetch(base + '/webhooks/subscriptions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  assert.equal((await hook({ event: {} }, 'wrong')).status, 401);
  const in5days = Date.now() + 5 * 86_400_000;
  assert.equal((await hook({ event: { type: 'RENEWAL', app_user_id: leo.parentId, product_id: 'peerpod_monthly', expiration_at_ms: in5days, period_type: 'NORMAL', store: 'APP_STORE' } })).status, 200);
  const sub = await ok(api('GET', '/parent/subscription', leo.pt));
  assert.equal(sub.plan, 'monthly');
  assert.equal(sub.status, 'active');
  await runJobs();
  await runJobs();
  const reminders = await q(`SELECT * FROM email_outbox WHERE to_address = 'ana@example.com' AND category = 'renewal'`);
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].body, /\$4\.99/);
  await hook({ event: { type: 'EXPIRATION', app_user_id: leo.parentId, product_id: 'peerpod_monthly', expiration_at_ms: Date.now() - 1000 } });
  const r = await api('GET', '/child/classes', leo.ct); // reading still works
  assert.equal(r.status, 200);
  const send = await api('POST', '/child/friends', leo.ct, { inviteCode: mia.child.invite_code });
  assert.equal(send.status, 403);
  assert.match(send.body.message, /plan has ended/);
});

test('ID check webhook must be signed', async () => {
  const body = JSON.stringify({ ref: 'IDV-NOPE', check: 'adult', result: 'verified' });
  const bad = await fetch(base + '/webhooks/idv', { method: 'POST', headers: { 'x-signature': 'abc' }, body });
  assert.equal(bad.status, 401);
  const sig = createHmac('sha256', 'dev-idv-secret').update(body).digest('hex');
  const good = await fetch(base + '/webhooks/idv', { method: 'POST', headers: { 'x-signature': sig }, body });
  assert.equal(good.status, 200);
});

test('reports, export and delete', async () => {
  resetRateLimits();
  const leoChat = (await ok(api('GET', '/chats', mia.ct))).find((c: any) => c.title === 'Leo').id;
  const { messages } = await ok(api('GET', `/chats/${leoChat}/messages`, mia.ct));
  await ok(api('POST', `/messages/${messages[0].id}/report`, mia.ct, { reason: 'made me uncomfortable' }));
  assert.ok((await ok(api('GET', '/admin/cases', adminToken))).some((c: any) => c.source === 'report'));
  const data = await ok(api('GET', '/parent/export', mia.pt));
  assert.equal(data.children[0].first_name, 'Mia');
  assert.ok(data.messagesSentByChildren.length > 0);
  // Deleting removes the child but keeps messages held for safety cases.
  const held = await one(`SELECT count(*)::int AS n FROM messages WHERE sender_id = $1 AND held`, [mia.child.id]);
  await ok(api('DELETE', `/parent/children/${mia.child.id}`, mia.pt));
  assert.equal(await one(`SELECT 1 FROM children WHERE id = $1`, [mia.child.id]), undefined);
  const after = await one(`SELECT count(*)::int AS n FROM messages WHERE sender_id = $1`, [mia.child.id]);
  assert.equal(after.n, held.n);
  assert.equal((await api('GET', '/child/me', mia.ct)).status, 401); // her phone is signed out
});
