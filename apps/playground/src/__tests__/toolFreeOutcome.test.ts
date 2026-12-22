// toolFreeOutcome.test.ts — TASK-20261221-proven-updates AC5/AC7 through the direct builder, for
// a brain WITHOUT tools (the in-browser model; the host kit's own brain). Every model call of
// such a turn is FRAMED: it mints its own token — absent from everything else that call sends —
// teaches the frame in the per-turn block, and reads the reply with that token and form. Only a
// natural stop installs. A reply the frame refuses, and a draft the checks hold, earn ONE more
// call between them — never two — and a turn that still has no change says why, by name: "cut
// off" only when the stop reason says so. A failed sink write is surfaced, never swallowed.

import type { AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppTargetSink, type ArtifactSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { buildAppTurnContext } from '../agent/appContext.js';
import { createDirectBuilder, type ArtifactEvent, type BuildResult, type BuilderTurn } from '../agent/builder.js';
import { frameEndLine, frameMarkers, type FrameToken } from '../agent/edits.js';
import { noticeForOutcome } from '../agent/turnOutcome.js';
import { installTestUserDb } from './userdbTestHelper.js';

const h = vi.hoisted(() => ({ script: [] as unknown[], requests: [] as unknown[], minted: [] as { against: string; token: string }[] }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: () => mockAdapter(h.script as MockScriptEntry[], { onRequest: (request) => h.requests.push(request) }),
  };
});

// The real minter, observed: what each token was minted AGAINST is the thing under test.
vi.mock('../agent/edits.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/edits.js')>();
  return {
    ...actual,
    mintFrameToken: (html: string, random?: () => number) => {
      const token = actual.mintFrameToken(html, random);
      h.minted.push({ against: html, token });
      return token;
    },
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
const V2 = V1.replace('increment', 'add one');

const BOOTS: UpdateVerdict = { verdict: 'boots', warnings: [] };
const FAILS: UpdateVerdict = {
  verdict: 'fails',
  reasons: ['Uncaught TypeError: x is undefined (line 12)'],
  warnings: [],
  report: 'The start-up check ran the new version and the app reported the lines below.\n```\nerror: Uncaught TypeError: x is undefined (line 12)\n```',
};

/** The token a request teaches: the one on its Reply frame's END line. */
function tokenOf(request: AdapterRequest): FrameToken {
  const frame = request.system.slice(request.system.lastIndexOf('## Reply frame'));
  const found = /^END (\S+) \d+$/m.exec(frame);
  if (found === null) throw new Error('the request carries no Reply frame');
  return found[1] as FrameToken;
}

/** A model that follows the frame it was given: edit blocks. */
const blocks = (edits: [string, string][], more: Partial<MockTurn> = {}): MockScriptEntry => (request) => {
  const token = tokenOf(request);
  const m = frameMarkers(token);
  const text = ['Here is the change.', ...edits.flatMap(([find, put]) => [m.search, find, m.divider, put, m.replace]), frameEndLine(token, edits.length)].join('\n');
  return { text, ...more };
};

/** …and a whole document. */
const document = (html: string, more: Partial<MockTurn> = {}): MockScriptEntry => (request) => {
  const token = tokenOf(request);
  const m = frameMarkers(token);
  return { text: [m.documentOpen, html, m.documentClose, frameEndLine(token, 1)].join('\n'), ...more };
};

const fenced = (html: string): MockTurn => ({ text: 'Here you go:\n```html\n' + html + '\n```' });

/** The run in flight, for a script entry that acts on the file while the model answers. */
const live: { db?: UserDb; appId?: string | undefined } = {};

interface Run {
  db: UserDb;
  appId: string;
  result: BuildResult;
  artifacts: ArtifactEvent[];
  verify: ReturnType<typeof vi.fn<VerifyUpdate>>;
  requests: AdapterRequest[];
}

async function run(script: MockScriptEntry[], options: { verdicts?: UpdateVerdict[]; existing?: boolean; wrapSink?: (sink: ArtifactSink) => ArtifactSink; message?: string } = {}): Promise<Run> {
  const db = await installTestUserDb();
  const existing = options.existing ?? true;
  const app = existing ? db.installApp({ displayName: 'Counter', html: V1 }) : undefined;
  const verdicts = options.verdicts ?? [BOOTS];
  let commits = 0;
  const verify = vi.fn<VerifyUpdate>(async () => verdicts[Math.min(commits++, verdicts.length - 1)]!);
  const inner = createAppTargetSink({ ...(app !== undefined ? { pinnedAppId: app.appId } : {}), getDb: () => Promise.resolve(db), verify });
  const sink = options.wrapSink?.(inner) ?? inner;
  h.script = script;
  h.requests = [];
  h.minted = [];
  live.db = db;
  live.appId = app?.appId;
  const builder = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => false });
  const context = await buildAppTurnContext(db, app?.appId, 'thr-tool-free', undefined, { toolFree: true });
  const turn: BuilderTurn = {
    message: options.message ?? 'rename the button',
    ...(context.contextBlock !== undefined ? { contextBlock: context.contextBlock } : {}),
    ...(context.app !== undefined ? { app: context.app } : {}),
    history: [{ role: 'user', content: 'earlier question HISTORYMARK' }, { role: 'assistant', content: 'earlier answer' }],
  };
  const artifacts: ArtifactEvent[] = [];
  const result = await builder.send(turn, { onArtifact: (a) => artifacts.push(a) }, new AbortController().signal);
  const appId = app?.appId ?? (db.listApps()[0]?.appId ?? '');
  return { db, appId, result, artifacts, verify, requests: h.requests as AdapterRequest[] };
}

