// "pg" for the browser demo: the real PostgreSQL schema and queries, run by PGlite (Postgres compiled to WebAssembly).
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

let db: PGlite;

// Where to find PGlite's data files. By default they sit next to this script.
// zipUrl: one .zip holding pglite.data and pgcrypto.tar.gz (for hosts that only
// serve common file types).
export interface DbFiles {
  zipUrl?: string;
}

// Minimal .zip reader (stored or deflated entries), using the browser's own decompressor.
async function unzip(url: string): Promise<Map<string, Blob>> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
  const buf = new Uint8Array(await r.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = buf.length - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a zip file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Blob>();
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = new Blob([buf.subarray(start, start + size)]);
    out.set(name, method === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export async function initDb(files: DbFiles = {}) {
  let ext: unknown = pgcrypto;
  let fsBundle: Blob | undefined;
  if (files.zipUrl) {
    const z = await unzip(files.zipUrl);
    fsBundle = z.get('pglite.data');
    const crypto = z.get('pgcrypto.tar.gz')!;
    // PGlite fetches extension bundles by URL: answer that one request from memory.
    const fake = 'https://pglite.local/pgcrypto.tar.gz';
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((u: RequestInfo | URL, i?: RequestInit) =>
      String(u) === fake ? Promise.resolve(new Response(crypto.stream().pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Encoding': 'gzip' } })) : realFetch(u, i)) as typeof fetch;
    ext = { name: 'pgcrypto', setup: async () => ({ bundlePath: new URL(fake) }) };
    try {
      db = await create(ext, fsBundle);
    } finally {
      globalThis.fetch = realFetch;
    }
    return;
  }
  db = await create(ext, fsBundle);
}

// Match node-postgres: bigint and numeric come back as strings.
const create = (ext: unknown, fsBundle?: Blob) =>
  PGlite.create({ extensions: { pgcrypto: ext as typeof pgcrypto }, fsBundle, parsers: { 20: (v: string) => v, 1700: (v: string) => v } });

export const rawDb = () => db;

async function run(text: string, params?: unknown[]) {
  const p = (params ?? []).map((v) => (v === undefined ? null : v));
  try {
    const r: any = await db.query(text, p);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  } catch (e: any) {
    if (p.length === 0 && /multiple commands/i.test(String(e?.message))) {
      const rs: any[] = await db.exec(text);
      const last = rs[rs.length - 1] ?? { rows: [] };
      return { rows: last.rows, rowCount: last.affectedRows ?? last.rows.length };
    }
    throw e;
  }
}

class Client {
  query(text: string, params?: unknown[]) {
    return run(text, params);
  }
  release() {}
}
class Pool {
  constructor(_o?: unknown) {}
  query(text: string, params?: unknown[]) {
    return run(text, params);
  }
  async connect() {
    return new Client();
  }
  async end() {}
}
export default { Pool };
export { Pool };
export type PoolClient = Client;
export type QueryResultRow = Record<string, any>;
