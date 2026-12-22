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

import type { AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { APP_BUILDER_TOOL_NAME, APP_DOC_WRITE_TOOL_NAME, ARTIFACT_EDIT_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME, buildHostSystemPrompt } from '@snugprotocol/knowledge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_HTML_TOO_LARGE_CODE, buildAppTurnContext, renderAppContextBlock } from '../agent/appContext.js';
import { createAppTargetSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { createDirectBuilder, type BuildResult, type BuilderTurn, type DirectBuilderOptions } from '../agent/builder.js';
import { contextBudgetFor, type TurnLimits } from '../agent/contextBudget.js';
import { turnLimits } from '../agent/modelLimitsSource.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME } from '../agent/workspaceTools.js';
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

  it('a brain with no tools cannot work through a map: over the whole-file share it is refused by name, at the share it rides whole', async () => {
    const webllm = { mode: 'webllm', provider: 'mock' } as const;
    const at = await run([{ text: 'A plain answer.' }], { html: appOfChars(140_000), builder: webllm, toolFree: true });
    expect(at.requests).toHaveLength(1);
    expect(at.requests[0]!.system).toContain(PAD_MARK);

    const over = await run([{ text: 'never' }], { html: appOfChars(140_001), builder: webllm, toolFree: true });
    expect(over.requests).toHaveLength(0);
    expect(over.result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(over.result.ok === false && over.result.message).toMatch(/140,001 characters/);
    expect(versions(over.db, over.appId)).toEqual([1]);
  });
});
