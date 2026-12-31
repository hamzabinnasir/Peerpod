-- Peerpod database schema (PostgreSQL 14+). Applied by `npm run migrate`.
-- Every statement is idempotent so migrate can be re-run safely.

-- ---------- People ----------

CREATE TABLE IF NOT EXISTS parents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  mobile text NOT NULL,
  timezone text NOT NULL DEFAULT 'Australia/Sydney',
  email_verified_at timestamptz,
  email_code_hash text,
  email_code_expires timestamptz,
  -- Adult ID check. Only the result and the provider's reference are stored:
  -- never the licence, passport or selfie.
  idv_status text NOT NULL DEFAULT 'none' CHECK (idv_status IN ('none','pending','verified','failed')),
  idv_ref text,
  idv_verified_at timestamptz,
  -- Learning offers: Spam Act consent, off by default.
  offers_opt_in boolean NOT NULL DEFAULT false,
  offers_opt_in_at timestamptz,
  unsubscribe_token text NOT NULL DEFAULT encode(gen_random_bytes(18), 'hex'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS children (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  first_name text NOT NULL,
  birth_year int NOT NULL,
  avatar text NOT NULL DEFAULT '🦊',
  age_check_status text NOT NULL DEFAULT 'none' CHECK (age_check_status IN ('none','pending','passed','failed')),
  age_check_ref text,
  -- Shown to friends as a QR code / code so they can send a friend request in person.
  invite_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','banned')),
  quiet_from text NOT NULL DEFAULT '21:00',
  quiet_to text NOT NULL DEFAULT '07:00',
  daily_limit_mins int NOT NULL DEFAULT 90,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS children_parent ON children(parent_id);

CREATE TABLE IF NOT EXISTS teachers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  registration_number text NOT NULL,
  registration_state text NOT NULL,
  school_name text NOT NULL,
  school_contact_email text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','suspended')),
  approved_at timestamptz,
  offers_opt_in boolean NOT NULL DEFAULT false,
  unsubscribe_token text NOT NULL DEFAULT encode(gen_random_bytes(18), 'hex'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('parent','child','teacher','admin','school_admin')),
  subject_id uuid NOT NULL,
  device_label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_subject ON sessions(subject_id);

-- Single-use code a parent generates to sign a child's phone in.
CREATE TABLE IF NOT EXISTS pairing_codes (
  code_hash text PRIMARY KEY,
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

-- ---------- Friends ----------

-- child_a < child_b so each pair exists once.
CREATE TABLE IF NOT EXISTS friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_a uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  child_b uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL,
  a_parent_approved boolean NOT NULL DEFAULT false,
  b_parent_approved boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','declined','blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (child_a < child_b),
  UNIQUE (child_a, child_b)
);

-- ---------- School ----------

CREATE TABLE IF NOT EXISTS classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  name text NOT NULL,
  year_level text NOT NULL,
  subject text NOT NULL,
  join_code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS class_enrolments (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, child_id)
);

CREATE TABLE IF NOT EXISTS class_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('lesson','assignment','announcement')),
  title text NOT NULL,
  body text NOT NULL,
  due_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS post_done (
  post_id uuid NOT NULL REFERENCES class_posts(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, child_id)
);

-- ---------- Chat ----------

CREATE TABLE IF NOT EXISTS chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('friend','group','class')),
  title text,
  avatar text,
  friendship_id uuid UNIQUE REFERENCES friendships(id) ON DELETE SET NULL,
  class_id uuid UNIQUE REFERENCES classes(id) ON DELETE CASCADE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  member_type text NOT NULL CHECK (member_type IN ('child','teacher')),
  member_id uuid NOT NULL,
  PRIMARY KEY (chat_id, member_type, member_id)
);
CREATE INDEX IF NOT EXISTS chat_members_member ON chat_members(member_id);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_type text NOT NULL CHECK (sender_type IN ('child','teacher')),
  sender_id uuid NOT NULL,
  body text,
  image_key text,
  state text NOT NULL CHECK (state IN ('delivered','masked','blocked','support')),
  tier text,
  category text,
  -- Held messages are evidence for a safety case and are not deleted by retention.
  held boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, created_at);

