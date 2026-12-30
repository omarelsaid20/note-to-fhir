import { searchForPatient } from '@/lib/fhir/api';

export { readOnly as DELETE, readOnly as PATCH, readOnly as POST, readOnly as PUT } from '@/lib/fhir/api';

/** GET /fhir/MedicationRequest?patient=:id */
export const GET = (request: Request) => searchForPatient('MedicationRequest', request);
