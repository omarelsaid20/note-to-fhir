import type { Condition, MedicationRequest, Observation } from '@medplum/fhirtypes';
import { describe, expect, test, vi } from 'vitest';
import type { ConditionFact, Facts, MedicationFact, ObservationFact } from '@/lib/ai/facts';
import { buildDrafts, type Lookups } from '@/lib/fhir/drafts';
import type { LookupResult } from '@/lib/terminology/service';

const PATIENT = '00000000-0000-4000-8000-000000000001';
const found = (system: string, code: string, display: string): LookupResult => ({ match: { system, code, display }, choices: [] });
const LOINC = 'http://loinc.org';
const RXNORM = 'http://www.nlm.nih.gov/research/umls/rxnorm';

const lookups: Lookups = {
  drug: vi.fn(async (name) => (name === 'metformin' ? found(RXNORM, '6809', 'metformin') : { choices: [{ system: RXNORM, code: '1', display: 'similar' }] })),
  test: vi.fn(async (name): Promise<LookupResult> => {
    const codes: Record<string, string> = {
      'Heart rate': '8867-4',
      'Systolic blood pressure': '8480-6',
      'Diastolic blood pressure': '8462-4',
      'Blood pressure panel with all children optional': '85354-9',
    };
    return codes[name] ? found(LOINC, codes[name], name) : { choices: [] };
  }),
};

const conditionFact = (f: Partial<ConditionFact>): ConditionFact => ({ quote: '', name: '', assertion: 'present', clinicalStatus: null, ...f });
const observationFact = (f: Partial<ObservationFact>): ObservationFact => ({
  quote: '', name: '', assertion: 'present', value: null, comparator: null, unit: null, valueText: null, parts: [], ...f,
});
const medicationFact = (f: Partial<MedicationFact>): MedicationFact => ({
  quote: '', name: '', assertion: 'present', mention: 'prescribed', dosageText: null, doseValue: null, doseUnit: null, route: null, frequency: null, asNeeded: false, ...f,
});

const build = (note: string, facts: Partial<Facts>, use = lookups) =>
  buildDrafts(note, PATIENT, { conditions: [], observations: [], medications: [], ...facts }, use);

/** Builds one draft from one fact whose quote is the whole note. */
async function one(kind: keyof Facts, fact: object, use = lookups) {
  const { quote } = fact as { quote: string };
  const { drafts } = await build(quote, { [kind]: [fact] }, use);
  expect(drafts).toHaveLength(1);
  const draft = drafts[0]!;
  return { ...draft, flagged: draft.flags.map((f) => f.field), problems: draft.issues.map((i) => i.expression?.[0]) };
}

describe('what is not a patient fact', () => {
  test('negation and family history never become resources, but are listed', async () => {
    const note = 'No chest pain. Mother had breast cancer. Not taking aspirin.';
    const { drafts, notSaved } = await build(note, {
      conditions: [
        conditionFact({ quote: 'No chest pain', name: 'chest pain', assertion: 'negated' }),
        conditionFact({ quote: 'Mother had breast cancer', name: 'breast cancer', assertion: 'family_history' }),
      ],
      medications: [medicationFact({ quote: 'Not taking aspirin', name: 'aspirin', assertion: 'negated' })],
    });

    expect(drafts).toEqual([]);
    expect(notSaved.map((n) => [n.name, n.reason])).toEqual([
      ['chest pain', 'The note says the patient does not have this'],
      ['breast cancer', 'This is about a family member'],
      ['aspirin', 'The note says the patient does not take this'],
    ]);
    expect(notSaved[0]?.source).toEqual({ text: 'No chest pain', start: 0, end: 13 });
  });

  test('a fact whose quote is not in the note is not used', async () => {
    const { drafts, notSaved } = await build('Patient has asthma.', { conditions: [conditionFact({ quote: 'has diabetes', name: 'diabetes' })] });
    expect(drafts).toEqual([]);
    expect(notSaved[0]?.reason).toMatch(/not in the note/);
  });
});

