// End-to-end tests for push tokens, daily screen-time limits, multi-school shop,
// inventory/variants, coupons, cancellations, partial refunds, reports & admin partner APIs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@127.0.0.1:5433/peerpod_test';
process.env.STORAGE_DIR ??= '/tmp/peerpod-test-storage';
process.env.DEFAULT_TIMEZONE ??= 'Europe/London';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe non-test DB');

const { pool, q, one } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');

let server: Server;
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

const Y = new Date().getFullYear();

async function family(name: string, email: string, child: string, age: number) {
  const reg = await ok(api('POST', '/parent/register', null, { name, email, password: 'correct-horse-battery', mobile: '0412345678', timezone: 'Europe/London' }));
  const code = /code is (\d{6})/.exec((await one(`SELECT body FROM email_outbox WHERE to_address = $1 ORDER BY created_at DESC LIMIT 1`, [email])).body)![1];
  await ok(api('POST', '/parent/verify-email', reg.token, { code }));
  await ok(api('POST', '/parent/verification/start', reg.token));
  const c = await ok(api('POST', '/parent/children', reg.token, { firstName: child, birthYear: Y - age, guardianConfirmed: true }));
  await ok(api('POST', `/parent/children/${c.id}/age-check/start`, reg.token));
  await ok(api('POST', '/parent/subscription/dev-start', reg.token, { plan: 'yearly' }));
  const { code: pc } = await ok(api('POST', `/parent/children/${c.id}/pairing-code`, reg.token));
  const { token: ct } = await ok(api('POST', '/child/pair', null, { code: pc }));
  return { pt: reg.token as string, ct: ct as string, child: c, email };
}

let admin = '', teacherA = '', teacherB = '', schoolA = '', schoolB = '', classA = '', classB = '';
let mia: Awaited<ReturnType<typeof family>>, ava: Awaited<ReturnType<typeof family>>;
let friendChat = '', classChatA = '';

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

  const f = await ok(api('POST', '/child/friends', mia.ct, { inviteCode: ava.child.invite_code }));
  await ok(api('POST', `/parent/approvals/${f.friendshipId}`, mia.pt, { decision: 'approve' }));
  await ok(api('POST', `/parent/approvals/${f.friendshipId}`, ava.pt, { decision: 'approve' }));
  friendChat = (await ok(api('GET', '/chats', mia.ct))).find((c: any) => c.kind === 'friend').id;

  teacherA = (await ok(api('POST', '/teacher/register', null, { name: 'Ms A', email: 'a@schoola.test', password: 'teacher-password-1', registrationNumber: '111111', registrationState: 'QLD', schoolName: 'Alpha Primary', schoolContactEmail: 'office@schoola.test' }))).token;
  teacherB = (await ok(api('POST', '/teacher/register', null, { name: 'Mr B', email: 'b@schoolb.test', password: 'teacher-password-1', registrationNumber: '222222', registrationState: 'NSW', schoolName: 'Beta High', schoolContactEmail: 'office@schoolb.test' }))).token;

  const teachers = await ok(api('GET', '/admin/teachers', admin));
  for (const t of teachers) {
    await ok(api('POST', `/admin/teachers/${t.id}`, admin, { decision: 'approve' }));
    await ok(api('POST', `/admin/teachers/${t.id}/shop-manager`, admin, { enabled: true }));
  }
  const schools = await ok(api('GET', '/admin/schools', admin));
  schoolA = schools.find((s: any) => s.name === 'Alpha Primary').id;
  schoolB = schools.find((s: any) => s.name === 'Beta High').id;
  await ok(api('PATCH', `/admin/schools/${schoolA}`, admin, { abn: '11111111111', shopEnabled: true, passStripeFees: true }));
  await ok(api('PATCH', `/admin/schools/${schoolB}`, admin, { abn: '22222222222', shopEnabled: true }));

  const clA = await ok(api('POST', '/teacher/classes', teacherA, { name: '6A', yearLevel: 'Year 6', subject: 'Maths' }));
  const clB = await ok(api('POST', '/teacher/classes', teacherB, { name: '7B', yearLevel: 'Year 7', subject: 'Art' }));
  classA = clA.id;
  classB = clB.id;
  classChatA = clA.chatId;

  await ok(api('POST', `/parent/children/${mia.child.id}/classes`, mia.pt, { joinCode: clA.join_code }));
  await ok(api('POST', `/parent/children/${mia.child.id}/classes`, mia.pt, { joinCode: clB.join_code }));
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

