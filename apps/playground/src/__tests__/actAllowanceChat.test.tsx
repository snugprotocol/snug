// actAllowanceChat.test.tsx — TASK-20261221-proven-updates slice 14, at the chat hook (AC17, AC22):
//
//  - ONE allowance per user act: a lane's turn and the builder turn it hands over to are handed the
//    SAME `ActAllowance`; the next user act gets its own.
//  - the builder's own turns are given `refreshApp`, which re-reads the block's parts from the
//    database (AC17: "a per-turn block rebuilt from the database");
//  - a change kept from an act that ran out of its allowance carries the stopped-early notice with
//    its CONTINUE action — shown, stored, read back after a reload — and continuing is a new user
//    act in the same thread, in the host's own fixed words.
//
// The builder itself is a fake here (what it does with an allowance is `turnHarness*.test.ts`'s):
// each send is answered by the next function of `h.sends`, and every turn it was handed is kept.

import type { UserDb } from '@snugprotocol/db';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuildHandlers, BuildResult, BuilderTurn } from '../agent/builder.js';
import { REQUEST_APP_CHANGE_TOOL_NAME } from '../agent/requestAppChangeTool.js';
import { resetThreadSessions } from '../agent/threadSessions.js';
import { metaToUpdateNotice } from '../agent/turnOutcome.js';
import { CONTINUE_UPDATE_MESSAGE, useBuilderChat, type BuilderChat } from '../agent/useBuilderChat.js';
import { byokKeyPresenceStore, endpointsNeedConfirmStore, modeStore, providerStore, setByokKey } from '../state/mode.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type FakeSend = (turn: BuilderTurn, handlers: BuildHandlers) => Promise<BuildResult> | BuildResult;

const h = vi.hoisted(() => ({
  /** One answer per `agent.send`, in order. */
  sends: [] as unknown[],
  /** Every turn the builder was handed, in order. */
  turns: [] as unknown[],
  /** What the stubbed classifier answers; `''` means this turn has no classifier at all. */
  intent: '',
}));

vi.mock('../run/rehearse.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../run/rehearse.js')>();
  return { ...actual, rehearseUpdate: async () => ({ verdict: 'boots', warnings: [] }) };
});

vi.mock('../agent/inferrerAdapter.js', () => ({
  completeWithAdapter: () => async () => ({ ok: true as const, text: '{}' }),
  liveInferenceAdapter: async () =>
    h.intent === ''
      ? { ok: false as const, code: 'TEST_NO_CLASSIFIER', message: 'no classifier in this test', retryable: false }
      : {
          ok: true as const,
          adapter: { complete: async () => ({ ok: true as const, text: `{"intent":"${h.intent}","confidence":0.9}`, toolCalls: [], stopReason: 'end' as const }) },
        },
}));

vi.mock('../agent/builder.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/builder.js')>();
  return {
    ...actual,
    createDirectBuilder: () => ({
      send: async (turn: unknown, handlers: unknown) => {
        const index = h.turns.length;
        h.turns.push(turn);
        const answer = h.sends[index] as ((turn: unknown, handlers: unknown) => unknown) | undefined;
        if (answer === undefined) return { ok: false, code: 'TEST_EXHAUSTED', message: 'no more answers', retryable: false };
        return answer(turn, handlers);
      },
    }),
  };
});

const page = (body: string): string => `<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n${body}\n</body>\n</html>`;
const V1 = page('<p id="total">0</p>');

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

const lastAgent = (chat: () => BuilderChat): BuilderChat['messages'][number] => {
  const agents = chat().messages.filter((m) => m.role === 'agent');
  const last = agents[agents.length - 1];
  if (last === undefined) throw new Error('no agent message');
  return last;
};

/** Do one user act, and wait for it to end: the agent's message settled and the thread idle. */
async function settled(chat: () => BuilderChat, start: () => void, label: string): Promise<void> {
  const before = chat().messages.length;
  act(start);
  await settleUntil(() => chat().messages.length >= before + 2 && !chat().busy && lastAgent(chat).streaming !== true, label);
}

async function reload(threadId: string, pinnedAppId?: string): Promise<() => BuilderChat> {
  act(() => root?.unmount());
  container?.remove();
  resetThreadSessions();
  const chat = renderChat(threadId, pinnedAppId);
  await settleUntil(() => chat().messages.length > 0, 'the thread was read back from the file');
  return chat;
}

