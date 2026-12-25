// Database backup: pg_dump (custom format) with retention pruning.
//
//   npm run backup            # write a backup now
//   npm run backup -- --dry-run
//
// Settings (environment):
//   DATABASE_URL       required, same as the server
//   BACKUP_DIR         default ./backups (use a path OUTSIDE the web root,
//                      ideally synced off-server; never commit backups)
//   BACKUP_KEEP_DAYS   default 14
//   PG_DUMP_PATH       default "pg_dump" (set if PostgreSQL tools are not on PATH)
//
// Restore (test this regularly on a scratch database):
//   pg_restore --clean --if-exists -d <DATABASE_URL of scratch DB> <file.dump>
// Photo storage (STORAGE_DIR) must be backed up separately alongside this.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const dryRun = process.argv.includes('--dry-run');
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const backupDir = process.env.BACKUP_DIR ?? './backups';
const keepDays = Number(process.env.BACKUP_KEEP_DAYS ?? 14);
const pgDump = process.env.PG_DUMP_PATH ?? 'pg_dump';

const url = new URL(databaseUrl);
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const file = join(backupDir, `peerpod-${stamp}.dump`);

if (dryRun) {
  console.log(`Would run: ${pgDump} -Fc -h ${url.hostname} -p ${url.port || 5432} -U ${decodeURIComponent(url.username)} -d ${url.pathname.slice(1)} -f ${file}`);
  console.log(`Would prune peerpod-*.dump older than ${keepDays} days in ${backupDir}`);
  process.exit(0);
}

mkdirSync(backupDir, { recursive: true });
const result = spawnSync(
  pgDump,
  ['-Fc', '-h', url.hostname, '-p', url.port || '5432', '-U', decodeURIComponent(url.username), '-d', decodeURIComponent(url.pathname.slice(1)), '-f', file],
  {
    env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
    stdio: ['ignore', 'inherit', 'inherit'],
  },
);
if (result.error) {
  console.error(`Could not run ${pgDump}: ${result.error.message}. Install PostgreSQL client tools or set PG_DUMP_PATH.`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`pg_dump failed with exit code ${result.status}.`);
  process.exit(result.status ?? 1);
}
const size = statSync(file).size;
if (size === 0) {
  console.error('Backup file is empty; treating as failure.');
  process.exit(1);
}
console.log(`Backup written: ${file} (${(size / 1024 / 1024).toFixed(2)} MB)`);

const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
for (const name of readdirSync(backupDir)) {
  if (!/^peerpod-.*\.dump$/.test(name)) continue;
  const path = join(backupDir, name);
  if (statSync(path).mtimeMs < cutoff) {
    unlinkSync(path);
    console.log(`Pruned old backup: ${name}`);
  }
}