test('push token registration, validation and cleanup on logout / sign-out-devices', async () => {
  const bad = await api('POST', '/parent/push-token', mia.pt, { token: 'not-an-expo-token' });
  assert.equal(bad.status, 400);

  await ok(api('POST', '/parent/push-token', mia.pt, { token: 'ExponentPushToken[parent-1]', platform: 'ios' }));
  await ok(api('POST', '/child/push-token', mia.ct, { token: 'ExponentPushToken[child-1]', platform: 'android' }));
  await ok(api('POST', '/teacher/push-token', teacherA, { token: 'ExponentPushToken[teacher-1]', platform: 'web' }));

  assert.equal((await q(`SELECT * FROM push_tokens`)).length, 3);
  await ok(api('POST', `/parent/children/${mia.child.id}/sign-out-devices`, mia.pt));
  assert.equal((await q(`SELECT * FROM push_tokens WHERE subject_id = $1`, [mia.child.id])).length, 0);

  // Re-pair Mia for remaining tests
  const { code: pc } = await ok(api('POST', `/parent/children/${mia.child.id}/pairing-code`, mia.pt));
  const paired = await ok(api('POST', '/child/pair', null, { code: pc }));
  mia.ct = paired.token;
});

test('daily screen-time limit blocks friend chat when reached, while class chat stays open', async () => {
  // Disable quiet hours so this test is deterministic at any time of day.
  await ok(api('PATCH', `/parent/children/${mia.child.id}`, mia.pt, { dailyLimitMins: 15, quietFrom: '00:00', quietTo: '00:00' }));
  const beforeMe = await ok(api('GET', '/child/me', mia.ct));
  assert.equal(beforeMe.usage.limitMins, 15);
  assert.equal(beforeMe.usage.limitReached, false);

  for (let i = 0; i < 3; i++) {
    await ok(api('POST', '/child/usage', mia.ct, { seconds: 300 }));
  }
  const afterMe = await ok(api('GET', '/child/me', mia.ct));
  assert.equal(afterMe.usage.limitReached, true);

  const friendTry = await api('POST', `/chats/${friendChat}/messages`, mia.ct, { text: 'hello' });
  assert.equal(friendTry.status, 403);
  assert.equal(friendTry.body.error, 'daily_limit');

  // Class chat remains open even when daily friend chat limit is reached.
  await ok(api('POST', `/chats/${classChatA}/messages`, mia.ct, { text: 'question about maths' }));

  const ov = await ok(api('GET', `/parent/children/${mia.child.id}/overview`, mia.pt));
  assert.equal(ov.usage.limitReached, true);

  // Raise limit back for subsequent tests
  await ok(api('PATCH', `/parent/children/${mia.child.id}`, mia.pt, { dailyLimitMins: 120, quietFrom: '21:00', quietTo: '07:00' }));
});

