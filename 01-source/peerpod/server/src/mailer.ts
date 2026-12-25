import nodemailer, { type Transporter } from 'nodemailer';
import { config } from './config.ts';
import { q } from './db.ts';

// Every email is written to the outbox first, then sent by `flushOutbox`.
// That way a provider outage never loses a safety alert, and you can audit
// exactly what was sent.

export type MailCategory = 'safety' | 'account' | 'renewal' | 'offer' | 'approval';

export async function queueEmail(to: string, subject: string, body: string, category: MailCategory, unsubscribeUrl?: string) {
  // Spam Act: commercial messages identify the sender and carry a working unsubscribe.
  const footer =
    category === 'offer'
      ? `\n\n—\nSent by Peerpod on behalf of a verified learning partner. Your email address was not shared with them.\n${config.mail.businessAddress}\nUnsubscribe from learning offers: ${unsubscribeUrl}`
      : `\n\n—\n${config.mail.businessAddress}`;
  await q(`INSERT INTO email_outbox (to_address, subject, body, category) VALUES ($1,$2,$3,$4)`, [to, subject, body + footer, category]);
}

let transport: Transporter | null = null;
function getTransport() {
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
    try {
      if (config.mail.mode === 'smtp') {
        await getTransport()!.sendMail({ from: config.mail.from, to: m.to_address, subject: m.subject, text: m.body });
      } else if (process.env.NODE_ENV !== 'test') {
        console.log(`\n📧 EMAIL to ${m.to_address}\nSubject: ${m.subject}\n${m.body}\n`);
      }
      await q(`UPDATE email_outbox SET sent_at = now(), attempts = attempts + 1, next_attempt_at = NULL, last_error = NULL WHERE id = $1`, [m.id]);
      sent++;
    } catch (e) {
      failed++;
      const attempts = m.attempts + 1;
      await q(
        `UPDATE email_outbox SET attempts = $2, last_error = $3,
           next_attempt_at = CASE WHEN $2 >= $4 THEN NULL ELSE now() + ($5 || ' minutes')::interval END
          WHERE id = $1`,
        [m.id, attempts, String(e).slice(0, 500), MAX_MAIL_ATTEMPTS, String(mailBackoffMinutes(attempts))],
      );
    }
  }
  return { sent, failed };
}
