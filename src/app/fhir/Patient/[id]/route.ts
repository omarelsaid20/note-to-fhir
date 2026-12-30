import { readPatient } from '@/lib/fhir/api';

export { readOnly as DELETE, readOnly as PATCH, readOnly as POST, readOnly as PUT } from '@/lib/fhir/api';

/** GET /fhir/Patient/:id */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return readPatient((await params).id);
}
