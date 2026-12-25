// Usage: node src/create-admin.ts admin@yourdomain.com "Full Name" "a long password"
import { hashPassword } from './auth.ts';
import { pool, q } from './db.ts';
import { migrate } from './migrate.ts';

const [email, name, password] = process.argv.slice(2);
if (!email || !name || !password || password.length < 12) {
  console.error('Usage: node src/create-admin.ts EMAIL "NAME" "PASSWORD (12+ chars)"');
  process.exit(1);
}
await migrate();
await q(`INSERT INTO admins (email, name, password_hash) VALUES ($1,$2,$3) ON CONFLICT (email) DO UPDATE SET password_hash = $3, name = $2`, [email.toLowerCase(), name, await hashPassword(password)]);
console.log(`Admin ${email} ready.`);
await pool.end();
