// turnOutcome.test.ts — TASK-20261221-proven-updates AC5 through the direct builder, for a brain
// that calls tools: every turn ends with a STATED outcome (`changed` with the version, or
// `unchanged` with a reason from a closed set) and the adapter's stop reason; a draft the checks
// hold earns at most TWO repair rounds, each a FRESH conversation seeded with the handoff note
// and a context rebuilt from the draft; a turn the classifier called a change request that ends
// with no version gets exactly ONE follow-up call, and a turn nobody classified gets none; a turn
// the provider failed says what its draft became; a schema that moved without its code is named.

import type { AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME } from '@snugprotocol/knowledge';
import { ERROR_CODES } from '@snugprotocol/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { REPAIRABLE_HOLD_KINDS, createAppTargetSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { buildAppTurnContext } from '../agent/appContext.js';
import { ACT_ALLOWANCE, CHECKING_UPDATE_ACTIVITY, createDirectBuilder, type ArtifactEvent, type BuildResult, type BuilderTurn } from '../agent/builder.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { UNCHANGED_REASONS } from '../agent/turnOutcome.js';
import { installTestUserDb } from './userdbTestHelper.js';

const h = vi.hoisted(() => ({ script: [] as unknown[], requests: [] as unknown[] }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: () => mockAdapter(h.script as MockScriptEntry[], { onRequest: (request) => h.requests.push(request) }),
  };
});

const V1 = `<!DOCTYPE html>
<html>
<head><title>Counter</title></head>
<body>
<button id="inc">increment</button>
<p id="total">0</p>
</body>
</html>`;

const editCall = (oldString: string, newString: string): MockTurn => ({
  text: '',
  toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString, newString }] } }],
});

const BOOTS: UpdateVerdict = { verdict: 'boots', warnings: [] };
const FAILS: UpdateVerdict = {
  verdict: 'fails',
  reasons: ['Uncaught TypeError: x is undefined (line 233)'],
  warnings: [],
  report: 'The start-up check ran the new version and the app reported the lines below.\n```\nerror: Uncaught TypeError: x is undefined (line 233)\n```',
};

interface Run {
  db: UserDb;
  appId: string;
  result: BuildResult;
  artifacts: ArtifactEvent[];
  activities: string[];
  verify: ReturnType<typeof vi.fn<VerifyUpdate>>;
  requests: AdapterRequest[];
}

interface RunOptions {
  /** One verdict for every commit, or one per commit in order (the last repeats). */
  verdicts?: UpdateVerdict[];
  existing?: boolean;
  changeRequested?: boolean;
  controller?: AbortController;
  duringVerify?: (db: UserDb, appId: string) => void | Promise<void>;
}

async function run(script: MockScriptEntry[], options: RunOptions = {}): Promise<Run> {
  const db = await installTestUserDb();
  const existing = options.existing ?? true;
  const app = existing ? db.installApp({ displayName: 'Counter', html: V1 }) : undefined;
  const verdicts = options.verdicts ?? [BOOTS];
  let commits = 0;
  const activities: string[] = [];
  const verify = vi.fn<VerifyUpdate>(async () => {
    activities.push('<verify>');
    await options.duringVerify?.(db, app?.appId ?? '');
    const verdict = verdicts[Math.min(commits, verdicts.length - 1)]!;
    commits += 1;
    return verdict;
  });
  const sink = createAppTargetSink({ ...(app !== undefined ? { pinnedAppId: app.appId } : {}), getDb: () => Promise.resolve(db), verify });
  const appId = await sink.ensureTargetId();
  h.script = script;
  h.requests = [];
  const builder = createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, getKey: () => Promise.resolve('sk-test'), needsConfirm: () => false, model: 'test-model' });
  const context = await buildAppTurnContext(db, app?.appId, 'thr-outcome');
  const turn: BuilderTurn = {
    message: 'rename the button',
    ...(context.contextBlock !== undefined ? { contextBlock: context.contextBlock } : {}),
    ...(context.app !== undefined ? { app: context.app } : {}),
    history: [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }],
    ...(options.changeRequested === true ? { changeRequested: true } : {}),
  };
  const artifacts: ArtifactEvent[] = [];
  const result = await builder.send(
    turn,
    { onArtifact: (a) => artifacts.push(a), onActivity: (label) => activities.push(label) },
    (options.controller ?? new AbortController()).signal,
  );
  return { db, appId, result, artifacts, activities, verify, requests: h.requests as AdapterRequest[] };
}

const versions = (db: UserDb, appId: string): number[] => db.listAppVersions(appId).map((v) => v.version);
const lastUserText = (request: AdapterRequest): string => {
  const last = request.messages[request.messages.length - 1]!;
  return typeof last.content === 'string' ? last.content : JSON.stringify(last.content);
};

