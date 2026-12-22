// wholeOrWorkspace.test.ts — TASK-20261221-proven-updates AC13, AC14 (wiring), AC19 (slice 11),
// through the direct builder on the scripted mock: per call, from the RESOLVED MODEL's limits, the
// app rides WHOLE in the context — today's request, byte for byte — or the turn works through the
// MAP with `app_read` / `app_search` / `artifact_edit` and no whole-file write. Never a cut file.
//
//  - the small-app fixture: system text and tool list are the bytes sent before this slice;
//  - the boundary, at ±1 character, where the INPUT share binds and where the OUTPUT limit binds;
//  - the local brain with no declared context defaults to the map (its server truncates silently);
//  - history replay follows the model's history share (raised from the fixed 10,000 characters);
//  - a workspace turn reads and edits the DRAFT and commits ONE version;
//  - a direct turn is refused by name only when the head, the map and one window cannot fit.
//
// Slice 11 fix 1 (the conductor's rulings after the first verification):
//  - the choice is made per call from the DRAFT as it stands: a draft that grew past the share (or
//    shrank under it) mid-turn changes how the NEXT call shows the app — never the pre-turn file's size;
//  - the map's room on a known small window counts every message the call replays, to the character;
//  - a limit that is not a number never reaches a share (the builder's half of `contextBudget.test.ts`).

import type { AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { APP_BUILDER_TOOL_NAME, APP_DOC_WRITE_TOOL_NAME, ARTIFACT_EDIT_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME, buildHostSystemPrompt } from '@snugprotocol/knowledge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_HTML_TOO_LARGE_CODE, buildAppTurnContext, renderAppContextBlock } from '../agent/appContext.js';
import { createAppTargetSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { createDirectBuilder, type BuildResult, type BuilderTurn, type DirectBuilderOptions } from '../agent/builder.js';
import { buildAppMap, renderAppMap } from '../agent/appMap.js';
import { contextBudgetFor, workspaceRoomChars, type TurnLimits } from '../agent/contextBudget.js';
import { frameEndLine, frameMarkers, type FrameToken } from '../agent/edits.js';
import { turnLimits } from '../agent/modelLimitsSource.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME, WORKSPACE_CAPS, fillWorkspacePrompt } from '../agent/workspaceTools.js';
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

const HEAD = '<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n<button id="inc">increment</button>\n<p id="total">0</p>\n<script>\n';
const TAIL = '\n</script>\n</body>\n</html>';
/** A line no map, read header or prompt contains: where it shows, the file's own text is in the request. */
const PAD_MARK = 'PADMARK';

/** An app of EXACTLY `chars` characters: a script of small named functions, padded by one comment line. */
function appOfChars(chars: number): string {
  const parts: string[] = [];
  let used = HEAD.length + TAIL.length;
  for (let i = 0; ; i++) {
    const fn = `function step${i}(value) {\n  const next = value + ${i};\n  return next > 0 ? next : 0;\n}\n`;
    if (used + fn.length + 80 > chars) break;
    parts.push(fn);
    used += fn.length;
  }
  const pad = chars - used;
  const lead = `// ${PAD_MARK} `;
  if (pad < lead.length) throw new Error(`appOfChars: ${chars} is too small`);
  const html = `${HEAD}${parts.join('')}${lead}${'p'.repeat(pad - lead.length)}${TAIL}`;
  if (html.length !== chars) throw new Error('appOfChars: wrong length');
  return html;
}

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
  requests: AdapterRequest[];
  /** The turn's own context, as the hook would hand it over. */
  turn: BuilderTurn;
}

interface RunOptions {
  html?: string;
  existing?: boolean;
  builder?: Partial<DirectBuilderOptions>;
  history?: BuilderTurn['history'];
  verdicts?: UpdateVerdict[];
  toolFree?: boolean;
  changeRequested?: boolean;
  /**
   * Runs after the surface has gathered the turn's context and before the turn is sent — the
   * window in which another surface (an update, the versions panel, a second thread) can move
   * the file, so that the turn's draft opens on a file the context block never saw.
   */
  afterGather?: (db: UserDb, appId: string) => void;
}

async function run(script: MockScriptEntry[], options: RunOptions = {}): Promise<Run> {
  const db = await installTestUserDb();
  const app = options.existing === false ? undefined : db.installApp({ displayName: 'Ledger', html: options.html ?? V1 });
  const verdicts = options.verdicts ?? [BOOTS];
  let commits = 0;
  const verify: VerifyUpdate = async () => verdicts[Math.min(commits++, verdicts.length - 1)]!;
  const sink = createAppTargetSink({ ...(app !== undefined ? { pinnedAppId: app.appId } : {}), getDb: () => Promise.resolve(db), verify });
  const appId = await sink.ensureTargetId();
  h.script = script;
  h.requests = [];
  const builder = createDirectBuilder({
    mode: 'byok',
    provider: 'anthropic',
    sink,
    getKey: () => Promise.resolve('sk-test'),
    needsConfirm: () => false,
    model: 'test-model',
    ...options.builder,
  });
  const context = await buildAppTurnContext(db, app?.appId, 'thr-wow', undefined, options.toolFree === true ? { toolFree: true } : {});
  const turn: BuilderTurn = {
    message: 'rename the button',
    ...(context.contextBlock !== undefined ? { contextBlock: context.contextBlock } : {}),
    ...(context.app !== undefined ? { app: context.app } : {}),
    history: options.history ?? [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }],
    ...(options.changeRequested === true ? { changeRequested: true } : {}),
  };
  options.afterGather?.(db, appId);
  const result = await builder.send(turn, {}, new AbortController().signal);
  return { db, appId, result, requests: h.requests as AdapterRequest[], turn };
}

const toolNames = (request: AdapterRequest): string[] => (request.tools ?? []).map((tool) => tool.name);
const versions = (db: UserDb, appId: string): number[] => db.listAppVersions(appId).map((v) => v.version);
const SEPARATOR = '\n\n---\n\n';
const BASE_SYSTEM = buildHostSystemPrompt({ appBuilder: true, artifacts: true, platform: 'web' });
/** The tool results one request carries back, in order. */
function toolResults(request: AdapterRequest): string[] {
  const out: string[] = [];
  for (const message of request.messages) {
    if (message.role !== 'tool') continue;
    out.push(typeof message.content === 'string' ? message.content : JSON.stringify(message.content));
  }
  return out;
}

const isWhole = (request: AdapterRequest): void => {
  expect(toolNames(request)).toContain(ARTIFACT_WRITE_TOOL_NAME);
  expect(toolNames(request)).not.toContain(APP_READ_TOOL_NAME);
  expect(toolNames(request)).not.toContain(APP_SEARCH_TOOL_NAME);
  expect(request.system).toContain(PAD_MARK);
  expect(request.system).not.toContain('<app_map>');
  expect(request.system).toContain('write the ENTIRE updated file via the artifact write tool');
};

