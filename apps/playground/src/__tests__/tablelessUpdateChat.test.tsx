// tablelessUpdateChat.test.tsx — TASK-20261221-proven-updates slice 17, at the chat: an app that
// has stored NOTHING (a game, a calculator — no table, so its database is zero bytes) gets the
// start-up check like any other. A change that throws at start-up is HELD with the notice; a
// change that starts lands as ONE version.
//
// THIS FILE DOES NOT MOCK THE CHECK. Every other chat-level file replaces `rehearseUpdate` with a
// scripted verdict, and every rehearsal row created a table first — so for a whole task nothing
// saw that a table-less app was never rehearsed at all (its empty database exports as zero bytes,
// the throwaway's import refused them, and "could not run" installs). Here the turn goes through
// the real builder, the real sink, the real `rehearseUpdate` with its DEFAULT deps, the real
// `RehearsalHost` and the runner's frame; only the model (a scripted adapter) and the engine's
// locator (node's, not the bundler's) are stood in for. Without the fix in `run/rehearse.ts` the
// held row installs the throwing change and no frame is ever mounted.
//
// jsdom runs no script inside a srcdoc frame, so this file plays the frame's part: for each hidden
// frame the page mounts it posts what the runner's boot reporter and the app would post. What a
// real browser does with a throwing candidate is the Playwright proof's (slice 7).
//
// The timings are the page's own: a candidate that fails waits out the 2 s load grace, then the
// current version is rehearsed (about 0.4 s) — about 2.4 s for the held row. No key reaches
// anything real and nothing is fetched: the adapter is the package's mock.

import type { MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';
import { FRAME_TYPES, PROTOCOL_VERSION, type DbRequestFrame } from '@snugprotocol/protocol';
import { BOOT_REPORTER_ATTRIBUTE, RUNNER_CSP } from '@snugprotocol/runner';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetThreadSessions } from '../agent/threadSessions.js';
import { useBuilderChat, type BuilderChat } from '../agent/useBuilderChat.js';
import { REHEARSAL_HOST_TEST_ID, RehearsalHost } from '../run/RehearsalHost.js';
import { rehearsalMountStore } from '../run/rehearse.js';
import { byokKeyPresenceStore, endpointsNeedConfirmStore, modeStore, providerStore, setByokKey } from '../state/mode.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Real waits: the held row costs the page's 2 s load grace. Generous on purpose — these bounds
// only matter when something is wrong, or the machine is very loaded.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const h = vi.hoisted(() => ({ script: [] as unknown[], requests: [] as unknown[] }));

// The engine's locator, and nothing else of the check: the throwaway database is the page's own.
vi.mock('../run/wasm.js', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  return { locateWasm: (): string => require.resolve('sql.js/dist/sql-wasm.wasm') };
});

// A keyed direct turn runs the script below; the classifier's own call fails, which routes the
// turn to the builder with its full tool set (AC9).
vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: (_config: unknown, purpose: unknown) =>
      purpose === 'chat'
        ? mockAdapter(h.script as MockTurn[], { onRequest: (request) => h.requests.push(request) })
        : { complete: async () => ({ ok: false as const, code: 'TEST_NO_CLASSIFIER', message: 'no classifier in this test', retryable: false }) },
  };
});

const V1 = `<!DOCTYPE html>
<html>
<head><title>Dice</title></head>
<body>
<button id="roll">roll</button>
<p id="face"></p>
<script>
document.getElementById('face').textContent = String(1);
</script>
</body>
</html>`;
const GOOD_LINE = "document.getElementById('face').textContent = String(1);";
/** A candidate that throws at start-up: `lastRoll` is defined nowhere. */
const BROKEN_LINE = "document.getElementById('face').textContent = String(lastRoll);";
/** What the runner's reporter posts for that throw, as a browser words it. */
const THROWN = 'Uncaught ReferenceError: lastRoll is not defined';

const editTurn = (oldString: string, newString: string): MockTurn => ({ text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString, newString }] } }] });

// ------------------------------------------------------------------ the page: a chat and the hidden host

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let db: UserDb;
let appId: string;
let chat: () => BuilderChat;