const versions = (db: UserDb, appId: string): number[] => db.listAppVersions(appId).map((v) => v.version);
const lastUserText = (request: AdapterRequest): string => String(request.messages[request.messages.length - 1]!.content);

beforeEach(() => {
  h.script = [];
  h.requests = [];
  h.minted = [];
});

describe('every call of a tool-free turn is framed', () => {
  it('the per-turn block ends with the Reply frame, after the code — the form is `either` beside an app', async () => {
    const { requests } = await run([blocks([['increment', 'add one']])]);
    const system = requests[0]!.system;
    expect(system.indexOf('## Reply frame')).toBeGreaterThan(system.indexOf('<button id="inc">increment</button>'));
    expect(system).toContain('Reply in ONE of two forms, never both.');
    expect(system).toContain('When changing the app, answer in this turn’s Reply frame, below');
    expect(system).not.toContain('edit blocks against the code above');
  });

  it('the token is minted against EVERYTHING the call sends — system text, code, history and the message — and is in none of it', async () => {
    const { requests } = await run([blocks([['increment', 'add one']])], { message: 'rename the button MESSAGEMARK' });
    expect(h.minted).toHaveLength(1);
    const { against, token } = h.minted[0]!;
    expect(token).toBe(tokenOf(requests[0]!));
    expect(against).toContain('## Building Apps Without File Tools'); // the system layers
    expect(against).toContain('<button id="inc">increment</button>'); // the code shown
    expect(against).toContain('HISTORYMARK');
    expect(against).toContain('MESSAGEMARK');
    expect(against).not.toContain(token);
    // …and it stands on the frame's lines only.
    const system = requests[0]!.system;
    expect(system.slice(0, system.lastIndexOf('## Reply frame'))).not.toContain(token);
  });

  it('a first build is framed too, and takes a document only', async () => {
    const { requests, result, db, appId, artifacts } = await run([document(V1)], { existing: false });
    expect(requests[0]!.system).toContain('Send the app as ONE complete HTML document between the two DOCUMENT lines');
    expect(db.getAppHtml(appId)).toBe(V1);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', appId, version: 1 } });
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 1 }]);
  });
});

