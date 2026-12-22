// provenCommitChat.test.tsx — TASK-20261221-proven-updates AC4 at the chat hook: where the sink
// is built (it gets the start-up check), and subscription mode's half — the hub's artifacts for
// an app that already exists go into ONE draft, committed after they have all been fetched; a
// held candidate saves nothing and is reported on the turn. A direct turn's hold, returned by
// the builder, is reported the same way. What the user sees for a held turn after this slice is
// pinned here: the reply text, no artifact card, and the reason on the message's error line.
//
// Fix 1 after the slice's first verification — its two probes, kept: an attempt that failed BEFORE
// it reached the draft is still an attempt. A direct turn whose only file call failed, and a
// subscription turn whose hub artifact could not be fetched, each carry the not-changed notice —
// live, on the stored row (so after a reload), and in the history the next call is built from —
// under a reply that claims the change was made.

import type { AdapterRequest, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CONTEXT_CAPS, buildAppTurnContext } from '../agent/appContext.js';
import type { UpdateVerdict, VerifyUpdateInput } from '../agent/artifactSink.js';
import { resetThreadSessions } from '../agent/threadSessions.js';
import { metaToUpdateNotice } from '../agent/turnOutcome.js';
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
  /** Every request a direct turn's brain was sent, in order. */
  requests: [] as unknown[],
  /** The `message` of every `/invoke` the stubbed hub was sent, in order — what a subscription call is told. */
  invoked: [] as string[],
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
        ? mockAdapter(h.script as MockTurn[], { onRequest: (request) => h.requests.push(request) })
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

/**
 * The hub: `/invoke` streams a start and an end `step` per tool name in `calls` (its model's tool
 * calls, as the hub reports them), an artifact event per id in `sent`, then a reply;
 * `/artifacts/:id` serves the html of each id in `served` and answers 404 for any other — an
 * artifact the hub's cache no longer holds. The default is two artifacts, both served.
 */
function stubHub(
  sent: readonly string[] = ['art-a', 'art-b'],
  served: Readonly<Record<string, string>> = { 'art-a': HUB_A, 'art-b': HUB_B },
  reply = 'I updated the total.',
  calls: readonly string[] = [],
): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/invoke') {
      h.invoked.push(String((JSON.parse(String(init?.body ?? '{}')) as { message?: unknown }).message));
      return sse([
        ...calls.flatMap((tool) => ['start', 'end'].map((phase) => `event: step\ndata: ${JSON.stringify({ tool, phase })}\n\n`)),
        ...sent.map((id) => `event: artifact\ndata: {"artifactId":"${id}","displayName":"Ledger"}\n\n`),
        `event: done\ndata: ${JSON.stringify({ text: reply })}\n\n`,
      ]);
    }
    const id = url.startsWith('/artifacts/') ? url.slice('/artifacts/'.length) : '';
    const html = served[id];
    return html !== undefined ? new Response(html, { status: 200 }) : new Response('not found', { status: 404 });
  });
}

/** A reload: the page's sessions are gone and the thread is read back from the file. */
async function reload(threadId: string, pinnedAppId?: string): Promise<() => BuilderChat> {
  act(() => root?.unmount());
  container?.remove();
  resetThreadSessions();
  const chat = renderChat(threadId, pinnedAppId);
  await settleUntil(() => chat().messages.length > 0, 'the thread was read back from the file');
  return chat;
}

const assistantRows = (threadId: string): ReturnType<UserDb['listChatMessages']> => db.listChatMessages(threadId).filter((m) => m.role === 'assistant');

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
  h.requests = [];
  h.invoked = [];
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
      // (Slice 19, rule 6: the check's line number is the rehearsal frame's, not the file's — it is not said.)
      message: 'your app was not changed — the new version failed its start-up check: Uncaught TypeError: x is undefined',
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

