import { setDefaultResultOrder } from 'node:dns';
import { createServer } from 'node:http';

setDefaultResultOrder('ipv4first');
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { runJobs } from './jobs.ts';
import { migrate } from './migrate.ts';
import { attachRealtime } from './realtime.ts';

const TRANSIENT_DB_CODES = new Set(['EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED']);

async function migrateWithRetry(maxAttempts = 6) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await migrate();
      return;
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (!code || !TRANSIENT_DB_CODES.has(code) || attempt === maxAttempts) throw err;
      const delayMs = attempt * 2000;
      console.warn(`[startup] Database lookup failed (${code}), retrying in ${delayMs / 1000}s (${attempt}/${maxAttempts})...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

await migrateWithRetry();
const server = createServer(buildApp());
attachRealtime(server);
server.listen(config.port, () => console.log(`Peerpod server listening on :${config.port} (${config.isProd ? 'production' : 'development'})`));

const tick = () => runJobs().catch((e) => console.error('jobs failed', e));
setTimeout(tick, 5_000);
setInterval(tick, 10 * 60_000);
