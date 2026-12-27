import { moderateText, maskSwearing, normalise, type ModerationResult, type Verdict } from '../../shared/moderation.ts';
import { forbidden, HttpError, notFound, bad } from './auth.ts';
import { one, q, tx } from './db.ts';
import { classifyImage, classifyText, type ImageVerdict } from './providers/classifiers.ts';
import { sendPush } from './providers/push.ts';
import { saveImage } from './providers/storage.ts';
import { publish } from './realtime.ts';
import { stripImageMetadata } from './images.ts';
import { addRisk, firstTime } from './risk.ts';
import { assertChildCanUse, assertNoHolds, caseDueBy, chatMembers, createAlert, displayName, getDailyUsage, inQuietHours, localHHMM, strikeWindowSql } from './services.ts';

// The heart of Peerpod: every message is checked here BEFORE anyone receives it.

export interface Sender {
  type: 'child' | 'teacher';
  id: string;
}

export interface MessageRow {
  id: string;
  chat_id: string;
  sender_type: 'child' | 'teacher';
  sender_id: string;
  body: string | null;
  image_key: string | null;
  state: 'delivered' | 'masked' | 'blocked' | 'support';
  tier: string | null;
  category: string | null;
  created_at: string;
}

// What a child or teacher is allowed to see of a message.
export function messageView(m: MessageRow & { sender_name?: string }, viewer: Sender) {
  const mine = m.sender_type === viewer.type && m.sender_id === viewer.id;
  const base = { id: m.id, chatId: m.chat_id, mine, senderName: m.sender_name ?? null, senderType: m.sender_type, state: m.state, createdAt: m.created_at };
  if (m.state === 'blocked') return { ...base, kind: m.image_key ? 'photo' : 'text', body: null, imageUrl: null };
  const imageUrl = !m.image_key ? null : /^https?:\/\//i.test(m.image_key) ? m.image_key : `/media/${m.image_key}`;
  return { ...base, kind: m.image_key ? 'photo' : 'text', body: m.body, imageUrl };
}

function imageResult(v: ImageVerdict): ModerationResult {
  switch (v) {
    case 'known_abuse_match':
      return { verdict: 'block', tier: 'critical', category: 'Known child abuse material' };
    case 'nudity':
      return { verdict: 'block', tier: 'critical', category: 'Nudity' };
    case 'violence':
      return { verdict: 'block', tier: 'high', category: 'Violent image' };
    default:
      return { verdict: 'allow' };
  }
}

// How serious each result is, so the strictest check wins.
const RANK: Record<Verdict, number> = { allow: 0, rethink: 1, mask: 2, protect: 3, support: 3, hold: 4, block: 5 };
const TIER_FOR: Record<string, ModerationResult['tier']> = { block: 'high', hold: 'medium', mask: 'medium', rethink: 'medium', protect: 'medium' };

// Words the safety team has ruled on (term_rules) apply on top of the built-in
// rules, so new slang can be stopped the same day without an app update.
export async function applyTermRules(text: string, result: ModerationResult): Promise<ModerationResult> {
  const tokens = [...new Set(normalise(text).split(' ').filter((t) => t.length >= 2))];
  if (!tokens.length) return result;
  const rules = await q<{ term: string; action: Verdict; category: string | null }>(`SELECT term, action, category FROM term_rules WHERE term = ANY($1)`, [tokens]);
  let out = { ...result };
  for (const r of rules) {
    if (out.unknownTerms) out.unknownTerms = out.unknownTerms.filter((t) => t !== r.term);
    if (RANK[r.action] > RANK[out.verdict]) {
      out = { verdict: r.action, tier: TIER_FOR[r.action], category: r.category ?? (r.action === 'rethink' ? 'Unkind or blaming' : 'Blocked word'), matched: r.term, unknownTerms: out.unknownTerms };
    }
  }
  if (out.unknownTerms && !out.unknownTerms.length) delete out.unknownTerms;
  return out;
}