const turns = (): BuilderTurn[] => h.turns as BuilderTurn[];
const answers = (...sends: FakeSend[]): void => {
  h.sends = sends;
};
const said = (text: string): BuildResult => ({ ok: true, text, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false, message: 'your app was not changed — no change was produced', retryable: true } });

beforeEach(async () => {
  h.sends = [];
  h.turns = [];
  h.intent = '';
  endpointsNeedConfirmStore.set(false);
  db = await installTestUserDb();
  modeStore.set('byok');
  providerStore.set('anthropic');
  await setByokKey('anthropic', 'sk-ant-test');
  byokKeyPresenceStore.set({ anthropic: true, openai: false });
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  modeStore.set('byok');
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
  vi.restoreAllMocks();
});

describe('AC17 — one allowance per user act', () => {
  it('a lane’s turn and the builder turn it hands over to are handed the SAME allowance; the next act gets its own', async () => {
    h.intent = 'app_question';
    answers(
      async (turn) => {
        // The lane's model rings the hand-over: the SAME user act now sends the builder's turn.
        const ring = turn.tools?.find((tool) => tool.def.name === REQUEST_APP_CHANGE_TOOL_NAME);
        if (ring === undefined) throw new Error('the lane turn holds no hand-over tool');
        await ring.run({ change: 'make the total bold' });
        return said('Passed on.');
      },
      () => said('I could not find the total.'),
      () => said('It shows a total.'),
    );
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-allowance', app.appId);

    await settled(chat, () => chat().send('make the total bold'), 'the handed-over act settled');

    expect(turns()).toHaveLength(2);
    const [lane, builder] = turns();
    expect(lane!.tools).toBeDefined(); // the lane's own set
    expect(builder!.tools).toBeUndefined(); // the builder's
    expect(builder!.changeRequested).toBe(true);
    expect(lane!.allowance).toBeDefined();
    expect(typeof lane!.allowance!.beginSegment).toBe('function');
    expect(builder!.allowance).toBe(lane!.allowance);
    // A fresh pool: nothing was drawn before the act's first turn was sent.
    expect(lane!.allowance!.pins).toEqual({ segments: 6, roundTrips: 64, promptTokens: expect.any(Number) as number });

    await settled(chat, () => chat().send('what does it show?'), 'the second act settled');
    expect(turns()).toHaveLength(3);
    expect(turns()[2]!.allowance).toBeDefined();
    expect(turns()[2]!.allowance).not.toBe(lane!.allowance);
  });

  it('a turn nobody classified is an act of its own, with its own allowance', async () => {
    answers(() => said('It shows a total.'));
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-allowance-plain', app.appId);
    await settled(chat, () => chat().send('what does it show?'), 'the act settled');
    expect(turns()).toHaveLength(1);
    expect(turns()[0]!.allowance?.spent).toEqual({ segments: 0, roundTrips: 0, promptTokens: 0 });
  });
});

describe('AC17 — the per-turn block can be rebuilt from the database', () => {
  it('the builder’s own turn is given `refreshApp`: the parts as the file holds them NOW — a schema applied since the gather is in the head', async () => {
    let fresh: Awaited<ReturnType<NonNullable<BuilderTurn['refreshApp']>>>;
    let appId = '';
    answers(async (turn) => {
      await db.applyAppDdl(appId, ['CREATE TABLE fees (id INTEGER PRIMARY KEY, amount REAL)']);
      fresh = await turn.refreshApp?.();
      return said('Added a fees table.');
    });
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    appId = app.appId;
    const chat = renderChat('thr-refresh', app.appId);

    await settled(chat, () => chat().send('add a fees table'), 'the act settled');

    const [turn] = turns();
    expect(turn!.app).toBeDefined();
    expect(typeof turn!.refreshApp).toBe('function');
    expect(turn!.app!.head).not.toContain('CREATE TABLE fees');
    expect(fresh).toBeDefined();
    expect(fresh!.head).toContain('CREATE TABLE fees');
    expect(fresh!.html).toBe(V1);
    expect(fresh!.version).toBe(1);
  });

  it('the handed-over builder turn is given it too; a lane’s turn, which carries no parts, is not', async () => {
    h.intent = 'app_question';
    answers(
      async (turn) => {
        await turn.tools!.find((tool) => tool.def.name === REQUEST_APP_CHANGE_TOOL_NAME)!.run({ change: 'x' });
        return said('Passed on.');
      },
      () => said('Done.'),
    );
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    const chat = renderChat('thr-refresh-hand', app.appId);
    await settled(chat, () => chat().send('make the total bold'), 'the act settled');
    const [lane, builder] = turns();
    expect(lane!.app).toBeUndefined();
    expect(lane!.refreshApp).toBeUndefined();
    expect(builder!.app).toBeDefined();
    expect((await builder!.refreshApp!())!.html).toBe(V1);
  });
});

