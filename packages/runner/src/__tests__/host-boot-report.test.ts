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
import { MAX_BOOT_REPORTS_PER_CATEGORY, MAX_BOOT_REPORT_TEXT_CHARS, type BootReport } from '../boot-reporter.js';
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

// ------------------------------------------------------------ the configured seat

interface Seat {
  reports: BootReport[];
  options: MountOptions['options'];
}

function seat(nonce = NONCE): Seat {
  const reports: BootReport[] = [];
  return { reports, options: { bootReport: { nonce, onReport: (report: BootReport) => void reports.push(report) } } };
}

describe('a rehearsal frame (bootReport configured) hears its own reporter', () => {
  it('delivers a matching report to onReport — normalized, and nothing else happens', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    expect(await deliver(ctx, [reportMessage({ extra: 'dropped' })])).toEqual(SILENCE);
    expect(s.reports).toEqual([
      { kind: 'error', message: 'Uncaught TypeError: x is undefined', line: 233, col: 14, directive: '', blocked: '' },
    ]);
  });

  it('delivers every kind, in arrival order', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await deliver(ctx, [
      reportMessage({ kind: 'csp', message: '', directive: 'script-src-elem', blocked: 'https://evil.example/x.js' }),
      reportMessage({ kind: 'rejection', message: 'nope' }),
      reportMessage({ kind: 'load', message: '' }),
    ]);
    expect(s.reports.map((r) => r.kind)).toEqual(['csp', 'rejection', 'load']);
    expect(s.reports[0]).toMatchObject({ directive: 'script-src-elem', blocked: 'https://evil.example/x.js' });
  });

  it('hears reports before the document loaded and before the app announced (start-up errors come first)', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options, load: false });
    await deliver(ctx, [reportMessage()]);
    expect(s.reports).toHaveLength(1);
  });

  it('a report is consumed BEFORE the frame parser: a matching report that is also a snug frame is never routed', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    const instanceId = await ctx.connect();
    const outcome = await deliver(ctx, [
      { ...reportMessage(), ...messageFrame('req-seat-1', instanceId) },
      { ...reportMessage(), ...announceFrame() },
      reportMessage({ v: PROTOCOL_VERSION, type: FRAME_TYPES.appMessage, requestId: 'req-seat-2' }),
    ]);
    expect(outcome).toEqual(SILENCE);
    expect(s.reports).toHaveLength(3);
  });

  it('reports never touch the parse-failure budget', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    await deliver(ctx, [reportMessage(), reportMessage({ kind: 'bogus' }), reportMessage({ nonce: 'someone-else' })]);
    expect(ctx.budget.data.get('test-budget') ?? 0).toBe(0);
  });
});

