import { CAUTION_AT } from '../risk.ts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { forbidden, notFound, rateLimit, requireRole } from '../auth.ts';
import { one, q } from '../db.ts';
import { h, parse, uuid } from '../http.ts';
import { messageView, reportMessage, sendMessage, type MessageRow, type Sender } from '../messaging.ts';
import { readImage } from '../providers/storage.ts';

// Shared by children and teachers.
export const chats = Router();
const auth = requireRole('child', 'teacher');
const who = (req: Request): Sender => ({ type: req.session!.role as 'child' | 'teacher', id: req.session!.subjectId });

chats.get(
  '/chats',
  auth,
  h(async (req) => {
    const s = who(req);
    const rows = await q(
      `SELECT ch.id, ch.kind, ch.title, ch.avatar, ch.class_id,
              o.first_name AS friend_name, o.avatar AS friend_avatar, o.status AS friend_status, f.status AS friendship_status,
              (SELECT COALESCE(sum(weight), 0) FROM risk_events WHERE child_id = o.id AND at > GREATEST(now() - interval '30 days', COALESCE(o.recheck_cleared_at, 'epoch'::timestamptz))) AS friend_risk,
              lm.body AS last_body, lm.state AS last_state, lm.image_key IS NOT NULL AS last_photo, lm.created_at AS last_at,
              (lm.sender_type = $1 AND lm.sender_id = $2) AS last_mine
         FROM chat_members m JOIN chats ch ON ch.id = m.chat_id
         LEFT JOIN friendships f ON f.id = ch.friendship_id
         LEFT JOIN chat_members om ON ch.kind = 'friend' AND om.chat_id = ch.id AND NOT (om.member_type = $1 AND om.member_id = $2)
         LEFT JOIN children o ON o.id = om.member_id
         LEFT JOIN LATERAL (SELECT * FROM messages WHERE chat_id = ch.id AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1) lm ON true
        WHERE m.member_type = $1 AND m.member_id = $2 AND (ch.kind <> 'friend' OR f.status IN ('active','blocked'))
        ORDER BY COALESCE(lm.created_at, ch.created_at) DESC`,
      [s.type, s.id],
    );
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      classId: r.class_id,
      title: r.kind === 'friend' ? r.friend_name : r.title,
      avatar: r.kind === 'friend' ? r.friend_avatar : r.avatar ?? (r.kind === 'class' ? '🏫' : '💬'),
      paused: r.kind === 'friend' && (r.friend_status !== 'active' || r.friendship_status !== 'active'),
      // Safety notice (like Instagram's) when the other account has recent warning signs.
      caution: r.kind === 'friend' && Number(r.friend_risk) >= CAUTION_AT,
      lastMessage: r.last_at
        ? { mine: r.last_mine, at: r.last_at, preview: r.last_state === 'blocked' ? '🛡️ Message blocked to keep you safe' : r.last_photo ? '📷 Photo' : r.last_body }
        : null,
    }));
  }),
);

async function assertMember(chatId: string, s: Sender) {
  const m = await one(`SELECT 1 FROM chat_members WHERE chat_id = $1 AND member_type = $2 AND member_id = $3`, [chatId, s.type, s.id]);
  if (!m) throw forbidden('You are not in this chat.');
}

chats.get(
  '/chats/:id/messages',
  auth,
  h(async (req) => {
    const chatId = parse(uuid, req.params.id);
    const s = who(req);
    await assertMember(chatId, s);
    const before = typeof req.query.before === 'string' ? req.query.before : null;
    const rows = await q<MessageRow & { sender_name: string }>(
      `SELECT m.*, COALESCE(c.first_name, t.name) AS sender_name FROM messages m
         LEFT JOIN children c ON m.sender_type = 'child' AND c.id = m.sender_id
         LEFT JOIN teachers t ON m.sender_type = 'teacher' AND t.id = m.sender_id
        WHERE m.chat_id = $1 AND m.deleted_at IS NULL AND ($2::timestamptz IS NULL OR m.created_at < $2) ORDER BY m.created_at DESC LIMIT 60`,
      [chatId, before],
    );
    const members = await q(
      `SELECT m.member_type, COALESCE(c.first_name, t.name) AS name, COALESCE(c.avatar, '📘') AS avatar FROM chat_members m
         LEFT JOIN children c ON m.member_type = 'child' AND c.id = m.member_id LEFT JOIN teachers t ON m.member_type = 'teacher' AND t.id = m.member_id WHERE m.chat_id = $1`,
      [chatId],
    );
    return { messages: rows.reverse().map((m) => messageView(m, s)), members };
  }),
);

chats.post(
  '/chats/:id/messages',
  auth,
  rateLimit(60, 60_000),
  h(async (req) => {
    const chatId = parse(uuid, req.params.id);
    const b = parse(
      z.object({
        text: z.string().max(2000).optional(),
        imageBase64: z.string().max(7_000_000).optional(),
        mime: z.enum(['image/jpeg', 'image/png']).optional(),
        devLabel: z.enum(['safe', 'nudity', 'violence', 'known_abuse_match']).optional(), // ignored when a real classifier is set
        confirmed: z.boolean().optional(), // "send anyway" after the think-again prompt
      }),
      req.body,
    );
    const image = b.imageBase64 ? { bytes: Buffer.from(b.imageBase64, 'base64'), mime: b.mime ?? 'image/jpeg', devLabel: b.devLabel } : undefined;
    if (image && image.bytes.length > 5 * 1024 * 1024) throw forbidden('Photos must be under 5 MB.');
    return sendMessage(chatId, who(req), { text: b.text, image, confirmed: b.confirmed });
  }),
);

chats.post(
  '/messages/:id/report',
  auth,
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const { reason } = parse(z.object({ reason: z.string().max(500).optional() }), req.body ?? {});
    await reportMessage(parse(uuid, req.params.id), who(req), reason);
  }),
);

// Photos are only served to members of the chat, and never once blocked.
chats.get('/media/:key', auth, async (req, res, next) => {
  try {
    const m = await one<{ chat_id: string; state: string }>(`SELECT chat_id, state FROM messages WHERE image_key = $1`, [req.params.key]);
    if (!m || m.state === 'blocked') throw notFound();
    await assertMember(m.chat_id, who(req));
    const bytes = await readImage(String(req.params.key));
    res.setHeader('content-type', String(req.params.key).endsWith('.png') ? 'image/png' : 'image/jpeg');
    res.setHeader('cache-control', 'private, max-age=3600');
    res.send(bytes);
  } catch (e) {
    next(e);
  }
});
