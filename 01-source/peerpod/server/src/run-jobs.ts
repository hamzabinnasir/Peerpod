import { pool } from './db.ts';
import { runJobs } from './jobs.ts';
import { migrate } from './migrate.ts';

// Standalone cron entrypoint for cPanel / external schedulers:
//   node src/run-jobs.ts   (or node dist/server/src/run-jobs.js)
await migrate();
const result = await runJobs();
console.log('Jobs complete:', result);
await pool.end();
