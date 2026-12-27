import { one, q, type Db, pool } from '../db.ts';
import { fetchWithRetry } from './http.ts';

export type PushRole = 'parent' | 'child' | 'teacher' | 'school_admin';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export function isValidExpoPushToken(token: string): boolean {
  return /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/.test(token.trim());
}

export async function registerPushToken(role: PushRole, subjectId: string, token: string, platform?: string, db: Db = pool) {
  await q(
    `INSERT INTO push_tokens (token, role, subject_id, platform, updated_at) VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (token) DO UPDATE SET role = $2, subject_id = $3, platform = COALESCE($4, push_tokens.platform), updated_at = now()`,
    [token.trim(), role, subjectId, platform ?? null],
    db,
  );
}

export async function removePushToken(token: string, subjectId?: string, db: Db = pool) {
  if (subjectId) await q(`DELETE FROM push_tokens WHERE token = $1 AND subject_id = $2`, [token, subjectId], db);
  else await q(`DELETE FROM push_tokens WHERE token = $1`, [token], db);
}

export async function removePushTokensForSubject(subjectId: string, db: Db = pool) {
  await q(`DELETE FROM push_tokens WHERE subject_id = $1`, [subjectId], db);
}

export async function listPushTokens(subjectIds: string[], db: Db = pool): Promise<string[]> {
  const ids = [...new Set(subjectIds.filter(Boolean))];
  if (!ids.length) return [];
  const rows = await q<{ token: string }>(`SELECT token FROM push_tokens WHERE subject_id = ANY($1::uuid[])`, [ids], db);
  return rows.map((r) => r.token);
}

export async function sendPush(
  subjectIds: string[],
  message: { title: string; body: string; data?: Record<string, unknown> },
): Promise<number> {
  const tokens = await listPushTokens(subjectIds);
  if (!tokens.length) return 0;
  // Never make outbound Expo Push network calls during tests or in the browser demo.
  if (process.env.NODE_ENV === 'test' || typeof (globalThis as { window?: unknown }).window !== 'undefined') {
    return tokens.length;
  }
  const messages = tokens.map((to) => ({
    to,
    sound: 'default',
    channelId: 'default',
    priority: 'high',
    title: message.title,
    body: message.body,
    data: message.data ?? {},
  }));
  try {
    const r = await fetchWithRetry(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) {
      console.error(`Expo Push request rejected: HTTP ${r.status}`);
      return 0;
    }
    const json = (await r.json().catch(() => null)) as { data?: { status?: string; details?: { error?: string } }[] } | null;
    if (!Array.isArray(json?.data)) {
      console.error('Expo Push returned an unexpected response.');
      return 0;
    }
    let accepted = 0;
    for (let i = 0; i < json.data.length; i++) {
      const ticket = json.data[i];
      if (ticket?.status === 'ok') {
        accepted++;
      } else {
        const reason = ticket?.details?.error ?? 'UnknownError';
        console.error(`Expo Push ticket rejected: ${reason}`);
        if (reason === 'DeviceNotRegistered' && tokens[i]) {
          await one(`DELETE FROM push_tokens WHERE token = $1`, [tokens[i]]).catch(() => {});
        }
      }
    }
    return accepted;
  } catch (e) {
    console.error('Push notification dispatch failed', e);
    return 0;
  }
}