describe('Condition', () => {
  test('stays text only and is marked for review, because SNOMED is off', async () => {
    const draft = await one('conditions', conditionFact({ quote: 'Known asthma', name: 'asthma' }));
    expect(draft.resource).toEqual({ resourceType: 'Condition', subject: { reference: `Patient/${PATIENT}` }, code: { text: 'asthma' } });
    expect(draft.problems).toEqual([]);
    expect(draft.flagged).toEqual(['code', 'clinicalStatus']);
    expect(draft.source).toEqual({ text: 'Known asthma', start: 0, end: 12 });
  });

  test('an unsure diagnosis is saved as unconfirmed, not as fact', async () => {
    const draft = await one('conditions', conditionFact({ quote: 'Possible pneumonia', name: 'pneumonia', assertion: 'uncertain' }));
    expect((draft.resource as Condition).verificationStatus?.coding?.[0]?.code).toBe('unconfirmed');
    expect(draft.problems).toEqual([]);
    expect(draft.flagged).toContain('verificationStatus');
  });

  test('a status written in the note is used', async () => {
    const draft = await one('conditions', conditionFact({ quote: 'Gout, resolved', name: 'gout', clinicalStatus: 'resolved' }));
    expect((draft.resource as Condition).clinicalStatus?.coding?.[0]?.code).toBe('resolved');
    expect(draft.problems).toEqual([]);
  });
});

describe('Observation', () => {
  test('has value, unit and code, and still needs a status from the user', async () => {
    const draft = await one('observations', observationFact({ quote: 'HR 72 bpm', name: 'Heart rate', value: 72, unit: 'bpm' }));
    expect(draft.resource).toEqual({
      resourceType: 'Observation',
      subject: { reference: `Patient/${PATIENT}` },
      code: { text: 'Heart rate', coding: [{ system: LOINC, code: '8867-4', display: 'Heart rate' }] },
      valueQuantity: { value: 72, unit: 'bpm' },
    });
    expect(draft.problems).toEqual(['Observation.status']);
    expect(draft.flagged).toEqual(['effectiveDateTime']);
  });

  test('a missing unit stays empty and is flagged', async () => {
    const draft = await one('observations', observationFact({ quote: 'Heart rate 72', name: 'Heart rate', value: 72 }));
    expect((draft.resource as Observation).valueQuantity).toEqual({ value: 72 });
    expect(draft.flagged).toContain('valueQuantity.unit');
  });

  test('a unit or number the AI added is removed and flagged', async () => {
    const unit = await one('observations', observationFact({ quote: 'Glucose 110', name: 'Glucose', value: 110, unit: 'mg/dL' }));
    expect((unit.resource as Observation).valueQuantity).toEqual({ value: 110 });
    expect(unit.flagged).toContain('valueQuantity.unit');

    const value = await one('observations', observationFact({ quote: 'Heart rate normal', name: 'Heart rate', value: 72 }));
    expect(value.resource).not.toHaveProperty('valueQuantity');
    expect(value.flagged).toContain('valueQuantity.value');
  });

  test('"<0.01" keeps the "<", and a "<" the AI missed is flagged', async () => {
    const kept = await one('observations', observationFact({ quote: 'Troponin <0.01 ng/mL', name: 'Troponin', value: 0.01, comparator: '<', unit: 'ng/mL' }));
    expect((kept.resource as Observation).valueQuantity).toEqual({ value: 0.01, comparator: '<', unit: 'ng/mL' });
    expect(kept.flagged).not.toContain('valueQuantity.comparator');

    const missed = await one('observations', observationFact({ quote: 'Troponin <0.01 ng/mL', name: 'Troponin', value: 0.01, unit: 'ng/mL' }));
    expect(missed.flagged).toContain('valueQuantity.comparator');
  });

  test('a text result is kept as text', async () => {
    const draft = await one('observations', observationFact({ quote: 'Strep test positive', name: 'Strep test', valueText: 'positive' }));
    expect((draft.resource as Observation).valueString).toBe('positive');
  });

  test('blood pressure is one Observation with two parts', async () => {
    const draft = await one('observations', observationFact({
      quote: 'BP 140/90', name: 'Blood pressure',
      parts: [
        { name: 'Systolic blood pressure', value: 140, comparator: null, unit: null },
        { name: 'Diastolic blood pressure', value: 90, comparator: null, unit: null },
      ],
    }));
    const observation = draft.resource as Observation;
    expect(observation.code).toEqual({ text: 'Blood pressure', coding: [{ system: LOINC, code: '85354-9', display: 'Blood pressure panel with all children optional' }] });
    expect(observation.component?.map((c) => [c.code.coding?.[0]?.code, c.valueQuantity])).toEqual([
      ['8480-6', { value: 140 }],
      ['8462-4', { value: 90 }],
    ]);
    expect(observation).not.toHaveProperty('valueQuantity');
    expect(draft.flagged).toEqual(expect.arrayContaining(['component[0].valueQuantity.unit', 'component[1].valueQuantity.unit']));
    expect(draft.problems).toEqual(['Observation.status']);
  });

  test('no value at all is flagged', async () => {
    const draft = await one('observations', observationFact({ quote: 'ECG done', name: 'ECG' }));
    expect(draft.flagged).toContain('value');
  });
});