export async function assertCanPost(chatId: string, sender: Sender) {
  const chat = await one<{ id: string; kind: string; friendship_id: string | null }>(`SELECT id, kind, friendship_id FROM chats WHERE id = $1`, [chatId]);
  if (!chat) throw notFound('Chat not found');
  const members = await chatMembers(chatId);
  if (!members.some((m) => m.member_type === sender.type && m.member_id === sender.id)) throw forbidden('You are not in this chat.');

  if (sender.type === 'teacher') {
    if (chat.kind !== 'class') throw forbidden('Teachers can only message whole classes.');
    const t = await one<{ status: string }>(`SELECT status FROM teachers WHERE id = $1`, [sender.id]);
    if (t?.status !== 'approved') throw forbidden('Your teacher account is not active.');
  } else {
    const c = await one<{ status: string; quiet_from: string; quiet_to: string; timezone: string }>(
      `SELECT c.status, c.quiet_from, c.quiet_to, p.timezone FROM children c JOIN parents p ON p.id = c.parent_id WHERE c.id = $1`,
      [sender.id],
    );
    if (!c) throw notFound();
    if (c.status !== 'active') throw new HttpError(403, 'suspended', 'Your account is paused while our safety team checks something. A parent has been told.');
    await assertChildCanUse(sender.id);
    await assertNoHolds(sender.id);
    if (chat.kind !== 'class' && inQuietHours(localHHMM(c.timezone), c.quiet_from, c.quiet_to)) {
      throw new HttpError(403, 'quiet_hours', `It's quiet time (${c.quiet_from}–${c.quiet_to}). Messages open again in the morning.`);
    }
    if (chat.kind !== 'class') {
      const usage = await getDailyUsage(sender.id);
      if (usage.limitReached) {
        throw new HttpError(403, 'daily_limit', `You've reached your daily limit of ${usage.limitMins} minutes. Messaging opens again tomorrow.`);
      }
    }
  }
  if (chat.kind === 'friend') {
    const f = await one<{ status: string }>(`SELECT status FROM friendships WHERE id = $1`, [chat.friendship_id]);
    if (f?.status !== 'active') throw forbidden('This friendship is not active.');
    const other = members.find((m) => !(m.member_type === sender.type && m.member_id === sender.id));
    if (other?.status !== 'active') throw new HttpError(403, 'paused', 'This chat is paused while our safety team reviews it.');
  }
  return { chat, members };
}

