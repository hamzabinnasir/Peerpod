// Small stand-ins for Node modules the server imports but the demo never really needs.
import schemaSql from '../../../server/src/schema.sql';
export function readFileSync(p: unknown) {
  return String(p).endsWith('schema.sql') ? schemaSql : '';
}
export const promisify = (fn: Function) => (...a: unknown[]) => new Promise((res, rej) => fn(...a, (e: unknown, v: unknown) => (e ? rej(e) : res(v))));
export const join = (...p: string[]) => p.join('/');
export const resolve = (...p: string[]) => p.join('/');
export function createServer() { throw new Error('not in demo'); }
export class WebSocketServer { constructor() { throw new Error('not in demo'); } }
export const WebSocket = { OPEN: 1 };
export default { readFileSync, promisify, join, resolve, createServer, createTransport: () => ({ sendMail: async () => ({}) }), WebSocketServer, WebSocket };
export const createTransport = () => ({ sendMail: async () => ({}) });
export async function mkdir() {}
export async function readFile() { throw new Error('no files in demo'); }
export async function writeFile() {}
export async function unlink() {}
