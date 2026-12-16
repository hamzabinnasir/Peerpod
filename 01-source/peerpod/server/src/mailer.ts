import nodemailer from 'nodemailer';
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

let transport: nodemailer.Transporter | null = null;
function getTransport() {
  if (!transport && config.mail.mode === 'smtp') transport = nodemailer.createTransport(config.mail.smtpUrl);
  return transport;
}

export async function flushOutbox(limit = 50) {
  const rows = await q<{ id: string; to_address: string; subject: string; body: string }>(
    `SELECT id, to_address, subject, body FROM email_outbox WHERE sent_at IS NULL AND attempts < 8 ORDER BY created_at LIMIT $1`,
    [limit],
  );
  for (const m of rows) {
    try {
      if (config.mail.mode === 'smtp') {
        await getTransport()!.sendMail({ from: config.mail.from, to: m.to_address, subject: m.subject, text: m.body });
      } else if (process.env.NODE_ENV !== 'test') {
        console.log(`\n📧 EMAIL to ${m.to_address}\nSubject: ${m.subject}\n${m.body}\n`);
      }
      await q(`UPDATE email_outbox SET sent_at = now(), attempts = attempts + 1 WHERE id = $1`, [m.id]);
    } catch (e) {
      await q(`UPDATE email_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1`, [m.id, String(e)]);
    }
  }
}
