import { Pool } from 'pg';

// next dev reloads this file on every edit. Keeping the pool on globalThis avoids opening a new one each time.
const store = globalThis as typeof globalThis & { notefhirPool?: Pool };

export function getPool(): Pool {
  if (!store.notefhirPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is missing in .env.local');
    store.notefhirPool = new Pool({ connectionString });
    // Without this, a dropped idle connection would crash the app.
    store.notefhirPool.on('error', (error) => console.error('Idle database connection failed:', error.message));
  }
  return store.notefhirPool;
}
