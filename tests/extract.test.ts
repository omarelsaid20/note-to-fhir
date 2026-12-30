import Anthropic from '@anthropic-ai/sdk';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { seedPatients } from '../db/seed';
import { POST } from '@/app/api/extract/route';
import { ExtractionError, extractFacts } from '@/lib/ai/extract-facts';
import type { Facts } from '@/lib/ai/facts';
import { getPool } from '@/lib/db/pool';

// No test here calls the real Claude API: fetch is replaced and any other request fails.
const FACTS: Facts = { conditions: [{ quote: 'Known asthma', name: 'asthma', assertion: 'present', clinicalStatus: null }], observations: [], medications: [] };
const PATIENT = '00000000-0000-4000-8000-000000000001';
const NOTE = 'Known asthma. SECRET-NOTE-TEXT';

const claude = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const reply = (text: string, stop_reason = 'end_turn') =>
  Response.json({
    id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', stop_reason, stop_sequence: null,
    content: text ? [{ type: 'text', text }] : [], usage: { input_tokens: 1, output_tokens: 1 },
  });
const apiError = (status: number, type: string) => Response.json({ type: 'error', error: { type, message: type } }, { status });
const client = new Anthropic({ apiKey: 'test-key', maxRetries: 0, fetch: (url, init) => claude(String(url), init ?? {}) });

let log: ReturnType<typeof vi.spyOn>;
beforeAll(() => seedPatients(getPool()));
beforeEach(() => {
  claude.mockReset();
  log?.mockRestore();
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => getPool().end());

describe('extractFacts', () => {
  test('sends the note to Sonnet with a schema and returns the facts', async () => {
    claude.mockResolvedValue(reply(JSON.stringify(FACTS)));

    expect(await extractFacts(NOTE, client)).toEqual(FACTS);

    const body = JSON.parse(claude.mock.calls[0]![1].body as string);
    expect(body.model).toBe('claude-sonnet-5-6');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(JSON.stringify(body.messages)).toContain('SECRET-NOTE-TEXT');
  });

  test.each([
    ['refusal', '', /declined/],
    ['max_tokens', '{"conditions": [', /too long/],
    ['schema_enforcement_failed', '{"conditions"', /try again/i],
    ['end_turn', '', /try again/i],
    ['end_turn', '{"conditions": []}', /try again/i],
  ])('stop reason %s with text %j is a clear error, never partial facts', async (stop, text, message) => {
    claude.mockResolvedValue(reply(text, stop));
    const error = await extractFacts(NOTE, client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExtractionError);
    expect((error as Error).message).toMatch(message);
  });

  test.each([
    [401, 'authentication_error', /API key/],
    [429, 'rate_limit_error', /too many requests/i],
    [400, 'invalid_request_error', /refused the request/],
    [529, 'overloaded_error', /not available/],
  ])('API error %d is explained without logging the note', async (status, type, message) => {
    claude.mockResolvedValue(apiError(status, type));
    await expect(extractFacts(NOTE, client)).rejects.toThrow(message);
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET-NOTE-TEXT');
    expect(JSON.stringify(log.mock.calls)).not.toContain('test-key');
  });

  test('no connection is explained', async () => {
    claude.mockRejectedValue(new TypeError('offline'));
    await expect(extractFacts(NOTE, client)).rejects.toThrow(/could not be reached/);
  });
});

describe('POST /api/extract', () => {
  const post = (body: unknown, type = 'application/json') =>
    POST(new Request('http://127.0.0.1:3000/api/extract', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

  // The route makes its own client, which uses the global fetch.
  beforeEach(() => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    vi.stubGlobal('fetch', (url: string | URL, init?: RequestInit) => claude(String(url), init ?? {}));
    return () => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    };
  });

  test('returns drafts for the chosen patient', async () => {
    claude.mockResolvedValue(reply(JSON.stringify(FACTS)));
    const response = await post({ patientId: PATIENT, note: NOTE });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.notSaved).toEqual([]);
    expect(body.drafts[0]).toMatchObject({ resource: { resourceType: 'Condition', subject: { reference: `Patient/${PATIENT}` } }, source: { text: 'Known asthma' } });
  });

  test.each([
    [{ patientId: PATIENT, note: '   ' }, 400, /Paste a note/],
    [{ patientId: PATIENT, note: 'x'.repeat(20_001) }, 400, /too long/],
    [{ note: NOTE }, 400, /patient/i],
    ['not json', 400, /JSON/],
    [{ patientId: '00000000-0000-4000-8000-00000000dead', note: NOTE }, 404, /patient/i],
  ])('bad input is refused before Claude is called (%#)', async (body, status, message) => {
    const response = await post(body);
    expect(response.status).toBe(status);
    expect((await response.json()).error).toMatch(message);
    expect(claude).not.toHaveBeenCalled();
  });

  test('a form post from another website is refused', async () => {
    const response = await post(JSON.stringify({ patientId: PATIENT, note: NOTE }), 'text/plain');
    expect(response.status).toBe(415);
    expect(claude).not.toHaveBeenCalled();
  });

  test('a Claude failure gives a clear message', async () => {
    claude.mockResolvedValue(apiError(401, 'authentication_error'));
    const response = await post({ patientId: PATIENT, note: NOTE });
    expect(response.status).toBe(502);
    expect((await response.json()).error).toMatch(/API key/);
  });
});
