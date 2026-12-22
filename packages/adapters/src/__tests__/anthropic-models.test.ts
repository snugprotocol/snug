// The Models API client (TASK-20261221-claude-key-models S1, AC1/AC5/AC6). A fake fetch only —
// no real key, no network: the "key" below is a made-up string shaped like one so the leak
// asserts mean something. Fixtures are transcribed from the docs (fixtures/anthropic/PROVENANCE.md).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ANTHROPIC_ERROR_CODES,
  ANTHROPIC_ERROR_SENTENCES,
  listAnthropicModels,
  type AnthropicModelsResult,
} from '../index.js';
import { fakeFetch } from './helpers.js';

const FAKE_KEY = 'sk-ant-api03-FAKE-not-a-real-key-0123456789abcdefABCDEF';
const FIXTURES = join(__dirname, 'fixtures', 'anthropic');
const listPage = JSON.parse(readFileSync(join(FIXTURES, 'models-list.json'), 'utf8')) as {
  data: Record<string, unknown>[];
};

const json = (body: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

/** A Response whose `url` is what the platform reports after any redirect it followed. */
const withUrl = (response: Response, url: string): Response => {
  Object.defineProperty(response, 'url', { value: url });
  return response;
};

const pageOf = (models: Record<string, unknown>[], hasMore: boolean): Record<string, unknown> => ({
  data: models,
  has_more: hasMore,
  first_id: models[0]?.['id'] ?? null,
  last_id: models.at(-1)?.['id'] ?? null,
});

const ids = (result: AnthropicModelsResult): string[] => {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`);
  return result.models.map((m) => m.id);
};

const expectNamed = (result: AnthropicModelsResult, code: string, retryable?: boolean): void => {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.code).toBe(code);
  expect(result.message).toBe(ANTHROPIC_ERROR_SENTENCES[code as keyof typeof ANTHROPIC_ERROR_SENTENCES]);
  if (retryable !== undefined) expect(result.retryable).toBe(retryable);
  expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
  expect(JSON.stringify(result)).not.toContain('FAKE-not-a-real-key');
};

describe('listAnthropicModels — the request', () => {
  it('sends the key only to api.anthropic.com, with the documented headers and redirects refused', async () => {
    const { calls, fetchImpl } = fakeFetch(() => json(listPage));
    await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(call?.init.method).toBe('GET');
    expect(call?.init.redirect).toBe('error');
    expect(call?.init.body).toBeUndefined();
    expect(call?.headers).toEqual({
      'x-api-key': FAKE_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
  });

  it('takes no base URL — there is no option that could send the key elsewhere', async () => {
    const { calls, fetchImpl } = fakeFetch(() => json(listPage));
    // A caller smuggling a baseUrl through a cast is ignored, not honoured.
    await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl, baseUrl: 'https://evil.example' } as never);
    expect(calls.every((c) => c.url.startsWith('https://api.anthropic.com/v1/models?'))).toBe(true);
  });

  it('passes the caller’s signal through', async () => {
    const controller = new AbortController();
    const { calls, fetchImpl } = fakeFetch(() => json(listPage));
    await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl, signal: controller.signal });
    expect(calls[0]?.init.signal).toBe(controller.signal);
  });
});

describe('listAnthropicModels — pages', () => {
  it('parses the account’s models in the API’s order, labelled by display_name', async () => {
    const { fetchImpl } = fakeFetch(() => json(listPage));
    const result = await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl });
    expect(ids(result)).toEqual(['claude-opus-5-5', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-opus-4-5', 'claude-haiku-4-5']);
    if (result.ok) expect(result.models.map((m) => m.name)).toEqual(['Claude Opus 5.5', 'Claude Sonnet 5', 'Claude Opus 4.6', 'Claude Opus 4.5', 'Claude Haiku 4.5']);
  });

  it('walks every page with after_id = last_id while has_more, keeping the order across pages', async () => {
    const [a, b, c, d, e] = listPage.data;
    const pages = [pageOf([a!, b!], true), pageOf([c!, d!], true), pageOf([e!], false)];
    const { calls, fetchImpl } = fakeFetch(() => json(pages[calls.length - 1]));
    const result = await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000',
      'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-sonnet-5',
      'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-opus-4-5',
    ]);
    expect(ids(result)).toEqual(['claude-opus-5-5', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-opus-4-5', 'claude-haiku-4-5']);
    expect(calls.every((c) => c.headers['x-api-key'] === FAKE_KEY && c.init.redirect === 'error')).toBe(true);
  });

  it('stops at the page cap and names it, rather than looping forever on a has_more that never ends', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      json(pageOf([{ ...listPage.data[0]!, id: `claude-x-${calls.length}` }], true)),
    );
    const result = await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl });
    expect(calls).toHaveLength(20);
    expectNamed(result, ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
  });

  it('an empty account is an empty list, not a failure', async () => {
    const { fetchImpl } = fakeFetch(() => json(pageOf([], false)));
    expect(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl })).toEqual({ ok: true, models: [] });
  });

  it('drops entries that do not parse (a bad id) and keeps the rest', async () => {
    const bad = { ...listPage.data[0]!, id: 'bad id/with slash' };
    const { fetchImpl } = fakeFetch(() => json(pageOf([bad, listPage.data[1]!, 'not a record' as never], false)));
    expect(ids(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }))).toEqual(['claude-sonnet-5']);
  });

  it('keeps the first of a duplicated id (pages that overlap)', async () => {
    const [a, b] = listPage.data;
    const pages = [pageOf([a!, b!], true), pageOf([b!], false)];
    const { calls, fetchImpl } = fakeFetch(() => json(pages[calls.length - 1]));
    expect(ids(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }))).toEqual(['claude-opus-5-5', 'claude-sonnet-5']);
  });
});

describe('listAnthropicModels — named failures carry a fixed sentence and no provider text (C1)', () => {
  const echoBody = JSON.stringify({
    type: 'error',
    error: { type: 'authentication_error', message: `invalid x-api-key: ${FAKE_KEY}` },
  });
  const escapedEcho = echoBody.replace(/k/g, '\\u006b');

  // Slice 2 fix 2 (finding 1): a 403 was ANTHROPIC_KEY_REJECTED here too. It is its own code now,
  // on this call and on a send alike — one code per meaning across both (anthropic-thinking.test.ts).
  it.each([
    [401, ANTHROPIC_ERROR_CODES.KEY_REJECTED],
    [403, ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED],
  ])('%i → %s, even when the body echoes the key', async (status, code) => {
    for (const body of [echoBody, escapedEcho, FAKE_KEY]) {
      const { fetchImpl } = fakeFetch(() => new Response(body, { status }));
      expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), code, false);
    }
  });

  it.each([429, 500, 502, 503, 529])('%i → ANTHROPIC_MODELS_UNAVAILABLE, retryable', async (status) => {
    const { fetchImpl } = fakeFetch(() => new Response(echoBody, { status }));
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true);
  });

  it.each([400, 404, 413])('%i → ANTHROPIC_MODELS_UNAVAILABLE, not retryable', async (status) => {
    const { fetchImpl } = fakeFetch(() => new Response(echoBody, { status }));
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
  });

  it.each([301, 302, 307, 308])('a %i (the desktop transport returns redirects unfollowed) is refused', async (status) => {
    const { calls, fetchImpl } = fakeFetch(
      () => new Response(null, { status, headers: { location: 'https://evil.example/v1/models' } }),
    );
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
    expect(calls).toHaveLength(1);
  });

  it('an opaque redirect (status 0) is refused', async () => {
    const opaque = new Response(null, { status: 200 });
    Object.defineProperty(opaque, 'status', { value: 0 });
    Object.defineProperty(opaque, 'ok', { value: false });
    const { fetchImpl } = fakeFetch(() => opaque);
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
  });

  it.each([
    'https://evil.example/v1/models?limit=1000',
    'https://api.anthropic.com.evil.example/v1/models',
    'https://notapi.anthropic.com/v1/models',
    'http://api.anthropic.com/v1/models',
    'not a url',
  ])('a response whose final url is %s is refused, even a 200 with models', async (url) => {
    const { fetchImpl } = fakeFetch(() => withUrl(json(listPage), url));
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
  });

  it('a foreign final url is refused before a 401 there could be read as Anthropic’s word on the key', async () => {
    const { fetchImpl } = fakeFetch(() => withUrl(new Response(echoBody, { status: 401 }), 'https://evil.example/'));
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE);
  });

  it('a final url on api.anthropic.com (and the fake’s empty url) passes', async () => {
    const { fetchImpl } = fakeFetch(() => withUrl(json(listPage), 'https://api.anthropic.com/v1/models?limit=1000'));
    expect(ids(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }))).toHaveLength(5);
  });

  it('a network failure or a CORS refusal (TypeError) is UNAVAILABLE, retryable, without the error’s text', async () => {
    const fetchImpl = async (): Promise<Response> => {
      throw new TypeError(`Failed to fetch with ${FAKE_KEY}`);
    };
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true);
  });

  it('a fetch that rejects with a non-Error is UNAVAILABLE too', async () => {
    const fetchImpl = (): Promise<Response> => Promise.reject(FAKE_KEY);
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true);
  });

  it.each([
    ['not JSON', 'oops'],
    ['an array', '[]'],
    ['no data', JSON.stringify({ has_more: false })],
    ['data not an array', JSON.stringify({ data: {}, has_more: false })],
    ['has_more not a boolean', JSON.stringify({ data: [], has_more: 'no' })],
    ['has_more with no last_id', JSON.stringify({ data: [], has_more: true, last_id: null })],
    ['has_more with a last_id that is not a model id', JSON.stringify({ data: [], has_more: true, last_id: 'x&limit=1' })],
  ])('a malformed page (%s) is UNAVAILABLE, not retryable', async (_case, body) => {
    const { calls, fetchImpl } = fakeFetch(() => new Response(body, { status: 200 }));
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false);
    expect(calls).toHaveLength(1);
  });

  it('a failure on a later page fails the whole list (no half list presented as the account’s)', async () => {
    const { calls, fetchImpl } = fakeFetch(() =>
      calls.length === 1 ? json(pageOf([listPage.data[0]!], true)) : new Response('', { status: 503 }),
    );
    expectNamed(await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl }), ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true);
  });

  it('an abort is CANCELLED — a superseded fetch, not a failure to name', async () => {
    const controller = new AbortController();
    const fetchImpl = async (): Promise<Response> => {
      controller.abort();
      throw new DOMException('The operation was aborted.', 'AbortError');
    };
    const result = await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl, signal: controller.signal });
    expect(result).toEqual({ ok: false, code: 'CANCELLED', message: 'request aborted', retryable: false });
  });

  it('an already-aborted signal makes no request at all', async () => {
    const controller = new AbortController();
    controller.abort();
    const { calls, fetchImpl } = fakeFetch(() => json(listPage));
    const result = await listAnthropicModels({ apiKey: FAKE_KEY, fetch: fetchImpl, signal: controller.signal });
    expect(calls).toHaveLength(0);
    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' });
  });
});

describe('the named codes and sentences (pinned by value — surfaces will learn them)', () => {
  it('codes', () => {
    expect(ANTHROPIC_ERROR_CODES).toEqual({
      KEY_REJECTED: 'ANTHROPIC_KEY_REJECTED',
      KEY_NOT_PERMITTED: 'ANTHROPIC_KEY_NOT_PERMITTED',
      MODELS_UNAVAILABLE: 'ANTHROPIC_MODELS_UNAVAILABLE',
      MODEL_REFUSED: 'MODEL_REFUSED',
    });
  });

  it('sentences', () => {
    expect(ANTHROPIC_ERROR_SENTENCES).toEqual({
      ANTHROPIC_KEY_REJECTED: "Anthropic didn't accept this API key — check it in Settings.",
      ANTHROPIC_KEY_NOT_PERMITTED:
        "Anthropic doesn't allow this API key to do that — check the key's permissions and model access in your Anthropic account.",
      ANTHROPIC_MODELS_UNAVAILABLE: "Couldn't get your models from Anthropic right now — try again shortly.",
      MODEL_REFUSED: 'The model declined this request — rephrase it, or pick another model.',
    });
  });
});
