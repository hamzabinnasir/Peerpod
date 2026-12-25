// Completion pass: readiness, school-admin push + teacher-pending alerts,
// email outbox backoff/dead-letter, coupon release + abandoned checkout
// expiry, school pickup details, learning-offer expiry.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://postgres@localhost:5432/peerpod_test';
process.env.STORAGE_DIR ??= '/tmp/peerpod-test-storage';
if (!/test/.test(process.env.DATABASE_URL)) throw new Error('Refusing to wipe a database whose name does not contain "test"');

const { pool, q, one } = await import('../src/db.ts');
const { migrate } = await import('../src/migrate.ts');
const { buildApp } = await import('../src/app.ts');
const { hashPassword } = await import('../src/auth.ts');
const { flushOutbox, mailBackoffMinutes } = await import('../src/mailer.ts');
const { expireAbandonedOrders } = await import('../src/routes/shop.ts');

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
let admin = '', teacher = '', teacherId = '', schoolId = '', schoolAdmin = '', parent = '', childId = '', itemId = '';

async function registerTeacher(name: string, emailAddr: string) {
  return ok(api('POST', '/teacher/register', null, {
    name, email: emailAddr, password: 'teacher-password-1', registrationNumber: '123456',
    registrationState: 'QLD', schoolName: 'Brookfield State School', schoolContactEmail: 'principal@school.test',
  }));
}

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  await migrate(); // schema additions must stay idempotent
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  admin = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;

  teacher = (await registerTeacher('Linh Nguyen', 'linh@school.test')).token;
  const teachers = await ok(api('GET', '/admin/teachers', admin));
  teacherId = teachers[0].id;
  await ok(api('POST', `/admin/teachers/${teacherId}`, admin, { decision: 'approve' }));
  schoolId = (await ok(api('GET', '/admin/schools', admin)))[0].id;
  await q(`UPDATE schools SET shop_enabled = true WHERE id = $1`, [schoolId]);
  await q(`UPDATE teachers SET can_manage_shop = true WHERE id = $1`, [teacherId]);

  await ok(api('POST', '/admin/school-admins', admin, {
    schoolId, email: 'office@school.test', name: 'Brookfield Office', password: 'school-admin-pass-1',
  }));
  schoolAdmin = (await ok(api('POST', '/school-admin/login', null, { email: 'office@school.test', password: 'school-admin-pass-1' }))).token;

  const reg = await ok(api('POST', '/parent/register', null, { name: 'Sarah Mitchell', email: 'sarah@example.com', password: 'correct-horse-battery', mobile: '0412345678' }));
  parent = reg.token;
  const code = /code is (\d{6})/.exec((await one(`SELECT body FROM email_outbox WHERE to_address = 'sarah@example.com' ORDER BY created_at DESC LIMIT 1`)).body)![1];
  await ok(api('POST', '/parent/verify-email', parent, { code }));
  await ok(api('POST', '/parent/verification/start', parent));
  const child = await ok(api('POST', '/parent/children', parent, { firstName: 'Mia', birthYear: Y - 12, guardianConfirmed: true }));
  childId = child.id;
  await ok(api('POST', `/parent/children/${childId}/age-check/start`, parent));
  await ok(api('POST', '/parent/subscription/dev-start', parent, { plan: 'yearly' }));

  const cls = await one(`INSERT INTO classes (teacher_id, name, year_level, subject, join_code) VALUES ($1,'Year 6','6','General','ABC123') RETURNING id`, [teacherId]);
  await q(`INSERT INTO class_enrolments (class_id, child_id) VALUES ($1,$2)`, [cls.id, childId]);
  const item = await one(
    `INSERT INTO shop_items (school_id, name, category, price_cents, stock_qty) VALUES ($1,'School hat','uniform',2000,5) RETURNING id`,
    [schoolId],
  );
  itemId = item.id;
  await q(`INSERT INTO shop_coupons (school_id, code, discount_percent, max_uses) VALUES ($1,'SAVE10',10,1)`, [schoolId]);
});

after(async () => {
  server?.close();
  await pool.end();
});

test('readiness endpoint reports db and integration flags without secrets', async () => {
  const r = await ok(api('GET', '/health/ready'));
  assert.equal(r.ok, true);
  assert.equal(r.db, 'up');
  assert.equal(typeof r.paymentsConfigured, 'boolean');
  assert.equal(typeof r.hashMatchingConfigured, 'boolean');
  assert.ok(!JSON.stringify(r).match(/secret|password|key=/i));
});

test('school admin can register a push token; invalid tokens rejected', async () => {
  await ok(api('POST', '/school-admin/push-token', schoolAdmin, { token: 'ExponentPushToken[abc123]', platform: 'android' }));
  const row = await one(`SELECT role FROM push_tokens WHERE token = 'ExponentPushToken[abc123]'`);
  assert.equal(row.role, 'school_admin');
  const bad = await api('POST', '/school-admin/push-token', schoolAdmin, { token: 'not-a-token!!' });
  assert.equal(bad.status, 400);
});

test('new pending teacher alerts the school administrator by email', async () => {
  await registerTeacher('Pat Pending', 'pat@school.test');
  const mail = await one(
    `SELECT subject FROM email_outbox WHERE to_address = 'office@school.test' AND subject LIKE 'Teacher awaiting approval%' ORDER BY created_at DESC LIMIT 1`,
  );
  assert.ok(mail, 'school admin should be emailed about the pending teacher');
});

