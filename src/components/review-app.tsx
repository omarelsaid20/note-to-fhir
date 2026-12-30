'use client';

import type { OperationOutcomeIssue } from '@medplum/fhirtypes';
import { type FormEvent, useEffect, useReducer, useState } from 'react';
import type { Draft, NotSaved } from '@/lib/fhir/drafts';
import { postJson } from '@/lib/review/client';
import { OBSERVATION_STATUS } from '@/lib/review/options';
import { type Action, reduce, type ReviewItem, startReview } from '@/lib/review/state';
import { DraftCard } from './draft-card';
import { Field, SelectField } from './fields';
import { NotePanel } from './note-panel';

interface PatientOption {
  id: string;
  name: string;
  birthDate: string | undefined;
}

interface Extraction {
  note: string;
  drafts: Draft[];
  notSaved: NotSaved[];
}

export function ReviewApp({ patients }: { patients: PatientOption[] }) {
  const [patient, setPatient] = useState<PatientOption>();
  const [note, setNote] = useState('');
  const [extraction, setExtraction] = useState<Extraction>();

  if (extraction && patient) {
    return (
      <Review
        patient={patient}
        extraction={extraction}
        onNewNote={() => {
          setExtraction(undefined);
          setNote('');
        }}
      />
    );
  }
  return <NoteForm patients={patients} patient={patient} setPatient={setPatient} note={note} setNote={setNote} onExtracted={setExtraction} />;
}

interface NoteFormProps {
  patients: PatientOption[];
  patient: PatientOption | undefined;
  setPatient: (patient: PatientOption | undefined) => void;
  note: string;
  setNote: (note: string) => void;
  onExtracted: (extraction: Extraction) => void;
}

function NoteForm({ patients, patient, setPatient, note, setNote, onExtracted }: NoteFormProps) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setReading(true);
    setError(undefined);
    // The server trims too. Doing it here keeps the quote positions right.
    const trimmed = note.trim();
    const result = await postJson<Omit<Extraction, 'note'>>('/api/extract', { patientId: patient?.id, note: trimmed });
    setReading(false);
    if (result.ok) onExtracted({ ...result.data, note: trimmed });
    else setError(result.error);
  }

  return (
    <main className="start">
      <h1>Clinical Note to FHIR</h1>
      {patients.length === 0 ? (
        <p role="alert">
          There are no patients yet. Run <code>npm run db:setup</code>, then reload this page.
        </p>
      ) : (
        <form onSubmit={submit}>
          <SelectField
            label="Patient"
            empty="Choose a patient"
            options={patients.map(({ id, name, birthDate }) => ({ value: id, label: birthDate ? `${name}, born ${birthDate}` : name }))}
            value={patient?.id}
            onChange={(id) => setPatient(patients.find((p) => p.id === id))}
          />
          <Field label="Doctor's note" hints={['Use invented notes only. The text is sent to the Claude API.']}>
            {(input) => <textarea {...input} rows={14} maxLength={20_000} value={note} disabled={reading} onChange={(e) => setNote(e.target.value)} />}
          </Field>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="submit" className="primary" disabled={reading || !patient || !note.trim()}>
            {reading ? 'Reading the note' : 'Find medical facts'}
          </button>
        </form>
      )}
    </main>
  );
}

const GROUPS = [
  { type: 'Condition', title: 'Conditions' },
  { type: 'Observation', title: 'Observations' },
  { type: 'MedicationRequest', title: 'Medications' },
] as const;