CREATE TABLE IF NOT EXISTS strikes (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  message_id uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS strikes_child ON strikes(child_id, at);

-- ---------- Safety ----------

CREATE TABLE IF NOT EXISTS alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES parents(id) ON DELETE CASCADE,
  child_id uuid REFERENCES children(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'safety' CHECK (kind IN ('safety','wellbeing','approval','account')),
  tier text,
  category text,
  sender_label text,
  action text NOT NULL,
  next_step text,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alerts_parent ON alerts(parent_id, created_at DESC);

-- Review queue for the human safety team.
CREATE TABLE IF NOT EXISTS moderation_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('child','teacher')),
  subject_id uuid NOT NULL,
  tier text NOT NULL,
  category text NOT NULL,
  source text NOT NULL CHECK (source IN ('auto','report')),
  reported_by uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','confirmed','dismissed')),
  due_by timestamptz NOT NULL,
  notes text,
  resolved_by uuid,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cases_open ON moderation_cases(status, due_by);

-- ---------- Learning Library & partners ----------

CREATE TABLE IF NOT EXISTS publishers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  abn text NOT NULL,
  contact_email text NOT NULL,
  plan text NOT NULL DEFAULT 'starter' CHECK (plan IN ('starter','growth','school_partner')),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS library_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  title text NOT NULL,
  subject text NOT NULL,
  year_level text NOT NULL,
  format text NOT NULL,
  price_cents int NOT NULL DEFAULT 0,
  url text,
  emoji text NOT NULL DEFAULT '📘',
  approved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS class_assignments (
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, item_id)
);

-- "Let my parent know" taps. Only possible for teacher-assigned items.
CREATE TABLE IF NOT EXISTS parent_requests (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, item_id)
);

CREATE TABLE IF NOT EXISTS offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  audience_role text NOT NULL CHECK (audience_role IN ('parent','teacher')),
  audience_year text,       -- e.g. 'Year 6'; null = any
  audience_subject text,    -- informational label
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

-- Publishers only ever see counts from this table, never who.
CREATE TABLE IF NOT EXISTS offer_deliveries (
  offer_id uuid NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  recipient_type text NOT NULL,
  recipient_id uuid NOT NULL,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  PRIMARY KEY (offer_id, recipient_type, recipient_id)
);

-- ---------- Billing ----------

CREATE TABLE IF NOT EXISTS subscriptions (
  parent_id uuid PRIMARY KEY REFERENCES parents(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('monthly','yearly')),
  status text NOT NULL CHECK (status IN ('trial','active','cancelled','expired')),
  expires_at timestamptz NOT NULL,
  provider text NOT NULL,
  provider_ref text,
  reminder_sent_for timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Plumbing ----------

CREATE TABLE IF NOT EXISTS email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_address text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  category text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text
);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  actor_type text NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  detail jsonb,
  at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Classroom: hand-ins, quizzes, marks (added Nov 2026)
-- =====================================================================

ALTER TABLE class_posts DROP CONSTRAINT IF EXISTS class_posts_kind_check;
ALTER TABLE class_posts ADD CONSTRAINT class_posts_kind_check CHECK (kind IN ('lesson','assignment','announcement','quiz'));
-- Quiz questions: [{ "question": "...", "options": ["a","b"], "answer": 1 }]. Answers are never sent to students.
ALTER TABLE class_posts ADD COLUMN IF NOT EXISTS quiz jsonb;
ALTER TABLE class_posts ADD COLUMN IF NOT EXISTS max_mark int;

-- A student's work. Visible only to that student, their parents and the class teacher.
CREATE TABLE IF NOT EXISTS submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES class_posts(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  body text,
  image_key text,
  quiz_answers jsonb,
  auto_score int,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','returned')),
  mark text,
  feedback text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  returned_at timestamptz,
  UNIQUE (post_id, child_id)
);

-- =====================================================================
-- Schools and the school shop (added Nov 2026)
-- =====================================================================

