import type { Bundle, BundleEntry, OperationOutcome, OperationOutcomeIssue, Resource } from '@medplum/fhirtypes';
import { getPool } from '@/lib/db/pool';
import { getResource, type Saved, searchByPatient } from '@/lib/db/resources';

type SearchableType = 'Observation' | 'Condition' | 'MedicationRequest';

/** Wrapped so that an unexpected failure is still answered as FHIR, without leaking details. */
async function answer(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    // Only the message: a full database error can contain patient data.
    console.error('FHIR request failed:', error instanceof Error ? error.message : 'unknown error');
    return errorResponse(500, 'exception', 'Something went wrong on the server');
  }
}

export function readPatient(id: string): Promise<Response> {
  return answer(async () => {
    const patient = await getResource(getPool(), 'Patient', id);
    return patient ? fhirResponse(patient) : errorResponse(404, 'not-found', `Patient/${id} was not found`);
  });
}

export function searchForPatient(type: SearchableType, request: Request): Promise<Response> {
  return answer(async () => {
    const url = new URL(request.url);
    const values = url.searchParams.getAll('patient').map((value) => value.trim());

    if (!values[0]) return errorResponse(400, 'required', 'The search parameter "patient" is required');
    if (values.length > 1) return errorResponse(400, 'invalid', 'Search for only one "patient" at a time');
    const patientId = values[0].replace(/^Patient\//, '');
    if (patientId.includes('/')) return errorResponse(400, 'invalid', '"patient" must be a Patient id');

    const ignored = [...new Set(url.searchParams.keys())].filter((name) => name !== 'patient');
    const matches = await searchByPatient(getPool(), type, patientId);
    // Next.js always reports "localhost" in request.url, so take the real address from the Host header.
    const origin = `${url.protocol}//${request.headers.get('host') ?? url.host}`;
    return fhirResponse(searchBundle(`${origin}/fhir/${type}`, patientId, matches, ignored));
  });
}

/** The self link lists only the filters really used, so the caller can see what was ignored. */
function searchBundle(typeUrl: string, patientId: string, matches: Saved<Resource>[], ignored: string[]): Bundle {
  const entry: BundleEntry[] = matches.map((resource) => ({
    fullUrl: `${typeUrl}/${resource.id}`,
    resource,
    search: { mode: 'match' },
  }));
  if (ignored.length > 0) {
    const text = `These search parameters are not supported and were ignored: ${ignored.map((name) => `"${name}"`).join(', ')}`;
    entry.push({ resource: outcome('warning', 'not-supported', text), search: { mode: 'outcome' } });
  }
  return {
    resourceType: 'Bundle',
    type: 'searchset',
    total: matches.length,
    link: [{ relation: 'self', url: `${typeUrl}?patient=${encodeURIComponent(patientId)}` }],
    // FHIR does not allow empty lists, so "entry" is left out when there is nothing to show.
    ...(entry.length > 0 && { entry }),
  };
}

export function unknownPath(request: Request): Response {
  return errorResponse(404, 'not-supported', `${new URL(request.url).pathname} is not part of this FHIR API`);
}

export function readOnly(): Response {
  return errorResponse(405, 'not-supported', 'This FHIR API is read-only', { allow: 'GET' });
}

function outcome(severity: OperationOutcomeIssue['severity'], code: OperationOutcomeIssue['code'], text: string): OperationOutcome {
  return { resourceType: 'OperationOutcome', issue: [{ severity, code, details: { text } }] };
}

function errorResponse(status: number, code: OperationOutcomeIssue['code'], text: string, headers?: Record<string, string>): Response {
  return fhirResponse(outcome('error', code, text), status, headers);
}

function fhirResponse(resource: Resource, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(resource), {
    status,
    headers: { 'content-type': 'application/fhir+json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}