export async function sendMessage(
  chatId: string,
  sender: Sender,
  input: { text?: string; image?: { bytes: Buffer; mime: 'image/jpeg' | 'image/png'; devLabel?: ImageVerdict }; confirmed?: boolean },
) {
  const text = input.text?.trim();
  if (!text && !input.image) throw bad('empty', 'Message is empty.');
  if (text && text.length > 2000) throw bad('too_long', 'Message is too long.');
  const { chat, members } = await assertCanPost(chatId, sender);

  // 1. Check it.
  let result: ModerationResult;
  let imageKey: string | null = null;
  if (input.image) {
    // Remove GPS location and other hidden data before anything else.
    input.image.bytes = stripImageMetadata(input.image.bytes, input.image.mime);
    result = imageResult(await classifyImage(input.image.bytes, input.image.mime, input.image.devLabel));
    imageKey = await saveImage(input.image.bytes, input.image.mime === 'image/png' ? 'png' : 'jpg');
    // A caption on a photo is checked too; the stricter result wins.
    if (result.verdict === 'allow' && text) result = moderateText(text);
  } else {
    result = moderateText(text!);
    if (result.verdict === 'allow') {
      try {
        result = (await classifyText(text!)) ?? result;
      } catch (e) {
        // The built-in rules already passed; log and carry on rather than drop the message.
        console.error('Text classifier unavailable', e);
      }
    }
  }

  if (text) result = await applyTermRules(text, result);
  if (result.verdict === 'hold' && sender.type === 'teacher') result = { ...result, verdict: 'block', tier: 'high' };
  // Teachers may share links and school details with their whole class.
  if (result.verdict === 'protect' && sender.type === 'teacher') result = { verdict: 'allow' };

  // Personal details, other apps, links, secrets or meeting up: never delivered.
  // Both families are told, and it counts as a warning sign on the sender.
  if (result.verdict === 'protect') {
    if (imageKey) await import('./providers/storage.ts').then((st) => st.deleteImage(imageKey!));
    const name = await displayName(sender.type, sender.id);
    const senderParentId = members.find((m) => m.member_type === 'child' && m.member_id === sender.id)?.parent_id ?? null;
    await tx(async (db) => {
      const { recheck } = await addRisk(sender.id, 'meetup_or_details', text ?? null, db);
      const day = new Date().toISOString().slice(0, 10);
      for (const r of members) {
        if (r.member_type !== 'child' || !r.parent_id || r.member_id === sender.id) continue;
        if (!(await firstTime(`protect:${sender.id}:${r.member_id}:${day}`, db))) continue;
        await createAlert(
          { parentId: r.parent_id, childId: r.member_id, kind: 'safety', tier: 'medium', category: result.category, senderLabel: name, action: `${name} tried to send ${r.first_name} something with personal details, another app, a link or a meet-up ("${result.matched}"). It wasn't delivered.`, nextStep: `If you don't know ${name} and their family well, you can block them in Family. Remind ${r.first_name} never to share where they live, their school, phone number or other apps, and to tell you if anyone asks to meet.` },
          db,
        );
      }
      if (senderParentId && (await firstTime(`protect-own:${sender.id}:${day}`, db))) {
        await createAlert(
          { parentId: senderParentId, childId: sender.id, kind: 'safety', tier: 'medium', category: result.category, senderLabel: name, action: `${name} tried to share personal details, another app, a link or a meet-up ("${result.matched}"). It wasn't sent.${recheck ? ' Because of several warning signs, an age re-check is now needed.' : ''}`, nextStep: `Talk with ${name} about keeping personal details private. Meet-ups between friends are best arranged by parents.` },
          db,
        );
      }
    });
    return { message: null, verdict: 'protect' as const, category: result.category ?? null, matched: result.matched ?? null, chatKind: chat.kind };
  }

  // Blame games and unkind digs: nothing is sent yet. The app asks the child to
  // think again; if they choose "send anyway" it's delivered as a warning.
  if (result.verdict === 'rethink' && !input.confirmed) {
    if (imageKey) await import('./providers/storage.ts').then((st) => st.deleteImage(imageKey!));
    return { message: null, verdict: 'rethink' as const, category: result.category ?? null, matched: result.matched ?? null, chatKind: chat.kind };
  }
  const warnedAnyway = result.verdict === 'rethink';
  const state = result.verdict === 'allow' || warnedAnyway ? 'delivered' : result.verdict === 'mask' ? 'masked' : result.verdict === 'block' || result.verdict === 'hold' ? 'blocked' : 'support';
  const body = text ? (state === 'masked' ? maskSwearing(text) : text) : null;
  const senderName = await displayName(sender.type, sender.id);
  const senderParent = sender.type === 'child' ? members.find((m) => m.member_type === 'child' && m.member_id === sender.id)?.parent_id ?? null : null;
  const recipients = members.filter((m) => !(m.member_type === sender.type && m.member_id === sender.id));

  // 2. Store it and apply consequences in one transaction.
  const msg = await tx(async (db) => {
    const m = await one<MessageRow>(
      `INSERT INTO messages (chat_id, sender_type, sender_id, body, image_key, state, tier, category, held)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [chatId, sender.type, sender.id, body, imageKey, state, result.tier ?? null, result.category ?? null, state === 'blocked' || state === 'support'],
      db,
    );

    if (result.verdict === 'block' && sender.type === 'child' && result.category === 'Grooming or sexual contact') {
      await addRisk(sender.id, 'grooming_block', text ?? null, db);
    }
    if (result.verdict === 'block') {
      // Instant: suspend the sender and open a case for human review.
      if (sender.type === 'child') await q(`UPDATE children SET status = 'suspended' WHERE id = $1 AND status = 'active'`, [sender.id], db);
      else await q(`UPDATE teachers SET status = 'suspended' WHERE id = $1`, [sender.id], db);
      await q(
        `INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, due_by) VALUES ($1,$2,$3,$4,$5,'auto', ${caseDueBy(result.tier!)})`,
        [m!.id, sender.type, sender.id, result.tier, result.category],
        db,
      );
      const what = imageKey ? 'photo' : 'message';
      const next =
        result.tier === 'critical'
          ? 'Our safety team reviews this within 1 hour and reports to police where the law requires. You can block them permanently from the parent app.'
          : 'Our safety team reviews this within 24 hours. If confirmed, the block becomes permanent. You can block them now from the parent app.';
      for (const r of recipients) {
        if (r.member_type !== 'child' || !r.parent_id) continue;
        await createAlert(
          { parentId: r.parent_id, childId: r.member_id, kind: 'safety', tier: result.tier, category: result.category, senderLabel: senderName, messageId: m!.id, action: `A ${what} from ${senderName} to ${r.first_name} was blocked before ${r.first_name} saw it (${result.category!.toLowerCase()}). ${senderName}'s account is suspended.`, nextStep: next },
          db,
        );
      }
      if (senderParent) {
        await createAlert(
          { parentId: senderParent, childId: sender.id, kind: 'safety', tier: result.tier, category: result.category, senderLabel: senderName, messageId: m!.id, action: `A ${what} ${senderName} tried to send was stopped before delivery (${result.category!.toLowerCase()}). Their account is paused while our safety team reviews it.`, nextStep: 'Please talk with them about it. We will email you when the review is finished.' },
          db,
        );
      }
    }

    if (result.verdict === 'hold' && sender.type === 'child') {
      // Rude abbreviation or put-down: not delivered; sender's messaging stopped until their parent reviews it.
      await q(`INSERT INTO conduct_holds (child_id, kind, message_id) VALUES ($1,'parent_review',$2)`, [sender.id, m!.id], db);
      const names = recipients.filter((r) => r.member_type === 'child').map((r) => r.first_name).join(', ') || 'a class';
      const what = result.category === 'Rude abbreviation' ? 'a rude abbreviation' : result.category === 'Bullying or put-down' ? 'a put-down' : `something not allowed (${(result.category ?? 'blocked word').toLowerCase()})`;
      if (senderParent) {
        await createAlert(
          { parentId: senderParent, childId: sender.id, kind: 'safety', tier: 'medium', category: result.category, senderLabel: senderName, messageId: m!.id, action: `${senderName} sent ${what} ("${result.matched}") to ${names}. It was not delivered. ${senderName}'s messages are stopped until you review it.`, nextStep: "Talk with them about how words can make others feel, then go to Family and tap \"Review and unlock\" (Face ID needed)." },
          db,
        );
      }
      for (const r of recipients) {
        if (r.member_type !== 'child' || !r.parent_id) continue;
        await createAlert(
          { parentId: r.parent_id, childId: r.member_id, kind: 'safety', tier: 'medium', category: result.category, senderLabel: senderName, messageId: m!.id, reportable: true, action: `A message from ${senderName} to ${r.first_name} was stopped because it had ${what}. ${r.first_name} didn't see it.`, nextStep: `If you report it, ${senderName} must delete the message and apologise to ${r.first_name} before they can chat again.` },
          db,
        );
      }
    }

    if ((state === 'masked' || warnedAnyway) && sender.type === 'child') {
      await q(`INSERT INTO strikes (child_id, message_id) VALUES ($1,$2)`, [sender.id, m!.id], db);
      const n = await one<{ n: number }>(`SELECT count(*)::int AS n FROM strikes WHERE child_id = $1 AND at > ${strikeWindowSql}`, [sender.id], db);
      if (n!.n >= 3) {
        await q(`UPDATE children SET status = 'suspended' WHERE id = $1 AND status = 'active'`, [sender.id], db);
        await q(`INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, due_by) VALUES ($1,'child',$2,'medium',$3,'auto', now() + interval '24 hours')`, [m!.id, sender.id, `${result.category} (3 warnings)`], db);
        if (senderParent) {
          await createAlert(
            { parentId: senderParent, childId: sender.id, kind: 'safety', tier: 'medium', category: result.category, senderLabel: senderName, messageId: m!.id, action: `${senderName} has had 3 warnings in 30 days (most recently for ${result.category!.toLowerCase()}), so their account is paused.`, nextStep: 'Our team will review it within 24 hours.' },
            db,
          );
        }
      }
    }

    if (state === 'support') {
      await q(`INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, due_by) VALUES ($1,$2,$3,'support',$4,'auto', now() + interval '1 hour')`, [m!.id, sender.type, sender.id, result.category], db);
      if (senderParent) {
        await createAlert(
          { parentId: senderParent, childId: sender.id, kind: 'wellbeing', tier: 'support', category: result.category, senderLabel: senderName, messageId: m!.id, action: `${senderName} wrote something that suggests they may be struggling. They were shown how to reach Kids Helpline.`, nextStep: 'Please check in with them today. Kids Helpline: 1800 55 1800. If they are in danger, call 000.' },
          db,
        );
      }
    }
    // New abbreviations nobody has classified yet: deliver, but tell the
    // sender's parent (once per word) and queue the word for the safety team.
    if (result.unknownTerms?.length && sender.type === 'child' && state !== 'blocked') {
      for (const term of result.unknownTerms) {
        const first = await one(`INSERT INTO term_flags (child_id, term) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING term`, [sender.id, term], db);
        await q(
          `INSERT INTO new_terms (term, example) VALUES ($1,$2)
           ON CONFLICT (term) DO UPDATE SET times_seen = new_terms.times_seen + 1, last_seen = now(),
             children_count = new_terms.children_count + $3, example = COALESCE(new_terms.example, $2)`,
          [term, (text ?? '').slice(0, 200), first ? 1 : 0],
          db,
        );
        if (first && senderParent) {
          await createAlert(
            { parentId: senderParent, childId: sender.id, kind: 'safety', tier: null, category: 'New abbreviation', senderLabel: senderName, messageId: m!.id, action: `${senderName} used an abbreviation Peerpod doesn't know yet: "${term}". The message was delivered.`, nextStep: `Ask ${senderName} what it means. Our safety team is checking it, and if it turns out to be rude it will be blocked for everyone.` },
            db,
          );
        }
      }
    }
    return m!;
  });

  // 3. Late-night chat with a brand-new friend: tell both families once.
  if (sender.type === 'child' && chat.kind === 'friend' && state === 'delivered') {
    const f = await one<{ new_friend: boolean; tz: string }>(
      `SELECT f.created_at > now() - interval '7 days' AS new_friend, COALESCE(p.timezone, 'Australia/Sydney') AS tz
         FROM friendships f, children c JOIN parents p ON p.id = c.parent_id WHERE f.id = $1 AND c.id = $2`,
      [chat.friendship_id, sender.id],
    );
    const hour = f ? Number(localHHMM(f.tz).slice(0, 2)) : 12;
    if (f?.new_friend && (hour >= 21 || hour < 6) && (await firstTime(`latenight:${chat.friendship_id}`))) {
      await addRisk(sender.id, 'late_night_new_friend', null);
      for (const r of members) {
        if (r.member_type !== 'child' || !r.parent_id) continue;
        const other = members.find((x) => x.member_type === 'child' && x.member_id !== r.member_id);
        await createAlert({ parentId: r.parent_id, childId: r.member_id, kind: 'safety', tier: null, category: 'Late-night chat with a new friend', action: `${r.first_name} and ${other?.first_name ?? 'a new friend'} are messaging late at night. They only became friends on Peerpod this week.`, nextStep: 'Worth a quick check-in. You can set quiet hours in Family so chats switch off overnight.' });
      }
    }
  }

  // 4. Tell everyone in the chat (blocked messages arrive as a placeholder only).
  const canNotify = state === 'delivered' || state === 'masked' || state === 'support';
  const preview = imageKey ? 'Sent a photo' : (body ?? '').slice(0, 90);
  publish([sender.id], { type: 'message:new', chatId });
  publish(
    recipients.map((m) => m.member_id),
    canNotify
      ? { type: 'message:new', chatId, senderId: sender.id, senderName, preview: preview || 'New message' }
      : { type: 'message:new', chatId },
  );
  if (canNotify) {
    await sendPush(
      recipients.map((r) => r.member_id),
      { title: senderName, body: preview || 'New message', data: { type: 'message', chatId } },
    );
  }
  return { message: messageView({ ...msg, sender_name: senderName }, sender), verdict: warnedAnyway ? ('allow' as const) : result.verdict, warned: warnedAnyway, category: result.category ?? null, chatKind: chat.kind };
}

