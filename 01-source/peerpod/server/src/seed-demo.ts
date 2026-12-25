// Peerpod demo seed — development/demo databases ONLY.
//
// Usage (from server\):  npm run seed:demo
// Optional:              DEMO_PASSWORD='YourDemoPassword123!' npm run seed:demo
//
// Idempotency approach: delete-and-recreate, inside one transaction.
// Every row this script owns is identified by a demo email, demo code,
// demo school/publisher name, or a '[DEMO]' marker, and only those rows are
// deleted before the demo dataset is inserted fresh. Real accounts and data
// are never touched. Re-running therefore resets the demo to a known state
// (including pairing codes and order states) instead of duplicating it.
// IDs change on each run; counts and credentials stay the same.
//
// Refuses to run when NODE_ENV=production.

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data: NODE_ENV=production.');
  process.exit(1);
}

const { hashPassword, sha256 } = await import('./auth.ts');
const { pool, tx, one, q } = await import('./db.ts');
const { migrate } = await import('./migrate.ts');

const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'PeerpodDemo123!';
if (DEMO_PASSWORD.length < 12) {
  console.error('DEMO_PASSWORD must be at least 12 characters.');
  process.exit(1);
}

const EMAILS = {
  admin: 'demo.admin@peerpod.example',
  schoolAdmin: 'demo.schooladmin@peerpod.example',
  teacher: 'demo.teacher@peerpod.example',
  pendingTeacher: 'demo.pending.teacher@peerpod.example',
  parent1: 'demo.parent1@peerpod.example',
  parent2: 'demo.parent2@peerpod.example',
  publisher: 'demo.publisher@peerpod.example',
  waitlist: 'demo.waitlist@peerpod.example',
};
const SCHOOL_NAME = 'Peerpod Demo School';
const CLASS_JOIN_CODE = 'DEMO26';
const PAIRING_CODES = { ava: 'DEMOAVA1', liam: 'DEMOLIAM' };

await migrate();
const passwordHash = await hashPassword(DEMO_PASSWORD);
const year = new Date().getFullYear();