const isWorkspace = (request: AdapterRequest): void => {
  expect(toolNames(request)).not.toContain(ARTIFACT_WRITE_TOOL_NAME);
  expect(toolNames(request)).toEqual(expect.arrayContaining([ARTIFACT_EDIT_TOOL_NAME, APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME]));
  expect(request.system).not.toContain(PAD_MARK); // the file's own text is not in the request
  expect(request.system).toContain('<app_map>');
  expect(request.system).not.toContain('write the ENTIRE updated file');
  expect(request.system).not.toContain('```html');
};

beforeEach(() => {
  h.script = [];
  h.requests = [];
});

describe('a small app: the request is the one sent before this slice (AC13)', () => {
  // The golden of these bytes, written on the tree before the change, is `smallAppRequestGolden.test.ts`.
  it('system text and tool list are the stable layers, the separator, and the hook’s own block — nothing of the workspace', async () => {
    const { requests, turn } = await run([{ text: 'It counts clicks.' }]);
    expect(requests).toHaveLength(1);
    const request = requests[0]!;
    expect(request.system).toBe(`${BASE_SYSTEM}${SEPARATOR}${turn.contextBlock!}`);
    expect(turn.contextBlock).toBe(renderAppContextBlock(turn.app!, V1));
    expect(toolNames(request).slice(0, 6)).toEqual([
      APP_BUILDER_TOOL_NAME,
      ARTIFACT_WRITE_TOOL_NAME,
      ARTIFACT_EDIT_TOOL_NAME,
      SCHEMA_APPLY_TOOL_NAME,
      APP_DOC_WRITE_TOOL_NAME,
      RUNTIME_CONTRACT_WRITE_TOOL_NAME,
    ]);
    expect(request.messages).toEqual([{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }, { role: 'user', content: 'rename the button' }]);
  });

  it.each([
    ['a Claude model with a 200K window', { provider: 'anthropic', model: 'claude-haiku-4-5' }],
    ['a Claude model with a 1M window', { provider: 'anthropic', model: 'claude-fable-5-2' }],
    ['an OpenAI model with a 16K output cap', { provider: 'openai', model: 'gpt-4o' }],
    ['a model nobody has limits for', { provider: 'openai', model: 'gpt-next' }],
  ] as const)('%s sends the same system text and the same tools as every other', async (_name, builder) => {
    const baseline = (await run([{ text: 'ok' }])).requests[0]!;
    const { requests } = await run([{ text: 'ok' }], { builder });
    expect(requests[0]!.system).toBe(baseline.system);
    expect(JSON.stringify(requests[0]!.tools)).toBe(JSON.stringify(baseline.tools));
    expect(requests[0]!.messages).toEqual(baseline.messages);
  });
});

describe('the boundary, at ±1 character (AC13)', () => {
  it('where the INPUT share binds (200K window, 64K out): 102,000 characters ride whole; 102,001 are worked on through the map', async () => {
    const limit = contextBudgetFor(turnLimits('anthropic', 'claude-haiku-4-5')).wholeFileChars;
    expect(limit).toBe(102_000);
    const builder = { provider: 'anthropic', model: 'claude-haiku-4-5' } as const;

    const at = await run([{ text: 'ok' }], { html: appOfChars(limit), builder });
    isWhole(at.requests[0]!);
    expect(at.requests[0]!.system).toBe(`${BASE_SYSTEM}${SEPARATOR}${at.turn.contextBlock!}`);

    const over = await run([{ text: 'ok' }], { html: appOfChars(limit + 1), builder });
    isWorkspace(over.requests[0]!);

    const under = await run([{ text: 'ok' }], { html: appOfChars(limit - 1), builder });
    isWhole(under.requests[0]!);
  });

  it('where the OUTPUT limit binds (128K window, 16,384 out): 36,864 characters ride whole; 36,865 do not — a rewrite could not come back', async () => {
    const limit = contextBudgetFor(turnLimits('openai', 'gpt-4o')).wholeFileChars;
    expect(limit).toBe(36_864);
    const builder = { provider: 'openai', model: 'gpt-4o' } as const;
    isWhole((await run([{ text: 'ok' }], { html: appOfChars(limit - 1), builder })).requests[0]!);
    isWhole((await run([{ text: 'ok' }], { html: appOfChars(limit), builder })).requests[0]!);
    isWorkspace((await run([{ text: 'ok' }], { html: appOfChars(limit + 1), builder })).requests[0]!);
  });

  it('RAISED (AC19): on a 1M / 128K model an app of 288,000 characters — twice the old fixed cap — rides whole, and 288,001 is the map', async () => {
    const builder = { provider: 'anthropic', model: 'claude-fable-5-2' } as const;
    isWhole((await run([{ text: 'ok' }], { html: appOfChars(288_000), builder })).requests[0]!);
    isWorkspace((await run([{ text: 'ok' }], { html: appOfChars(288_001), builder })).requests[0]!);
  });

  it('a model nobody has limits for keeps the old line: 140,000 whole, 140,001 the map — never the old refusal', async () => {
    isWhole((await run([{ text: 'ok' }], { html: appOfChars(140_000) })).requests[0]!);
    const over = await run([{ text: 'ok' }], { html: appOfChars(140_001) });
    isWorkspace(over.requests[0]!);
    expect(over.result.ok).toBe(true);
  });
});

describe('two brains are not held to a share', () => {
  it('the DEMO brain is a fixed script that reads nothing it is sent: any size rides whole, with its usual tools — its sink’s refusal stays its answer (AC10)', async () => {
    // byok with the mock provider is the demo brain; the scripted adapter stands in for its script.
    const { requests } = await run([{ text: 'ok' }], { html: appOfChars(200_000), builder: { mode: 'byok', provider: 'mock' } });
    expect(requests).toHaveLength(1);
    isWhole(requests[0]!);
  });

  it('a HOST brain is judged by the host’s own ruler, not by a share: with no ruler on the seat a large app rides whole, as before', async () => {
    const { requests } = await run([{ text: 'A plain answer.' }], { html: appOfChars(200_000), builder: { mode: 'host', provider: 'mock' } });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain(PAD_MARK);
    expect(requests[0]!.system).not.toContain('<app_map>');
  });
});