test('email outbox: backoff skips future rows, dead letters visible and retryable', async () => {
  assert.equal(mailBackoffMinutes(1), 5);
  assert.equal(mailBackoffMinutes(3), 20);
  assert.equal(mailBackoffMinutes(20), 24 * 60);
  await q(`INSERT INTO email_outbox (to_address, subject, body, category, attempts, next_attempt_at)
           VALUES ('later@example.com','Later','x','account',1, now() + interval '1 hour')`);
  await q(`INSERT INTO email_outbox (to_address, subject, body, category, attempts, last_error)
           VALUES ('dead@example.com','Dead','x','safety',8,'smtp down')`);
  await flushOutbox();
  const later = await one(`SELECT sent_at FROM email_outbox WHERE to_address = 'later@example.com'`);
  assert.equal(later.sent_at, null, 'row inside its backoff window must not be sent early');
  const stats = await ok(api('GET', '/admin/outbox', admin));
  assert.ok(stats.dead >= 1);
  assert.ok(stats.deadLetters.some((d: any) => d.to_address === 'dead@example.com'));
  assert.ok(!('body' in stats.deadLetters[0]), 'dead-letter list must not expose message bodies');
  const retry = await ok(api('POST', '/admin/outbox/retry', admin, {}));
  assert.ok(retry.requeued >= 1);
  const dead = await one(`SELECT attempts, next_attempt_at FROM email_outbox WHERE to_address = 'dead@example.com'`);
  assert.equal(dead.attempts, 0);
});

test('pickup details: teacher sets them, parents see them, receipt includes them', async () => {
  const saved = await ok(api('PATCH', '/teacher/shop/settings', teacher, {
    pickupTimes: 'Mon-Fri 8:30am-3:30pm', pickupInstructions: 'Front desk, bring your order number.',
  }));
  assert.equal(saved.pickup_times, 'Mon-Fri 8:30am-3:30pm');
  const shop = await ok(api('GET', '/parent/shop', parent));
  assert.equal(shop.schools[0].pickup_instructions, 'Front desk, bring your order number.');
  const order = await ok(api('POST', '/parent/orders', parent, { childId, items: [{ itemId, qty: 1 }] }));
  assert.equal(order.status, 'paid');
  const receipt = await one(`SELECT body FROM email_outbox WHERE to_address = 'sarah@example.com' AND subject LIKE 'Receipt:%' ORDER BY created_at DESC LIMIT 1`);
  assert.match(receipt.body, /Pickup times: Mon-Fri/);
  assert.match(receipt.body, /Front desk/);
  const orders = await ok(api('GET', '/parent/orders', parent));
  assert.equal(orders[0].pickup_times, 'Mon-Fri 8:30am-3:30pm');
  // Clean up so coupon/stock assertions below start from known values.
  await ok(api('POST', `/parent/orders/${order.orderId}/cancel`, parent, {}));
});

test('coupon use is released when the parent cancels', async () => {
  const beforeRow = await one(`SELECT stock_qty FROM shop_items WHERE id = $1`, [itemId]);
  const order = await ok(api('POST', '/parent/orders', parent, { childId, items: [{ itemId, qty: 1 }], couponCode: 'save10' }));
  let coupon = await one(`SELECT uses_count FROM shop_coupons WHERE code = 'SAVE10'`);
  assert.equal(coupon.uses_count, 1);
  await ok(api('POST', `/parent/orders/${order.orderId}/cancel`, parent, {}));
  coupon = await one(`SELECT uses_count FROM shop_coupons WHERE code = 'SAVE10'`);
  assert.equal(coupon.uses_count, 0, 'cancelled order must give the coupon use back');
  const afterRow = await one(`SELECT stock_qty FROM shop_items WHERE id = $1`, [itemId]);
  assert.equal(afterRow.stock_qty, beforeRow.stock_qty);
});

test('abandoned checkout expires: stock and coupon restored', async () => {
  const order = await ok(api('POST', '/parent/orders', parent, { childId, items: [{ itemId, qty: 2 }], couponCode: 'SAVE10' }));
  const stockDuring = (await one(`SELECT stock_qty FROM shop_items WHERE id = $1`, [itemId])).stock_qty;
  // Simulate a Stripe checkout that was never completed.
  await q(`UPDATE orders SET status = 'pending_payment', created_at = now() - interval '2 days' WHERE id = $1`, [order.orderId]);
  const expired = await expireAbandonedOrders();
  assert.equal(expired, 1);
  const row = await one(`SELECT status, cancel_reason FROM orders WHERE id = $1`, [order.orderId]);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancel_reason, 'Checkout not completed');
  const stockAfter = (await one(`SELECT stock_qty FROM shop_items WHERE id = $1`, [itemId])).stock_qty;
  assert.equal(stockAfter, stockDuring + 2);
  const coupon = await one(`SELECT uses_count FROM shop_coupons WHERE code = 'SAVE10'`);
  assert.equal(coupon.uses_count, 0);
  // A fresh pending order is not expired early.
  const fresh = await ok(api('POST', '/parent/orders', parent, { childId, items: [{ itemId, qty: 1 }] }));
  await q(`UPDATE orders SET status = 'pending_payment' WHERE id = $1`, [fresh.orderId]);
  assert.equal(await expireAbandonedOrders(), 0);
  await q(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [fresh.orderId]);
});

test('expired learning offer cannot be sent', async () => {
  const pub = await one(
    `INSERT INTO publishers (name, abn, contact_email, plan, verified_at) VALUES ('Books Co','12345678901','hi@books.test','starter', now()) RETURNING id`,
  );
  const offer = await ok(api('POST', '/admin/offers', admin, {
    publisherId: pub.id, title: 'Old offer', body: 'This offer has already expired.', audienceRole: 'parent',
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  }));
  const send = await api('POST', `/admin/offers/${offer.id}/send`, admin, {});
  assert.equal(send.status, 400);
  assert.equal(send.body.error, 'offer_expired');
});
