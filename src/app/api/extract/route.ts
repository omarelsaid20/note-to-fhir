import { z } from 'zod';
import { ExtractionError, extractFacts } from '@/lib/ai/extract-facts';
import { getPool } from '@/lib/db/pool';
import { getResource } from '@/lib/db/resources';
import { buildDrafts } from '@/lib/fhir/drafts';
import { fail, handleJson } from '@/lib/request';
import { lookupTest } from '@/lib/terminology/loinc';
import { lookupDrug } from '@/lib/terminology/rxnorm';

const input = z.object({
  patientId: z.string('Choose a patient'),
  note: z.string('Paste a note').trim().min(1, 'Paste a note').max(20_000, 'The note is too long (20,000 characters at most)'),
});

/** Reads a note and returns drafts to review. Saves nothing. */
export const POST = (request: Request) =>
  handleJson(request, input, async ({ patientId, note }) => {
    if (!(await getResource(getPool(), 'Patient', patientId))) return fail(404, 'This patient does not exist');
    try {
      const facts = await extractFacts(note);
      return Response.json(await buildDrafts(note, patientId, facts, { drug: lookupDrug, test: lookupTest }));
    } catch (error) {
      if (error instanceof ExtractionError) return fail(502, error.message);
      throw error;
    }
  });
