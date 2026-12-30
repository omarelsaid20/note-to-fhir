import type { MedicationRequest, Observation } from '@medplum/fhirtypes';
import { describe, expect, test } from 'vitest';
import { TEST_NOTES } from '../evals/notes';
import { type ExpectedItem, score } from '../evals/score';
import { hasNumber, hasText } from '@/lib/ai/quotes';
import type { Draft, DraftResource, NotSaved } from '@/lib/fhir/drafts';

const draft = (resource: DraftResource, flags: string[] = []): Draft => ({
  id: 'x', resource, source: { text: '', start: 0, end: 0 }, flags: flags.map((field) => ({ field, message: '' })), codeChoices: [], issues: [],
});
const subject = {};
const condition = (text: string, more = {}) => draft({ resourceType: 'Condition', subject, code: { text }, ...more });
const observation = (text: string, more: Partial<Observation> = {}, flags: string[] = []) => draft({ resourceType: 'Observation', code: { text }, ...more }, flags);
const medication = (text: string, more: Partial<MedicationRequest> = {}, flags: string[] = []) =>
  draft({ resourceType: 'MedicationRequest', subject, medicationCodeableConcept: { text }, ...more }, flags);
const notUsed = (name: string, reason: string): NotSaved => ({ name, reason, source: undefined });

const asthma: ExpectedItem = { type: 'Condition', name: /asthma/i };
const weight: ExpectedItem = { type: 'Observation', name: /weight/i, value: 72, flagged: ['valueQuantity.unit'] };
const noFever: ExpectedItem = { type: 'not used', name: /fever/i, why: 'negated' };
const run = (expected: ExpectedItem[], drafts: Draft[], notSaved: NotSaved[] = []) => score(expected, { drafts, notSaved });

describe('score', () => {
  test('matching items are correct', () => {
    const drug: ExpectedItem = { type: 'MedicationRequest', name: /metformin/i, value: 500, unit: 'mg', route: 'PO', frequency: 'BID', asNeeded: true };
    const dosage = { doseAndRate: [{ doseQuantity: { value: 500, unit: 'mg' } }], route: { text: 'po' }, timing: { code: { text: 'BID' } }, asNeededBoolean: true };
    const result = run(
      [asthma, weight, noFever, drug],
      [medication('Metformin', { dosageInstruction: [dosage] }), condition('Asthma'), observation('Body weight', { valueQuantity: { value: 72 } }, ['valueQuantity.unit'])],
      [notUsed('Fever', 'The note says the patient does not have this')],
    );
    expect(result).toEqual({ correct: 4, missed: [], wrong: [] });
  });

  test('an expected item that is nowhere is missed', () => {
    expect(run([asthma, noFever], [])).toEqual({ correct: 0, missed: ['Condition asthma', 'not used fever'], wrong: [] });
  });

  test('an expected item that was put aside is missed, with the reason', () => {
    expect(run([asthma], [], [notUsed('Asthma', 'some reason')]).missed).toEqual(['Condition asthma (not used: some reason)']);
  });

  test('a different value, an invented unit and a missing warning are wrong', () => {
    const { correct, wrong } = run([weight], [observation('Weight', { valueQuantity: { value: 27, unit: 'kg' } })]);
    expect(correct).toBe(0);
    expect(wrong).toEqual(['Observation Weight: value is 27, expected 72; unit is kg, expected nothing; no warning about valueQuantity.unit']);
  });

  test('a longer frequency is not the same frequency', () => {
    const drug: ExpectedItem = { type: 'MedicationRequest', name: /x/, frequency: 'daily' };
    expect(run([drug], [medication('x', { dosageInstruction: [{ timing: { code: { text: 'twice daily' } } }] })]).wrong).toHaveLength(1);
  });

  test('blood pressure parts are compared too', () => {
    const bp: ExpectedItem = { type: 'Observation', name: /pressure/i, parts: [{ name: /systolic/i, value: 120, unit: 'mmHg' }, { name: /diastolic/i, value: 80, unit: 'mmHg' }] };
    const component = (text: string, value: number) => ({ code: { text }, valueQuantity: { value, unit: 'mmHg' } });
    const ok = observation('Blood pressure', { component: [component('Systolic', 120), component('Diastolic', 80)] });
    const swapped = observation('Blood pressure', { component: [component('Systolic', 80), component('Diastolic', 120)] });
    expect(run([bp], [ok]).correct).toBe(1);
    expect(run([bp], [swapped]).wrong[0]).toContain('Systolic value is 80, expected 120');
    expect(run([bp], [observation('Blood pressure')]).wrong).toHaveLength(1);
    expect(run([{ type: 'Observation', name: /pressure/i }], [ok]).wrong).toHaveLength(1);
  });

  test('an item nobody expected is wrong', () => {
    expect(run([asthma], [condition('Asthma'), condition('Lung cancer')]).wrong).toEqual(['Condition Lung cancer: not expected']);
    expect(run([asthma], [condition('Asthma'), condition('Asthma')]).wrong).toHaveLength(1);
  });

  test('a negated item that would be saved is wrong, and is counted once', () => {
    expect(run([noFever], [condition('Fever')])).toEqual({ correct: 0, missed: [], wrong: ['Condition Fever: should not be used (negated)'] });
  });

  test('negation and family history must not be mixed up', () => {
    expect(run([noFever], [], [notUsed('Fever', 'This is about a family member')]).wrong).toHaveLength(1);
  });

  test('extra items that are only listed as not used do no harm', () => {
    expect(run([], [], [notUsed('Rash', 'The note says the patient does not have this')])).toEqual({ correct: 0, missed: [], wrong: [] });
  });
});

describe('the test notes', () => {
  test('there are 10, with different ids', () => {
    expect(new Set(TEST_NOTES.map((n) => n.id)).size).toBe(10);
  });

  test.each(TEST_NOTES)('$id: every expected value is really written in the note', ({ note, expected }) => {
    for (const item of expected) {
      if (item.type === 'not used') continue;
      for (const { value, unit } of [item, ...(item.parts ?? [])]) {
        if (value !== undefined) expect(hasNumber(note, value), String(value)).toBe(true);
        if (typeof unit === 'string') expect(hasText(note, unit), unit).toBe(true);
      }
      for (const text of [item.route, item.frequency, item.text]) {
        if (typeof text === 'string') expect(hasText(note, text), text).toBe(true);
      }
    }
  });
});
