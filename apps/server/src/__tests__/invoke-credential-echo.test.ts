// invoke-credential-echo.test.ts — TASK-20261221-proven-updates S20 (C1; closes R-129).
//
// The hub builds the SAME Chat Completions adapter the playground's key option does
// (`createAdapterFromConfig`), with the hub's own key, and `/invoke` hands an adapter failure's
// `message` to its clients word for word — a page's chat, and an app frame running on the hub.
// The provider repeats the bearer it was sent in its 401 (measured 2026-10-23). These rows
// drive the REAL route and the REAL adapter over a fake fetch and read the `error` event a
// client receives: for a 401 and a 403, the named result and no provider text; for any other
// status, an excerpt with nothing of the hub's key in it. Both `/invoke` paths, since one
// adapter serves both.
//
// No real key and no network: the key is made up and the provider is a fake fetch.

import type { FetchLike } from '@snugprotocol/adapters';
import { buildAppRequest } from '@snugprotocol/protocol';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { createAdapterFromConfig } from '../adapter.js';
import { buildTestApp, invokeBody, parseSsePayload, testConfig } from './helpers.js';

/** Made up for this file — never a real key. */
const HUB_KEY = 'sk-proj-FAKE-hub-key-not-real-0123456789abcdefABCDEF';
const MASKED = `${HUB_KEY.slice(0, 8)}${'*'.repeat(HUB_KEY.length - 12)}${HUB_KEY.slice(-4)}`;
const FRAGMENTS = Array.from({ length: HUB_KEY.length - 5 }, (_, at) => HUB_KEY.slice(at, at + 6));

const invalidKeyBody = (echo: string): string =>
  JSON.stringify({ error: { message: `Incorrect API key provided: ${echo}. You can find your API key at https://platform.openai.com/account/api-keys.`, type: 'invalid_request_error', param: null, code: 'invalid_api_key' } });

const APP_WIRE = buildAppRequest({ appId: 'chess', instanceId: 'i1', requestId: 'r1', action: 'chat', payload: { move: 'e4' }, state: {} });

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

interface Wire {
  /** The `authorization` header of every request the hub's adapter made. */
  sent: string[];
  fetchImpl: FetchLike;
}

/** A provider that answers every request with `status` and `body`. */
function provider(status: number, body: string): Wire {
  const sent: string[] = [];
  return {
    sent,
    fetchImpl: async (_url, init) => {
      sent.push(new Headers(init?.headers).get('authorization') ?? '');
      return new Response(body, { status, headers: { 'content-type': 'application/json' } });
    },
  };
}

/** The `error` event a client of `/invoke` receives, and the whole payload it arrived in. */
async function errorEventFor(wire: Wire, message: string): Promise<{ error: Record<string, unknown>; payload: string }> {
  const adapter = createAdapterFromConfig(testConfig({ adapter: 'openai', openaiApiKey: HUB_KEY, model: 'gpt-4o' }), wire.fetchImpl);
  app = await buildTestApp({ adapter });
  const response = await app.inject({ method: 'POST', url: '/invoke', payload: invokeBody(message, 't-echo') });
  expect(response.statusCode).toBe(200);
  const events = await parseSsePayload(response.payload);
  const error = events.find((event) => event.event === 'error');
  expect(error, 'the turn must end in an error event').toBeDefined();
  // Positive control: the hub's key DID ride the request, so the provider could repeat it.
  expect(wire.sent).toEqual([`Bearer ${HUB_KEY}`]);
  return { error: JSON.parse(error!.data) as Record<string, unknown>, payload: response.payload };
}

function expectNoKey(payload: string): void {
  expect(payload).not.toContain(HUB_KEY);
  expect(FRAGMENTS.filter((fragment) => payload.includes(fragment))).toEqual([]);
  expect(payload).not.toContain('Incorrect API key');
}

describe.each([
  ['the app path (an app frame’s think on the hub)', APP_WIRE],
  ['the chat path (a page’s builder turn)', 'build me a counter'],
])('POST /invoke — a provider’s error text never carries the hub’s key to a client: %s', (_label, message) => {
  it.each([
    ['whole (the measured shape)', invalidKeyBody(HUB_KEY)],
    ['in part — the provider’s masked form', invalidKeyBody(MASKED)],
    ['beside other text, in a body that is not JSON', `<html>upstream: 401 for Authorization: Bearer ${HUB_KEY}</html>`],
  ])('a 401 that repeats the bearer %s → the named result, no provider text', async (_echo, body) => {
    const { error, payload } = await errorEventFor(provider(401, body), message);
    expect(error).toEqual({
      code: 'OPENAI_KEY_REJECTED',
      message: 'OpenAI refused this API key — check it in Settings, and its permissions in your OpenAI account.',
      retryable: false,
    });
    expectNoKey(payload);
  });

  it('a 403 that repeats the bearer → the named result, no provider text', async () => {
    const { error, payload } = await errorEventFor(provider(403, invalidKeyBody(HUB_KEY)), message);
    expect(error).toMatchObject({ code: 'OPENAI_KEY_NOT_PERMITTED', retryable: false });
    expectNoKey(payload);
  });

  it.each([429, 500])('a %i that repeats the bearer whole → an excerpt with the key replaced where it stood', async (status) => {
    const body = `{"error":{"message":"upstream is busy; the request carried Bearer ${HUB_KEY}"}}`;
    const { error, payload } = await errorEventFor(provider(status, body), message);
    expect(error).toEqual({ code: 'HOST_ERROR', message: `HTTP ${status}: {"error":{"message":"upstream is busy; the request carried Bearer ***"}}`, retryable: true });
    expectNoKey(payload);
  });

  it('a 500 that repeats the bearer in part → the status alone', async () => {
    const { error, payload } = await errorEventFor(provider(500, invalidKeyBody(MASKED)), message);
    expect(error).toEqual({ code: 'HOST_ERROR', message: 'HTTP 500', retryable: true });
    expectNoKey(payload);
  });
});
