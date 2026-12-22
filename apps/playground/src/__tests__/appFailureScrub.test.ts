// appFailureScrub.test.ts — TASK-20261221-proven-updates S20 (C1; closes R-129), rule 2: AT THE
// BOUNDARY, WHATEVER THE ADAPTER.
//
// `agent/transport.ts` is the seam that answers an app's think. A failed think's `message` used
// to leave it exactly as the adapter wrote it, and the runner posts that message into the app's
// sandboxed frame (`packages/runner` `failSafely`). The Chat Completions route wrote a
// provider's raw body there, and a provider repeats the bearer it was sent. The route is fixed
// at its source (`packages/adapters`); these rows pin the second wall, the one that holds when
// an adapter forgets the first:
//
//   every failure an app reads has gone through the playground's ONE scrub (`schedule/scrub.ts`
//   `failureForApp` — the `deliver` policy over `security/credentialShapes.ts`), and, where
//   this seam itself handed the adapter a key, a message that still holds that key — whole or a
//   run of six of its characters — is withheld whole.
//
// Read at the place it matters: the frame the REAL runner host posts into the app's iframe. The
// adapter is a fake that leaks on purpose (and, for one row, the real Chat Completions adapter
// over a fake fetch). The last block is the guard: it fails when a NEW path in this seam hands
// a failure to an app without going through the door.
//
// FIX 1 (three hardenings of the door itself, after the slice's verification): the door reads a
// BOUNDED part of a failure's message, so the credential finder behind it — quadratic on a long
// unbroken run — cannot be made to hang by a megabyte of anything; a `code` is forwarded only
// when it IS a code; and a THROW from the seam's own code (the key reader, the adapter factory)
// is answered through the door with fixed words, never with the thrown text.
//
// No real key and no network: every key here is made up.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import {
  ANTHROPIC_ERROR_CODES,
  CHATGPT_ERROR_CODES,
  CHAT_COMPLETIONS_ERROR_CODES,
  STREAM_DROPPED_CODE,
  openaiAdapter,
  type AgentAdapter,
} from '@snugprotocol/adapters';
import { ACCESS_ERROR_CODES, ERROR_CODES, FRAME_TYPES, NET_ERROR_CODES, PROTOCOL_VERSION, type Frame } from '@snugprotocol/protocol';
import { createRunnerHost, type AgentTransport, type RunnerHostOptions, type TransportResult } from '@snugprotocol/runner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seat = vi.hoisted(() => ({
  adapter: undefined as unknown,
  keysHanded: [] as Array<string | undefined>,
  /** A factory that FAILS stands here (fix 1, ruling 3): called with the key it was handed, before any adapter is returned. */
  building: undefined as undefined | ((key: string | undefined) => void),
}));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../agent/adapter.js')>();
  return {
    ...real,
    // The adapter under test stands where the real one is built; everything else is the module's own.
    createTurnAdapter: (config: Parameters<typeof real.createTurnAdapter>[0], purpose: Parameters<typeof real.createTurnAdapter>[1]) => {
      seat.keysHanded.push(config.key);
      seat.building?.(config.key);
      return (seat.adapter as AgentAdapter | undefined) ?? real.createTurnAdapter(config, purpose);
    },
  };
});

import { createAppTransport, createDirectAppTransport, createServerAppTransport } from '../agent/transport.js';
import {
  FAILURE_MESSAGE_FORWARD_MAX,
  FAILURE_MESSAGE_READ_MAX,
  FAILURE_REASON_ABORTED,
  FAILURE_REASON_HOST_FAULT,
  FAILURE_REASON_WITHHELD,
  failureForApp,
} from '../schedule/scrub.js';
import { SCHEDULED_REPLY_WITHHELD, createScheduledTransport } from '../schedule/scheduledTransport.js';
import { scrubCredentialProse } from '../security/credentialShapes.js';
import { installTestUserDb } from './userdbTestHelper.js';

/** Made up for this file — never real keys. The first has the common key shape; the second has NO shape any list knows. */
const SHAPED_KEY = 'sk-proj-FAKE-not-a-real-key-0123456789abcdefABCDEF';
const SHAPELESS_KEY = 'zqWTmKpXcLhVnRbdYjsGfaEu';
const OTHER_KEY = 'sk-svcacct-SOME-OTHER-made-up-key-zyxwvu9876543210';
const GITHUB_SHAPED = `ghp_${'FAKEfake0123456789'.repeat(2)}`;
/** A credential no shape list replaces — the walk the run row refuses on still sees it (the scheduled suite's own example). */
const USERINFO_URL = 'https://alice:hunter2@llm.example.test/v1';

const fragmentsOf = (key: string): string[] => Array.from({ length: Math.max(0, key.length - 5) }, (_, at) => key.slice(at, at + 6));
const maskOf = (key: string): string => `${key.slice(0, 8)}${'*'.repeat(key.length - 12)}${key.slice(-4)}`;

/** Nothing key-shaped and no run of six of any key's characters, anywhere in what was posted. */
function expectNoCredential(posted: unknown, ...keys: string[]): void {
  const all = JSON.stringify(posted);
  for (const key of [...keys, OTHER_KEY, GITHUB_SHAPED]) {
    expect(all).not.toContain(key);
    expect(fragmentsOf(key).filter((fragment) => all.includes(fragment))).toEqual([]);
  }
  expect(all).not.toMatch(/\bsk-[A-Za-z0-9_-]{8,}/);
  expect(all).not.toMatch(/\bgh[pousr]_[A-Za-z0-9]{16,}/);
}

/** An adapter whose every send fails with exactly this — the route that forgot its own scrub. */
const leaking = (failure: { code?: string; message: string; retryable?: boolean }): AgentAdapter => ({
  complete: async () => ({ ok: false, code: failure.code ?? ERROR_CODES.HOST_ERROR, message: failure.message, retryable: failure.retryable ?? false }),
});

// ------------------------------------------------------------------ the app's frame, for real

const mounted: Array<() => void> = [];
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function postFromApp(iframe: HTMLIFrameElement, data: unknown): void {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'source', { value: iframe.contentWindow });
  window.dispatchEvent(event);
}

/**
 * One think from a sandboxed app frame through the REAL runner host over `transport`: the
 * terminal `app-response` frame the host posted into the iframe — what the app's code reads.
 */
