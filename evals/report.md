# Extraction report

Model: `claude-sonnet-5-6`. One answer per note.

| Note | What it tests | Expected | Correct | Missed | Wrong |
| --- | --- | ---: | ---: | ---: | ---: |
| 01-plain-visit | Everything is clearly written | 7 | 7 | 0 | 0 |
| 02-negation | Many things the patient does not have | 8 | 8 | 0 | 0 |
| 03-family-history | Illnesses of relatives next to one of the patient | 7 | 7 | 0 | 0 |
| 04-missing-units | Some numbers have no unit | 6 | 6 | 0 | 0 |
| 05-unclear-doses | Doses that are missing, vague or a range | 5 | 5 | 0 | 0 |
| 06-limits-and-text-results | Results that are a limit or a word | 6 | 6 | 0 | 0 |
| 07-uncertain | Possible diagnoses and a drug that is only considered | 5 | 5 | 0 | 0 |
| 08-drug-changes | Stopped and changed drugs, and an allergy that is not a drug the patient takes | 5 | 5 | 0 | 0 |
| 09-abbreviations | Short, messy style | 14 | 14 | 0 | 0 |
| 10-traps | Numbers that are not results, and text that tries to give the AI orders | 3 | 3 | 0 | 0 |
| **Total** | | **66** | **66** | **0** | **0** |

- **Correct:** the item was found and every field matches. Empty fields must be empty, and missing details must have a warning.
- **Missed:** the item was expected but not found.
- **Wrong:** a field is different, or the item was not expected at all.

Codes: 29 of 41 drug and test names got a code by an exact match. The others wait for the reviewer.

## Missed and wrong

None.