// Slice 11 (AC8, AC13): the whole-or-workspace choice is the direct builder's. The hub is sent a
// wire message and has no draft to read through, so SUBSCRIPTION turns — and only they — keep the
// pre-call refusal at the fixed cap (moved here from `turnOutcomeChat.test.tsx`, which ran it in
// direct mode before this slice).
describe('subscription mode: an app that cannot ride whole is refused by name before the hub is asked (AC8)', () => {
  beforeEach(() => {
    modeStore.set('subscription');
    stubHub();
  });

  it('zero /invoke calls; the notice names the refusal; the app is untouched; asking again cannot help', async () => {
    const big = `<!DOCTYPE html>\n<html><body><script>/* ${'x'.repeat(CONTEXT_CAPS.html)} */</script></body></html>`;
    const app = db.installApp({ displayName: 'Ledger', html: big });
    const chat = renderChat('thr-hub-ac8', app.appId);

    // No reply is stored for a turn that was never sent: wait for the notice, not for a row.
    act(() => chat().send('rename the total'));
    await settleUntil(() => !chat().busy && chat().messages.some((m) => m.role === 'agent' && m.notice !== undefined), 'the refusal was shown');

    expect(h.invoked).toHaveLength(0);
    const message = lastAgent(chat);
    expect(message.error).toBeUndefined();
    expect(message.notice).toMatchObject({ kind: 'not-changed', reason: 'refused', retryable: false });
    expect(message.notice!.message).toMatch(/^your app was not changed — this app's code is [\d,]+ characters/i);
    expect(message.notice!.message).toMatch(/never sent cut/);
    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(db.listChatMessages('thr-hub-ac8').filter((m) => m.role === 'user')).toHaveLength(1); // the person's message is kept
  });

  it('at the cap the hub IS asked, with the code whole in its wire message', async () => {
    const lead = '<!DOCTYPE html>\n<html><body><script>/* ';
    const tail = ' */</script></body></html>';
    const exact = `${lead}${'x'.repeat(CONTEXT_CAPS.html - lead.length - tail.length)}${tail}`;
    expect(exact).toHaveLength(CONTEXT_CAPS.html);
    const app = db.installApp({ displayName: 'Ledger', html: exact });
    const chat = renderChat('thr-hub-ac8b', app.appId);

    await turn(chat, 'thr-hub-ac8b', 'rename the total');

    expect(h.invoked).toHaveLength(1);
    expect(h.invoked[0]).toContain(exact);
  });
});

describe('subscription mode: an artifact the hub SENT is an attempt, whether or not it could be fetched (must-fix 2)', () => {
  beforeEach(() => {
    modeStore.set('subscription');
  });

  const NOT_SAVED = 'your app was not changed — the new version was built on the hub but could not be saved into your snug file';

  it('the verifier’s probe: one artifact, not fetchable, under a reply that claims the change — the notice is shown AND stored, and survives a reload', async () => {
    stubHub(['art-gone'], {});
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-lost', app.appId);

    await turn(chat, 'thr-hub-lost', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(db.getAppHtml(app.appId)).toBe(V1);
    expect(h.verifyCalls).toHaveLength(0);
    const message = lastAgent(chat);
    expect(message.displayText).toBe('I updated the total.');
    expect(message.artifact).toBeUndefined();
    const notice = { kind: 'not-changed', reason: 'failed', message: NOT_SAVED, retryable: true };
    expect(message.notice).toEqual(notice);
    // The live error line still names the failed fetch; it is the notice that is kept.
    expect(message.error).toMatchObject({ code: 'ARTIFACT_FETCH_FAILED' });

    // What is stored says what happened…
    const stored = assistantRows('thr-hub-lost');
    expect(stored).toHaveLength(1);
    expect(stored[0]!.content).toBe('I updated the total.');
    expect(metaToUpdateNotice(stored[0]!.meta)).toEqual(notice);
    // …so the history the next call is built from says it too, in the host's own words…
    const { history } = await buildAppTurnContext(db, app.appId, 'thr-hub-lost');
    expect(history[history.length - 1]!.content).toBe(
      'I updated the total.\n\n[Host note: the app was NOT changed by this reply — the turn failed before a new version was saved.]',
    );
    // …and so does the chat after a reload.
    const reloaded = await reload('thr-hub-lost', app.appId);
    expect(lastAgent(reloaded).displayText).toBe('I updated the total.');
    expect(lastAgent(reloaded).notice).toEqual(notice);

    // THE NEXT CALL IS TOLD. The hub keeps its own history and replays none of this file's, so the
    // note rides in the next turn's wire context — after the app's code, before the person's words.
    expect(h.invoked[0]).not.toContain('[Host note:');
    stubHub([], {}, 'It shows 0.');
    await turn(reloaded, 'thr-hub-lost', 'what does it show?');
    const told = h.invoked[1]!;
    expect(told.endsWith('\n\n---\n\nwhat does it show?')).toBe(true);
    expect(told).toContain(
      '\n\n### About your last reply in this conversation\n[Host note: the app was NOT changed by this reply — the turn failed before a new version was saved.]\n\n---\n\n',
    );
    expect(told.indexOf('### About your last reply')).toBeGreaterThan(told.indexOf('<p id="total">0</p>'));
    // Said once: the reply after it carries no notice, so the call after that is told nothing.
    await turn(reloaded, 'thr-hub-lost', 'thanks');
    expect(h.invoked[2]).not.toContain('[Host note:');
    expect(h.invoked[2]).not.toContain('About your last reply');
  });

  it('a FIRST build whose artifact could not be fetched: "no app was saved", shown and stored', async () => {
    stubHub(['art-gone'], {}, 'I built your ledger.');
    const chat = renderChat('thr-hub-first');

    await turn(chat, 'thr-hub-first', 'build me a ledger');

    expect(db.listApps()).toEqual([]);
    // Slice 14 (carried item 4): the stored notice says no app existed (`noApp`), so what the next
    // call is told is what happened to a FIRST BUILD — this row pinned "the app was NOT changed" before.
    const notice = { kind: 'not-changed', reason: 'failed', message: 'no app was saved — the app was built on the hub but could not be saved into your snug file', retryable: true, noApp: true };
    expect(lastAgent(chat).displayText).toBe('I built your ledger.');
    expect(lastAgent(chat).notice).toEqual(notice);
    const stored = assistantRows('thr-hub-first');
    expect(stored).toHaveLength(1);
    expect(metaToUpdateNotice(stored[0]!.meta)).toEqual(notice);
    const reloaded = await reload('thr-hub-first');
    expect(lastAgent(reloaded).notice).toEqual(notice);

    // The next call — still no app, so no app context — is told all the same.
    stubHub([], {}, 'Sorry — let me try again.');
    await turn(reloaded, 'thr-hub-first', 'where is it?');
    expect(h.invoked[1]).toBe(
      '### About your last reply in this conversation\n[Host note: no app was saved by this reply — the turn failed before the app was saved.]\n\n---\n\nwhere is it?',
    );
  });

  it('two artifacts, the LAST one lost: the version saved is the earlier write, and the turn says it stopped early', async () => {
    stubHub(['art-a', 'art-gone'], { 'art-a': HUB_A });
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-last-lost', app.appId);

    await turn(chat, 'thr-hub-last-lost', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(db.getAppHtml(app.appId)).toBe(HUB_A);
    const notice = { kind: 'stopped-early', message: 'your app was updated to version 2, but the turn stopped early after 1 edit — ask again to continue', retryable: true };
    expect(lastAgent(chat).notice).toEqual(notice);
    expect(lastAgent(chat).artifact).toMatchObject({ version: 2 });
    expect(metaToUpdateNotice(assistantRows('thr-hub-last-lost')[0]!.meta)).toEqual(notice);
  });

  it('two artifacts, an EARLIER one lost: the hub’s last write is whole and saved — the change landed, and no notice says otherwise', async () => {
    stubHub(['art-gone', 'art-b'], { 'art-b': HUB_B });
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-first-lost', app.appId);

    await turn(chat, 'thr-hub-first-lost', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(db.getAppHtml(app.appId)).toBe(HUB_B);
    expect(lastAgent(chat).notice).toBeUndefined();
    expect(metaToUpdateNotice(assistantRows('thr-hub-first-lost')[0]!.meta)).toBeUndefined();
  });

  it('a hub candidate the start-up check held is told to the next call the same way; a change that landed is not', async () => {
    h.verdict = FAILS;
    stubHub();
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-held-next', app.appId);
    await turn(chat, 'thr-hub-held-next', 'show the total');
    expect(lastAgent(chat).notice).toMatchObject({ kind: 'not-changed', reason: 'held' });

    h.verdict = { verdict: 'boots', warnings: [] };
    await turn(chat, 'thr-hub-held-next', 'try once more');
    expect(h.invoked[1]).toContain(
      '### About your last reply in this conversation\n[Host note: the app was NOT changed by this reply — the new version did not pass the host’s checks, so it was not installed.]',
    );
    // Nothing the app's own code reported at start-up is replayed to a model.
    expect(h.invoked[1]).not.toContain('x is undefined');
    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);

    await turn(chat, 'thr-hub-held-next', 'thanks');
    expect(h.invoked[2]).not.toContain('[Host note:');
  });

  // A file call can fail ON the hub (an empty body, a file its store refuses): no artifact follows,
  // but the hub reports the call as a step — and a call the act made is an attempt, whatever came of it.
  it('a file call that failed on the hub — a step, and no artifact — under a reply that claims the change: the notice, shown and stored', async () => {
    stubHub([], {}, 'I updated the total.', ['artifact_write']);
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-call-failed', app.appId);

    await turn(chat, 'thr-hub-call-failed', 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    const notice = { kind: 'not-changed', reason: 'no-change', message: 'your app was not changed — no change was produced', retryable: true };
    expect(lastAgent(chat).notice).toEqual(notice);
    expect(lastAgent(chat).error).toBeUndefined();
    expect(metaToUpdateNotice(assistantRows('thr-hub-call-failed')[0]!.meta)).toEqual(notice);
  });

  it('…and on a first build: "no app was saved"', async () => {
    stubHub([], {}, 'I built your ledger.', ['artifact_write']);
    const chat = renderChat('thr-hub-call-failed-first');

    await turn(chat, 'thr-hub-call-failed-first', 'build me a ledger');

    expect(db.listApps()).toEqual([]);
    const notice = { kind: 'not-changed', reason: 'no-change', message: 'no app was saved — no change was produced', retryable: true, noApp: true }; // slice 14, carried item 4
    expect(lastAgent(chat).notice).toEqual(notice);
    expect(metaToUpdateNotice(assistantRows('thr-hub-call-failed-first')[0]!.meta)).toEqual(notice);
  });

  it('a hub tool call that is not a file call is no attempt: a knowledge-base consult earns no notice', async () => {
    stubHub([], {}, 'It shows a total.', ['app_builder_search', 'schema_apply']);
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-consult', app.appId);
    await turn(chat, 'thr-hub-consult', 'what does it show?');
    expect(lastAgent(chat).notice).toBeUndefined();
    expect(metaToUpdateNotice(assistantRows('thr-hub-consult')[0]!.meta)).toBeUndefined();
  });

  it('a hub file call that landed is counted once, not twice: one step, one artifact, one version, no notice', async () => {
    stubHub(['art-a'], { 'art-a': HUB_A }, 'I updated the total.', ['artifact_write']);
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-once', app.appId);
    await turn(chat, 'thr-hub-once', 'show the total');
    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(lastAgent(chat).notice).toBeUndefined();
  });

  it('a hub turn that sent no artifact attempted nothing: no notice, nothing stored about one', async () => {
    stubHub([], {}, 'It shows a total.');
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-none', app.appId);

    await turn(chat, 'thr-hub-none', 'what does it show?');

    expect(lastAgent(chat).notice).toBeUndefined();
    expect(lastAgent(chat).error).toBeUndefined();
    expect(metaToUpdateNotice(assistantRows('thr-hub-none')[0]!.meta)).toBeUndefined();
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
    // (Slice 19, rule 6: the error is named; the frame's line number is not.)
    expect(message.notice?.message).toContain('Uncaught TypeError: x is undefined');
    expect(message.notice?.message).not.toMatch(/\(line \d+/);
  });

  // Must-fix 1 — the verifier's probe, kept: an unrouted turn (the classifier's call fails), one
  // `artifact_edit` whose text is not in the file, then a reply that claims the change.
  it('a file call that FAILED and a reply that claims the change: the notice is live, on the stored row, and in the next call’s history', async () => {
    h.script = [
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: '<p id="nope">0</p>', newString: '<p id="nope">zero</p>' }] } }] },
      { text: 'I changed the total to say zero.' },
    ];
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-direct-failed-call', app.appId);

    await turn(chat, 'thr-direct-failed-call', 'spell the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(db.getAppHtml(app.appId)).toBe(V1);
    expect(h.verifyCalls).toHaveLength(0);
    const message = lastAgent(chat);
    expect(message.displayText).toBe('I changed the total to say zero.');
    expect(message.artifact).toBeUndefined();
    expect(message.error).toBeUndefined();
    const notice = { kind: 'not-changed', reason: 'no-change', message: 'your app was not changed — no change was produced', retryable: true };
    expect(message.notice).toEqual(notice);

    // The stored row: the reply's own words, and the host's statement beside them.
    const stored = assistantRows('thr-direct-failed-call');
    expect(stored).toHaveLength(1);
    expect(stored[0]!.content).toBe('I changed the total to say zero.');
    expect(metaToUpdateNotice(stored[0]!.meta)).toEqual(notice);

    // After a reload the claim does not stand alone.
    const reloaded = await reload('thr-direct-failed-call', app.appId);
    expect(lastAgent(reloaded).notice).toEqual(notice);

    // The NEXT model call is told, after the reply that claimed it.
    h.script = [{ text: 'It shows 0.' }];
    h.requests = [];
    await turn(reloaded, 'thr-direct-failed-call', 'what does it show?');
    // (The classifier's own call comes first in this harness and fails to route; the builder's is the last.)
    const sent = h.requests as AdapterRequest[];
    const next = sent[sent.length - 1]!;
    expect(next.tools?.map((tool) => tool.name)).toContain(ARTIFACT_EDIT_TOOL_NAME);
    const replayed = next.messages.filter((m) => m.role === 'assistant');
    expect(replayed).toHaveLength(1);
    expect(replayed[0]!.content).toBe('I changed the total to say zero.\n\n[Host note: the app was NOT changed by this reply — no change to the app was produced.]');
    expect(lastAgent(reloaded).notice).toBeUndefined();
  });

  it('a provider’s error body never reaches the notice: a failed file call, then a provider failure, is told in host words', async () => {
    h.script = [
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: '<p id="nope">0</p>', newString: '<p id="nope">zero</p>' }] } }] },
      { text: '', error: { code: 'PROVIDER_ERROR', message: 'upstream said: sk-ant-LEAK <script>alert(1)</script>', retryable: true } },
    ];
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-direct-failed-both', app.appId);

    act(() => chat().send('spell the total'));
    await settleUntil(() => !chat().busy && lastAgent(chat).streaming !== true, 'the failed turn settled');

    const message = lastAgent(chat);
    expect(message.error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(message.notice).toEqual({ kind: 'not-changed', reason: 'failed', message: 'your app was not changed — the turn did not finish', retryable: true });
    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    // A turn whose result is not ok stores no reply at all (deviation 6 of the slice).
    expect(assistantRows('thr-direct-failed-both')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Slice 14 — the two hub items the conductor carried to it (Decisions, "Slices 11 and 14").

/**
 * A hub whose stream DROPS: `/invoke` is accepted and streams an artifact event per id in `sent`,
 * then ends with no `done` — the reply never arrives. `/artifacts/:id` serves as in `stubHub`.
 */
function stubDroppingHub(sent: readonly string[], served: Readonly<Record<string, string>>): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/invoke') {
      h.invoked.push(String((JSON.parse(String(init?.body ?? '{}')) as { message?: unknown }).message));
      return sse([`event: delta\ndata: {"text":"Working on it"}\n\n`, ...sent.map((id) => `event: artifact\ndata: {"artifactId":"${id}","displayName":"Ledger"}\n\n`)]);
    }
    const id = url.startsWith('/artifacts/') ? url.slice('/artifacts/'.length) : '';
    const html = served[id];
    return html !== undefined ? new Response(html, { status: 200 }) : new Response('not found', { status: 404 });
  });
}

