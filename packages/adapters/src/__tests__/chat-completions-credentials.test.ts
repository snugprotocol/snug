// chat-completions-credentials.test.ts — TASK-20261221-proven-updates S20 (C1; closes R-129).
//
// The Chat Completions route — the OpenAI key option, the local-model option, the hub server
// and the kit's runner all build this one adapter — used to answer a failed call with
// `HTTP <status>: ` and the first 200 characters of the provider's RAW body: no scrub, no
// 401/403 rule. A provider repeats the bearer it was sent in its 401 (measured 2026-10-23,
// `docs/security/threat-model-delta-chatgpt-plan.md`), and that message is what an app frame, a
// scheduled step's hidden frame and a hub's clients read. These rows pin the route's new truth:
//
//   401 / 403   a NAMED result and one fixed sentence — the body is never read;
//   any other   the excerpt the message keeps goes through the package's own key scrub BEFORE
//   status      the cap: the bearer replaced where it stands, nothing forwarded when a run of
//               `KEY_FRAGMENT_MIN` of its characters is still there (a masked or re-encoded
//               echo), key-shaped tokens replaced — linear in the body;
//   a thrown    the same scrub (a transport's own text can quote a header value);
//   fetch
//   the stream  never carried provider text on this route — pinned so it cannot start to.
//
// No real key and no network: the key below is made up, and every answer is a fake fetch's.

import { describe, expect, it } from 'vitest';

import { CHAT_COMPLETIONS_ERROR_CODES, CHAT_COMPLETIONS_ERROR_SENTENCES } from '../errors.js';
import { KEY_FRAGMENT_MIN, echoesKey } from '../key-scrub.js';
import { localAdapter } from '../local.js';
import { openaiAdapter } from '../openai.js';
import type { AdapterResult } from '../types.js';
import { block, fakeFetch, sseResponse } from './helpers.js';
import { jsonError } from './seam-streams.js';

/** Made up for this file — never a real key. */
const FAKE_KEY = 'sk-proj-FAKE-not-a-real-key-0123456789abcdefABCDEF';
/** Another made-up key the adapter was never given. */
const OTHER_KEY = 'sk-svcacct-SOME-OTHER-made-up-key-zyxwvu9876543210';
/** The provider's masked form: the first characters and the last four around a run of `*`. */
const MASKED = `${FAKE_KEY.slice(0, 8)}${'*'.repeat(FAKE_KEY.length - 12)}${FAKE_KEY.slice(-4)}`;
const ESCAPED = [...FAKE_KEY].map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };

/** The measured shape of the provider's 401 body, around whatever it repeats. */
const invalidKeyBody = (echo: string): string =>
  JSON.stringify({ error: { message: `Incorrect API key provided: ${echo}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: 'invalid_request_error', param: null, code: 'invalid_api_key' } });

const fragmentsOf = (key: string, length: number): string[] => Array.from({ length: Math.max(0, key.length - length + 1) }, (_, at) => key.slice(at, at + length));
const KEY_FRAGMENTS = fragmentsOf(FAKE_KEY, 6);

/** Nothing of the key in anything the result carries: not whole, not a run of six, not its masked ends. */
function expectNoKey(result: AdapterResult): void {
  const all = JSON.stringify(result);
  expect(all).not.toContain(FAKE_KEY);
  expect(KEY_FRAGMENTS.filter((fragment) => all.includes(fragment))).toEqual([]);
  expect(all).not.toContain(`${FAKE_KEY.slice(-4)}.`);
}

function send(respond: () => Response, options: { apiKey?: string; baseUrl?: string } = {}): Promise<AdapterResult> {
  const { fetchImpl } = fakeFetch(respond);
  return openaiAdapter({ apiKey: options.apiKey ?? FAKE_KEY, fetch: fetchImpl, ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}) }).complete(hi);
}

const KEY_REJECTED = { ok: false, code: 'OPENAI_KEY_REJECTED', message: 'OpenAI refused this API key — check it in Settings, and its permissions in your OpenAI account.', retryable: false };
const KEY_NOT_PERMITTED = {
  ok: false,
  code: 'OPENAI_KEY_NOT_PERMITTED',
  message: "OpenAI refused this request (HTTP 403) — it does that for a key or a region it doesn't allow. Check the key's access in your OpenAI account.",
  retryable: false,
};
const ENDPOINT_UNAUTHORIZED = {
  ok: false,
  code: 'MODEL_ENDPOINT_UNAUTHORIZED',
  message: "The model endpoint refused this request as not authorized (HTTP 401) — it may expect a key this request didn't carry, or doesn't accept the one it did.",
  retryable: false,
};
const ENDPOINT_FORBIDDEN = {
  ok: false,
  code: 'MODEL_ENDPOINT_FORBIDDEN',
  message: 'The model endpoint refused this request (HTTP 403) — it may not allow requests from this page (for Ollama: set OLLAMA_ORIGINS).',
  retryable: false,
};

describe('the named results of the Chat Completions route — pinned by value (surfaces may learn them)', () => {
  it('four codes, one fixed sentence each', () => {
    expect(CHAT_COMPLETIONS_ERROR_CODES).toEqual({
      KEY_REJECTED: 'OPENAI_KEY_REJECTED',
      KEY_NOT_PERMITTED: 'OPENAI_KEY_NOT_PERMITTED',
      ENDPOINT_UNAUTHORIZED: 'MODEL_ENDPOINT_UNAUTHORIZED',
      ENDPOINT_FORBIDDEN: 'MODEL_ENDPOINT_FORBIDDEN',
    });
    expect(CHAT_COMPLETIONS_ERROR_SENTENCES).toEqual({
      OPENAI_KEY_REJECTED: KEY_REJECTED.message,
      OPENAI_KEY_NOT_PERMITTED: KEY_NOT_PERMITTED.message,
      MODEL_ENDPOINT_UNAUTHORIZED: ENDPOINT_UNAUTHORIZED.message,
      MODEL_ENDPOINT_FORBIDDEN: ENDPOINT_FORBIDDEN.message,
    });
  });

  it('every code fits the protocol’s 64-character code field, and no sentence is over the frame’s message clamp', () => {
    for (const code of Object.values(CHAT_COMPLETIONS_ERROR_CODES ?? {})) expect(code.length).toBeLessThanOrEqual(64);
    for (const sentence of Object.values(CHAT_COMPLETIONS_ERROR_SENTENCES ?? {})) expect(sentence.length).toBeLessThan(200);
  });
});

describe('HTTP 401 and 403 carry no provider text at all (C1) — a masked echo defeats any value scrub', () => {
  it.each([
    ['the bearer whole (the measured shape)', invalidKeyBody(FAKE_KEY)],
    ['the bearer in part — the provider’s masked form', invalidKeyBody(MASKED)],
    ['the bearer beside other text', `upstream said: ${invalidKeyBody(FAKE_KEY)} — and Authorization: Bearer ${FAKE_KEY} was what it got`],
    ['the bearer \\u-escaped', `{"error":{"message":"Incorrect API key provided: ${ESCAPED}."}}`],
    ['a body that is not JSON', `<html><body>401 Unauthorized for ${FAKE_KEY}</body></html>`],
    ['another key-shaped string', invalidKeyBody(OTHER_KEY)],
    ['no body', ''],
  ])('a 401 whose body repeats %s is the NAMED result, exactly', async (_label, body) => {
    const result = await send(() => jsonError(401, body));
    expect(result).toEqual(KEY_REJECTED);
    expectNoKey(result);
    expect(JSON.stringify(result)).not.toContain('Incorrect API key');
    expect(JSON.stringify(result)).not.toContain(OTHER_KEY.slice(0, 16));
  });

  it.each([
    ['the bearer whole', invalidKeyBody(FAKE_KEY)],
    ['the masked form', invalidKeyBody(MASKED)],
    ['the provider’s own 403 words', '{"error":{"message":"Country, region, or territory not supported","type":"request_forbidden","code":"unsupported_country_region_territory"}}'],
  ])('a 403 whose body carries %s is the NAMED result, exactly', async (_label, body) => {
    const result = await send(() => jsonError(403, body));
    expect(result).toEqual(KEY_NOT_PERMITTED);
    expectNoKey(result);
    expect(JSON.stringify(result)).not.toContain('Country');
  });

  it('the body of a 401 or a 403 is never read', async () => {
    for (const status of [401, 403]) {
      let read = false;
      const response = jsonError(status, invalidKeyBody(FAKE_KEY));
      const text = response.text.bind(response);
      response.text = () => ((read = true), text());
      const result = await send(() => response);
      expect(result.ok).toBe(false);
      expect(read).toBe(false);
    }
  });

  it('neither is retryable, neither is classified as a limit, and the shape is errors-as-data: four keys', async () => {
    const tooLong = JSON.stringify({ error: { message: "This model's maximum context length is 128000 tokens.", code: 'context_length_exceeded' } });
    for (const status of [401, 403]) {
      const result = await send(() => jsonError(status, tooLong));
      expect(Object.keys(result)).toEqual(['ok', 'code', 'message', 'retryable']);
      expect(result).toMatchObject({ ok: false, retryable: false });
      expect(result).not.toHaveProperty('limit');
    }
  });

  it.each([
    ['another OpenAI-compatible server', { baseUrl: 'https://llm.example.test/v1' }],
    ['a host that only looks like OpenAI’s', { baseUrl: 'https://api.openai.com.example.test/v1' }],
    ['an address that is not a URL', { baseUrl: 'not a url' }],
  ])('an endpoint that is not api.openai.com (%s) is named as an ENDPOINT — truthful for a server that is not OpenAI’s', async (_label, options) => {
    expect(await send(() => jsonError(401, invalidKeyBody(FAKE_KEY)), options)).toEqual(ENDPOINT_UNAUTHORIZED);
    expect(await send(() => jsonError(403, invalidKeyBody(MASKED)), options)).toEqual(ENDPOINT_FORBIDDEN);
  });

  it('api.openai.com on any port is OpenAI', async () => {
    expect(await send(() => jsonError(401, ''), { baseUrl: 'https://api.openai.com:8443/v1' })).toEqual(KEY_REJECTED);
  });

  it('the local brain: a 401 / 403 is the endpoint refusing — with the placeholder key and with a real one (the kit’s token)', async () => {
    for (const apiKey of [undefined, FAKE_KEY]) {
      const answer = (status: number): Promise<AdapterResult> => {
        const { fetchImpl } = fakeFetch(() => jsonError(status, invalidKeyBody(apiKey ?? 'local')));
        return localAdapter({ fetch: fetchImpl, ...(apiKey !== undefined ? { apiKey } : {}) }).complete(hi);
      };
      expect(await answer(401)).toEqual(ENDPOINT_UNAUTHORIZED);
      expect(await answer(403)).toEqual(ENDPOINT_FORBIDDEN);
    }
  });
});

describe('every other status: the excerpt is scrubbed BEFORE the cap (C1)', () => {
  it.each([400, 404, 429, 500, 502, 503])('HTTP %i whose body repeats the bearer whole: replaced where it stands, the rest kept; `retryable` as before', async (status) => {
    const body = invalidKeyBody(FAKE_KEY);
    const result = await send(() => jsonError(status, body));
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: `HTTP ${status}: ${body.split(FAKE_KEY).join('***').slice(0, 200)}`,
      retryable: status === 429 || status >= 500,
    });
    expectNoKey(result);
  });

  it.each([
    ['the provider’s masked form', invalidKeyBody(MASKED)],
    ['its first twelve characters', `{"error":{"message":"key ${FAKE_KEY.slice(0, 12)}… is over its rate limit"}}`],
    ['its last twelve characters', `{"error":{"message":"key …${FAKE_KEY.slice(-12)} is over its rate limit"}}`],
    ['six characters from its middle', `{"error":{"message":"saw ${FAKE_KEY.slice(20, 26)} in the request"}}`],
    ['the whole of it \\u-escaped', `{"error":{"message":"bad key ${ESCAPED}"}}`],
    ['the whole of it percent-encoded', `{"error":{"message":"bad key ${[...FAKE_KEY].map((ch) => `%${ch.charCodeAt(0).toString(16)}`).join('')}"}}`],
    ['the whole of it, and then the masked form', `{"error":{"message":"bad key ${FAKE_KEY} (${MASKED})"}}`],
    ['part of it in a body that is not JSON', `<html>rate limited: ${FAKE_KEY.slice(4, 30)}</html>`],
  ])('a 429 that repeats the bearer in part (%s) forwards NOTHING of the body — the status alone', async (_label, body) => {
    const result = await send(() => jsonError(429, body));
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 429', retryable: true });
  });

  it('a 500 whose body is not JSON and repeats the bearer whole: replaced where it stands', async () => {
    const result = await send(() => new Response(`<html><h1>Bad gateway</h1><p>upstream rejected Bearer ${FAKE_KEY} twice: ${FAKE_KEY}</p></html>`, { status: 500 }));
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 500: <html><h1>Bad gateway</h1><p>upstream rejected Bearer *** twice: ***</p></html>', retryable: true });
  });

  it('a key written with JSON’s own escapes (`\\/`) is read as the decoder reads it: nothing is forwarded', async () => {
    // Made up, and shaped so that no six characters of it stand together without a slash.
    const slashed = 'ab/cd/ef/gh/ij/kl/mn/op/qr/st/uv/wx/yz/01/23/45';
    const body = `{"error":{"message":"bad key ${slashed.split('/').join('\\/')}"}}`;
    expect(JSON.parse(body).error.message).toContain(slashed);
    expect(await send(() => jsonError(500, body), { apiKey: slashed })).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 500', retryable: true });
    // …and the same key written plainly is replaced where it stands, as any key is.
    const plain = JSON.stringify({ error: { message: `bad key ${slashed}` } });
    expect(plain).toContain(slashed);
    expect(await send(() => jsonError(500, plain), { apiKey: slashed })).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: 'HTTP 500: {"error":{"message":"bad key ***"}}',
      retryable: true,
    });
  });

  it('a key-shaped string the adapter never saw is replaced too — and ordinary words that hold "sk-" are not', async () => {
    const body = `{"error":{"message":"upstream key ${OTHER_KEY} was refused; the task-completion_tokens and disk-quota-exceeded counters are fine"}}`;
    const result = await send(() => jsonError(500, body));
    expect(result).toMatchObject({ message: 'HTTP 500: {"error":{"message":"upstream key *** was refused; the task-completion_tokens and disk-quota-exceeded counters are fine"}}' });
  });

  it('a key that straddles the cap leaves no prefix behind (redact, THEN cap)', async () => {
    const lead = 'x'.repeat(190);
    const result = await send(() => new Response(`${lead}${FAKE_KEY} tail`, { status: 500 }));
    // The key begins at character 190 of the raw body and ends past its 200th.
    expect(result).toMatchObject({ message: `HTTP 500: ${lead}*** tail` });
    expectNoKey(result);
  });

  it('a body with no key in it is today’s message, untouched: the first 200 characters of the raw body', async () => {
    const body = JSON.stringify({ error: { message: `The model \`gpt-nope\` does not exist or you do not have access to it. ${'x'.repeat(300)}`, type: 'invalid_request_error', code: 'model_not_found' } });
    expect(await send(() => jsonError(404, body))).toEqual({ ok: false, code: 'HOST_ERROR', message: `HTTP 404: ${body.slice(0, 200)}`, retryable: false });
  });

  it('the limit classifier still reads the body as it did: a 400 that repeats the bearer is classified, and its message is scrubbed', async () => {
    const message = `This model's maximum context length is 128000 tokens (key ${FAKE_KEY}).`;
    const whole = await send(() => jsonError(400, { error: { message, type: 'invalid_request_error', code: 'context_length_exceeded' } }));
    expect(whole).toMatchObject({ ok: false, code: 'HOST_ERROR', retryable: false, limit: { kind: 'context', max: 128_000 } });
    expectNoKey(whole);
    // A partial echo withholds the excerpt — and the limit is still named, from the structured code and the number.
    const partial = await send(() => jsonError(400, { error: { message: message.replace(FAKE_KEY, MASKED), code: 'context_length_exceeded' } }));
    expect(partial).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 400', retryable: false, limit: { kind: 'context', max: 128_000 } });
  });
});

