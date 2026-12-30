import { z } from 'zod';

export const fail = (status: number, error: string, more: object = {}) => Response.json({ error, ...more }, { status });

/**
 * Reads and checks a JSON request, and turns unexpected errors into a plain message.
 * Other websites cannot send JSON here without our permission, so requiring it keeps them out.
 */
export async function handleJson<T extends z.ZodType>(request: Request, schema: T, work: (body: z.infer<T>) => Promise<Response>): Promise<Response> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return fail(415, 'Send the request as JSON');

  const body = schema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) {
    const issue = body.error.issues[0];
    return fail(400, issue?.path.length ? issue.message : 'The request is not valid JSON');
  }
  try {
    return await work(body.data);
  } catch (error) {
    // Only the kind of error: the full message can contain patient data.
    console.error('Request failed:', error instanceof Error ? error.name : 'unknown error');
    return fail(500, 'Something went wrong on the server');
  }
}