function renderPage(threadId: string): void {
  const holder: { current: BuilderChat | null } = { current: null };
  function Chat(): ReactElement {
    holder.current = useBuilderChat(threadId, { pinnedAppId: appId });
    return <span />;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <>
        <Chat />
        <RehearsalHost />
      </>,
    );
  });
  chat = () => {
    if (holder.current === null) throw new Error('hook not rendered');
    return holder.current;
  };
}

// ------------------------------------------------------------------ the frame's part

type Part = 'starts' | 'throws';

interface Played {
  part: Part;
  nonce: string;
  sandbox: string | null;
  srcdoc: string;
}

const frames: { parts: Part[]; played: Played[]; seen: Set<string> } = { parts: [], played: [], seen: new Set() };

function post(iframe: HTMLIFrameElement, data: unknown): void {
  const event = new MessageEvent('message', { data });
  Object.defineProperty(event, 'source', { value: iframe.contentWindow });
  window.dispatchEvent(event);
}

/** Play the next scripted start-up in a frame the page has just mounted. A frame nobody scripted starts. */
function playFrames(): void {
  const mount = rehearsalMountStore.get();
  if (mount === undefined || frames.seen.has(mount.nonce)) return;
  const iframe = container?.querySelector<HTMLIFrameElement>(`[data-testid="${REHEARSAL_HOST_TEST_ID}"] iframe`);
  if (iframe === null || iframe === undefined) return;
  // The frame for THIS mount, with its document assigned: the reporter in it posts with this nonce.
  if (!iframe.srcdoc.includes(BOOT_REPORTER_ATTRIBUTE) || !iframe.srcdoc.includes(mount.nonce)) return;
  const { nonce } = mount;
  frames.seen.add(nonce);
  const part = frames.parts.shift() ?? 'starts';
  frames.played.push({ part, nonce, sandbox: iframe.getAttribute('sandbox'), srcdoc: iframe.srcdoc });
  const report = (over: Record<string, unknown>): void => post(iframe, { snugBoot: 1, nonce, kind: 'load', message: '', line: 0, col: 0, directive: '', blocked: '', ...over });
  if (part === 'throws') {
    // The script throws: the error, the load, and no announce.
    report({ kind: 'error', message: THROWN, line: 9, col: 58 });
    report({ kind: 'load' });
  } else {
    report({ kind: 'load' });
    post(iframe, { v: PROTOCOL_VERSION, type: FRAME_TYPES.announce, appId: 'dice', displayName: 'Dice' });
  }
}

/** Waits — playing every frame the page mounts — until `condition`; 60 s is a bound for a loaded machine, not an expectation. */
async function settleUntil(condition: () => boolean, label: string, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) {
    playFrames();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  if (!condition()) throw new Error(`did not settle: ${label}`);
}

const lastAgent = (): BuilderChat['messages'][number] => {
  const agents = chat().messages.filter((m) => m.role === 'agent');
  const last = agents[agents.length - 1];
  if (last === undefined) throw new Error('no agent message');
  return last;
};

/** One request in the app's chat, to the end of the act: the reply stored and the thread idle. */
async function ask(threadId: string, text: string): Promise<void> {
  const before = db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length;
  act(() => chat().send(text));
  await settleUntil(() => db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length > before && !chat().busy, `"${text}" settled`);
}

const versions = (): number[] => db.listAppVersions(appId).map((v) => v.version);

let seq = 0;
const dbFrame = (op: { op: 'export' } | { op: 'exec'; sql: string }): DbRequestFrame =>
  ({ v: PROTOCOL_VERSION, type: FRAME_TYPES.dbRequest, requestId: `tableless-${++seq}`, instanceId: 'host-test', ...op }) as DbRequestFrame;

/** The app's REAL database, as the file holds it: what it exports as (`''` is zero bytes) and how many objects it has. */
async function realDatabase(): Promise<{ bytesBase64: string | undefined; objects: unknown }> {
  const exported = await db.driver.handle(appId, dbFrame({ op: 'export' }));
  const counted = await db.driver.handle(appId, dbFrame({ op: 'exec', sql: 'SELECT count(*) FROM sqlite_master' }));
  return { bytesBase64: exported.ok ? exported.bytesBase64 : undefined, objects: counted.ok ? counted.rows?.[0]?.[0] : undefined };
}