export async function reportMessage(messageId: string, reporter: Sender, reason?: string) {
  const m = await one<MessageRow>(`SELECT * FROM messages WHERE id = $1`, [messageId]);
  if (!m) throw notFound();
  const members = await chatMembers(m.chat_id);
  if (!members.some((x) => x.member_type === reporter.type && x.member_id === reporter.id)) throw forbidden();
  await q(`UPDATE messages SET held = true WHERE id = $1`, [messageId]);
  if (m.sender_type === 'child') await addRisk(m.sender_id, 'reported', 'Reported by another child');
  await q(
    `INSERT INTO moderation_cases (message_id, subject_type, subject_id, tier, category, source, reported_by, due_by, notes) VALUES ($1,$2,$3,'high','Reported by a user','report',$4, now() + interval '24 hours', $5)`,
    [messageId, m.sender_type, m.sender_id, reporter.id, reason ?? null],
  );
  if (reporter.type === 'child') {
    const me = members.find((x) => x.member_id === reporter.id);
    const sender = await displayName(m.sender_type, m.sender_id);
    if (me?.parent_id) await createAlert({ parentId: me.parent_id, childId: reporter.id, kind: 'safety', tier: 'high', category: 'Reported message', senderLabel: sender, messageId, action: `${me.first_name} reported a message from ${sender}.`, nextStep: 'Our safety team will review it within 24 hours.' });
  }
}
