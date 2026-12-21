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

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppTargetSink, DEMO_OVERWRITE_REFUSAL, refuseDemoOverwrite } from '../agent/artifactSink.js';
import { useBuilderChat, type BuilderChat } from '../agent/useBuilderChat.js';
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
});