function Review({ patient, extraction, onNewNote }: { patient: PatientOption; extraction: Extraction; onNewNote: () => void }) {
  const [items, dispatch] = useReducer(reduce, extraction.drafts, startReview);
  const [activeId, setActiveId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const openItems = items.filter(({ decision }) => decision === 'pending' || decision === 'approved').length;

  // A lost review costs another Claude request.
  useEffect(() => {
    if (openItems === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [openItems]);

  const startOver = () => {
    if (openItems === 0 || window.confirm(`${openItems} items are not saved. Discard them and start a new note?`)) onNewNote();
  };

  return (
    <main className="review">
      <header>
        <h1>{patient.name}</h1>
        {patient.birthDate && <p>Born {patient.birthDate}</p>}
        <button type="button" onClick={startOver}>
          New note
        </button>
      </header>

      {/* Locked while saving, so an edit can never look saved when it is not. */}
      <div className="columns" inert={saving}>
        <NotePanel note={extraction.note} items={items} notSaved={extraction.notSaved} activeId={activeId} />
        <div className="drafts">
          {items.length === 0 && <p>No conditions, observations or medications were found for this patient. Start a new note to try again.</p>}
          {GROUPS.map(({ type, title }) => {
            const group = items.filter(({ draft }) => draft.resource.resourceType === type);
            if (group.length === 0) return null;
            return (
              <section key={type}>
                <div className="group-head">
                  <h2>{title}</h2>
                  {type === 'Observation' && <FillStatus items={group} dispatch={dispatch} />}
                </div>
                {group.map((item) => (
                  <DraftCard key={item.draft.id} item={item} active={item.draft.id === activeId} dispatch={dispatch} onActive={setActiveId} />
                ))}
              </section>
            );
          })}
        </div>
      </div>
      {items.length > 0 && <SaveBar patientId={patient.id} items={items} dispatch={dispatch} saving={saving} setSaving={setSaving} />}
    </main>
  );
}

/** Notes rarely give a status, and picking the same one for every vital sign is slow. */
function FillStatus({ items, dispatch }: { items: ReviewItem[]; dispatch: (action: Action) => void }) {
  const empty = items.filter(({ draft: { resource }, decision }) => decision === 'pending' && 'status' in resource === false).length;
  if (empty < 2) return null;
  return (
    <SelectField
      label={`Status for all ${empty} without one`}
      empty="Choose a status"
      options={OBSERVATION_STATUS}
      value={undefined}
      onChange={(status) => status && dispatch({ type: 'fill-status', status })}
    />
  );
}

type SaveError = { invalid?: { id: string; issues: OperationOutcomeIssue[] }[] };

interface SaveBarProps {
  patientId: string;
  items: ReviewItem[];
  dispatch: (action: Action) => void;
  saving: boolean;
  setSaving: (saving: boolean) => void;
}

function SaveBar({ patientId, items, dispatch, saving, setSaving }: SaveBarProps) {
  const [reviewer, setReviewer] = useState('');
  const [error, setError] = useState<string>();
  const approved = items.filter(({ decision }) => decision === 'approved');
  const pending = items.filter(({ decision }) => decision === 'pending').length;
  const savedTypes = [...new Set(items.filter(({ decision }) => decision === 'saved').map(({ draft }) => draft.resource.resourceType))];

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    const result = await postJson<{ saved: { id: string; reference: string }[] }>('/api/save', {
      patientId,
      reviewer,
      items: approved.map(({ draft: { id, resource, source }, edited }) => ({ id, resource, quote: source.text, edited })),
    });
    setSaving(false);
    if (result.ok) return dispatch({ type: 'saved', saved: result.data.saved });

    setError(result.error);
    for (const { id, issues } of (result.data as SaveError | undefined)?.invalid ?? []) {
      const item = approved.find(({ draft }) => draft.id === id);
      if (item) dispatch({ type: 'checked', id, resource: item.draft.resource, issues });
    }
  }

  return (
    <form className="save-bar" onSubmit={save}>
      <div role="status">
        {pending > 0 && <p>{pending} left to review</p>}
        {savedTypes.length > 0 && (
          <p>
            Saved. Open as FHIR:{' '}
            {savedTypes.map((type) => (
              <a key={type} href={`/fhir/${type}?patient=${patientId}`} target="_blank" rel="noreferrer">
                {type}
              </a>
            ))}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <Field label="Your name">
        {(input) => <input {...input} type="text" autoComplete="name" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />}
      </Field>
      <button type="submit" className="primary" disabled={saving || approved.length === 0 || !reviewer.trim()}>
        {saving ? 'Saving' : `Save ${approved.length} approved`}
      </button>
    </form>
  );
}