beforeEach(() => {
  h.script = [];
  h.requests = [];
});

describe('the allowance of one user act, as this slice sets it', () => {
  it('a tooled brain gets at most two repair rounds, a tool-free brain one extra call, and a turn one follow-up', () => {
    expect(ACT_ALLOWANCE).toEqual({ repairRounds: 2, toolFreeExtraCalls: 1, followUps: 1 });
  });

  it('the reasons a turn can leave an app unchanged for are a closed set', () => {
    expect([...UNCHANGED_REASONS]).toEqual(['no-change', 'incomplete-reply', 'cut-off', 'held', 'refused', 'failed', 'stopped']);
  });

  it('the holds a model can repair are the three the checks raise about the code itself', () => {
    expect([...REPAIRABLE_HOLD_KINDS]).toEqual(['start-up', 'incomplete-document', 'script-origin']);
  });
});

describe('every turn has a stated outcome and a stop reason', () => {
  it('a change that landed is `changed`, with the app, the version and how many steps made it', async () => {
    const { result, appId } = await run([editCall('increment', 'add one'), editCall('Counter', 'Tally'), { text: 'renamed' }]);
    expect(result).toEqual({
      ok: true,
      text: 'renamed',
      stopReason: 'end',
      outcome: { status: 'changed', appId, displayName: 'Counter', version: 2, edits: 2 },
    });
  });

  it('an answer that changes nothing, in a turn nobody classified, is `unchanged` — not an attempt, so no notice — after ONE call', async () => {
    const { result, requests, db, appId } = await run([{ text: 'It counts clicks.' }]);
    expect(result).toMatchObject({ ok: true, text: 'It counts clicks.', stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(requests).toHaveLength(1);
    expect(versions(db, appId)).toEqual([1]);
  });

  it('a turn that CREATES the app reports the version its write installed', async () => {
    const { result, appId, artifacts } = await run([{ text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: V1 } }] }, { text: 'built' }], { existing: false });
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', appId, version: 1 } });
    expect(artifacts).toHaveLength(1);
  });

  it('a stopped turn is `unchanged: stopped` and installs nothing', async () => {
    const controller = new AbortController();
    const script: MockScriptEntry[] = [
      () => {
        controller.abort();
        return editCall('increment', 'add one');
      },
      { text: 'never read' },
    ];
    const { result, db, appId } = await run(script, { controller });
    expect(result).toMatchObject({ ok: false, code: ERROR_CODES.CANCELLED, stopReason: 'aborted', outcome: { status: 'unchanged', reason: 'stopped', attempted: false } });
    expect(versions(db, appId)).toEqual([1]);
  });

  it('a reply the output limit cut inside a file call is `cut-off`, by that name, and is never a change', async () => {
    const { result, db, appId } = await run([{ text: 'Rewriting…', truncated: { cutCall: { name: ARTIFACT_WRITE_TOOL_NAME } } }]);
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true, retryable: true } });
    if (result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toMatch(/^your app was not changed — the reply was cut off by the output limit/);
    expect(versions(db, appId)).toEqual([1]);
  });

  it('edits that were whole before a cut are kept: the draft commits, and the outcome says the turn stopped early', async () => {
    const { result, db, appId } = await run([
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: 'increment', newString: 'add one' }] } }], truncated: { cutCall: { name: ARTIFACT_EDIT_TOOL_NAME } } },
    ]);
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'changed', version: 2, edits: 1, stoppedEarly: 'cut-off' } });
    expect(db.getAppHtml(appId)).toContain('add one');
  });
});

describe('a turn the provider failed says what became of its draft (carried from slice 5)', () => {
  it('committed: the error arm carries the version', async () => {
    const { result, db, appId, artifacts } = await run([
      editCall('increment', 'add one'),
      { text: '', error: { code: 'PROVIDER_ERROR', message: 'upstream 529', retryable: true } },
    ]);
    expect(result).toMatchObject({
      ok: false,
      code: 'PROVIDER_ERROR',
      stopReason: 'error',
      outcome: { status: 'changed', appId, version: 2, edits: 1, stoppedEarly: 'failed' },
    });
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
  });

  it('held: the error arm carries the hold, and no repair round is spent on a provider that just failed', async () => {
    const { result, requests, db, appId } = await run(
      [editCall('increment', 'add one'), { text: '', error: { code: 'PROVIDER_ERROR', message: 'upstream 529', retryable: true } }],
      { verdicts: [FAILS] },
    );
    expect(result).toMatchObject({ ok: false, code: 'PROVIDER_ERROR', stopReason: 'error', outcome: { status: 'unchanged', reason: 'held', attempted: true, hold: { kind: 'start-up' } } });
    expect(requests).toHaveLength(2);
    expect(versions(db, appId)).toEqual([1]);
  });

  it('nothing in the draft: `unchanged: failed`, not an attempt', async () => {
    const { result } = await run([{ text: '', error: { code: 'PROVIDER_ERROR', message: 'upstream 529', retryable: true } }]);
    expect(result).toMatchObject({ ok: false, stopReason: 'error', outcome: { status: 'unchanged', reason: 'failed', attempted: false } });
  });
});

