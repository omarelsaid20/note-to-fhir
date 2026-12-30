import { type Code, getJson, type LookupResult, MAX_CHOICES, safely } from './service';

// NLM Clinical Tables: free, no key. The exact name is often far down the list, so ask for the maximum.
const URL_START = 'https://clinicaltables.nlm.nih.gov/api/loinc_items/v3/search?maxList=500&excludeCopyrighted=true&df=LONG_COMMON_NAME&terms=';

/** [total, codes, extra fields, display names] */
type Reply = [number, string[], unknown, string[][]];

/** Finds the LOINC code for a test or vital sign. Only its name is sent, never the note. */
export function lookupTest(name: string): Promise<LookupResult> {
  return safely(async () => {
    const [, ids, , names] = await getJson<Reply>(URL_START + encodeURIComponent(name));
    const codes: Code[] = ids
      .map((code, i) => ({ system: 'http://loinc.org', code, display: names[i]?.[0] ?? '' }))
      .filter(({ display }) => display && !display.startsWith('Deprecated'));

    const exact = codes.filter(({ display }) => display.toLowerCase() === name.trim().toLowerCase());
    return exact.length === 1 ? { match: exact[0], choices: [] } : { choices: codes.slice(0, MAX_CHOICES) };
  });
}
