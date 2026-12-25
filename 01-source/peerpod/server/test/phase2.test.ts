// Phase 2: school administrator role, bulk classroom/student imports, home delivery.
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

let admin = '';
let schoolA = '', schoolB = '';
let teacherA = '', teacherB = ''; // approved shop/class teachers (tokens)
let pendingA = '', pendingB = ''; // pending teacher ids
let schoolAdminA = '', schoolAdminAId = '';
let mia: { pt: string; child: any };

async function registerTeacher(name: string, emailAddr: string, schoolName: string) {
  return ok(api('POST', '/teacher/register', null, {
    name, email: emailAddr, password: 'teacher-password-1', registrationNumber: '123456',
    registrationState: 'QLD', schoolName, schoolContactEmail: 'principal@school.test',
  }));
}

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
  server = createServer(buildApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await q(`INSERT INTO admins (email, name, password_hash) VALUES ('admin@peerpod.test','Safety Team',$1)`, [await hashPassword('admin-password-123')]);
  admin = (await ok(api('POST', '/admin/login', null, { email: 'admin@peerpod.test', password: 'admin-password-123' }))).token;

  // Approved teachers create the two school records.
  teacherA = (await registerTeacher('Linh Nguyen', 'linh@schoola.test', 'Brookfield State School')).token;
  teacherB = (await registerTeacher('Tom Baker', 'tom@schoolb.test', 'Riverton High School')).token;
  const teachers = await ok(api('GET', '/admin/teachers', admin));
  for (const t of teachers) await ok(api('POST', `/admin/teachers/${t.id}`, admin, { decision: 'approve' }));
  const schools = await ok(api('GET', '/admin/schools', admin));
  schoolA = schools.find((s: any) => s.name === 'Brookfield State School').id;
  schoolB = schools.find((s: any) => s.name === 'Riverton High School').id;

  // Pending teachers awaiting approval at each school.
  await registerTeacher('Pat Pending', 'pat@schoola.test', 'Brookfield State School');
  await registerTeacher('Sam Waiting', 'sam@schoolb.test', 'Riverton High School');
  const all = await ok(api('GET', '/admin/teachers', admin));
  pendingA = all.find((t: any) => t.email === 'pat@schoola.test').id;
  pendingB = all.find((t: any) => t.email === 'sam@schoolb.test').id;

  // Platform admin creates a school admin for school A.
  const created = await ok(api('POST', '/admin/school-admins', admin, {
    schoolId: schoolA, email: 'office@schoola.test', name: 'Brookfield Office', password: 'school-admin-pass-1',
  }));
  schoolAdminAId = created.id;
  schoolAdminA = (await ok(api('POST', '/school-admin/login', null, { email: 'office@schoola.test', password: 'school-admin-pass-1' }))).token;

  // A family whose child will be bulk-enrolled and shop at school A.
  const reg = await ok(api('POST', '/parent/register', null, { name: 'Sarah Mitchell', email: 'sarah@example.com', password: 'correct-horse-battery', mobile: '0412345678' }));
  const code = /code is (\d{6})/.exec((await one(`SELECT body FROM email_outbox WHERE to_address = 'sarah@example.com' ORDER BY created_at DESC LIMIT 1`)).body)![1];
  await ok(api('POST', '/parent/verify-email', reg.token, { code }));
  await ok(api('POST', '/parent/verification/start', reg.token));
  const child = await ok(api('POST', '/parent/children', reg.token, { firstName: 'Mia', birthYear: Y - 12, guardianConfirmed: true }));
  await ok(api('POST', `/parent/children/${child.id}/age-check/start`, reg.token));
  await ok(api('POST', '/parent/subscription/dev-start', reg.token, { plan: 'yearly' }));
  mia = { pt: reg.token, child };
});

after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

test('school admin sees only own-school pending teachers and approves them', async () => {
  const me = await ok(api('GET', '/school-admin/me', schoolAdminA));
  assert.equal(me.schoolName, 'Brookfield State School');
  const pending = await ok(api('GET', '/school-admin/teachers', schoolAdminA));
  assert.deepEqual(pending.map((t: any) => t.email), ['pat@schoola.test']);
  // Cannot approve another school's teacher.
  assert.equal((await api('POST', `/school-admin/teachers/${pendingB}`, schoolAdminA, { decision: 'approve' })).status, 403);
  assert.equal((await one(`SELECT status FROM teachers WHERE id = $1`, [pendingB])).status, 'pending');
  // Cannot reach the platform safety console APIs.
  assert.equal((await api('GET', '/admin/teachers', schoolAdminA)).status, 403);
  assert.equal((await api('GET', '/admin/cases', schoolAdminA)).status, 403);
  // Approves own-school teacher; approval links the teacher to the school.
  const r = await ok(api('POST', `/school-admin/teachers/${pendingA}`, schoolAdminA, { decision: 'approve' }));
  assert.equal(r.status, 'approved');
  const t = await one(`SELECT status, school_id FROM teachers WHERE id = $1`, [pendingA]);
  assert.equal(t.status, 'approved');
  assert.equal(t.school_id, schoolA);
  // Deciding twice is refused.
  assert.equal((await api('POST', `/school-admin/teachers/${pendingA}`, schoolAdminA, { decision: 'reject' })).status, 409);
});