describe('the local brain with no declared context works through the map (AC13)', () => {
  const local = { mode: 'local', provider: 'mock' } as const;

  it('even a small existing app: the map, read / search / edit, and no whole-file write', async () => {
    const { requests } = await run([{ text: 'ok' }], { builder: local });
    const request = requests[0]!;
    expect(toolNames(request)).not.toContain(ARTIFACT_WRITE_TOOL_NAME);
    expect(toolNames(request)).toEqual(expect.arrayContaining([ARTIFACT_EDIT_TOOL_NAME, APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME]));
    expect(request.system).toContain('<app_map>');
    expect(request.system).not.toContain('<button id="inc">increment</button>');
    // The head still rides: the app's identity and schema are not the file.
    expect(request.system).toContain('## The app you are working on');
    expect(request.system).toContain('Name: Ledger');
  });

  it('a turn that CREATES the app is unchanged: there is no file to map, and the whole-file write is how it is made', async () => {
    const { requests } = await run([{ text: 'ok' }], { builder: local, existing: false });
    expect(toolNames(requests[0]!)).toContain(ARTIFACT_WRITE_TOOL_NAME);
    expect(toolNames(requests[0]!)).not.toContain(APP_READ_TOOL_NAME);
    expect(requests[0]!.system).not.toContain('<app_map>');
  });

  it('with a DECLARED window (slice 13’s seam) a small app rides whole again', async () => {
    const declared: TurnLimits = { kind: 'local', model: 'llama3.2', limits: { inputTokens: 131_072, outputTokens: 16_384, source: 'known' } };
    const { requests } = await run([{ text: 'ok' }], { builder: { ...local, limits: () => declared } });
    expect(toolNames(requests[0]!)).toContain(ARTIFACT_WRITE_TOOL_NAME);
    expect(requests[0]!.system).toContain('<button id="inc">increment</button>');
  });
});

describe('a workspace turn: the map, bounded reads, small edits on the draft, ONE version (AC14 wiring)', () => {
  const builder = { provider: 'openai', model: 'gpt-4o' } as const;
  const big = appOfChars(60_000);

  it('search, read, edit — each sees the draft; the edit says where the lines went; the turn commits once', async () => {
    const script: MockTurn[] = [
      { text: '', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: 'increment' } }] },
      { text: '', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 4, endLine: 6 } }] },
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: '<button id="inc">increment</button>', newString: '<button id="inc">add one</button>\n<hr>' }] } }] },
      { text: '', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: 'add one' } }] },
      { text: 'Renamed the button.' },
    ];
    const { requests, result, db, appId } = await run(script, { html: big, builder });

    expect(requests).toHaveLength(5);
    isWorkspace(requests[0]!);
    // ONE segment: the system text and the tool list do not move between its round trips.
    for (const request of requests) {
      expect(request.system).toBe(requests[0]!.system);
      expect(JSON.stringify(request.tools)).toBe(JSON.stringify(requests[0]!.tools));
    }
    const results = toolResults(requests[4]!);
    expect(results).toHaveLength(4);
    expect(results[0]).toContain('increment');
    expect(results[1]).toMatch(/^\[app code · .*lines 4–6 of \d+\]\n/);
    expect(results[1]).toContain('<button id="inc">increment</button>');
    // The edit landed on the draft, and its result carries the new range and the line shift.
    expect(results[2]).toContain("to this turn's draft");
    expect(results[2]).toContain('The change is at lines 5–6 of the draft; the lines after it moved by +1');
    // A later search sees the draft, not the file.
    expect(results[3]).toContain('add one');
    expect(db.getAppHtml(appId)).toBe(big.replace('<button id="inc">increment</button>', '<button id="inc">add one</button>\n<hr>'));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2, edits: 1 } });
  });

  it('a read is capped by the MODEL’s tool-result share, not a fixed number', async () => {
    const cap = contextBudgetFor(turnLimits('openai', 'gpt-4o')).toolResultChars;
    expect(cap).toBe(24_000);
    const { requests } = await run([{ text: '', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 1 } }] }, { text: 'read it' }], { html: big, builder });
    const [read] = toolResults(requests[1]!);
    expect(read!.length).toBeLessThanOrEqual(cap);
    expect(read!.length).toBeGreaterThan(12_000); // past slice 10's fixed default
    expect(read).toMatch(/⟦continues at line \d+⟧$/);

    // The local default's share is smaller, and the same tool obeys it.
    const localCap = contextBudgetFor(turnLimits('local', 'llama3.2')).toolResultChars;
    const local = await run([{ text: '', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 1 } }] }, { text: 'read it' }], { html: big, builder: { mode: 'local', provider: 'mock', model: 'llama3.2' } });
    expect(toolResults(local.requests[1]!)[0]!.length).toBeLessThanOrEqual(localCap);
  });

  it('the map is rendered within the model’s map share', async () => {
    const { requests } = await run([{ text: 'ok' }], { html: appOfChars(120_000), builder });
    const map = /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(requests[0]!.system)![1]!;
    expect(map.length).toBeGreaterThan(0);
    expect(map.length).toBeLessThanOrEqual(contextBudgetFor(turnLimits('openai', 'gpt-4o')).mapChars);
    expect(map).toContain('script-1');
  });

  it('a model that calls the whole-file write anyway is told the tool does not exist — nothing is written, and the turn says it tried', async () => {
    const { requests, result, db, appId } = await run(
      [{ text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: V1 } }] }, { text: 'I rewrote it.' }],
      { html: big, builder },
    );
    expect(toolResults(requests[1]!)[0]).toMatch(/unknown tool|not available|no such tool/i);
    expect(db.getAppHtml(appId)).toBe(big);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: true } });
  });

  it('a repair round is a fresh call under a map REBUILT FROM THE DRAFT — never the pre-turn file, never the file whole', async () => {
    const script: MockTurn[] = [
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: 'function step0(value) {', newString: 'function renamedStep(value) {' }] } }] },
      { text: 'Renamed it.' },
      { text: 'I cannot see what is wrong.' },
    ];
    const { requests, result } = await run(script, { html: big, builder, verdicts: [FAILS] });
    expect(requests).toHaveLength(3);
    const repair = requests[2]!;
    isWorkspace(repair);
    expect(repair.system).toContain('### Current app code (this turn’s draft — not installed yet)');
    expect(repair.system).toContain('renamedStep');
    expect(repair.system).not.toContain('step0 ');
    expect(requests[0]!.system).toContain('step0');
    expect(JSON.stringify(repair.tools)).toBe(JSON.stringify(requests[0]!.tools));
    expect(repair.messages).toHaveLength(1);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });

  it('the follow-up of a classified change request stays in the same mode', async () => {
    const { requests } = await run([{ text: 'Sure.' }, { text: 'Nothing to change.' }], { html: big, builder, changeRequested: true });
    expect(requests).toHaveLength(2);
    isWorkspace(requests[1]!);
    expect(requests[1]!.system).toBe(requests[0]!.system);
  });
});

