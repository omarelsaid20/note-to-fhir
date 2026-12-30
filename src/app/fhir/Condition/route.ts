import { searchForPatient } from '@/lib/fhir/api';

export { readOnly as DELETE, readOnly as PATCH, readOnly as POST, readOnly as PUT } from '@/lib/fhir/api';

/** GET /fhir/Condition?patient=:id */
export const GET = (request: Request) => searchForPatient('Condition', request);
