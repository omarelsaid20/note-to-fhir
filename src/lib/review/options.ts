export interface Option {
  value: string;
  label: string;
}

const options = (labels: Record<string, string>): Option[] => Object.entries(labels).map(([value, label]) => ({ value, label }));

// The codes FHIR R4 allows for each field. A test compares these with the official lists.
export const OBSERVATION_STATUS = options({
  final: 'Final',
  preliminary: 'Preliminary',
  registered: 'Registered, no result yet',
  amended: 'Amended',
  corrected: 'Corrected',
  cancelled: 'Cancelled',
  'entered-in-error': 'Entered in error',
  unknown: 'Unknown',
});
export const MEDICATION_STATUS = options({
  active: 'Active',
  'on-hold': 'On hold',
  completed: 'Completed',
  stopped: 'Stopped',
  cancelled: 'Cancelled',
  draft: 'Draft',
  'entered-in-error': 'Entered in error',
  unknown: 'Unknown',
});
export const MEDICATION_INTENT = options({
  order: 'Order',
  plan: 'Plan',
  proposal: 'Proposal',
  'original-order': 'Original order',
  'reflex-order': 'Reflex order',
  'filler-order': 'Filler order',
  'instance-order': 'Instance order',
  option: 'Option',
});
export const CONDITION_CLINICAL = options({
  active: 'Active',
  recurrence: 'Recurrence',
  relapse: 'Relapse',
  inactive: 'Inactive',
  remission: 'Remission',
  resolved: 'Resolved',
});
export const CONDITION_VERIFICATION = options({
  confirmed: 'Confirmed',
  unconfirmed: 'Unconfirmed',
  provisional: 'Provisional',
  differential: 'Differential',
  refuted: 'Refuted',
  'entered-in-error': 'Entered in error',
});
export const COMPARATOR = options({ '<': 'less than', '<=': 'at most', '>=': 'at least', '>': 'more than' });
