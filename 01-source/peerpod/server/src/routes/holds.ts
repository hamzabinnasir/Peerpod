import { addRisk } from '../risk.ts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { moderateText } from '../../../shared/moderation.ts';
import { audit, bad, HttpError, notFound, rateLimit, requireRole } from '../auth.ts';
import { one, q, tx } from '../db.ts';
import { h, parse, uuid } from '../http.ts';
import { publish } from '../realtime.ts';
import { chatMembers, createAlert } from '../services.ts';

// Rude abbreviations:
//  1. The message is stopped and the sender's messaging is paused ("parent_review").
//     Their parent reviews what was sent and unlocks with Face ID (the app checks
//     Face ID / fingerprint on the device, or the parent's password if unavailable).
//  2. The other child's parent can REPORT it ("apology"). The sender then stays
//     stopped until they delete the message and send a (checked) apology.

export const holds = Router();
const me = (req: Request) => req.session!.subjectId;

// ---------- Parent: review and unlock their own child ----------
holds.get(
  '/parent/children/:id/holds',
  requireRole('parent'),
  h(async (req) => {
    const childId = parse(uuid, req.params.id);
    if (!(await one(`SELECT 1 FROM children WHERE id = $1 AND parent_id = $2`, [childId, me(req)]))) throw notFound();
    return q(
      `SELECT h.id, h.kind, h.created_at, m.body AS message_text, m.created_at AS sent_at, m.deleted_at, r.first_name AS recipient,
              (SELECT string_agg(c.first_name, ', ') FROM chat_members cm JOIN children c ON c.id = cm.member_id WHERE cm.chat_id = m.chat_id AND cm.member_id <> h.child_id) AS sent_to
         FROM conduct_holds h LEFT JOIN messages m ON m.id = h.message_id LEFT JOIN children r ON r.id = h.recipient_child_id
        WHERE h.child_id = $1 AND h.status = 'open' ORDER BY h.created_at`,
      [childId],
    );
  }),
);

holds.post(
  '/parent/children/:id/unlock',
  requireRole('parent'),
  h(async (req) => {
    const childId = parse(uuid, req.params.id);
    const c = await one(`SELECT first_name FROM children WHERE id = $1 AND parent_id = $2`, [childId, me(req)]);
    if (!c) throw notFound();
    // Unlock clears the parent review only. A reported message still needs deleting and an apology.
    const done = await q(`UPDATE conduct_holds SET status = 'resolved', resolved_at = now() WHERE child_id = $1 AND kind = 'parent_review' AND status = 'open' RETURNING id`, [childId]);
    await audit('parent', me(req), 'unlock_child', { childId, holds: done.length, method: 'device_biometric_or_password' });
    const stillApology = await one(`SELECT 1 FROM conduct_holds WHERE child_id = $1 AND kind = 'apology' AND status = 'open'`, [childId]);
    publish([childId], { type: 'friends:update' });
    return { unlocked: done.length, apologyStillNeeded: !!stillApology };
  }),
);

// ---------- Parent: report a rude message sent TO their child ----------
holds.post(
  '/parent/alerts/:id/report',
  requireRole('parent'),
  rateLimit(30, 60 * 60_000),
  h(async (req) => {
    const alert = await one(`SELECT * FROM alerts WHERE id = $1 AND parent_id = $2`, [parse(uuid, req.params.id), me(req)]);
    if (!alert || !alert.reportable || !alert.message_id) throw notFound('Nothing to report here.');
    if (alert.reported_at) return { status: 'already_reported' };
    const m = await one(`SELECT id, chat_id, sender_type, sender_id FROM messages WHERE id = $1`, [alert.message_id]);
    if (!m || m.sender_type !== 'child') throw notFound();
    const sender = await one<{ id: string; parent_id: string; first_name: string }>(`SELECT id, parent_id, first_name FROM children WHERE id = $1`, [m.sender_id]);
    const victim = await one<{ first_name: string }>(`SELECT first_name FROM children WHERE id = $1`, [alert.child_id]);
    if (!sender) throw notFound();
    await tx(async (db) => {
      await q(`UPDATE alerts SET reported_at = now() WHERE id = $1`, [alert.id], db);
      await q(
        `INSERT INTO conduct_holds (child_id, kind, message_id, recipient_child_id, reported_by) VALUES ($1,'apology',$2,$3,$4) ON CONFLICT (message_id, kind) WHERE kind = 'apology' DO NOTHING`,
        [sender.id, m.id, alert.child_id, me(req)],
        db,
      );
      await q(
        `INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, reported_by, due_by, notes) VALUES ($1,'child',$2,'medium','Rude abbreviation (reported by parent)','report',$3, now() + interval '24 hours', 'Apology required')`,
        [m.id, sender.id, me(req)],
        db,
      );
      await createAlert(
        { parentId: sender.parent_id, childId: sender.id, kind: 'safety', tier: 'medium', category: 'Message reported', senderLabel: sender.first_name, messageId: m.id, action: `${victim?.first_name ?? 'Another child'}'s parent reported the message ${sender.first_name} sent. ${sender.first_name}'s messages are stopped until they delete it and apologise to ${victim?.first_name ?? 'them'}.`, nextStep: `${sender.first_name} will see the steps at the top of their Chats. You'll be told when the apology is sent.` },
        db,
      );
    });
    await addRisk(sender.id, 'reported', 'Reported by another parent');
    publish([sender.id], { type: 'friends:update' });
    await audit('parent', me(req), 'report_message', { messageId: m.id });
    return { status: 'reported' };
  }),
);

