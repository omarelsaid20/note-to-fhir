# Design

Approved 2026-12-30. A learning demo: a doctor's note goes in, AI finds the facts, code builds FHIR R4 resources, and a human approves them before anything is saved.

## Decisions
- **Who does what:** Claude (`claude-sonnet-5-6`) returns facts with exact quotes. Code checks the quotes, looks up codes, builds the FHIR and validates it.
- **Validation:** Medplum's `validateResource` does not check allowed code values (it accepts `status: "banana"`) or empty text, and only warns about two values at once or a link to the wrong resource type. We add those checks and treat its warnings as errors.
- **Codes:** RxNorm from NLM RxNav, LOINC from NLM Clinical Tables. Only an exact name match is filled in; otherwise the user picks or it stays as text marked "needs review".
- **SNOMED is off:** it needs a licence in some countries. Conditions stay as text, marked "needs review".
- **Missing required fields** (such as `status` and `intent`) start empty and block saving.
- **Negation and family history** are listed as "not saved", never turned into conditions.
- **Provenance:** one per saved resource, with the source quote and a typed reviewer name.
- **Storage:** plain SQL with `pg`. Database triggers write the version history.

## Not in v1
Login, deployment, other resource types, real patient data.

## Order
Database, validation, FHIR API, AI extraction, review screen, tests report. Stop after each.

## Extraction rules (step 4)
- One Claude request per note. Bad answers are not retried.
- The AI has no field for codes or FHIR statuses, so it cannot invent them.
- Every number, unit and dose detail must appear in the quote. Anything else is removed and flagged.
- "Possible" diagnoses are saved with `verificationStatus: unconfirmed`.
- Only drug and test names are sent to NLM. The note itself goes only to Claude.

## Review and saving (step 5)
- Every edit is checked again on the server, and saving checks everything once more.
- Changing a name removes its old code.
- Our own rule: a Condition needs a name, although FHIR does not require it.

## Test notes (step 6)
- The expected results were written before Claude saw the notes, and neither they nor the prompt were changed after.
- Claude's answers are saved in `evals/replies`, so scoring again is free.