describe('the fragment length: six characters of the key are an echo of it, five are not — pinned', () => {
  it('KEY_FRAGMENT_MIN is 6', () => {
    expect(KEY_FRAGMENT_MIN).toBe(6);
  });

  it('five characters of the key pass; six withhold the body', async () => {
    const five = await send(() => new Response(`saw ${FAKE_KEY.slice(20, 25)} here`, { status: 500 }));
    expect(five).toMatchObject({ message: `HTTP 500: saw ${FAKE_KEY.slice(20, 25)} here` });
    const six = await send(() => new Response(`saw ${FAKE_KEY.slice(20, 26)} here`, { status: 500 }));
    expect(six).toMatchObject({ message: 'HTTP 500' });
  });

  it('echoesKey — the same rule, for a caller that holds a key and a text (the app boundary)', () => {
    expect(echoesKey(`refused ${FAKE_KEY}`, FAKE_KEY)).toBe(true);
    expect(echoesKey(`refused ${MASKED}`, FAKE_KEY)).toBe(true);
    expect(echoesKey(`refused ${ESCAPED}`, FAKE_KEY)).toBe(true);
    expect(echoesKey(`refused ${FAKE_KEY.slice(20, 26)}`, FAKE_KEY)).toBe(true);
    expect(echoesKey(`refused ${FAKE_KEY.slice(20, 25)}`, FAKE_KEY)).toBe(false);
    expect(echoesKey('rate limit reached', FAKE_KEY)).toBe(false);
    // A key shorter than a fragment is an echo only whole; no key is no echo.
    expect(echoesKey('the abc of it', 'abc')).toBe(true);
    expect(echoesKey('the ab of it', 'abc')).toBe(false);
    expect(echoesKey('anything', '')).toBe(false);
  });
});

