import bcrypt from 'bcryptjs';
import { db } from './client';

async function seed() {
  const email = 'admin@iitk.ac.in';
  const password = 'iitk@vod2026';
  const hash = await bcrypt.hash(password, 12);

  await db.query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'admin')
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
    [email, hash]
  );

  console.log(`Seeded admin user: ${email}`);
  await db.end();
}

seed().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