async function frameAnswerFor(transport: AgentTransport): Promise<Record<string, unknown>> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  document.body.appendChild(iframe);
  const host = createRunnerHost({ iframe, transport, budgetKey: 's20-budget' } as RunnerHostOptions);
  mounted.push(() => {
    host.destroy();
    iframe.remove();
  });
  const posted: Frame[] = [];
  vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((data: unknown) => {
    posted.push(data as Frame);
  });
  // jsdom fires no load for a srcdoc: the document load is simulated, as the runner's own harness does.
  iframe.srcdoc = '<p>app</p>';
  await tick();
  iframe.dispatchEvent(new Event('load'));
  await tick();
  postFromApp(iframe, { v: PROTOCOL_VERSION, type: FRAME_TYPES.announce, appId: 'chess', displayName: 'Chess' });
  await tick();
  const ready = posted.find((frame) => (frame as { type?: string }).type === FRAME_TYPES.hostReady) as { instanceId: string } | undefined;
  if (ready === undefined) throw new Error('the host never acknowledged the app');
  postFromApp(iframe, { v: PROTOCOL_VERSION, type: FRAME_TYPES.appMessage, requestId: 'req-1', instanceId: ready.instanceId, appId: 'chess', action: 'player_move', payload: { from: 'e2', to: 'e4' } });
  const answer = await vi.waitFor(() => {
    const terminal = posted.find((frame) => (frame as { type?: string; requestId?: string }).type === FRAME_TYPES.appResponse && (frame as { requestId?: string }).requestId === 'req-1');
    if (terminal === undefined) throw new Error('no terminal frame yet');
    return terminal;
  });
  // Everything the frame was ever posted is searched, not the terminal frame alone.
  return { answer, posted } as Record<string, unknown>;
}

/** The seam as the Run view builds it for a person's own key: the key is read here and handed to the adapter. */
const keyedTransport = (key: string): AgentTransport =>
  createDirectAppTransport({ mode: 'byok', provider: 'openai', getKey: () => Promise.resolve(key), needsConfirm: () => false });

beforeEach(async () => {
  seat.adapter = undefined;
  seat.keysHanded = [];
  seat.building = undefined;
  await installTestUserDb();
});

afterEach(() => {
  while (mounted.length > 0) mounted.pop()!();
  vi.restoreAllMocks();
});

describe('a failed think, read where the app reads it: the frame the runner posts (C1)', () => {
  it('an adapter that returns the bearer and other key-shaped strings: the frame holds nothing key-shaped, no run of six of the bearer — code and retryable intact', async () => {
    seat.adapter = leaking({
      message: `HTTP 500: upstream refused Authorization: Bearer ${SHAPED_KEY}; it also saw ${OTHER_KEY} and ${GITHUB_SHAPED}`,
      retryable: true,
    });
    const { answer, posted } = await frameAnswerFor(keyedTransport(SHAPED_KEY));
    // Positive control: the key WAS handed to the adapter, so the adapter could return it.
    expect(seat.keysHanded).toEqual([SHAPED_KEY]);
    expect(answer).toMatchObject({ ok: false, error: { code: ERROR_CODES.HOST_ERROR, retryable: true } });
    expectNoCredential(posted, SHAPED_KEY);
  });

  it.each([
    ['whole', (key: string) => key],
    ['in part — a masked form', maskOf],
    ['in part — its first ten characters', (key: string) => key.slice(0, 10)],
    ['in part — six characters from its middle', (key: string) => key.slice(9, 15)],
    ['whole, \\u-escaped', (key: string) => [...key].map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')],
  ])('a key of NO known shape, returned %s: the message is withheld whole — this seam knows the key it handed over', async (_label, echo) => {
    seat.adapter = leaking({ message: `HTTP 429: quota exceeded for ${echo(SHAPELESS_KEY)} — slow down`, retryable: true });
    const { answer, posted } = await frameAnswerFor(keyedTransport(SHAPELESS_KEY));
    expect(seat.keysHanded).toEqual([SHAPELESS_KEY]);
    expect(answer).toEqual({
      v: PROTOCOL_VERSION,
      type: FRAME_TYPES.appResponse,
      requestId: 'req-1',
      ok: false,
      error: { code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_WITHHELD, retryable: true },
    });
    expectNoCredential(posted, SHAPELESS_KEY);
    expect(JSON.stringify(posted)).not.toContain('quota exceeded');
  });

  it('five characters of the key are not an echo of it: the message goes through (the length is the adapters’ own, six)', async () => {
    seat.adapter = leaking({ message: `HTTP 429: quota exceeded near ${SHAPELESS_KEY.slice(9, 14)}`, retryable: true });
    const { answer } = await frameAnswerFor(keyedTransport(SHAPELESS_KEY));
    expect(answer).toMatchObject({ error: { message: `HTTP 429: quota exceeded near ${SHAPELESS_KEY.slice(9, 14)}` } });
  });

  it('the REAL Chat Completions adapter over a fake fetch, a 401 that repeats the bearer: the app reads the named result and its one sentence', async () => {
    const body = JSON.stringify({ error: { message: `Incorrect API key provided: ${SHAPED_KEY}. You can find your API key at https://platform.openai.com/account/api-keys.`, code: 'invalid_api_key' } });
    const sent: string[] = [];
    seat.adapter = openaiAdapter({
      apiKey: SHAPED_KEY,
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers).get('authorization') ?? '');
        return new Response(body, { status: 401 });
      },
    });
    const { answer, posted } = await frameAnswerFor(keyedTransport(SHAPED_KEY));
    expect(sent).toEqual([`Bearer ${SHAPED_KEY}`]);
    expect(answer).toMatchObject({
      ok: false,
      error: { code: 'OPENAI_KEY_REJECTED', message: 'OpenAI refused this API key — check it in Settings, and its permissions in your OpenAI account.', retryable: false },
    });
    expectNoCredential(posted, SHAPED_KEY);
    expect(JSON.stringify(posted)).not.toContain('Incorrect API key');
  });

  it('a failure with no credential in it reaches the app word for word — apps show this message to their user', async () => {
    const message = 'HTTP 429: {"error":{"message":"Rate limit reached for gpt-4o in organization org-made-up on tokens per min. Try again in 6s."}}';
    seat.adapter = leaking({ message, retryable: true });
    const { answer } = await frameAnswerFor(keyedTransport(SHAPED_KEY));
    expect(answer).toMatchObject({ ok: false, error: { code: ERROR_CODES.HOST_ERROR, message, retryable: true } });
  });
});