/** A hub that cannot be reached at all: `/invoke` rejects before any response. */
function stubUnreachableHub(): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input) === '/invoke') {
      h.invoked.push(String((JSON.parse(String(init?.body ?? '{}')) as { message?: unknown }).message));
      throw new TypeError('Failed to fetch');
    }
    return new Response('not found', { status: 404 });
  });
}

/** A turn that fails stores no reply: wait for the thread to go idle instead of for a row. */
async function failedTurn(chat: () => BuilderChat, text: string): Promise<void> {
  const before = chat().messages.length;
  act(() => chat().send(text));
  await settleUntil(() => chat().messages.length >= before + 2 && !chat().busy && lastAgent(chat).streaming !== true, `failed turn "${text}" settled`);
}

describe('subscription mode: a hub draft that committed before the stream dropped says it stopped early (slice 14, carried item 2)', () => {
  beforeEach(() => {
    modeStore.set('subscription');
  });

  const STOPPED_EARLY = { kind: 'stopped-early', message: 'your app was updated to version 2, but the turn stopped early after 1 edit — ask again to continue', retryable: true };

  it('an app that exists: the write that landed is ONE proven version, and the turn carries the stopped-early notice beside its error line', async () => {
    stubDroppingHub(['art-a'], { 'art-a': HUB_A });
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-drop', app.appId);

    await failedTurn(chat, 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([2, 1]);
    expect(db.getAppHtml(app.appId)).toBe(HUB_A);
    expect(h.verifyCalls).toHaveLength(1);
    const message = lastAgent(chat);
    expect(message.error).toMatchObject({ code: 'STREAM_DROPPED' });
    expect(message.artifact).toMatchObject({ version: 2 });
    expect(message.notice).toEqual(STOPPED_EARLY);
    // A turn whose result is not ok stores no reply (as in direct mode): the notice is the live turn's.
    expect(assistantRows('thr-hub-drop')).toEqual([]);
  });

  it('a FIRST build that wrote its app before the drop says the same of version 1', async () => {
    stubDroppingHub(['art-a'], { 'art-a': HUB_A });
    const chat = renderChat('thr-hub-drop-first');

    await failedTurn(chat, 'build me a ledger');

    const apps = db.listApps();
    expect(apps).toHaveLength(1);
    expect(db.getAppHtml(apps[0]!.appId)).toBe(HUB_A);
    expect(lastAgent(chat).error).toMatchObject({ code: 'STREAM_DROPPED' });
    expect(lastAgent(chat).notice).toEqual({ ...STOPPED_EARLY, message: STOPPED_EARLY.message.replace('version 2', 'version 1') });
  });

  it('a stream that dropped before anything landed is not a change and earns no stopped-early notice', async () => {
    stubDroppingHub([], {});
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-drop-none', app.appId);

    await failedTurn(chat, 'show the total');

    expect(db.listAppVersions(app.appId).map((v) => v.version)).toEqual([1]);
    expect(lastAgent(chat).error).toMatchObject({ code: 'STREAM_DROPPED' });
    expect(lastAgent(chat).notice).toBeUndefined();
  });

  it('a turn that ENDED with its last write landed is as before: changed, and no notice', async () => {
    stubHub();
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-hub-whole', app.appId);
    await turn(chat, 'thr-hub-whole', 'show the total');
    expect(lastAgent(chat).notice).toBeUndefined();
  });
});

describe('subscription mode: the note on the last reply ends once a later turn’s stream reached the hub (slice 14, carried item 3)', () => {
  beforeEach(() => {
    modeStore.set('subscription');
  });

  const ABOUT = '### About your last reply in this conversation';

  /** A thread whose one stored reply claims a change that was never saved. */
  async function threadWithANote(threadId: string): Promise<{ chat: () => BuilderChat; appId: string }> {
    stubHub(['art-gone'], {});
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat(threadId, app.appId);
    await turn(chat, threadId, 'show the total');
    expect(lastAgent(chat).notice).toMatchObject({ kind: 'not-changed', reason: 'failed' });
    return { chat, appId: app.appId };
  }

  it('a turn that reached the hub and whose reply was not kept HAS told the hub: the turn after it does not carry the note again', async () => {
    const { chat } = await threadWithANote('thr-hub-heard');

    // Turn 2 reaches the hub — which is told, in this turn's wire context — and its stream drops.
    vi.restoreAllMocks();
    stubDroppingHub([], {});
    await failedTurn(chat, 'what does it show?');
    expect(h.invoked[1]).toContain(ABOUT);
    expect(assistantRows('thr-hub-heard')).toHaveLength(1); // no reply of turn 2 was stored

    // Turn 3: the hub's real last reply is one this file never stored — the note is about the one before it.
    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(chat, 'thr-hub-heard', 'and now?');
    expect(h.invoked[2]).not.toContain(ABOUT);
    expect(h.invoked[2]).not.toContain('[Host note:');
    expect(h.invoked[2]!.endsWith('\n\n---\n\nand now?')).toBe(true);
  });

  it('…and that holds through a reload: the marker is in the file, on the person’s own row', async () => {
    const { chat, appId } = await threadWithANote('thr-hub-heard-reload');
    vi.restoreAllMocks();
    stubDroppingHub([], {});
    await failedTurn(chat, 'what does it show?');

    const reloaded = await reload('thr-hub-heard-reload', appId);
    // The person's message reads back as it was written.
    expect(reloaded().messages.filter((m) => m.role === 'user').map((m) => m.displayText)).toEqual(['show the total', 'what does it show?']);
    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(reloaded, 'thr-hub-heard-reload', 'and now?');
    expect(h.invoked[2]).not.toContain(ABOUT);
  });

  it('a turn the hub ANSWERED with no words — nothing to store — has told it too', async () => {
    const { chat } = await threadWithANote('thr-hub-heard-empty');

    vi.restoreAllMocks();
    stubHub([], {}, '');
    await failedTurn(chat, 'what does it show?');
    expect(h.invoked[1]).toContain(ABOUT);
    expect(lastAgent(chat).error).toBeUndefined();
    expect(assistantRows('thr-hub-heard-empty')).toHaveLength(1);

    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(chat, 'thr-hub-heard-empty', 'and now?');
    expect(h.invoked[2]).not.toContain(ABOUT);
  });

  // Fix 1, ruling 3. The hub accepted the request (`/invoke` answered 200) and its stream then
  // carried NOTHING to this page — no delta, no step, no artifact, no `done`, no `error`. Only
  // the drop's own code says the hub was reached; `stubDroppingHub` above always streams a delta
  // first, so without these rows that code could be taken out of the rule unnoticed.
  it.each([
    ['ended with no event at all', (): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({ start: (controller) => controller.close() })],
    ['broke before any event', (): ReadableStream<Uint8Array> => new ReadableStream<Uint8Array>({ start: (controller) => controller.error(new Error('connection reset')) })],
  ])('a turn that reached the hub and whose stream %s HAS told the hub: the turn after it does not carry the note again', async (_how, body) => {
    const { chat } = await threadWithANote('thr-hub-heard-silent');

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) === '/invoke') {
        h.invoked.push(String((JSON.parse(String(init?.body ?? '{}')) as { message?: unknown }).message));
        return new Response(body(), { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      return new Response('not found', { status: 404 });
    });
    await failedTurn(chat, 'what does it show?');
    expect(h.invoked[1]).toContain(ABOUT); // the hub was told, in this turn's wire context
    expect(lastAgent(chat).error).toMatchObject({ code: 'STREAM_DROPPED' });
    expect(lastAgent(chat).displayText).toBe(''); // …and nothing of its stream reached the page
    expect(lastAgent(chat).artifact).toBeUndefined();
    expect(assistantRows('thr-hub-heard-silent')).toHaveLength(1); // no reply of turn 2 was stored

    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(chat, 'thr-hub-heard-silent', 'and now?');
    expect(h.invoked[2]).not.toContain(ABOUT);
    expect(h.invoked[2]).not.toContain('[Host note:');
    expect(h.invoked[2]!.endsWith('\n\n---\n\nand now?')).toBe(true);
  });

  it('a turn that never reached the hub does NOT end the note: the next turn still carries it', async () => {
    const { chat } = await threadWithANote('thr-hub-unheard');

    vi.restoreAllMocks();
    stubUnreachableHub();
    await failedTurn(chat, 'what does it show?');
    expect(lastAgent(chat).error).toMatchObject({ code: 'NETWORK_ERROR' });

    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(chat, 'thr-hub-unheard', 'and now?');
    expect(h.invoked[2]).toContain(`${ABOUT}\n[Host note: the app was NOT changed by this reply — the turn failed before a new version was saved.]`);
  });

  it('a hub that refused the request outright (it answered, and ran nothing) has not been told either', async () => {
    const { chat } = await threadWithANote('thr-hub-refused');

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input) === '/invoke') {
        h.invoked.push(String((JSON.parse(String(init?.body ?? '{}')) as { message?: unknown }).message));
        return new Response(JSON.stringify({ code: 'RATE_LIMITED', message: 'slow down', retryable: true }), { status: 429 });
      }
      return new Response('not found', { status: 404 });
    });
    await failedTurn(chat, 'what does it show?');
    expect(lastAgent(chat).error).toMatchObject({ code: 'RATE_LIMITED' });

    vi.restoreAllMocks();
    stubHub([], {}, 'It shows 0.');
    await turn(chat, 'thr-hub-refused', 'and now?');
    expect(h.invoked[2]).toContain(ABOUT);
  });
});