// Slice 11 fix 1, ruling 1. The first verification found the code right and this promise unpinned:
// with `appViewFor(app.html.length, …)` — the size of the file the surface gathered BEFORE the turn
// — in place of the draft's, every test passed, and an app that grew past the share mid-turn would
// have been sent whole on its repair round, with the whole-file write offered again. Each test of
// this block fails under that mutation.
describe('the choice is made per call from the DRAFT as it stands — never from the file the turn began with (AC13)', () => {
  const builder = { provider: 'openai', model: 'gpt-4o' } as const; // whole-file share: 36,864 characters (the output limit binds)
  const DRAFT_HEADING = '### Current app code (this turn’s draft — not installed yet)';
  /** What the workspace block says of the text its map was drawn from. */
  const sizeLine = (chars: string): string => `${chars} characters. It is not shown whole; its map is below.`;
  /** The file moves under the turn: installed after the surface's gather, before the draft is opened. */
  const movesTo = (html: string) => (db: UserDb, appId: string): void => void db.saveAppVersion(appId, html, 'an update from elsewhere');

  it('a draft that GREW past the share: the first call was whole; its REPAIR round is a workspace call — the draft’s map, read / search / edit, no whole-file write, none of the draft’s text', async () => {
    expect(contextBudgetFor(turnLimits('openai', 'gpt-4o')).wholeFileChars).toBe(36_864);
    const before = appOfChars(30_000);
    const grown = appOfChars(50_000);
    const script: MockTurn[] = [
      { text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: grown } }] },
      { text: 'done' },
      { text: 'cannot' },
    ];
    const { requests, result, db, appId } = await run(script, { html: before, builder, verdicts: [FAILS] });
    expect(requests).toHaveLength(3);

    // The first call: the file fits, so it is today's request — and it STAYS that request to the
    // end of its conversation, though the draft outgrew the share inside it (one call, one view).
    isWhole(requests[0]!);
    expect(requests[0]!.system).toContain('### Current app code (v1)');
    expect(requests[1]!.system).toBe(requests[0]!.system);
    expect(JSON.stringify(requests[1]!.tools)).toBe(JSON.stringify(requests[0]!.tools));
    expect(toolResults(requests[1]!)[0]).toContain("to this turn's draft");

    // The repair round is a fresh call and chooses again — from the 50,000 characters of the draft.
    const repair = requests[2]!;
    isWorkspace(repair);
    expect(repair.system).toContain(DRAFT_HEADING);
    expect(repair.system).toContain(sizeLine('50,000'));
    expect(repair.system.length).toBeLessThan(grown.length); // the request is smaller than the draft it is about
    expect(repair.messages).toHaveLength(1);

    // Held: nothing was installed.
    expect(db.getAppHtml(appId)).toBe(before);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });

  it('…and each repair round chooses again: a second round, after the first cut the draft back under the share, is sent the draft WHOLE', async () => {
    const before = appOfChars(30_000);
    // What the turn is after — a renamed button — and 20,000 characters it should not have added.
    const renamed = before.replace('<button id="inc">increment</button>', '<button id="inc">add one</button>');
    const lead = '\n// BULK ';
    const bulk = `${lead}${'b'.repeat(20_000 - lead.length)}`;
    const grown = `${renamed.slice(0, -TAIL.length)}${bulk}${TAIL}`;
    expect(grown).toHaveLength(renamed.length + 20_000);
    const script: MockTurn[] = [
      { text: '', toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: grown } }] },
      { text: 'done' },
      // repair round 1 (a workspace call): one small edit removes the bulk
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: bulk, newString: '' }] } }] },
      { text: 'trimmed' },
      // repair round 2
      { text: 'cannot' },
    ];
    const { requests, turn } = await run(script, { html: before, builder, verdicts: [FAILS] });
    expect(requests).toHaveLength(5);
    isWhole(requests[0]!);
    isWorkspace(requests[2]!);
    expect(requests[2]!.system).toContain(sizeLine('49,998'));
    expect(requests[3]!.system).toBe(requests[2]!.system); // one call, one view
    const second = requests[4]!;
    isWhole(second);
    expect(second.system).toBe(`${BASE_SYSTEM}${SEPARATOR}${renderAppContextBlock(turn.app!, renamed, { draft: true })}`);
    expect(second.messages).toHaveLength(1);
  });

  it('a draft that SHRANK under the share: the first call worked through the map; its repair round is sent the draft whole, with the whole-file write', async () => {
    const small = appOfChars(30_000);
    const lead = '\n// BULK ';
    const bulk = `${lead}${'b'.repeat(20_000 - lead.length)}`;
    const big = `${small.slice(0, -TAIL.length)}${bulk}${TAIL}`;
    expect(big).toHaveLength(50_000);
    const script: MockTurn[] = [
      { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: bulk, newString: '' }] } }] },
      { text: 'Trimmed it.' },
      { text: 'cannot' },
    ];
    const { requests, turn, result } = await run(script, { html: big, builder, verdicts: [FAILS] });
    expect(requests).toHaveLength(3);
    isWorkspace(requests[0]!);
    expect(requests[0]!.system).toContain(sizeLine('50,000'));
    expect(requests[1]!.system).toBe(requests[0]!.system);

    const repair = requests[2]!;
    isWhole(repair);
    // The gathered file was `big`; what rides whole is the 30,000-character draft, under the draft's heading.
    expect(turn.app!.html).toBe(big);
    expect(repair.system).toBe(`${BASE_SYSTEM}${SEPARATOR}${renderAppContextBlock(turn.app!, small, { draft: true })}`);
    expect(repair.system).not.toContain('BULK');
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });

  // THE FOLLOW-UP runs only when the act has edited nothing, so its draft is the draft the turn
  // opened. That draft is still not the file the surface gathered when the file moved in between
  // — and it is the draft the model's edits would land on, so it is the draft that is measured.
  it('the FIRST call reads the draft, not the surface’s gather: a file that moved past the share before the draft opened is worked on through the map', async () => {
    const { requests, turn } = await run([{ text: 'ok' }], { html: appOfChars(30_000), builder, afterGather: movesTo(appOfChars(50_000)) });
    expect(turn.app!.html).toHaveLength(30_000); // what the surface gathered, and built the whole block from
    expect(requests).toHaveLength(1);
    isWorkspace(requests[0]!);
    expect(requests[0]!.system).toContain(sizeLine('50,000'));
  });

  it('the FOLLOW-UP of a classified change request chooses from the draft too: it is a workspace call of the draft’s 50,000 characters, not the whole 30,000 the surface gathered', async () => {
    const { requests } = await run([{ text: 'Sure.' }, { text: 'Nothing to change.' }], {
      html: appOfChars(30_000),
      builder,
      changeRequested: true,
      afterGather: movesTo(appOfChars(50_000)),
    });
    expect(requests).toHaveLength(2);
    const followUp = requests[1]!;
    // The follow-up, alone: this assertion does not lean on the first call's.
    isWorkspace(followUp);
    expect(followUp.system).toContain(sizeLine('50,000'));
    expect(followUp.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
    expect(followUp.messages[3]).toEqual({ role: 'assistant', content: 'Sure.' });
  });

  // A BRAIN WITH NO TOOLS chooses per call too (slice 12, AC20): it is judged by its SEAT — a host
  // brain's byte cap, the in-browser model's context window — and where the draft does not fit
  // the seat whole, the call carries the draft's MAP in text. (Before slice 12 such a brain had
  // one choice, whole or refused, at a share of 140,000 characters whatever its seat held; these
  // two rows pinned that, and AC20 changes their truth.)
  const charRuler = (system: string, messages: AdapterRequest['messages']): number => system.length + messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
  const webllm = (max: number): Partial<DirectBuilderOptions> => ({ mode: 'webllm', provider: 'mock', seat: { maxPromptBytes: max, promptBytes: charRuler } });

  it('a brain with no tools: the first call is chosen from the DRAFT — a file that moved past what the seat holds whole is shown as the draft’s map, never the gathered file, never a refusal', async () => {
    const { requests, result, db, appId } = await run([{ text: 'A plain answer.' }], {
      html: appOfChars(8_000),
      builder: webllm(20_000),
      toolFree: true,
      afterGather: movesTo(appOfChars(60_000)),
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain('<app_map>');
    expect(requests[0]!.system).toContain('60,000 characters');
    expect(requests[0]!.system).not.toContain(PAD_MARK);
    expect(requests[0]!.tools ?? []).toHaveLength(0);
    expect(charRuler(requests[0]!.system, requests[0]!.messages)).toBeLessThanOrEqual(20_000);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: false } });
    expect(versions(db, appId)).toEqual([2, 1]); // the update from elsewhere, and nothing of this turn's
  });

  it('…and its LATER call chooses again: a draft that grew past the seat is shown as its map on the one extra call — the draft’s own, not the pre-turn file, not a refusal mid-act', async () => {
    const before = appOfChars(8_000);
    const grown = appOfChars(60_000); // far past what this seat holds whole
    /** A model that follows the frame it was given: the whole document, under the call's own token. */
    const wholeDocument: MockScriptEntry = (request) => {
      const frame = request.system.slice(request.system.lastIndexOf('## Reply frame'));
      const token = /^END (\S+) \d+$/m.exec(frame)![1] as FrameToken;
      const m = frameMarkers(token);
      return { text: [m.documentOpen, grown, m.documentClose, frameEndLine(token, 1)].join('\n') };
    };
    const { requests, result, db, appId } = await run([wholeDocument, { text: 'I cannot see what is wrong.' }], { html: before, builder: webllm(20_000), toolFree: true, verdicts: [FAILS] });
    expect(requests).toHaveLength(2);
    expect(requests[0]!.system).toContain('```html\n' + before + '\n```');
    const extra = requests[1]!;
    expect(extra.tools ?? []).toHaveLength(0);
    expect(extra.system).toContain(DRAFT_HEADING);
    expect(extra.system).toContain('<app_map>');
    expect(extra.system).toContain('60,000 characters');
    expect(extra.system).not.toContain(PAD_MARK);
    expect(charRuler(extra.system, extra.messages)).toBeLessThanOrEqual(20_000);
    expect(db.getAppHtml(appId)).toBe(before);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });
});

