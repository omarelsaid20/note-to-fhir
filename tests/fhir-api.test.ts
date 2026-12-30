import { validateResource } from '@medplum/core';
import type { Bundle, Condition, MedicationRequest, Observation, OperationOutcome, Patient, Resource } from '@medplum/fhirtypes';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import * as unknownRoute from '@/app/fhir/[[...path]]/route';
import * as conditionRoute from '@/app/fhir/Condition/route';
import * as medicationRoute from '@/app/fhir/MedicationRequest/route';
import * as observationRoute from '@/app/fhir/Observation/route';
import * as patientRoute from '@/app/fhir/Patient/[id]/route';
import { getPool } from '@/lib/db/pool';
import { insertResource, type Saved } from '@/lib/db/resources';
import { loadDefinitions } from '@/lib/fhir/definitions';

const BASE = 'http://127.0.0.1:3000/fhir';
const UNKNOWN_ID = '00000000-0000-4000-8000-00000000dead';

let patient: Saved<Patient>;
let observations: Saved<Observation>[];
let condition: Saved<Condition>;
let medication: Saved<MedicationRequest>;

beforeAll(async () => {
  loadDefinitions();
  const db = getPool();
  patient = await insertResource<Patient>(db, { resourceType: 'Patient', name: [{ text: 'Api Test' }] });
  const other = await insertResource<Patient>(db, { resourceType: 'Patient', name: [{ text: 'Someone Else' }] });
  const subject = { reference: `Patient/${patient.id}` };
  const pulse = (text: string): Observation => ({ resourceType: 'Observation', status: 'final', code: { text }, subject });

  observations = [await insertResource(db, pulse('Pulse 1'), patient.id), await insertResource(db, pulse('Pulse 2'), patient.id)];
  condition = await insertResource<Condition>(db, { resourceType: 'Condition', code: { text: 'Asthma' }, subject }, patient.id);
  medication = await insertResource<MedicationRequest>(
    db,
    { resourceType: 'MedicationRequest', status: 'active', intent: 'order', medicationCodeableConcept: { text: 'Metformin' }, subject },
    patient.id,
  );
  await insertResource(db, { ...pulse('Not mine'), subject: { reference: `Patient/${other.id}` } }, other.id);
});
afterAll(() => getPool().end());

const readPatient = (id: string) => patientRoute.GET(new Request(`${BASE}/Patient/${id}`), { params: Promise.resolve({ id }) });
const searchObservations = (query: string) => observationRoute.GET(new Request(`${BASE}/Observation${query}`));

/** Reads the body and checks it is itself valid FHIR R4, sent with the FHIR content type. */
async function fhirBody<T extends Resource>(response: Response): Promise<T> {
  expect(response.headers.get('content-type')).toBe('application/fhir+json; charset=utf-8');
  const body = (await response.json()) as T;
  expect(validateResource(body)).toEqual([]);
  return body;
}

async function expectOutcome(response: Response, status: number, code: string, text: RegExp) {
  expect(response.status).toBe(status);
  const outcome = await fhirBody<OperationOutcome>(response);
  expect(outcome.resourceType).toBe('OperationOutcome');
  expect(outcome.issue).toHaveLength(1);
  expect(outcome.issue[0]).toMatchObject({ severity: 'error', code, details: { text: expect.stringMatching(text) } });
}

describe('GET /fhir/Patient/:id', () => {
  test('returns the patient', async () => {
    const response = await readPatient(patient.id);
    expect(response.status).toBe(200);
    expect(await fhirBody(response)).toEqual(patient);
  });

  test.each([UNKNOWN_ID, 'not-a-uuid'])('unknown id %s gives 404', async (id) => {
    await expectOutcome(await readPatient(id), 404, 'not-found', /Patient\/.* was not found/);
  });

  test('the id of a different resource type gives 404', async () => {
    await expectOutcome(await readPatient(condition.id), 404, 'not-found', /was not found/);
  });
});

