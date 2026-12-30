import { Pool } from 'pg';
import { applySchema } from './apply-schema';
import { FAKE_PATIENTS, seedPatients } from './seed';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is missing in .env.local');

const pool = new Pool({ connectionString });
try {
  await applySchema(pool);
  await seedPatients(pool);
  console.log(`Database ready with ${FAKE_PATIENTS.length} fake patients.`);
} finally {
  await pool.end();
}
