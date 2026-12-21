// The host's opt-in boot-report seat (TASK-20261221-proven-updates AC1, runner half).
//
// Two halves, deliberately in one file so the twin is visible:
// - a LIVE frame (no `bootReport` option) treats a reporter-shaped message exactly as it
//   did before the seat existed. Those rows are characterization: they were written and
//   run green against the host BEFORE the seat was added, and must never be edited to
//   make the seat pass (C2 — the live message path is unchanged by construction);
// - a REHEARSAL frame (the option configured) delivers a well-formed report carrying the
//   matching nonce to `onReport`, and nothing else.
//
// jsdom rule (lessons/tests 2026-10-12): a throwing `message` listener becomes a window
// `error` event, so every "ignored" row also asserts that no `error` event fired.
import { FRAME_TYPES, PROTOCOL_VERSION, type Frame } from '@snugprotocol/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceFrame, flush, messageFrame, mountHost, postFromApp, type HostContext, type MountOptions } from './harness.js';

const NONCE = 'nonce-3f9c1b7e5a';

const contexts: HostContext[] = [];
const errorListeners: Array<(event: Event) => void> = [];
async function mount(options: MountOptions = {}): Promise<HostContext> {
  const ctx = await mountHost(options);
  contexts.push(ctx);
  return ctx;
}
afterEach(() => {
  while (contexts.length > 0) contexts.pop()!.destroy();
  while (errorListeners.length > 0) window.removeEventListener('error', errorListeners.pop()!);
  vi.restoreAllMocks();
});

/** A message shaped exactly like the in-frame reporter's (see boot-reporter.ts). */
const reportMessage = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  snugBoot: 1,
  nonce: NONCE,
  kind: 'error',
  message: 'Uncaught TypeError: x is undefined',
  line: 233,
  col: 14,
  directive: '',
  blocked: '',
  ...over,
});

interface Outcome {
  /** Frames posted to the app, with the random instanceId normalized. */
  posted: unknown[];
  /** onFrame observations (`direction:type`). */
  observed: string[];
  transportCalls: number;
  /** Window `error` events — a throwing listener surfaces here in jsdom. */
  windowErrors: number;
}

function normalize(frame: Frame): unknown {
  return JSON.parse(JSON.stringify(frame, (key, value: unknown) => (key === 'instanceId' ? '<instance>' : value)));
}

/** Delivers `messages` from the app frame and records everything the host did about them. */
async function deliver(ctx: HostContext, messages: unknown[]): Promise<Outcome> {
  let windowErrors = 0;
  const onError = (event: Event): void => {
    windowErrors += 1;
    event.preventDefault();
  };
  errorListeners.push(onError);
  window.addEventListener('error', onError);
  const postedBefore = ctx.posted.length;
  const observedBefore = ctx.observed.length;
  const callsBefore = ctx.transport.calls.length;
  for (const message of messages) postFromApp(ctx.iframe, message);
  await flush();
  return {
    posted: ctx.posted.slice(postedBefore).map(normalize),
    observed: ctx.observed.slice(observedBefore).map((o) => `${o.direction}:${o.type}`),
    transportCalls: ctx.transport.calls.length - callsBefore,
    windowErrors,
  };
}

const SILENCE: Outcome = { posted: [], observed: [], transportCalls: 0, windowErrors: 0 };

/**
 * Reporter-shaped messages a frame could send, each with what TODAY's host does about it.
 * The seat must leave every row untouched when it is not configured — and when it is
 * configured but the nonce does not match.
 */
const LIVE_ROWS: Array<{ name: string; message: (instanceId: string) => unknown; expected: (outcome: Outcome) => void }> = [
  {
    name: 'a plain reporter message is non-snug traffic: dropped in silence',
    message: () => reportMessage(),
    expected: (outcome) => expect(outcome).toEqual(SILENCE),
  },
  {
    name: 'every reporter kind is dropped in silence',
    message: () => reportMessage({ kind: 'load', message: '' }),
    expected: (outcome) => expect(outcome).toEqual(SILENCE),
  },
  {
    name: 'a reporter message that is also a MALFORMED app-message is answered as unparseable',
    message: () => reportMessage({ v: PROTOCOL_VERSION, type: FRAME_TYPES.appMessage, requestId: 'req-live-1' }),
    expected: (outcome) => {
      expect(outcome.posted).toHaveLength(1);
      expect(outcome.posted[0]).toMatchObject({
        type: FRAME_TYPES.appResponse,
        requestId: 'req-live-1',
        ok: false,
        error: { code: 'MALFORMED', retryable: false },
      });
      expect(outcome.observed).toEqual([`outbound:${FRAME_TYPES.appResponse}`]);
      expect(outcome.transportCalls).toBe(0);
      expect(outcome.windowErrors).toBe(0);
    },
  },
  {
    name: 'a reporter message carrying an unsupported protocol version is answered UNSUPPORTED_VERSION',
    message: () => reportMessage({ v: 999, type: FRAME_TYPES.appMessage, requestId: 'req-live-2' }),
    expected: (outcome) => {
      expect(outcome.posted).toHaveLength(1);
      expect(outcome.posted[0]).toMatchObject({
        type: FRAME_TYPES.appResponse,
        requestId: 'req-live-2',
        ok: false,
        error: { code: 'UNSUPPORTED_VERSION', retryable: false },
      });
      expect(outcome.windowErrors).toBe(0);
    },
  },
  {
    name: 'a reporter message that is also a valid app-message still reaches the agent',
    message: (instanceId) => ({ ...reportMessage(), ...messageFrame('req-live-3', instanceId) }),
    expected: (outcome) => {
      expect(outcome.transportCalls).toBe(1);
      expect(outcome.observed).toEqual([`inbound:${FRAME_TYPES.appMessage}`, `outbound:${FRAME_TYPES.appResponse}`]);
      expect(outcome.posted[0]).toMatchObject({ type: FRAME_TYPES.appResponse, requestId: 'req-live-3', ok: true });
      expect(outcome.windowErrors).toBe(0);
    },
  },
  {
    name: 'a reporter message that is also a valid announce is still acked with host-ready',
    message: () => ({ ...reportMessage(), ...announceFrame() }),
    expected: (outcome) => {
      expect(outcome.observed).toEqual([`inbound:${FRAME_TYPES.announce}`, `outbound:${FRAME_TYPES.hostReady}`]);
      expect(outcome.posted[0]).toMatchObject({ type: FRAME_TYPES.hostReady });
      expect(outcome.windowErrors).toBe(0);
    },
  },
];

describe('a live frame (no bootReport option) treats reporter-shaped messages exactly as before', () => {
  for (const row of LIVE_ROWS) {
    it(row.name, async () => {
      const ctx = await mount();
      const instanceId = await ctx.connect();
      row.expected(await deliver(ctx, [row.message(instanceId)]));
    });
  }

  it('a flood of reporter messages changes nothing: no post, no observation, no strike', async () => {
    const ctx = await mount();
    await ctx.connect();
    const flood = Array.from({ length: 500 }, (_, index) => reportMessage({ message: `boom ${index}` }));
    expect(await deliver(ctx, flood)).toEqual(SILENCE);
    expect(ctx.budget.data.get('test-budget') ?? 0).toBe(0);
  });
});