describe('the local brain’s placeholder is not a credential; a key it was GIVEN is', () => {
  const answer = (body: string, apiKey?: string): Promise<AdapterResult> => {
    const { fetchImpl } = fakeFetch(() => new Response(body, { status: 500 }));
    return localAdapter({ fetch: fetchImpl, ...(apiKey !== undefined ? { apiKey } : {}) }).complete(hi);
  };

  it('with no key given, the word "local" stays in a person’s own diagnostics', async () => {
    expect(await answer('could not load the local model: localhost:11434 is busy')).toMatchObject({ message: 'HTTP 500: could not load the local model: localhost:11434 is busy' });
  });

  it('with no key given, a key-shaped string is still replaced', async () => {
    expect(await answer(`upstream refused ${OTHER_KEY}`)).toMatchObject({ message: 'HTTP 500: upstream refused ***' });
  });

  it('a key the caller gave (the kit’s runner token) is scrubbed like any bearer — whole, and in part', async () => {
    const token = 'kit-token-FAKE-0123456789abcdef-made-up';
    expect(await answer(`bad token ${token}`, token)).toMatchObject({ message: 'HTTP 500: bad token ***' });
    expect(await answer(`bad token ${token.slice(0, 14)}…`, token)).toMatchObject({ message: 'HTTP 500' });
    // …even when the caller's key is the very word the placeholder is.
    expect(await answer('the local model is busy', 'local')).toMatchObject({ message: 'HTTP 500: the *** model is busy' });
  });
});

