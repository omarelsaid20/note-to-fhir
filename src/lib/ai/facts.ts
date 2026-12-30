import { z } from 'zod';

/**
 * What Claude is allowed to return: plain facts and quotes. There is deliberately no field for a
 * medical code or a FHIR status, so the AI has nowhere to invent one.
 */
const quote = z.string().describe('The exact words from the note that state this fact, copied character for character.');
const assertion = z
  .enum(['present', 'negated', 'family_history', 'uncertain'])
  .describe(
    'present: true for the patient. negated: the note says the patient does not have, do or take it. family_history: about a relative. uncertain: possible, suspected, to be ruled out, or only being considered.',
  );
const verbatim = 'Copied exactly from the quote. null if the note does not say.';
const number = z.number().nullable().describe('The number exactly as written. null if there is no single clear number.');
const unit = z.string().nullable().describe(`${verbatim} Never add a unit that is not written.`);
const comparator = z.enum(['<', '<=', '>=', '>']).nullable().describe('Only if the note gives a limit such as "<0.01".');

export const factsSchema = z.object({
  conditions: z.array(
    z.object({
      quote,
      name: z.string().describe('The diagnosis or symptom in plain words. Expand abbreviations. Add nothing else.'),
      assertion,
      clinicalStatus: z.enum(['active', 'resolved']).nullable().describe('Only if the note says so in words such as "active", "ongoing", "resolved". Otherwise null.'),
    }),
  ),
  observations: z.array(
    z.object({
      quote,
      name: z.string().describe('Full plain name of the measurement or test, for example "Heart rate" for HR or "Body temperature" for T.'),
      assertion,
      value: number,
      comparator,
      unit,
      valueText: z.string().nullable().describe('A result that is not one number, such as "positive" or "8-10". Copied exactly from the quote. Otherwise null.'),
      parts: z
        .array(z.object({ name: z.string(), value: number, comparator, unit }))
        .describe('Only for a result with several numbers. Blood pressure has "Systolic blood pressure" and "Diastolic blood pressure". Otherwise empty.'),
    }),
  ),
  medications: z.array(
    z.object({
      quote,
      name: z.string().describe('Drug name only, without strength, dose or form. Expand abbreviations.'),
      assertion,
      mention: z
        .enum(['prescribed', 'already_taking', 'stopped', 'unclear'])
        .describe('prescribed: started, ordered, changed or refilled in this note. already_taking: only listed or reported as taken. stopped: stopped or on hold.'),
      dosageText: z.string().nullable().describe(`Everything the note says about dose, route and timing. ${verbatim}`),
      doseValue: z.number().nullable().describe('The amount per dose, exactly as written. null if missing, a range, or unclear.'),
      doseUnit: unit,
      route: z.string().nullable().describe(verbatim),
      frequency: z.string().nullable().describe(verbatim),
      asNeeded: z.boolean().describe('true only if the note says "as needed" or "PRN".'),
    }),
  ),
});

export type Facts = z.infer<typeof factsSchema>;
export type ConditionFact = Facts['conditions'][number];
export type ObservationFact = Facts['observations'][number];
export type MedicationFact = Facts['medications'][number];