const counts = await tx(async (db) => {
  // ---------- Delete previous demo-owned rows (children first) ----------
  const demoParents = await q<{ id: string }>(
    `SELECT id FROM parents WHERE email = ANY($1)`,
    [[EMAILS.parent1, EMAILS.parent2]],
    db,
  );
  const demoTeachers = await q<{ id: string }>(
    `SELECT id FROM teachers WHERE email = ANY($1)`,
    [[EMAILS.teacher, EMAILS.pendingTeacher]],
    db,
  );
  const demoChildren = await q<{ id: string }>(
    `SELECT id FROM children WHERE parent_id = ANY($1::uuid[]) OR invite_code IN ('DEMOAV01','DEMOLI01')`,
    [demoParents.map((p) => p.id)],
    db,
  );
  const subjectIds = [
    ...demoParents.map((p) => p.id),
    ...demoTeachers.map((t) => t.id),
    ...demoChildren.map((c) => c.id),
  ];
  if (subjectIds.length) {
    await q(`DELETE FROM sessions WHERE subject_id = ANY($1::uuid[])`, [subjectIds], db);
    await q(`DELETE FROM push_tokens WHERE subject_id = ANY($1::uuid[])`, [subjectIds], db);
  }
  await q(`DELETE FROM orders WHERE payment_ref LIKE 'demo-%' OR parent_id = ANY($1::uuid[])`, [demoParents.map((p) => p.id)], db);
  await q(`DELETE FROM moderation_cases WHERE notes LIKE '[DEMO]%'`, [], db);
  await q(`DELETE FROM alerts WHERE action LIKE '[DEMO]%'`, [], db);
  await q(
    `DELETE FROM chats WHERE title LIKE 'Demo %'
        OR friendship_id IN (SELECT id FROM friendships WHERE child_a = ANY($1::uuid[]) OR child_b = ANY($1::uuid[]))
        OR class_id IN (SELECT id FROM classes WHERE join_code = $2)`,
    [demoChildren.map((c) => c.id), CLASS_JOIN_CODE],
    db,
  );
  await q(`DELETE FROM classes WHERE join_code = $1`, [CLASS_JOIN_CODE], db);
  await q(`DELETE FROM friendships WHERE child_a = ANY($1::uuid[]) OR child_b = ANY($1::uuid[])`, [demoChildren.map((c) => c.id)], db);
  await q(`DELETE FROM children WHERE id = ANY($1::uuid[])`, [demoChildren.map((c) => c.id)], db);
  await q(`DELETE FROM parents WHERE email = ANY($1)`, [[EMAILS.parent1, EMAILS.parent2]], db);
  await q(`DELETE FROM teachers WHERE email = ANY($1)`, [[EMAILS.teacher, EMAILS.pendingTeacher]], db);
  await q(`DELETE FROM school_admins WHERE email = $1`, [EMAILS.schoolAdmin], db);
  await q(`DELETE FROM schools WHERE lower(name) = lower($1)`, [SCHOOL_NAME], db);
  await q(`DELETE FROM publishers WHERE contact_email = $1`, [EMAILS.publisher], db);
  await q(`DELETE FROM admins WHERE email = $1`, [EMAILS.admin], db);
  await q(`DELETE FROM waitlist WHERE email = $1`, [EMAILS.waitlist], db);

  // ---------- Platform admin + school + school admin ----------
  const admin = await one(
    `INSERT INTO admins (email, name, password_hash) VALUES ($1,'Demo Platform Admin',$2) RETURNING id`,
    [EMAILS.admin, passwordHash],
    db,
  );
  const school = await one(
    `INSERT INTO schools (name, abn, contact_email, shop_enabled, delivery_enabled, delivery_fee_cents)
     VALUES ($1,'12 345 678 901','office@peerpod-demo.example',true,true,695) RETURNING id`,
    [SCHOOL_NAME],
    db,
  );
  const schoolAdmin = await one(
    `INSERT INTO school_admins (school_id, email, password_hash, name) VALUES ($1,$2,$3,'Demo School Admin') RETURNING id`,
    [school.id, EMAILS.schoolAdmin, passwordHash],
    db,
  );

  // ---------- Teachers (one approved + shop manager, one pending) ----------
  const teacher = await one(
    `INSERT INTO teachers (email, password_hash, name, registration_number, registration_state, school_name, school_contact_email, status, approved_at, school_id, can_manage_shop, offers_opt_in)
     VALUES ($1,$2,'Ms Demo Teacher','DEMO-REG-001','NSW',$3,'office@peerpod-demo.example','approved',now(),$4,true,true) RETURNING id`,
    [EMAILS.teacher, passwordHash, SCHOOL_NAME, school.id],
    db,
  );
  const pendingTeacher = await one(
    `INSERT INTO teachers (email, password_hash, name, registration_number, registration_state, school_name, school_contact_email, status)
     VALUES ($1,$2,'Mr Pending Teacher','DEMO-REG-002','NSW',$3,'office@peerpod-demo.example','pending') RETURNING id`,
    [EMAILS.pendingTeacher, passwordHash, SCHOOL_NAME],
    db,
  );

  // ---------- Parents (email + ID verified, active subscription) ----------
  async function makeParent(email: string, name: string, mobile: string) {
    const p = await one(
      `INSERT INTO parents (email, password_hash, name, mobile, timezone, email_verified_at, idv_status, idv_ref, idv_verified_at, offers_opt_in, offers_opt_in_at)
       VALUES ($1,$2,$3,$4,'Australia/Sydney',now(),'verified','demo-idv',now(),true,now()) RETURNING id`,
      [email, passwordHash, name, mobile],
      db,
    );
    await q(
      `INSERT INTO subscriptions (parent_id, plan, status, expires_at, provider, provider_ref)
       VALUES ($1,'yearly','active',now() + interval '1 year','demo','demo-subscription')`,
      [p.id],
      db,
    );
    return p;
  }
  const parent1 = await makeParent(EMAILS.parent1, 'Demo Parent One', '0400000001');
  const parent2 = await makeParent(EMAILS.parent2, 'Demo Parent Two', '0400000002');

  // ---------- Children (age check passed, screen-time + quiet hours) ----------
  async function makeChild(parentId: string, firstName: string, age: number, avatar: string, inviteCode: string) {
    return one(
      `INSERT INTO children (parent_id, first_name, birth_year, avatar, age_check_status, age_check_ref, invite_code, quiet_from, quiet_to, daily_limit_mins)
       VALUES ($1,$2,$3,$4,'passed','demo-age-check',$5,'21:00','07:00',90) RETURNING id`,
      [parentId, firstName, year - age, avatar, inviteCode],
      db,
    );
  }
  const ava = await makeChild(parent1.id, 'Ava', 12, '🦊', 'DEMOAV01');
  const liam = await makeChild(parent2.id, 'Liam', 11, '🐨', 'DEMOLI01');

  for (const [child, code] of [[ava, PAIRING_CODES.ava], [liam, PAIRING_CODES.liam]] as const) {
    await q(
      `INSERT INTO pairing_codes (code_hash, child_id, expires_at) VALUES ($1,$2,now() + interval '7 days')`,
      [sha256(code), child.id],
      db,
    );
  }

  // ---------- Approved friendship + friend chat ----------
  const [childA, childB] = ava.id < liam.id ? [ava, liam] : [liam, ava];
  const friendship = await one(
    `INSERT INTO friendships (child_a, child_b, requested_by, a_parent_approved, b_parent_approved, status)
     VALUES ($1,$2,$3,true,true,'active') RETURNING id`,
    [childA.id, childB.id, ava.id],
    db,
  );
  const friendChat = await one(
    `INSERT INTO chats (kind, title, friendship_id, created_by) VALUES ('friend','Demo Ava and Liam',$1,$2) RETURNING id`,
    [friendship.id, ava.id],
    db,
  );
  for (const child of [ava, liam]) {
    await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2)`, [friendChat.id, child.id], db);
  }
  const safeMessages: [string, string][] = [
    [ava.id, 'Hi Liam! Are you doing the maths homework tonight?'],
    [liam.id, 'Yep, I finished question 3. Want to compare answers at school tomorrow?'],
    [ava.id, 'Sounds good. See you in class!'],
  ];
  for (const [sender, body] of safeMessages) {
    await q(
      `INSERT INTO messages (chat_id, sender_type, sender_id, body, state) VALUES ($1,'child',$2,$3,'delivered')`,
      [friendChat.id, sender, body],
      db,
    );
  }

  // ---------- Class, enrolments, class chat, posts, submission ----------
  const klass = await one(
    `INSERT INTO classes (teacher_id, name, year_level, subject, join_code)
     VALUES ($1,'Demo Year 6 Maths','Year 6','Mathematics',$2) RETURNING id`,
    [teacher.id, CLASS_JOIN_CODE],
    db,
  );
  for (const child of [ava, liam]) {
    await q(`INSERT INTO class_enrolments (class_id, child_id) VALUES ($1,$2)`, [klass.id, child.id], db);
  }
  const classChat = await one(
    `INSERT INTO chats (kind, title, avatar, class_id) VALUES ('class','Demo Year 6 Maths','🏫',$1) RETURNING id`,
    [klass.id],
    db,
  );
  await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'teacher',$2)`, [classChat.id, teacher.id], db);
  for (const child of [ava, liam]) {
    await q(`INSERT INTO chat_members (chat_id, member_type, member_id) VALUES ($1,'child',$2)`, [classChat.id, child.id], db);
  }
  await q(
    `INSERT INTO messages (chat_id, sender_type, sender_id, body, state)
     VALUES ($1,'teacher',$2,'Welcome to Demo Year 6 Maths! Please check the lesson and homework for this week.','delivered')`,
    [classChat.id, teacher.id],
    db,
  );

  const lesson = await one(
    `INSERT INTO class_posts (class_id, kind, title, body) VALUES ($1,'lesson','Demo lesson: Fractions','Watch the fractions video, then try the practice questions on page 12.') RETURNING id`,
    [klass.id],
    db,
  );
  const assignment = await one(
    `INSERT INTO class_posts (class_id, kind, title, body, due_date, max_mark)
     VALUES ($1,'assignment','Demo homework: Fraction worksheet','Complete questions 1 to 10 and hand in your working.',CURRENT_DATE + 3,10) RETURNING id`,
    [klass.id],
    db,
  );
  await one(
    `INSERT INTO class_posts (class_id, kind, title, body) VALUES ($1,'announcement','Demo announcement: Library day','Remember to bring your library book on Friday.') RETURNING id`,
    [klass.id],
    db,
  );
  const quiz = await one(
    `INSERT INTO class_posts (class_id, kind, title, body, quiz)
     VALUES ($1,'quiz','Demo quiz: Fractions check','Answer each question. You get your score straight away.',$2::jsonb) RETURNING id`,
    [klass.id, JSON.stringify([
      { question: 'What is 1/2 of 10?', options: ['2', '5', '10'], answer: 1 },
      { question: 'Which fraction is bigger?', options: ['1/4', '1/2'], answer: 1 },
    ])],
    db,
  );
  await q(`INSERT INTO post_done (post_id, child_id) VALUES ($1,$2)`, [lesson.id, ava.id], db);
  await q(
    `INSERT INTO submissions (post_id, child_id, body, status) VALUES ($1,$2,'Demo homework hand-in: Q1 = 1/2, Q2 = 3/4, Q3 = 5/8. I showed my working for each question.','submitted')`,
    [assignment.id, ava.id],
    db,
  );

  // ---------- Publisher, library item, offer ----------
  const publisher = await one(
    `INSERT INTO publishers (name, abn, contact_email, plan, verified_at)
     VALUES ('Demo Learning Publisher','98 765 432 109',$1,'growth',now()) RETURNING id`,
    [EMAILS.publisher],
    db,
  );
  const libraryItem = await one(
    `INSERT INTO library_items (publisher_id, title, subject, year_level, format, price_cents, url, emoji, approved)
     VALUES ($1,'Demo Fractions Workbook','Mathematics','Year 6','Workbook',1499,'https://example.com/demo-fractions','📚',true) RETURNING id`,
    [publisher.id],
    db,
  );
  await q(`INSERT INTO class_assignments (class_id, item_id) VALUES ($1,$2)`, [klass.id, libraryItem.id], db);
  await q(`INSERT INTO parent_requests (child_id, item_id, class_id) VALUES ($1,$2,$3)`, [ava.id, libraryItem.id, klass.id], db);
  const offer = await one(
    `INSERT INTO offers (publisher_id, title, body, audience_role, audience_year, audience_subject, sent_at)
     VALUES ($1,'Demo offer: Fractions practice pack','A demo learning offer from a verified publisher, sent only to opted-in parents.','parent','Year 6','Mathematics',now()) RETURNING id`,
    [publisher.id],
    db,
  );
  await q(`INSERT INTO offer_deliveries (offer_id, recipient_type, recipient_id) VALUES ($1,'parent',$2)`, [offer.id, parent1.id], db);

  // ---------- Shop items, coupon, pickup + delivery orders ----------
  const uniform = await one(
    `INSERT INTO shop_items (school_id, name, description, category, price_cents, options, colours, stock_qty, variant_stocks, required, active)
     VALUES ($1,'Demo School Polo','Demo uniform polo shirt.','uniform',3500,$2,$3,40,$4::jsonb,true,true) RETURNING id`,
    [school.id, ['Size 10', 'Size 12', 'Size 14'], ['Navy', 'White'],
     JSON.stringify({ 'Size 10|Navy': 10, 'Size 12|Navy': 15, 'Size 14|Navy': 5, 'Size 12|White': 10 })],
    db,
  );
  const canteen = await one(
    `INSERT INTO shop_items (school_id, name, description, category, price_cents, allergens, stock_qty, required, active)
     VALUES ($1,'Demo Canteen Sandwich','Demo canteen lunch item.','canteen',650,'Contains gluten and egg. May contain sesame.',50,false,true) RETURNING id`,
    [school.id],
    db,
  );
  const stationery = await one(
    `INSERT INTO shop_items (school_id, name, description, category, price_cents, stock_qty, required, active)
     VALUES ($1,'Demo Stationery Pack','Demo pencils, ruler and exercise book pack.','stationery',1200,60,true,true) RETURNING id`,
    [school.id],
    db,
  );
  await one(
    `INSERT INTO shop_items (school_id, name, description, category, price_cents, stock_qty, active)
     VALUES ($1,'Demo Excursion Ticket','Demo school excursion ticket.','excursion',1800,100,true) RETURNING id`,
    [school.id],
    db,
  );
  await q(
    `INSERT INTO shop_coupons (school_id, code, discount_percent, max_uses, active) VALUES ($1,'DEMO10',10,100,true)`,
    [school.id],
    db,
  );

  async function makeOrder(opts: {
    ref: string;
    fulfilment: 'pickup' | 'delivery';
    lines: { itemId: string; name: string; option?: string; colour?: string; qty: number; unitCents: number }[];
  }) {
    const itemsTotal = opts.lines.reduce((s, l) => s + l.qty * l.unitCents, 0);
    const deliveryFee = opts.fulfilment === 'delivery' ? 695 : 0;
    const order = await one(
      `INSERT INTO orders (school_id, parent_id, child_id, child_name, status, total_cents, payment_provider, payment_ref, paid_at,
                           fulfilment_mode, pickup_notes, delivery_fee_cents, delivery_address,
                           delivery_line1, delivery_suburb, delivery_state, delivery_postcode, delivery_note)
       VALUES ($1,$2,$3,'Ava','paid',$4,'simulated',$5,now(),$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14) RETURNING id`,
      [
        school.id, parent1.id, ava.id, itemsTotal + deliveryFee, opts.ref, opts.fulfilment,
        opts.fulfilment === 'pickup' ? 'Collect from the school office.' : null,
        deliveryFee,
        opts.fulfilment === 'delivery'
          ? JSON.stringify({ line1: '1 Demo Street', suburb: 'Sydney', state: 'NSW', postcode: '2000', notes: 'Demo delivery address' })
          : null,
        opts.fulfilment === 'delivery' ? '1 Demo Street' : null,
        opts.fulfilment === 'delivery' ? 'Sydney' : null,
        opts.fulfilment === 'delivery' ? 'NSW' : null,
        opts.fulfilment === 'delivery' ? '2000' : null,
        opts.fulfilment === 'delivery' ? 'Demo delivery address' : null,
      ],
      db,
    );
    for (const l of opts.lines) {
      await q(
        `INSERT INTO order_items (order_id, item_id, name, option, colour, qty, unit_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [order.id, l.itemId, l.name, l.option ?? null, l.colour ?? null, l.qty, l.unitCents],
        db,
      );
    }
    return order;
  }
  await makeOrder({
    ref: 'demo-pickup-order',
    fulfilment: 'pickup',
    lines: [
      { itemId: uniform.id, name: 'Demo School Polo', option: 'Size 12', colour: 'Navy', qty: 1, unitCents: 3500 },
      { itemId: stationery.id, name: 'Demo Stationery Pack', qty: 1, unitCents: 1200 },
    ],
  });
  await makeOrder({
    ref: 'demo-delivery-order',
    fulfilment: 'delivery',
    lines: [
      { itemId: canteen.id, name: 'Demo Canteen Sandwich', qty: 2, unitCents: 650 },
      { itemId: stationery.id, name: 'Demo Stationery Pack', qty: 1, unitCents: 1200 },
    ],
  });

  // ---------- Demo moderation case + parent alert (safe, marked demo) ----------
  const flagged = await one(
    `INSERT INTO messages (chat_id, sender_type, sender_id, body, state, tier, category, held)
     VALUES ($1,'child',$2,'[DEMO] Example flagged message for safety review. No harmful content.','blocked','medium','Demo safety review',true) RETURNING id`,
    [friendChat.id, liam.id],
    db,
  );
  await q(
    `INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, reported_by, status, due_by, notes)
     VALUES ($1,'child',$2,'medium','Demo safety review','report',$3,'open',now() + interval '24 hours','[DEMO] Seeded example case for the admin console demo. Dismiss it during the demo, then re-run seed:demo to reset.')`,
    [flagged.id, liam.id, parent1.id],
    db,
  );
  await q(
    `INSERT INTO alerts (parent_id, child_id, kind, tier, category, sender_label, action, next_step, message_id)
     VALUES ($1,$2,'safety','medium','Demo safety review','Peerpod safety team',
             '[DEMO] A message to Ava was flagged for safety review and was not delivered.',
             'Open the safety console demo case to see how the team reviews it.',$3)`,
    [parent1.id, ava.id, flagged.id],
    db,
  );

  // ---------- Waitlist ----------
  await q(
    `INSERT INTO waitlist (email, marketing_consent, consented_at) VALUES ($1,true,now())`,
    [EMAILS.waitlist],
    db,
  );

  // ---------- Counts (demo-owned rows only) ----------
  const count = async (sql: string, params: unknown[] = []) =>
    (await one<{ n: number }>(sql, params, db))!.n;
  return {
    admins: await count(`SELECT count(*)::int n FROM admins WHERE email = $1`, [EMAILS.admin]),
    schools: await count(`SELECT count(*)::int n FROM schools WHERE lower(name) = lower($1)`, [SCHOOL_NAME]),
    schoolAdmins: await count(`SELECT count(*)::int n FROM school_admins WHERE email = $1`, [EMAILS.schoolAdmin]),
    teachers: await count(`SELECT count(*)::int n FROM teachers WHERE email = ANY($1)`, [[EMAILS.teacher, EMAILS.pendingTeacher]]),
    parents: await count(`SELECT count(*)::int n FROM parents WHERE email = ANY($1)`, [[EMAILS.parent1, EMAILS.parent2]]),
    children: await count(`SELECT count(*)::int n FROM children WHERE invite_code IN ('DEMOAV01','DEMOLI01')`),
    subscriptions: await count(`SELECT count(*)::int n FROM subscriptions WHERE provider = 'demo'`),
    friendships: await count(`SELECT count(*)::int n FROM friendships WHERE id = $1`, [friendship.id]),
    chats: await count(`SELECT count(*)::int n FROM chats WHERE id = ANY($1::uuid[])`, [[friendChat.id, classChat.id]]),
    messages: await count(`SELECT count(*)::int n FROM messages WHERE chat_id = ANY($1::uuid[])`, [[friendChat.id, classChat.id]]),
    classes: await count(`SELECT count(*)::int n FROM classes WHERE join_code = $1`, [CLASS_JOIN_CODE]),
    enrolments: await count(`SELECT count(*)::int n FROM class_enrolments WHERE class_id = $1`, [klass.id]),
    classPosts: await count(`SELECT count(*)::int n FROM class_posts WHERE class_id = $1`, [klass.id]),
    submissions: await count(`SELECT count(*)::int n FROM submissions WHERE post_id = $1`, [assignment.id]),
    publishers: await count(`SELECT count(*)::int n FROM publishers WHERE contact_email = $1`, [EMAILS.publisher]),
    libraryItems: await count(`SELECT count(*)::int n FROM library_items WHERE publisher_id = $1`, [publisher.id]),
    offers: await count(`SELECT count(*)::int n FROM offers WHERE publisher_id = $1`, [publisher.id]),
    shopItems: await count(`SELECT count(*)::int n FROM shop_items WHERE school_id = $1`, [school.id]),
    orders: await count(`SELECT count(*)::int n FROM orders WHERE payment_ref LIKE 'demo-%'`),
    moderationCases: await count(`SELECT count(*)::int n FROM moderation_cases WHERE notes LIKE '[DEMO]%'`),
    alerts: await count(`SELECT count(*)::int n FROM alerts WHERE action LIKE '[DEMO]%'`),
    waitlist: await count(`SELECT count(*)::int n FROM waitlist WHERE email = $1`, [EMAILS.waitlist]),
    _ids: { admin: admin.id, schoolAdmin: schoolAdmin.id, pendingTeacher: pendingTeacher.id, quiz: quiz.id },
  };
});

const { _ids, ...entityCounts } = counts;
console.log('Peerpod demo seed complete. Demo-owned row counts:');
for (const [k, v] of Object.entries(entityCounts)) console.log(`  ${k}: ${v}`);
console.log('');
console.log('Demo credentials (development/demo database only — change DEMO_PASSWORD before sharing):');
console.log(`  Password for every demo account: ${DEMO_PASSWORD}`);
console.log(`  Platform admin : ${EMAILS.admin}`);
console.log(`  School admin   : ${EMAILS.schoolAdmin}`);
console.log(`  Teacher        : ${EMAILS.teacher}  (approved, shop manager)`);
console.log(`  Pending teacher: ${EMAILS.pendingTeacher}  (approve via school admin)`);
console.log(`  Parent 1       : ${EMAILS.parent1}  (child: Ava)`);
console.log(`  Parent 2       : ${EMAILS.parent2}  (child: Liam)`);
console.log(`  Child pairing  : Ava ${PAIRING_CODES.ava} / Liam ${PAIRING_CODES.liam} (single-use, 7 days; regenerate in parent app if used)`);
console.log(`  Child invite   : Ava DEMOAV01 / Liam DEMOLI01`);
console.log(`  Class join code: ${CLASS_JOIN_CODE}`);
console.log('Re-run `npm run seed:demo` any time to reset the demo dataset.');
await pool.end();