describe('a held draft earns repair rounds — fresh conversations, at most two', () => {
  it('the round is ONE message — the handoff note, cause held — under a context rebuilt from the DRAFT', async () => {
    const { result, requests, verify, db, appId, artifacts } = await run(
      [editCall('increment', 'add one'), { text: 'I renamed the button.' }, editCall('<p id="total">0</p>', '<p id="total">zero</p>'), { text: 'Fixed the start-up error.' }],
      { verdicts: [FAILS, BOOTS] },
    );

    // Requests 0–1 are the turn; 2–3 are the repair round.
    expect(requests).toHaveLength(4);
    const repair = requests[2]!;
    expect(repair.messages).toHaveLength(1);
    expect(repair.messages[0]!.role).toBe('user');
    const note = lastUserText(repair);
    expect(note).toContain('## Continuing a change in a fresh context');
    expect(note).toContain('the draft failed its start-up check and was not installed');
    expect(note).not.toMatch(/reached its size budget|cut off by the output limit|too large for its context/);
    expect(note).toContain('<user_request>\nrename the button\n</user_request>');
    expect(note).toContain('<your_plan>\nI renamed the button.\n</your_plan>');
    expect(note).toContain('earlier question');
    // The held reasons, as the sink took them from the verdict — fenced as data, and WITHOUT the
    // frame document's line number (it is not the file's line).
    expect(note).toContain('error: Uncaught TypeError: x is undefined');
    expect(note).not.toMatch(/line 233/);

    // The context block is rebuilt from the draft: the edit is in it, the file's old text is not.
    expect(repair.system).toContain('<button id="inc">add one</button>');
    expect(repair.system).not.toContain('<button id="inc">increment</button>');
    expect(repair.system).toMatch(/### Current app code \(this turn’s draft — not installed yet\)/);
    expect(requests[0]!.system).toContain('<button id="inc">increment</button>');
    // The same tools, on the same draft.
    expect(repair.tools?.map((tool) => tool.name)).toEqual(requests[0]!.tools?.map((tool) => tool.name));

    expect(verify).toHaveBeenCalledTimes(2);
    expect(verify.mock.calls[1]![0].candidateHtml).toContain('add one');
    expect(verify.mock.calls[1]![0].candidateHtml).toContain('zero');
    expect(versions(db, appId)).toEqual([2, 1]); // ONE version for the request, repairs included
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2, edits: 2 } });
    expect(result.ok && result.text).toBe('I renamed the button.\n\nFixed the start-up error.');
  });

  it('a draft still held after TWO rounds is `unchanged: held`, by name, with nothing saved — and no third round', async () => {
    const { result, requests, verify, db, appId, artifacts } = await run(
      [
        editCall('increment', 'add one'),
        { text: 'first try' },
        editCall('add one', 'add two'),
        { text: 'second try' },
        editCall('add two', 'add three'),
        { text: 'third try' },
        { text: 'a fourth call that must never be made' },
      ],
      { verdicts: [FAILS] },
    );
    expect(verify).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(6);
    expect(versions(db, appId)).toEqual([1]);
    expect(db.getAppHtml(appId)).toBe(V1);
    expect(artifacts).toEqual([]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'held', attempted: true, retryable: true, hold: { kind: 'start-up' } } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toBe('your app was not changed — the new version failed its start-up check: Uncaught TypeError: x is undefined (line 233)');
  });

  it('a repair round that edits nothing ends the rounds: the same draft is not rehearsed again', async () => {
    const { requests, verify, result } = await run([editCall('increment', 'add one'), { text: 'done' }, { text: 'I cannot see what is wrong.' }, { text: 'never' }], { verdicts: [FAILS] });
    expect(requests).toHaveLength(3);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });

  it('a hold the model cannot repair gets no round: an app deleted mid-turn stays deleted, and asking again cannot help', async () => {
    const { requests, result, db } = await run([editCall('increment', 'add one'), { text: 'done' }, { text: 'never' }], {
      verdicts: [BOOTS],
      duringVerify: (file, appId) => file.deleteApp(appId),
    });
    expect(requests).toHaveLength(2);
    expect(db.listApps()).toEqual([]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'held', attempted: true, retryable: false, hold: { kind: 'app-deleted' } } });
  });

  it('while the start-up check runs, the chat is told it is checking — before the check, every time', async () => {
    const { activities } = await run([editCall('increment', 'add one'), { text: 'done' }, editCall('add one', 'add two'), { text: 'fixed' }], { verdicts: [FAILS, BOOTS] });
    const marks = activities.filter((label) => label === CHECKING_UPDATE_ACTIVITY || label === '<verify>');
    expect(marks).toEqual([CHECKING_UPDATE_ACTIVITY, '<verify>', CHECKING_UPDATE_ACTIVITY, '<verify>']);
  });
});

