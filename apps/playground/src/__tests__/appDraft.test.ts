// appDraft.test.ts — TASK-20261221-proven-updates AC4: one request, one proven version.
//
// A turn that changes an app that EXISTED before the turn works on a draft the sink opens:
// every write and edit lands on the draft, never on the file, and `commit()` is the only
// path to a version — static checks, the injected start-up check (`verify`), then ONE
// `saveAppVersion`. What this file pins, row by row: the Versions list gains one entry per
// request; commits of one app are serialised across sinks; an app deleted mid-turn is refused
// by name and never re-installed; a moved base replays the edit ledger and is rehearsed again;
// a stopped turn saves nothing; a contract written mid-turn is saved WITH the version.

import type { UserDb } from '@snugprotocol/db';
import type { RuntimeContract } from '@snugprotocol/protocol';
import { describe, expect, it, vi } from 'vitest';

import { createAppTargetSink, type AppDraft, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { DEMO_OVERWRITE_REFUSAL, refuseDemoOverwrite } from '../agent/useBuilderChat.js';
import { appVersionRevision, subscribeAppVersionRevisions } from '../state/appVersionChanged.js';
import { installTestUserDb } from './userdbTestHelper.js';

const page = (body: string, head = ''): string =>
  `<!DOCTYPE html>\n<html>\n<head><title>Counter</title>${head}</head>\n<body>\n${body}\n</body>\n</html>`;

const V1 = page('<button id="inc">increment</button>\n<p id="total">0</p>');

const BOOTS: UpdateVerdict = { verdict: 'boots', warnings: [] };

interface Fixture {
  db: UserDb;
  appId: string;
  verify: ReturnType<typeof vi.fn<VerifyUpdate>>;
  draft: AppDraft;
}

async function fresh(verdict: UpdateVerdict | VerifyUpdate = BOOTS, html = V1): Promise<Fixture> {
  const db = await installTestUserDb();
  const app = db.installApp({ displayName: 'Counter', html });
  const verify = vi.fn<VerifyUpdate>(typeof verdict === 'function' ? verdict : async () => verdict);
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify });
  const draft = await sink.beginDraft!();
  if (draft === undefined) throw new Error('an existing app must open a draft');
  return { db, appId: app.appId, verify, draft };
}

const edit = (draft: AppDraft, oldString: string, newString: string): void => {
  const next = draft.html().replace(oldString, newString);
  draft.apply(next, { edits: [{ oldString, newString }] });
};

const versions = (db: UserDb, appId: string): number[] => db.listAppVersions(appId).map((v) => v.version);

describe('opening a draft', () => {
  it('an app that exists opens a draft on its current code', async () => {
    const { draft, appId } = await fresh();
    expect(draft.appId).toBe(appId);
    expect(draft.displayName).toBe('Counter');
    expect(draft.html()).toBe(V1);
  });

  it('no app yet — a fresh thread, or a pinned id with no row — opens NO draft: that turn writes as today', async () => {
    const db = await installTestUserDb();
    const getDb = (): Promise<UserDb> => Promise.resolve(db);
    expect(await createAppTargetSink({ getDb }).beginDraft!()).toBeUndefined();
    expect(await createAppTargetSink({ getDb, pinnedAppId: 'preview-1' }).beginDraft!()).toBeUndefined();
    expect(await createAppTargetSink({ getDb, initialTargetId: 'pre-minted' }).beginDraft!()).toBeUndefined();
    expect(db.listApps()).toHaveLength(0);
  });

  it('a fresh thread’s first write installs v1 and rings the version fan-out, so an open view re-reads the file', async () => {
    const db = await installTestUserDb();
    const sink = createAppTargetSink({ getDb: () => Promise.resolve(db) });
    const written = await sink.write(V1, 'Counter');
    expect(written.version).toBe(1);
    expect(appVersionRevision(written.id)?.source).toBe('own');
  });
});