describe('the door itself: every failure this seam answers is rebuilt, scrubbed (C1)', () => {
  const send = (transport: AgentTransport): Promise<TransportResult> => transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });

  it('a message that STILL looks like a credential after the scrub (a URL with userinfo) is withheld whole; the code and `retryable` are the adapter’s', async () => {
    seat.adapter = leaking({ code: 'SOME_NAMED_CODE', message: `could not reach ${USERINFO_URL}`, retryable: true });
    expect(await send(keyedTransport('another-key-entirely-made-up'))).toEqual({ ok: false, code: 'SOME_NAMED_CODE', message: FAILURE_REASON_WITHHELD, retryable: true });
  });

  it('a CODE that looks like a credential is not a code: it reads as HOST_ERROR', async () => {
    seat.adapter = leaking({ code: OTHER_KEY, message: 'the provider is busy' });
    expect(await send(keyedTransport(SHAPED_KEY))).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: 'the provider is busy', retryable: false });
  });

  it('nothing but the four fields leaves: a field an adapter added to its failure does not ride into the frame', async () => {
    seat.adapter = { complete: async () => ({ ok: false, code: ERROR_CODES.HOST_ERROR, message: 'cut', retryable: true, partialText: `half a reply ${SHAPED_KEY}`, detail: OTHER_KEY }) as never };
    const result = await send(keyedTransport(SHAPED_KEY));
    expect(Object.keys(result)).toEqual(['ok', 'code', 'message', 'retryable']);
    expectNoCredential(result, SHAPED_KEY);
  });

  it('a mode that hands the adapter no key (local) still gets the shape scrub', async () => {
    seat.adapter = leaking({ message: `could not load the model: upstream said ${OTHER_KEY}` });
    const transport = createDirectAppTransport({ mode: 'local', provider: 'openai', needsConfirm: () => false });
    const result = await send(transport);
    expect(seat.keysHanded).toEqual([undefined]);
    expect(result).toMatchObject({ ok: false, message: 'could not load the model: upstream said «redacted»' });
  });

  describe('the hub’s arm (`createServerAppTransport`): what a hub sends is scrubbed as an adapter’s words are', () => {
    const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

    it.each([
      ['an `error` event in the stream', () => new Response(sse('error', { code: 'HOST_ERROR', message: `HTTP 500: upstream refused ${OTHER_KEY}`, retryable: true }), { status: 200 })],
      ['a JSON refusal', () => new Response(JSON.stringify({ code: 'HOST_ERROR', message: `HTTP 500: upstream refused ${OTHER_KEY}`, retryable: true }), { status: 500 })],
      ['a body that is not the hub’s own', () => new Response(`upstream refused ${OTHER_KEY}`, { status: 502 })],
    ])('%s carrying a key-shaped string', async (_label, respond) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
      const result = await send(createServerAppTransport());
      expect(result).toMatchObject({ ok: false, code: ERROR_CODES.HOST_ERROR, retryable: true });
      expectNoCredential(result);
      expect(JSON.stringify(result)).toContain('upstream refused «redacted»');
    });
  });
});

describe('a scheduled Run step’s FAILED reply goes through the scrub its successful reply gets (C1)', () => {
  const failing = (failure: { code: string; message: string; retryable: boolean }): AgentTransport => ({ send: async () => ({ ok: false, ...failure }) });
  const ask = (inner: AgentTransport): Promise<TransportResult> => createScheduledTransport(inner, { onCall: () => true }).send('w', { signal: new AbortController().signal });

  it('a key-shaped string in a failure is redacted; the code and `retryable` are kept', async () => {
    const result = await ask(failing({ code: ERROR_CODES.HOST_ERROR, message: `HTTP 500: upstream refused Bearer ${SHAPED_KEY} for the scheduled run`, retryable: true }));
    expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: 'HTTP 500: upstream refused Bearer «redacted» for the scheduled run', retryable: true });
  });

  it('a failure that STILL looks like a credential after the scrub is withheld whole — in a failure’s own words, and still a failure of its own code', async () => {
    const result = await ask(failing({ code: ERROR_CODES.NETWORK_ERROR, message: `could not reach ${USERINFO_URL}`, retryable: true }));
    expect(result).toEqual({ ok: false, code: ERROR_CODES.NETWORK_ERROR, message: FAILURE_REASON_WITHHELD, retryable: true });
    expect(FAILURE_REASON_WITHHELD).not.toBe(SCHEDULED_REPLY_WITHHELD);
  });

  it('the hidden frame reads it: the frame the runner posts for a scheduled step’s failed think holds nothing key-shaped', async () => {
    const inner = failing({ code: ERROR_CODES.HOST_ERROR, message: `HTTP 500: ${SHAPED_KEY} and ${GITHUB_SHAPED}`, retryable: false });
    const { answer, posted } = await frameAnswerFor(createScheduledTransport(inner, { onCall: () => true }));
    expect(answer).toMatchObject({ ok: false, error: { code: ERROR_CODES.HOST_ERROR, retryable: false } });
    expectNoCredential(posted, SHAPED_KEY);
  });

  it('a failed send is still charged as it was (the call was made), and a refusal that never left the page is still not', async () => {
    const charged = createScheduledTransport(failing({ code: ERROR_CODES.HOST_ERROR, message: `x ${OTHER_KEY}`, retryable: false }), { onCall: () => true });
    await charged.send('w', { signal: new AbortController().signal });
    expect(charged.calls).toBe(1);
    const free = createScheduledTransport(failing({ code: ERROR_CODES.CONSENT_REQUIRED, message: 'confirm the endpoint first', retryable: false }), { onCall: () => true });
    expect(await free.send('w', { signal: new AbortController().signal })).toEqual({ ok: false, code: ERROR_CODES.CONSENT_REQUIRED, message: 'confirm the endpoint first', retryable: false });
    expect(free.calls).toBe(0);
  });
});

// ------------------------------------------------------------ fix 1: the door — bounded, closed, total
//
// The rows below are run at every seat that hands a failure to an app's frame: the direct arm
// (with a key handed over), the hub's arm (an `error` event; a JSON refusal) and the decorator
// of a scheduled Run step. Each seat is answered, from its far side, with exactly the failure
// the row names.

interface FarSideFailure {
  code: string;
  message: string;
  retryable: boolean;
}

