'use client';

import type { CodeableConcept, Coding, OperationOutcomeIssue } from '@medplum/fhirtypes';
import { type Dispatch, useEffect, useState } from 'react';
import { postJson } from '@/lib/review/client';
import {
  COMPARATOR, CONDITION_CLINICAL, CONDITION_VERIFICATION, MEDICATION_INTENT, MEDICATION_STATUS, OBSERVATION_STATUS, type Option,
} from '@/lib/review/options';
import { getAt } from '@/lib/review/paths';
import { type Action, canApprove, type ReviewItem } from '@/lib/review/state';
import type { LookupResult } from '@/lib/terminology/service';
import { DateField, NumberField, SelectField, TextField } from './fields';

interface Props {
  item: ReviewItem;
  active: boolean;
  dispatch: Dispatch<Action>;
  onActive: (id: string | undefined) => void;
}

const DOSE = 'dosageInstruction[0].doseAndRate[0].doseQuantity';
const CLINICAL_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-clinical';
const VERIFICATION_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-ver-status';
const DECISION_LABEL = { approved: 'Approved', rejected: 'Rejected', saved: 'Saved' };

export const nameField = (item: ReviewItem) => (item.draft.resource.resourceType === 'MedicationRequest' ? 'medicationCodeableConcept' : 'code');

export function DraftCard({ item, active, dispatch, onActive }: Props) {
  const { draft, decision } = item;
  const { id, resource } = draft;
  useFhirCheck(item, dispatch);

  const name = (getAt(resource, `${nameField(item)}.text`) as string | undefined) ?? 'No name';
  const decide = (next: 'pending' | 'approved' | 'rejected') => dispatch({ type: 'decide', id, decision: next });

  return (
    <article
      id={id}
      className="card"
      data-active={active || undefined}
      data-decision={decision}
      aria-label={name}
      onPointerEnter={() => onActive(id)}
      onPointerLeave={() => onActive(undefined)}
      onFocus={() => onActive(id)}
    >
      <header>
        <h3>{name}</h3>
        {decision !== 'pending' && <span className="decision">{DECISION_LABEL[decision]}</span>}
        {(decision === 'approved' || decision === 'rejected') && (
          <button type="button" onClick={() => decide('pending')}>
            {decision === 'approved' ? 'Edit' : 'Undo'}
          </button>
        )}
      </header>
      <blockquote>{draft.source.text}</blockquote>

      {decision === 'pending' && (
        <>
          <Fields item={item} dispatch={dispatch} />
          <details>
            <summary>FHIR JSON</summary>
            <pre>{JSON.stringify(resource, null, 2)}</pre>
          </details>
          <div className="actions">
            <button type="button" disabled={!canApprove(item)} onClick={() => decide('approved')}>
              Approve
            </button>
            <button type="button" onClick={() => decide('rejected')}>
              Reject
            </button>
            {item.checking && <span role="status">Checking</span>}
          </div>
        </>
      )}
    </article>
  );
}

/** Runs the FHIR check on the server shortly after the last edit. */
function useFhirCheck({ checking, draft: { id, resource } }: ReviewItem, dispatch: Dispatch<Action>) {
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(async () => {
      const result = await postJson<{ issues: OperationOutcomeIssue[] }>('/api/check', { resource });
      const issues: OperationOutcomeIssue[] = result.ok
        ? result.data.issues
        : [{ severity: 'error', code: 'exception', details: { text: `The FHIR check could not run. ${result.error}` } }];
      dispatch({ type: 'checked', id, resource, issues });
    }, 300);
    return () => clearTimeout(timer);
  }, [checking, id, resource, dispatch]);
}

