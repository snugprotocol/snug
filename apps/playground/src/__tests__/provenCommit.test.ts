// provenCommit.test.ts — TASK-20261221-proven-updates AC4 through the direct builder: the draft
// is opened BEFORE the turn and committed AFTER it. A turn of several tool calls on an app that
// already exists lands ONE version; the artifact card fires only from that commit; a draft the
// start-up check holds comes back ON THE TURN as a typed result with nothing saved; a stopped
// turn discards its draft; a turn that CREATES the app writes every version as before.

import { mockAdapter, type MockScriptEntry, type MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppTargetSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { createDirectBuilder, type ArtifactEvent, type BuildResult } from '../agent/builder.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { installTestUserDb } from './userdbTestHelper.js';

const h = vi.hoisted(() => ({ script: [] as unknown[], onComplete: undefined as undefined | (() => void) }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter: scripted } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: () => {
      const inner = scripted(h.script as MockScriptEntry[]);
      return {
        ...inner,
        complete: (...args: Parameters<typeof inner.complete>) => {
          h.onComplete?.();
          return inner.complete(...args);
        },
      };
    },
  };
});

void mockAdapter;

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

interface Run {
  db: UserDb;
  appId: string;
  result: BuildResult;
  artifacts: ArtifactEvent[];
  verify: ReturnType<typeof vi.fn<VerifyUpdate>>;
  /** The version count seen each time the model was called — the file must not move mid-turn. */
  versionsDuringTurn: number[];
}

/**
 * A tool-free model that answers in the frame its turn was given (slice 6: every tool-free call is
 * framed, and a reply is read by the frame alone): the whole document between the DOCUMENT lines
 * of the call's own token, then the END line that counts it.
 */
const framedDocument = (html: string, lead = ''): MockScriptEntry => (request) => {
  const token = /^END (\S+) \d+$/m.exec(request.system.slice(request.system.lastIndexOf('## Reply frame')))?.[1] ?? 'no-frame-given';
  return { text: `${lead}<<<<<<< DOCUMENT ${token}\n${html}\n>>>>>>> DOCUMENT ${token}\nEND ${token} 1` };
};

async function run(
  script: MockScriptEntry[],
  options: { verdict?: UpdateVerdict; existing?: boolean; mode?: 'byok' | 'webllm'; controller?: AbortController } = {},
): Promise<Run> {
  const db = await installTestUserDb();
  const existing = options.existing ?? true;
  const app = existing ? db.installApp({ displayName: 'Counter', html: V1 }) : undefined;
  const verify = vi.fn<VerifyUpdate>(async () => options.verdict ?? BOOTS);
  const sink = createAppTargetSink({
    ...(app !== undefined ? { pinnedAppId: app.appId } : {}),
    getDb: () => Promise.resolve(db),
    verify,
  });
  const appId = await sink.ensureTargetId();
  const versionsDuringTurn: number[] = [];
  h.script = script;
  h.onComplete = () => versionsDuringTurn.push(db.getApp(appId) === undefined ? 0 : db.listAppVersions(appId).length);
  const builder = createDirectBuilder({
    mode: options.mode ?? 'byok',
    provider: 'anthropic',
    sink,
    getKey: () => Promise.resolve('sk-test'),
    needsConfirm: () => false,
    model: 'test-model',
  });
  const artifacts: ArtifactEvent[] = [];
  const result = await builder.send('make it nicer', { onArtifact: (a) => artifacts.push(a) }, (options.controller ?? new AbortController()).signal);
  return { db, appId, result, artifacts, verify, versionsDuringTurn };
}

beforeEach(() => {
  h.script = [];
  h.onComplete = undefined;
});