let joinCode = '';

test('bulk classroom import creates classes with join codes and reports bad rows', async () => {
  const csv = [
    'teacher_email,class_name,year_level,subject',
    'linh@schoola.test,6B Science,Year 6,Science',
    'linh@schoola.test,6B Maths,Year 6,Maths',
    'tom@schoolb.test,9A English,Year 9,English', // other school: refused for school admin
    'ghost@schoola.test,6C Art,Year 6,Art', // unknown teacher
    'linh@schoola.test,,Year 6,Art', // missing class name
  ].join('\n');
  const r = await ok(api('POST', '/school-admin/import/classrooms', schoolAdminA, { csv }));
  assert.equal(r.total, 5);
  assert.equal(r.ok, 2);
  assert.equal(r.failed, 3);
  assert.equal(r.results[0].status, 'created');
  assert.match(r.results[0].joinCode, /^[A-Z0-9]{6}$/);
  joinCode = r.results[0].joinCode;
  assert.equal(r.results[2].status, 'error');
  assert.match(r.results[2].error, /another school/);
  // Re-importing the same class is a no-op reported as exists.
  const again = await ok(api('POST', '/school-admin/import/classrooms', schoolAdminA, {
    csv: 'teacher_email,class_name,year_level,subject\nlinh@schoola.test,6B Science,Year 6,Science',
  }));
  assert.equal(again.results[0].status, 'exists');
  assert.equal(again.results[0].joinCode, joinCode);
  // The teacher can see the imported classes.
  const classes = await ok(api('GET', '/teacher/classes', teacherA));
  assert.equal(classes.length, 2);
});

test('bulk student import enrols valid rows and reports invalid rows', async () => {
  const csv = [
    'parent_email,child_first_name,birth_year,class_join_code',
    `sarah@example.com,Mia,${Y - 12},${joinCode}`, // valid
    `sarah@example.com,Mia,${Y - 8},${joinCode}`, // age out of range
    `nobody@example.com,Kid,${Y - 12},${joinCode}`, // unknown parent
    `sarah@example.com,Mia,${Y - 12},ZZZZZZ`, // unknown class
    `sarah@example.com,Ghost,${Y - 12},${joinCode}`, // child not added by parent
  ].join('\n');
  const r = await ok(api('POST', '/school-admin/import/students', schoolAdminA, { csv }));
  assert.equal(r.total, 5);
  assert.equal(r.ok, 1);
  assert.equal(r.failed, 4);
  assert.equal(r.results[0].status, 'enrolled');
  assert.match(r.results[1].error, /outside the 10-15 range/);
  assert.match(r.results[2].error, /no parent account/);
  assert.match(r.results[3].error, /no class with join code/);
  assert.match(r.results[4].error, /parent must add the child/);
  // Enrolment + class chat membership are in place.
  const enrolled = await one(`SELECT 1 FROM class_enrolments WHERE child_id = $1`, [mia.child.id]);
  assert.ok(enrolled);
  // Platform admin import is unscoped and class_name lookup works.
  const byName = await ok(api('POST', '/admin/import/students', admin, {
    csv: `parent_email,child_first_name,age,class_name,teacher_email\nsarah@example.com,Mia,12,6B Maths,linh@schoola.test`,
  }));
  assert.equal(byName.results[0].status, 'enrolled');
});

