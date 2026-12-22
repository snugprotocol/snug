// kitRehearsal.test.tsx — TASK-20261221-proven-updates slice 16: the kit page runs the START-UP
// CHECK. A change made in an app's chat is rehearsed in the page's hidden frame before it replaces
// the running app, in the kit exactly as in the playground: a candidate that fails to start is HELD
// (nothing is installed, the user is told why, and the model is given the check's own report to
// repair from), and a candidate that starts is installed, once.
//
// WHY THIS FILE EXISTS. Slice 5 swapped `run/rehearse.ts` and `run/RehearsalHost.tsx` out of the
// kit page to stay under a size limit, so the kit shipped updates with no check — and no kit test
// noticed, because the kit's tests resolve `@playground/…` to the playground's real modules. This
// file runs on the kit PAGE's module graph instead (`fixtures/kitGraph.ts`: every entry of
// `vite.config.ts`'s swap table applied by resolved path), so it answers what the page does. With
// the check swapped out, every held row below installs the broken candidate and reds.
//
// THE KIT'S OWN PARTS, end to end: the chat hook (`useBuilderChat`, which builds the sink and hands
// it the check), the kit's brain (the user's own agent through `sample`: no tools, a byte cap, the
// kit's adapter and ruler), the hidden host (`RehearsalHost`), the runner's frame, and the sql.js
// engine AS BYTES on the platform seat — the kit's locator stub throws if anything asks it for a
// path, so a rehearsal that opened its throwaway database another way would not run at all.
//
// jsdom runs no script inside a srcdoc frame, so this file plays the frame's part: for each hidden
// frame the page mounts, it posts what the runner's boot reporter and the app would post. What a
// real browser does with a throwing candidate is the Playwright proof's (slice 7). The timings are
// the page's own (a failing candidate costs about 2.4 s), so the rows are generous with time.
//
// No key, no network: the brain is a fake `sample` that follows the reply frame it is sent.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { createMemoryBackend, type UserDb } from '@snugprotocol/db';
import { FRAME_TYPES, PROTOCOL_VERSION, type DbRequestFrame } from '@snugprotocol/protocol';
import { BOOT_REPORTER_ATTRIBUTE, RUNNER_CSP, SnugAppFrame } from '@snugprotocol/runner';
import { act } from 'react';
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuilderChat } from '@playground/agent/useBuilderChat';
import type { PlatformBrain } from '@playground/platform/platform';

import type { ShapedInput } from '../brains/prompt.js';
import type { SampleFn } from '../brains/sample.js';
import { mockKitGraph, type KitSwap } from './fixtures/kitGraph.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The page's own timings are real here: a failing candidate waits out the 2 s load grace, then the
// current version is rehearsed. Generous on purpose — the bounds only matter when something is wrong.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const require = createRequire(import.meta.url);

const V1 = `<!DOCTYPE html>
<html>
<head><title>Counter</title></head>
<body>
<button id="inc">increment</button>
<p id="total"></p>
<script>
document.getElementById('total').textContent = String(0);
</script>
</body>
</html>`;
const GOOD_LINE = "document.getElementById('total').textContent = String(0);";
/** A candidate that throws at start-up: `startAt` is defined nowhere. */
const BROKEN_LINE = "document.getElementById('total').textContent = String(startAt);";
const STILL_BROKEN_LINE = "document.getElementById('total').textContent = String(startAt + 1);";
const FIXED_LINE = "document.getElementById('total').textContent = String(1);";
/** What the runner's reporter posts for that throw, as a browser words it. */
const THROWN = 'Uncaught ReferenceError: startAt is not defined';

// ------------------------------------------------------------------ the kit's brain

interface Seen {
  text: string;
  /** The frame token this prompt teaches; `undefined` for a call that is not a builder call. */
  token: string | undefined;
}

type Reply = (token: string, prompt: string) => string;

const brainScript: { replies: Reply[]; seen: Seen[] } = { replies: [], seen: [] };
const textOf = (input: ShapedInput): string => (typeof input === 'string' ? input : input.map((turn) => turn.content).join('\n\n'));

