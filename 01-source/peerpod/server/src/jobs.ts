import { config } from './config.ts';
import { q } from './db.ts';
import { flushOutbox, queueEmail } from './mailer.ts';
import { deleteImage } from './providers/storage.ts';
import { expireAbandonedOrders } from './routes/shop.ts';

// Background jobs. index.ts runs them every 10 minutes; admins can also trigger them.

export async function runJobs() {
  const reminders = await sendRenewalReminders();
  const expired = await q(`UPDATE subscriptions SET status = 'expired', updated_at = now() WHERE status <> 'expired' AND expires_at < now() - interval '1 day' RETURNING parent_id`);
  const purged = await purgeOldMessages();
  await q(`DELETE FROM pairing_codes WHERE expires_at < now() - interval '1 day'`);
  await q(`DELETE FROM sessions WHERE expires_at < now()`);
  await q(`DELETE FROM child_locations WHERE recorded_at < now() - interval '30 days'`);
  // Example messages in the new-words queue are only kept until the safety team decides, or 90 days.
  await q(`UPDATE new_terms SET example = NULL WHERE example IS NOT NULL AND (reviewed_at IS NOT NULL OR last_seen < now() - interval '90 days')`);
  const abandonedOrdersExpired = await expireAbandonedOrders();
  const mail = await flushOutbox();
  return { renewalReminders: reminders, subscriptionsExpired: expired.length, messagesPurged: purged, abandonedOrdersExpired, mailSent: mail.sent, mailFailed: mail.failed };
}

// Australian Consumer Law good practice: remind before auto-renewal.
// (Apple and Google also send their own notices.)
async function sendRenewalReminders() {
  const due = await q<{ parent_id: string; email: string; name: string; plan: string; status: string; expires_at: Date }>(
    `SELECT s.parent_id, p.email, p.name, s.plan, s.status, s.expires_at FROM subscriptions s JOIN parents p ON p.id = s.parent_id
      WHERE s.status IN ('active','trial') AND s.expires_at BETWEEN now() AND now() + ($1 || ' days')::interval
        AND (s.reminder_sent_for IS DISTINCT FROM s.expires_at)`,
    [String(config.subscriptions.reminderDays)],
  );
  for (const s of due) {
    const price = s.plan === 'yearly' ? '$49 a year' : '$4.99 a month';
    const date = new Date(s.expires_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    const cancel = 'To cancel, open the subscription settings in the App Store or Google Play (or Peerpod › Account › Manage plan). It takes less than a minute, and your child\'s safety settings stay in place until the plan ends.';
    // A free trial that turns into a paid plan gets its own clear notice (subscription-trap rules, ACL from 1 July 2027).
    const [subject, body] =
      s.status === 'trial'
        ? [`Your free Peerpod trial ends on ${date}`, `Hi ${s.name.split(' ')[0]},\n\nYour free trial ends on ${date}. After that your ${s.plan} plan starts automatically at ${price} (including GST) unless you cancel before then.\n\n${cancel}`]
        : [`Your Peerpod plan renews on ${date}`, `Hi ${s.name.split(' ')[0]},\n\nYour Peerpod ${s.plan} plan renews on ${date} for ${price} (including GST). You don't need to do anything to keep it.\n\n${cancel}`];
    await queueEmail(s.email, subject, body, 'renewal');
    await q(`UPDATE subscriptions SET reminder_sent_for = expires_at WHERE parent_id = $1`, [s.parent_id]);
  }
  return due.length;
}

// Messages older than the retention period are deleted, except ones held as
// evidence for a safety case.
async function purgeOldMessages() {
  const old = await q<{ id: string; image_key: string | null }>(
    `DELETE FROM messages WHERE created_at < now() - ($1 || ' days')::interval AND NOT held RETURNING id, image_key`,
    [String(config.retentionDays)],
  );
  for (const m of old) if (m.image_key) await deleteImage(m.image_key);
  return old.length;
}