const WIRE = '[SNUG_APP_REQUEST] {"snug":1}';
const sendOnce = (transport: AgentTransport): Promise<TransportResult> => transport.send(WIRE, { signal: new AbortController().signal });
const sseBlock = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const hubAnswers = (body: string, status: number): void => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(body, { status }));
};

const SEATS: Array<[string, (failure: FarSideFailure) => Promise<TransportResult>]> = [
  [
    'the direct arm (a key handed over)',
    (failure) => {
      seat.adapter = leaking(failure);
      return sendOnce(keyedTransport(SHAPELESS_KEY));
    },
  ],
  [
    'the hub’s arm, an `error` event',
    (failure) => {
      hubAnswers(sseBlock('error', failure), 200);
      return sendOnce(createServerAppTransport());
    },
  ],
  [
    'the hub’s arm, a JSON refusal',
    (failure) => {
      hubAnswers(JSON.stringify(failure), 500);
      return sendOnce(createServerAppTransport());
    },
  ],
  ['a scheduled Run step', (failure) => sendOnce(createScheduledTransport({ send: async () => ({ ok: false, ...failure }) }, { onCall: () => true }))],
];

const SENTENCE = 'the provider said no and gave no reason. ';
/** Words the scrub leaves exactly as they are: no digit, no long run, nothing a shape or the finder takes for a credential. */
const prose = (length: number): string => SENTENCE.repeat(Math.ceil(length / SENTENCE.length)).slice(0, length);
/** Made up: a foreign secret of NO known shape and no digit — never the key a seat handed over. */
const FOREIGN_SECRET = 'MnbVcxZlkjHgfdSapoIuyTrq';
const holdsSixOf = (secret: string, value: unknown): string[] => fragmentsOf(secret).filter((fragment) => JSON.stringify(value).includes(fragment));

describe('fix 1, ruling 1 — the door reads a bounded part of a failure’s reason, so it cannot be made to hang (C1)', () => {
  it('the two numbers: the door forwards what the frame keeps (1,000 characters) and reads 2,048', async () => {
    expect(FAILURE_MESSAGE_FORWARD_MAX).toBe(1_000);
    expect(FAILURE_MESSAGE_READ_MAX).toBe(2_048);
    // The frame's own clamp (`packages/runner` `host.ts`) is that same 1,000: what the door cut arrives whole.
    const message = prose(5_000);
    seat.adapter = leaking({ message, retryable: true });
    const { answer } = await frameAnswerFor(keyedTransport(SHAPED_KEY));
    expect(answer).toMatchObject({ ok: false, error: { code: ERROR_CODES.HOST_ERROR, message: message.slice(0, FAILURE_MESSAGE_FORWARD_MAX), retryable: true } });
  });

  it.each(SEATS)('%s: a long reason with no credential in it leaves the door cut to 1,000 characters, word for word', async (_seat, answerWith) => {
    for (const length of [1_001, 1_500, FAILURE_MESSAGE_READ_MAX, FAILURE_MESSAGE_READ_MAX + 1, 5_000]) {
      const message = prose(length);
      const result = await answerWith({ code: 'SOME_NAMED_CODE', message, retryable: true });
      expect(result).toEqual({ ok: false, code: 'SOME_NAMED_CODE', message: message.slice(0, 1_000), retryable: true });
    }
    // At the frame's length or under it, nothing is cut.
    const short = prose(1_000);
    expect(await answerWith({ code: 'SOME_NAMED_CODE', message: short, retryable: false })).toEqual({ ok: false, code: 'SOME_NAMED_CODE', message: short, retryable: false });
  });

  // THE TIME BOUND. With the read limit, the door answers in about three milliseconds whatever
  // it is handed: its worst case is the finder's worst case at 2,048 characters — 2.5 ms for an
  // unbroken run of letters, 3.2 ms for a run of closing punctuation that a letter ends
  // (measured under this suite on a machine at load 20; the slowest of fifteen passes took
  // 7 ms). Inside the whole playground suite on that machine at load 30, the slowest answer
  // timed below was 62 ms — a hub's megabyte, most of it the reading of the hub's reply — and
  // the direct arm's slowest 13 ms. A second is the bound: sixteen times the worst seen.
  // WITHOUT the limit the finder reads the whole text, and it is quadratic on an unbroken run:
  // 100,000 characters take about six seconds a pass (this row's first rung took 13 s and more
  // before the fix), a megabyte more than ten minutes (the slice's verification stopped it
  // there). So the sizes ASCEND: with the limit removed the first rung fails here in seconds,
  // and the megabyte — which would hold the worker for longer than the suite runs — is never
  // reached.
  const DOOR_ANSWERS_WITHIN_MS = 1_000;
  const HOSTILE_RUNS: Array<(length: number) => string> = [
    (length) => 'a'.repeat(length), // the finder's URL rule: every letter starts a scheme that runs to the end
    (length) => `${'!'.repeat(length - 1)}x`, // its trailing-punctuation rule: every mark starts a run that does not end the token
    (length) => '-eyJ'.repeat(length / 4), // the run the JWT matchers are bounded against
    // The read limit's OWN worst case, over and over: punctuation up to the limit's last character, then a letter.
    (length) => `${'!'.repeat(FAILURE_MESSAGE_READ_MAX - 1)}x`.repeat(Math.ceil(length / FAILURE_MESSAGE_READ_MAX)).slice(0, length),
  ];

  it.each(SEATS)('%s: a hostile megabyte — as the reason AND as the code — is answered within a second, cut to 1,000 characters', async (_seat, answerWith) => {
    // One answer first, so that start-up (modules, the test database) is outside the clock.
    await answerWith({ code: ERROR_CODES.HOST_ERROR, message: 'warm', retryable: false });
    for (const run of HOSTILE_RUNS) {
      for (const length of [100_000, 1_000_000]) {
        const hostile = run(length);
        const started = performance.now();
        const result = await answerWith({ code: hostile, message: hostile, retryable: true });
        const elapsed = performance.now() - started;
        expect(elapsed).toBeLessThan(DOOR_ANSWERS_WITHIN_MS);
        expect(result.ok === false && result.message.length).toBe(1_000);
        expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: hostile.slice(0, 1_000), retryable: true });
      }
    }
  });

  it.each(SEATS)('%s: a key that stands wholly inside the part read is never forwarded — redacted in a reason read whole, the reason withheld whole when it was read in part', async (_seat, answerWith) => {
    // Read whole (under the limit), the key lying ACROSS the 1,000 the frame keeps: the scrub runs before that
    // cut, so the cut leaves no unrecognisable head of the key behind.
    const uncut = `${prose(991)} ${OTHER_KEY} ${prose(200)}`;
    expect(uncut.length).toBeLessThanOrEqual(FAILURE_MESSAGE_READ_MAX);
    const whole = await answerWith({ code: ERROR_CODES.HOST_ERROR, message: uncut, retryable: true });
    expect(whole).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: `${prose(991)} «redacted» ${prose(200)}`.slice(0, 1_000), retryable: true });
    expectNoCredential(whole);
    // Read in part (the reason runs past the limit), the key anywhere before the limit — the last one ends ON it.
    for (const at of [0, 500, 991, 1_500, FAILURE_MESSAGE_READ_MAX - OTHER_KEY.length - 1]) {
      const cut = `${prose(at)} ${OTHER_KEY} ${prose(FAILURE_MESSAGE_READ_MAX)}`;
      const result = await answerWith({ code: ERROR_CODES.HOST_ERROR, message: cut, retryable: true });
      expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_WITHHELD, retryable: true });
    }
  });

  it.each(SEATS)('%s: a secret that STRADDLES the read limit lies beyond what is forwarded — never whole, never six of its characters', async (_seat, answerWith) => {
    const straddlers: Array<[secret: string, inside: number]> = [
      [OTHER_KEY, 10], // `sk-` and seven more: under the shape's eight, so no scrub knows this head
      [FOREIGN_SECRET, 20], // no shape at all
      [USERINFO_URL, USERINFO_URL.indexOf('@')], // the finder's userinfo rule needs the `@` the cut took
    ];
    for (const [secret, inside] of straddlers) {
      const lead = prose(FAILURE_MESSAGE_READ_MAX - inside);
      const result = await answerWith({ code: ERROR_CODES.HOST_ERROR, message: `${lead}${secret} and more after it`, retryable: true });
      expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: lead.slice(0, 1_000), retryable: true });
      expect(holdsSixOf(secret, result)).toEqual([]);
    }
  });

  it.each(SEATS)('%s: a redaction SHORTENS the text, so a reason read in part that the scrub changed is withheld whole — else a straddling head slides inside the 1,000', async (_seat, answerWith) => {
    // Made-up 43-character values, each redacted to ten characters: what stood at character 2,028 of the reason
    // would stand near character 520 of the scrubbed text — inside what the frame keeps.
    let lead = '';
    for (let n = 0; lead.length + 44 <= FAILURE_MESSAGE_READ_MAX - 20; n += 1) lead += `id${String(n).padStart(5, '0')}${'x'.repeat(36)} `;
    lead += prose(FAILURE_MESSAGE_READ_MAX - 20 - lead.length);
    const message = `${lead}${FOREIGN_SECRET} and more after it`;
    // The hazard, shown: scrub the part read, cut to 1,000, and the secret's head is in it.
    const scrubbedThenCut = scrubCredentialProse(message.slice(0, FAILURE_MESSAGE_READ_MAX)).slice(0, FAILURE_MESSAGE_FORWARD_MAX);
    expect(scrubbedThenCut).toContain(FOREIGN_SECRET.slice(0, 20));
    const result = await answerWith({ code: ERROR_CODES.HOST_ERROR, message, retryable: true });
    expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_WITHHELD, retryable: true });
    expect(holdsSixOf(FOREIGN_SECRET, result)).toEqual([]);
  });

  it('the key this seam handed over, straddling the read limit: six of its characters inside the part read withhold the reason whole; five are beyond what is forwarded', async () => {
    const answerWith = SEATS[0]![1];
    for (const inside of [6, 12, SHAPELESS_KEY.length - 1]) {
      const message = `${prose(FAILURE_MESSAGE_READ_MAX - inside)}${SHAPELESS_KEY} and more after it`;
      const result = await answerWith({ code: ERROR_CODES.HOST_ERROR, message, retryable: true });
      expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_WITHHELD, retryable: true });
    }
    const lead = prose(FAILURE_MESSAGE_READ_MAX - 5);
    const result = await answerWith({ code: ERROR_CODES.HOST_ERROR, message: `${lead}${SHAPELESS_KEY} and more after it`, retryable: true });
    expect(seat.keysHanded.at(-1)).toBe(SHAPELESS_KEY);
    expect(result).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: lead.slice(0, 1_000), retryable: true });
    expect(holdsSixOf(SHAPELESS_KEY, result)).toEqual([]);
  });
});