describe('one request, one version', () => {
  it('three edits and a rewrite in one turn land as ONE entry in the Versions list', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    edit(draft, '<p id="total">0</p>', '<p id="total">zero</p>');
    edit(draft, 'Counter', 'Tally');
    expect(db.getAppHtml(appId)).toBe(V1); // the file is untouched while the turn runs
    expect(versions(db, appId)).toEqual([1]);

    const bumps = vi.fn();
    const stop = subscribeAppVersionRevisions(bumps);
    const result = await draft.commit();
    stop();

    expect(result).toMatchObject({ status: 'committed', proof: 'boots', artifact: { id: appId, displayName: 'Counter', version: 2 } });
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toBe(draft.html());
    expect(db.getAppHtml(appId)).toContain('add one');
    expect(db.getAppHtml(appId)).toContain('Tally');
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify.mock.calls[0]![0]).toMatchObject({ appId, candidateHtml: draft.html(), baselineHtml: V1 });
    // ONE fan-out bump, as the user's own change.
    expect(bumps).toHaveBeenCalledTimes(1);
    expect(appVersionRevision(appId)?.source).toBe('own');
  });

  it('a turn that applied nothing commits nothing and rehearses nothing', async () => {
    const { db, appId, draft, verify } = await fresh();
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(versions(db, appId)).toEqual([1]);
    expect(verify).not.toHaveBeenCalled();
  });

  it('edits that net to the code already in the file commit nothing', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    edit(draft, 'add one', 'increment');
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(versions(db, appId)).toEqual([1]);
    expect(verify).not.toHaveBeenCalled();
  });

  it('a whole-file write’s title becomes the version’s note, as a direct write’s does', async () => {
    const { db, appId, draft } = await fresh();
    draft.apply(page('<p>rewritten</p>'), { title: 'Tally' });
    await draft.commit();
    expect(db.listAppVersions(appId)[0]).toMatchObject({ version: 2, note: 'Tally' });
  });

  it('a draft commits once: a second commit, or a commit after discard, changes nothing', async () => {
    const { db, appId, draft } = await fresh();
    edit(draft, 'increment', 'add one');
    await draft.commit();
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(versions(db, appId)).toEqual([2, 1]);

    const other = await fresh();
    edit(other.draft, 'increment', 'add one');
    other.draft.discard();
    expect(await other.draft.commit()).toEqual({ status: 'unchanged' });
    expect(versions(other.db, other.appId)).toEqual([1]);
    expect(other.verify).not.toHaveBeenCalled();
  });
});

describe('a hold the model can repair leaves the draft open (slice 6, AC5)', () => {
  const FAILS: UpdateVerdict = { verdict: 'fails', reasons: ['TypeError: x is undefined'], warnings: [], report: '```\nTypeError: x is undefined\n```' };

  it('after a `start-up` hold the turn edits again and commits again: ONE version, holding every edit', async () => {
    let calls = 0;
    const { db, appId, draft, verify } = await fresh(async () => (calls++ === 0 ? FAILS : BOOTS));
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'held', hold: { kind: 'start-up' } });
    expect(versions(db, appId)).toEqual([1]);

    edit(draft, '<p id="total">0</p>', '<p id="total">zero</p>');
    expect(await draft.commit()).toMatchObject({ status: 'committed', artifact: { version: 2 } });
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(db.getAppHtml(appId)).toContain('add one');
    expect(db.getAppHtml(appId)).toContain('zero');
    expect(verify).toHaveBeenCalledTimes(2);
    // …and once it has saved, it is closed like any draft.
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
  });

  it('a static hold reopens it too: a script origin taken out again commits', async () => {
    const { db, appId, draft } = await fresh();
    edit(draft, '</body>', '<script src="https://evil.example/lib.js"></script></body>');
    expect(await draft.commit()).toMatchObject({ status: 'held', hold: { kind: 'script-origin' } });
    draft.apply(draft.html().replace('<script src="https://evil.example/lib.js"></script>', '<p>no script</p>'));
    expect(await draft.commit()).toMatchObject({ status: 'committed' });
    expect(db.getAppHtml(appId)).toContain('<p>no script</p>');
  });

  it('a hold nothing in the code can repair closes it: an app deleted mid-turn takes no further commit', async () => {
    const { db, appId, draft } = await fresh();
    edit(draft, 'increment', 'add one');
    await db.deleteApp(appId);
    expect(await draft.commit()).toMatchObject({ status: 'held', hold: { kind: 'app-deleted' } });
    expect(() => edit(draft, 'add one', 'add two')).toThrow(/closed/);
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(db.getApp(appId)).toBeUndefined();
  });
});