describe('AC22 — a change kept from an act that ran out of its allowance: the notice, and its continue action', () => {
  const NOTICE = {
    kind: 'stopped-early',
    message: 'your app was updated to version 2, but the turn reached the limit of one request and stopped early after 12 edits — continue to carry on',
    retryable: false,
    continuable: true,
  };

  const outOfAllowance =
    (appId: string): FakeSend =>
    () => ({
      ok: true,
      text: 'I made twelve of the changes.',
      stopReason: 'allowance',
      outcome: { status: 'changed', appId, displayName: 'Ledger', version: 2, edits: 12, stoppedEarly: 'allowance' },
    });

  it('shown under the reply, stored on its row, and read back after a reload — with nothing shown as an error', async () => {
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    answers(outOfAllowance(app.appId));
    const chat = renderChat('thr-early', app.appId);

    await settled(chat, () => chat().send('restyle every row'), 'the act settled');

    const message = lastAgent(chat);
    expect(message.displayText).toBe('I made twelve of the changes.');
    expect(message.error).toBeUndefined();
    expect(message.notice).toEqual(NOTICE);
    const stored = db.listChatMessages('thr-early').filter((m) => m.role === 'assistant');
    expect(stored).toHaveLength(1);
    expect(metaToUpdateNotice(stored[0]!.meta)).toEqual(NOTICE);

    const reloaded = await reload('thr-early', app.appId);
    expect(lastAgent(reloaded).notice).toEqual(NOTICE);
  });

  it('continuing is a NEW user act in the same thread, in the host’s own words — the history tells the model what was kept', async () => {
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    answers(outOfAllowance(app.appId), () => said('Finished the rest.'));
    const chat = renderChat('thr-continue', app.appId);
    await settled(chat, () => chat().send('restyle every row'), 'the first act settled');

    await settled(chat, () => chat().continueUpdate(lastAgent(chat).id), 'the continued act settled');

    expect(turns()).toHaveLength(2);
    const [first, next] = turns();
    expect(next!.message).toBe(CONTINUE_UPDATE_MESSAGE);
    expect(next!.allowance).toBeDefined();
    expect(next!.allowance).not.toBe(first!.allowance);
    expect(next!.history).toEqual([
      { role: 'user', content: 'restyle every row' },
      { role: 'assistant', content: 'I made twelve of the changes.\n\n[Host note: the app WAS updated by this reply, but the turn stopped before it was finished.]' },
    ]);
    expect(db.listChatMessages('thr-continue').filter((m) => m.role === 'user').map((m) => m.content)).toEqual(['restyle every row', CONTINUE_UPDATE_MESSAGE]);
    expect(chat().messages.map((m) => m.role)).toEqual(['user', 'agent', 'user', 'agent']);
    expect(lastAgent(chat).displayText).toBe('Finished the rest.');
  });

  it('the words are fixed and the host’s own', () => {
    expect(CONTINUE_UPDATE_MESSAGE).toBe('Continue the change you were making.');
  });

  it('only a continuable notice continues: under any other message the action does nothing', async () => {
    const app = db.installApp({ displayName: 'Ledger', html: V1 });
    answers(() => said('It shows a total.'));
    const chat = renderChat('thr-no-continue', app.appId);
    await settled(chat, () => chat().send('what does it show?'), 'the act settled');

    act(() => chat().continueUpdate(lastAgent(chat).id));
    act(() => chat().continueUpdate(987_654));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(turns()).toHaveLength(1);
    expect(chat().messages).toHaveLength(2);
    expect(chat().busy).toBe(false);
  });
});