describe('fix 1, ruling 2 — a `code` is a code: one capital, then at most 63 capitals, digits and underscores (C1)', () => {
  const NOT_CODES: Array<[string, string]> = [
    ['a secret of no known shape', FOREIGN_SECRET],
    ['lower case', 'rate_limited'],
    ['mixed case', 'Host_Error'],
    ['a space', 'HOST ERROR'],
    ['a sentence', 'the provider is busy'],
    ['500 characters', 'A'.repeat(500)],
    ['65 characters — one past the bound', 'A'.repeat(65)],
    ['nothing', ''],
    ['a digit first', '9LIVES'],
    ['an underscore first', '_HOST_ERROR'],
    ['a newline after it', 'HOST_ERROR\n'],
    ['a hyphen', 'HOST-ERROR'],
    ['a dot', 'HOST.ERROR'],
    ['a look-alike letter (a Cyrillic О)', 'HOST_ERRОR'],
    ['an access-key-id shape, all capitals: the pattern allows it, the shape rule still does not', 'AKIAFAKE0123456789AB'],
  ];

  it.each(SEATS)('%s: what is not a code reads as HOST_ERROR — the reason and `retryable` are the far side’s', async (_seat, answerWith) => {
    for (const [what, code] of NOT_CODES) {
      const result = await answerWith({ code, message: 'the provider is busy', retryable: true });
      expect(result, what).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: 'the provider is busy', retryable: true });
    }
  });

  it.each(SEATS)('%s: the edges of the form — one capital, a digit after the first character, a closing underscore, exactly 64 characters — are still codes', async (_seat, answerWith) => {
    const longest = 'LONG_NAMED_CODE_'.repeat(4);
    expect(longest).toHaveLength(64);
    // No code in the tree holds a digit today; the form allows one, as the ruling words it.
    for (const code of ['A', 'HTTP_429', 'E2BIG', 'RETRY_', longest]) {
      expect(await answerWith({ code, message: 'm', retryable: false }), code).toEqual({ ok: false, code, message: 'm', retryable: false });
    }
  });

  it('every code the tree answers with IS a code: the protocol’s, the adapters’, the playground’s, the hub server’s and the kit’s host brain’s', async () => {
    // The playground's own named codes, loaded HERE and not at the top of the file: the mock above stands in
    // for `agent/adapter.js` as `agent/transport.js` first loads it, and an import that reached that module
    // by another road first would hand the seam the real factory.
    const { HOST_BRAIN_GONE_CODE } = await import('../agent/adapter.js');
    const { AI_CEILING_CODE } = await import('../agent/gatedAdapter.js');
    const { PROMPT_TOO_LARGE_CODE } = await import('../agent/promptBudget.js');
    const { WEBLLM_LOAD_FAILED_CODE, WEBLLM_TOOLS_UNSUPPORTED_CODE } = await import('../agent/webllm/webllmAdapter.js');
    const { HOST_BRAIN_REFUSED_CODE } = await import('../platform/platform.js');
    const named: string[] = [
      ...Object.values(ERROR_CODES),
      ...Object.values(NET_ERROR_CODES),
      ...Object.values(ACCESS_ERROR_CODES),
      STREAM_DROPPED_CODE,
      ...Object.values(ANTHROPIC_ERROR_CODES),
      ...Object.values(CHAT_COMPLETIONS_ERROR_CODES),
      ...Object.values(CHATGPT_ERROR_CODES),
      HOST_BRAIN_GONE_CODE,
      HOST_BRAIN_REFUSED_CODE,
      PROMPT_TOO_LARGE_CODE,
      AI_CEILING_CODE,
      WEBLLM_LOAD_FAILED_CODE,
      WEBLLM_TOOLS_UNSUPPORTED_CODE,
    ];
    // Two homes this suite cannot import, read as text: every `code: '…'` the hub server writes (its JSON
    // refusals and its `error` event reach the hub's arm), and the table of the kit's host brain.
    const repo = path.resolve(SRC, '../../..');
    const hub = sourceFiles(path.join(repo, 'apps/server/src')).flatMap((file) =>
      [...stripComments(readFileSync(file, 'utf8')).matchAll(/\bcode:\s*'([^']+)'/g)].map((match) => match[1]!),
    );
    const kitTable = /export const HOST_BRAIN_CODES = \{([\s\S]*?)\n\} as const;/.exec(stripComments(readFileSync(path.join(repo, 'apps/host/src/brains/errors.ts'), 'utf8')))?.[1] ?? '';
    const kit = [...kitTable.matchAll(/:\s*'([^']+)'/g)].map((match) => match[1]!);
    // Positive controls: the two readings found what they were sent for.
    expect(hub).toEqual(expect.arrayContaining(['RATE_LIMITED', 'CREDENTIAL_REJECTED', 'BAD_REQUEST', 'UNAUTHENTICATED']));
    expect(kit).toEqual(expect.arrayContaining(['HOST_BRAIN_CONSENT_DENIED', 'HOST_BRAIN_UPSTREAM']));
    const all = [...new Set([...named, ...hub, ...kit])];
    expect(all.length).toBeGreaterThan(60);
    for (const code of all) expect(failureForApp({ code, message: 'm', retryable: false }).code, code).toBe(code);
    // The longest is well inside the bound (and under the 40 at which the shape list reads a digit-bearing run as a token).
    expect(Math.max(...all.map((code) => code.length))).toBeLessThan(40);
  });

  it('the key this seam handed over, returned AS the code in a form the pattern allows (all capitals): not forwarded — the exact-key wall reads the code too', async () => {
    const key = SHAPELESS_KEY.toUpperCase();
    seat.adapter = leaking({ code: key, message: 'the provider is busy', retryable: true });
    const { answer, posted } = await frameAnswerFor(keyedTransport(key));
    // Positive control: the key WAS handed to the adapter that returned it as its code.
    expect(seat.keysHanded).toEqual([key]);
    expect(answer).toMatchObject({ ok: false, error: { code: ERROR_CODES.HOST_ERROR, message: 'the provider is busy', retryable: true } });
    expectNoCredential(posted, key);
    // Six of its characters inside a code-shaped string are an echo of it too.
    seat.adapter = leaking({ code: `E_${key.slice(4, 14)}`, message: 'the provider is busy', retryable: true });
    expect(await sendOnce(keyedTransport(key))).toEqual({ ok: false, code: ERROR_CODES.HOST_ERROR, message: 'the provider is busy', retryable: true });
    // Positive control: with ANOTHER key handed over, the same capitals are only a code — it is the wall that refused them.
    seat.adapter = leaking({ code: key, message: 'the provider is busy', retryable: true });
    expect(await sendOnce(keyedTransport(SHAPED_KEY))).toEqual({ ok: false, code: key, message: 'the provider is busy', retryable: true });
  });

  it.each([
    ['a code that is a list holding a code', { code: ['HOST_ERROR'], message: 'm', retryable: true }, { code: ERROR_CODES.HOST_ERROR, message: 'm', retryable: true }],
    ['a code that is a number', { code: 429, message: 'm', retryable: true }, { code: ERROR_CODES.HOST_ERROR, message: 'm', retryable: true }],
    ['a reason that is a list of strings', { code: 'SOME_NAMED_CODE', message: [`upstream refused ${OTHER_KEY}`], retryable: false }, { code: 'SOME_NAMED_CODE', message: FAILURE_REASON_HOST_FAULT, retryable: false }],
    ['a reason that is a number', { code: 'SOME_NAMED_CODE', message: 500, retryable: false }, { code: 'SOME_NAMED_CODE', message: FAILURE_REASON_HOST_FAULT, retryable: false }],
    ['no reason at all', { code: 'SOME_NAMED_CODE', retryable: true }, { code: 'SOME_NAMED_CODE', message: FAILURE_REASON_HOST_FAULT, retryable: true }],
    ['a `retryable` that is a string holding a secret', { code: 'SOME_NAMED_CODE', message: 'm', retryable: FOREIGN_SECRET }, { code: 'SOME_NAMED_CODE', message: 'm', retryable: false }],
    ['a `retryable` that is the number one', { code: 'SOME_NAMED_CODE', message: 'm', retryable: 1 }, { code: 'SOME_NAMED_CODE', message: 'm', retryable: false }],
  ])('a field that is not what the contract says is not forwarded as it came — %s', async (_what, failure, expected) => {
    seat.adapter = { complete: async () => ({ ok: false, ...failure }) as never };
    const result = await sendOnce(keyedTransport(SHAPELESS_KEY));
    expect(result).toEqual({ ok: false, ...expected });
    expectNoCredential(result, SHAPELESS_KEY);
    expect(holdsSixOf(FOREIGN_SECRET, result)).toEqual([]);
    // …and the scheduled decorator, handed the same object, answers the same.
    const scheduled = await sendOnce(createScheduledTransport({ send: async () => ({ ok: false, ...failure }) as never }, { onCall: () => true }));
    expect(scheduled).toEqual({ ok: false, ...expected });
  });
});

