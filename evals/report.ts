import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extractFacts, ExtractionError } from '@/lib/ai/extract-facts';
import { type Facts, factsSchema } from '@/lib/ai/facts';
import { MODEL } from '@/lib/ai/model';
import { buildDrafts, type Draft } from '@/lib/fhir/drafts';
import { lookupTest } from '@/lib/terminology/loinc';
import { lookupDrug } from '@/lib/terminology/rxnorm';
import { TEST_NOTES, type TestNote } from './notes';
import { score } from './score';

/**
 * Compares Claude's answers for the ten test notes with the expected results.
 *   npm run report                 uses the saved answers. Free.
 *   npm run report -- --ask        asks Claude only for notes without a saved answer.
 *   npm run report -- --ask-all    asks Claude again for all ten notes.
 */
const askAll = process.argv.includes('--ask-all');
const ask = askAll || process.argv.includes('--ask');

const PATIENT_ID = '00000000-0000-4000-8000-000000000001';
const replyFile = (id: string) => new URL(`./replies/${id}.json`, import.meta.url);

interface Reply {
  model: string;
  note: string;
  facts: Facts;
}

/** A saved answer counts only for the same note and model. */
function savedReply({ id, note }: TestNote): Facts | undefined {
  if (!existsSync(replyFile(id))) return undefined;
  const reply = JSON.parse(readFileSync(replyFile(id), 'utf8')) as Reply;
  return reply.model === MODEL && reply.note === note ? factsSchema.parse(reply.facts) : undefined;
}

async function getFacts(testNote: TestNote): Promise<Facts | string> {
  const saved = askAll ? undefined : savedReply(testNote);
  if (saved) return saved;
  if (!ask) return 'no saved answer, run with --ask';
  try {
    const facts = await extractFacts(testNote.note);
    const reply: Reply = { model: MODEL, note: testNote.note, facts };
    writeFileSync(replyFile(testNote.id), `${JSON.stringify(reply, null, 2)}\n`);
    return facts;
  } catch (error) {
    if (error instanceof ExtractionError) return error.message;
    throw error;
  }
}

/** How many names got a code by an exact match. The others wait for the reviewer. */
function countCodes(drafts: Draft[]) {
  const concepts = drafts.flatMap(({ resource }) =>
    resource.resourceType === 'Observation'
      ? [resource.code, ...(resource.component ?? []).map((part) => part.code)]
      : resource.resourceType === 'MedicationRequest'
        ? [resource.medicationCodeableConcept]
        : [],
  );
  return { coded: concepts.filter((concept) => concept?.coding).length, names: concepts.length };
}

const rows: string[] = [];
const details: string[] = [];
const total = { expected: 0, correct: 0, missed: 0, wrong: 0, coded: 0, names: 0 };

for (const testNote of TEST_NOTES) {
  const { id, about, note, expected } = testNote;
  const facts = await getFacts(testNote);
  const failed = typeof facts === 'string';
  const result = failed ? { drafts: [], notSaved: [] } : await buildDrafts(note, PATIENT_ID, facts, { drug: lookupDrug, test: lookupTest });
  const { correct, missed, wrong } = score(expected, result);
  const { coded, names } = countCodes(result.drafts);

  total.expected += expected.length;
  total.correct += correct;
  total.missed += missed.length;
  total.wrong += wrong.length;
  total.coded += coded;
  total.names += names;

  rows.push(`| ${id} | ${about} | ${expected.length} | ${correct} | ${missed.length} | ${wrong.length} |`);
  if (failed) details.push(`- ${id}, no answer: ${facts}`);
  details.push(...missed.map((text) => `- ${id}, missed: ${text}`), ...wrong.map((text) => `- ${id}, wrong: ${text}`));
}

const report = `# Extraction report

Model: \`${MODEL}\`. One answer per note.

| Note | What it tests | Expected | Correct | Missed | Wrong |
| --- | --- | ---: | ---: | ---: | ---: |
${rows.join('\n')}
| **Total** | | **${total.expected}** | **${total.correct}** | **${total.missed}** | **${total.wrong}** |

- **Correct:** the item was found and every field matches. Empty fields must be empty, and missing details must have a warning.
- **Missed:** the item was expected but not found.
- **Wrong:** a field is different, or the item was not expected at all.

Codes: ${total.coded} of ${total.names} drug and test names got a code by an exact match. The others wait for the reviewer.

## Missed and wrong

${details.join('\n') || 'None.'}
`;
writeFileSync(new URL('./report.md', import.meta.url), report);
console.log(`\n${report}`);