function Fields({ item, dispatch }: { item: ReviewItem; dispatch: Dispatch<Action> }) {
  const { id, resource, flags, issues } = item.draft;
  const { resourceType } = resource;
  const shownIssues = new Set<OperationOutcomeIssue>();

  const text = (path: string) => getAt(resource, path) as string | undefined;
  const edit = (changes: [string, unknown][], ...answers: string[]) => dispatch({ type: 'edit', id, changes, answers });
  const hints = (...fields: string[]) => flags.filter((flag) => fields.includes(flag.field)).map((flag) => flag.message);
  const errors = (...paths: string[]) => {
    const found = issues.filter((issue) => issue.severity === 'error' && paths.includes(issue.expression?.[0] ?? ''));
    found.forEach((issue) => shownIssues.add(issue));
    return found.map(errorText);
  };
  const codedSelect = (label: string, path: string, system: string, options: Option[]) => (
    <SelectField
      label={label}
      options={options}
      value={text(`${path}.coding[0].code`)}
      onChange={(code) => edit([[path, code && { coding: [{ system, code }] }]], path)}
      hints={hints(path)}
      errors={errors(`${resourceType}.${path}`)}
    />
  );
  /** Number, unit and "<" of one measured value. */
  const quantity = (path: string, label: string, flagField = path) => (
    <>
      <NumberField
        label={label}
        className="narrow"
        value={getAt(resource, `${path}.value`) as number | undefined}
        // FHIR allows one kind of result, so a number replaces a text result.
        onChange={(value) => edit([[`${path}.value`, value], ...(path === 'valueQuantity' ? [['valueString', undefined] as [string, unknown]] : [])], `${flagField}.value`, flagField, 'value')}
        hints={hints(`${flagField}.value`)}
        errors={errors(`${resourceType}.${path}.value`, `${resourceType}.value[x].value`)}
      />
      <TextField label="Unit" className="narrow" value={text(`${path}.unit`)} onChange={(unit) => edit([[`${path}.unit`, unit]], `${flagField}.unit`)} hints={hints(`${flagField}.unit`)} />
      <SelectField
        label="Limit"
        className="narrow"
        empty="Exact"
        options={COMPARATOR}
        value={text(`${path}.comparator`)}
        onChange={(comparator) => edit([[`${path}.comparator`, comparator]], `${flagField}.comparator`)}
        hints={hints(`${flagField}.comparator`)}
      />
    </>
  );

  const components = resource.resourceType === 'Observation' ? resource.component : undefined;
  const nameErrors = { Condition: 'Condition.code', Observation: 'Observation.code', MedicationRequest: 'MedicationRequest.medication[x]' };

  const content = (
    <>
      <NameAndCode item={item} field={nameField(item)} dispatch={dispatch} hints={hints(nameField(item))} errors={errors(nameErrors[resourceType])} />

      {resourceType === 'Condition' && (
        <div className="row">
          {codedSelect('Clinical status', 'clinicalStatus', CLINICAL_SYSTEM, CONDITION_CLINICAL)}
          {codedSelect('How sure', 'verificationStatus', VERIFICATION_SYSTEM, CONDITION_VERIFICATION)}
        </div>
      )}

      {resourceType === 'Observation' && (
        <>
          {components?.map((component, i) => (
            <fieldset key={i}>
              <legend>{component.code.text}</legend>
              <NameAndCode item={item} field={`component[${i}].code`} dispatch={dispatch} hints={hints(`component[${i}].code`)} codeOnly />
              <div className="row">{quantity(`component[${i}].valueQuantity`, 'Value')}</div>
            </fieldset>
          ))}
          {!components && (
            <div className="row">
              {quantity('valueQuantity', 'Value')}
              <TextField
                label="Or a text result"
                value={text('valueString')}
                onChange={(value) => edit([['valueString', value], ...(value ? [['valueQuantity', undefined] as [string, unknown]] : [])], 'value', 'valueQuantity.value', 'valueQuantity.unit')}
                hints={hints('value')}
              />
            </div>
          )}
          <div className="row">
            <SelectField label="Status" options={OBSERVATION_STATUS} value={text('status')} onChange={(status) => edit([['status', status]])} errors={errors('Observation.status')} />
            <DateField label="Date measured" value={text('effectiveDateTime')} onChange={(date) => edit([['effectiveDateTime', date]], 'effectiveDateTime')} hints={hints('effectiveDateTime')} />
          </div>
        </>
      )}

      {resourceType === 'MedicationRequest' && (
        <>
          <div className="row">
            <SelectField label="Status" options={MEDICATION_STATUS} value={text('status')} onChange={(status) => edit([['status', status]])} errors={errors('MedicationRequest.status')} />
            <SelectField label="Intent" options={MEDICATION_INTENT} value={text('intent')} onChange={(intent) => edit([['intent', intent]], 'intent')} errors={errors('MedicationRequest.intent')} hints={hints('intent')} />
          </div>
          <div className="row">
            {quantity(DOSE, 'Dose', 'dose')}
            <TextField label="How often" value={text('dosageInstruction[0].timing.code.text')} onChange={(value) => edit([['dosageInstruction[0].timing.code.text', value]], 'frequency')} hints={hints('frequency')} />
            <TextField label="Route" className="narrow" value={text('dosageInstruction[0].route.text')} onChange={(value) => edit([['dosageInstruction[0].route.text', value]], 'route')} hints={hints('route')} />
          </div>
          <TextField label="Full dosage text" value={text('dosageInstruction[0].text')} onChange={(value) => edit([['dosageInstruction[0].text', value]], 'dose')} hints={hints('dose')} />
          <label className="check">
            <input
              type="checkbox"
              checked={getAt(resource, 'dosageInstruction[0].asNeededBoolean') === true}
              onChange={(e) => edit([['dosageInstruction[0].asNeededBoolean', e.target.checked || undefined]], 'frequency')}
            />
            Only when needed
          </label>
        </>
      )}
    </>
  );
  const otherIssues = issues.filter((issue) => issue.severity === 'error' && !shownIssues.has(issue));

  return (
    <>
      {content}
      {otherIssues.map((issue, i) => (
        <p key={i} className="error">
          {issue.expression?.[0]} {errorText(issue)}
        </p>
      ))}
    </>
  );
}

