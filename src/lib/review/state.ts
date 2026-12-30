import type { OperationOutcomeIssue } from '@medplum/fhirtypes';
import type { Draft, DraftResource } from '@/lib/fhir/drafts';
import type { Code } from '@/lib/terminology/service';
import { getAt, setAt } from './paths';

export type Decision = 'pending' | 'approved' | 'rejected';

export interface ReviewItem {
  draft: Draft;
  decision: Decision | 'saved';
  edited: boolean;
  /** An edit is waiting for its FHIR check. */
  checking: boolean;
  /** Set after saving, e.g. "Condition/123". */
  reference?: string;
}

export type Action =
  | { type: 'edit'; id: string; changes: [path: string, value: unknown][]; answers: string[] }
  | { type: 'rename'; id: string; field: string; name: string }
  | { type: 'choices'; id: string; field: string; choices: Code[]; message: string }
  | { type: 'fill-status'; status: string }
  | { type: 'checked'; id: string; resource: DraftResource; issues: OperationOutcomeIssue[] }
  | { type: 'decide'; id: string; decision: Decision }
  | { type: 'saved'; saved: { id: string; reference: string }[] };

export const startReview = (drafts: Draft[]): ReviewItem[] =>
  drafts.map((draft) => ({ draft, decision: 'pending', edited: false, checking: false }));

export const hasErrors = ({ draft }: ReviewItem) => draft.issues.some((issue) => issue.severity === 'error');
export const canApprove = (item: ReviewItem) => !item.checking && !hasErrors(item);

const takeBackIfInvalid = (item: ReviewItem): ReviewItem =>
  item.decision === 'approved' && hasErrors(item) ? { ...item, decision: 'pending' } : item;

/** Every edit takes back the approval and needs a new FHIR check. */
function edit(item: ReviewItem, changes: [string, unknown][], answers: string[]): ReviewItem {
  const resource = changes.reduce((current, [path, value]) => setAt(current, path, value), item.draft.resource);
  const flags = item.draft.flags.filter((flag) => !answers.includes(flag.field));
  return { ...item, draft: { ...item.draft, resource, flags }, decision: 'pending', edited: true, checking: true };
}

export function reduce(items: ReviewItem[], action: Action): ReviewItem[] {
  if (action.type === 'fill-status') {
    return items.map((item) => {
      const { resource } = item.draft;
      const isEmpty = resource.resourceType === 'Observation' && !resource.status && item.decision === 'pending';
      return isEmpty ? edit(item, [['status', action.status]], []) : item;
    });
  }
  if (action.type === 'saved') {
    const references = new Map(action.saved.map(({ id, reference }) => [id, reference]));
    return items.map((item) => (references.has(item.draft.id) ? { ...item, decision: 'saved', reference: references.get(item.draft.id)! } : item));
  }
  return items.map((item) => (item.draft.id === action.id && item.decision !== 'saved' ? reduceOne(item, action) : item));
}

function reduceOne(item: ReviewItem, action: Exclude<Action, { type: 'fill-status' | 'saved' }>): ReviewItem {
  const { draft } = item;
  switch (action.type) {
    case 'edit':
      return edit(item, action.changes, action.answers);

    case 'rename': {
      const { field } = action;
      const hadCode = getAt(draft.resource, `${field}.coding`) !== undefined;
      const renamed = edit(item, [[`${field}.text`, action.name || undefined], [`${field}.coding`, undefined]], hadCode ? [field] : []);
      if (!hadCode) return renamed;
      const flag = { field, message: 'Needs review: the name changed, so the old code was removed' };
      return { ...renamed, draft: { ...renamed.draft, flags: [...renamed.draft.flags, flag] } };
    }

    case 'choices': {
      const flags = draft.flags.filter((flag) => flag.field !== action.field);
      const codeChoices = draft.codeChoices.filter((c) => c.field !== action.field);
      if (action.choices.length > 0) codeChoices.push({ field: action.field, choices: action.choices });
      return { ...item, draft: { ...draft, codeChoices, flags: [...flags, { field: action.field, message: action.message }] } };
    }

    case 'checked':
      // The user may have typed more while this check was running.
      if (action.resource !== draft.resource) return item;
      return takeBackIfInvalid({ ...item, checking: false, draft: { ...draft, issues: action.issues } });

    case 'decide':
      if (action.decision === 'approved' && !canApprove(item)) return item;
      return { ...item, decision: action.decision };
  }
}
