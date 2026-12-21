// runFollowsFile.test.tsx — TASK-20261221-proven-updates S4 (AC6): the running frame follows the
// FILE, not a thread.
//
// Before this, the frame reloaded only when one effect in `RunView` saw the right thread's
// `chat.lastArtifact` — so an edit written by another thread of the same app (a builder thread
// still running after the user navigated, ADR-0062) left the old code on screen. Now the view
// listens to the version fan-out every writer already calls (`onAppVersionChanged`), re-reads the
// file on a bump, and:
//   - a change whose source is `own` (the user's chat edit, from ANY thread) swaps the frame when
//     the app is idle — no think in flight — and while it waits a strip says the update is ready
//     and offers "apply now". A chat turn still running is no reason to wait: it wrote the version.
//   - every other source keeps the offer-and-click rule (ADR-0045 unchanged), and a version this
//     view brought in itself is never announced as someone else's.
//
// The writes go through the REAL artifact sink (`createAppTargetSink`), the one every chat surface
// owns, so the hand-off from the writer to the frame is what is tested — not either half alone.
import { act, useEffect } from 'react';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { UserDb } from '@snugprotocol/db';
import { FRAME_TYPES, type Frame } from '@snugprotocol/protocol';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Each case cold-imports the real run view after `vi.resetModules()` (the runAvailability budget).
vi.setConfig({ testTimeout: 20_000 });

const V1 = '<!doctype html><html><head><title>Pomodoro</title></head><body>timer v1</body></html>';
const V2 = '<!doctype html><html><head><title>Pomodoro</title></head><body>timer v2</body></html>';
const V3 = '<!doctype html><html><head><title>Pomodoro</title></head><body>timer v3</body></html>';

/** The app frame, stood in for: what it was mounted with, how often, and its `onFrame` seam. */
const frame: { html?: string; mounts: number; onFrame?: (direction: 'inbound' | 'outbound', frame: Frame) => void } = { mounts: 0 };

function FakeAppFrame(props: { html: string; onFrame?: (direction: 'inbound' | 'outbound', frame: Frame) => void }): ReactElement {
  useEffect(() => {
    frame.mounts += 1;
  }, []);
  frame.html = props.html;
  if (props.onFrame !== undefined) frame.onFrame = props.onFrame;
  return <div data-testid="fake-app-frame" />;
}

interface Harness {
  RunView: typeof import('../run/RunView.js')['default'];
  signals: typeof import('../platform/signals.js');
  sink: typeof import('../agent/artifactSink.js');
  fanOut: typeof import('../state/appVersionChanged.js');
  db: UserDb;
  turn: number;
}

/** See hubAvailability.test.tsx: a timed-out test must not touch the next one's DOM or act queue. */
let turn = 0;
function stillMyTurn(mine: number): void {
  if (mine !== turn) throw new Error('this test was abandoned (it timed out) — it must not touch the next test’s modules or DOM');
}

/** `chatBusy`: the rail chat reports a turn still running (the turn that is writing the version). */
async function fresh(options: { chatBusy?: boolean } = {}): Promise<Harness> {
  const mine = turn;
  vi.resetModules();
  vi.doMock('@snugprotocol/runner', async (importOriginal) => ({ ...(await importOriginal<typeof import('@snugprotocol/runner')>()), SnugAppFrame: FakeAppFrame }));
  if (options.chatBusy === true) {
    vi.doMock('../agent/useBuilderChat.js', async (importOriginal) => {
      const original = await importOriginal<typeof import('../agent/useBuilderChat.js')>();
      return { ...original, useBuilderChat: (...args: Parameters<typeof original.useBuilderChat>) => ({ ...original.useBuilderChat(...args), busy: true }) };
    });
  }
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  localStorage.clear();
  sessionStorage.clear();
  frame.html = undefined;
  frame.mounts = 0;
  frame.onFrame = undefined;
  const helper = await import('./userdbTestHelper.js');
  stillMyTurn(mine);
  const db = await helper.installTestUserDb();
  stillMyTurn(mine);
  const signals = await import('../platform/signals.js');
  const sink = await import('../agent/artifactSink.js');
  const fanOut = await import('../state/appVersionChanged.js');
  const run = await import('../run/RunView.js');
  stillMyTurn(mine);
  return { RunView: run.default, signals, sink, fanOut, db, turn: mine };
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  turn++;
  if (root !== undefined) {
    const current = root;
    await act(async () => current.unmount());
  }
  container?.remove();
  container = undefined;
  root = undefined;
  vi.doUnmock('@snugprotocol/runner');
  vi.doUnmock('../agent/useBuilderChat.js');
  vi.restoreAllMocks();
});