describe('a framed reply on a natural stop is the change', () => {
  it('edit blocks land as ONE version, proven once', async () => {
    const { result, db, appId, verify, requests } = await run([blocks([['increment', 'add one'], ['<p id="total">0</p>', '<p id="total">zero</p>']])]);
    expect(requests).toHaveLength(1);
    expect(db.getAppHtml(appId)).toBe(V2.replace('<p id="total">0</p>', '<p id="total">zero</p>'));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', appId, version: 2, edits: 1 } });
  });

  it('edit blocks reach the draft as EDITS, so they are replayed when another thread moved the file meanwhile', async () => {
    const { db, appId } = await run([
      (request, index) => {
        // Another thread saves a version while the model is answering.
        live.db!.saveAppVersion(live.appId!, V1.replace('<p id="total">0</p>', '<p id="total">99</p>'));
        return (blocks([['increment', 'add one']]) as (r: AdapterRequest, i: number) => MockTurn)(request, index);
      },
    ]);
    expect(versions(db, appId)).toEqual([3, 2, 1]);
    expect(db.getAppHtml(appId)).toContain('add one');
    expect(db.getAppHtml(appId)).toContain('<p id="total">99</p>');
  });

  it('a whole document lands too', async () => {
    const { result, db, appId } = await run([document(V2)]);
    expect(db.getAppHtml(appId)).toBe(V2);
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
  });

  it('a plain answer is no change and no attempt: ONE call, no notice', async () => {
    const { result, requests } = await run([{ text: 'It counts clicks.' }]);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, text: 'It counts clicks.', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
  });
});

describe('only a natural stop installs', () => {
  it('a reply the output limit ended is NEVER applied, however whole it reads — and no retry is spent on it', async () => {
    const { result, db, appId, requests, verify } = await run([blocks([['increment', 'add one']], { stopReason: 'max_tokens' }), { text: 'never' }]);
    expect(requests).toHaveLength(1);
    expect(verify).not.toHaveBeenCalled();
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true, retryable: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toMatch(/^your app was not changed — the reply was cut off by the output limit/);
  });

  // Slice 14, binding item 1 (Decisions, "Slices 11 and 14"): a reply cut part-way through an
  // UNFRAMED page shows the reader nothing it can call a change, so the turn ended `cut-off`
  // with `attempted: false` and no notice — while the model's own stored words claimed the
  // change. A builder turn whose last reply a limit cut says the app was not changed unless a
  // version landed, whatever the reader made of the text.
  it('a reply cut part-way through an UNFRAMED page reads as a plain answer — and still ends with the not-changed notice', async () => {
    const half: MockTurn = { text: 'I renamed the button. Here is the new page:\n```html\n' + V1.slice(0, 80), stopReason: 'max_tokens' };
    const { result, db, appId, requests } = await run([half, { text: 'never' }]);
    expect(requests).toHaveLength(1);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true, retryable: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed', reason: 'cut-off' });
  });

  it('…and so does a cut plain answer: a true notice under it is accepted', async () => {
    const { result } = await run([{ text: 'It counts cli', stopReason: 'max_tokens' }]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'cut-off', attempted: true } });
    expect(noticeForOutcome(result.outcome)?.kind).toBe('not-changed');
  });

  it('a first build cut by the output limit installs nothing', async () => {
    const { result, db } = await run([document(V1, { stopReason: 'max_tokens' })], { existing: false });
    expect(db.listApps()).toEqual([]);
    expect(result).toMatchObject({ stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toMatch(/^no app was saved — the reply was cut off by the output limit/);
  });
});