describe('a thrown fetch goes through the same scrub (a transport’s own text can quote the header it refused)', () => {
  const thrown = (text: string, apiKey = FAKE_KEY): Promise<AdapterResult> => openaiAdapter({ apiKey, fetch: () => Promise.reject(new TypeError(text)) }).complete(hi);

  it('the bearer whole: replaced', async () => {
    expect(await thrown(`Headers.append: "Bearer ${FAKE_KEY}" is an invalid header value.`)).toEqual({
      ok: false,
      code: 'NETWORK_ERROR',
      message: 'Headers.append: "Bearer ***" is an invalid header value.',
      retryable: true,
    });
  });

  it('the bearer in part: the text is withheld and the result reads as any network failure', async () => {
    expect(await thrown(`invalid header value near ${FAKE_KEY.slice(0, 20)}`)).toEqual({ ok: false, code: 'NETWORK_ERROR', message: 'network request failed', retryable: true });
  });

  it('words with no key in them are kept, capped', async () => {
    expect(await thrown('Failed to fetch')).toEqual({ ok: false, code: 'NETWORK_ERROR', message: 'Failed to fetch', retryable: true });
    expect(await thrown('y'.repeat(900))).toMatchObject({ message: 'y'.repeat(200) });
  });

  it('the local brain’s set-up hint wraps the SCRUBBED text', async () => {
    const adapter = localAdapter({ apiKey: FAKE_KEY, fetch: () => Promise.reject(new TypeError(`bad header Bearer ${FAKE_KEY}`)) });
    const result = await adapter.complete(hi);
    expect(result).toMatchObject({ ok: false, code: 'NETWORK_ERROR', retryable: true });
    if (result.ok) return;
    expect(result.message.endsWith('(bad header Bearer ***)')).toBe(true);
    expectNoKey(result);
  });
});

