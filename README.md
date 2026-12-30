# Clinical Note to FHIR

A learning demo. You paste a doctor's note, AI finds the medical facts, code turns them into FHIR R4 resources, and you approve each one before it is saved.

**Use invented notes only.** There is no login, so run it on your own computer and do not deploy it. It gives no medical advice.

## The problem

Doctors write notes as free text. Other software needs structured data, and FHIR is the common standard for that. AI can read the text, but it can also invent a value or a code, which is dangerous in health care.

So the work is split:

- **AI** only lists facts, each with the exact words from the note.
- **Code** checks those words, looks up codes, builds the FHIR and validates it.
- **A person** makes the final decision.

## Run it

You need Node 24.2 or newer, Docker, and a Claude API key.

1. Copy `.env.example` to `.env.local`. Choose a database password, put it in both database lines, and add your API key.
2. Run:

```
npm install
npm run db:up
npm run db:setup
npm run dev
```

3. Open http://127.0.0.1:3000.

`db:setup` adds three fake patients. Reading one note is one paid request, about 1 to 2 US cents.

| Command | What it does |
| --- | --- |
| `npm test` | Runs all tests in a separate database. Free. |
| `npm run typecheck` | Checks the TypeScript types |
| `npm run report` | Scores the saved AI answers. Free. |
| `npm run report -- --ask` | Asks Claude only for notes without a saved answer |
| `npm run report -- --ask-all` | Asks Claude again for all 10 notes, about 13 US cents. Do this after you change the prompt. |

## Architecture

```
note -> Claude -> facts with quotes -> code builds FHIR -> validation
     -> review screen -> validation again -> one database transaction
```

| Part | Where |
| --- | --- |
| Asking Claude, checking quotes | `src/lib/ai` |
| Building and validating FHIR, Provenance | `src/lib/fhir` |
| RxNorm and LOINC lookup | `src/lib/terminology` |
| Review screen | `src/components`, `src/lib/review` |
| App API: extract, check, lookup, save | `src/app/api` |
| FHIR API | `src/app/fhir` |
| Database tables and seed data | `db` |
| Test notes and scoring | `evals` |

Built with Next.js, TypeScript, Postgres, Medplum's FHIR types and validator, and Claude Sonnet 5.6. More decisions are in [docs/design.md](docs/design.md).

### How it stays safe

- The AI has no field for codes or FHIR statuses, so it cannot invent them.
- A number, unit or dose that is not in the quoted text is removed and flagged.
- A code is filled in only when the lookup service has that exact name. Otherwise you choose one, or it stays as text marked "needs review".
- Missing values stay empty. If FHIR requires one, you cannot approve the item until you fill it in.
- "No chest pain" and "mother had breast cancer" are shown as noticed, but never become the patient's conditions.
- Approved items are saved together or not at all. The database keeps every old version.

### FHIR in short

FHIR is a standard way to write health data as JSON. Each piece of data is a **resource**:

| Resource | Meaning here |
| --- | --- |
| Patient | The person |
| Condition | A diagnosis or symptom |
| Observation | A measurement or test result |
| MedicationRequest | An order for a drug |
| Provenance | Where a saved resource came from: AI made it, who approved it, and the quote |
| Bundle | A list of search results |
| OperationOutcome | An error, in FHIR form |

### FHIR API

Read only. Errors come back as an OperationOutcome.

- `GET /fhir/Patient/:id`
- `GET /fhir/Condition?patient=:id`
- `GET /fhir/Observation?patient=:id`
- `GET /fhir/MedicationRequest?patient=:id`

## Test results

**Automatic tests:** 198 tests pass. They cover the database, validation, FHIR API, code lookup, quote checks, saving and scoring. They never call Claude.

**AI extraction:** 10 invented notes, one real answer each, on 2026-12-30.

| Expected items | Correct | Missed | Wrong |
| ---: | ---: | ---: | ---: |
| 66 | 66 | 0 | 0 |

The notes cover negation, family history, missing units, unclear doses, limits such as `<5`, uncertain diagnoses, drug changes, abbreviations, and text that tries to give the AI orders. The table per note is in [evals/report.md](evals/report.md).

To test the scoring itself, we damaged the saved answers in 216 ways. It noticed 211. The other 5 did not change the final result.

29 of 41 drug and test names got a code automatically. The other 12 wait for the reviewer. Common lab names such as "Glucose" and "Potassium" match no LOINC name exactly.

**Read this score with care.** The notes are short and few, and the notes and expected results were written by the same AI assistant that built the app. Each note was read once, and answers can differ between runs. Real notes are longer and messier, so expect mistakes there. That is why a person reviews everything.

## Limits

- **Exact name does not mean best code.** "Oxygen saturation" gets LOINC 115653-8, but the FHIR vital signs profile uses 2708-6. Check the codes.
- **Conditions have no codes.** SNOMED needs a licence in some countries, so it is off.
- **Every drug becomes a MedicationRequest,** even one the patient only says they take. FHIR has MedicationStatement for that, which is not supported here. The app warns you.
- **Dates in the note are not used.** You can enter the date of a measurement yourself.
- **Units are plain text,** not UCUM, the standard unit codes in FHIR.
- **Validation checks the form, not the medicine.** A heart rate of 700 is valid FHIR.
- **The reviewer name is only typed in,** so Provenance does not prove who approved.
- **An unsaved review is lost** when you reload the page. If the connection drops while saving, check the saved data before you try again, or items may be saved twice.
- **Saved items cannot be edited in the app.** The database is ready for new versions.
- The note text goes to the Claude API. Drug and test names go to the U.S. National Library of Medicine.

## Credits

This product uses publicly available data from the U.S. National Library of Medicine (NLM). NLM is not responsible for the product and does not endorse it.

This material contains content from [LOINC](https://loinc.org). LOINC is copyright Regenstrief Institute, Inc. and the LOINC Committee and is available at no cost under the [LOINC license](https://loinc.org/license).