describe('a reply the frame does not read earns ONE more call', () => {
  it('an unframed document is not installed; the retry is a fresh framed call that says what was wrong, and its change lands', async () => {
    const { result, requests, db, appId } = await run([fenced(V2), blocks([['increment', 'add one']])]);
    expect(requests).toHaveLength(2);
    const retry = requests[1]!;
    // Fresh: the same conversation as the first call, with the follow-up joined to the user's message.
    expect(retry.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    const text = lastUserText(retry);
    expect(text).toMatch(/^rename the button\n\n## The app has not been changed/);
    expect(text).toContain('<last_error>');
    expect(text).toContain('The reply did not use this turn’s frame');
    // Its own token, on its own frame — and the words about the frame use THAT token.
    const [first, second] = [tokenOf(requests[0]!), tokenOf(retry)];
    expect(h.minted.map((m) => m.token)).toEqual([first, second]);
    expect(text).toContain(second);
    if (first !== second) expect(text).not.toContain(first);
    expect(h.minted[1]!.against).not.toContain(second);

    expect(db.getAppHtml(appId)).toBe(V2);
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2 } });
  });

  it('a second miss ends the turn: two calls, never three, and the reason is NOT "cut off" — the stop was natural', async () => {
    const { result, requests, db, appId } = await run([fenced(V2), fenced(V2), { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, retryable: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toBe('your app was not changed — the reply was not a complete change');
    expect(result.outcome.message).not.toMatch(/cut off/);
  });

  it('a frame the reply damaged (an END line that counts a block it did not send) is refused whole, then repaired', async () => {
    const damaged: MockScriptEntry = (request) => {
      const token = tokenOf(request);
      const m = frameMarkers(token);
      return { text: [m.search, 'increment', m.divider, 'add one', m.replace, frameEndLine(token, 2)].join('\n') };
    };
    const { requests, db, appId } = await run([damaged, blocks([['increment', 'add one']])]);
    expect(requests).toHaveLength(2);
    expect(lastUserText(requests[1]!)).toMatch(/2/);
    expect(lastUserText(requests[1]!)).toContain(tokenOf(requests[1]!));
    expect(db.getAppHtml(appId)).toBe(V2);
  });

  it('a first build sent in a plain fence is asked again in the frame', async () => {
    const { requests, db, appId, result } = await run([fenced(V1), document(V1)], { existing: false });
    expect(requests).toHaveLength(2);
    expect(db.getAppHtml(appId)).toBe(V1);
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 1 } });
  });
});

describe('a held draft earns the ONE repair call', () => {
  it('the call is the handoff note alone, under a context rebuilt from the draft and a frame with a token minted against all of it', async () => {
    const { requests, result, db, appId, verify } = await run([blocks([['increment', 'add one']]), blocks([['<p id="total">0</p>', '<p id="total">zero</p>']])], { verdicts: [FAILS, BOOTS] });
    expect(requests).toHaveLength(2);
    const repair = requests[1]!;
    expect(repair.messages).toHaveLength(1);
    const note = lastUserText(repair);
    expect(note).toContain('## Continuing a change in a fresh context');
    expect(note).toContain('the draft failed its start-up check and was not installed');
    expect(note).toContain('error: Uncaught TypeError: x is undefined');
    expect(note).not.toMatch(/line 12/);
    expect(repair.system).toContain('<button id="inc">add one</button>');
    expect(repair.system).not.toContain('<button id="inc">increment</button>');
    expect(repair.system.indexOf('## Reply frame')).toBeGreaterThan(repair.system.indexOf('add one'));
    const minted = h.minted[1]!;
    expect(minted.token).toBe(tokenOf(repair));
    expect(minted.against).toContain('<button id="inc">add one</button>');
    expect(minted.against).toContain('## Continuing a change in a fresh context');
    expect(minted.against).not.toContain(minted.token);

    expect(verify).toHaveBeenCalledTimes(2);
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toContain('add one');
    expect(db.getAppHtml(appId)).toContain('zero');
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });

  it('still held after it: `unchanged: held`, nothing saved, and no third call', async () => {
    const { requests, result, db, appId } = await run([blocks([['increment', 'add one']]), blocks([['add one', 'add two']]), { text: 'never' }], { verdicts: [FAILS] });
    expect(requests).toHaveLength(2);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held', attempted: true, hold: { kind: 'start-up' } } });
  });

  it('the extra call is ONE for the act: a turn that spent it on a refused frame has none left for a held draft', async () => {
    const { requests, result, verify } = await run([fenced(V2), blocks([['increment', 'add one']]), { text: 'never' }], { verdicts: [FAILS] });
    expect(requests).toHaveLength(2);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });
});

describe('a failed sink write is surfaced, never swallowed', () => {
  it('the turn keeps its reply and says, by name, that the app was not saved', async () => {
    const { result, db } = await run([document(V1)], {
      existing: false,
      wrapSink: (sink) => ({ ...sink, write: () => Promise.reject(new Error('disk quota exceeded')) }),
    });
    expect(db.listApps()).toEqual([]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'failed', attempted: true, retryable: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toBe('no app was saved — the new version could not be saved: disk quota exceeded');
    expect(result.text).toContain('<!DOCTYPE html>');
  });
});
