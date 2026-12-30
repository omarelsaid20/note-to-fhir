import { afterEach, describe, expect, test, vi } from 'vitest';
import { lookupTest } from '@/lib/terminology/loinc';
import { lookupDrug } from '@/lib/terminology/rxnorm';

// Reply shapes copied from the real services on 2026-12-30.
type Replies = Record<string, unknown>;

/** Answers a request with the first reply whose key is part of the URL. */
function stubService(replies: Replies) {
  const fetch = vi.fn(async (url: string | URL) => {
    const key = Object.keys(replies).find((part) => String(url).includes(part));
    if (!key) throw new Error(`Unexpected request: ${url}`);
    return Response.json(replies[key]);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

describe('RxNorm', () => {
  test('an exact name gives one code with its official name', async () => {
    stubService({
      '/rxcui.json?name=HCTZ': { idGroup: { rxnormId: ['5487'] } },
      '/rxcui/5487/properties.json': { properties: { rxcui: '5487', name: 'hydrochlorothiazide' } },
    });
    expect(await lookupDrug('HCTZ')).toEqual({
      match: { system: 'http://www.nlm.nih.gov/research/umls/rxnorm', code: '5487', display: 'hydrochlorothiazide' },
      choices: [],
    });
  });

  test('a misspelled name gives choices, never a match', async () => {
    stubService({
      '/rxcui.json': { idGroup: {} },
      '/approximateTerm.json': {
        approximateGroup: {
          candidate: [
            { rxcui: '6809', source: 'GS' },
            { rxcui: '6809', name: 'metformin', source: 'RXNORM' },
            { rxcui: '6809', name: 'METFORMIN', source: 'VANDF' },
            { rxcui: '861007', name: 'metformin 500 MG', source: 'RXNORM' },
          ],
        },
      },
    });
    const result = await lookupDrug('metformn');
    expect(result.match).toBeUndefined();
    expect(result.choices.map((c) => [c.code, c.display])).toEqual([
      ['6809', 'metformin'],
      ['861007', 'metformin 500 MG'],
    ]);
  });

  test('a name with two codes gives choices, never a match', async () => {
    stubService({
      '/rxcui.json': { idGroup: { rxnormId: ['1', '2'] } },
      '/rxcui/1/': { properties: { rxcui: '1', name: 'one' } },
      '/rxcui/2/': { properties: { rxcui: '2', name: 'two' } },
    });
    const result = await lookupDrug('ambiguous');
    expect(result.match).toBeUndefined();
    expect(result.choices.map((c) => c.code)).toEqual(['1', '2']);
  });
});

describe('LOINC', () => {
  test('only an exact name is a match, wherever it is in the list', async () => {
    stubService({
      'loinc_items': [3, ['96608-5', '8480-6', '87739-9'], null, [['Systolic blood pressure mean'], ['Systolic blood pressure'], ['Systolic blood pressure--W exercise']]],
    });
    expect(await lookupTest('systolic blood pressure')).toEqual({
      match: { system: 'http://loinc.org', code: '8480-6', display: 'Systolic blood pressure' },
      choices: [],
    });
  });

  test('without an exact name it gives a few choices and skips deprecated codes', async () => {
    stubService({
      'loinc_items': [2, ['55454-3', '4548-4'], null, [['Deprecated Hemoglobin A1c in Blood'], ['Hemoglobin A1c/Hemoglobin.total in Blood']]],
    });
    const result = await lookupTest('Hemoglobin A1c');
    expect(result.match).toBeUndefined();
    expect(result.choices.map((c) => c.code)).toEqual(['4548-4']);
  });
});

describe('both services', () => {
  test('a service that is down is reported, not thrown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 503 })));
    expect(await lookupDrug('down1')).toEqual({ choices: [], failed: true });
    expect(await lookupTest('down1')).toEqual({ choices: [], failed: true });
  });

  test('the same lookup is only sent once, but a failed one is tried again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await lookupTest('cached test');
    const fetch = stubService({ 'loinc_items': [0, [], null, []] });
    await lookupTest('cached test');
    await lookupTest('cached test');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
