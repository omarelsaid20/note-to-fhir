export interface Code {
  system: string;
  code: string;
  display: string;
}

export interface LookupResult {
  /** Set only when the service has exactly one entry with this exact name. */
  match?: Code;
  /** Similar entries for a human to pick from. Never used automatically. */
  choices: Code[];
  /** The service could not be reached. */
  failed?: true;
}

export const MAX_CHOICES = 5;

// NLM asks callers to cache results for 12 to 24 hours.
const CACHE_MS = 12 * 60 * 60 * 1000;
const cache = new Map<string, { value: unknown; expires: number }>();

export async function getJson<T>(url: string): Promise<T> {
  const cached = cache.get(url);
  if (cached && cached.expires > Date.now()) return cached.value as T;

  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const value = (await response.json()) as T;
  cache.set(url, { value, expires: Date.now() + CACHE_MS });
  return value;
}

/** A lookup problem must not stop the extraction: the fact simply stays without a code. */
export async function safely(lookup: () => Promise<LookupResult>): Promise<LookupResult> {
  try {
    return await lookup();
  } catch (error) {
    console.error('Code lookup failed:', error instanceof Error ? error.message : 'unknown error');
    return { choices: [], failed: true };
  }
}