test('multi-school shop, sizes/colours, stock & low-stock alerts, coupons, cancel & partial refunds, reports', async () => {
  const polo = await ok(api('POST', '/teacher/shop/items', teacherA, {
    name: 'School Polo',
    category: 'uniform',
    priceCents: 4000,
    options: ['8', '10'],
    colours: ['Navy', 'White'],
    stockQty: 3,
    lowStockThreshold: 2,
  }));
  await ok(api('POST', '/teacher/shop/items', teacherB, {
    name: 'Art Kit',
    category: 'stationery',
    priceCents: 2500,
  }));

  const shopView = await ok(api('GET', '/parent/shop', mia.pt));
  assert.equal(shopView.schools.length, 2);

  // Delivery is rejected in Phase 1.
  const delTry = await api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: polo.id, option: '8', colour: 'Navy', qty: 1 }],
    fulfilmentMode: 'delivery',
  });
  assert.equal(delTry.status, 400);
  assert.equal(delTry.body.error, 'pickup_only');

  // Create a 25% discount coupon.
  await ok(api('POST', '/teacher/shop/coupons', teacherA, { code: 'TERM1', discountPercent: 25, maxUses: 5 }));

  // Order 2 polos ($80 - 25% = $60), dropping stock from 3 -> 1 (<= lowStockThreshold 2).
  const ord1 = await ok(api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: polo.id, option: '8', colour: 'Navy', qty: 2 }],
    couponCode: 'term1',
  }));
  assert.equal(ord1.totalCents, 6000);
  assert.equal(ord1.discountCents, 2000);

  const lowAlert = await one(`SELECT subject FROM email_outbox WHERE to_address = 'a@schoola.test' AND subject LIKE 'Low stock alert:%'`);
  assert.ok(lowAlert);

  // Ordering 2 more exceeds remaining stock (1 left).
  const overStock = await api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: polo.id, option: '10', colour: 'White', qty: 2 }],
  });
  assert.equal(overStock.status, 400);
  assert.equal(overStock.body.error, 'out_of_stock');

  // Parent cancels ord1 before collection -> refunded & stock restored back to 3!
  const cancelled = await ok(api('POST', `/parent/orders/${ord1.orderId}/cancel`, mia.pt, { reason: 'Wrong size' }));
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.refunded, true);
  const poloAfterCancel = await one(`SELECT stock_qty FROM shop_items WHERE id = $1`, [polo.id]);
  assert.equal(poloAfterCancel.stock_qty, 3);

  // New order for 1 polo ($40), partial refund $15, then remaining $25.
  const ord2 = await ok(api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: polo.id, option: '10', colour: 'White', qty: 1 }],
  }));
  const part1 = await ok(api('POST', `/teacher/shop/orders/${ord2.orderId}`, teacherA, { status: 'refunded', amountCents: 1500 }));
  assert.equal(part1.status, 'paid');
  assert.equal(part1.refundedCents, 1500);

  const tooMuch = await api('POST', `/teacher/shop/orders/${ord2.orderId}`, teacherA, { status: 'refunded', amountCents: 3000 });
  assert.equal(tooMuch.status, 400);

  const part2 = await ok(api('POST', `/teacher/shop/orders/${ord2.orderId}`, teacherA, { status: 'refunded', amountCents: 2500 }));
  assert.equal(part2.status, 'refunded');

  const reports = await ok(api('GET', '/teacher/shop/reports', teacherA));
  assert.equal(reports.summary.cancelled_orders, 1);
  assert.equal(reports.summary.refunded_orders, 2);
  assert.equal(reports.summary.refunded_cents, 10000);
  assert.ok(reports.lowStock.some((x: any) => x.id === polo.id));
});

test('admin partner listing endpoints & school fee flag', async () => {
  const pub = await ok(api('POST', '/admin/publishers', admin, { name: 'EduPress', abn: '12345678901', contactEmail: 'hi@edupress.test', plan: 'starter', verified: true }));
  await ok(api('POST', '/admin/library', admin, { publisherId: pub.id, title: 'Maths Book', subject: 'Maths', yearLevel: 'Year 6', format: 'PDF', priceCents: 1200, approved: true }));
  await ok(api('POST', '/admin/offers', admin, { publisherId: pub.id, title: 'Term 1 Discount', body: 'Save 20% on Year 6 Maths books.', audienceRole: 'parent' }));

  assert.equal((await ok(api('GET', '/admin/publishers', admin))).length, 1);
  assert.equal((await ok(api('GET', '/admin/library', admin))).length, 1);
  assert.equal((await ok(api('GET', '/admin/offers', admin))).length, 1);

  const schools = await ok(api('GET', '/admin/schools', admin));
  assert.equal(schools.find((s: any) => s.id === schoolA).pass_stripe_fees, true);
});

