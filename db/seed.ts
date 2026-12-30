import type { Patient } from '@medplum/fhirtypes';
import type { Pool } from 'pg';

/** Invented people. The ids are fixed so running the seed again adds nothing. */
export const FAKE_PATIENTS: (Patient & { id: string })[] = [
  {
    resourceType: 'Patient',
    id: '00000000-0000-4000-8000-000000000001',
    name: [{ use: 'official', family: 'Testwell', given: ['Amira'] }],
    gender: 'female',
    birthDate: '1968-04-12',
  },
  {
    resourceType: 'Patient',
    id: '00000000-0000-4000-8000-000000000002',
    name: [{ use: 'official', family: 'Demoson', given: ['Bruno'] }],
    gender: 'male',
    birthDate: '1985-11-30',
  },
  {
    resourceType: 'Patient',
    id: '00000000-0000-4000-8000-000000000003',
    name: [{ use: 'official', family: 'Sampleton', given: ['Chen'] }],
    gender: 'other',
    birthDate: '2001-07-05',
  },
];

export async function seedPatients(pool: Pool): Promise<void> {
  for (const { id, ...content } of FAKE_PATIENTS) {
    await pool.query(
      `insert into resources (id, resource_type, content) values ($1, 'Patient', $2) on conflict (id) do nothing`,
      [id, content],
    );
  }
}