describe('the start-up check decides', () => {
  it('`fails` saves nothing and returns the draft HELD, with the reasons and the fenced report', async () => {
    const { db, appId, draft } = await fresh({
      verdict: 'fails',
      reasons: ['TypeError: x is undefined (line 233)'],
      warnings: [],
      report: '```\nTypeError: x is undefined (line 233)\n```',
    });
    edit(draft, 'increment', 'add one');
    const result = await draft.commit();
    expect(result).toMatchObject({
      status: 'held',
      hold: { kind: 'start-up', reasons: ['TypeError: x is undefined (line 233)'], report: '```\nTypeError: x is undefined (line 233)\n```' },
    });
    if (result.status !== 'held') throw new Error('unreachable');
    expect(result.hold.message).toContain('TypeError: x is undefined (line 233)');
    expect(result.hold.message).toMatch(/not installed/);
    expect(versions(db, appId)).toEqual([1]);
    expect(db.getAppHtml(appId)).toBe(V1);
  });

  it('`unverified` means commit — the check could not judge, so it does not block', async () => {
    const { db, appId, draft } = await fresh({ verdict: 'unverified', cause: 'timed-out', warnings: [] });
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'committed', proof: 'unverified', artifact: { version: 2 } });
    expect(versions(db, appId)).toEqual([2, 1]);
  });

  it('a sink with NO verify seam commits unverified', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const draft = (await createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }).beginDraft!())!;
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'committed', proof: 'unverified' });
  });

  it('a verify seam that throws is `unverified`, never a lost change', async () => {
    const { db, appId, draft } = await fresh(async () => {
      throw new Error('the frame fell over');
    });
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'committed', proof: 'unverified' });
    expect(versions(db, appId)).toEqual([2, 1]);
  });

  it('warnings ride a committed result and never block it', async () => {
    const { draft } = await fresh({ verdict: 'boots', warnings: ['img-src blocked https://x.example/a.png'] });
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'committed', warnings: ['img-src blocked https://x.example/a.png'] });
  });
});

describe('static checks run before the rehearsal', () => {
  it('a candidate that is not a complete document is held and never rehearsed', async () => {
    const { db, appId, draft, verify } = await fresh();
    draft.apply('<!DOCTYPE html>\n<html>\n<head><title>Counter</title></head>\n<body>\n<script>const total = 0;\nfunction render() {');
    const result = await draft.commit();
    expect(result).toMatchObject({ status: 'held', hold: { kind: 'incomplete-document' } });
    expect(verify).not.toHaveBeenCalled();
    expect(versions(db, appId)).toEqual([1]);
  });

  it('…but an app whose CURRENT version is already unclosed is not stranded by that rule', async () => {
    const unclosed = '<!DOCTYPE html>\n<html>\n<body>\n<p id="total">0</p>';
    const { db, appId, draft } = await fresh(BOOTS, unclosed);
    edit(draft, '<p id="total">0</p>', '<p id="total">zero</p>');
    expect(await draft.commit()).toMatchObject({ status: 'committed' });
    expect(versions(db, appId)).toEqual([2, 1]);
  });

  it('a script from an origin outside the CDN allowlist is held by name and never rehearsed', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, '</title>', '</title><script src="https://evil.example/lib.js"></script>');
    const result = await draft.commit();
    expect(result).toMatchObject({ status: 'held', hold: { kind: 'script-origin' } });
    if (result.status !== 'held') throw new Error('unreachable');
    expect(result.hold.message).toContain('https://evil.example');
    expect(verify).not.toHaveBeenCalled();
    expect(versions(db, appId)).toEqual([1]);
  });

  it('an allowlisted CDN passes, in any letter case of the tag and attribute', async () => {
    const { draft } = await fresh();
    edit(draft, '</title>', '</title><SCRIPT SRC="https://cdn.jsdelivr.net/npm/chart.js"></SCRIPT>');
    expect(await draft.commit()).toMatchObject({ status: 'committed' });
  });

  it('an origin the CURRENT version already uses is not a new reason to refuse (relative, like the rehearsal)', async () => {
    const legacy = page('<p id="total">0</p>', '<script src="https://old.example/legacy.js"></script>');
    const { draft } = await fresh(BOOTS, legacy);
    edit(draft, '<p id="total">0</p>', '<p id="total">zero</p><script src="https://old.example/other.js"></script>');
    expect(await draft.commit()).toMatchObject({ status: 'committed' });
  });
});

describe('the commit is saveAppVersion only', () => {
  it('an app deleted mid-turn is refused by name and NEVER re-installed', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    await db.deleteApp(appId);
    const result = await draft.commit();
    expect(result).toMatchObject({ status: 'held', hold: { kind: 'app-deleted' } });
    expect(db.getApp(appId)).toBeUndefined();
    expect(db.listApps()).toHaveLength(0);
    expect(verify).not.toHaveBeenCalled();
  });

  it('an app deleted DURING the rehearsal is refused the same way', async () => {
    let fixture: Fixture | undefined;
    fixture = await fresh(async () => {
      await fixture!.db.deleteApp(fixture!.appId);
      return BOOTS;
    });
    edit(fixture.draft, 'increment', 'add one');
    expect(await fixture.draft.commit()).toMatchObject({ status: 'held', hold: { kind: 'app-deleted' } });
    expect(fixture.db.listApps()).toHaveLength(0);
  });

  it('a save the file refuses is a named hold, not a thrown turn', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const refusing = new Proxy(db, {
      get(target, key, receiver) {
        if (key === 'saveAppVersion') {
          return () => {
            throw new Error('the file is full');
          };
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const draft = (await createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(refusing) }).beginDraft!())!;
    edit(draft, 'increment', 'add one');
    const result = await draft.commit();
    expect(result).toMatchObject({ status: 'held', hold: { kind: 'save-failed' } });
    if (result.status !== 'held') throw new Error('unreachable');
    expect(result.hold.message).toContain('the file is full');
    expect(versions(db, app.appId)).toEqual([1]);
  });
});