CREATE TABLE IF NOT EXISTS schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  abn text,
  contact_email text,
  -- The school's own Stripe Connect account: payments go straight to the school.
  stripe_account_id text,
  shop_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS schools_name ON schools (lower(name));

ALTER TABLE teachers ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES schools(id);
-- Staff who may run the school shop (set by the Peerpod team at the school's request).
ALTER TABLE teachers ADD COLUMN IF NOT EXISTS can_manage_shop boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS shop_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('uniform','stationery','excursion','event','canteen','books','other')),
  price_cents int NOT NULL CHECK (price_cents >= 0),
  options text[] NOT NULL DEFAULT '{}',      -- e.g. sizes
  -- "Your school needs this": shown to students (no price) so they can tell a parent.
  required boolean NOT NULL DEFAULT false,
  class_id uuid REFERENCES classes(id) ON DELETE CASCADE, -- null = whole school
  due_date date,
  allergens text,                              -- canteen items
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- "Let my parent know" on a required school item.
CREATE TABLE IF NOT EXISTS shop_requests (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES shop_items(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, item_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id),
  parent_id uuid REFERENCES parents(id) ON DELETE SET NULL,
  child_id uuid REFERENCES children(id) ON DELETE SET NULL,
  child_name text NOT NULL,
  status text NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment','paid','ready','collected','out_for_delivery','delivered','cancelled','refunded')),
  total_cents int NOT NULL,
  platform_fee_cents int NOT NULL DEFAULT 0,
  payment_provider text,
  payment_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_school ON orders(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_parent ON orders(parent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id uuid REFERENCES shop_items(id) ON DELETE SET NULL,
  name text NOT NULL,
  option text,
  qty int NOT NULL CHECK (qty BETWEEN 1 AND 20),
  unit_cents int NOT NULL
);

-- =====================================================================
-- Conduct holds: rude abbreviations (added Nov 2026)
-- A child with an open hold can't message, add friends or make groups.
--  parent_review – their own parent must review the message and unlock (Face ID)
--  apology       – the other child's parent reported it: the sender must delete
--                  the message and send an apology
-- =====================================================================
ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS reportable boolean NOT NULL DEFAULT false;
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS reported_at timestamptz;

CREATE TABLE IF NOT EXISTS conduct_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('parent_review','apology')),
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  recipient_child_id uuid REFERENCES children(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  reported_by uuid,
  apology_message_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS holds_child ON conduct_holds(child_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS holds_one_apology ON conduct_holds(message_id, kind) WHERE kind = 'apology';

-- Words the safety team has decided on (added Nov 2026). Checked on every
-- message on top of the built-in rules, so new slang can be blocked the same
-- day without an app update.
CREATE TABLE IF NOT EXISTS term_rules (
  term text PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('allow','rethink','mask','hold','block')),
  category text,
  decided_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- New abbreviations seen in messages that aren't on any list yet: the safety
-- team's review queue.
CREATE TABLE IF NOT EXISTS new_terms (
  term text PRIMARY KEY,
  times_seen int NOT NULL DEFAULT 1,
  children_count int NOT NULL DEFAULT 1,
  example text,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

-- Which parent has already been told about which new term for which child
-- (one alert per term per child, never a flood).
CREATE TABLE IF NOT EXISTS term_flags (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  term text NOT NULL,
  flagged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, term)
);

-- Warning signs (added Nov 2026). Each event adds weight to a child account's
-- 30-day risk score. Enough weight triggers an age re-check (see risk.ts).
CREATE TABLE IF NOT EXISTS risk_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  kind text NOT NULL,
  weight int NOT NULL,
  detail text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS risk_events_child ON risk_events(child_id, at);

-- Set when warning signs added up and the account must pass a fresh age check.
ALTER TABLE children ADD COLUMN IF NOT EXISTS recheck_reason text;
ALTER TABLE children ADD COLUMN IF NOT EXISTS recheck_at timestamptz;
-- Warning signs before a passed re-check stop counting.
ALTER TABLE children ADD COLUMN IF NOT EXISTS recheck_cleared_at timestamptz;

-- One-off notices already sent (so parents get one alert, not a flood).
CREATE TABLE IF NOT EXISTS notice_log (
  key text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Push notifications, daily screen-time & School Shop upgrades (Dec 2026)
-- =====================================================================

CREATE TABLE IF NOT EXISTS push_tokens (
  token text PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('parent','child','teacher')),
  subject_id uuid NOT NULL,
  platform text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_tokens_subject ON push_tokens(subject_id);

CREATE TABLE IF NOT EXISTS daily_usage (
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  day date NOT NULL,
  seconds_used int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, day)
);

ALTER TABLE schools ADD COLUMN IF NOT EXISTS pass_stripe_fees boolean NOT NULL DEFAULT false;

ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS stock_qty int;
ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS low_stock_threshold int NOT NULL DEFAULT 5;
ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS colours text[] NOT NULL DEFAULT '{}';
ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS variant_stocks jsonb;
ALTER TABLE shop_items ADD COLUMN IF NOT EXISTS low_stock_alerted_at timestamptz;

CREATE TABLE IF NOT EXISTS shop_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  code text NOT NULL,
  discount_percent int CHECK (discount_percent BETWEEN 1 AND 100),
  discount_cents int CHECK (discount_cents > 0),
  max_uses int,
  uses_count int NOT NULL DEFAULT 0,
  expires_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, code)
);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS fulfilment_mode text NOT NULL DEFAULT 'pickup' CHECK (fulfilment_mode IN ('pickup','delivery'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_notes text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_cents int NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS processing_fee_cents int NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_cents int NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason text;

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS colour text;

CREATE TABLE IF NOT EXISTS waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  marketing_consent boolean NOT NULL DEFAULT false,
  consented_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Phase 2: school administrators, bulk imports, home delivery (Dec 2026)
-- Additive and idempotent: migrate() re-runs this file on every boot.
-- =====================================================================

-- A school's own administrator: approves that school's teachers and runs
-- bulk imports for that school. Deliberately separate from platform admins
-- (the safety team), so a school admin session can never reach /admin/*.
CREATE TABLE IF NOT EXISTS school_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS school_admins_school ON school_admins(school_id);

-- Existing databases: allow the new session role.
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_role_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_role_check CHECK (role IN ('parent','child','teacher','admin','school_admin'));

-- Pending teachers are matched to a school by free-text name until approval
-- links teachers.school_id; index the name lookup.
CREATE INDEX IF NOT EXISTS teachers_school_name ON teachers (lower(school_name));

-- Home delivery for school shop orders. fulfilment_mode, pickup_notes and
-- delivery_address (jsonb) already exist above; these add the school's
-- delivery settings, the fee actually charged, structured address fields
-- (also mirrored into delivery_address jsonb for older clients) and
-- delivery progress tracking.
ALTER TABLE schools ADD COLUMN IF NOT EXISTS delivery_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS delivery_fee_cents int NOT NULL DEFAULT 0 CHECK (delivery_fee_cents >= 0);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee_cents int NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_line1 text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_suburb text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_state text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_postcode text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_note text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS out_for_delivery_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

-- Existing databases: allow the delivery order statuses.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('pending_payment','paid','ready','collected','out_for_delivery','delivered','cancelled','refunded'));

-- Completion pass: email retry backoff/dead-letter, school pickup details,
-- learning-offer expiry. All additive/idempotent.
ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz;
CREATE INDEX IF NOT EXISTS email_outbox_due ON email_outbox (next_attempt_at) WHERE sent_at IS NULL;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS pickup_instructions text;
ALTER TABLE schools ADD COLUMN IF NOT EXISTS pickup_times text;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE push_tokens DROP CONSTRAINT IF EXISTS push_tokens_role_check;
ALTER TABLE push_tokens ADD CONSTRAINT push_tokens_role_check CHECK (role IN ('parent','child','teacher','school_admin'));

-- Parent/guardian-only GPS location check-ins (off by default, parent-controlled).
ALTER TABLE children ADD COLUMN IF NOT EXISTS location_sharing_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS child_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id uuid NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  accuracy_m double precision,
  label text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS child_locations_child_time ON child_locations(child_id, recorded_at DESC);
