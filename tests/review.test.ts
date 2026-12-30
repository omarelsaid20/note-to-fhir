import type { Condition, Observation } from '@medplum/fhirtypes';
import { describe, expect, test } from 'vitest';
import { getAllowedCodes } from '@/lib/fhir/definitions';
import type { Draft } from '@/lib/fhir/drafts';
import { splitNote } from '@/lib/review/highlight';
import { CONDITION_CLINICAL, CONDITION_VERIFICATION, MEDICATION_INTENT, MEDICATION_STATUS, OBSERVATION_STATUS } from '@/lib/review/options';
import { getAt, setAt } from '@/lib/review/paths';
import { canApprove, reduce, type ReviewItem, startReview } from '@/lib/review/state';

describe('splitNote', () => {
  test('splits the note at every quote, including overlapping ones', () => {
    expect(
      splitNote('BP 140/90, HR 72', [
        { id: 'a', start: 0, end: 9 },
        { id: 'b', start: 3, end: 9 },
        { id: 'c', start: 11, end: 16 },
      ]),
    ).toEqual([
      { text: 'BP ', ids: ['a'] },
      { text: '140/90', ids: ['a', 'b'] },
      { text: ', ', ids: [] },
      { text: 'HR 72', ids: ['c'] },
    ]);
  });
  test('a note without quotes is one piece', () => {
    expect(splitNote('Nothing', [])).toEqual([{ text: 'Nothing', ids: [] }]);
  });
});

describe('getAt and setAt', () => {
  const original = { a: { b: 1 }, list: [{ x: 1 }, { x: 2 }] };

  test('reads and changes nested fields without touching the original', () => {
    expect(getAt(original, 'list[1].x')).toBe(2);
    expect(getAt(original, 'nope[3].x')).toBeUndefined();
    expect(setAt(original, 'list[1].x', 5)).toEqual({ a: { b: 1 }, list: [{ x: 1 }, { x: 5 }] });
    expect(original.list[1]!.x).toBe(2);
  });
  test('creates missing objects and lists', () => {
    expect(setAt({}, 'dosageInstruction[0].doseAndRate[0].doseQuantity.value', 5)).toEqual({
      dosageInstruction: [{ doseAndRate: [{ doseQuantity: { value: 5 } }] }],
    });
  });
  test('clearing a field also removes the empty containers FHIR does not allow', () => {
    const dose = setAt({ status: 'active' }, 'dosageInstruction[0].doseAndRate[0].doseQuantity.value', 5);
    expect(setAt(dose, 'dosageInstruction[0].doseAndRate[0].doseQuantity.value', undefined)).toEqual({ status: 'active' });
    expect(setAt(original, 'a.b', undefined)).toEqual({ list: original.list });
    expect(setAt({ keep: 1 }, 'x.y.z', undefined)).toEqual({ keep: 1 });
  });
});

test.each([
  ['observation-status', OBSERVATION_STATUS],
  ['medicationrequest-status', MEDICATION_STATUS],
  ['medicationrequest-intent', MEDICATION_INTENT],
  ['condition-clinical', CONDITION_CLINICAL],
  ['condition-ver-status', CONDITION_VERIFICATION],
])('the %s dropdown has exactly the codes FHIR R4 allows', (valueSet, options) => {
  const allowed = getAllowedCodes(`http://hl7.org/fhir/ValueSet/${valueSet}`)!.map((a) => a.code);
  expect(options.map((o) => o.value).sort()).toEqual(allowed.sort());
});