describe('a base version that moved', () => {
  it('replays the edit ledger onto the new base, rehearses THAT, and commits both changes', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    // Another writer (the versions panel, a header update) lands v2 while the turn runs.
    const moved = V1.replace('<p id="total">0</p>', '<p id="total">none yet</p>');
    db.saveAppVersion(appId, moved);

    const result = await draft.commit();

    expect(result).toMatchObject({ status: 'committed', artifact: { version: 3 } });
    const html = db.getAppHtml(appId) ?? '';
    expect(html).toContain('add one'); // the turn's edit
    expect(html).toContain('none yet'); // the other writer's change survives
    expect(verify.mock.calls[0]![0]).toMatchObject({ candidateHtml: html, baselineHtml: moved });
  });

  it('is refused by name when the replay no longer fits', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    db.saveAppVersion(appId, V1.replace('increment', 'plus'));
    const result = await draft.commit();
    expect(result).toMatchObject({ status: 'held', hold: { kind: 'base-moved' } });
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(verify).not.toHaveBeenCalled();
  });

  it('is refused when the turn wrote the whole file — a whole-file write cannot be replayed', async () => {
    const { db, appId, draft } = await fresh();
    draft.apply(page('<p>rewritten</p>'));
    edit(draft, 'rewritten', 'rewritten twice');
    db.saveAppVersion(appId, V1.replace('increment', 'plus'));
    expect(await draft.commit()).toMatchObject({ status: 'held', hold: { kind: 'base-moved' } });
    expect(db.getAppHtml(appId)).toContain('plus');
  });

  it('a base that moves DURING the rehearsal is replayed and rehearsed again before anything is saved', async () => {
    let fixture: Fixture | undefined;
    let calls = 0;
    const moved = V1.replace('<p id="total">0</p>', '<p id="total">none yet</p>');
    fixture = await fresh(async () => {
      calls += 1;
      if (calls === 1) fixture!.db.saveAppVersion(fixture!.appId, moved);
      return BOOTS;
    });
    edit(fixture.draft, 'increment', 'add one');
    const result = await fixture.draft.commit();
    expect(result).toMatchObject({ status: 'committed', artifact: { version: 3 } });
    expect(fixture.verify).toHaveBeenCalledTimes(2);
    expect(fixture.verify.mock.calls[1]![0]).toMatchObject({ baselineHtml: moved });
    expect(fixture.db.getAppHtml(fixture.appId)).toContain('none yet');
    expect(fixture.db.getAppHtml(fixture.appId)).toContain('add one');
  });
});

describe('a stopped turn', () => {
  it('an aborted signal is refused by name before anything is rehearsed or saved', async () => {
    const { db, appId, draft, verify } = await fresh();
    edit(draft, 'increment', 'add one');
    const controller = new AbortController();
    controller.abort();
    expect(await draft.commit({ signal: controller.signal })).toMatchObject({ status: 'held', hold: { kind: 'stopped' } });
    expect(verify).not.toHaveBeenCalled();
    expect(versions(db, appId)).toEqual([1]);
  });

  it('a stop that lands DURING the rehearsal saves nothing', async () => {
    const controller = new AbortController();
    const { db, appId, draft } = await fresh(async () => {
      controller.abort();
      return BOOTS;
    });
    edit(draft, 'increment', 'add one');
    expect(await draft.commit({ signal: controller.signal })).toMatchObject({ status: 'held', hold: { kind: 'stopped' } });
    expect(versions(db, appId)).toEqual([1]);
  });
});