// ---------- Child: see holds, delete the message, apologise ----------
holds.get(
  '/child/holds',
  requireRole('child'),
  h(async (req) =>
    q(
      `SELECT h.id, h.kind, h.created_at, m.body AS message_text, m.category, m.deleted_at IS NOT NULL AS message_deleted, r.first_name AS recipient
         FROM conduct_holds h LEFT JOIN messages m ON m.id = h.message_id LEFT JOIN children r ON r.id = h.recipient_child_id
        WHERE h.child_id = $1 AND h.status = 'open' ORDER BY h.kind = 'apology' DESC, h.created_at`,
      [me(req)],
    ),
  ),
);

async function ownHold(childId: string, holdId: string) {
  const hold = await one(`SELECT * FROM conduct_holds WHERE id = $1 AND child_id = $2 AND status = 'open'`, [holdId, childId]);
  if (!hold) throw notFound();
  return hold;
}

// The message disappears from the chat for everyone. It's kept privately as
// evidence for the safety team until the case is closed.
holds.post(
  '/child/holds/:id/delete-message',
  requireRole('child'),
  h(async (req) => {
    const hold = await ownHold(me(req), parse(uuid, req.params.id));
    const m = await one(`UPDATE messages SET deleted_at = COALESCE(deleted_at, now()), held = true WHERE id = $1 AND sender_type = 'child' AND sender_id = $2 RETURNING chat_id`, [hold.message_id, me(req)]);
    if (!m) throw notFound();
    const members = await chatMembers(m.chat_id);
    publish(members.map((x) => x.member_id), { type: 'message:new', chatId: m.chat_id });
  }),
);

holds.post(
  '/child/holds/:id/apologise',
  requireRole('child'),
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const hold = await ownHold(me(req), parse(uuid, req.params.id));
    if (hold.kind !== 'apology') throw bad('no_apology_needed', 'No apology is needed for this one.');
    const { text } = parse(z.object({ text: z.string().trim().min(10, 'Write at least a full sentence.').max(1000) }), req.body);
    const m = await one(`SELECT chat_id, deleted_at FROM messages WHERE id = $1`, [hold.message_id]);
    if (!m) throw notFound();
    if (!m.deleted_at) throw bad('delete_first', 'Delete the message first.');
    if (!/\b(sorry|apologi[sz]e|apology)\b/i.test(text)) throw bad('not_apology', 'Your apology needs to say sorry.');
    if (moderateText(text).verdict !== 'allow') throw new HttpError(422, 'unkind', "Your apology has words that aren't allowed. Please write it kindly.");
    const msg = await tx(async (db) => {
      const ap = await one(`INSERT INTO messages (chat_id, sender_type, sender_id, body, state) VALUES ($1,'child',$2,$3,'delivered') RETURNING id`, [m.chat_id, me(req), text], db);
      await q(`UPDATE conduct_holds SET status = 'resolved', resolved_at = now(), apology_message_id = $2 WHERE id = $1`, [hold.id, ap.id], db);
      return ap;
    });
    const sender = await one<{ first_name: string; parent_id: string }>(`SELECT first_name, parent_id FROM children WHERE id = $1`, [me(req)]);
    const victim = await one<{ first_name: string; parent_id: string }>(`SELECT first_name, parent_id FROM children WHERE id = $1`, [hold.recipient_child_id]);
    if (victim) await createAlert({ parentId: victim.parent_id, childId: hold.recipient_child_id, kind: 'account', category: 'Apology received', action: `${sender!.first_name} deleted the message and apologised to ${victim.first_name}: "${text}"`, email: true });
    await createAlert({ parentId: sender!.parent_id, childId: me(req), kind: 'account', category: 'Apology sent', action: `${sender!.first_name} deleted the reported message and apologised to ${victim?.first_name ?? 'their friend'}.`, email: true });
    const members = await chatMembers(m.chat_id);
    publish(members.map((x) => x.member_id), { type: 'message:new', chatId: m.chat_id });
    const stillOpen = await one(`SELECT kind FROM conduct_holds WHERE child_id = $1 AND status = 'open' LIMIT 1`, [me(req)]);
    return { apologyMessageId: msg.id, stillStopped: !!stillOpen };
  }),
);
