import type { Condition, MedicationRequest, Observation, Provenance } from '@medplum/fhirtypes';
import { describe, expect, test } from 'vitest';
import { FAKE_PATIENTS } from '../db/seed';
import { checkResource } from '@/lib/fhir/validate';

const subject = { reference: `Patient/${FAKE_PATIENTS[0]!.id}` };
const CLINICAL = 'http://terminology.hl7.org/CodeSystem/condition-clinical';

const observation: Observation = {
  resourceType: 'Observation',
  status: 'final',
  code: { coding: [{ system: 'http://loinc.org', code: '8867-4' }], text: 'Heart rate' },
  subject,
  valueQuantity: { value: 72, unit: '/min' },
};
const condition: Condition = { resourceType: 'Condition', subject, code: { text: 'Asthma' } };
const medication: MedicationRequest = {
  resourceType: 'MedicationRequest',
  status: 'active',
  intent: 'order',
  subject,
  medicationCodeableConcept: { text: 'Metformin' },
};
const provenance: Provenance = {
  resourceType: 'Provenance',
  target: [{ reference: 'Condition/1' }],
  recorded: '2026-12-30T10:00:00Z',
  agent: [{ who: { display: 'AI' } }, { who: { display: 'Test Reviewer' } }],
  entity: [{ role: 'source', what: { display: 'known asthma' } }],
};

/** "path: message" for every error, which is what a user would need to fix the problem. */
const errors = (resource: unknown) =>
  checkResource(resource)
    .filter((issue) => issue.severity === 'error')
    .map((issue) => `${issue.expression?.join()}: ${issue.details?.text}`);

const without = <T extends object>(resource: T, key: keyof T) => {
  const { [key]: _removed, ...rest } = resource;
  return rest;
};

describe('valid resources pass', () => {
  test.each([observation, condition, medication, provenance, ...FAKE_PATIENTS])('$resourceType', (resource) => {
    expect(checkResource(resource)).toEqual([]);
  });
});

describe('missing required fields', () => {
  test.each([
    [observation, 'status', 'Observation.status'],
    [observation, 'code', 'Observation.code'],
    [medication, 'status', 'MedicationRequest.status'],
    [medication, 'intent', 'MedicationRequest.intent'],
    [medication, 'medicationCodeableConcept', 'MedicationRequest.medication[x]'],
    [medication, 'subject', 'MedicationRequest.subject'],
    [condition, 'subject', 'Condition.subject'],
    [provenance, 'agent', 'Provenance.agent'],
  ])('%o without %s', (resource, field, path) => {
    expect(errors(without(resource, field as never))).toEqual([`${path}: Missing required property`]);
  });

  test('a condition must say what it is, although FHIR does not require it', () => {
    expect(errors(without(condition, 'code'))).toEqual(['Condition.code: A condition needs a name']);
  });

  test('every missing field is reported at once', () => {
    expect(errors(without(without(medication, 'status'), 'intent' as never))).toHaveLength(2);
  });
});

describe('values that are not allowed', () => {
  test('an unknown status lists the allowed ones', () => {
    expect(errors({ ...observation, status: 'banana' })).toEqual([
      'Observation.status: "banana" is not an allowed value. Use one of: registered, preliminary, final, amended, corrected, cancelled, entered-in-error, unknown',
    ]);
  });

  test('a missing field and a wrong status are reported together', () => {
    const issues = errors({ ...without(observation, 'code'), status: 'banana' });
    expect(issues).toHaveLength(2);
  });

  test('allowed values inside nested codes are found', () => {
    const withStatus = (code: string, system = CLINICAL) => ({ ...condition, clinicalStatus: { coding: [{ system, code }] } });

    expect(errors(withStatus('active'))).toEqual([]);
    // "remission" sits below "inactive" in the official list
    expect(errors(withStatus('remission'))).toEqual([]);
    expect(errors(withStatus('banana'))[0]).toMatch(/^Condition\.clinicalStatus: "banana" is not an allowed value/);
    expect(errors(withStatus('active', 'http://example.org/other'))[0]).toMatch(/is not an allowed value/);
  });

  test('a text-only value is refused where FHIR requires a listed code', () => {
    expect(errors({ ...condition, clinicalStatus: { text: 'active' } })[0]).toMatch(/^Condition\.clinicalStatus: .*needs a code/);
  });

  test('a wrong value deep inside a component is found, with its position', () => {
    const component = (comparator: string) => ({ code: { text: 'x' }, valueQuantity: { value: 1, comparator } });
    expect(errors({ ...observation, component: [component('<'), component('~')] })[0]).toMatch(
      /^Observation\.component\[1\]\.valueQuantity\.comparator: "~" is not/,
    );
  });
});

describe('wrong shape', () => {
  test('R5 fields are refused', () => {
    const r5 = { ...without(medication, 'medicationCodeableConcept'), medication: { concept: { text: 'Metformin' } } };
    expect(errors(r5)).toContain('MedicationRequest.medication: Invalid additional property "medication"');
    expect(errors({ ...condition, participant: [{ actor: subject }] })[0]).toMatch(/participant/);
  });

  test('text where a number belongs is refused', () => {
    expect(errors({ ...observation, valueQuantity: { value: '72' } })[0]).toMatch(/expected number/);
  });

  test('two values at once are refused', () => {
    expect(errors({ ...observation, valueString: 'fast' })[0]).toMatch(/Conflicting choice/);
  });

  test('a link to the wrong kind of resource is refused', () => {
    expect(errors({ ...condition, subject: { reference: 'Medication/1' } })[0]).toMatch(/Invalid reference/);
  });

  test('blank text does not count as filled in', () => {
    expect(errors({ ...condition, code: { text: '  ' } })).toEqual(['Condition.code.text: String must contain non-whitespace content']);
    expect(errors({ ...condition, code: { text: '' } })).toEqual(['Condition.code.text: Text must not be empty']);
    expect(errors({ ...observation, component: [{ code: { text: '' } }] })).toEqual(['Observation.component[0].code.text: Text must not be empty']);
  });

  test.each(
    [undefined, null, 'text', 42, [], {}, { resourceType: 'Banana' }, { resourceType: 'Procedure', status: 'completed', subject }].map(
      (input) => ({ input }),
    ),
  )(
    'input that is not a v1 resource is refused without crashing: $input',
    ({ input }) => {
      expect(errors(input)[0]).toMatch(/resourceType must be one of: Patient, Condition, Observation, MedicationRequest, Provenance/);
    },
  );
});