describe('the runtime contract follows the commit', () => {
  const contract: RuntimeContract = { overview: 'A counter that counts.' };

  it('a contract staged mid-turn is saved WITH the version — never on the version the turn started from', async () => {
    const { db, appId, draft } = await fresh();
    edit(draft, 'increment', 'add one');
    draft.stageContract(contract);
    expect(db.getRuntimeContract(appId, 1)).toBeUndefined();

    await draft.commit();

    expect(db.getRuntimeContract(appId, 2)).toEqual(contract);
    expect(db.getRuntimeContract(appId, 1)).toBeUndefined();
  });

  it('a held draft saves no contract', async () => {
    const { db, appId, draft } = await fresh({ verdict: 'fails', reasons: ['boom'], warnings: [], report: 'boom' });
    edit(draft, 'increment', 'add one');
    draft.stageContract(contract);
    await draft.commit();
    expect(db.getRuntimeContract(appId)).toBeUndefined();
  });

  it('a turn that staged ONLY a contract writes it on the current version at the commit, with no new version', async () => {
    const { db, appId, draft, verify } = await fresh();
    draft.stageContract(contract);
    expect(db.getRuntimeContract(appId)).toBeUndefined();
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(db.getRuntimeContract(appId, 1)).toEqual(contract);
    expect(versions(db, appId)).toEqual([1]);
    expect(verify).not.toHaveBeenCalled();
  });
});

describe('commits of one app are serialised across sinks (two threads have two sinks)', () => {
  it('the second commit waits for the first, then replays onto the version the first one saved', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const getDb = (): Promise<UserDb> => Promise.resolve(db);
    const order: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: VerifyUpdate = async () => {
      order.push('first:verify');
      await gate;
      order.push('first:verified');
      return BOOTS;
    };
    const quick: VerifyUpdate = async ({ baselineHtml }) => {
      order.push(`second:verify:${baselineHtml.includes('add one') ? 'on-v2' : 'on-v1'}`);
      return BOOTS;
    };
    const first = (await createAppTargetSink({ pinnedAppId: app.appId, getDb, verify: slow }).beginDraft!())!;
    const second = (await createAppTargetSink({ pinnedAppId: app.appId, getDb, verify: quick }).beginDraft!())!;
    edit(first, 'increment', 'add one');
    edit(second, '<p id="total">0</p>', '<p id="total">zero</p>');

    const a = first.commit();
    const b = second.commit();
    await vi.waitFor(() => expect(order).toEqual(['first:verify']));
    await Promise.resolve();
    expect(order).toEqual(['first:verify']); // the second has not started its check
    release!();

    expect(await a).toMatchObject({ status: 'committed', artifact: { version: 2 } });
    expect(await b).toMatchObject({ status: 'committed', artifact: { version: 3 } });
    expect(order).toEqual(['first:verify', 'first:verified', 'second:verify:on-v2']);
    const html = db.getAppHtml(app.appId) ?? '';
    expect(html).toContain('add one');
    expect(html).toContain('zero');
  });

  it('a commit that fails inside does not jam the queue for the next one', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    let broken = false;
    const flaky = new Proxy(db, {
      get(target, key, receiver) {
        if (key === 'getApp' && broken) {
          return () => {
            throw new Error('handle closed');
          };
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const first = (await createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(flaky) }).beginDraft!())!;
    edit(first, 'increment', 'add one');
    broken = true;
    expect(await first.commit()).toMatchObject({ status: 'held', hold: { kind: 'save-failed' } });
    broken = false;

    const next = (await createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }).beginDraft!())!;
    edit(next, '<p id="total">0</p>', '<p id="total">zero</p>');
    expect(await next.commit()).toMatchObject({ status: 'committed', artifact: { version: 2 } });
  });
});

describe('the demo guard holds at the draft too (AC10 is not reopened by AC4)', () => {
  it('forwards the draft seam for a non-demo turn', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const sink = refuseDemoOverwrite(createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }), {
      isDemoTurn: () => false,
      getDb: () => Promise.resolve(db),
    });
    const draft = (await sink.beginDraft!())!;
    edit(draft, 'increment', 'add one');
    expect(await draft.commit()).toMatchObject({ status: 'committed', artifact: { version: 2 } });
  });

  it('a demo turn’s change to an existing app is refused at the draft, by the same sentence, and nothing is saved', async () => {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Counter', html: V1 });
    const onRefused = vi.fn();
    let demo = false;
    const sink = refuseDemoOverwrite(createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db) }), {
      isDemoTurn: () => demo,
      onRefused,
      getDb: () => Promise.resolve(db),
    });
    const draft = (await sink.beginDraft!())!;
    demo = true; // the builder stamps the brain after the draft may already be open
    expect(() => draft.apply(page('<p>demo oracle</p>'))).toThrow(DEMO_OVERWRITE_REFUSAL);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
    expect(versions(db, app.appId)).toEqual([1]);
  });
});