async function settle(times = 6): Promise<void> {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function openApp(harness: Harness, id: string): Promise<void> {
  stillMyTurn(harness.turn);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={[`/run/${id}`]}>
        <Routes>
          <Route path="/run/:id" element={<harness.RunView />} />
          <Route path="/" element={<div data-testid="hub-route" />} />
        </Routes>
      </MemoryRouter>,
    );
  });
  await settle();
}

const agentOffer = (): HTMLElement | null => container?.querySelector<HTMLElement>('[data-testid="agent-updated"]') ?? null;
const readyStrip = (): HTMLElement | null => container?.querySelector<HTMLElement>('[data-testid="own-update-ready"]') ?? null;
const applyNow = (): HTMLButtonElement => {
  const button = container?.querySelector<HTMLButtonElement>('[data-testid="own-update-apply"]');
  if (button == null) throw new Error('no apply-now button');
  return button;
};

/** The rail chat's own write: the sink pinned to the app the run view shows. */
async function railChatEdit(harness: Harness, appId: string, html: string): Promise<void> {
  await act(async () => {
    await harness.sink.createAppTargetSink({ pinnedAppId: appId }).write(html);
  });
  await settle();
}

/** A write from ANOTHER thread of the same app: a builder thread whose durable pin is this app. */
async function otherThreadEdit(harness: Harness, appId: string, html: string): Promise<void> {
  await act(async () => {
    await harness.sink.createAppTargetSink({ initialTargetId: appId }).write(html);
  });
  await settle();
}

/** The app asked its brain something and the reply has not come back. */
async function startThink(): Promise<void> {
  const message = { v: 1, type: FRAME_TYPES.appMessage, requestId: 'req-1', instanceId: 'i', appId: 'a', action: 'move', payload: {}, state: {} } as unknown as Frame;
  await act(async () => frame.onFrame!('inbound', message));
}

async function finishThink(): Promise<void> {
  const reply = { v: 1, type: FRAME_TYPES.appResponse, requestId: 'req-1', instanceId: 'i', ok: true, streaming: false, data: {} } as unknown as Frame;
  await act(async () => frame.onFrame!('outbound', reply));
  await settle();
}

