/** Any other /fhir address: answer with an OperationOutcome instead of an HTML error page. */
export {
  unknownPath as DELETE,
  unknownPath as GET,
  unknownPath as PATCH,
  unknownPath as POST,
  unknownPath as PUT,
} from '@/lib/fhir/api';