test('home delivery: fee in total, staff progress delivery, pickup still works', async () => {
  // School A shop + delivery on ($7.50 fee); teacher A manages the shop.
  await ok(api('PATCH', `/admin/schools/${schoolA}`, admin, {
    abn: '12345678901', shopEnabled: true, deliveryEnabled: true, deliveryFeeCents: 750,
  }));
  const teachers = await ok(api('GET', '/admin/teachers', admin));
  const linh = teachers.find((t: any) => t.email === 'linh@schoola.test');
  await ok(api('POST', `/admin/teachers/${linh.id}/shop-manager`, admin, { enabled: true }));
  const item = await ok(api('POST', '/teacher/shop/items', teacherA, { name: 'School Polo', category: 'uniform', priceCents: 4000 }));

  // Parent sees delivery availability and fee.
  const shopView = await ok(api('GET', '/parent/shop', mia.pt));
  const schoolView = shopView.schools.find((s: any) => s.id === schoolA);
  assert.equal(schoolView.delivery_enabled, true);
  assert.equal(schoolView.delivery_fee_cents, 750);

  // Delivery without a complete address is refused.
  const noAddress = await api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id, items: [{ itemId: item.id, qty: 1 }], fulfilmentMode: 'delivery',
  });
  assert.equal(noAddress.status, 400);
  assert.equal(noAddress.body.error, 'delivery_address');

  // Delivery order: total includes the fee.
  const delivery = await ok(api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: item.id, qty: 2 }],
    fulfilmentMode: 'delivery',
    deliveryAddress: { line1: '12 Smith Street', suburb: 'Brookfield', state: 'QLD', postcode: '4069', notes: 'Leave at front door' },
  }));
  assert.equal(delivery.status, 'paid'); // simulated payment in development
  assert.equal(delivery.totalCents, 8000 + 750);
  assert.equal(delivery.deliveryFeeCents, 750);
  const stored = await one(`SELECT fulfilment_mode, delivery_fee_cents, delivery_line1, delivery_suburb, delivery_state, delivery_postcode FROM orders WHERE id = $1`, [delivery.orderId]);
  assert.equal(stored.fulfilment_mode, 'delivery');
  assert.equal(stored.delivery_fee_cents, 750);
  assert.equal(stored.delivery_line1, '12 Smith Street');
  assert.equal(stored.delivery_postcode, '4069');

  // Staff progress the delivery; pickup-only statuses are refused for it.
  assert.equal((await api('POST', `/teacher/shop/orders/${delivery.orderId}`, teacherA, { status: 'collected' })).status, 400);
  assert.equal((await ok(api('POST', `/teacher/shop/orders/${delivery.orderId}`, teacherA, { status: 'out_for_delivery', deliveryNote: 'Van 2, ETA 4pm' }))).status, 'out_for_delivery');
  assert.equal((await ok(api('POST', `/teacher/shop/orders/${delivery.orderId}`, teacherA, { status: 'delivered' }))).status, 'delivered');
  const done = await one(`SELECT status, delivery_note, out_for_delivery_at, delivered_at FROM orders WHERE id = $1`, [delivery.orderId]);
  assert.equal(done.status, 'delivered');
  assert.equal(done.delivery_note, 'Van 2, ETA 4pm');
  assert.ok(done.out_for_delivery_at && done.delivered_at);

  // Pickup still works with no delivery fee.
  const pickup = await ok(api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id, items: [{ itemId: item.id, qty: 1 }], fulfilmentMode: 'pickup',
  }));
  assert.equal(pickup.totalCents, 4000);
  assert.equal(pickup.deliveryFeeCents, 0);
  assert.equal((await api('POST', `/teacher/shop/orders/${pickup.orderId}`, teacherA, { status: 'out_for_delivery' })).status, 400);
  assert.equal((await ok(api('POST', `/teacher/shop/orders/${pickup.orderId}`, teacherA, { status: 'ready' }))).status, 'ready');
  assert.equal((await ok(api('POST', `/teacher/shop/orders/${pickup.orderId}`, teacherA, { status: 'collected' }))).status, 'collected');

  // School B has delivery off: delivery orders there are refused as pickup-only.
  await ok(api('PATCH', `/admin/schools/${schoolB}`, admin, { abn: '10987654321', shopEnabled: true }));
  const tom = teachers.find((t: any) => t.email === 'tom@schoolb.test');
  await ok(api('POST', `/admin/teachers/${tom.id}/shop-manager`, admin, { enabled: true }));
  // Mia is not enrolled at school B, so use a direct order attempt against a B item:
  // enrolment guard fires first (403) unless she joins a B class. Join via import.
  const bClass = await ok(api('POST', '/admin/import/classrooms', admin, {
    csv: 'teacher_email,class_name,year_level,subject\ntom@schoolb.test,9A English,Year 9,English',
  }));
  await ok(api('POST', '/admin/import/students', admin, {
    csv: `parent_email,child_first_name,birth_year,class_join_code\nsarah@example.com,Mia,${Y - 12},${bClass.results[0].joinCode}`,
  }));
  const bItem = await ok(api('POST', '/teacher/shop/items', teacherB, { name: 'Art Kit', category: 'stationery', priceCents: 2500 }));
  const refused = await api('POST', '/parent/orders', mia.pt, {
    childId: mia.child.id,
    items: [{ itemId: bItem.id, qty: 1 }],
    fulfilmentMode: 'delivery',
    deliveryAddress: { line1: '12 Smith Street', suburb: 'Brookfield', state: 'QLD', postcode: '4069' },
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, 'pickup_only');
});

test('platform admin can list and disable school admins', async () => {
  const list = await ok(api('GET', '/admin/school-admins', admin));
  assert.equal(list.length, 1);
  assert.equal(list[0].school_name, 'Brookfield State School');
  assert.equal(list[0].active, true);
  await ok(api('PATCH', `/admin/school-admins/${schoolAdminAId}`, admin, { active: false }));
  // Existing session is revoked and login is refused.
  assert.equal((await api('GET', '/school-admin/me', schoolAdminA)).status, 401);
  assert.equal((await api('POST', '/school-admin/login', null, { email: 'office@schoola.test', password: 'school-admin-pass-1' })).status, 403);
});