describe('history replay follows the model’s history share (AC19)', () => {
  const thread = (count: number): NonNullable<BuilderTurn['history']> =>
    Array.from({ length: count }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), content: `${String(i).padStart(3, '0')}:${'h'.repeat(996)}` }));

  it('a model nobody has limits for replays what it did before: the newest 10,000 characters', async () => {
    const { requests } = await run([{ text: 'ok' }], { history: thread(30) });
    expect(requests[0]!.messages).toHaveLength(11);
    expect(String(requests[0]!.messages[0]!.content).startsWith('020:')).toBe(true);
  });

  it('RAISED: a 200K-window model replays 40,800 characters — all thirty turns here', async () => {
    const { requests } = await run([{ text: 'ok' }], { history: thread(30), builder: { provider: 'anthropic', model: 'claude-haiku-4-5' } });
    expect(requests[0]!.messages).toHaveLength(31);
    expect(String(requests[0]!.messages[0]!.content).startsWith('000:')).toBe(true);
  });

  it('…and the share has a ceiling: a 1M-window model replays 60,000 characters, the newest sixty of seventy turns', async () => {
    const { requests } = await run([{ text: 'ok' }], { history: thread(70), builder: { provider: 'anthropic', model: 'claude-fable-5-2' } });
    expect(requests[0]!.messages).toHaveLength(61);
    expect(String(requests[0]!.messages[0]!.content).startsWith('010:')).toBe(true);
  });

  it('the local default replays less than before — an undeclared window is budgeted small', async () => {
    const { requests } = await run([{ text: 'ok' }], { history: thread(30), builder: { mode: 'local', provider: 'mock' } });
    expect(requests[0]!.messages).toHaveLength(8); // 7,371 characters → seven turns
  });

  it('the thread’s own gather no longer stops at 10,000 characters: `buildAppTurnContext` hands over up to the ceiling', async () => {
    const db = await installTestUserDb();
    for (const [i, message] of thread(70).entries()) db.appendChatMessage('thr-long', i % 2 === 0 ? 'user' : 'assistant', message.content);
    const { history } = await buildAppTurnContext(db, undefined, 'thr-long');
    expect(history).toHaveLength(60);
    expect(history[0]!.content.startsWith('010:')).toBe(true);
  });
});

