import type {
  CodeableConcept, Condition, Dosage, MedicationRequest, Observation, ObservationComponent, OperationOutcomeIssue, Quantity,
} from '@medplum/fhirtypes';
import type { ConditionFact, Facts, MedicationFact, ObservationFact } from '@/lib/ai/facts';
import { findQuote, hasNumber, hasText, type Quote } from '@/lib/ai/quotes';
import type { Code, LookupResult } from '@/lib/terminology/service';
import { checkResource } from './validate';

/** Notes never state these FHIR fields clearly, so they stay empty until the user picks a value. */
export type DraftResource =
  | Condition
  | (Omit<Observation, 'status'> & Partial<Pick<Observation, 'status'>>)
  | (Omit<MedicationRequest, 'status' | 'intent'> & Partial<Pick<MedicationRequest, 'status' | 'intent'>>);

/** Something the user should look at. Unlike an issue, a flag does not block saving. */
export interface Flag {
  field: string;
  message: string;
}

export interface Draft {
  id: string;
  resource: DraftResource;
  source: Quote;
  flags: Flag[];
  /** Similar codes the user may pick from. */
  codeChoices: { field: string; choices: Code[] }[];
  /** FHIR errors. These block saving. */
  issues: OperationOutcomeIssue[];
}

export interface NotSaved {
  name: string;
  source: Quote | undefined;
  reason: string;
}

export interface Lookups {
  drug: (name: string) => Promise<LookupResult>;
  test: (name: string) => Promise<LookupResult>;
}

type Built = Pick<Draft, 'resource' | 'flags' | 'codeChoices'>;
type Notes = Pick<Built, 'flags' | 'codeChoices'>;

const BLOOD_PRESSURE_PANEL = 'Blood pressure panel with all children optional';

/**
 * Turns the AI's facts into FHIR drafts. Every number, unit and dose detail must appear in the
 * quoted text: anything the AI added is removed and flagged.
 */
export async function buildDrafts(note: string, patientId: string, facts: Facts, lookups: Lookups) {
  const drafts: Draft[] = [];
  const notSaved: NotSaved[] = [];
  const subject = { reference: `Patient/${patientId}` };

  async function add<F extends { quote: string; name: string; assertion: string }>(
    list: F[],
    negatedReason: string,
    build: (fact: F, quote: string) => Built | Promise<Built>,
  ) {
    for (const fact of list) {
      const source = findQuote(note, fact.quote);
      const reason = !source
        ? "The AI's quote is not in the note, so this was not used"
        : fact.assertion === 'negated'
          ? negatedReason
          : fact.assertion === 'family_history'
            ? 'This is about a family member'
            : undefined;
      if (!source || reason) {
        notSaved.push({ name: fact.name, source, reason: reason! });
        continue;
      }
      const built = await build(fact, source.text);
      drafts.push({ id: `draft-${drafts.length + 1}`, source, ...built, issues: checkResource(built.resource) });
    }
  }

  // One at a time, which also keeps us far below the lookup services' rate limits.
  await add(facts.conditions, 'The note says the patient does not have this', (fact) => buildCondition(fact, subject));
  await add(facts.observations, 'The note says this was not found or not done', (fact, quote) => buildObservation(fact, quote, subject, lookups));
  await add(facts.medications, 'The note says the patient does not take this', (fact, quote) => buildMedication(fact, quote, subject, lookups));
  return { drafts, notSaved };
}

function buildCondition(fact: ConditionFact, subject: Condition['subject']): Built {
  const flags: Flag[] = [{ field: 'code', message: 'Needs review: SNOMED lookup is off, so this is text only, without a code' }];
  const resource: Condition = { resourceType: 'Condition', subject, code: { text: fact.name } };

  if (fact.clinicalStatus) {
    resource.clinicalStatus = {
      coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-clinical', code: fact.clinicalStatus }],
    };
  } else {
    flags.push({ field: 'clinicalStatus', message: 'The note does not say if this is active or resolved' });
  }
  if (fact.assertion === 'uncertain') {
    resource.verificationStatus = {
      coding: [{ system: 'http://terminology.hl7.org/CodeSystem/condition-ver-status', code: 'unconfirmed' }],
    };
    flags.push({ field: 'verificationStatus', message: 'The note is not sure about this, so it is marked "unconfirmed"' });
  }
  return { resource, flags, codeChoices: [] };
}