test('health check, waitlist consent, and parent read-only class chat visibility', async () => {
  const h = await ok(api('GET', '/health'));
  assert.equal(h.ok, true);
  assert.equal(h.db, 'up');

  const noConsent = await api('POST', '/waitlist', null, { email: 'parent@waitlist.test', consent: false });
  assert.equal(noConsent.status, 400);

  const w1 = await ok(api('POST', '/waitlist', null, { email: 'parent@waitlist.test', consent: true }));
  assert.equal(w1.ok, true);
  assert.equal(w1.alreadyJoined, false);
  const w2 = await ok(api('POST', '/waitlist', null, { email: 'parent@waitlist.test', consent: true }));
  assert.equal(w2.alreadyJoined, true);

  const wl = await ok(api('GET', '/admin/waitlist', admin));
  assert.equal(wl.length, 1);
  assert.equal(wl[0].email, 'parent@waitlist.test');

  // Parent reads class chat for an enrolled class (read-only).
  await ok(api('POST', `/chats/${classChatA}/messages`, teacherA, { text: 'Welcome to 6A!' }));
  const pChat = await ok(api('GET', `/parent/children/${mia.child.id}/classes/${classA}/chat`, mia.pt));
  assert.equal(pChat.className, '6A');
  assert.ok(pChat.messages.some((m: any) => m.body === 'Welcome to 6A!'));

  // Non-enrolled child's parent cannot read 6A class chat.
  const denied = await api('GET', `/parent/children/${ava.child.id}/classes/${classA}/chat`, ava.pt);
  assert.equal(denied.status, 404);
});

