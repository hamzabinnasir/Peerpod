import nodemailer, { type Transporter } from 'nodemailer';
import { config } from './config.ts';
import { q } from './db.ts';

// Every email is written to the outbox first, then sent by `flushOutbox`.
// That way a provider outage never loses a safety alert, and you can audit
// exactly what was sent.

export type MailCategory = 'safety' | 'account' | 'renewal' | 'offer' | 'approval';

export async function queueEmail(to: string, subject: string, body: string, category: MailCategory, unsubscribeUrl?: string): Promise<string> {
  // Spam Act: commercial messages identify the sender and carry a working unsubscribe.
  const footer =
    category === 'offer'
      ? `\n\n—\nSent by Peerpod on behalf of a verified learning partner. Your email address was not shared with them.\n${config.mail.businessAddress}\nUnsubscribe from learning offers: ${unsubscribeUrl}`
      : `\n\n—\n${config.mail.businessAddress}`;
  const rows = await q<{ id: string }>(
    `INSERT INTO email_outbox (to_address, subject, body, category) VALUES ($1,$2,$3,$4) RETURNING id`,
    [to, subject, body + footer, category],
  );
  return rows[0].id;
}

let transport: Transporter | null = null;
function getTransport() {
  if (!config.mail.smtpUrl) throw new Error('SMTP host or credentials are not configured.');
  if (!transport && config.mail.mode === 'smtp') transport = nodemailer.createTransport(config.mail.smtpUrl);
  return transport;
}

export const MAX_MAIL_ATTEMPTS = 8;

// Exponential backoff between retries: 5, 10, 20, 40 ... minutes, capped at
// a day. After MAX_MAIL_ATTEMPTS the row is a dead letter: it stays in the
// outbox for the safety team to inspect/retry from /admin/outbox instead of
// being retried forever or silently dropped.
export function mailBackoffMinutes(attempts: number): number {
  return Math.min(24 * 60, 5 * 2 ** Math.max(0, attempts - 1));
}

async function sendOutboxRow(m: { id: string; to_address: string; subject: string; body: string; attempts: number }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (config.mail.mode === 'smtp') {
      await getTransport()!.sendMail({ from: config.mail.from, to: m.to_address, subject: m.subject, text: m.body });
    } else if (process.env.NODE_ENV !== 'test') {
      console.log(`\n📧 EMAIL to ${m.to_address}\nSubject: ${m.subject}\n${m.body}\n`);
    }
    await q(`UPDATE email_outbox SET sent_at = now(), attempts = attempts + 1, next_attempt_at = NULL, last_error = NULL WHERE id = $1`, [m.id]);
    return { ok: true };
  } catch (e) {
    const msg = String(e).slice(0, 500);
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[mailer] Failed sending to ${m.to_address}: ${msg}`);
    }
    const attempts = m.attempts + 1;
    await q(
      `UPDATE email_outbox SET attempts = $2::int, last_error = $3,
         next_attempt_at = CASE WHEN $2::int >= $4::int THEN NULL ELSE now() + ($5::text || ' minutes')::interval END
        WHERE id = $1`,
      [m.id, attempts, msg, MAX_MAIL_ATTEMPTS, String(mailBackoffMinutes(attempts))],
    );
    return { ok: false, error: msg };
  }
}

export async function deliverEmailNow(id: string): Promise<{ sent: boolean; mode: 'log' | 'smtp'; error?: string }> {
  const rows = await q<{ id: string; to_address: string; subject: string; body: string; attempts: number }>(
    `SELECT id, to_address, subject, body, attempts FROM email_outbox WHERE id = $1 AND sent_at IS NULL`,
    [id],
  );
  if (!rows.length) return { sent: true, mode: config.mail.mode };
  const res = await sendOutboxRow(rows[0]);
  return res.ok ? { sent: true, mode: config.mail.mode } : { sent: false, mode: config.mail.mode, error: res.error };
}

export async function flushOutbox(limit = 50) {
  const rows = await q<{ id: string; to_address: string; subject: string; body: string; attempts: number }>(
    `SELECT id, to_address, subject, body, attempts FROM email_outbox
      WHERE sent_at IS NULL AND attempts < $2 AND (next_attempt_at IS NULL OR next_attempt_at <= now())
      ORDER BY created_at LIMIT $1`,
    [limit, MAX_MAIL_ATTEMPTS],
  );
  let sent = 0;
  let failed = 0;
  for (const m of rows) {
    const res = await sendOutboxRow(m);
    if (res.ok) sent++;
    else failed++;
  }
  return { sent, failed };
}
