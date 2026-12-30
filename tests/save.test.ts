import type { Condition, MedicationRequest, Observation, Provenance } from '@medplum/fhirtypes';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { seedPatients } from '../db/seed';
import { POST as check } from '@/app/api/check/route';
import { POST as lookup } from '@/app/api/lookup/route';
import { POST as save } from '@/app/api/save/route';
import { getPool } from '@/lib/db/pool';
import { insertResource, searchByPatient } from '@/lib/db/resources';
import { checkResource } from '@/lib/fhir/validate';

const pool = getPool();
afterAll(() => pool.end());

let patientId: string;
beforeAll(() => seedPatients(pool));
beforeEach(async () => {
  patientId = (await insertResource(pool, { resourceType: 'Patient', name: [{ text: 'Save Test' }] })).id;
});

const subject = () => ({ reference: `Patient/${patientId}` });
const condition = (): Condition => ({ resourceType: 'Condition', subject: subject(), code: { text: 'Asthma' } });
const observation = (): Observation => ({ resourceType: 'Observation', status: 'final', subject: subject(), code: { text: 'Heart rate' }, valueQuantity: { value: 72 } });
const medication = (): MedicationRequest => ({ resourceType: 'MedicationRequest', status: 'active', intent: 'order', subject: subject(), medicationCodeableConcept: { text: 'Metformin' } });
const item = (resource: object, more = {}) => ({ id: 'draft-1', resource, quote: 'the quote', edited: false, ...more });

const post = (route: (r: Request) => Promise<Response>, body: unknown, type = 'application/json') =>
  route(new Request('http://127.0.0.1:3000/api', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) }));
const saveItems = (items: unknown[], more = {}) => post(save, { patientId, reviewer: 'Dr Test', items, ...more });

const savedCount = async () =>
  Number((await pool.query('select count(*) from resources where patient_id = $1', [patientId])).rows[0].count);

describe('POST /api/save', () => {
  test('saves each approved resource with its own Provenance', async () => {
    const response = await saveItems([item(condition(), { id: 'a', quote: 'known asthma' }), item(medication(), { id: 'b' })]);

    expect(response.status).toBe(200);
    const { saved } = await response.json();
    expect(saved.map((s: { id: string }) => s.id)).toEqual(['a', 'b']);
    const [stored] = await searchByPatient(pool, 'Condition', patientId);
    expect(stored?.code?.text).toBe('Asthma');
    expect(saved[0].reference).toBe(`Condition/${stored?.id}`);
    expect(await searchByPatient(pool, 'Provenance', patientId)).toHaveLength(2);
  });

  test('the Provenance says AI made it, who approved it, and from which words', async () => {
    const before = Date.now();
    await saveItems([item(condition(), { quote: 'known asthma' })]);
    const [stored] = await searchByPatient(pool, 'Condition', patientId);
    const [provenance] = (await searchByPatient(pool, 'Provenance', patientId)) as [Provenance];

    expect(checkResource(provenance)).toEqual([]);
    expect(provenance.target).toEqual([{ reference: `Condition/${stored?.id}/_history/1` }]);
    expect(provenance.agent.map((a) => [a.type?.coding?.[0]?.code, a.who.display])).toEqual([
      ['assembler', 'Claude (claude-sonnet-5-6)'],
      ['verifier', 'Dr Test'],
    ]);
    expect(provenance.entity).toEqual([{ role: 'source', what: { display: 'known asthma' } }]);
    expect(Date.parse(provenance.recorded)).toBeGreaterThanOrEqual(before);
    expect(JSON.stringify(provenance)).not.toContain('Changed');
  });

  test('the Provenance shows when the reviewer edited the AI result', async () => {
    await saveItems([item(condition(), { edited: true })]);
    const [provenance] = (await searchByPatient(pool, 'Provenance', patientId)) as [Provenance];
    expect(provenance.agent[1]?.role).toEqual([{ text: 'Changed or completed the AI result before approving it' }]);
  });

  test('one invalid resource stops the whole save and is named', async () => {
    const { status: _status, ...noStatus } = observation();
    const response = await saveItems([item(condition(), { id: 'good' }), item(noStatus, { id: 'bad' })]);

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.invalid).toEqual([{ id: 'bad', issues: [expect.objectContaining({ expression: ['Observation.status'] })] }]);
    expect(await savedCount()).toBe(0);
  });

  test('a database failure halfway saves nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await pool.query(`create function fail_provenance() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`);
    await pool.query(`create trigger fail_provenance before insert on resources for each row when (new.resource_type = 'Provenance' and new.patient_id = '${patientId}') execute function fail_provenance()`);
    try {
      const response = await saveItems([item(condition())]);
      expect(response.status).toBe(500);
      expect(JSON.stringify(await response.json())).not.toContain('boom');
      expect(await savedCount()).toBe(0);
    } finally {
      await pool.query('drop trigger fail_provenance on resources; drop function fail_provenance');
      log.mockRestore();
    }
  });

  test('a resource about a different patient is refused', async () => {
    const other = { ...condition(), subject: { reference: 'Patient/00000000-0000-4000-8000-000000000001' } };
    const response = await saveItems([item(other)]);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/different patient/);
    expect(await savedCount()).toBe(0);
  });

  test.each([
    [{ reviewer: '  ' }, 400, /name/],
    [{ items: [] }, 400, /Approve/],
    [{ items: [item({ resourceType: 'Patient' })] }, 400, /cannot be saved/],
    [{ patientId: '00000000-0000-4000-8000-00000000dead' }, 404, /does not exist/],
  ])('bad input is refused (%#)', async (change, status, message) => {
    const response = await saveItems([item(condition())], change);
    expect(response.status).toBe(status);
    expect((await response.json()).error).toMatch(message);
    expect(await savedCount()).toBe(0);
  });
});

describe('POST /api/check', () => {
  test('returns the FHIR errors of an edited resource', async () => {
    expect((await (await post(check, { resource: observation() })).json()).issues).toEqual([]);
    const issues = (await (await post(check, { resource: { ...observation(), status: 'banana' } })).json()).issues;
    expect(issues[0].expression).toEqual(['Observation.status']);
  });
});

describe('POST /api/lookup', () => {
  test('asks RxNorm for a drug and LOINC for a test', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      return Response.json(String(url).includes('loinc') ? [1, ['1-1'], null, [['route test']]] : { idGroup: {}, approximateGroup: {} });
    });
    try {
      const result = await (await post(lookup, { kind: 'test', name: 'route test' })).json();
      expect(result.match).toEqual({ system: 'http://loinc.org', code: '1-1', display: 'route test' });
      await post(lookup, { kind: 'drug', name: 'route drug' });
      expect(urls[0]).toContain('clinicaltables');
      expect(urls[1]).toContain('rxnav');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('needs a name', async () => {
    expect((await post(lookup, { kind: 'test', name: ' ' })).status).toBe(400);
  });
});

test.each([save, check, lookup])('requests that are not JSON are refused', async (route) => {
  expect((await post(route, {}, 'text/plain')).status).toBe(415);
});
