import type { Quantity } from '@medplum/fhirtypes';
import type { Draft, NotSaved } from '@/lib/fhir/drafts';

type Text = string | RegExp;

interface Amount {
  value?: number;
  unit?: Text;
  comparator?: Quantity['comparator'];
}

/** A resource we expect. Every field left out here must be empty in the result. */
export interface ExpectedResource extends Amount {
  type: 'Condition' | 'Observation' | 'MedicationRequest';
  name: RegExp;
  clinicalStatus?: string;
  verificationStatus?: string;
  text?: Text;
  route?: Text;
  frequency?: Text;
  asNeeded?: true;
  parts?: (Amount & { name: RegExp })[];
  /** Fields the reviewer must be warned about. "dose" also accepts a warning about "dose.value". */
  flagged?: string[];
}

/** Something the app must notice but never save, such as "no fever". */
interface ExpectedNotUsed {
  type: 'not used';
  name: RegExp;
  why: 'negated' | 'family';
}

export type ExpectedItem = ExpectedResource | ExpectedNotUsed;

export interface Score {
  correct: number;
  /** Expected, but not found. */
  missed: string[];
  /** Found with a different value, or not expected at all. */
  wrong: string[];
}

const describeItem = ({ type, name }: ExpectedItem) => `${type} ${name.source}`;

/** Compares what the app would show to the reviewer with what a careful reader expects. */
export function score(expected: ExpectedItem[], result: { drafts: Draft[]; notSaved: NotSaved[] }): Score {
  const drafts = result.drafts.map(summarize);
  const notSaved = [...result.notSaved];
  const total: Score = { correct: 0, missed: [], wrong: [] };

  const judge = (name: string, problems: string[]) => {
    if (problems.length === 0) total.correct += 1;
    else total.wrong.push(`${name}: ${problems.join('; ')}`);
  };

  for (const item of expected.filter((e) => e.type !== 'not used')) {
    const draft = take(drafts, (d) => d.type === item.type && item.name.test(d.name));
    if (draft) {
      judge(`${draft.type} ${draft.name}`, compare(item, draft));
      continue;
    }
    const aside = notSaved.find((n) => item.name.test(n.name));
    total.missed.push(describeItem(item) + (aside ? ` (not used: ${aside.reason})` : ''));
  }

  for (const item of expected.filter((e) => e.type === 'not used')) {
    const aside = take(notSaved, (n) => item.name.test(n.name));
    const draft = aside ? undefined : take(drafts, (d) => item.name.test(d.name));
    if (draft) judge(`${draft.type} ${draft.name}`, [`should not be used (${item.why})`]);
    else if (!aside) total.missed.push(describeItem(item));
    else judge(`not used ${aside.name}`, reasonOf(aside) === item.why ? [] : [`the reason is "${aside.reason}", expected ${item.why}`]);
  }

  for (const draft of drafts) judge(`${draft.type} ${draft.name}`, ['not expected']);
  return total;
}

function take<T>(list: T[], matches: (entry: T) => boolean): T | undefined {
  const index = list.findIndex(matches);
  return index < 0 ? undefined : list.splice(index, 1)[0];
}

const reasonOf = ({ reason }: NotSaved) => (reason.includes('family member') ? 'family' : reason.startsWith('The note says') ? 'negated' : 'other');

/** The fields of a draft that we compare, in one flat shape. */
function summarize({ resource, flags }: Draft) {
  const base = { type: resource.resourceType, flags: flags.map((flag) => flag.field) };
  const amount = (quantity: Quantity | undefined) => ({ value: quantity?.value, unit: quantity?.unit, comparator: quantity?.comparator });

  if (resource.resourceType === 'Condition') {
    return {
      ...base,
      name: resource.code?.text ?? '',
      fields: { clinicalStatus: resource.clinicalStatus?.coding?.[0]?.code, verificationStatus: resource.verificationStatus?.coding?.[0]?.code },
      parts: [],
    };
  }
  if (resource.resourceType === 'Observation') {
    return {
      ...base,
      name: resource.code.text ?? '',
      fields: { ...amount(resource.valueQuantity), text: resource.valueString },
      parts: (resource.component ?? []).map((part) => ({ name: part.code.text ?? '', fields: amount(part.valueQuantity) })),
    };
  }
  const dosage = resource.dosageInstruction?.[0];
  return {
    ...base,
    name: resource.medicationCodeableConcept?.text ?? '',
    fields: {
      ...amount(dosage?.doseAndRate?.[0]?.doseQuantity),
      route: dosage?.route?.text,
      frequency: dosage?.timing?.code?.text,
      asNeeded: dosage?.asNeededBoolean,
    },
    parts: [],
  };
}

type Fields = Record<string, string | number | boolean | undefined>;

function compare(item: ExpectedResource, draft: ReturnType<typeof summarize>): string[] {
  const { type: _type, name: _name, parts = [], flagged = [], ...fields } = item;
  const problems = compareFields(fields, draft.fields);

  for (const part of parts) {
    const { name, ...amount } = part;
    const found = draft.parts.find((p) => name.test(p.name));
    if (found) problems.push(...compareFields(amount, found.fields).map((problem) => `${found.name} ${problem}`));
    else problems.push(`${name.source} is missing`);
  }
  if (draft.parts.length > parts.length) problems.push('has more parts than expected');

  for (const field of flagged) {
    if (!draft.flags.some((flag) => flag === field || flag.startsWith(`${field}.`))) problems.push(`no warning about ${field}`);
  }
  return problems;
}

function compareFields(expected: Record<string, Text | number | boolean | undefined>, found: Fields): string[] {
  return [...new Set([...Object.keys(expected), ...Object.keys(found)])]
    .filter((key) => !same(expected[key], found[key]))
    .map((key) => `${key} is ${found[key] ?? 'empty'}, expected ${expected[key] ?? 'nothing'}`);
}

function same(expected: Text | number | boolean | undefined, found: Fields[string]): boolean {
  if (expected instanceof RegExp) return typeof found === 'string' && expected.test(found);
  if (typeof expected === 'string' && typeof found === 'string') return expected.toLowerCase() === found.toLowerCase();
  return expected === found;
}
