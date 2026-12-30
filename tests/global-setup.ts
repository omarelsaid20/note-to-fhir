import { Pool } from 'pg';
import type { TestProject } from 'vitest/node';
import { applySchema } from '../db/apply-schema';

const TEST_DB = 'notefhir_test';

/** Tests run in their own database, rebuilt on every run, so they never touch the demo data. */
export default async function setup(project: TestProject) {
  process.loadEnvFile('.env.local');
  const mainUrl = process.env.DATABASE_URL;
  if (!mainUrl) throw new Error('DATABASE_URL is missing in .env.local');

  const admin = new Pool({ connectionString: mainUrl });
  await admin.query(`drop database if exists ${TEST_DB} with (force)`);
  await admin.query(`create database ${TEST_DB}`);
  await admin.end();

  const testUrl = new URL(mainUrl);
  testUrl.pathname = `/${TEST_DB}`;

  const pool = new Pool({ connectionString: testUrl.href });
  await applySchema(pool);
  await pool.end();

  project.provide('databaseUrl', testUrl.href);
}

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
