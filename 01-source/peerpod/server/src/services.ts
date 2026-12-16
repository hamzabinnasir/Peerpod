import { config } from './config.ts';
import { one, q, type Db, pool } from './db.ts';
import { queueEmail } from './mailer.ts';
import { sendPush } from './providers/push.ts';
import { publish } from './realtime.ts';
import { forbidden, HttpError } from './auth.ts';

// ---------- Ages ----------

export const ageFromBirthYear = (y: number) => new Date().getFullYear() - y;
export const MIN_AGE = 10;
export const MAX_AGE = 15;

// ---------- Alerts ----------

export interface AlertInput {
  parentId: string;
  childId?: string | null;
  kind: 'safety' | 'wellbeing' | 'approval' | 'account';
  tier?: string | null;
  category?: string | null;
  senderLabel?: string | null;
  action: string;
  nextStep?: string | null;
  messageId?: string | null;
  email?: boolean; // default true for safety/wellbeing
  reportable?: boolean; // shows a "Report" button (rude abbreviation sent TO this parent's child)
}

export async function createAlert(a: AlertInput, db: Db = pool) {
  const row = await one<{ id: string }>(
    `INSERT INTO alerts (parent_id, child_id, kind, tier, category, sender_label, action, next_step, message_id, reportable)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [a.parentId, a.childId ?? null, a.kind, a.tier ?? null, a.category ?? null, a.senderLabel ?? null, a.action, a.nextStep ?? null, a.messageId ?? null, a.reportable ?? false],
    db,
  );
  const sendEmail = a.email ?? (a.kind === 'safety' || a.kind === 'wellbeing');
  if (sendEmail) {
    const p = await one<{ email: string; name: string }>(`SELECT email, name FROM parents WHERE id = $1`, [a.parentId], db);
    const c = a.childId ? await one<{ first_name: string }>(`SELECT first_name FROM children WHERE id = $1`, [a.childId], db) : undefined;
    if (p) {
      // The offending content is never attached to an email.
      const subject = a.kind === 'wellbeing' ? `Peerpod wellbeing check for ${c?.first_name ?? 'your child'}` : `Peerpod safety alert for ${c?.first_name ?? 'your child'}`;
      const body = `Hi ${p.name.split(' ')[0]},\n\n${a.action}\n\n${a.nextStep ?? ''}\n\nOpen the Peerpod parent app to see details, block or appeal.\n\nKids Helpline (free, 24/7): 1800 55 1800. In an emergency call 000.`;
      await queueEmail(p.email, subject, body, a.kind === 'approval' ? 'approval' : 'safety');
    }
  }
  publish([a.parentId], { type: 'alert:new', alertId: row!.id });
  const pushTitle = a.kind === 'wellbeing' ? 'Peerpod Wellbeing Check' : a.kind === 'approval' ? 'Peerpod Approval Needed' : a.kind === 'safety' ? 'Peerpod Safety Alert' : 'Peerpod Update';
  await sendPush([a.parentId], { title: pushTitle, body: a.action, data: { type: 'alert', alertId: row!.id, kind: a.kind } });
  return row!.id;
}

// ---------- Subscription entitlement ----------

export async function familyIsActive(parentId: string, db: Db = pool): Promise<boolean> {
  const s = await one(`SELECT 1 FROM subscriptions WHERE parent_id = $1 AND status IN ('trial','active','cancelled') AND expires_at > now()`, [parentId], db);
  return !!s;
}

// A child may use Peerpod only when the parent is ID-verified, the child has
// passed the age check, and the family plan is current.
export async function assertChildCanUse(childId: string, db: Db = pool) {
  const r = await one<{ idv_status: string; age_check_status: string; parent_id: string; recheck_reason: string | null }>(
    `SELECT p.idv_status, c.age_check_status, c.parent_id, c.recheck_reason FROM children c JOIN parents p ON p.id = c.parent_id WHERE c.id = $1`,
    [childId],
    db,
  );
  if (!r) throw forbidden('Account not found');
  if (r.idv_status !== 'verified') throw forbidden('A parent needs to finish their ID check first.');
  if (r.age_check_status !== 'passed' && r.recheck_reason) throw new HttpError(403, 'age_recheck', 'To keep everyone safe, your parent needs to confirm your age again. Ask them to tap "Re-check age" in their app.');
  if (r.age_check_status !== 'passed') throw forbidden('This account needs its age check first.');
  if (!(await familyIsActive(r.parent_id, db))) throw forbidden("Your family's Peerpod plan has ended. Ask a parent to renew it.");
}

// ---------- Conduct holds (rude abbreviations) ----------

// Messaging, friend requests and new groups are stopped while a hold is open.
export async function assertNoHolds(childId: string, db: Db = pool) {
  const holds = await q<{ kind: string; recipient: string | null }>(
    `SELECT h.kind, r.first_name AS recipient FROM conduct_holds h LEFT JOIN children r ON r.id = h.recipient_child_id WHERE h.child_id = $1 AND h.status = 'open' ORDER BY h.kind = 'apology' DESC`,
    [childId],
    db,
  );
  if (!holds.length) return;
  if (holds[0].kind === 'apology') {
    throw new HttpError(403, 'apology_required', `Your messages are stopped. Delete the message you sent and say sorry to ${holds[0].recipient ?? 'your friend'} first. Look at the top of your Chats.`);
  }
  throw new HttpError(403, 'parent_review', 'Your messages are paused until your parent checks a message you sent.');
}

// ---------- Quiet hours ----------

export function localHHMM(timezone: string, at = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
  const h = parts.find((p) => p.type === 'hour')!.value.replace('24', '00');
  const m = parts.find((p) => p.type === 'minute')!.value;
  return `${h}:${m}`;
}

export function inQuietHours(now: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to; // overnight window
}

// ---------- Daily screen-time limit ----------

export function localDate(timezone: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export async function getDailyUsage(childId: string, db: Db = pool) {
  const row = await one<{ daily_limit_mins: number; timezone: string }>(
    `SELECT c.daily_limit_mins, COALESCE(p.timezone, $2) AS timezone FROM children c JOIN parents p ON p.id = c.parent_id WHERE c.id = $1`,
    [childId, config.defaultTimezone],
    db,
  );
  if (!row) return { day: localDate(config.defaultTimezone), secondsUsed: 0, minsUsed: 0, limitMins: 90, remainingSecs: 5400, limitReached: false };
  const day = localDate(row.timezone);
  const u = await one<{ seconds_used: number }>(`SELECT seconds_used FROM daily_usage WHERE child_id = $1 AND day = $2::date`, [childId, day], db);
  const secondsUsed = u?.seconds_used ?? 0;
  const limitSecs = row.daily_limit_mins * 60;
  return {
    day,
    secondsUsed,
    minsUsed: Math.floor(secondsUsed / 60),
    limitMins: row.daily_limit_mins,
    remainingSecs: Math.max(0, limitSecs - secondsUsed),
    limitReached: secondsUsed >= limitSecs,
  };
}

export async function recordUsageSeconds(childId: string, addSeconds: number) {
  const secs = Math.max(0, Math.min(300, Math.round(addSeconds)));
  const info = await one<{ first_name: string; parent_id: string; daily_limit_mins: number; timezone: string }>(
    `SELECT c.first_name, c.parent_id, c.daily_limit_mins, COALESCE(p.timezone, $2) AS timezone
       FROM children c JOIN parents p ON p.id = c.parent_id WHERE c.id = $1`,
    [childId, config.defaultTimezone],
  );
  if (!info) return null;
  const day = localDate(info.timezone);
  const row = await one<{ seconds_used: number }>(
    `INSERT INTO daily_usage (child_id, day, seconds_used, updated_at) VALUES ($1, $2::date, $3, now())
     ON CONFLICT (child_id, day) DO UPDATE SET seconds_used = daily_usage.seconds_used + $3, updated_at = now()
     RETURNING seconds_used`,
    [childId, day, secs],
  );
  const secondsUsed = row!.seconds_used;
  const limitSecs = info.daily_limit_mins * 60;
  const limitReached = secondsUsed >= limitSecs;
  if (limitReached) {
    const sent = await one(`INSERT INTO notice_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key`, [`timelimit:${childId}:${day}`]);
    if (sent) {
      await createAlert({
        parentId: info.parent_id,
        childId,
        kind: 'account',
        category: 'Daily time limit reached',
        action: `${info.first_name} reached their daily screen-time limit (${info.daily_limit_mins} minutes). Friend and group chats are paused until tomorrow.`,
        nextStep: 'You can adjust the daily limit anytime in the Family tab.',
        email: false,
      });
    }
  }
  return {
    day,
    secondsUsed,
    minsUsed: Math.floor(secondsUsed / 60),
    limitMins: info.daily_limit_mins,
    remainingSecs: Math.max(0, limitSecs - secondsUsed),
    limitReached,
  };
}

// ---------- Who is in a chat, and their parents ----------

export async function chatMembers(chatId: string, db: Db = pool) {
  return q<{ member_type: 'child' | 'teacher'; member_id: string; parent_id: string | null; status: string | null; first_name: string | null }>(
    `SELECT m.member_type, m.member_id, c.parent_id, COALESCE(c.status, t.status) AS status, COALESCE(c.first_name, t.name) AS first_name
       FROM chat_members m
       LEFT JOIN children c ON m.member_type = 'child' AND c.id = m.member_id
       LEFT JOIN teachers t ON m.member_type = 'teacher' AND t.id = m.member_id
      WHERE m.chat_id = $1`,
    [chatId],
    db,
  );
}

export async function displayName(type: 'child' | 'teacher', id: string, db: Db = pool): Promise<string> {
  if (type === 'child') return (await one<{ first_name: string }>(`SELECT first_name FROM children WHERE id = $1`, [id], db))?.first_name ?? 'Someone';
  return (await one<{ name: string }>(`SELECT name FROM teachers WHERE id = $1`, [id], db))?.name ?? 'A teacher';
}

export const caseDueBy = (tier: string) => (tier === 'critical' ? `now() + interval '1 hour'` : `now() + interval '24 hours'`);

export const strikeWindowSql = `now() - interval '30 days'`;

export function publicUrl(path: string) {
  return config.publicUrl.replace(/\/$/, '') + path;
}