describe('fix 1, ruling 3 — a throw from the seam’s own code is answered through the door, in fixed words (C1)', () => {
  /** What the app reads: the code and `retryable` the runner gave a thrown transport before — and words that are the host’s. */
  const hostFault = { ok: false, code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_HOST_FAULT, retryable: true };
  const hostFaultFrame = { v: PROTOCOL_VERSION, type: FRAME_TYPES.appResponse, requestId: 'req-1', ok: false, error: { code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_HOST_FAULT, retryable: true } };
  /** What a failing dependency says for itself: the exact key this send is about, and a key-shaped string beside it. */
  const said = (key: string | undefined): string => `secrets store: could not hand over ${String(key)} (it also holds ${OTHER_KEY})`;
  const direct = (options: Partial<Parameters<typeof createDirectAppTransport>[0]>): AgentTransport =>
    createDirectAppTransport({ mode: 'byok', provider: 'openai', needsConfirm: () => false, getKey: () => Promise.resolve(SHAPELESS_KEY), ...options });

  it('the words are fixed, and say nothing a dependency said', () => {
    expect(FAILURE_REASON_HOST_FAULT).toBe('the host hit an internal error while answering this request');
    expect(FAILURE_REASON_ABORTED).toBe('request aborted');
  });

  it.each<[string, () => AgentTransport]>([
    ['the key reader rejects, naming the key it holds', () => direct({ getKey: () => Promise.reject(new Error(said(SHAPELESS_KEY))) })],
    ['the key reader throws where it stands', () => direct({ getKey: () => { throw new Error(said(SHAPELESS_KEY)); } })],
    [
      'the adapter factory throws, quoting the key it was handed',
      () => {
        seat.building = (key) => {
          throw new Error(said(key));
        };
        return direct({});
      },
    ],
    ['the runtime-contract reader rejects', () => direct({ appId: 'chess', getRuntimeContract: () => Promise.reject(new Error(said(SHAPELESS_KEY))) })],
    ['the LLM feed’s listener throws', () => direct({ onLlmEvent: () => { throw new Error(said(SHAPELESS_KEY)); } })],
    ['the F15 confirm read throws', () => direct({ needsConfirm: () => { throw new Error(said(SHAPELESS_KEY)); } })],
    ['a dependency throws a string, not an Error', () => direct({ getKey: () => Promise.reject(said(SHAPELESS_KEY)) })],
    ['a dependency throws an object that only looks like an Error', () => direct({ getKey: () => Promise.reject({ name: 'Error', message: said(SHAPELESS_KEY) }) })],
    [
      'the hub’s arm: the hub’s answer cannot be read',
      () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ({ get status(): number { throw new Error(said(SHAPELESS_KEY)); } }) as unknown as Response);
        return createServerAppTransport();
      },
    ],
    ['the transport the Run view holds: its turn-start hook throws', () => createAppTransport('byok', 'mock', { onTurnStart: () => { throw new Error(said(SHAPELESS_KEY)); } })],
  ])('%s: the send does not throw, and the app’s frame reads the fixed words', async (_what, build) => {
    seat.adapter = leaking({ message: 'never reached, or reached and lost' });
    // The send itself: an answer, not a rejection.
    await expect(sendOnce(build())).resolves.toEqual(hostFault);
    // …and where the app reads it: the frame the real runner host posts.
    const { answer, posted } = await frameAnswerFor(build());
    expect(answer).toEqual(hostFaultFrame);
    expectNoCredential(posted, SHAPELESS_KEY);
    expect(JSON.stringify(posted)).not.toContain('secrets store');
  });

  it('the factory row’s positive control: the key WAS handed to the factory that threw', async () => {
    seat.building = (key) => {
      throw new Error(said(key));
    };
    await expect(sendOnce(direct({}))).resolves.toEqual(hostFault);
    expect(seat.keysHanded).toEqual([SHAPELESS_KEY]);
  });

  describe('a cancelled think stays a cancellation', () => {
    it('an adapter cut short by the abort answers CANCELLED, not retryable — as before', async () => {
      const controller = new AbortController();
      seat.adapter = {
        complete: ({ signal }) =>
          new Promise((_resolve, reject) => {
            // An Error named AbortError — what a fetch cut short rejects with (jsdom's own DOMException is not an Error).
            signal?.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
            setTimeout(() => controller.abort(), 0);
          }),
      } satisfies AgentAdapter;
      const result = await direct({}).send(WIRE, { signal: controller.signal });
      expect(result).toEqual({ ok: false, code: ERROR_CODES.CANCELLED, message: 'This operation was aborted', retryable: false });
    });

    it('a throw from the seam on a think that was aborted is answered CANCELLED in fixed words — never a retryable host error, never the thrown text', async () => {
      for (const build of [
        (controller: AbortController) => direct({ getKey: () => { controller.abort(); return Promise.reject(new Error(said(SHAPELESS_KEY))); } }),
        (controller: AbortController) => createAppTransport('byok', 'mock', { onTurnStart: () => { controller.abort(); throw new Error(said(SHAPELESS_KEY)); } }),
      ]) {
        const controller = new AbortController();
        const result = await build(controller).send(WIRE, { signal: controller.signal });
        expect(result).toEqual({ ok: false, code: ERROR_CODES.CANCELLED, message: FAILURE_REASON_ABORTED, retryable: false });
      }
    });

    it('the hub’s arm, aborted while the request is out: CANCELLED, as before', async () => {
      const controller = new AbortController();
      vi.spyOn(globalThis, 'fetch').mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
            setTimeout(() => controller.abort(), 0);
          }),
      );
      const result = await createServerAppTransport().send(WIRE, { signal: controller.signal });
      expect(result).toEqual({ ok: false, code: ERROR_CODES.CANCELLED, message: 'request aborted', retryable: false });
    });
  });
});