describe('MedicationRequest', () => {
  const full = medicationFact({
    quote: 'Start metformin 500 mg PO twice daily', name: 'metformin', dosageText: '500 mg PO twice daily',
    doseValue: 500, doseUnit: 'mg', route: 'PO', frequency: 'twice daily',
  });

  test('has the dose, and needs status and intent from the user', async () => {
    const draft = await one('medications', full);
    expect(draft.resource).toEqual({
      resourceType: 'MedicationRequest',
      subject: { reference: `Patient/${PATIENT}` },
      medicationCodeableConcept: { text: 'metformin', coding: [{ system: RXNORM, code: '6809', display: 'metformin' }] },
      dosageInstruction: [{
        text: '500 mg PO twice daily',
        timing: { code: { text: 'twice daily' } },
        route: { text: 'PO' },
        doseAndRate: [{ doseQuantity: { value: 500, unit: 'mg' } }],
      }],
    });
    expect(draft.problems).toEqual(['MedicationRequest.status', 'MedicationRequest.intent']);
    expect(draft.flags).toEqual([]);
  });

  test('unclear doses stay empty and are flagged', async () => {
    const range = await one('medications', medicationFact({ quote: 'metformin 1-2 tablets', name: 'metformin', dosageText: '1-2 tablets' }));
    expect((range.resource as MedicationRequest).dosageInstruction).toEqual([{ text: '1-2 tablets' }]);
    expect(range.flagged).toEqual(['dose', 'frequency']);

    const noUnit = await one('medications', medicationFact({ quote: 'metformin 500 daily', name: 'metformin', dosageText: '500 daily', doseValue: 500, doseUnit: 'mg', frequency: 'daily' }));
    expect((noUnit.resource as MedicationRequest).dosageInstruction?.[0]?.doseAndRate).toEqual([{ doseQuantity: { value: 500 } }]);
    expect(noUnit.flagged).toEqual(['dose.unit']);

    const none = await one('medications', medicationFact({ quote: 'on metformin', name: 'metformin' }));
    expect(none.resource).not.toHaveProperty('dosageInstruction');
    expect(none.flagged).toEqual(['dose', 'frequency']);
  });

  test('"as needed" is kept', async () => {
    const draft = await one('medications', medicationFact({ quote: 'metformin PRN', name: 'metformin', dosageText: 'PRN', asNeeded: true }));
    expect((draft.resource as MedicationRequest).dosageInstruction?.[0]?.asNeededBoolean).toBe(true);
  });

  test.each([
    [{ mention: 'already_taking' as const }, /MedicationStatement/],
    [{ mention: 'stopped' as const }, /stopped/],
    [{ mention: 'unclear' as const }, /not clear/],
    [{ assertion: 'uncertain' as const }, /only considers/],
  ])('%o is flagged, because it may not be an order', async (change, message) => {
    const draft = await one('medications', { ...full, ...change });
    expect(draft.flags).toEqual([{ field: 'intent', message: expect.stringMatching(message) }]);
  });

  test('a drug without an exact match gets choices, not a code', async () => {
    const draft = await one('medications', { ...full, quote: 'Start metformn 500 mg PO twice daily', name: 'metformn' });
    expect((draft.resource as MedicationRequest).medicationCodeableConcept).toEqual({ text: 'metformn' });
    expect(draft.codeChoices).toEqual([{ field: 'medicationCodeableConcept', choices: [{ system: RXNORM, code: '1', display: 'similar' }] }]);
    expect(draft.flagged).toEqual(['medicationCodeableConcept']);
  });

  test('a name the AI changed is flagged', async () => {
    const draft = await one('medications', { ...full, quote: 'Start MTF 500 mg PO twice daily' });
    expect(draft.flags).toEqual([{ field: 'medicationCodeableConcept', message: expect.stringMatching(/does not contain the name "metformin"/) }]);
  });
});

test('a lookup service that is down leaves the text and says so', async () => {
  const down = async (): Promise<LookupResult> => ({ choices: [], failed: true });
  const draft = await one('observations', observationFact({ quote: 'HR 72 bpm', name: 'Heart rate', value: 72, unit: 'bpm' }), { drug: down, test: down });
  expect((draft.resource as Observation).code).toEqual({ text: 'Heart rate' });
  expect(draft.flags[0]).toEqual({ field: 'code', message: expect.stringMatching(/could not be reached/) });
});
