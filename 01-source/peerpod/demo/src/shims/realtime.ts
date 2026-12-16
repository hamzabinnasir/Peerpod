// Live updates for the demo: an in-page event bus instead of WebSockets.
import { sessionFromToken } from '../../../server/src/auth.ts';
const listeners = new Map<string, Set<(e: unknown) => void>>();
export function attachRealtime() {}
export function publish(subjectIds: string[], event: { type: string; [k: string]: unknown }) {
  for (const id of new Set(subjectIds)) for (const fn of listeners.get(id) ?? []) setTimeout(() => fn(event), 0);
}
export async function subscribe(token: string, fn: (e: unknown) => void) {
  const s = await sessionFromToken(token);
  if (!s) return () => {};
  let set = listeners.get(s.subjectId);
  if (!set) listeners.set(s.subjectId, (set = new Set()));
  set.add(fn);
  setTimeout(() => fn({ type: 'hello' }), 0);
  return () => set!.delete(fn);
}