describe('a direct turn is refused by name only when nothing can be sent that is not a cut file (AC8, AC13)', () => {
  it('a DECLARED window with no room for the head, the map and one window: APP_HTML_TOO_LARGE, zero model calls, nothing changed', async () => {
    const tiny: TurnLimits = { kind: 'local', model: 'tiny', limits: { inputTokens: 6_000, outputTokens: 2_000, source: 'known' } };
    const { requests, result, db, appId } = await run([{ text: 'never' }], { html: appOfChars(60_000), builder: { mode: 'local', provider: 'mock', limits: () => tiny } });
    expect(requests).toHaveLength(0);
    expect(result).toMatchObject({
      ok: false,
      code: APP_HTML_TOO_LARGE_CODE,
      retryable: false,
      stopReason: 'not-run',
      outcome: { status: 'unchanged', reason: 'refused', attempted: false },
    });
    expect(result.ok === false && result.message).toMatch(/context window/);
    expect(result.ok === false && result.message).not.toMatch(/sk-|key/i);
    expect(versions(db, appId)).toEqual([1]);
    // The draft was let go: a later turn can open one.
    expect(db.getAppHtml(appId)).toHaveLength(60_000);
  });

  it('the same window with room is NOT refused: the turn works through the map', async () => {
    const roomy: TurnLimits = { kind: 'local', model: 'roomy', limits: { inputTokens: 24_000, outputTokens: 4_000, source: 'known' } };
    const { requests, result } = await run([{ text: 'ok' }], { html: appOfChars(60_000), builder: { mode: 'local', provider: 'mock', limits: () => roomy } });
    expect(requests).toHaveLength(1);
    isWorkspace(requests[0]!);
    expect(result.ok).toBe(true);
  });

  it('an ASSUMED window never refuses: the undeclared local brain is sent the map whatever the estimate says', async () => {
    const { requests } = await run([{ text: 'ok' }], { html: appOfChars(900_000), builder: { mode: 'local', provider: 'mock' } });
    expect(requests).toHaveLength(1);
    isWorkspace(requests[0]!);
  });

  // Slice 12 (AC20) changes this row's truth. It read "a brain with no tools cannot work through a
  // map: over the whole-file share it is refused by name, at the share it rides whole" — at 140,000
  // characters, whatever the brain's seat could hold. Such a brain now works through the map in
  // TEXT, and its boundary is its seat's, to the unit.
  it('a brain with no tools is judged by its seat: what fits rides whole, one unit over is sent the map in text, and it is refused by name only when the map and one window cannot fit', async () => {
    const ruler = (system: string, messages: AdapterRequest['messages']): number => system.length + messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
    const webllm = (max: number): Partial<DirectBuilderOptions> => ({ mode: 'webllm', provider: 'mock', seat: { maxPromptBytes: max, promptBytes: ruler } });
    const html = appOfChars(60_000);
    const roomy = await run([{ text: 'A plain answer.' }], { html, builder: webllm(200_000), toolFree: true, history: [] });
    expect(roomy.requests).toHaveLength(1);
    expect(roomy.requests[0]!.system).toContain(PAD_MARK);
    const whole = ruler(roomy.requests[0]!.system, roomy.requests[0]!.messages);

    const at = await run([{ text: 'A plain answer.' }], { html, builder: webllm(whole), toolFree: true, history: [] });
    expect(at.requests).toHaveLength(1);
    expect(at.requests[0]!.system).toContain(PAD_MARK);
    expect(at.requests[0]!.system).not.toContain('<app_map>');

    const over = await run([{ text: 'A plain answer.' }], { html, builder: webllm(whole - 1), toolFree: true, history: [] });
    expect(over.requests).toHaveLength(1);
    expect(over.requests[0]!.system).toContain('<app_map>');
    expect(over.requests[0]!.system).not.toContain(PAD_MARK);
    expect(ruler(over.requests[0]!.system, over.requests[0]!.messages)).toBeLessThanOrEqual(whole - 1);

    const none = await run([{ text: 'never' }], { html, builder: webllm(4_500), toolFree: true, history: [] });
    expect(none.requests).toHaveLength(0);
    expect(none.result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(none.result.ok === false && none.result.message).toMatch(/60,000 characters/);
    expect(versions(none.db, none.appId)).toEqual([1]);
  });

  // Slice 11 fix 1, ruling 3 — through the builder. Before it, a declared window that was not a
  // number gave shares that were not numbers, and every turn on an existing app was refused.
  it('a declared limit that is not a number is not a limit: the local brain is budgeted as undeclared — sent the map, never refused', async () => {
    const typed: TurnLimits = { kind: 'local', model: 'typed', limits: { inputTokens: Number.NaN, outputTokens: -1, source: 'known' } };
    const { requests, result } = await run([{ text: 'ok' }], { builder: { mode: 'local', provider: 'mock', limits: () => typed } });
    expect(requests).toHaveLength(1);
    expect(toolNames(requests[0]!)).toEqual(expect.arrayContaining([ARTIFACT_EDIT_TOOL_NAME, APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME]));
    expect(requests[0]!.system).toContain('<app_map>');
    expect(result.ok).toBe(true);

    const zero: TurnLimits = { kind: 'openai', model: 'typed', limits: { inputTokens: 0, outputTokens: Number.POSITIVE_INFINITY, source: 'known' } };
    const keyed = await run([{ text: 'ok' }], { html: appOfChars(140_000), builder: { provider: 'openai', limits: () => zero } });
    expect(keyed.requests).toHaveLength(1);
    isWhole(keyed.requests[0]!); // the pre-task line, 140,000 — not a window of nothing
  });
});

// Slice 11 fix 1, ruling 2. The room check set aside the system text, the tool definitions, the
// app's head, one read window and the call's last message — and not the messages replayed before
// it, so on a KNOWN small window a workspace request could pass the window by the history share.
describe('the map’s room counts every message the call replays, to the character (AC13)', () => {
  const html = appOfChars(60_000);
  const local = { mode: 'local', provider: 'mock' } as const;
  const OUTPUT = 1_000;
  const map = buildAppMap(html);
  /** The smallest room in which this app's map renders at all: one character less and nothing can be sent. */
  const smallestMapChars = ((): number => {
    for (let chars = 1; ; chars++) if (renderAppMap(map, chars) !== '') return chars;
  })();
  const mapOf = (request: AdapterRequest): string => /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(request.system)![1]!;
  /** A thread of exactly `chars` characters in two turns. */
  const thread = (chars: number): NonNullable<BuilderTurn['history']> => [
    { role: 'user', content: 'q'.repeat(Math.floor(chars / 2)) },
    { role: 'assistant', content: 'a'.repeat(chars - Math.floor(chars / 2)) },
  ];

  /**
   * A DECLARED window in which, with nothing replayed, the map's room is the smallest map plus
   * `spare` characters (to the token: up to two characters more). Answers the window and that
   * exact surplus — the number of replayed characters at which the room is exactly the smallest map.
   */
  async function declaredWindow(spare: number): Promise<{ declared: TurnLimits; surplus: number; historyShare: number }> {
    // What a workspace request of this app holds besides its map and its messages, measured on one that was sent.
    const roomy: TurnLimits = { kind: 'local', model: 'roomy', limits: { inputTokens: 24_000, outputTokens: 4_000, source: 'known' } };
    const probe = await run([{ text: 'ok' }], { html, history: [], builder: { ...local, limits: () => roomy } });
    isWorkspace(probe.requests[0]!);
    // Slice 14 (Decisions, "Slices 13 and 14", item 3): the workspace block's OWN words — the
    // separator before it, its heading, the size line, the instructions around the map — are
    // part of what the request holds, and are counted; before, they came out of the reply's
    // reserve. Measured on the request that was sent: its system text less the layers, the
    // app's head and the map itself.
    const blockWords = probe.requests[0]!.system.length - BASE_SYSTEM.length - probe.turn.app!.head.length - mapOf(probe.requests[0]!).length;
    const fixedChars = BASE_SYSTEM.length + JSON.stringify(probe.requests[0]!.tools).length + probe.turn.app!.head.length + blockWords + probe.turn.message.length;
    const windowChars = WORKSPACE_CAPS.minResultChars;
    const usableTokens = Math.ceil((fixedChars + windowChars + smallestMapChars + spare) / 3);
    const declared: TurnLimits = { kind: 'local', model: 'declared', limits: { inputTokens: usableTokens + OUTPUT, outputTokens: OUTPUT, source: 'known' } };
    const budget = contextBudgetFor(declared);
    expect(budget.window).toBe('known');
    expect(budget.inputTokens).toBe(usableTokens);
    const surplus = workspaceRoomChars(budget, { fixedChars, windowChars })! - smallestMapChars;
    expect(surplus).toBeGreaterThanOrEqual(spare);
    expect(surplus).toBeLessThanOrEqual(spare + 2);
    expect(budget.mapChars).toBeGreaterThan(smallestMapChars); // the map's own share is not what binds here
    return { declared, surplus, historyShare: budget.historyChars };
  }

  it('the FIRST call: with exactly as much history as leaves the smallest map its room the turn is sent; one character more and it is refused by name', async () => {
    const { declared, surplus, historyShare } = await declaredWindow(1_000);
    // Both threads are inside the history share, so each is replayed whole: the share is not what decides.
    expect(surplus + 1).toBeLessThanOrEqual(historyShare);
    const builder = { ...local, limits: () => declared };

    const at = await run([{ text: 'ok' }], { html, history: thread(surplus), builder });
    expect(at.requests).toHaveLength(1);
    isWorkspace(at.requests[0]!);
    expect(at.requests[0]!.messages).toHaveLength(3);
    // The room was exactly the smallest map: that is the map that was sent.
    expect(mapOf(at.requests[0]!)).toBe(renderAppMap(map, smallestMapChars));
    expect(mapOf(at.requests[0]!)).toHaveLength(smallestMapChars);

    const under = await run([{ text: 'ok' }], { html, history: thread(surplus - 1), builder });
    expect(under.requests).toHaveLength(1);

    const over = await run([{ text: 'never' }], { html, history: thread(surplus + 1), builder });
    expect(over.requests).toHaveLength(0);
    expect(over.result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(over.result.ok === false && over.result.message).toMatch(/context window/);
    expect(versions(over.db, over.appId)).toEqual([1]);
  });

  it('with no history the same window has room to spare: what is replayed is what took it', async () => {
    const { declared } = await declaredWindow(1_000);
    const { requests } = await run([{ text: 'ok' }], { html, history: [], builder: { ...local, limits: () => declared } });
    expect(requests).toHaveLength(1);
    expect(mapOf(requests[0]!).length).toBeGreaterThan(smallestMapChars);
  });

  it('a LATER call counts its own messages: the follow-up replays the request and the model’s reply as well, and is not sent once they take the map’s room', async () => {
    const note = fillWorkspacePrompt('builder-follow-up', { lastError: '' }).trim();
    const { declared, surplus } = await declaredWindow(note.length + 500);
    const builder = { ...local, limits: () => declared };
    // The follow-up's last message is the note; before it ride the user's request (counted in the
    // first call as its last message) and the model's reply. With no thread history, the reply may
    // be `surplus − note` characters long, and not one more.
    const reply = surplus - note.length;
    expect(reply).toBeGreaterThanOrEqual(500);

    const at = await run([{ text: 's'.repeat(reply) }, { text: 'Nothing to change.' }], { html, history: [], builder, changeRequested: true });
    expect(at.requests).toHaveLength(2);
    isWorkspace(at.requests[1]!);
    expect(at.requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(mapOf(at.requests[1]!)).toHaveLength(smallestMapChars);

    const over = await run([{ text: 's'.repeat(reply + 1) }, { text: 'never asked' }], { html, history: [], builder, changeRequested: true });
    expect(over.requests).toHaveLength(1); // the first call had room; the follow-up had none and was not sent
    expect(over.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: true } });
  });

  // Slice 14 (Decisions, "Slices 13 and 14", item 2). A repair round and a handoff open a FRESH
  // conversation whose one message is a note that carries the thread's history in its text. The
  // room check is told that message and NO replayed ones: counting the thread again (the
  // verifier's unpinned mutation — a repair passing the history as replayed) would take the map's
  // room on a declared window, and the round would not be sent. Pinned to the character.
  const bumpEdit: MockTurn = { text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: 'const next = value + 3;', newString: 'const next = value - 3;' }] } }] };
  const FRESH = {
    /** A draft the start-up check holds: request 2 is the repair round. */
    repair: { script: [bumpEdit, { text: 'Renamed.' }, { text: 'Cannot fix.' }] as MockScriptEntry[], verdicts: [FAILS], at: 2 },
    /** A reply the output cap cut after its edit ran: request 1 is the handoff. */
    handoff: { script: [{ ...bumpEdit, truncated: {} }, { text: 'Done.' }] as MockScriptEntry[], verdicts: [BOOTS], at: 1 },
  } as const;

  /**
   * A DECLARED window in which the fresh conversation's map has exactly the smallest map's room
   * when the thread is `surplus` characters long. Measured on a fresh request that was sent, with
   * a thread of 100 characters: everything it held but its map, less those 100.
   */
  async function freshWindow(kind: keyof typeof FRESH, spare: number): Promise<{ declared: TurnLimits; surplus: number; historyShare: number }> {
    const roomy: TurnLimits = { kind: 'local', model: 'roomy', limits: { inputTokens: 24_000, outputTokens: 4_000, source: 'known' } };
    const { script, verdicts, at } = FRESH[kind];
    const probe = await run([...script], { html, history: thread(100), verdicts: [...verdicts], builder: { ...local, limits: () => roomy } });
    const fresh = probe.requests[at]!;
    isWorkspace(fresh);
    expect(fresh.messages).toHaveLength(1);
    const note = String(fresh.messages[0]!.content);
    expect(note).toContain(`User: ${'q'.repeat(50)}\n\nAssistant: ${'a'.repeat(50)}`);
    const fixedChars = fresh.system.length - mapOf(fresh).length + JSON.stringify(fresh.tools).length + note.length - 100;
    const windowChars = WORKSPACE_CAPS.minResultChars;
    const usableTokens = Math.ceil((fixedChars + windowChars + smallestMapChars + spare) / 3);
    const declared: TurnLimits = { kind: 'local', model: 'declared', limits: { inputTokens: usableTokens + OUTPUT, outputTokens: OUTPUT, source: 'known' } };
    const budget = contextBudgetFor(declared);
    expect(budget.inputTokens).toBe(usableTokens);
    const surplus = usableTokens * 3 - fixedChars - windowChars - smallestMapChars;
    expect(surplus).toBeGreaterThanOrEqual(spare);
    expect(surplus).toBeLessThanOrEqual(spare + 2);
    return { declared, surplus, historyShare: budget.historyChars };
  }

  it.each(['repair', 'handoff'] as const)('a fresh conversation seeded with a note (%s) counts the thread ONCE — in the note — and replays nothing: with exactly the history that leaves the smallest map its room it is sent; one character more and it is not', async (kind) => {
    const { declared, surplus, historyShare } = await freshWindow(kind, 1_000);
    expect(surplus + 1).toBeLessThanOrEqual(historyShare); // the thread is replayed whole either way
    const { script, verdicts, at } = FRESH[kind];
    const builder = { ...local, limits: () => declared };

    const fits = await run([...script], { html, history: thread(surplus), verdicts: [...verdicts], builder });
    expect(fits.requests).toHaveLength(at + 1);
    const fresh = fits.requests[at]!;
    isWorkspace(fresh);
    expect(fresh.messages).toHaveLength(1);
    expect(String(fresh.messages[0]!.content)).toContain('q'.repeat(Math.floor(surplus / 2)));
    expect(mapOf(fresh)).toHaveLength(smallestMapChars); // the room was exactly the smallest map

    const over = await run([...script], { html, history: thread(surplus + 1), verdicts: [...verdicts], builder });
    expect(over.requests).toHaveLength(at); // no room: the fresh conversation was not opened
    expect(over.result.outcome).toMatchObject(kind === 'repair' ? { status: 'unchanged', reason: 'held' } : { status: 'changed', stoppedEarly: 'cut-off' });
  });
});