test('AI text/image classifier adapters, production photo fail-safe, and hosted IDV re-check failure', async () => {
  const { config } = await import('../src/config.ts');
  const { classifyText, classifyImage } = await import('../src/providers/classifiers.ts');
  const { startCheck } = await import('../src/providers/idv.ts');

  const mockAi = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/text') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (String(body.text).includes('grooming_phrase')) {
          return res.end(JSON.stringify({ flagged: true, tier: 'critical', category: 'Grooming or sexual contact' }));
        }
        return res.end(JSON.stringify({ flagged: false }));
      }
      if (req.url === '/image') {
        return res.end(JSON.stringify({ verdict: 'known_abuse_match' }));
      }
      if (req.url === '/photodna') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        return res.end(JSON.stringify({ IsMatch: body.DataRepresentation === 'Base64' && !!body.Value, MatchDetails: [] }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => mockAi.listen(0, r));
  const aiBase = `http://127.0.0.1:${(mockAi.address() as AddressInfo).port}`;

  const prev = { ...config.moderation, isProd: config.isProd, idv: { ...config.idv } };
  try {
    // Production photo fail-safe when IMAGE_CLASSIFIER_URL is unset:
    config.isProd = true;
    config.moderation.imageClassifierUrl = '';
    await assert.rejects(() => classifyImage(Buffer.from('abc'), 'image/jpeg'), { code: 'photos_unavailable' });

    // Real HTTP text & image classifier contracts:
    config.moderation.textClassifierUrl = `${aiBase}/text`;
    config.moderation.textClassifierKey = 'test-key';
    config.moderation.imageClassifierUrl = `${aiBase}/image`;
    config.moderation.imageClassifierKey = 'test-key';
    const clean = await classifyText('hello friend');
    assert.equal(clean, null);
    const flagged = await classifyText('subtle grooming_phrase here');
    assert.equal(flagged?.verdict, 'block');
    assert.equal(flagged?.tier, 'critical');
    const imgVerdict = await classifyImage(Buffer.from('abc'), 'image/jpeg');
    assert.equal(imgVerdict, 'known_abuse_match');

    // PhotoDNA hash matching runs first and wins over other classifiers:
    config.moderation.photodnaApiKey = 'test-photodna-key';
    config.moderation.photodnaEndpoint = `${aiBase}/photodna`;
    config.moderation.imageClassifierUrl = '';
    const hashVerdict = await classifyImage(Buffer.from('abc'), 'image/jpeg');
    assert.equal(hashVerdict, 'known_abuse_match');

    // Production fail-safe: Sightengine-only (nudity/violence) without hash
    // matching must refuse photos.
    config.moderation.photodnaApiKey = '';
    config.moderation.imageClassifierUrl = 'sightengine';
    config.isProd = true;
    await assert.rejects(() => classifyImage(Buffer.from('abc'), 'image/jpeg'), { code: 'photos_unavailable' });
    config.isProd = false;

    // Hosted IDV start URL + failed under16 re-check webhook suspension:
    config.idv.provider = 'hosted';
    config.idv.startUrl = 'https://idv.example/verify?ref={ref}&type={type}';
    const chk = await startCheck('under16');
    assert.match(chk.url!, /^https:\/\/idv\.example\/verify\?ref=IDV-/);

    // Trigger recheck state on Ava, then fail webhook -> critical case + suspended!
    await q(`UPDATE children SET age_check_status = 'pending', age_check_ref = 'IDV-RECHECK-1', recheck_reason = 'Risk threshold reached' WHERE id = $1`, [ava.child.id]);
    const payload = JSON.stringify({ ref: 'IDV-RECHECK-1', check: 'under16', result: 'failed' });
    const sig = createHmac('sha256', config.idv.webhookSecret).update(payload).digest('hex');
    const wh = await fetch(base + '/webhooks/idv', { method: 'POST', headers: { 'x-signature': sig }, body: payload });
    assert.equal(wh.status, 200);
    const avaRow = await one(`SELECT status FROM children WHERE id = $1`, [ava.child.id]);
    assert.equal(avaRow.status, 'suspended');
  } finally {
    config.moderation.textClassifierUrl = prev.textClassifierUrl;
    config.moderation.textClassifierKey = prev.textClassifierKey;
    config.moderation.imageClassifierUrl = prev.imageClassifierUrl;
    config.moderation.imageClassifierKey = prev.imageClassifierKey;
    config.moderation.photodnaApiKey = prev.photodnaApiKey;
    config.moderation.photodnaEndpoint = prev.photodnaEndpoint;
    config.isProd = prev.isProd;
    config.idv.provider = prev.idv.provider;
    config.idv.startUrl = prev.idv.startUrl;
    mockAi.close();
  }
});