async function buildObservation(fact: ObservationFact, quote: string, subject: Observation['subject'], lookups: Lookups): Promise<Built> {
  const notes: Notes = { flags: [], codeChoices: [] };
  const isBloodPressure = [/systolic/i, /diastolic/i].every((name) => fact.parts.some((part) => name.test(part.name)));

  const code = await codedText(fact.name, 'code', isBloodPressure ? BLOOD_PRESSURE_PANEL : fact.name, lookups.test, notes);
  const resource: DraftResource = { resourceType: 'Observation', code, subject };

  if (fact.parts.length > 0) {
    resource.component = [];
    for (const [i, part] of fact.parts.entries()) {
      const component: ObservationComponent = { code: await codedText(part.name, `component[${i}].code`, part.name, lookups.test, notes) };
      const quantity = quotedQuantity(part, quote, `component[${i}].valueQuantity`, notes.flags);
      if (quantity) component.valueQuantity = quantity;
      resource.component.push(component);
    }
  } else {
    const quantity = quotedQuantity(fact, quote, 'valueQuantity', notes.flags);
    if (quantity) resource.valueQuantity = quantity;
    else if (fact.valueText && hasText(quote, fact.valueText)) resource.valueString = fact.valueText;
    else if (fact.value === null) notes.flags.push({ field: 'value', message: 'No clear result was found in the quote' });
  }
  if (fact.assertion === 'uncertain') notes.flags.push({ field: 'value', message: 'The note is not sure about this result' });
  notes.flags.push({ field: 'effectiveDateTime', message: 'No date is filled in. Add it if you know when this was measured' });
  return { resource, ...notes };
}

async function buildMedication(fact: MedicationFact, quote: string, subject: MedicationRequest['subject'], lookups: Lookups): Promise<Built> {
  const notes: Notes = { flags: [], codeChoices: [] };
  const { flags } = notes;
  const medicationCodeableConcept = await codedText(fact.name, 'medicationCodeableConcept', fact.name, lookups.drug, notes);
  if (!hasText(quote, fact.name)) {
    flags.push({ field: 'medicationCodeableConcept', message: `The quote does not contain the name "${fact.name}". Check that it is the right drug` });
  }

  const quoted = (value: string | null, field: string): string | undefined => {
    if (!value) return undefined;
    if (hasText(quote, value)) return value;
    flags.push({ field, message: `The AI gave "${value}", but that is not in the quote. Left empty` });
    return undefined;
  };
  const text = quoted(fact.dosageText, 'dose');
  const frequency = quoted(fact.frequency, 'frequency');
  const route = quoted(fact.route, 'route');
  const dose = quotedQuantity({ value: fact.doseValue, unit: fact.doseUnit, comparator: null }, quote, 'dose', flags);

  const dosage: Dosage = {
    ...(text && { text }),
    ...(frequency && { timing: { code: { text: frequency } } }),
    ...(fact.asNeeded && { asNeededBoolean: true }),
    ...(route && { route: { text: route } }),
    ...(dose && { doseAndRate: [{ doseQuantity: dose }] }),
  };
  if (fact.doseValue === null) flags.push({ field: 'dose', message: 'The note gives no single clear dose' });
  if (!fact.frequency && !fact.asNeeded) flags.push({ field: 'frequency', message: 'The note does not say how often' });

  const intent = intentWarning(fact);
  if (intent) flags.push({ field: 'intent', message: intent });

  const resource: DraftResource = {
    resourceType: 'MedicationRequest',
    subject,
    medicationCodeableConcept,
    ...(Object.keys(dosage).length > 0 && { dosageInstruction: [dosage] }),
  };
  return { resource, ...notes };
}

/** A MedicationRequest is an order, and notes often mention drugs that nobody ordered. */
function intentWarning({ assertion, mention }: MedicationFact): string | undefined {
  if (assertion === 'uncertain') return 'The note only considers this drug. It may not be an order';
  if (mention === 'already_taking') return 'The note says the patient takes this, not that it was ordered. FHIR has a better type for that (MedicationStatement), which v1 does not support';
  if (mention === 'stopped') return 'The note says this was stopped or put on hold';
  if (mention === 'unclear') return 'It is not clear if this was ordered';
  return undefined;
}

/** Text plus a code, but only a code the lookup service gave for this exact name. */
async function codedText(
  text: string,
  field: string,
  lookupName: string,
  lookup: (name: string) => Promise<LookupResult>,
  notes: Notes,
): Promise<CodeableConcept> {
  const { match, choices, failed } = await lookup(lookupName);
  if (match) return { text, coding: [{ ...match }] };
  if (choices.length > 0) notes.codeChoices.push({ field, choices });
  const message = failed
    ? 'Needs review: the code service could not be reached, so this has no code'
    : `Needs review: no code has exactly the name "${text}"`;
  notes.flags.push({ field, message });
  return { text };
}

function quotedQuantity(
  { value, unit, comparator }: { value: number | null; unit: string | null; comparator: Quantity['comparator'] | null },
  quote: string,
  field: string,
  flags: Flag[],
): Quantity | undefined {
  if (value === null) return undefined;
  if (!hasNumber(quote, value)) {
    flags.push({ field: `${field}.value`, message: `The AI gave ${value}, but that number is not in the quote. Left empty` });
    return undefined;
  }
  const quantity: Quantity = { value };

  if (comparator) quantity.comparator = comparator;
  if (Boolean(comparator) !== /[<>≤≥]/.test(quote)) {
    flags.push({ field: `${field}.comparator`, message: 'Check if this is an exact number or a limit such as "<" or ">"' });
  }

  if (unit && hasText(quote, unit)) quantity.unit = unit;
  else flags.push({ field: `${field}.unit`, message: unit ? `The AI gave the unit "${unit}", but that is not in the quote. Left empty` : 'The note gives no unit' });
  return quantity;
}
