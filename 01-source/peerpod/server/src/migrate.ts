import { readFileSync } from 'node:fs';
import { pool } from './db.ts';

export async function migrate() {
  // gen_random_bytes comes from pgcrypto.
  await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate()
    .then(() => {
      console.log('Database is up to date.');
      return pool.end();
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
