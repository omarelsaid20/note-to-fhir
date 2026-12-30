import { z } from 'zod';
import { checkResource } from '@/lib/fhir/validate';
import { handleJson } from '@/lib/request';

/** Checks an edited resource against FHIR R4. Saves nothing. */
export const POST = (request: Request) =>
  handleJson(request, z.object({ resource: z.unknown() }), async ({ resource }) => Response.json({ issues: checkResource(resource) }));