describe('search by patient', () => {
  test('returns a searchset Bundle with only the matching resources', async () => {
    const response = await searchObservations(`?patient=${patient.id}`);

    expect(response.status).toBe(200);
    expect(await fhirBody<Bundle>(response)).toEqual({
      resourceType: 'Bundle',
      type: 'searchset',
      total: 2,
      link: [{ relation: 'self', url: `${BASE}/Observation?patient=${patient.id}` }],
      entry: observations.map((resource) => ({
        fullUrl: `${BASE}/Observation/${resource.id}`,
        resource,
        search: { mode: 'match' },
      })),
    });
  });

  test('links use the address the caller used', async () => {
    const request = new Request(`http://localhost:3000/fhir/Observation?patient=${patient.id}`, { headers: { host: '127.0.0.1:3000' } });
    const bundle = await fhirBody<Bundle>(await observationRoute.GET(request));

    expect(bundle.link?.[0]?.url).toBe(`${BASE}/Observation?patient=${patient.id}`);
    expect(bundle.entry?.[0]?.fullUrl).toBe(`${BASE}/Observation/${observations[0]!.id}`);
  });

  test('works for Condition and MedicationRequest', async () => {
    const conditions = await conditionRoute.GET(new Request(`${BASE}/Condition?patient=${patient.id}`));
    const medications = await medicationRoute.GET(new Request(`${BASE}/MedicationRequest?patient=${patient.id}`));

    expect((await fhirBody<Bundle>(conditions)).entry?.map((e) => e.resource)).toEqual([condition]);
    expect((await fhirBody<Bundle>(medications)).entry?.map((e) => e.resource)).toEqual([medication]);
  });

  test('also accepts patient=Patient/:id', async () => {
    const bundle = await fhirBody<Bundle>(await searchObservations(`?patient=Patient/${patient.id}`));
    expect(bundle.total).toBe(2);
  });

  test.each([UNKNOWN_ID, 'not-a-uuid'])('patient %s, who does not exist, gives an empty Bundle', async (id) => {
    const response = await searchObservations(`?patient=${id}`);
    expect(response.status).toBe(200);
    const bundle = await fhirBody<Bundle>(response);
    expect(bundle.total).toBe(0);
    expect(bundle).not.toHaveProperty('entry');
  });

  test.each(['', '?patient=', '?patient=%20'])('a missing patient (%j) gives 400', async (query) => {
    await expectOutcome(await searchObservations(query), 400, 'required', /"patient" is required/);
  });

  test('two patients at once gives 400', async () => {
    await expectOutcome(await searchObservations(`?patient=${patient.id}&patient=${UNKNOWN_ID}`), 400, 'invalid', /only one/);
  });

  test('a reference to something other than a patient gives 400', async () => {
    await expectOutcome(await searchObservations(`?patient=Group/${patient.id}`), 400, 'invalid', /must be a Patient id/);
  });

  test('an unsupported filter is ignored, but the Bundle says so', async () => {
    const bundle = await fhirBody<Bundle>(await searchObservations(`?patient=${patient.id}&code=8867-4`));

    expect(bundle.total).toBe(2);
    expect(bundle.link?.[0]?.url).toBe(`${BASE}/Observation?patient=${patient.id}`);
    const outcome = bundle.entry?.find((e) => e.search?.mode === 'outcome')?.resource as OperationOutcome;
    expect(outcome.issue[0]).toMatchObject({ severity: 'warning', code: 'not-supported', details: { text: expect.stringMatching(/"code"/) } });
  });
});

describe('everything else', () => {
  test('an unsupported resource type gives 404', async () => {
    await expectOutcome(unknownRoute.GET(new Request(`${BASE}/Encounter`)), 404, 'not-supported', /\/fhir\/Encounter/);
  });

  test.each([patientRoute, observationRoute, conditionRoute, medicationRoute])('writing gives 405', async (route) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const response = route[method]();
      expect(response.headers.get('allow')).toBe('GET');
      await expectOutcome(response, 405, 'not-supported', /read-only/);
    }
  });

  test('a database failure gives 500 without leaking details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const query = vi.spyOn(getPool(), 'query').mockImplementation(() => Promise.reject(new Error('secret: relation "resources"')));
    try {
      const responses = [await searchObservations(`?patient=${patient.id}`), await readPatient(patient.id)];
      for (const response of responses) {
        expect(await response.clone().text()).not.toContain('secret');
        await expectOutcome(response, 500, 'exception', /went wrong/);
      }
      expect(log).toHaveBeenCalledTimes(2);
    } finally {
      query.mockRestore();
      log.mockRestore();
    }
  });
});