/** Plain words for the two errors that are easy to cause here. */
function errorText({ details }: OperationOutcomeIssue) {
  if (details?.text === 'Missing required property') return 'Required by FHIR';
  if (details?.text?.startsWith('Invalid JSON type: expected number')) return 'Enter a number, such as 7.5';
  return details?.text ?? 'Not valid FHIR';
}

interface NameAndCodeProps {
  item: ReviewItem;
  field: string;
  dispatch: Dispatch<Action>;
  hints: string[];
  errors?: string[];
  codeOnly?: boolean;
}

function NameAndCode({ item, field, dispatch, hints, errors, codeOnly }: NameAndCodeProps) {
  const [searching, setSearching] = useState(false);
  const { id, resource, codeChoices } = item.draft;
  const concept = getAt(resource, field) as CodeableConcept | undefined;
  const coding = concept?.coding?.[0];
  const choices = codeChoices.find((c) => c.field === field)?.choices ?? [];
  // SNOMED is off, so conditions have no code to look up.
  const hasLookup = resource.resourceType !== 'Condition';
  const setCode = (next: Coding | undefined) =>
    dispatch({ type: 'edit', id, changes: [[`${field}.coding`, next && [next]]], answers: next ? [field] : [] });

  async function findCode() {
    setSearching(true);
    const kind = resource.resourceType === 'MedicationRequest' ? 'drug' : 'test';
    const result = await postJson<LookupResult>('/api/lookup', { kind, name: concept?.text });
    setSearching(false);
    if (result.ok && result.data.match) return setCode({ ...result.data.match });
    const failed = !result.ok || result.data.failed;
    dispatch({
      type: 'choices',
      id,
      field,
      choices: result.ok ? result.data.choices : [],
      message: failed ? 'Needs review: the code service could not be reached' : `Needs review: no code has exactly the name "${concept?.text}"`,
    });
  }

  return (
    <div className="row">
      {!codeOnly && (
        <TextField
          label="Name"
          value={concept?.text}
          // Locked while searching, so a code can never land on a name that changed meanwhile.
          disabled={searching}
          onChange={(name) => dispatch({ type: 'rename', id, field, name: name ?? '' })}
          hints={hints}
          errors={errors}
        />
      )}
      {hasLookup && (
        <div className="code">
          {coding ? (
            <>
              <p>
                {coding.system === 'http://loinc.org' ? 'LOINC' : 'RxNorm'} <code>{coding.code}</code> {coding.display}
              </p>
              <button type="button" onClick={() => setCode(undefined)}>
                Remove code
              </button>
            </>
          ) : (
            <>
              {choices.length > 0 && (
                <SelectField
                  label="Similar codes"
                  empty="None picked"
                  options={choices.map((c) => ({ value: c.code, label: `${c.display} (${c.code})` }))}
                  value={undefined}
                  onChange={(code) => setCode(choices.find((c) => c.code === code))}
                />
              )}
              <button type="button" disabled={searching || !concept?.text} onClick={findCode}>
                {searching ? 'Searching' : 'Find code'}
              </button>
              {codeOnly && hints.map((hint) => <p key={hint} className="hint">{hint}</p>)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
