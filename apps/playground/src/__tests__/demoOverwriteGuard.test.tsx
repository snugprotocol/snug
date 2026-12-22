// demoOverwriteGuard — TASK-20261221-proven-updates AC10: the demo brain never overwrites an app.
//
// The demo brain is a script: whatever the user asks, it writes the same tiny oracle. Beside an
// app that already exists that is never the change the user asked for, so a demo turn's write to
// an EXISTING app is refused by name and the reply says to connect a brain — while a first demo
// build (a fresh thread, no app yet) is exactly what it was. Two altitudes:
//
//   1. THE WRAPPER — `refuseDemoOverwrite` passes every non-demo write through, installs a demo
//      turn's first build, and refuses (throws the named refusal, saves nothing) a demo turn's
//      write to an app that exists.
//   2. THE HOOK — `useBuilderChat` wraps the sink its direct agents are built with, keyed on the
//      brain the TURN actually ran on (the builder's own `onBrain` stamp), so the keyless
//      fall-through to the demo brain is guarded too; the reply is the refusal, never the
//      script's "done — I built you…".
//   3. THE STAMP IS THE THREAD SESSION'S, NOT THE HOOK'S — turns belong to thread sessions
//      (ADR-0062) and one mounted hook serves whichever thread is on screen, so a send in another
//      thread must not clear the stamp of a demo turn still in flight.

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppTargetSink } from '../agent/artifactSink.js';
import { peekThreadSession } from '../agent/threadSessions.js';
// The guard lives WHERE THE DEMO AGENT IS BUILT (the plan's seat for AC10) — the hook's module,
// never the sink's: `artifactSink.ts` is the proven-commit slice's file.
import { DEMO_OVERWRITE_REFUSAL, refuseDemoOverwrite, useBuilderChat, type BuilderChat } from '../agent/useBuilderChat.js';
import { byokKeyPresenceStore, endpointsNeedConfirmStore, modeStore, providerStore } from '../state/mode.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const HTML = '<!DOCTYPE html><html><body>my own ledger</body></html>';
const NEXT = '<!DOCTYPE html><html><body>a scripted oracle</body></html>';

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  modeStore.set('byok');
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
  endpointsNeedConfirmStore.set(false);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
});

describe('the wrapper: refuseDemoOverwrite (AC10)', () => {
  it('a NON-demo turn versions an existing app exactly as the bare sink does', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', html: HTML });
    const onRefused = vi.fn();
    const sink = refuseDemoOverwrite(createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }), {
      isDemoTurn: () => false,
      onRefused,
      getDb: () => Promise.resolve(db),
    });
    await expect(sink.write(NEXT)).resolves.toMatchObject({ id: app.appId, version: 2 });
    expect(db.getAppHtml(app.appId)).toBe(NEXT);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('a demo turn’s FIRST build (no app yet) installs v1 — unchanged', async () => {
    const db = await installTestUserDb();
    const onRefused = vi.fn();
    const sink = refuseDemoOverwrite(createAppTargetSink({ getDb: () => Promise.resolve(db) }), {
      isDemoTurn: () => true,
      onRefused,
      getDb: () => Promise.resolve(db),
    });
    const written = await sink.write(NEXT, 'Oracle');
    expect(written.version).toBe(1);
    expect(db.getAppHtml(written.id)).toBe(NEXT);
    expect(onRefused).not.toHaveBeenCalled();
  });

  it('a demo turn’s write to an app that EXISTS is refused by name and saves nothing', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', html: HTML });
    const onRefused = vi.fn();
    const sink = refuseDemoOverwrite(createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }), {
      isDemoTurn: () => true,
      onRefused,
      getDb: () => Promise.resolve(db),
    });
    await expect(sink.write(NEXT)).rejects.toThrow(DEMO_OVERWRITE_REFUSAL);
    expect(db.getAppHtml(app.appId)).toBe(HTML);
    expect(db.listAppVersions(app.appId)).toHaveLength(1);
    expect(onRefused).toHaveBeenCalledTimes(1);
  });

  it('the refusal names the demo brain and says to connect a brain', () => {
    expect(DEMO_OVERWRITE_REFUSAL).toMatch(/demo brain/);
    expect(DEMO_OVERWRITE_REFUSAL).toMatch(/not changed/);
    expect(DEMO_OVERWRITE_REFUSAL).toMatch(/connect a brain/);
  });

  it('the target id is still the inner sink’s (the wrapper pins nothing of its own)', async () => {
    const db = await installTestUserDb();
    const inner = createAppTargetSink({ pinnedAppId: 'app-x', getDb: () => Promise.resolve(db) });
    const sink = refuseDemoOverwrite(inner, { isDemoTurn: () => true, getDb: () => Promise.resolve(db) });
    await expect(sink.ensureTargetId()).resolves.toBe('app-x');
  });
});