describe('the follow-up: a classified change request that ends with no version is asked ONCE more', () => {
  it('one extra call, in the same turn, that carries the follow-up text after the model’s own reply — and lands the change', async () => {
    const { result, requests, db, appId } = await run([{ text: 'Sure — I will rename it.' }, editCall('increment', 'add one'), { text: 'Renamed.' }], { changeRequested: true });
    expect(requests).toHaveLength(3);
    const followUp = requests[1]!;
    const roles = followUp.messages.map((m) => m.role);
    expect(roles.slice(-3)).toEqual(['user', 'assistant', 'user']);
    expect(followUp.messages[followUp.messages.length - 3]!.content).toBe('rename the button');
    expect(followUp.messages[followUp.messages.length - 2]!.content).toBe('Sure — I will rename it.');
    expect(lastUserText(followUp)).toContain('## The app has not been changed');
    expect(followUp.system).toBe(requests[0]!.system);
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, text: 'Sure — I will rename it.\n\nRenamed.', outcome: { status: 'changed', version: 2 } });
  });

  it('a follow-up that changes nothing ends the turn `unchanged: no-change` as an ATTEMPT — and there is no second follow-up', async () => {
    const { result, requests } = await run([{ text: 'Sure.' }, { text: 'I could not find a button to rename.' }, { text: 'never' }], { changeRequested: true });
    expect(requests).toHaveLength(2);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: true, retryable: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toBe('your app was not changed — no change was produced');
  });

  it('an empty first reply still makes a well-formed conversation: the follow-up joins the user’s own message', async () => {
    const { requests } = await run([{ text: '' }, { text: 'No change is needed.' }], { changeRequested: true });
    expect(requests).toHaveLength(2);
    const messages = requests[1]!.messages;
    expect(messages[messages.length - 1]!.role).toBe('user');
    expect(messages[messages.length - 2]!.role).toBe('assistant'); // the history's last answer
    expect(lastUserText(requests[1]!)).toMatch(/^rename the button\n\n## The app has not been changed/);
  });

  it('a turn with NO classifier gets no follow-up: it cannot tell a question from a change request', async () => {
    const { requests } = await run([{ text: 'Sure — I will rename it.' }, { text: 'never' }]);
    expect(requests).toHaveLength(1);
  });

  it('a turn that already changed the app gets none', async () => {
    const { requests } = await run([editCall('increment', 'add one'), { text: 'Renamed.' }, { text: 'never' }], { changeRequested: true });
    expect(requests).toHaveLength(2);
  });

  it('a follow-up whose draft is then held still earns its repair rounds, inside the same act', async () => {
    const { requests, verify, result } = await run(
      [{ text: 'Sure.' }, editCall('increment', 'add one'), { text: 'Renamed.' }, editCall('add one', 'add two'), { text: 'Fixed.' }],
      { changeRequested: true, verdicts: [FAILS, BOOTS] },
    );
    expect(requests).toHaveLength(5);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
  });
});

describe('a schema that moved without its code is named (addendum review, S6)', () => {
  const schemaCall: MockTurn = { text: '', toolCalls: [{ name: SCHEMA_APPLY_TOOL_NAME, input: { statements: ['CREATE TABLE fees (id INTEGER PRIMARY KEY, amount REAL)'] } }] };

  it('the outcome says the database changed and the code did not', async () => {
    const { result, db, appId } = await run([schemaCall, editCall('increment', 'add one'), { text: 'done' }, { text: 'no idea' }], { verdicts: [FAILS] });
    expect(db.getAppSchema(appId)?.objects.map((o) => o.name)).toContain('fees');
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held', schemaChanged: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toMatch(/ — the database changed, the code did not$/);
  });

  it('a schema change alone, with no code written, is an attempt too', async () => {
    const { result } = await run([schemaCall, { text: 'I added the table.' }]);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'no-change', attempted: true, schemaChanged: true } });
  });

  it('a change that landed does not say it', async () => {
    const { result } = await run([schemaCall, editCall('increment', 'add one'), { text: 'done' }]);
    expect(result.outcome).toEqual(expect.not.objectContaining({ schemaChanged: true }));
  });
});
