/** Sends JSON to our own API. Never throws: a lost connection becomes a normal error message. */
export async function postJson<T>(url: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string; data?: unknown }> {
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    return response.ok ? { ok: true, data } : { ok: false, error: data.error ?? 'Something went wrong', data };
  } catch {
    return { ok: false, error: 'The app did not answer. Check that it is still running' };
  }
}