// These rows are green before and after S20: the stream never carried a provider's words on
// this route. They are here so that it cannot start to without a row going red.
describe('the stream carries no provider text into a failure (pinned as it already was)', () => {
  it('an error object in the middle of a stream that repeats the bearer: STREAM_DROPPED, its fixed words, the partial text kept', async () => {
    const stream =
      block(null, '{"choices":[{"index":0,"delta":{"content":"Part"}}]}') +
      block(null, JSON.stringify({ error: { message: `Incorrect API key provided: ${FAKE_KEY}.`, code: 'invalid_api_key' } })) +
      block('error', JSON.stringify({ error: { message: `Bearer ${FAKE_KEY}` } }));
    const result = await send(() => sseResponse(stream));
    expect(result).toEqual({ ok: false, code: 'STREAM_DROPPED', message: 'stream ended before completion', retryable: true, partialText: 'Part' });
    expectNoKey(result);
  });

  it('a 200 whose body is an error object and no stream: STREAM_DROPPED, its fixed words', async () => {
    const result = await send(() => new Response(invalidKeyBody(FAKE_KEY), { status: 200, headers: { 'content-type': 'application/json' } }));
    expect(result).toEqual({ ok: false, code: 'STREAM_DROPPED', message: 'stream ended before completion', retryable: true });
    expectNoKey(result);
  });

  it('a stream that errors while it is read: STREAM_DROPPED — the thrown text is not forwarded', async () => {
    const failing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError(`socket closed while sending Bearer ${FAKE_KEY}`));
      },
    });
    const result = await send(() => new Response(failing, { status: 200 }));
    expect(result).toEqual({ ok: false, code: 'STREAM_DROPPED', message: 'stream ended before completion', retryable: true });
  });
});

