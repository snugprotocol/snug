// provenCommitChat.test.tsx — TASK-20261221-proven-updates AC4 at the chat hook: where the sink
// is built (it gets the start-up check), and subscription mode's half — the hub's artifacts for
// an app that already exists go into ONE draft, committed after they have all been fetched; a
// held candidate saves nothing and is reported on the turn. A direct turn's hold, returned by
// the builder, is reported the same way. What the user sees for a held turn after this slice is
// pinned here: the reply text, no artifact card, and the reason on the message's error line.

import type { MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UpdateVerdict, VerifyUpdateInput } from '../agent/artifactSink.js';
import { useBuilderChat, type BuilderChat } from '../agent/useBuilderChat.js';
import { byokKeyPresenceStore, endpointsNeedConfirmStore, modeStore, providerStore, setByokKey } from '../state/mode.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  verdict: { verdict: 'boots', warnings: [] } as unknown,
  verifyCalls: [] as unknown[],
  script: [] as unknown[],
}));

// The hook hands the sink the page's start-up check; these rows decide what it answers.
vi.mock('../run/rehearse.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../run/rehearse.js')>();
  return {
    ...actual,
    rehearseUpdate: async (input: unknown) => {
      h.verifyCalls.push(input);
      return h.verdict;
    },
  };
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
        ? mockAdapter(h.script as MockTurn[])
        : { complete: async () => ({ ok: false as const, code: 'TEST_NO_CLASSIFIER', message: 'no classifier in this test', retryable: false }) },
  };
});

const page = (body: string): string => `<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n${body}\n</body>\n</html>`;
const V1 = page('<p id="total">0</p>');
const HUB_A = page('<p id="total">first hub write</p>');
const HUB_B = page('<p id="total">second hub write</p>');

const FAILS: UpdateVerdict = {
  verdict: 'fails',
  reasons: ['Uncaught TypeError: x is undefined (line 233)'],
  warnings: [],
  report: '```\nerror: Uncaught TypeError: x is undefined (line 233)\n```',
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let db: UserDb;

function renderChat(threadId: string, pinnedAppId?: string): () => BuilderChat {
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
  return () => {
    if (holder.current === null) throw new Error('hook not rendered');
    return holder.current;
  };
}

async function settleUntil(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!condition() && Date.now() < deadline) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  if (!condition()) throw new Error(`did not settle: ${label}`);
}

async function turn(chat: () => BuilderChat, threadId: string, text: string): Promise<void> {
  const before = db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length;
  act(() => chat().send(text));
  await settleUntil(() => db.listChatMessages(threadId).filter((m) => m.role === 'assistant').length > before && !chat().busy, `turn "${text}" settled`);
}

function sse(blocks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const block of blocks) controller.enqueue(encoder.encode(block));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

/** The hub: `/invoke` streams two artifact events and a reply; `/artifacts/:id` serves each one's html. */
function stubHub(): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/invoke') {
      return sse([
        'event: artifact\ndata: {"artifactId":"art-a","displayName":"Ledger"}\n\n',
        'event: artifact\ndata: {"artifactId":"art-b","displayName":"Ledger"}\n\n',
        'event: done\ndata: {"text":"I updated the total."}\n\n',
      ]);
    }
    if (url === '/artifacts/art-a') return new Response(HUB_A, { status: 200 });
    if (url === '/artifacts/art-b') return new Response(HUB_B, { status: 200 });
    return new Response('not found', { status: 404 });
  });
}

const lastAgent = (chat: () => BuilderChat): BuilderChat['messages'][number] => {
  const agents = chat().messages.filter((m) => m.role === 'agent');
  const last = agents[agents.length - 1];
  if (last === undefined) throw new Error('no agent message');
  return last;
};

beforeEach(async () => {
  h.verdict = { verdict: 'boots', warnings: [] };
  h.verifyCalls = [];
  h.script = [];
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
  endpointsNeedConfirmStore.set(false);
  db = await installTestUserDb();
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  modeStore.set('byok');
  providerStore.set('mock');
  vi.restoreAllMocks();
});