describe('a rehearsal frame ignores everything that is not its own report', () => {
  it('wrong SOURCE: the right nonce from any window but the frame is ignored', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    const other = document.createElement('iframe');
    document.body.appendChild(other);
    let windowErrors = 0;
    const onError = (): void => void (windowErrors += 1);
    errorListeners.push(onError);
    window.addEventListener('error', onError);
    const postedBefore = ctx.posted.length;
    try {
      for (const source of [window, other.contentWindow, null]) {
        const event = new MessageEvent('message', { data: reportMessage() });
        Object.defineProperty(event, 'source', { value: source });
        window.dispatchEvent(event);
      }
      await flush();
    } finally {
      other.remove();
    }
    expect(s.reports).toEqual([]);
    expect(ctx.posted.length).toBe(postedBefore);
    expect(windowErrors).toBe(0);
  });

  for (const row of LIVE_ROWS) {
    it(`wrong NONCE falls through to the live path, unchanged: ${row.name}`, async () => {
      const s = seat('the-configured-nonce');
      const configured = await mount({ options: s.options });
      const live = await mount();
      // The row's message carries NONCE, which is not the configured nonce.
      const seated = await deliver(configured, [row.message(await configured.connect())]);
      const bare = await deliver(live, [row.message(await live.connect())]);
      row.expected(seated);
      expect(seated).toEqual(bare);
      expect(s.reports).toEqual([]);
    });
  }

  it('a nonce that is missing, not a string, or only a prefix of the configured one is ignored', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    const outcome = await deliver(ctx, [
      { ...reportMessage(), nonce: undefined },
      reportMessage({ nonce: 42 }),
      reportMessage({ nonce: NONCE.slice(0, -1) }),
      reportMessage({ nonce: `${NONCE} ` }),
      reportMessage({ nonce: [NONCE] }),
      reportMessage({ snugBoot: 2 }),
      reportMessage({ snugBoot: true }),
      'snugBoot',
      null,
      [reportMessage()],
    ]);
    expect(outcome).toEqual(SILENCE);
    expect(s.reports).toEqual([]);
  });

  it('an EMPTY configured nonce matches nothing — the seat cannot be configured open', async () => {
    const s = seat('');
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    expect(await deliver(ctx, [reportMessage({ nonce: '' }), reportMessage()])).toEqual(SILENCE);
    expect(s.reports).toEqual([]);
  });

  it('a malformed report with the right nonce is dropped in silence — never delivered, never answered', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    const outcome = await deliver(ctx, [
      reportMessage({ kind: 'announce' }),
      reportMessage({ kind: 7 }),
      { snugBoot: 1, nonce: NONCE },
      reportMessage({ kind: 'bogus', v: PROTOCOL_VERSION, type: FRAME_TYPES.appMessage, requestId: 'req-seat-3' }),
    ]);
    expect(outcome).toEqual(SILENCE);
    expect(s.reports).toEqual([]);
  });

  it('OVERSIZE: a megabyte of report text is clamped before the embedder sees it', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await deliver(ctx, [
      reportMessage({ message: 'm'.repeat(1_000_000), directive: 'd'.repeat(100_000), blocked: 'b'.repeat(100_000), line: 1e300, col: -4 }),
    ]);
    expect(s.reports).toHaveLength(1);
    const [report] = s.reports;
    expect(report!.message).toHaveLength(MAX_BOOT_REPORT_TEXT_CHARS);
    expect(report!.directive.length).toBeLessThanOrEqual(MAX_BOOT_REPORT_TEXT_CHARS);
    expect(report!.blocked.length).toBeLessThanOrEqual(MAX_BOOT_REPORT_TEXT_CHARS);
    expect([report!.line, report!.col]).toEqual([0, 0]);
    expect(Object.keys(report!).sort()).toEqual(['blocked', 'col', 'directive', 'kind', 'line', 'message']);
  });

  it('FLOOD: each category is capped, and a flood of one cannot starve `load` or a blocked script', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    await ctx.connect();
    const flood = [
      ...Array.from({ length: 2000 }, (_, i) => reportMessage({ message: `boom ${i}` })),
      ...Array.from({ length: 2000 }, (_, i) => reportMessage({ kind: 'csp', message: '', directive: 'img-src', blocked: `https://img.example/${i}.png` })),
      ...Array.from({ length: 2000 }, (_, i) => reportMessage({ kind: 'rejection', message: `rejected ${i}` })),
      reportMessage({ kind: 'csp', message: '', directive: 'script-src-elem', blocked: 'https://evil.example/x.js' }),
      reportMessage({ kind: 'error', message: 'Script error.', line: 0, col: 0 }),
      ...Array.from({ length: 2000 }, () => reportMessage({ kind: 'load', message: '' })),
    ];
    expect(await deliver(ctx, flood)).toEqual(SILENCE);
    const count = (predicate: (report: BootReport) => boolean): number => s.reports.filter(predicate).length;
    expect(count((r) => r.kind === 'error' && r.message !== 'Script error.')).toBe(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(count((r) => r.kind === 'error' && r.message === 'Script error.')).toBe(1);
    expect(count((r) => r.directive === 'img-src')).toBe(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(count((r) => r.directive === 'script-src-elem')).toBe(1);
    expect(count((r) => r.kind === 'rejection')).toBe(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(count((r) => r.kind === 'load')).toBe(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(s.reports.length).toBeLessThanOrEqual(MAX_BOOT_REPORTS_PER_CATEGORY * 6);
    // The frame still works after the flood: the seat is not a way to wedge the host.
    const after = await deliver(ctx, [announceFrame()]);
    expect(after.observed).toEqual([`inbound:${FRAME_TYPES.announce}`, `outbound:${FRAME_TYPES.hostReady}`]);
  });

  it('after destroy nothing is delivered', async () => {
    const s = seat();
    const ctx = await mount({ options: s.options });
    ctx.host.destroy();
    expect(await deliver(ctx, [reportMessage()])).toEqual(SILENCE);
    expect(s.reports).toEqual([]);
  });

  it('after a navigation cutoff nothing is delivered (F2 holds for reports too)', async () => {
    const onNavigatedAway = vi.fn();
    const s = seat();
    const ctx = await mount({ options: { ...s.options, onNavigatedAway } });
    ctx.fireLoad(); // a load nobody assigned
    expect(onNavigatedAway).toHaveBeenCalledTimes(1);
    expect(await deliver(ctx, [reportMessage()])).toEqual(SILENCE);
    expect(s.reports).toEqual([]);
  });

  it('configuring the seat changes nothing else: capabilities, the ready frame and ordinary traffic are the live frame’s', async () => {
    const s = seat();
    const configured = await mount({ options: s.options });
    const live = await mount();
    const traffic = (instanceId: string): unknown[] => [
      messageFrame('req-twin-1', instanceId),
      { v: PROTOCOL_VERSION, type: FRAME_TYPES.appMessage, requestId: 'req-twin-2' },
      { type: 'not-snug' },
      announceFrame(),
    ];
    const seated = await deliver(configured, traffic(await configured.connect()));
    const bare = await deliver(live, traffic(await live.connect()));
    expect(seated).toEqual(bare);
    expect(seated.posted.length).toBeGreaterThan(0);
    expect(s.reports).toEqual([]);
  });
});
