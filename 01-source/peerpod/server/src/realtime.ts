import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { sessionFromToken } from './auth.ts';

// Live updates. The app connects to ws(s)://host/realtime?token=SESSION_TOKEN
// and receives small JSON events, then refreshes what changed.
// Events: message:new, chat:update, alert:new, approval:new, friends:update, class:update

const sockets = new Map<string, Set<WebSocket>>(); // subjectId -> sockets

export function attachRealtime(server: Server) {
  const wss = new WebSocketServer({ server, path: '/realtime' });
  wss.on('connection', async (ws, req) => {
    const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? undefined;
    const s = await sessionFromToken(token);
    if (!s) return ws.close(4001, 'unauthenticated');
    let set = sockets.get(s.subjectId);
    if (!set) sockets.set(s.subjectId, (set = new Set()));
    set.add(ws);
    ws.on('close', () => set!.delete(ws));
    ws.send(JSON.stringify({ type: 'hello' }));
  });
  // Keep connections alive through proxies.
  const ping = setInterval(() => wss.clients.forEach((c) => c.readyState === WebSocket.OPEN && c.ping()), 30_000);
  wss.on('close', () => clearInterval(ping));
  return wss;
}

export function publish(subjectIds: string[], event: { type: string; [k: string]: unknown }) {
  const data = JSON.stringify(event);
  for (const id of new Set(subjectIds)) {
    for (const ws of sockets.get(id) ?? []) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}