describe('subscription mode: the hub’s artifacts for an app that exists go into ONE draft', () => {
  beforeEach(() => {
    modeStore.set('subscription');
    stubHub();
  });

  it('two hub writes in one turn become ONE version — the last write, rehearsed once — and one artifact card', async () => {
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-1', app.appId);

    await turn(chat, 'thr-hub-1', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(db.getAppHtml(app.appId)).toBe(HUB_B);
    expect(h.verifyCalls).toHaveLength(1);
    expect(h.verifyCalls[0] as VerifyUpdateInput).toMatchObject({ appId: app.appId, candidateHtml: HUB_B, baselineHtml: V1 });
    expect(chat().lastArtifact).toEqual({ artifactId: app.appId, displayName: 'Ledger', version: 2 });
    expect(lastAgent(chat).error).toBeUndefined();
  });

  it('a candidate the start-up check holds saves nothing and is reported on the turn, under the hub’s reply', async () => {
    h.verdict = FAILS;
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-2', app.appId);

    await turn(chat, 'thr-hub-2', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(db.getAppHtml(app.appId)).toBe(V1);
    const message = lastAgent(chat);
    expect(message.displayText).toBe('I updated the total.');
    expect(message.artifact).toBeUndefined();
    // Slice 6 (AC5): a held change is the not-changed NOTICE — the reason by name, a retry — not an error line.
    expect(message.error).toBeUndefined();
    expect(message.notice).toEqual({
      kind: 'not-changed',
      reason: 'held',
      message: 'your app was not changed — the new version failed its start-up check: Uncaught TypeError: x is undefined (line 233)',
      retryable: true,
    });
    expect(chat().lastArtifact).toBeUndefined();
  });

  it('a turn that CREATES the app writes each hub artifact as before — no draft, the check not consulted', async () => {
    const chat = renderChat('thr-hub-3');
    await turn(chat, 'thr-hub-3', 'build me a ledger');
    const [app] = db.listApps();
    expect(app).toBeDefined();
    expect(db.listAppVersions(app!.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(db.getAppHtml(app!.appId)).toBe(HUB_B);
    expect(h.verifyCalls).toHaveLength(0);
  });
});

describe('direct mode: the builder’s typed hold reaches the message', () => {
  beforeEach(async () => {
    modeStore.set('byok');
    providerStore.set('anthropic');
    await setByokKey('anthropic', 'sk-ant-test');
    byokKeyPresenceStore.set({ anthropic: true, openai: false });
  });

  const editTurn: MockTurn[] = [
    { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: '<p id="total">0</p>', newString: '<p id="total">zero</p>' }] } }] },
    { text: 'I changed the total.' },
  ];

  it('an edit turn that passes lands ONE version and the artifact card comes from the commit', async () => {
    h.script = editTurn;
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-direct-1', app.appId);

    await turn(chat, 'thr-direct-1', 'spell the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(h.verifyCalls).toHaveLength(1);
    expect(lastAgent(chat).artifact).toEqual({ artifactId: app.appId, displayName: 'Ledger', version: 2 });
    expect(lastAgent(chat).error).toBeUndefined();
  });

  it('a held draft: the reply text stays, no artifact card, the app untouched, and the reason on the message', async () => {
    // Slice 6 (AC5): a held draft earns repair rounds; this one's first round edits nothing, which ends them.
    h.script = [...editTurn, { text: 'I cannot see what is wrong.' }];
    h.verdict = FAILS;
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-direct-2', app.appId);

    await turn(chat, 'thr-direct-2', 'spell the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(db.getAppHtml(app.appId)).toBe(V1);
    const message = lastAgent(chat);
    expect(message.displayText).toBe('I changed the total.\n\nI cannot see what is wrong.');
    expect(message.artifact).toBeUndefined();
    expect(message.error).toBeUndefined();
    expect(message.notice).toMatchObject({ kind: 'not-changed', reason: 'held', retryable: true });
    expect(message.notice?.message).toContain('Uncaught TypeError: x is undefined (line 233)');
  });
});