// Slice 12, item 9 of its Decisions list (given by slice 13's rulings, because slice 12 holds
// `builder.ts`). Before it an app small enough for the whole-file SHARE was sent whole even when
// the request could not fit a small declared window — only the map's path checked for room — and
// the refusal such a window did get told the person to choose another model, when the window is a
// number they typed in Settings.
describe('whole mode on a KNOWN window has the room check the map has (slice 12, item 9)', () => {
  const local = { mode: 'local', provider: 'mock' } as const;
  const OUTPUT = 4_000;
  const html = appOfChars(6_000);
  const sizeOf = (request: AdapterRequest): number =>
    request.system.length + JSON.stringify(request.tools).length + request.messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content).length), 0);
  const thread = (chars: number): NonNullable<BuilderTurn['history']> => [
    { role: 'user', content: 'q'.repeat(Math.floor(chars / 2)) },
    { role: 'assistant', content: 'a'.repeat(chars - Math.floor(chars / 2)) },
  ];

  /** A declared window whose usable characters are what a WHOLE request of this app holds with no history, plus `surplus`. */
  async function declaredFor(spare: number): Promise<{ declared: TurnLimits; surplus: number }> {
    const roomy: TurnLimits = { kind: 'local', model: 'roomy', limits: { inputTokens: 64_000, outputTokens: OUTPUT, source: 'known' } };
    const probe = await run([{ text: 'ok' }], { html, history: [], builder: { ...local, limits: () => roomy } });
    isWhole(probe.requests[0]!);
    const fixed = sizeOf(probe.requests[0]!);
    const usableTokens = Math.ceil((fixed + spare) / 3);
    const declared: TurnLimits = { kind: 'local', model: 'declared', limits: { inputTokens: usableTokens + OUTPUT, outputTokens: OUTPUT, source: 'known' } };
    const budget = contextBudgetFor(declared);
    expect(budget.inputTokens).toBe(usableTokens);
    expect(budget.wholeFileChars).toBeGreaterThanOrEqual(html.length); // the SHARE would let it ride whole
    return { declared, surplus: usableTokens * 3 - fixed };
  }

  it('at the room it rides whole; one replayed character over, the same app is worked on through its map instead — never sent past the window', async () => {
    const { declared, surplus } = await declaredFor(600);
    expect(surplus + 1).toBeLessThanOrEqual(contextBudgetFor(declared).historyChars); // the history share is not what decides
    const builder = { ...local, limits: () => declared };

    const at = await run([{ text: 'ok' }], { html, history: thread(surplus), builder });
    expect(at.requests).toHaveLength(1);
    isWhole(at.requests[0]!);
    expect(sizeOf(at.requests[0]!)).toBe(contextBudgetFor(declared).inputTokens! * 3);

    const over = await run([{ text: 'ok' }], { html, history: thread(surplus + 1), builder });
    expect(over.requests).toHaveLength(1);
    isWorkspace(over.requests[0]!);
    expect(over.requests[0]!.system).not.toContain(PAD_MARK);
    expect(sizeOf(over.requests[0]!)).toBeLessThanOrEqual(contextBudgetFor(declared).inputTokens! * 3);
  });

  it('a declared window too small for anything is refused by name before any call — and the refusal says the window is a number typed in Settings', async () => {
    const declared: TurnLimits = { kind: 'local', model: 'tiny', limits: { inputTokens: 8_192, outputTokens: 2_048, source: 'known' } };
    const small = appOfChars(900);
    expect(contextBudgetFor(declared).wholeFileChars).toBeGreaterThanOrEqual(small.length);
    const { requests, result, db, appId } = await run([{ text: 'never' }], { html: small, history: [], builder: { ...local, limits: () => declared } });
    expect(requests).toHaveLength(0);
    expect(result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(result.ok === false && result.message).toMatch(/context window/);
    expect(result.ok === false && result.message).toMatch(/Settings/);
    expect(result.ok === false && result.message).not.toMatch(/Choose a model/);
    expect(versions(db, appId)).toEqual([1]);
  });

  it('a window the PROVIDER states keeps its own advice: nothing in Settings would change it', async () => {
    const listed: TurnLimits = { kind: 'anthropic', model: 'claude-small', limits: { inputTokens: 8_192, outputTokens: 2_048, source: 'known' } };
    const { requests, result } = await run([{ text: 'never' }], { html: appOfChars(900), history: [], builder: { limits: () => listed } });
    expect(requests).toHaveLength(0);
    expect(result.ok === false && result.message).toMatch(/Choose a model with a larger context window/);
    expect(result.ok === false && result.message).not.toMatch(/Settings/);
  });

  it('a window nobody stated is never refused on an estimate: the small app rides whole, as before', async () => {
    const { requests } = await run([{ text: 'ok' }], { html: appOfChars(900), history: [] });
    expect(requests).toHaveLength(1);
    isWhole(requests[0]!);
  });
});
