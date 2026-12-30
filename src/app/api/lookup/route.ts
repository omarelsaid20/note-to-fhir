import { z } from 'zod';
import { handleJson } from '@/lib/request';
import { lookupTest } from '@/lib/terminology/loinc';
import { lookupDrug } from '@/lib/terminology/rxnorm';

const input = z.object({ kind: z.enum(['drug', 'test']), name: z.string().trim().min(1, 'Enter a name').max(200, 'The name is too long') });

/** Looks up the code for a name the reviewer typed. */
export const POST = (request: Request) =>
  handleJson(request, input, async ({ kind, name }) => Response.json(await (kind === 'drug' ? lookupDrug(name) : lookupTest(name))));
