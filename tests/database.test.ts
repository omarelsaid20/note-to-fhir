import type { Condition, Patient } from '@medplum/fhirtypes';
import { Pool } from 'pg';
import { afterAll, describe, expect, inject, test } from 'vitest';
import { FAKE_PATIENTS, seedPatients } from '../db/seed';
import { getResource, insertResource, listPatients, searchByPatient } from '@/lib/db/resources';
import { withTransaction } from '@/lib/db/transaction';

const pool = new Pool({ connectionString: inject('databaseUrl') });
afterAll(() => pool.end());

const newPatient = () => insertResource<Patient>(pool, { resourceType: 'Patient', name: [{ text: 'Test' }] });

const condition = (patientId: string, text: string): Condition => ({
  resourceType: 'Condition',
  subject: { reference: `Patient/${patientId}` },
  code: { text },
});

const history = async (id: string) =>
  (await pool.query('select version, content from resource_history where resource_id = $1 order by version', [id])).rows;

describe('saving and reading', () => {
  test('a new resource gets an id and version 1', async () => {
    const patient = await newPatient();
    const saved = await insertResource(pool, condition(patient.id, 'Asthma'), patient.id);

    const read = await getResource(pool, 'Condition', saved.id);

    expect(read).toEqual(saved);
    expect(read?.code?.text).toBe('Asthma');
    expect(read?.meta?.versionId).toBe('1');
    expect(Date.parse(read?.meta?.lastUpdated ?? '')).not.toBeNaN();
  });

  test('reading with the wrong type, an unknown id or a malformed id finds nothing', async () => {
    const patient = await newPatient();

    expect(await getResource(pool, 'Condition', patient.id)).toBeUndefined();
    expect(await getResource(pool, 'Patient', '00000000-0000-4000-8000-00000000dead')).toBeUndefined();
    expect(await getResource(pool, 'Patient', 'not-a-uuid')).toBeUndefined();
  });

  test('search returns only the requested type for the requested patient', async () => {
    const [a, b] = [await newPatient(), await newPatient()];
    const wanted = await insertResource(pool, condition(a.id, 'Asthma'), a.id);
    await insertResource(pool, condition(b.id, 'Gout'), b.id);
    await insertResource(
      pool,
      { resourceType: 'Observation', status: 'final', code: { text: 'Pulse' }, subject: { reference: `Patient/${a.id}` } },
      a.id,
    );

    const found = await searchByPatient(pool, 'Condition', a.id);

    expect(found).toEqual([wanted]);
  });

  test('search with a malformed patient id finds nothing', async () => {
    expect(await searchByPatient(pool, 'Condition', 'not-a-uuid')).toEqual([]);
  });
});

test('the patient list has every patient and nothing else', async () => {
  const patient = await newPatient();
  await insertResource(pool, condition(patient.id, 'Asthma'), patient.id);

  const patients = await listPatients(pool);
  expect(patients).toContainEqual(patient);
  expect(patients.every((p) => p.resourceType === 'Patient')).toBe(true);
});

describe('version history', () => {
  test('every update keeps the old version and raises the version number', async () => {
    const patient = await newPatient();
    const { id } = await insertResource(pool, condition(patient.id, 'first'), patient.id);

    for (const text of ['second', 'third']) {
      await pool.query('update resources set content = $1 where id = $2', [condition(patient.id, text), id]);
    }

    const current = await getResource(pool, 'Condition', id);
    expect(current?.meta?.versionId).toBe('3');
    expect(current?.code?.text).toBe('third');
    expect((await history(id)).map((h) => [h.version, h.content.code.text])).toEqual([
      [1, 'first'],
      [2, 'second'],
    ]);
  });

  test('deleting a resource keeps its last version', async () => {
    const patient = await newPatient();
    const { id } = await insertResource(pool, condition(patient.id, 'Asthma'), patient.id);

    await pool.query('delete from resources where id = $1', [id]);

    expect((await history(id)).map((h) => h.content.code.text)).toEqual(['Asthma']);
  });

  test('old versions cannot be changed, deleted or truncated', async () => {
    const patient = await newPatient();
    const { id } = await insertResource(pool, condition(patient.id, 'first'), patient.id);
    await pool.query('update resources set content = $1 where id = $2', [condition(patient.id, 'second'), id]);

    await expect(pool.query(`update resource_history set content = '{}' where resource_id = $1`, [id])).rejects.toThrow(/read-only/);
    await expect(pool.query('delete from resource_history where resource_id = $1', [id])).rejects.toThrow(/read-only/);
    await expect(pool.query('truncate resource_history')).rejects.toThrow(/read-only/);
  });
});

describe('database safety checks', () => {
  test('the resources table cannot be truncated, because that would skip the history', async () => {
    await expect(pool.query('truncate resources')).rejects.toThrow(/refused/);
  });

  test('a condition without a patient is refused', async () => {
    const patient = await newPatient();
    await expect(insertResource(pool, condition(patient.id, 'Asthma'))).rejects.toThrow(/patient_id_matches_type/);
  });

  test('a condition whose subject is a different patient is refused', async () => {
    const [a, b] = [await newPatient(), await newPatient()];
    await expect(insertResource(pool, condition(a.id, 'Asthma'), b.id)).rejects.toThrow(/subject_matches_patient/);
  });

  test('a resource type outside v1 is refused', async () => {
    const patient = await newPatient();
    await expect(
      insertResource(pool, { resourceType: 'Procedure', status: 'completed', subject: { reference: `Patient/${patient.id}` } }, patient.id),
    ).rejects.toThrow(/resource_type_in_scope/);
  });

  test('if one save in a transaction fails, none are kept', async () => {
    const patient = await newPatient();

    await expect(
      withTransaction(pool, async (tx) => {
        await insertResource(tx, condition(patient.id, 'Asthma'), patient.id);
        throw new Error('second save failed');
      }),
    ).rejects.toThrow('second save failed');

    expect(await searchByPatient(pool, 'Condition', patient.id)).toEqual([]);
  });

  test('a successful transaction keeps everything', async () => {
    const patient = await newPatient();

    await withTransaction(pool, async (tx) => {
      await insertResource(tx, condition(patient.id, 'Asthma'), patient.id);
      await insertResource(tx, condition(patient.id, 'Gout'), patient.id);
    });

    expect((await searchByPatient(pool, 'Condition', patient.id)).map((c) => c.code?.text)).toEqual(['Asthma', 'Gout']);
  });
});

test('seeding twice still gives exactly 3 fake patients', async () => {
  await seedPatients(pool);
  await seedPatients(pool);

  const { rows } = await pool.query('select id from resources where id = any($1::uuid[])', [FAKE_PATIENTS.map((p) => p.id)]);
  expect(rows).toHaveLength(3);
  expect(await getResource(pool, 'Patient', FAKE_PATIENTS[0]!.id)).toMatchObject({ resourceType: 'Patient', name: FAKE_PATIENTS[0]!.name });
});