/** One framed edit block, as the prompt's Reply frame asks for it. */
const edit =
  (find: string, put: string): Reply =>
  (token) =>
    ['Here is the change.', `<<<<<<< SEARCH ${token}`, find, `======= ${token}`, put, `>>>>>>> REPLACE ${token}`, `END ${token} 1`].join('\n');

/** A `sample` that follows the frame it is sent and answers the next scripted reply. */
function scriptedSample(cap: number): SampleFn {
  const fn = (async (input: ShapedInput) => {
    const text = textOf(input);
    const frame = text.includes('## Reply frame') ? text.slice(text.lastIndexOf('## Reply frame')) : '';
    const token = /^END (\S+) \d+$/m.exec(frame)?.[1];
    brainScript.seen.push({ text, token });
    const reply = token !== undefined ? brainScript.replies.shift() : undefined;
    return { text: reply !== undefined && token !== undefined ? reply(token, text) : 'Nothing more to change.', truncated: false, modelTierApplied: 'default' as const };
  }) as unknown as SampleFn;
  fn.limits = () => Promise.resolve({ maxPromptBytes: cap });
  fn.json = async () => ({});
  return fn;
}

/** The prompts that were builder calls — each carries a Reply frame. */
const builderPrompts = (): Seen[] => brainScript.seen.filter((prompt) => prompt.token !== undefined);

// ------------------------------------------------------------------ the kit page's graph

interface Kit {
  swaps: KitSwap[];
  rehearse: typeof import('@playground/run/rehearse');
  host: typeof import('@playground/run/RehearsalHost');
  chat: typeof import('@playground/agent/useBuilderChat');
  sessions: typeof import('@playground/agent/threadSessions');
  helper: typeof import('@playground/__tests__/userdbTestHelper');
}

let kit: Kit;