beforeEach(async () => {
  h.script = [];
  h.requests = [];
  frames.parts = [];
  frames.played = [];
  frames.seen.clear();
  rehearsalMountStore.set(undefined);
  resetThreadSessions();
  modeStore.set('byok');
  providerStore.set('anthropic');
  endpointsNeedConfirmStore.set(false);
  db = await installTestUserDb();
  await setByokKey('anthropic', 'sk-ant-test');
  byokKeyPresenceStore.set({ anthropic: true, openai: false });
  // A game: installed, never a table, its database never opened.
  appId = db.installApp({ displayName: 'Dice', html: V1 }).appId;
});

afterEach(() => {
  rehearsalMountStore.set(undefined);
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  modeStore.set('byok');
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
  vi.restoreAllMocks();
});

describe('a table-less app’s change goes through the REAL start-up check (no mock of it)', () => {
  it('a change that throws at start-up is HELD: nothing installed, the notice says why, and both versions were booted in a hidden frame', async () => {
    renderPage('thr-dice-held');
    // The change; its closing words; then the repair round, which edits nothing — that ends the rounds.
    h.script = [editTurn(GOOD_LINE, BROKEN_LINE), { text: 'The die now shows your last roll.' }, { text: 'I cannot see what is wrong.' }];
    // The candidate throws; the current version is then rehearsed, and starts.
    frames.parts = ['throws', 'starts'];

    await ask('thr-dice-held', 'show my last roll');

    // The draft is not installed: the file and its versions are what they were.
    expect(versions()).toEqual([1]);
    expect(db.getAppHtml(appId)).toBe(V1);
    const message = lastAgent();
    expect(message.artifact).toBeUndefined();
    expect(message.error).toBeUndefined();
    expect(message.notice).toEqual({
      kind: 'not-changed',
      reason: 'held',
      // (Slice 19, rule 6: the check's line number is the rehearsal frame's, not the file's — the notice names the error and no line.)
      message: `your app was not changed — the new version failed its start-up check: ${THROWN}`,
      retryable: true,
    });

    // The check RAN: two hidden frames — the candidate, then the current version — each the
    // runner's frame (C2: `allow-scripts` only; the runner's policy first in the document).
    expect(frames.played.map((frame) => frame.part)).toEqual(['throws', 'starts']);
    expect(frames.played[0]!.srcdoc).toContain(BROKEN_LINE);
    expect(frames.played[1]!.srcdoc).toContain(GOOD_LINE);
    for (const frame of frames.played) {
      expect(frame.sandbox).toBe('allow-scripts');
      const first = new DOMParser().parseFromString(frame.srcdoc, 'text/html').head.children[0];
      expect(first?.getAttribute('content')).toBe(RUNNER_CSP);
    }
    expect(RUNNER_CSP).toContain("connect-src 'none'");

    // The repair round was told what the check found — the verdict reached the model in the same act.
    expect(JSON.stringify(h.requests[h.requests.length - 1])).toContain(THROWN);

    // And the app's real database is what it was: nothing in it, not one byte.
    expect(await realDatabase()).toEqual({ bytesBase64: '', objects: 0 });
  });

  it('a change that starts lands as ONE version — after one hidden frame, not unverified', async () => {
    renderPage('thr-dice-healthy');
    h.script = [editTurn('>roll<', '>roll the die<'), { text: 'I renamed the button.' }];
    frames.parts = ['starts'];

    await ask('thr-dice-healthy', 'rename the button');

    expect(versions()).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(V1.replace('>roll<', '>roll the die<'));
    expect(lastAgent().notice).toBeUndefined();
    expect(lastAgent().error).toBeUndefined();
    expect(lastAgent().artifact).toMatchObject({ artifactId: appId, version: 2 });
    // The check RAN: a frame was mounted with the candidate in it. (A check that could not run
    // also installs — unverified — and mounts nothing: that was the defect.)
    expect(frames.played).toHaveLength(1);
    expect(frames.played[0]!.srcdoc).toContain('roll the die');
    expect(frames.played[0]!.sandbox).toBe('allow-scripts');
    expect(await realDatabase()).toEqual({ bytesBase64: '', objects: 0 });
  });
});