// ------------------------------------------------------------------------------------ the guard
//
// HOW STRONG THIS IS. It reads source text, so it pins the SHAPE of the seam, not every program
// one could write: (1) in `agent/transport.ts` a failure object is built in exactly one place —
// the door — and every `return` of the two producers' `send` is the door's; (2) the functions
// of that file that answer an `AgentTransport` are the four known ones, each covered above or
// built from the two producers; (3) in the playground's source, `agent/transport.ts` is the only
// file that both speaks `AgentTransport` and runs a model turn or reaches a hub. A new path
// that hands an adapter's message to an app has to break one of the three to exist. What it
// cannot see: a failure message built by string concatenation outside an object literal, or a
// transport written in another package. (4, fix 1) every `send` of that file is ONE `try` whose
// `catch` binds nothing — text that is never bound cannot be forwarded — and answers through
// the door with the fixed failure `schedule/scrub.ts` builds for a throw.

const SRC = path.resolve(__dirname, '..');

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The text of the top-level function `name`, from its `export function` to the closing brace at column zero. */
function functionText(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  if (start === -1) throw new Error(`no function ${name}`);
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end + 2);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe('the guard: no path in the seam hands a failure to an app except through the door', () => {
  const transportSource = stripComments(readFileSync(path.join(SRC, 'agent/transport.ts'), 'utf8'));

  it('a failure is built in ONE place in agent/transport.ts — inside `answerForApp`', () => {
    const door = functionText(transportSource, 'answerForApp');
    expect(door).toContain('failureForApp(');
    const outside = transportSource.replace(door, '');
    // No failure literal, and no read of a result's message, anywhere but the door.
    expect(outside).not.toMatch(/ok:\s*false/);
    expect(outside).not.toMatch(/\bresult\.message\b/);
    // The one message written out here is the host's own F15 sentence, and it is handed to the door.
    expect(outside).not.toMatch(/\bmessage:(?!\s*ENDPOINTS_UNCONFIRMED\b)/);
    expect(outside).toMatch(/answerForApp\(\{ code: ERROR_CODES\.CONSENT_REQUIRED, message: ENDPOINTS_UNCONFIRMED, retryable: false \}\)/);
  });

  it.each(['createDirectAppTransport', 'createServerAppTransport'])('every answer of %s’s send is the door’s', (name) => {
    const body = functionText(transportSource, name);
    const returns = body.split('\n').map((line) => line.trim()).filter((line) => line.startsWith('return ') || line === 'return;');
    // The transport object itself, then nothing but the door.
    expect(returns[0]).toBe('return {');
    const answers = returns.slice(1);
    expect(answers.length).toBeGreaterThan(0);
    expect(answers.filter((line) => !line.startsWith('return answerForApp('))).toEqual([]);
    // …and the leaf call itself is inside the door's argument, never returned bare.
    expect(body).not.toMatch(/return\s+(await\s+)?(inner\.send|runAgentTurn)\(/);
  });

  it('the functions of agent/transport.ts that answer a transport are the four known ones', () => {
    const answering = [...transportSource.matchAll(/^export (?:async )?function (\w+)\([^\n]*\): AgentTransport \{$/gm)].map((match) => match[1]);
    expect(answering.sort()).toEqual(['createAppTransport', 'createDirectAppTransport', 'createServerAppTransport', 'resolveAppTransport']);
    // The two that choose a producer answer through one, and build nothing themselves.
    for (const name of ['createAppTransport', 'resolveAppTransport']) {
      const body = functionText(transportSource, name);
      expect(body).not.toMatch(/runAgentTurn\(|createHttpTransport\(|createTurnAdapter\(/);
    }
    expect(functionText(transportSource, 'resolveAppTransport')).toMatch(/createDirectAppTransport\(/);
    expect(functionText(transportSource, 'createAppTransport')).toMatch(/resolveAppTransport\(mode, provider, transportOptions\)\.send\(/);
  });

  it('every `send` in agent/transport.ts is one `try`, and its `catch` binds nothing and answers through the door with the fixed failure for a throw', () => {
    // No `catch` in the file binds what was thrown: it cannot be read, so it cannot be forwarded.
    expect(transportSource).not.toMatch(/\bcatch\s*\(/);
    // Three transports are built here, and each one's `send` is an async method — none is left to throw where it stands.
    expect(transportSource.match(/^\s*async send\(/gm)).toHaveLength(3);
    expect(transportSource).not.toMatch(/^\s*send\(/m);
    for (const name of ['createDirectAppTransport', 'createServerAppTransport', 'createAppTransport']) {
      const body = functionText(transportSource, name);
      // The `try` opens on the first line of `send`…
      expect(body).toMatch(/async send\(wire, [^)]*\) \{\n\s*try \{\n/);
      // …and its `catch` is the method's last word: the door, handed the fixed failure and the think's signal.
      expect(body).toMatch(/\n\s*\} catch \{\n\s*return answerForApp\(failureForThrow\((?:options\.)?signal\)\);\n\s*\}\n\s*\},\n\s*\};\n\}$/);
      expect(body.match(/\bcatch\b/g)).toHaveLength(1);
    }
    // The transport the Run view holds AWAITS its producer inside the try: a producer that came to reject would
    // otherwise pass the `catch` by (today neither can — the two rows above — so this line is the belt's own pin).
    expect(functionText(transportSource, 'createAppTransport')).toMatch(/\n\s*return await resolveAppTransport\(mode, provider, transportOptions\)\.send\(wire, options\);\n\s*\} catch \{/);
    // The fixed failure is built where the scrub lives, from the signal alone: it is handed nothing that was thrown.
    const scrubSource = stripComments(readFileSync(path.join(SRC, 'schedule/scrub.ts'), 'utf8'));
    expect(scrubSource).toMatch(/export function failureForThrow\(signal: AbortSignal \| undefined\): TransportFailure \{/);
  });

  it('agent/transport.ts is the only source file that speaks AgentTransport AND runs a model turn or reaches a hub', () => {
    const both = sourceFiles(SRC)
      .filter((file) => {
        const code = stripComments(readFileSync(file, 'utf8'));
        return /\bAgentTransport\b/.test(code) && /\b(runAgentTurn|createHttpTransport)\(/.test(code);
      })
      .map((file) => path.relative(SRC, file));
    expect(both).toEqual(['agent/transport.ts']);
  });
});