describe('the hook: a demo turn never overwrites an app (AC10)', () => {
  function renderChat(threadId: string, pinnedAppId?: string): { chat: () => BuilderChat } {
    const holder: { current: BuilderChat | null } = { current: null };
    function Harness(): ReactElement {
      holder.current = useBuilderChat(threadId, pinnedAppId !== undefined ? { pinnedAppId } : {});
      return <span />;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(<Harness />);
    });
    return {
      chat: () => {
        if (holder.current === null) throw new Error('hook not rendered');
        return holder.current;
      },
    };
  }

  /** One mounted hook whose thread can change WITHOUT a remount — what RunView's rail and BuilderView do. */
  function renderSwitchable(initial: { threadId: string; pinnedAppId?: string }): { chat: () => BuilderChat; show: (next: { threadId: string; pinnedAppId?: string }) => void } {
    const holder: { current: BuilderChat | null } = { current: null };
    let setShown: ((next: { threadId: string; pinnedAppId?: string }) => void) | undefined;
    function Harness(): ReactElement {
      const [shown, set] = useState(initial);
      setShown = set;
      holder.current = useBuilderChat(shown.threadId, shown.pinnedAppId !== undefined ? { pinnedAppId: shown.pinnedAppId } : {});
      return <span />;
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(<Harness />);
    });
    return {
      chat: () => {
        if (holder.current === null) throw new Error('hook not rendered');
        return holder.current;
      },
      show: (next) => act(() => setShown?.(next)),
    };
  }

  async function settleUntil(condition: () => boolean, label: string): Promise<void> {
    for (let i = 0; i < 400 && !condition(); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
    if (!condition()) throw new Error(`did not settle: ${label}`);
  }

  async function turn(chat: () => BuilderChat, db: Awaited<ReturnType<typeof installTestUserDb>>, threadId: string, text: string): Promise<void> {
    const before = db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length;
    act(() => chat().send(text));
    await settleUntil(() => db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length > before && !chat().busy, `turn "${text}" settled`);
  }

  it('a first demo build in a fresh thread is unchanged: v1 installed, the script’s own reply', async () => {
    const db = await installTestUserDb();
    const { chat } = renderChat('thr-demo-first');
    await turn(chat, db, 'thr-demo-first', 'build me tic-tac-toe');

    expect(chat().lastArtifact?.version).toBe(1);
    const agent = chat().messages.at(-1);
    expect(agent?.brainKind).toBe('demo');
    expect(agent?.displayText).toMatch(/tiny oracle/);
    expect(agent?.displayText).not.toContain(DEMO_OVERWRITE_REFUSAL);
  });

  it('a second demo turn in the same thread does NOT version the app it built; the reply is the refusal', async () => {
    const db = await installTestUserDb();
    const { chat } = renderChat('thr-demo-second');
    await turn(chat, db, 'thr-demo-second', 'build me tic-tac-toe');
    const appId = chat().lastArtifact?.artifactId;
    expect(appId).toBeDefined();
    const html = db.getAppHtml(appId!);

    await turn(chat, db, 'thr-demo-second', 'make the board blue');

    expect(db.listAppVersions(appId!)).toHaveLength(1);
    expect(db.getAppHtml(appId!)).toBe(html);
    const agent = chat().messages.at(-1);
    expect(agent?.displayText).toBe(DEMO_OVERWRITE_REFUSAL);
    expect(agent?.error).toBeUndefined();
    expect(agent?.streaming).toBeFalsy();
    const persisted = db.listChatMessages('thr-demo-second').filter((m) => m.role === 'assistant').at(-1);
    expect(persisted?.content).toBe(DEMO_OVERWRITE_REFUSAL);
    expect((persisted?.meta as { artifact?: unknown } | undefined)?.artifact, 'no artifact card for a refused write').toBeUndefined();
  });

  it('a demo turn beside a pinned app the user owns leaves its code untouched', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', html: HTML });
    const { chat } = renderChat(`app:${app.appId}`, app.appId);
    await turn(chat, db, `app:${app.appId}`, 'add a chart');

    expect(db.getAppHtml(app.appId)).toBe(HTML);
    expect(db.listAppVersions(app.appId)).toHaveLength(1);
    expect(chat().messages.at(-1)?.displayText).toBe(DEMO_OVERWRITE_REFUSAL);
  });

  it('the KEYLESS fall-through to the demo brain is guarded too (keyed on the turn’s stamp, not the settings)', async () => {
    providerStore.set('anthropic');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', html: HTML });
    const { chat } = renderChat(`app:${app.appId}`, app.appId);
    await turn(chat, db, `app:${app.appId}`, 'add a chart');

    expect(chat().messages.at(-1)?.brainKind).toBe('demo');
    expect(db.getAppHtml(app.appId)).toBe(HTML);
    expect(chat().messages.at(-1)?.displayText).toBe(DEMO_OVERWRITE_REFUSAL);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /**
   * Verify finding (slice 3): the stamp was ONE ref per hook, reset at every send — while turns
   * are per thread session and neither view remounts on a thread switch. A send in thread B, in
   * the gap between a demo turn's stamp in thread A and its write, cleared A's stamp, and A's
   * write went through the guard. The gap is held open here by the demo brain's own pacing seam
   * (`?demoslow=`): the paced round trip's timer is kept back until thread B has sent.
   */
  it('a send in ANOTHER thread does not clear a demo turn’s stamp: the write still refuses, on the right reply', async () => {
    const HOLD_MS = 4321;
    const held: Array<() => void> = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms !== HOLD_MS) return realSetTimeout(handler, ms, ...args);
      held.push(() => handler(...args));
      return realSetTimeout(() => undefined, 0);
    }) as typeof setTimeout);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));

    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', html: HTML });
    const threadA = `app:${app.appId}`;
    const threadB = 'thr-demo-other-thread';
    const { chat, show } = renderSwitchable({ threadId: threadA, pinnedAppId: app.appId });

    // Thread A: a demo turn beside an app that exists — stamped, then parked before its write.
    window.history.replaceState({}, '', `/?demoslow=${HOLD_MS}`);
    act(() => chat().send('add a chart'));
    await settleUntil(() => held.length > 0, 'thread A’s demo turn reached its paced round trip');
    expect(chat().messages.at(-1)?.brainKind).toBe('demo');
    window.history.replaceState({}, '', '/');

    // The same mounted hook now serves thread B, on a brain that is NOT the demo, and sends.
    act(() => modeStore.set('local'));
    show({ threadId: threadB });
    act(() => chat().send('hello from the other thread'));
    await settleUntil(() => !chat().busy && chat().messages.some((m) => m.role === 'agent' && m.brainKind === 'local'), 'thread B’s turn settled');

    // Thread A's turn resumes: its write is still a DEMO write to an app that exists.
    const sessionA = peekThreadSession(threadA);
    expect(sessionA).toBeDefined();
    await settleUntil(() => {
      for (const release of held.splice(0)) release();
      return sessionA!.store.get().busy === false;
    }, 'thread A’s turn settled');

    expect(db.getAppHtml(app.appId), 'the app the user owns is untouched').toBe(HTML);
    expect(db.listAppVersions(app.appId)).toHaveLength(1);
    expect(sessionA!.store.get().messages.at(-1)?.displayText).toBe(DEMO_OVERWRITE_REFUSAL);
    expect(db.listChatMessages(threadA).filter((m) => m.role === 'assistant').at(-1)?.content).toBe(DEMO_OVERWRITE_REFUSAL);
    // …and the refusal is thread A's alone.
    expect(chat().messages.some((m) => m.displayText === DEMO_OVERWRITE_REFUSAL)).toBe(false);
    expect(db.listChatMessages(threadB).some((m) => m.content === DEMO_OVERWRITE_REFUSAL)).toBe(false);
  });
});