const MILLION = 1_000_000;
const runOf = (unit: string, length = MILLION): string => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

describe('megabyte bodies: the scrub is linear in what a provider sends (each row is a million characters, inside the test’s own clock)', () => {
  const NOT_A_KEY = 'placeholder-not-a-key';
  // [label, the adapter's key, the body, what is forwarded of it — undefined: its first 200 characters, untouched]
  const rows: [string, string, () => string, string?][] = [
    ['backslashes', FAKE_KEY, () => runOf('\\')],
    ['backslashes, each before a u and three hex digits', FAKE_KEY, () => runOf('\\u004')],
    ['percent escapes four layers deep', FAKE_KEY, () => runOf('%2525252541')],
    ['hex entities at their digit bound', FAKE_KEY, () => runOf('&#xFFFFFF')],
    ['five characters of the key, over and over (never six)', FAKE_KEY, () => runOf(FAKE_KEY.slice(13, 18))],
    ['the key shape’s prefix, over and over: one key-shaped token', NOT_A_KEY, () => runOf('sk-'), '***'],
    ['the key shape’s prefix before seven characters, over and over (never eight)', NOT_A_KEY, () => runOf('sk-abcdefg ')],
    ['the key shape’s prefix inside a word, over and over (never at a word’s start)', NOT_A_KEY, () => runOf('ask-')],
    ['-eyJ, over and over (the JWT shape begins at every one)', FAKE_KEY, () => runOf('-eyJ')],
    ['a JSON array of a hundred thousand short strings', FAKE_KEY, () => `[${runOf('"ghijklm",', MILLION - 10)}"ghijkl"]`],
    ['a JSON array nested a hundred thousand deep', FAKE_KEY, () => `${'['.repeat(100_000)}${' '.repeat(MILLION - 200_000)}${']'.repeat(100_000)}`],
    ['one JSON string of a million characters', FAKE_KEY, () => `"${'a'.repeat(MILLION - 2)}"`],
  ];

  it.each(rows)('%s', async (_label, key, makeBody, forwarded) => {
    const body = makeBody();
    expect(body).toHaveLength(MILLION);
    const result = await send(() => new Response(body, { status: 500 }), { apiKey: key });
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: `HTTP 500: ${forwarded ?? body.slice(0, 200)}`, retryable: true });
  });

  // Not linear because it stopped reading: whatever follows the million is still seen.
  it.each([
    ['backslashes, then twelve characters of the key', () => `${runOf('\\')} ${FAKE_KEY.slice(-12)}`],
    ['a JSON string of a million characters that ends in the key, \\u-escaped', () => `{"error":{"message":"${'a'.repeat(MILLION)}${ESCAPED}"}}`],
    ['percent signs, then twelve characters of the key', () => `${runOf('%')} ${FAKE_KEY.slice(0, 12)}`],
  ])('%s: nothing is forwarded — the scrub read to the end', async (_label, makeBody) => {
    expect(await send(() => new Response(makeBody(), { status: 500 }))).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 500', retryable: true });
  });

  it('a million characters, then the whole key: replaced where it stands, and the cap keeps what came before', async () => {
    const result = await send(() => new Response(`${runOf('z')} ${FAKE_KEY} tail`, { status: 500 }));
    expect(result).toMatchObject({ message: `HTTP 500: ${'z'.repeat(200)}` });
  });

  it('a fetch that throws a million characters', async () => {
    const run = runOf('-eyJ');
    const result = await openaiAdapter({ apiKey: FAKE_KEY, fetch: () => Promise.reject(new TypeError(run)) }).complete(hi);
    expect(result).toEqual({ ok: false, code: 'NETWORK_ERROR', message: run.slice(0, 200), retryable: true });
  });
});