describe('a tooled turn on an app that exists', () => {
  it('three edits in one request become ONE version, rehearsed once, and ONE artifact card', async () => {
    const { db, appId, result, artifacts, verify, versionsDuringTurn } = await run([
      editCall('increment', 'add one'),
      editCall('<p id="total">0</p>', '<p id="total">zero</p>'),
      editCall('Counter', 'Tally'),
      { text: 'done — three changes' },
    ]);

    // Slice 6 (AC5): the turn states its outcome and its stop reason.
    expect(result).toEqual({ ok: true, text: 'done — three changes', stopReason: 'end', outcome: { status: 'changed', appId, displayName: 'Counter', version: 2, edits: 3 } });
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    expect(versionsDuringTurn).toEqual([1, 1, 1, 1]); // the file never moved while the model worked
    expect(db.getAppHtml(appId)).toContain('add one');
    expect(db.getAppHtml(appId)).toContain('zero');
    expect(db.getAppHtml(appId)).toContain('Tally');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toMatchObject({ appId, baselineHtml: V1 });
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
  });

  it('a whole-file write goes to the draft too: one version, the card from the commit', async () => {
    const next = V1.replace('increment', 'add one');
    const { db, appId, artifacts, versionsDuringTurn } = await run([
      { text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: next } }] },
      { text: 'rewritten' },
    ]);
    expect(versionsDuringTurn).toEqual([1, 1]);
    expect(db.getAppHtml(appId)).toBe(next);
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
  });

  it('a draft the start-up check holds is returned ON THE TURN, typed — nothing saved, no artifact card', async () => {
    const { db, appId, result, artifacts } = await run([editCall('increment', 'add one'), { text: 'I changed the label.' }], {
      verdict: { verdict: 'fails', reasons: ['TypeError: x is undefined (line 233)'], warnings: [], report: '```\nTypeError: x is undefined (line 233)\n```' },
    });

    // Slice 6 (AC5): the hold rides the turn's OUTCOME. (This turn gave the builder no context
    // parts to rebuild a block from, so it earns no repair round — those are turnOutcome.test.ts's.)
    expect(result).toMatchObject({
      ok: true,
      text: 'I changed the label.',
      outcome: { status: 'unchanged', reason: 'held', attempted: true, hold: { kind: 'start-up', reasons: ['TypeError: x is undefined (line 233)'] } },
    });
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([1]);
    expect(db.getAppHtml(appId)).toBe(V1);
    expect(artifacts).toEqual([]);
  });

  it('a turn that changes nothing carries no hold and no card', async () => {
    const { db, appId, result, artifacts, verify } = await run([{ text: 'it already does that' }]);
    expect(result).toMatchObject({ ok: true, text: 'it already does that', stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(result.outcome).not.toHaveProperty('hold');
    expect(artifacts).toEqual([]);
    expect(verify).not.toHaveBeenCalled();
    expect(db.listAppVersions(appId)).toHaveLength(1);
  });

  it('a stopped turn discards its draft: nothing rehearsed, nothing saved', async () => {
    const controller = new AbortController();
    const script: MockTurn[] = [editCall('increment', 'add one'), { text: 'unreached' }];
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const verify = vi.fn<VerifyUpdate>(async () => BOOTS);
    const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify });
    h.script = script;
    let calls = 0;
    h.onComplete = () => {
      calls += 1;
      if (calls === 2) controller.abort(); // after the edit landed in the draft
    };
    const builder = createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, getKey: () => Promise.resolve('sk-test'), needsConfirm: () => false, model: 'test-model' });
    const artifacts: ArtifactEvent[] = [];
    const result = await builder.send('make it nicer', { onArtifact: (a) => artifacts.push(a) }, controller.signal);

    expect(result).toMatchObject({ ok: false, code: 'CANCELLED' });
    expect(verify).not.toHaveBeenCalled();
    expect(db.listAppVersions(app.appId)).toHaveLength(1);
    expect(db.getAppHtml(app.appId)).toBe(V1);
    expect(artifacts).toEqual([]);
  });

  it('a turn the provider fails mid-way still commits the edits already in the draft — once, proven', async () => {
    const { db, appId, result, artifacts, verify } = await run([
      editCall('increment', 'add one'),
      { text: '', error: { code: 'RATE_LIMITED', message: 'slow down', retryable: true } },
    ]);
    expect(result).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
  });
});

describe('a turn that CREATES the app', () => {
  it('writes every version as before — no draft, the card from each write, the check not consulted', async () => {
    const { db, appId, result, artifacts, verify, versionsDuringTurn } = await run(
      [
        { text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: V1, title: 'Counter' } }] },
        editCall('increment', 'add one'),
        { text: 'built' },
      ],
      { existing: false },
    );
    expect(result).toMatchObject({ ok: true, text: 'built', stopReason: 'end', outcome: { status: 'changed', appId, version: 2, edits: 2 } });
    expect(versionsDuringTurn).toEqual([0, 1, 2]); // installed at the write, versioned at the edit
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    expect(artifacts.map((a) => a.version)).toEqual([1, 2]);
    expect(verify).not.toHaveBeenCalled();
  });
});

describe('a tool-free brain on an app that exists', () => {
  it('the document in its reply goes to the draft and is committed once, proven', async () => {
    const next = V1.replace('increment', 'add one');
    const { db, appId, result, artifacts, verify } = await run([framedDocument(next, 'here you go\n\n')], { mode: 'webllm' });
    expect(result.ok).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toMatchObject({ candidateHtml: next, baselineHtml: V1 });
    expect(db.getAppHtml(appId)).toBe(next);
    expect(artifacts).toEqual([{ artifactId: appId, displayName: 'Counter', version: 2 }]);
  });

  it('a held document is returned on the turn and the reply text survives', async () => {
    const next = V1.replace('increment', 'add one');
    const { db, appId, result, artifacts } = await run([framedDocument(next)], {
      mode: 'webllm',
      verdict: { verdict: 'fails', reasons: ['boom'], warnings: [], report: 'boom' },
    });
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'held', hold: { kind: 'start-up' } } });
    expect(result.ok && result.text).toContain('add one');
    expect(db.getAppHtml(appId)).toBe(V1);
    expect(artifacts).toEqual([]);
  });
});