test('Veriff adapter: signed session creation and decision webhooks', async () => {
  const { config } = await import('../src/config.ts');
  const { startCheck } = await import('../src/providers/idv.ts');

  const seen: { headers: Record<string, string | string[] | undefined>; raw: string }[] = [];
  const mockVeriff = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ headers: req.headers, raw: Buffer.concat(chunks).toString('utf8') });
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/sessions') {
        return res.end(JSON.stringify({ status: 'success', verification: { id: 'veriff-session-1', url: 'https://veriff.example/session/1' } }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => mockVeriff.listen(0, r));
  const veriffBase = `http://127.0.0.1:${(mockVeriff.address() as AddressInfo).port}`;

  const prev = { ...config.idv, veriff: { ...config.idv.veriff } };
  const secret = 'test-veriff-shared-secret';
  const sendDecision = async (vendorData: string, status: string, person?: unknown, sigSecret = secret) => {
    const payload = JSON.stringify({ verification: { id: 'veriff-session-1', vendorData, status, code: 9001, ...(person ? { person } : {}) } });
    const sig = createHmac('sha256', sigSecret).update(payload).digest('hex');
    return fetch(base + '/webhooks/idv', { method: 'POST', headers: { 'x-hmac-signature': sig, 'content-type': 'application/json' }, body: payload });
  };
  try {
    config.idv.provider = 'veriff';
    config.idv.callbackUrl = 'https://peerpod.example/verification-complete';
    config.idv.veriff = { apiKey: 'test-veriff-api-key', sharedSecret: secret, baseUrl: veriffBase };

    // Session creation: correct endpoint, auth + HMAC headers, vendorData, no forced document type.
    const adult = await startCheck('adult');
    assert.equal(adult.url, 'https://veriff.example/session/1');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers['x-auth-client'], 'test-veriff-api-key');
    assert.equal(seen[0].headers['x-hmac-signature'], createHmac('sha256', secret).update(seen[0].raw).digest('hex'));
    const sentBody = JSON.parse(seen[0].raw);
    assert.equal(sentBody.verification.callback, 'https://peerpod.example/verification-complete');
    assert.equal(sentBody.verification.document, undefined);
    assert.deepEqual(JSON.parse(sentBody.verification.vendorData), { ref: adult.ref, check: 'adult' });

    // Approved adult decision (adult DOB) verifies the parent.
    await q(`UPDATE parents SET idv_status = 'pending', idv_ref = $1 WHERE email = $2`, [adult.ref, mia.email]);
    let wh = await sendDecision(JSON.stringify({ ref: adult.ref, check: 'adult' }), 'approved', { dateOfBirth: '1990-05-01' });
    assert.equal(wh.status, 200);
    assert.equal((await one(`SELECT idv_status FROM parents WHERE email = $1`, [mia.email])).idv_status, 'verified');

    // Declined under16 decision fails the child.
    const childCheck = await startCheck('under16');
    await q(`UPDATE children SET age_check_status = 'pending', age_check_ref = $1, recheck_reason = NULL WHERE id = $2`, [childCheck.ref, mia.child.id]);
    wh = await sendDecision(JSON.stringify({ ref: childCheck.ref, check: 'under16' }), 'declined');
    assert.equal(wh.status, 200);
    assert.equal((await one(`SELECT age_check_status FROM children WHERE id = $1`, [mia.child.id])).age_check_status, 'failed');

    // Approved but adult DOB on an under16 check must not pass (age band enforced, DOB not stored).
    await q(`UPDATE children SET age_check_status = 'pending', age_check_ref = $1 WHERE id = $2`, [childCheck.ref, mia.child.id]);
    wh = await sendDecision(JSON.stringify({ ref: childCheck.ref, check: 'under16' }), 'approved', { dateOfBirth: '1990-05-01' });
    assert.equal(wh.status, 200);
    assert.equal((await one(`SELECT age_check_status FROM children WHERE id = $1`, [mia.child.id])).age_check_status, 'failed');

    // Resubmission requested leaves the check pending.
    await q(`UPDATE children SET age_check_status = 'pending', age_check_ref = $1 WHERE id = $2`, [childCheck.ref, mia.child.id]);
    wh = await sendDecision(JSON.stringify({ ref: childCheck.ref, check: 'under16' }), 'resubmission_requested');
    assert.equal(wh.status, 200);
    assert.equal((await one(`SELECT age_check_status FROM children WHERE id = $1`, [mia.child.id])).age_check_status, 'pending');

    // Bad signature is rejected and changes nothing.
    wh = await sendDecision(JSON.stringify({ ref: childCheck.ref, check: 'under16' }), 'approved', undefined, 'wrong-secret');
    assert.equal(wh.status, 401);
    assert.equal((await one(`SELECT age_check_status FROM children WHERE id = $1`, [mia.child.id])).age_check_status, 'pending');
  } finally {
    config.idv.provider = prev.provider;
    config.idv.callbackUrl = prev.callbackUrl;
    config.idv.veriff = prev.veriff;
    mockVeriff.close();
  }
});