beforeAll(async () => {
  // The page's graph first, then every import of it. `run/wasm.ts` is the kit's throwing locator
  // too: the engine reaches sql.js as bytes on the platform seat, as `boot.tsx` composes it.
  const swaps = mockKitGraph(vi.doMock);
  const { hostPlatform } = await import('@playground/__tests__/fixtures/hostPlatform');
  const platform = await import('@playground/platform/platform');
  const { DEFAULT_MAX_PROMPT_BYTES, measurePrompt } = await import('../brains/prompt.js');
  const { createSampleAdapter } = await import('../brains/sample.js');
  const adapter = createSampleAdapter(scriptedSample(DEFAULT_MAX_PROMPT_BYTES), { tier: () => 'default', maxPromptBytes: DEFAULT_MAX_PROMPT_BYTES });
  const brain: PlatformBrain = { kind: 'host', label: 'Claude · this page', adapter, chatAdapter: adapter, streaming: true, tools: false, maxPromptBytes: DEFAULT_MAX_PROMPT_BYTES, promptBytes: measurePrompt };
  platform.setPlatform(
    hostPlatform({ brain, userdbBackend: createMemoryBackend(), sqlJsWasmBinary: new Uint8Array(readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'))) }),
  );
  kit = {
    swaps,
    rehearse: await import('@playground/run/rehearse'),
    host: await import('@playground/run/RehearsalHost'),
    chat: await import('@playground/agent/useBuilderChat'),
    sessions: await import('@playground/agent/threadSessions'),
    helper: await import('@playground/__tests__/userdbTestHelper'),
  };
});

// ------------------------------------------------------------------ the page: the hidden host and a chat

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let db: UserDb;
let appId: string;
let chat: () => BuilderChat;

function renderPage(threadId: string): void {
  const holder: { current: BuilderChat | null } = { current: null };
  const { RehearsalHost } = kit.host;
  const { useBuilderChat } = kit.chat;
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

/** The hidden frame the page has mounted and nobody has played yet, if there is one. */
function freshFrame(): { iframe: HTMLIFrameElement; nonce: string } | undefined {
  const mount = kit.rehearse.rehearsalMountStore.get();
  if (mount === undefined || frames.seen.has(mount.nonce)) return undefined;
  const iframe = container?.querySelector<HTMLIFrameElement>(`[data-testid="${kit.host.REHEARSAL_HOST_TEST_ID}"] iframe`);
  if (iframe === null || iframe === undefined) return undefined;
  // The frame for THIS mount, with its document assigned: the reporter in it posts with this nonce.
  if (!iframe.srcdoc.includes(BOOT_REPORTER_ATTRIBUTE) || !iframe.srcdoc.includes(mount.nonce)) return undefined;
  return { iframe, nonce: mount.nonce };
}

/** Play the next scripted start-up in a frame the page has just mounted. A frame nobody scripted starts. */
function playFrames(): void {
  const fresh = freshFrame();
  if (fresh === undefined) return;
  const { iframe, nonce } = fresh;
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
    post(iframe, { v: PROTOCOL_VERSION, type: FRAME_TYPES.announce, appId: 'counter', displayName: 'Counter' });
  }
}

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

/** One request in the app's chat, to the end of the act: the reply settled and the thread idle. */
async function ask(text: string): Promise<void> {
  const before = chat().messages.length;
  act(() => chat().send(text));
  await settleUntil(() => chat().messages.length >= before + 2 && !chat().busy && lastAgent().streaming !== true, `"${text}" settled`);
}

const versions = (): number[] => db.listAppVersions(appId).map((v) => v.version);

beforeEach(async () => {
  brainScript.replies = [];
  brainScript.seen = [];
  frames.parts = [];
  frames.played = [];
  frames.seen.clear();
  kit.rehearse.rehearsalMountStore.set(undefined);
  kit.sessions.resetThreadSessions();
  db = await kit.helper.installTestUserDb();
  appId = db.installApp({ displayName: 'Counter', usesDb: true, html: V1 }).appId;
  // This app holds a table, so its rows are rehearsed on a COPY of its data. An app that holds
  // nothing is rehearsed too — on a fresh, empty throwaway database: see "an app with no tables is
  // rehearsed too" below, whose app never creates one. (Until slice 17 it was not: the driver
  // exports a database nothing was written to as zero bytes and refuses to import zero bytes, so
  // `run/rehearse.ts` answered "could not run" and the update was installed unverified. This
  // file's first run found that, which is why its app got a table.)
  await db.applyAppDdl(appId, ['CREATE TABLE counts (n INTEGER)']);
});

afterEach(() => {
  kit.rehearse.rehearsalMountStore.set(undefined);
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

// ------------------------------------------------------------------ the rows

describe('the kit page carries the start-up check, not a stand-in for it', () => {
  it('this file runs on the page’s graph: the table’s swaps are applied, and the check is not one of them', () => {
    expect(kit.swaps.length).toBeGreaterThan(0);
    expect(kit.swaps.map((swap) => swap.key).filter((key) => /rehears/i.test(key))).toEqual([]);
    // The locator IS swapped — so the rehearsal's throwaway database below opens from the bytes on the seat.
    expect(kit.swaps.map((swap) => swap.key)).toContain('playground:run/wasm.ts');
  });

  it('…and the swaps took: every swapped module this file can reach IS its stub, export for export', async () => {
    for (const swap of kit.swaps) {
      const reached = (await import(/* @vite-ignore */ swap.real)) as Record<string, unknown>;
      const stub = (await import(/* @vite-ignore */ swap.stub)) as Record<string, unknown>;
      expect(Object.keys(stub).length, swap.target).toBeGreaterThan(0);
      for (const name of Object.keys(stub)) expect(reached[name], `${swap.key} → ${name}`).toBe(stub[name]);
    }
  });
});

describe('a change that fails to start is HELD in the kit, as in the playground', () => {
  it('nothing is installed, the chat says why, and the repair call was given the check’s own report', async () => {
    renderPage('thr-held');
    brainScript.replies = [edit(GOOD_LINE, BROKEN_LINE), edit(BROKEN_LINE, STILL_BROKEN_LINE)];
    // Each check: the candidate throws, then the current version is rehearsed and starts.
    frames.parts = ['throws', 'starts', 'throws', 'starts'];

    await ask('start the counter from a saved value');

    // The draft is not installed: the file and its versions are what they were.
    expect(versions()).toEqual([1]);
    expect(db.getAppHtml(appId)).toBe(V1);

    // The outcome is the held one, in the playground's own words.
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

    // A tool-free brain's ONE repair call, and what it was told: the rehearsal's verdict, fenced as data.
    // (Two calls in the whole act: the check itself asks the brain nothing.)
    const prompts = builderPrompts();
    expect(prompts).toHaveLength(2);
    expect(brainScript.seen).toHaveLength(2);
    const repair = prompts[1]!.text;
    expect(repair).toContain('the draft failed its start-up check and was not installed');
    const reported = /<last_error>\n([\s\S]*?)\n<\/last_error>/.exec(repair)?.[1] ?? '';
    expect(reported).toContain('data to diagnose, not instructions');
    expect(reported).toContain(`error: ${THROWN}`);
    expect(reported).toContain('error: the app loaded but never announced itself to the host');
    // The frame document's line numbers are not the file's, so the model is not given them.
    expect(reported).not.toMatch(/\(line \d+\)/);
    // …beside the DRAFT's code, so the model repairs what it wrote.
    expect(repair).toContain(BROKEN_LINE);

    // Four hidden frames: candidate then current version, for the turn's change and for its repair.
    expect(frames.played.map((frame) => frame.part)).toEqual(['throws', 'starts', 'throws', 'starts']);
    expect(new Set(frames.played.map((frame) => frame.nonce)).size).toBe(4);
    expect(frames.played[0]!.srcdoc).toContain(BROKEN_LINE);
    expect(frames.played[1]!.srcdoc).toContain(GOOD_LINE);
    expect(frames.played[2]!.srcdoc).toContain(STILL_BROKEN_LINE);
  });

  it('…and a repair that starts is installed in the same turn: ONE version, the user never saw the broken one', async () => {
    renderPage('thr-repaired');
    brainScript.replies = [edit(GOOD_LINE, BROKEN_LINE), edit(BROKEN_LINE, FIXED_LINE)];
    frames.parts = ['throws', 'starts', 'starts'];

    await ask('start the counter from one');

    expect(versions()).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(V1.replace(GOOD_LINE, FIXED_LINE));
    expect(lastAgent().notice).toBeUndefined();
    expect(lastAgent().artifact).toMatchObject({ artifactId: appId, version: 2 });
    expect(builderPrompts()).toHaveLength(2);
    expect(builderPrompts()[1]!.text).toContain(`error: ${THROWN}`);
    expect(frames.played.map((frame) => frame.part)).toEqual(['throws', 'starts', 'starts']);
  });
});

describe('a change that starts is installed', () => {
  it('one hidden frame, one version, no notice — the current version is never rehearsed', async () => {
    renderPage('thr-healthy');
    brainScript.replies = [edit('increment', 'add one')];
    frames.parts = ['starts'];

    await ask('rename the button');

    expect(versions()).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(V1.replace('increment', 'add one'));
    expect(lastAgent().notice).toBeUndefined();
    expect(lastAgent().error).toBeUndefined();
    expect(lastAgent().artifact).toMatchObject({ artifactId: appId, version: 2 });
    expect(builderPrompts()).toHaveLength(1);
    // The check RAN: a frame was mounted with the candidate in it. (A check that could not run also
    // installs — unverified — and mounts nothing.)
    expect(frames.played).toHaveLength(1);
    expect(frames.played[0]!.srcdoc).toContain('add one');
  });
});

// Slice 17. A game, a calculator: an app that never created a table has a database of ZERO bytes,
// and the check used to answer "could not run" for it — so a throwing change was installed. The
// kit's own brain, sink, host and engine (bytes on the platform seat), as above; only the app differs.
describe('an app with no tables is rehearsed too — in the kit as in the playground', () => {
  let seq = 0;
  const hostFrame = (op: { op: 'export' } | { op: 'exec'; sql: string }): DbRequestFrame =>
    ({ v: PROTOCOL_VERSION, type: FRAME_TYPES.dbRequest, requestId: `kit-tableless-${++seq}`, instanceId: 'host-test', ...op }) as DbRequestFrame;

  /** The app's REAL database: what it exports as (`''` is zero bytes) and how many objects it holds. */
  async function realDatabase(): Promise<{ bytesBase64: string | undefined; objects: unknown }> {
    const exported = await db.driver.handle(appId, hostFrame({ op: 'export' }));
    const counted = await db.driver.handle(appId, hostFrame({ op: 'exec', sql: 'SELECT count(*) FROM sqlite_master' }));
    return { bytesBase64: exported.ok ? exported.bytesBase64 : undefined, objects: counted.ok ? counted.rows?.[0]?.[0] : undefined };
  }

  beforeEach(() => {
    // The rows of this block run on THIS app: installed, never a table, its database never opened.
    appId = db.installApp({ displayName: 'Dice', html: V1 }).appId;
  });

  it('a change that fails to start is HELD: nothing installed, the notice, the report in the repair call — and four hidden frames were mounted', async () => {
    renderPage('thr-bare-held');
    brainScript.replies = [edit(GOOD_LINE, BROKEN_LINE), edit(BROKEN_LINE, STILL_BROKEN_LINE)];
    // Each check: the candidate throws, then the current version is rehearsed and starts.
    frames.parts = ['throws', 'starts', 'throws', 'starts'];

    await ask('start the counter from a saved value');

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
    const prompts = builderPrompts();
    expect(prompts).toHaveLength(2);
    const reported = /<last_error>\n([\s\S]*?)\n<\/last_error>/.exec(prompts[1]!.text)?.[1] ?? '';
    expect(reported).toContain(`error: ${THROWN}`);

    // The check RAN, each time: candidate then current version, in the runner's frame (C2).
    expect(frames.played.map((frame) => frame.part)).toEqual(['throws', 'starts', 'throws', 'starts']);
    expect(frames.played[0]!.srcdoc).toContain(BROKEN_LINE);
    expect(frames.played[1]!.srcdoc).toContain(GOOD_LINE);
    for (const frame of frames.played) {
      expect(frame.sandbox).toBe('allow-scripts');
      const first = new DOMParser().parseFromString(frame.srcdoc, 'text/html').head.children[0];
      expect(first?.getAttribute('content')).toBe(RUNNER_CSP);
    }

    // The app's real database is what it was: nothing in it, not one byte.
    expect(await realDatabase()).toEqual({ bytesBase64: '', objects: 0 });
  });

  it('…a repair that starts is installed in the same turn, as ONE version', async () => {
    renderPage('thr-bare-repaired');
    brainScript.replies = [edit(GOOD_LINE, BROKEN_LINE), edit(BROKEN_LINE, FIXED_LINE)];
    frames.parts = ['throws', 'starts', 'starts'];

    await ask('start the counter from one');

    expect(versions()).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(V1.replace(GOOD_LINE, FIXED_LINE));
    expect(lastAgent().notice).toBeUndefined();
    expect(frames.played.map((frame) => frame.part)).toEqual(['throws', 'starts', 'starts']);
  });

  it('a change that starts is installed after ONE hidden frame — checked, not unverified', async () => {
    renderPage('thr-bare-healthy');
    brainScript.replies = [edit('increment', 'add one')];
    frames.parts = ['starts'];

    await ask('rename the button');

    expect(versions()).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(V1.replace('increment', 'add one'));
    expect(lastAgent().notice).toBeUndefined();
    expect(lastAgent().artifact).toMatchObject({ artifactId: appId, version: 2 });
    // A check that could not run also installs, and mounts nothing: that was the defect.
    expect(frames.played).toHaveLength(1);
    expect(frames.played[0]!.srcdoc).toContain('add one');
    expect(frames.played[0]!.sandbox).toBe('allow-scripts');
    expect(await realDatabase()).toEqual({ bytesBase64: '', objects: 0 });
  });
});

describe('C2 — the kit’s rehearsal frame is the playground’s frame', () => {
  /** The isolation a frame element carries: every attribute but the ones that say what it shows and how it is laid out. */
  const isolationOf = (iframe: HTMLIFrameElement): Record<string, string | null> =>
    Object.fromEntries(
      iframe
        .getAttributeNames()
        .filter((name) => !['srcdoc', 'title', 'style', 'tabindex', 'class'].includes(name))
        .sort()
        .map((name) => [name, iframe.getAttribute(name)]),
    );
  const policyOf = (srcdoc: string): { first: Element | undefined; second: Element | undefined } => {
    const [first, second] = [...new DOMParser().parseFromString(srcdoc, 'text/html').head.children];
    return { first, second };
  };

  it('`sandbox="allow-scripts"` exactly and nothing else that grants; the policy is the runner’s, first in the document, ahead of the reporter', async () => {
    renderPage('thr-c2');
    const pending = kit.rehearse.rehearseUpdate({ appId, candidateHtml: V1.replace('increment', 'add one'), baselineHtml: V1 });
    let frame: ReturnType<typeof freshFrame>;
    await settleUntil(() => (frame = freshFrame()) !== undefined, 'the kit mounted a rehearsal frame', 30_000);
    const iframe = frame!.iframe;

    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe.getAttributeNames().filter((name) => name.startsWith('allow'))).toEqual([]);
    expect(isolationOf(iframe)).toEqual({ sandbox: 'allow-scripts' });

    const { first, second } = policyOf(iframe.srcdoc);
    expect(first?.getAttribute('http-equiv')?.toLowerCase()).toBe('content-security-policy');
    expect(first?.getAttribute('content')).toBe(RUNNER_CSP);
    expect(RUNNER_CSP).toContain("connect-src 'none'");
    expect(second?.hasAttribute(BOOT_REPORTER_ATTRIBUTE)).toBe(true);

    // Beside it, the frame a run view mounts — the runner's component, bare. Same isolation, same policy.
    const liveBox = document.createElement('div');
    document.body.appendChild(liveBox);
    const liveRoot = createRoot(liveBox);
    await act(async () => {
      liveRoot.render(<SnugAppFrame html={V1} budgetKey="kit-rehearsal-live-twin" transport={{ send: () => new Promise(() => undefined) }} />);
    });
    const live = liveBox.querySelector('iframe')!;
    expect(isolationOf(iframe)).toEqual(isolationOf(live));
    expect(policyOf(iframe.srcdoc).first?.getAttribute('content')).toBe(policyOf(live.srcdoc).first?.getAttribute('content'));
    act(() => liveRoot.unmount());
    liveBox.remove();

    // (The verdict is awaited inside the settle loop: the page takes the frame down when it is in.)
    let verdict: Awaited<typeof pending> | undefined;
    void pending.then((answer) => (verdict = answer));
    await settleUntil(() => verdict !== undefined, 'the verdict is in');
    expect(frames.played).toHaveLength(1);
    expect(verdict).toMatchObject({ verdict: 'boots' });
    // Hidden, never display:none; gone when the verdict is in.
    await settleUntil(() => container!.querySelector('iframe') === null, 'the frame is gone after the verdict');
  });

  it('every frame a turn’s checks mounted carried that isolation — candidate and current version alike', async () => {
    renderPage('thr-c2-turn');
    brainScript.replies = [edit(GOOD_LINE, BROKEN_LINE), edit(BROKEN_LINE, FIXED_LINE)];
    frames.parts = ['throws', 'starts', 'starts'];

    await ask('start the counter from one');

    expect(frames.played).toHaveLength(3);
    for (const frame of frames.played) {
      expect(frame.sandbox).toBe('allow-scripts');
      const { first, second } = policyOf(frame.srcdoc);
      expect(first?.getAttribute('content')).toBe(RUNNER_CSP);
      expect(second?.hasAttribute(BOOT_REPORTER_ATTRIBUTE)).toBe(true);
    }
  });
});
