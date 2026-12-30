import { type Code, getJson, type LookupResult, MAX_CHOICES, safely } from './service';

// NLM RxNav: free, no key, at most 20 requests per second.
const BASE = 'https://rxnav.nlm.nih.gov/REST';
const SYSTEM = 'http://www.nlm.nih.gov/research/umls/rxnorm';

interface Properties {
  properties?: { rxcui: string; name: string };
}
interface Approximate {
  approximateGroup: { candidate?: { rxcui: string; name?: string; source: string }[] };
}

/** Finds the RxNorm code for a drug name. Only the name is sent, never the note. */
export function lookupDrug(name: string): Promise<LookupResult> {
  return safely(async () => {
    const exact = await getJson<{ idGroup: { rxnormId?: string[] } }>(`${BASE}/rxcui.json?name=${encodeURIComponent(name)}&search=0`);
    const ids = exact.idGroup.rxnormId ?? [];
    if (ids.length === 0) return { choices: await similarDrugs(name) };

    const codes: Code[] = [];
    for (const id of ids.slice(0, MAX_CHOICES)) {
      const { properties } = await getJson<Properties>(`${BASE}/rxcui/${encodeURIComponent(id)}/properties.json`);
      if (properties) codes.push({ system: SYSTEM, code: properties.rxcui, display: properties.name });
    }
    return ids.length === 1 && codes[0] ? { match: codes[0], choices: [] } : { choices: codes };
  });
}

async function similarDrugs(name: string): Promise<Code[]> {
  const { approximateGroup } = await getJson<Approximate>(`${BASE}/approximateTerm.json?term=${encodeURIComponent(name)}&maxEntries=${MAX_CHOICES}`);
  const byCode = new Map<string, Code>();
  for (const { rxcui, name: display, source } of approximateGroup.candidate ?? []) {
    if (source === 'RXNORM' && display && !byCode.has(rxcui)) byCode.set(rxcui, { system: SYSTEM, code: rxcui, display });
  }
  return [...byCode.values()].slice(0, MAX_CHOICES);
}
