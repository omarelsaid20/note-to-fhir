import type { OperationOutcomeIssue, Resource } from '@medplum/fhirtypes';
import { z } from 'zod';
import { getPool } from '@/lib/db/pool';
import { getResource, insertResource } from '@/lib/db/resources';
import { withTransaction } from '@/lib/db/transaction';
import { buildProvenance } from '@/lib/fhir/provenance';
import { checkResource } from '@/lib/fhir/validate';
import { fail, handleJson } from '@/lib/request';

const input = z.object({
  patientId: z.string('Choose a patient'),
  reviewer: z.string('Enter your name').trim().min(1, 'Enter your name').max(200, 'The name is too long'),
  items: z
    .array(
      z.object({
        id: z.string(),
        resource: z.looseObject({
          resourceType: z.enum(['Condition', 'Observation', 'MedicationRequest'], 'This resource type cannot be saved here'),
          subject: z.looseObject({ reference: z.string().optional() }).optional(),
        }),
        quote: z.string().trim().min(1, 'The quote from the note is missing'),
        edited: z.boolean(),
      }),
    )
    .min(1, 'Approve at least one item first')
    .max(500, 'Too many items at once'),
});

const errorsOf = (resource: unknown): OperationOutcomeIssue[] => checkResource(resource).filter((issue) => issue.severity === 'error');

/** Checks every approved resource again, then saves them all with their Provenance, or saves nothing. */
export const POST = (request: Request) =>
  handleJson(request, input, async ({ patientId, reviewer, items }) => {
    if (!(await getResource(getPool(), 'Patient', patientId))) return fail(404, 'This patient does not exist');
    if (items.some(({ resource }) => resource.subject?.reference && resource.subject.reference !== `Patient/${patientId}`)) {
      return fail(400, 'One of the items is about a different patient');
    }

    const invalid = items.map(({ id, resource }) => ({ id, issues: errorsOf(resource) })).filter(({ issues }) => issues.length > 0);
    if (invalid.length > 0) return fail(422, 'Some items are not valid FHIR yet. Nothing was saved', { invalid });

    const saved = await withTransaction(getPool(), async (tx) => {
      const done: { id: string; reference: string }[] = [];
      for (const { id, resource, quote, edited } of items) {
        const stored = await insertResource(tx, resource as Resource, patientId);
        const reference = `${stored.resourceType}/${stored.id}`;
        const provenance = buildProvenance({ target: `${reference}/_history/${stored.meta?.versionId}`, quote, reviewer, edited });
        if (errorsOf(provenance).length > 0) throw new Error('The Provenance is not valid FHIR');
        await insertResource(tx, provenance, patientId);
        done.push({ id, reference });
      }
      return done;
    });
    return Response.json({ saved });
  });
