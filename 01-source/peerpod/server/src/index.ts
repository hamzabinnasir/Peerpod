import { createServer } from 'node:http';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { runJobs } from './jobs.ts';
import { migrate } from './migrate.ts';
import { attachRealtime } from './realtime.ts';

await migrate();
const server = createServer(buildApp());
attachRealtime(server);
server.listen(config.port, () => console.log(`Peerpod server listening on :${config.port} (${config.isProd ? 'production' : 'development'})`));

const tick = () => runJobs().catch((e) => console.error('jobs failed', e));
setTimeout(tick, 5_000);
setInterval(tick, 10 * 60_000);