describe('the running frame follows the file, not a thread (AC6)', () => {
  it('a rail-chat edit remounts the frame with the new version — and announces nothing as the agent’s', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    expect(frame.html).toBe(V1);
    const mounts = frame.mounts;

    await railChatEdit(harness, app.appId, V2);

    expect(frame.html).toBe(V2);
    expect(frame.mounts, 'the frame remounted on the new code').toBeGreaterThan(mounts);
    expect(agentOffer(), 'the user’s own edit is not "your agent updated this app"').toBeNull();
    expect(readyStrip(), 'nothing waits: the app was idle').toBeNull();
  });

  it('an edit written by a DIFFERENT thread of the same app lands in the open frame too', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    const mounts = frame.mounts;

    await otherThreadEdit(harness, app.appId, V2);

    expect(frame.html).toBe(V2);
    expect(frame.mounts).toBeGreaterThan(mounts);
    expect(agentOffer()).toBeNull();

    // And again — the view keeps following, it did not take one change and stop.
    await otherThreadEdit(harness, app.appId, V3);
    expect(frame.html).toBe(V3);
  });

  it('an edit to ANOTHER app leaves this frame alone', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    const other = harness.db.installApp({ displayName: 'Chess', html: V1 });
    await openApp(harness, app.appId);
    const mounts = frame.mounts;

    await otherThreadEdit(harness, other.appId, V2);

    expect(frame.html).toBe(V1);
    expect(frame.mounts).toBe(mounts);
    expect(readyStrip()).toBeNull();
    expect(agentOffer()).toBeNull();
  });

  it('an own edit MID-THINK waits for the think behind an "update ready — apply now" strip, then swaps on its own', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    await startThink();
    const mounts = frame.mounts;

    await railChatEdit(harness, app.appId, V2);

    expect(frame.html, 'a frame remounted mid-think would drop the reply it was promised').toBe(V1);
    expect(frame.mounts).toBe(mounts);
    expect(readyStrip()?.textContent).toContain('update ready');
    expect(applyNow().textContent).toBe('apply now');
    expect(agentOffer(), 'one strip, in the user’s own words — not the agent offer').toBeNull();

    await finishThink();

    expect(frame.html).toBe(V2);
    expect(frame.mounts).toBeGreaterThan(mounts);
    expect(readyStrip()).toBeNull();
  });

  it('"apply now" swaps at once, think or no think', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    await startThink();
    await railChatEdit(harness, app.appId, V2);
    expect(frame.html).toBe(V1);

    await act(async () => applyNow().click());
    await settle();

    expect(frame.html).toBe(V2);
    expect(readyStrip()).toBeNull();
  });

  it('a chat turn still running is no reason to wait — that turn is what wrote the version', async () => {
    const harness = await fresh({ chatBusy: true });
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    const mounts = frame.mounts;

    await railChatEdit(harness, app.appId, V2);

    expect(frame.html).toBe(V2);
    expect(frame.mounts).toBeGreaterThan(mounts);
    expect(readyStrip()).toBeNull();
  });

  it('a non-own version this view brings in itself (a starter update from its header) is never announced as someone else’s, nor swapped under the user', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    const mounts = frame.mounts;

    // What the header's starter update does before its `onUpdated` reload: the version, then the fan-out.
    await act(async () => {
      const meta = harness.db.saveAppVersion(app.appId, V2, 'starter update');
      harness.fanOut.onAppVersionChanged(harness.db, app.appId, meta.version, 'starter', new Date().toISOString());
    });
    await settle();

    expect(agentOffer(), 'the user just took this update here — it is not "your agent updated this app"').toBeNull();
    expect(readyStrip()).toBeNull();
    expect(frame.mounts, 'a non-own version never swaps by itself (ADR-0045)').toBe(mounts);
  });

  it('an agent hand-in keeps the offer-and-click rule (ADR-0045) — it is never auto-swapped, even right after an own edit was waiting', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    await startThink();
    await railChatEdit(harness, app.appId, V2);
    expect(readyStrip()).not.toBeNull();
    const mounts = frame.mounts;

    // The runner's hand-in: a new version in the file, the fan-out with `agent`, then the library signal.
    await act(async () => {
      const meta = harness.db.saveAppVersion(app.appId, V3, 'updated by your agent');
      harness.fanOut.onAppVersionChanged(harness.db, app.appId, meta.version, 'agent', new Date().toISOString());
      harness.signals.bumpLibraryRevision();
    });
    await settle();
    await finishThink();

    expect(agentOffer()?.textContent).toContain('your agent updated this app');
    expect(readyStrip(), 'the file now holds the agent’s version: it is offered, not applied').toBeNull();
    expect(frame.html).toBe(V1);
    expect(frame.mounts).toBe(mounts);
  });

  it('an own update waiting on a think is not relabelled as the agent’s when an UNRELATED library change lands', async () => {
    const harness = await fresh();
    const app = harness.db.installApp({ displayName: 'Pomodoro', html: V1 });
    await openApp(harness, app.appId);
    await startThink();
    await railChatEdit(harness, app.appId, V2);

    harness.db.installApp({ displayName: 'Chess', html: V3 });
    await act(async () => harness.signals.bumpLibraryRevision());
    await settle();

    expect(readyStrip()).not.toBeNull();
    expect(agentOffer()).toBeNull();
  });

  it('RunView no longer reloads from a thread’s `lastArtifact` (the frame follows the file)', () => {
    const source = readFileSync(path.resolve(__dirname, '../run/RunView.tsx'), 'utf8');
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\blastArtifact\b/);
  });
});
