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
// No real key and no network: every key here is made up.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { openaiAdapter, type AgentAdapter } from '@snugprotocol/adapters';
import { ERROR_CODES, FRAME_TYPES, PROTOCOL_VERSION, type Frame } from '@snugprotocol/protocol';
import { createRunnerHost, type AgentTransport, type RunnerHostOptions, type TransportResult } from '@snugprotocol/runner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seat = vi.hoisted(() => ({ adapter: undefined as unknown, keysHanded: [] as Array<string | undefined> }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../agent/adapter.js')>();
  return {
    ...real,
    // The adapter under test stands where the real one is built; everything else is the module's own.
    createTurnAdapter: (config: Parameters<typeof real.createTurnAdapter>[0], purpose: Parameters<typeof real.createTurnAdapter>[1]) => {
      seat.keysHanded.push(config.key);
      return (seat.adapter as AgentAdapter | undefined) ?? real.createTurnAdapter(config, purpose);
    },
  };
});

import { createDirectAppTransport, createServerAppTransport } from '../agent/transport.js';
import { FAILURE_REASON_WITHHELD } from '../schedule/scrub.js';
import { SCHEDULED_REPLY_WITHHELD, createScheduledTransport } from '../schedule/scheduledTransport.js';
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
// transport written in another package.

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