describe('review state', () => {
  const error = { severity: 'error' as const, code: 'structure' as const, expression: ['Observation.status'] };
  const draft = (id: string, change: Partial<Draft> = {}): Draft => ({
    id,
    resource: { resourceType: 'Observation', subject: {}, code: { text: 'HR' } },
    source: { text: 'HR 72', start: 0, end: 5 },
    flags: [{ field: 'effectiveDateTime', message: 'no date' }, { field: 'valueQuantity.unit', message: 'no unit' }],
    codeChoices: [],
    issues: [error],
    ...change,
  });
  const only = (items: ReviewItem[]) => items[0]!;
  const start = (change?: Partial<Draft>) => startReview([draft('a', change)]);

  test('an item with FHIR errors cannot be approved', () => {
    const items = reduce(start(), { type: 'decide', id: 'a', decision: 'approved' });
    expect(only(items).decision).toBe('pending');
    expect(canApprove(only(items))).toBe(false);
  });

  test('a valid item can be approved, rejected and reopened', () => {
    let items = start({ issues: [] });
    for (const decision of ['approved', 'rejected', 'pending'] as const) {
      items = reduce(items, { type: 'decide', id: 'a', decision });
      expect(only(items).decision).toBe(decision);
    }
  });

  test('an edit changes the resource, drops the flag it answers, and needs a new check before approval', () => {
    const items = reduce(start({ issues: [] }), { type: 'edit', id: 'a', changes: [['valueQuantity.unit', 'bpm']], answers: ['valueQuantity.unit'] });
    expect((only(items).draft.resource as Observation).valueQuantity).toEqual({ unit: 'bpm' });
    expect(only(items).draft.flags.map((f) => f.field)).toEqual(['effectiveDateTime']);
    expect(only(items)).toMatchObject({ edited: true, checking: true });
    expect(canApprove(only(items))).toBe(false);
  });

  test('editing an approved item takes the approval back', () => {
    const approved = reduce(start({ issues: [] }), { type: 'decide', id: 'a', decision: 'approved' });
    expect(only(reduce(approved, { type: 'edit', id: 'a', changes: [['status', 'final']], answers: [] })).decision).toBe('pending');
  });

  test('a check result for an older edit is ignored', () => {
    const first = reduce(start(), { type: 'edit', id: 'a', changes: [['status', 'final']], answers: [] });
    const second = reduce(first, { type: 'edit', id: 'a', changes: [['status', undefined]], answers: [] });

    const stale = reduce(second, { type: 'checked', id: 'a', resource: only(first).draft.resource, issues: [] });
    expect(only(stale).checking).toBe(true);

    const fresh = reduce(second, { type: 'checked', id: 'a', resource: only(second).draft.resource, issues: [error] });
    expect(only(fresh)).toMatchObject({ checking: false, draft: { issues: [error] } });
  });

  test('an approved item that fails a later check goes back to pending', () => {
    const approved = reduce(start({ issues: [] }), { type: 'decide', id: 'a', decision: 'approved' });
    const after = reduce(approved, { type: 'checked', id: 'a', resource: only(approved).draft.resource, issues: [error] });
    expect(only(after).decision).toBe('pending');
  });

  test('renaming removes the old code, because it belongs to the old name', () => {
    const coded = { resourceType: 'Observation' as const, code: { text: 'HR', coding: [{ code: '8867-4' }] } };
    const items = reduce(start({ resource: coded, flags: [] }), { type: 'rename', id: 'a', field: 'code', name: 'Pulse' });
    expect(only(items).draft.resource).toEqual({ resourceType: 'Observation', code: { text: 'Pulse' } });
    expect(only(items).draft.flags).toEqual([{ field: 'code', message: expect.stringMatching(/code was removed/) }]);
  });

  test('renaming a condition, which never had a code, adds no second flag', () => {
    const resource: Condition = { resourceType: 'Condition', subject: {}, code: { text: 'x' } };
    const flags = [{ field: 'code', message: 'text only' }];
    expect(only(reduce(start({ resource, flags }), { type: 'rename', id: 'a', field: 'code', name: 'y' })).draft.flags).toEqual(flags);
  });

  test('one status can be set for all observations that have none', () => {
    const items = startReview([draft('a'), draft('b', { resource: { resourceType: 'Observation', status: 'amended', code: {} } }), draft('c', { resource: { resourceType: 'Condition', subject: {} } })]);
    const after = reduce(items, { type: 'fill-status', status: 'final' });
    expect(after.map((i) => getAt(i.draft.resource, 'status'))).toEqual(['final', 'amended', undefined]);
    expect(after.map((i) => i.checking)).toEqual([true, false, false]);
  });

  test('saved items are locked', () => {
    const saved = reduce(start({ issues: [] }), { type: 'saved', saved: [{ id: 'a', reference: 'Observation/1' }] });
    expect(only(saved)).toMatchObject({ decision: 'saved', reference: 'Observation/1' });
    expect(reduce(saved, { type: 'decide', id: 'a', decision: 'rejected' })).toEqual(saved);
    expect(reduce(saved, { type: 'edit', id: 'a', changes: [['status', 'final']], answers: [] })).toEqual(saved);
  });
});
