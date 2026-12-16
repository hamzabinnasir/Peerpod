import { one, q, type Db, pool } from './db.ts';
import { publish } from './realtime.ts';
import { createAlert } from './services.ts';

// Warning signs that an account may not be who it says it is, or is being used
// to approach children. Modelled on what other child-safety apps do:
//  - Yubo re-checks age when an account looks suspicious (reports, new devices);
//  - Instagram limits adults that children block or report, and adults sending
//    many friend requests to children.
// Each sign adds weight to a 30-day score. At RECHECK_AT the account must pass a
// fresh selfie age check (run by the accredited provider, photo deleted) before
// it can message again; failing it suspends the account for the safety team.
// At CAUTION_AT, children chatting with that account see a safety notice.

export const RISK_WEIGHTS = {
  grooming_block: 10, // grooming words were blocked
  meetup_or_details: 3, // asked for or shared personal details, other apps, or a meet-up
  reported: 4, // another child or parent reported them
  blocked_by_family: 4, // another family blocked them
  friend_request_burst: 4, // 5+ friend requests in a day
  late_night_new_friend: 2, // messaging a brand-new friend late at night
  new_device: 1, // signed in on another phone
} as const;
export type RiskKind = keyof typeof RISK_WEIGHTS;
export const RECHECK_AT = 10;
export const CAUTION_AT = 5;

export async function riskScore(childId: string, db: Db = pool): Promise<number> {
  // Last 30 days, but only since the account last passed a re-check.
  const r = await one<{ n: number }>(
    `SELECT COALESCE(sum(e.weight), 0)::int AS n FROM risk_events e JOIN children c ON c.id = e.child_id
      WHERE e.child_id = $1 AND e.at > GREATEST(now() - interval '30 days', COALESCE(c.recheck_cleared_at, 'epoch'::timestamptz))`,
    [childId],
    db,
  );
  return r?.n ?? 0;
}

// Sends a notice only once per key (e.g. once per friendship, once per day).
export async function firstTime(key: string, db: Db = pool): Promise<boolean> {
  return !!(await one(`INSERT INTO notice_log (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key`, [key], db));
}

export async function addRisk(childId: string, kind: RiskKind, detail: string | null, db: Db = pool) {
  await q(`INSERT INTO risk_events (child_id, kind, weight, detail) VALUES ($1,$2,$3,$4)`, [childId, kind, RISK_WEIGHTS[kind], detail?.slice(0, 300) ?? null], db);
  const score = await riskScore(childId, db);
  if (score < RECHECK_AT) return { score, recheck: false };
  const c = await one<{ first_name: string; parent_id: string }>(
    `UPDATE children SET age_check_status = 'none', recheck_reason = $2, recheck_at = now()
      WHERE id = $1 AND age_check_status = 'passed' AND recheck_reason IS NULL RETURNING first_name, parent_id`,
    [childId, 'Several warning signs in the last 30 days'],
    db,
  );
  if (!c) return { score, recheck: false }; // already re-checking
  await q(
    `INSERT INTO moderation_cases (subject_type, subject_id, tier, category, source, due_by, notes) VALUES ('child',$1,'high','Age re-check required','auto', now() + interval '24 hours', $2)`,
    [childId, `Risk score ${score} in 30 days. Latest: ${kind}${detail ? ` (${detail.slice(0, 120)})` : ''}`],
    db,
  );
  await createAlert(
    {
      parentId: c.parent_id,
      childId,
      kind: 'safety',
      tier: 'high',
      category: 'Age re-check needed',
      action: `To keep everyone safe, we need to confirm ${c.first_name}'s age again. Some activity on the account matched warning signs we watch for. Messaging is paused until the check is done.`,
      nextStep: `Go to Family and tap "Re-check age". It takes a minute: a quick selfie checked by our accredited age-check partner, then deleted. If someone else has been using ${c.first_name}'s account, tell us at once.`,
    },
    db,
  );
  publish([childId, c.parent_id], { type: 'friends:update' });
  return { score, recheck: true };
}
