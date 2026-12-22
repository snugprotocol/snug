// textWorkspaceBuilder.test.ts — TASK-20261221-proven-updates AC20 (slice 12), through the direct
// builder: a brain WITHOUT tools (the in-browser model; a host's own brain) changes an app too
// large to be sent whole. Its per-turn block carries the app's MAP and the read-request grammar;
// it answers with read requests; the host answers each with bounded windows of the DRAFT and
// REBUILDS the call — the request, the map, the windows so far — and when the model has what it
// needs it answers with framed edit blocks, applied to the full draft. At most FOUR model calls
// per user act, the repair call included; every call measured on the seat's own ruler; ZERO calls
// when even the map plus one window cannot fit.
//
// The scripted brain FOLLOWS THE PROMPT'S OWN RULES: it finds the token on the Reply frame it was
// sent, the rounds on the sentence that states them, the names in the map and the code in the
// `<code_read>` block — nothing is told to it out of band. No key, no network.

import type { AdapterMessage, AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { buildHostSystemPrompt } from '@snugprotocol/knowledge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_HTML_TOO_LARGE_CODE, buildAppTurnContext } from '../agent/appContext.js';
import { createAppTargetSink, type UpdateVerdict, type VerifyUpdate } from '../agent/artifactSink.js';
import { createDirectBuilder, type ArtifactEvent, type BuildResult, type BuilderTurn } from '../agent/builder.js';
import { frameEndLine, frameMarkers, type FrameToken } from '../agent/edits.js';
import { webllmSeat, type HostBudget } from '../agent/promptBudget.js';
import { createActAllowance, type ActAllowance } from '../agent/turnHarness.js';
import { noticeForOutcome } from '../agent/turnOutcome.js';
import { WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';
import { TEXT_WORKSPACE } from '../agent/workspaceText.js';
import { READ_REQUEST_FENCE, readApp } from '../agent/workspaceTools.js';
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

const FENCE = '```';
const SEPARATOR = '\n\n---\n\n';
/** The tool-free brain's system layers: byte for byte what they were before this slice. */
const LAYERS = `${buildHostSystemPrompt({ appBuilder: true, artifacts: false, platform: 'web', knowledge: 'none' })}${SEPARATOR}${WEBLLM_BUILD_SUFFIX}`;
const PAD_MARK = 'PADMARK';
const HEAD = '<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n<button id="inc">increment</button>\n<p id="total">0</p>\n<script>\n';
const TAIL = '\n</script>\n</body>\n</html>';

/** An app of about `chars` characters: a script of small named functions and one marked comment line. */
function appOf(chars: number, extra = ''): string {
  const parts: string[] = [];
  let used = HEAD.length + TAIL.length + extra.length + 20;
  for (let i = 0; used < chars; i++) {
    const fn = `function step${i}(value) {\n  const next = value + ${i};\n  return next > 0 ? next : 0;\n}\n`;
    parts.push(fn);
    used += fn.length;
  }
  return `${HEAD}${parts.join('')}${extra}// ${PAD_MARK}${TAIL}`;
}

const BIG = appOf(60_000);
const BOOTS: UpdateVerdict = { verdict: 'boots', warnings: [] };
const FAILS: UpdateVerdict = {
  verdict: 'fails',
  reasons: ['Uncaught TypeError: x is undefined (line 12)'],
  warnings: [],
  report: 'The start-up check ran the new version and the app reported the lines below.\n```\nerror: Uncaught TypeError: x is undefined (line 12)\n```',
};

/** A ruler in characters, and a seat of `max` of them: what is measured is exactly what is sent. */
const ruler = (system: string, messages: AdapterMessage[]): number => system.length + messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
const seatOf = (max: number): HostBudget => ({ maxPromptBytes: max, promptBytes: ruler });
/** Room for the layers, a map and a few windows — and far too little for BIG whole. */
const SEAT = 20_000;

// ── what the brain reads from the request it was sent ─────────────────────────────────────────

const frameOf = (request: AdapterRequest): string => request.system.slice(request.system.lastIndexOf('## Reply frame'));
function tokenOf(request: AdapterRequest): FrameToken {
  const found = /^END (\S+) \d+$/m.exec(frameOf(request));
  if (found === null) throw new Error('the request carries no Reply frame');
  return found[1] as FrameToken;
}
const roundsLeft = (request: AdapterRequest): number => Number(/Rounds left in\s+this turn: (\d+) /.exec(request.system)?.[1] ?? Number.NaN);
const codeRead = (request: AdapterRequest): string => /<code_read>\n([\s\S]*)\n<\/code_read>/.exec(request.system)?.[1] ?? '';
const mapOf = (request: AdapterRequest): string => /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(request.system)?.[1] ?? '';
const lastUserText = (request: AdapterRequest): string => String(request.messages[request.messages.length - 1]!.content);
const isTextWorkspace = (request: AdapterRequest): boolean => request.system.includes('<app_map>') && request.system.includes(`${FENCE}${READ_REQUEST_FENCE}`);
/** What the host found, as the one extra call of an act is told it: the text of its last message's `<last_error>` block. */
const lastError = (request: AdapterRequest): string => /<last_error>\n([\s\S]*)\n<\/last_error>/.exec(lastUserText(request))?.[1] ?? '';
/** The prompt’s own example block, exactly as the request that was sent shows it. */
const exampleOf = (request: AdapterRequest): string => {
  const found = new RegExp(`${FENCE}${READ_REQUEST_FENCE}\\n[\\s\\S]*?\\n${FENCE}`).exec(request.system);
  if (found === null) throw new Error('the request shows no example block');
  return found[0];
};

/**
 * THE HOST'S WORDS FOR A PARROTED EXAMPLE (slice 12 fix 2, ruling 1), word for word: what the block
 * was, how to ask, or to send the change. They are code, not a prompt of the store — pinned here.
 */
const EXAMPLE_REMINDER =
  'The read block in your earlier reply was the instructions’ own example, so it was not answered and used no round. If a round is left, ask in your own block, by a name the app’s map shows or by line numbers; otherwise send the change now.';
/** …and what joins it to the frame’s own words, where the same reply was also read as sending a change. It claims nothing itself. */
const ALSO_FOUND = 'Also found in the same reply:';

/** A reply that asks to see parts of the app, in the grammar the prompt taught. */
const asks = (...lines: string[]): MockTurn => ({ text: ['Let me look first.', `${FENCE}${READ_REQUEST_FENCE}`, ...lines, FENCE].join('\n') });
/** A reply that makes the change in the frame the request gave. */
const editText = (request: AdapterRequest, edits: [string, string][], count = edits.length): string => {
  const token = tokenOf(request);
  const m = frameMarkers(token);
  return ['Here is the change.', ...edits.flatMap(([find, put]) => [m.search, find, m.divider, put, m.replace]), frameEndLine(token, count)].join('\n');
};
const edits = (list: [string, string][], more: Partial<MockTurn> = {}): MockScriptEntry => (request) => ({ text: editText(request, list), ...more });

/**
 * THE RULE-FOLLOWING BRAIN: while the prompt says rounds are left and it has not seen the code it
 * needs, it asks; once the `<code_read>` block shows the line, it edits it — copying the text the
 * edit looks for from what it was shown.
 */
const follower = (need: string, put: string, ask: string): MockScriptEntry => (request) => {
  if (!isTextWorkspace(request)) return { text: editText(request, [[need, put]]) };
  if (codeRead(request).includes(need)) return { text: editText(request, [[need, put]]) };
  if (roundsLeft(request) > 0) return asks(ask);
  return { text: 'I could not see that part of the app.' };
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
  html?: string;
  seat?: HostBudget | 'own';
  verdicts?: UpdateVerdict[];
  message?: string;
  history?: BuilderTurn['history'];
  /** The act's allowance, when this turn is not the act's first (a surface that sends two turns for one user act). */
  allowance?: ActAllowance;
}

async function run(script: MockScriptEntry[], options: RunOptions = {}): Promise<Run> {
  const db = await installTestUserDb();
  const app = db.installApp({ displayName: 'Ledger', html: options.html ?? BIG });
  const verdicts = options.verdicts ?? [BOOTS];
  let commits = 0;
  const verify = vi.fn<VerifyUpdate>(async () => verdicts[Math.min(commits++, verdicts.length - 1)]!);
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify });
  h.script = script;
  h.requests = [];
  h.minted = [];
  const seat = options.seat ?? seatOf(SEAT);
  const builder = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => false, ...(seat !== 'own' ? { seat } : {}) });
  const context = await buildAppTurnContext(db, app.appId, 'thr-text-workspace', undefined, { toolFree: true });
  const turn: BuilderTurn = {
    message: options.message ?? 'make step3 add two',
    contextBlock: context.contextBlock!,
    app: context.app!,
    history: options.history ?? [{ role: 'user', content: 'earlier question HISTORYMARK' }, { role: 'assistant', content: 'earlier answer' }],
    ...(options.allowance !== undefined ? { allowance: options.allowance } : {}),
  };
  const artifacts: ArtifactEvent[] = [];
  const activities: string[] = [];
  const result = await builder.send(turn, { onArtifact: (a) => artifacts.push(a), onActivity: (label) => activities.push(label) }, new AbortController().signal);
  return { db, appId: app.appId, result, artifacts, activities, verify, requests: h.requests as AdapterRequest[] };
}

const versions = (db: UserDb, appId: string): number[] => db.listAppVersions(appId).map((v) => v.version);
const NEED = '  const next = value + 3;';
const PUT = '  const next = value + 2;';

beforeEach(() => {
  h.script = [];
  h.requests = [];
  h.minted = [];
});

describe('a large app under a brain with no tools: the first call carries the map and the grammar, never a cut file', () => {
  it('the per-turn block is the app’s map, the read-request grammar and a blocks-only Reply frame — after system layers that did not move', async () => {
    const { requests, result } = await run([{ text: 'It adds numbers.' }]);
    expect(requests).toHaveLength(1);
    const sent = requests[0]!;
    expect(sent.system.startsWith(`${LAYERS}${SEPARATOR}`)).toBe(true);
    expect(sent.tools ?? []).toHaveLength(0);
    expect(mapOf(sent)).toContain('step3');
    expect(sent.system).toContain(`${FENCE}${READ_REQUEST_FENCE}`);
    expect(roundsLeft(sent)).toBe(TEXT_WORKSPACE.readRounds);
    expect(sent.system).not.toContain('<code_read>'); // nothing was asked for yet
    // No line of the file rides in it: not its marked comment, not a function body.
    expect(sent.system).not.toContain(PAD_MARK);
    expect(sent.system).not.toContain(NEED);
    // The frame closes the block, and takes edit blocks only.
    expect(frameOf(sent)).toContain('To change the code you were shown, reply with edit blocks, then the END line.');
    expect(frameOf(sent)).not.toContain('DOCUMENT');
    expect(sent.system.indexOf('## Reply frame')).toBeGreaterThan(sent.system.indexOf('</app_map>'));
    // A plain answer is no change and no attempt.
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
  });

  it('every call measures inside the seat on the seat’s own ruler — and the map leaves room for a window', async () => {
    const { requests } = await run([follower(NEED, PUT, 'read step3')]);
    expect(requests.length).toBeGreaterThan(1);
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('a token is minted for EACH call, against everything that call sends, and stands on the frame’s lines only', async () => {
    const { requests } = await run([follower(NEED, PUT, 'read step3')], { message: 'make step3 add two MESSAGEMARK' });
    expect(requests).toHaveLength(2);
    expect(h.minted.length).toBeGreaterThanOrEqual(2);
    const tokens = requests.map(tokenOf);
    expect(new Set(tokens).size).toBe(2);
    requests.forEach((request, index) => {
      const token = tokens[index]!;
      expect(request.system.slice(0, request.system.lastIndexOf('## Reply frame'))).not.toContain(token);
      for (const message of request.messages) expect(String(message.content)).not.toContain(token);
      const minted = h.minted.find((entry) => entry.token === token)!;
      expect(minted.against).toContain('## Building Apps Without File Tools'); // the system layers
      expect(minted.against).toContain('HISTORYMARK');
      expect(minted.against).toContain('MESSAGEMARK');
      expect(minted.against).toContain(NEED); // the draft every window and every map name is cut from
      expect(minted.against).not.toContain(token);
    });
  });
});

describe('read, then edit: each call is rebuilt from the request, the map and the windows so far', () => {
  it('the windows the model asked for come back in the next call’s block, cut from the app’s own code; its edit blocks land on the FULL draft as ONE version', async () => {
    const { requests, result, db, appId, verify, artifacts, activities } = await run([asks('read step3', 'search id="total"'), edits([[NEED, PUT]])]);
    expect(requests).toHaveLength(2);
    const [first, second] = requests as [AdapterRequest, AdapterRequest];
    // Rebuilt, not appended: the same conversation shape, the same last message, no reply of the model's carried over.
    expect(second.messages).toEqual(first.messages);
    expect(lastUserText(second)).toBe('make step3 add two');
    expect(second.system.startsWith(`${LAYERS}${SEPARATOR}`)).toBe(true);
    expect(mapOf(second)).toBe(mapOf(first));
    expect(roundsLeft(second)).toBe(TEXT_WORKSPACE.readRounds - 1);
    // The windows: the read tool's own text, under its own header.
    const shown = codeRead(second);
    expect(shown).toContain(readApp(BIG, { name: 'step3' }));
    expect(shown).toContain(NEED);
    expect(shown).toContain('<p id="total">0</p>');
    expect(shown).not.toContain(PAD_MARK); // only what was asked for
    expect(activities).toContain('reading the app…');
    // The change: applied to the whole file, committed once.
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(artifacts).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', appId, version: 2, edits: 1 } });
    // One message for the user: the model's words about the change, not its request to read.
    expect(result.ok && result.text).toContain('Here is the change.');
    expect(result.ok && result.text).not.toContain(READ_REQUEST_FENCE);
  });

  it('a second round adds to the first: every window so far rides in the third call', async () => {
    const { requests, db, appId } = await run([asks('read step3'), asks('read step7'), edits([[NEED, PUT]])]);
    expect(requests).toHaveLength(3);
    const third = requests[2]!;
    expect(roundsLeft(third)).toBe(0);
    expect(codeRead(third)).toContain('const next = value + 3;');
    expect(codeRead(third)).toContain('const next = value + 7;');
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
  });

  it('an answer’s room is shared with the rounds still to come: a first round that asks for all it can get is given half of what the seat has left, and the second round is still shown code', async () => {
    const { requests } = await run([asks('read 1-3000'), asks('read 1500-3000'), { text: 'I have seen enough.' }, { text: 'never' }]);
    expect(requests).toHaveLength(3);
    const [first, second, third] = requests as [AdapterRequest, AdapterRequest, AdapterRequest];
    // What the seat had left beside everything the first call held, as the host counts it.
    const free = SEAT - ruler(first.system, first.messages) - TEXT_WORKSPACE.slackUnits;
    expect(free).toBeGreaterThan(4 * TEXT_WORKSPACE.windowChars); // room worth sharing
    // One more round could still be answered after this one: the first got half, not all of it.
    expect(roundsLeft(second)).toBe(1);
    const firstWindow = codeRead(second);
    expect(firstWindow).toContain('function step0(value) {');
    expect(firstWindow).toContain('⟦continues at line'); // it asked for far more than its share
    expect(firstWindow.length).toBeLessThanOrEqual(Math.floor(free / 2));
    expect(firstWindow.length).toBeGreaterThan(Math.floor(free / 4)); // …and its share was used, not a sliver of it
    // So the second round is shown the code it asked for — it is not told there is no room.
    const windows = codeRead(third);
    expect(windows.startsWith(firstWindow)).toBe(true);
    const secondWindow = windows.slice(firstWindow.length);
    expect(secondWindow).toContain(BIG.split('\n')[1_499]!); // line 1500 of the file
    expect(secondWindow).not.toMatch(/Error: /);
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('a request the reader refuses is answered with the refusal, and costs no more than its round', async () => {
    const { requests } = await run([asks('read NoSuchName', 'open everything'), { text: 'I will leave it.' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toMatch(/^Error: /);
    expect(codeRead(requests[1]!)).toContain('open everything');
  });

  it('an app small enough for the seat still rides whole: the code, the either-form frame, no map', async () => {
    const small = appOf(3_000);
    const { requests, db, appId } = await run([edits([[NEED, PUT]])], { html: small });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain(PAD_MARK);
    expect(requests[0]!.system).not.toContain('<app_map>');
    expect(frameOf(requests[0]!)).toContain('Reply in ONE of two forms, never both.');
    expect(db.getAppHtml(appId)).toBe(small.replace(NEED, PUT));
  });

  it('history goes before the whole file does: an app that fits only without the thread is sent whole, the thread dropped oldest-first', async () => {
    const mid = appOf(9_000);
    const history: BuilderTurn['history'] = [{ role: 'user', content: `OLDEST ${'h'.repeat(4_000)}` }, { role: 'assistant', content: `NEWER ${'a'.repeat(4_000)}` }];
    const { requests } = await run([{ text: 'ok' }], { html: mid, history });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain(PAD_MARK);
    expect(requests[0]!.messages.length).toBeLessThan(3);
    expect(ruler(requests[0]!.system, requests[0]!.messages)).toBeLessThanOrEqual(SEAT);
  });
});

describe('AC20 — at most four model calls per user act, the repair call included', () => {
  it('the pin', () => {
    expect(TEXT_WORKSPACE.actCalls).toBe(4);
  });

  it('a model that only ever asks to read is called four times and never a fifth: two rounds answered, one reminder, then the turn says the app was not changed', async () => {
    const always: MockScriptEntry = () => asks('read step3');
    const { requests, result, db, appId } = await run([always, always, always, always, always, always]);
    expect(requests).toHaveLength(4);
    expect(requests.map(roundsLeft)).toEqual([2, 1, 0, 0]);
    // The third reply asked with no round left: the act's ONE extra call says so, in the frame.
    expect(lastUserText(requests[3]!)).toContain('make step3 add two');
    expect(lastUserText(requests[3]!)).toMatch(/no rounds? .*left/i);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(result.outcome !== undefined && noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('two rounds, the change, and a held draft: the repair call is the FOURTH — it lands, and there is no fifth', async () => {
    const { requests, result, db, appId, verify } = await run([asks('read step3'), asks('read step7'), edits([[NEED, '  const next = x + 2;']]), edits([['  const next = x + 2;', PUT]]), { text: 'never' }], {
      verdicts: [FAILS, BOOTS],
    });
    expect(requests).toHaveLength(4);
    const repair = requests[3]!;
    // The repair call: the handoff note alone, under the DRAFT's map — and the windows it had read, cut again from the draft.
    expect(repair.messages).toHaveLength(1);
    expect(lastUserText(repair)).toContain('Uncaught TypeError: x is undefined');
    expect(lastUserText(repair)).not.toContain('(line 12)');
    expect(lastUserText(repair)).toContain('const next = x + 2;');
    // What it had READ is remembered like a tooled brain's reads and cut again from the draft: `step7` is in no edit and far from the failing line.
    expect(lastUserText(repair)).toContain('function step7(value) {');
    expect(repair.system).not.toContain('<code_read>'); // …in the note, once — not in the block as well
    expect(repair.system).toContain('### Current app code (this turn’s draft — not installed yet)');
    expect(isTextWorkspace(repair)).toBe(true);
    expect(roundsLeft(repair)).toBe(0);
    expect(repair.system).not.toContain(PAD_MARK);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('…and a draft still held after the fourth call ends `held`: nothing saved, no fifth call', async () => {
    const { requests, result, db, appId } = await run([asks('read step3'), asks('read step7'), edits([[NEED, '  const next = x + 2;']]), edits([['  const next = x + 2;', '  const next = y + 2;']]), { text: 'never' }], {
      verdicts: [FAILS],
    });
    expect(requests).toHaveLength(4);
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held', attempted: true } });
  });

  it('the four are the ACT’s, counted in its one pool: a turn that arrives with three calls already drawn makes one, and with four drawn makes none', async () => {
    const drawn = (segments: number): ActAllowance => {
      const allowance = createActAllowance();
      for (let i = 0; i < segments; i++) allowance.beginSegment();
      return allowance;
    };
    const always: MockScriptEntry = () => asks('read step3');
    const last = await run([always, always, always], { allowance: drawn(3) });
    expect(last.requests).toHaveLength(1);
    expect(roundsLeft(last.requests[0]!)).toBe(0); // the fourth call of the act: nothing could answer a request made in it
    expect(last.result).toMatchObject({ outcome: { status: 'unchanged', attempted: true } });

    const none = await run([always], { allowance: drawn(4) });
    expect(none.requests).toHaveLength(0);
    expect(none.result).toMatchObject({ ok: false, code: 'ACT_ALLOWANCE_SPENT', stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
  });

  it('the extra call is ONE for the act: spent on a refused frame, none is left for a held draft — three calls, not four', async () => {
    const miscounted: MockScriptEntry = (request) => ({ text: editText(request, [[NEED, PUT]], 2) });
    const { requests, result } = await run([asks('read step3'), miscounted, edits([[NEED, PUT]]), { text: 'never' }], { verdicts: [FAILS] });
    expect(requests).toHaveLength(3);
    expect(lastUserText(requests[2]!)).toContain('END'); // told what was wrong with its frame, in this call's token
    expect(lastUserText(requests[2]!)).toContain(tokenOf(requests[2]!));
    expect(codeRead(requests[2]!)).toContain(NEED); // the retry is rebuilt with the windows so far
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });
});

describe('a cap too small for the map plus one window: APP_HTML_TOO_LARGE, with zero calls', () => {
  it('nothing is asked of the model, the draft is discarded, and the refusal names the app’s size and the seat', async () => {
    const tiny = LAYERS.length + 1_200;
    const { requests, result, db, appId } = await run([{ text: 'never' }], { seat: seatOf(tiny) });
    expect(requests).toHaveLength(0);
    expect(result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(result.ok === false && result.message).toContain(BIG.length.toLocaleString('en-US'));
    expect(result.ok === false && result.message).toContain(tiny.toLocaleString('en-US'));
    expect(result.ok === false && result.message).toMatch(/nothing was asked of the model/);
    expect(versions(db, appId)).toEqual([1]);
  });
});

describe('a reply that holds BOTH a read block and framed units is one or the other — never both, never a part', () => {
  it('a frame that reads as a complete, counted change wins: it is applied, and the read block beside it is not answered', async () => {
    const both: MockScriptEntry = (request) => ({ text: `${asks('read step9').text}\n\n${editText(request, [[NEED, PUT]])}` });
    const { requests, db, appId, result } = await run([asks('read step3'), both, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
  });

  it('a frame that does NOT read whole — its END line counts a block it did not send — applies nothing: the read requests are answered instead', async () => {
    const both: MockScriptEntry = (request) => ({ text: `${asks('read step9').text}\n\n${editText(request, [[NEED, PUT]], 2)}` });
    const { requests, db, appId, result } = await run([both, { text: 'I will stop here.' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;');
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ outcome: { status: 'unchanged' } });
  });

  it('the prompt the model is sent says what the host does with such a reply — in one sentence, and not the opposite', async () => {
    const { requests } = await run([{ text: 'It adds numbers.' }]);
    const said = requests[0]!.system.replace(/\s+/g, ' ');
    expect(said).toContain(
      'A reply is EITHER that one block OR the change in this turn\'s reply frame, never both: a complete change sent beside the block is applied and the requests are not answered, and an incomplete one is not applied.',
    );
    expect(said).not.toContain('a change sent beside it is lost');
  });
});

describe('a change sent beside a read block is an ATTEMPT, whatever became of it (slice 6, ruling 1; AC5)', () => {
  // The first verification's must-fix: the requests beside a frame that does not read whole are
  // answered, as ruled — and the change that frame carried was dropped WITHOUT BEING COUNTED, so
  // the model's next reply could claim it and no notice contradicted the claim.
  const CLAIM: MockTurn = { text: 'Done — step3 now adds two.' };
  /** A frame whose END line counts a block it did not send. */
  const miscounted = (request: AdapterRequest): string => editText(request, [[NEED, PUT]], 2);
  /** A whole document — which a text-workspace call does not take (`wrong-form`). */
  const page = (request: AdapterRequest): string => {
    const token = tokenOf(request);
    const m = frameMarkers(token);
    return [m.documentOpen, BIG.replace(NEED, PUT), m.documentClose, frameEndLine(token, 1)].join('\n');
  };

  it.each([
    ['a frame whose END line counts a block it did not send', miscounted],
    ['a whole document, in a call that takes edit blocks only', page],
  ])('%s, beside a read block: the requests are answered, nothing is applied — and the model’s “Done” does not stand without the not-changed notice', async (_what, frame) => {
    const both: MockScriptEntry = (request) => ({ text: `${asks('read step9').text}\n\n${frame(request)}` });
    const { requests, result, db, appId } = await run([both, CLAIM, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;'); // the requests were answered, as ruled
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', attempted: true } });
    expect(result.ok && result.text).toContain('Done — step3 now adds two.'); // the claim is in the chat…
    const notice = noticeForOutcome(result.outcome);
    expect(notice).toBeDefined(); // …and so is the host’s answer to it
    expect(notice).toMatchObject({ kind: 'not-changed' });

    // THE CONTROL: the same reply without its read block was always counted.
    const alone = await run([(request) => ({ text: frame(request) }), CLAIM, { text: 'never' }]);
    expect(alone.requests).toHaveLength(2);
    expect(alone.db.getAppHtml(alone.appId)).toBe(BIG);
    expect(alone.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(alone.result.outcome)).toMatchObject({ kind: 'not-changed' });
  });

  it('a change sent OUTSIDE the frame beside a read block is counted as it is without the block: marker lines that carry no token', async () => {
    const unframed = ['<<<<<<< SEARCH', NEED, '=======', PUT, '>>>>>>> REPLACE'].join('\n');
    const { requests, result } = await run([{ text: `${asks('read step9').text}\n\n${unframed}` }, CLAIM, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;');
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
    const alone = await run([{ text: unframed }, CLAIM, { text: 'never' }]);
    expect(alone.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
  });

  it('a read block with NOTHING of the frame beside it is a question, not an attempt: the act that then ends without a change says nothing about one', async () => {
    const { requests, result, db, appId } = await run([asks('read step9'), { text: 'It adds nine to the value.' }, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;');
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
  });

  it('…and it is counted when the reply asked with no round left, too: the reminder’s answer cannot claim the change either', async () => {
    const both: MockScriptEntry = (request) => ({ text: `${asks('read step9').text}\n\n${miscounted(request)}` });
    const { requests, result } = await run([asks('read step3'), asks('read step7'), both, CLAIM, { text: 'never' }]);
    expect(requests).toHaveLength(4);
    expect(roundsLeft(requests[2]!)).toBe(0); // the third reply asked — and sent its frame — with no round left
    expect(lastUserText(requests[3]!)).toMatch(/no rounds? .*left/i);
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
  });
});

describe('a parroted example is not a request (as a parroted frame is never installed)', () => {
  // SLICE 12 FIX 2, RULING 1 — two rows of fix 1 state the ruling's new truth. Fix 1 read a block
  // that is the prompt's own example as PROSE, so the reply that held it was the turn's answer and
  // the turn ended on it: one call, a raw `snug-read` block in the chat, no notice. It is still not
  // a request — nothing is shown for it, no round is spent, no label fires — but it no longer ends
  // the turn in silence: the act's one extra call says what the block was.
  it('a reply that quotes the example block of the prompt it was sent is not answered, fires no label and spends no round — and it does not end the turn: the act’s one extra call says what the block was', async () => {
    const parrot: MockScriptEntry = (request) => ({ text: `To see code I would reply with:\n\n${exampleOf(request)}` });
    const { requests, result, activities, db, appId } = await run([parrot, { text: 'I cannot tell which part to change.' }, { text: 'never' }]);
    expect(requests).toHaveLength(2); // (fix 1: one call — the parroted block was the turn's answer)
    expect(activities).not.toContain('reading the app…');
    expect(activities).not.toContain('searching the app…');
    expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds);
    expect(requests[1]!.system).not.toContain('<code_read>');
    expect(db.getAppHtml(appId)).toBe(BIG);
    // The model then answered in plain words: nothing was attempted — and its ANSWER is the turn's message, not the block it had copied.
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(result.ok && result.text).toBe('I cannot tell which part to change.');
  });

  it('…and it costs no round: after a parroted example beside a frame that does not read whole, the next call still states two rounds and shows no window — and is told both what the block was and what was wrong with its frame', async () => {
    const parrotAndFrame: MockScriptEntry = (request) => ({ text: `${exampleOf(request)}\n\n${editText(request, [[NEED, PUT]], 2)}` });
    const { requests, db, appId, result } = await run([parrotAndFrame, asks('read step3'), edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(3);
    // The second call is the act’s one extra call for a frame that could not be read — not an answered round.
    expect(lastUserText(requests[1]!)).toContain('The END line on line'); // told what was wrong with its frame…
    expect(lastUserText(requests[1]!)).toContain(tokenOf(requests[1]!)); // …in this call’s token
    // …after what the block beside it was (fix 2): one call carries both findings.
    expect(lastError(requests[1]!).startsWith(`${EXAMPLE_REMINDER} ${ALSO_FOUND} The END line on line `)).toBe(true);
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds);
    expect(requests[1]!.system).not.toContain('<code_read>');
    // A real request, made next, is the FIRST round.
    expect(roundsLeft(requests[2]!)).toBe(TEXT_WORKSPACE.readRounds - 1);
    expect(codeRead(requests[2]!)).toContain(NEED);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
  });

  it.each([
    [1, 'read step3', NEED],
    [2, 'read 8-11', 'function step0(value) {'],
    [3, 'search PADMARK', `// ${PAD_MARK}`],
  ])('a block that differs from the example in line %i alone is a request, answered as before', async (line, other, shown) => {
    const near: MockScriptEntry = (request) => {
      const lines = exampleOf(request).split('\n');
      expect(lines).toHaveLength(5); // the fence, the example’s three requests, the fence
      lines[line] = other;
      return { text: lines.join('\n') };
    };
    const { requests, activities } = await run([near, { text: 'I will leave it.' }, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds - 1);
    expect(codeRead(requests[1]!)).toContain(shown);
    expect(activities).toContain('reading the app…');
  });
});

describe('a parroted example is answered with a reminder — not with silence, and not with windows (slice 12 fix 2, ruling 1)', () => {
  // The second verification's note on fix 1: the likeliest parrot — a small model that WANTS to
  // read and copies the example — ended the person's change request after one call, with its raw
  // block as the answer and no notice. Such a reply is a model still asking: no round, no window,
  // and the act's ONE extra call (the one a refused frame or a request with no round left uses),
  // made with the host's words above. With that call spent, or parroted at again, the turn ends as
  // "still asking" always did: an attempt that ended early, the not-changed notice, a retry.
  /** The verifier's reply: a model that wants to look, and copies the example to do it. */
  const parrot: MockScriptEntry = (request) => ({ text: `Let me look first.\n${exampleOf(request)}` });
  const STILL_ASKING = 'your app was not changed — the model was still asking to see parts of the app when this request had used the model calls it may make';

  it('(a) the verifier’s case, on a change request: a second call carries the reminder, shows no window and states the rounds it had — and a real request made next is the FIRST round, answered, and the change lands', async () => {
    const { requests, result, db, appId } = await run([parrot, asks('read step3'), edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(3);
    const [first, second, third] = requests as [AdapterRequest, AdapterRequest, AdapterRequest];
    // The reminder: the person's own message, then the host's words — the whole of what the block carries, as written.
    expect(lastUserText(second).startsWith('make step3 add two\n\n')).toBe(true);
    expect(lastError(second)).toBe(EXAMPLE_REMINDER);
    expect(second.messages.slice(0, -1)).toEqual(first.messages.slice(0, -1)); // rebuilt like every call: the same thread, no reply of the model's carried over
    // No window for the example's lines, and no round spent on them.
    expect(second.system).not.toContain('<code_read>');
    expect(roundsLeft(second)).toBe(roundsLeft(first));
    expect(roundsLeft(second)).toBe(TEXT_WORKSPACE.readRounds);
    expect(mapOf(second)).not.toBe('');
    // A real request, made in answer to the reminder, proceeds as a request always did.
    expect(roundsLeft(third)).toBe(TEXT_WORKSPACE.readRounds - 1);
    expect(codeRead(third)).toContain(NEED);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2, edits: 1 } });
    // One message for the user: the reply that made the change — not the copied block, not the request.
    expect(result.ok && result.text).toBe(editText(third, [[NEED, PUT]]));
    expect(result.ok && result.text).not.toContain('Let me look first.');
    expect(result.ok && result.text).not.toContain(READ_REQUEST_FENCE);
    // What must not move: a fresh frame token for each call, each call inside its seat.
    expect(new Set(requests.map(tokenOf)).size).toBe(3);
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('(a) …or the change itself, made next, lands: two calls, and no “reading the app…” was ever shown', async () => {
    const { requests, result, activities, db, appId } = await run([parrot, edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
    expect(activities).not.toContain('reading the app…');
    expect(activities).not.toContain('searching the app…');
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
  });

  it('the reminder’s words are the host’s own, whole and unaltered in the block that carries them: no tag a block would defang, nothing of the app', async () => {
    const { requests } = await run([parrot, { text: 'ok' }, { text: 'never' }]);
    const told = lastUserText(requests[1]!);
    expect(told).toContain(`<last_error>\n${EXAMPLE_REMINDER}\n</last_error>`);
    expect(told.split('<last_error>')).toHaveLength(2);
    expect(EXAMPLE_REMINDER).not.toContain('<');
    expect(EXAMPLE_REMINDER).not.toContain('‹');
    // What the ruling asks the words to say: what the block was, how to ask, or to send the change.
    expect(EXAMPLE_REMINDER).toMatch(/was the instructions’ own example, so it was not answered and used no round\./);
    expect(EXAMPLE_REMINDER).toMatch(/ask in your own block, by a name the app’s map shows or by line numbers;/);
    expect(EXAMPLE_REMINDER).toMatch(/; otherwise send the change now\.$/);
    // …and short — about what a refused frame is told of itself: on the in-browser model's seat, what is said here is taken from the next window.
    expect(EXAMPLE_REMINDER.length).toBeLessThanOrEqual(240);
  });

  it('(b) a model that parrots the example on EVERY reply is called twice and never a third time: the reminder is the act’s one extra call, and the turn ends as still asking — an attempt that ended early, the not-changed notice, a retry', async () => {
    const { requests, result, activities, db, appId } = await run([parrot, parrot, parrot, parrot, parrot, parrot]);
    expect(requests).toHaveLength(2);
    expect(requests.map(roundsLeft)).toEqual([TEXT_WORKSPACE.readRounds, TEXT_WORKSPACE.readRounds]); // no round was ever spent
    for (const request of requests) expect(request.system).not.toContain('<code_read>');
    expect(activities).not.toContain('reading the app…');
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(versions(db, appId)).toEqual([1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, retryable: true, message: STILL_ASKING } });
    expect(noticeForOutcome(result.outcome)).toEqual({ kind: 'not-changed', reason: 'incomplete-reply', message: STILL_ASKING, retryable: true });
    // Neither reply is the turn's answer: the notice is what the turn says.
    expect(result.ok && result.text).toBe('');
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
  });

  it('(b) …and a reminder answered with NOTHING is no answer: the turn is still asking and says so — it does not end on the copied block with no notice', async () => {
    for (const nothing of ['', ' \n\t ']) {
      const { requests, result, db, appId } = await run([parrot, { text: nothing }, { text: 'never' }]);
      expect(requests, JSON.stringify(nothing)).toHaveLength(2);
      expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
      expect(db.getAppHtml(appId)).toBe(BIG);
      expect(result, JSON.stringify(nothing)).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, retryable: true, message: STILL_ASKING } });
      expect(noticeForOutcome(result.outcome), JSON.stringify(nothing)).toMatchObject({ kind: 'not-changed', retryable: true });
    }
    // …nor after a real request the reminder led to: the act was told its block was the example, and has answered nothing.
    const later = await run([parrot, asks('read step3'), { text: '' }, { text: 'never' }]);
    expect(later.requests).toHaveLength(3);
    expect(codeRead(later.requests[2]!)).toContain(NEED);
    expect(later.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, message: STILL_ASKING } });
    expect(noticeForOutcome(later.result.outcome)).toMatchObject({ kind: 'not-changed' });
  });

  it('(b) …controls: a reply the output limit cut to nothing is named by its stop, as every cut reply is; and with no copied example in the act, nothing said after a real request is as it was', async () => {
    const cut = await run([parrot, { text: '', stopReason: 'max_tokens' }, { text: 'never' }]);
    expect(cut.requests).toHaveLength(2);
    expect(cut.result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true } });
    // Not this fix's (a next-steps line): a real request, answered, then a reply that says nothing — no attempt is recorded.
    const real = await run([asks('read step3'), { text: '' }, { text: 'never' }]);
    expect(real.requests).toHaveLength(2);
    expect(real.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
  });

  it('(c) with the extra call already spent on a refused frame, a parroted example ends the turn as still asking: two calls, no third, no reminder', async () => {
    const miscounted: MockScriptEntry = (request) => ({ text: editText(request, [[NEED, PUT]], 2) });
    const { requests, result, db, appId } = await run([miscounted, parrot, parrot, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(lastError(requests[1]!)).toContain('The END line on line'); // the one extra call went to the frame
    expect(lastError(requests[1]!)).not.toContain(EXAMPLE_REMINDER);
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, retryable: true, message: STILL_ASKING } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed', retryable: true });
    expect(result.ok && result.text).not.toContain('Let me look first.'); // the copied block is no part of the turn's message
  });

  it('(c) …and where the act has no call left to carry the reminder — its four are drawn — the turn ends the same way after ONE call: still asking, the notice, never silence', async () => {
    const allowance = createActAllowance();
    for (let i = 0; i < TEXT_WORKSPACE.actCalls - 1; i++) allowance.beginSegment();
    const { requests, result, db, appId } = await run([parrot, parrot, { text: 'never' }], { allowance });
    expect(requests).toHaveLength(1);
    expect(roundsLeft(requests[0]!)).toBe(0);
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'incomplete-reply', attempted: true, retryable: true, message: STILL_ASKING } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed', retryable: true });
    expect(result.ok && result.text).toBe('');
  });

  it('(d) the example and then a real request in a SECOND block: a reply is one block, its first — the reminder, not silence, and nothing is shown for either block', async () => {
    const both: MockScriptEntry = (request) => ({ text: `${exampleOf(request)}\n\n${asks('read step3').text}` });
    const { requests, result, activities, db, appId } = await run([both, edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
    expect(requests[1]!.system).not.toContain('<code_read>');
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds);
    expect(activities).not.toContain('reading the app…');
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });

  it('(e) a parroted example beside a COMPLETE counted change: the change is applied, in one call — no reminder is owed', async () => {
    const parrotAndChange: MockScriptEntry = (request) => ({ text: `${exampleOf(request)}\n\n${editText(request, [[NEED, PUT]])}` });
    const { requests, result, activities, db, appId } = await run([parrotAndChange, { text: 'never' }]);
    expect(requests).toHaveLength(1);
    expect(activities).not.toContain('reading the app…');
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(versions(db, appId)).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2, edits: 1 } });
  });

  it('(e) …and a frame that reads whole but whose edit does not MATCH is told its miss, as it always was — the frame was complete and counted, so the block beside it is not looked at', async () => {
    const parrotAndMiss: MockScriptEntry = (request) => ({ text: `${exampleOf(request)}\n\n${editText(request, [['  const next = value + 33333;', PUT]])}` });
    const { requests, result, db, appId } = await run([parrotAndMiss, edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(lastError(requests[1]!)).toContain('Edit block 1 did not match');
    expect(lastError(requests[1]!)).not.toContain(EXAMPLE_REMINDER);
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });

  it('(f) on a QUESTION: a parroted example, the reminder, then a plain answer — nothing was attempted, so the answer stands with no notice', async () => {
    const { requests, result, db, appId } = await run([parrot, { text: 'It adds nine to the value.' }, { text: 'never' }], { message: 'what does step9 do?' });
    expect(requests).toHaveLength(2);
    expect(lastUserText(requests[1]!).startsWith('what does step9 do?\n\n')).toBe(true);
    expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
    expect(result.ok && result.text).toBe('It adds nine to the value.');
  });

  it('(f) …and a real request made after the reminder is answered, and then the question: three calls, still no attempt', async () => {
    const { requests, result } = await run([parrot, asks('read step9'), { text: 'It adds nine to the value.' }, { text: 'never' }], { message: 'what does step9 do?' });
    expect(requests).toHaveLength(3);
    expect(codeRead(requests[2]!)).toContain('const next = value + 9;');
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
    expect(result.ok && result.text).toBe('It adds nine to the value.');
  });

  it('a parroted example sent with no round left gets the same words — they ask for a request only “if a round is left”, and the block states that none is', async () => {
    const { requests, result } = await run([asks('read step3'), asks('read step7'), parrot, edits([[NEED, PUT]]), { text: 'never' }]);
    expect(requests).toHaveLength(4);
    expect(requests.map(roundsLeft)).toEqual([2, 1, 0, 0]);
    expect(lastError(requests[3]!)).toBe(EXAMPLE_REMINDER);
    expect(EXAMPLE_REMINDER).toContain('If a round is left, ask');
    expect(codeRead(requests[3]!)).toContain(NEED); // rebuilt with the windows the two real rounds had shown
    expect(result).toMatchObject({ outcome: { status: 'changed', version: 2 } });
  });
});

describe('a read block’s own requests are never a change (slice 12 fix 2, ruling 2)', () => {
  // The second verification's note on fix 1's deviation 1: a reply is counted as an attempt when
  // it "visibly holds a whole document" — ANY doctype with a `</html>` somewhere after it. In a
  // reply that only asks to read, that counted the requests themselves (`search <!DOCTYPE html>`)
  // and the words beside them, and an answered question then carried a not-changed notice.
  const CLAIM: MockTurn = { text: 'Done — step3 now adds two.' };
  const ANSWER: MockTurn = { text: 'It adds nine.' };
  const QUESTION = { message: 'what does step9 do?' };

  it('the verifier’s first script — words that NAME a doctype and a closing tag, beside a read block: the request is answered, then the question — not an attempt, no notice', async () => {
    const words: MockTurn = { text: `The file opens with <!DOCTYPE html> and closes with </html>; let me look.\n${FENCE}${READ_REQUEST_FENCE}\nread step9\n${FENCE}` };
    const { requests, result, db, appId } = await run([words, ANSWER, { text: 'never' }], QUESTION);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;');
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
    expect(result.ok && result.text).toBe('It adds nine.');
  });

  it('the verifier’s second script — a read block whose own lines search for the doctype and the closing tag — and blocks that search for more of a page, down to one whose own text IS the opening of one: requests, answered, never an attempt', async () => {
    for (const lines of [
      ['search <!DOCTYPE html>', 'search </html>'],
      ['search <!DOCTYPE html>', 'search <body>', 'search </html>'],
      // A request for the file's first two tags as ONE text: read as words it is a doctype with markup straight after it — a page — and it is a request.
      ['search <!DOCTYPE html><html>', 'search </html>'],
    ]) {
      const { requests, result } = await run([asks(...lines), { text: 'It is an html page.' }, { text: 'never' }], QUESTION);
      expect(requests, lines.join(' | ')).toHaveLength(2);
      expect(codeRead(requests[1]!), lines.join(' | ')).toContain('</body>'); // the searches ran: the file's last lines are shown around its closing tag
      expect(result, lines.join(' | ')).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
      expect(noticeForOutcome(result.outcome), lines.join(' | ')).toBeUndefined();
    }
  });

  it('…and the same holds for a block the reply never closed, and for a parroted example beside such words: neither is an attempt', async () => {
    const unclosed: MockTurn = { text: `Let me look first.\n${FENCE}${READ_REQUEST_FENCE}\nsearch <!DOCTYPE html><html>\nsearch <body>\nsearch </html>` };
    const open = await run([unclosed, ANSWER, { text: 'never' }], QUESTION);
    expect(open.requests).toHaveLength(2);
    expect(open.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    const parrotAndWords: MockScriptEntry = (request) => ({ text: `The file opens with <!DOCTYPE html> and closes with </html>.\n${exampleOf(request)}` });
    const copied = await run([parrotAndWords, ANSWER, { text: 'never' }], QUESTION);
    expect(copied.requests).toHaveLength(2);
    expect(lastError(copied.requests[1]!)).toBe(EXAMPLE_REMINDER); // no change was sent beside it: the reminder alone
    expect(copied.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(copied.result.outcome)).toBeUndefined();
  });

  it('…and words that also NAME the tags between — a <head>, a <body> — are still words: beside a request, and beside the copied example, which is told the reminder alone', async () => {
    const words = 'The page is <!DOCTYPE html>, a <head>, a <body> and </html>; let me look.';
    const real = await run([{ text: `${words}\n${FENCE}${READ_REQUEST_FENCE}\nread step9\n${FENCE}` }, ANSWER, { text: 'never' }], QUESTION);
    expect(real.requests).toHaveLength(2);
    expect(codeRead(real.requests[1]!)).toContain('const next = value + 9;');
    expect(real.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(real.result.outcome)).toBeUndefined();
    const copied = await run([(request) => ({ text: `${words}\n${exampleOf(request)}` }), ANSWER, { text: 'never' }], QUESTION);
    expect(copied.requests).toHaveLength(2);
    expect(lastError(copied.requests[1]!)).toBe(EXAMPLE_REMINDER); // nothing "also found": the host says of the reply only what is true of it
    expect(copied.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(copied.result.outcome)).toBeUndefined();
  });

  it('…and where such a request is made with NO round left: it is told there are none, answers — and that is still no attempt', async () => {
    const words: MockTurn = { text: `The file opens with <!DOCTYPE html> and closes with </html>; let me look.\n${FENCE}${READ_REQUEST_FENCE}\nread step9\n${FENCE}` };
    const { requests, result } = await run([asks('read step3'), asks('read step7'), words, ANSWER, { text: 'never' }], QUESTION);
    expect(requests).toHaveLength(4);
    expect(requests.map(roundsLeft)).toEqual([2, 1, 0, 0]);
    expect(lastError(requests[3]!)).toMatch(/no rounds? .*left/i);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'unchanged', reason: 'no-change', attempted: false } });
    expect(noticeForOutcome(result.outcome)).toBeUndefined();
  });

  // ── THE CONTROLS: what must STAY an attempt ────────────────────────────────────────────────
  it('control — a frame sent OUTSIDE such a block is still an attempt: the same two searches, and a frame that does not read whole beside them', async () => {
    const both: MockScriptEntry = (request) => ({ text: `${asks('search <!DOCTYPE html>', 'search </html>').text}\n\n${editText(request, [[NEED, PUT]], 2)}` });
    const { requests, result } = await run([both, CLAIM, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('<title>Ledger</title>'); // the requests were answered, as ruled
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
  });

  it('control — a PAGE sent outside the block, bare and outside the frame, is still an attempt — as the same page is without the block', async () => {
    const page = BIG.replace(NEED, PUT);
    const { requests, result, db, appId } = await run([{ text: `${asks('read step9').text}\n\nHere is the whole app:\n\n${page}` }, CLAIM, { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(codeRead(requests[1]!)).toContain('const next = value + 9;');
    expect(db.getAppHtml(appId)).toBe(BIG); // a page outside the frame is never installed
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
    const alone = await run([{ text: `Here is the whole app:\n\n${page}` }, CLAIM, { text: 'never' }]);
    expect(alone.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
  });

  it('control — a change written INSIDE the read fence is not one of its requests: marker lines there are still an attempt, and a complete counted change there is still applied', async () => {
    // No token: lines that are nearly lines of the frame. They are no request — each is refused by name — and no request's text either.
    const unframed = [`${FENCE}${READ_REQUEST_FENCE}`, '<<<<<<< SEARCH', NEED, '=======', PUT, '>>>>>>> REPLACE', FENCE].join('\n');
    const first = await run([{ text: unframed }, CLAIM, { text: 'never' }]);
    expect(first.requests).toHaveLength(2);
    expect(codeRead(first.requests[1]!)).toMatch(/^Error: /); // refused by name, as a line that is no request always was
    expect(first.result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(first.result.outcome)).toMatchObject({ kind: 'not-changed' });
    // Under this call's token, complete and counted: the frame is read wherever its lines stand.
    const framed: MockScriptEntry = (request) => ({ text: [`${FENCE}${READ_REQUEST_FENCE}`, editText(request, [[NEED, PUT]]), FENCE].join('\n') });
    const second = await run([framed, { text: 'never' }]);
    expect(second.requests).toHaveLength(1);
    expect(second.db.getAppHtml(second.appId)).toBe(BIG.replace(NEED, PUT));
    expect(second.result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });

  it('control — the same words WITHOUT a read block are counted as they were (slices 6 and 15): told to use the frame, and an attempt', async () => {
    const { requests, result } = await run([{ text: 'The file opens with <!DOCTYPE html> and closes with </html>; let me look.' }, ANSWER, { text: 'never' }], QUESTION);
    expect(requests).toHaveLength(2);
    expect(lastError(requests[1]!)).toContain('The reply did not use this turn’s frame');
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
    expect(noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
  });

  it('control — a call that showed the app WHOLE never taught the grammar: a block labelled for reads is words there — not answered, not set aside, read and counted as it always was', async () => {
    const small = appOf(3_000);
    const { requests, result, activities } = await run([asks('search <!DOCTYPE html>', 'search <body>', 'search </html>'), { text: 'It is a page.' }, { text: 'never' }], { html: small, message: 'what is this?' });
    expect(requests).toHaveLength(2);
    expect(isTextWorkspace(requests[0]!)).toBe(false);
    expect(activities).not.toContain('searching the app…');
    expect(requests[1]!.system).not.toContain('<code_read>');
    expect(lastError(requests[1]!)).toContain('The reply did not use this turn’s frame'); // counted, and retried, as before this fix
    expect(result).toMatchObject({ ok: true, outcome: { status: 'unchanged', attempted: true } });
  });
});

describe('the four-call pin holds on every path a read block, a parroted example and the one extra call can take', () => {
  // AC20: at most 4 model calls per user act. Every script the second verification re-ran, with
  // the count it found — and the two a parroted example now changes (1 → 2: the reminder IS the
  // act's one extra call, never a fifth) — and the paths the reminder opens.
  const BAD = '  const next = x + 2;';
  const always: MockScriptEntry = () => asks('read step3');
  const refusedLines: MockScriptEntry = () => asks('open everything');
  const miscounted: MockScriptEntry = (request) => ({ text: editText(request, [[NEED, PUT]], 2) });
  const askAndMiscount: MockScriptEntry = (request) => ({ text: `${asks('read step9').text}\n\n${editText(request, [[NEED, PUT]], 2)}` });
  const parrot: MockScriptEntry = (request) => ({ text: `Let me look first.\n${exampleOf(request)}` });
  const parrotAndMiscount: MockScriptEntry = (request) => ({ text: `${exampleOf(request)}\n\n${editText(request, [[NEED, PUT]], 2)}` });
  /** A read block beside a frame that reads whole — and applies (`NEED`), or misses (`MISSES`: a line that is in no file). */
  const MISSES = '  const next = value + 33333;';
  const askAnd = (find: string, more: Partial<MockTurn> = {}): MockScriptEntry => (request) => ({ text: `${asks('read step9').text}\n\n${editText(request, [[find, PUT]])}`, ...more });
  const six = (entry: MockScriptEntry): MockScriptEntry[] => [entry, entry, entry, entry, entry, entry];
  const cases: [string, MockScriptEntry[], RunOptions, number, number[] | undefined, Record<string, unknown>][] = [
    ['a model that always asks', six(always), {}, 4, [2, 1, 0, 0], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['read requests and refused frames in turn', [always, miscounted, always, miscounted, always, miscounted], {}, 4, [2, 1, 1, 0], { status: 'unchanged', attempted: true }],
    ['every line of every block refused', six(refusedLines), {}, 4, [2, 1, 0, 0], { status: 'unchanged', attempted: true }],
    ['a read block and a miscounted frame on every reply', six(askAndMiscount), {}, 4, [2, 1, 0, 0], { status: 'unchanged', attempted: true }],
    ['two reads, a frame retry and a held draft', [always, asks('read step7'), miscounted, edits([[NEED, BAD]]), { text: 'never' }, { text: 'never' }], { verdicts: [FAILS] }, 4, [2, 1, 0, 0], { status: 'unchanged', reason: 'held' }],
    ['a held draft whose repair asks to read', [edits([[NEED, BAD]]), always, asks('read step7'), edits([[BAD, PUT]]), { text: 'never' }, { text: 'never' }], { verdicts: [FAILS, BOOTS] }, 4, undefined, { status: 'changed', version: 2 }],
    ['a parroted example on every reply', six(parrot), {}, 2, [2, 2], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['a parroted example beside a miscounted frame on every reply', six(parrotAndMiscount), {}, 2, [2, 2], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['a cut reply that holds a read block', [{ ...asks('read step3'), stopReason: 'max_tokens' }, { text: 'never' }], {}, 1, [2], { status: 'unchanged', reason: 'cut-off', attempted: true }],
    ['a cut reply that holds the parroted example', [(request) => ({ text: `Let me look first.\n${exampleOf(request)}`, stopReason: 'max_tokens' }), { text: 'never' }], {}, 1, [2], { status: 'unchanged', reason: 'cut-off', attempted: true }],
    ['two rounds, then a parroted example on every reply', [always, asks('read step7'), parrot, parrot, parrot, parrot], {}, 4, [2, 1, 0, 0], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['a read round, a parroted example, then the change: the reminder keeps the round it follows', [always, parrot, edits([[NEED, PUT]]), { text: 'never' }], {}, 3, [2, 1, 1], { status: 'changed', version: 2 }],
    ['a parroted example, then a model that always asks', [parrot, always, always, always, always, always], {}, 4, [2, 2, 1, 0], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['a parroted example, then a refused frame on every reply', [parrot, miscounted, miscounted, miscounted, miscounted, miscounted], {}, 2, [2, 2], { status: 'unchanged', reason: 'incomplete-reply', attempted: true }],
    ['a parroted example, the change, and a held draft: the reminder was the extra call', [parrot, edits([[NEED, BAD]]), { text: 'never' }, { text: 'never' }], { verdicts: [FAILS] }, 2, [2, 2], { status: 'unchanged', reason: 'held' }],
    ['a held draft whose repair parrots the example', [edits([[NEED, BAD]]), parrot, parrot, parrot, parrot, parrot], { verdicts: [FAILS] }, 2, undefined, { status: 'unchanged', reason: 'held' }],
    ['two rounds, then a read block beside a complete counted change: applied in the third call', [always, asks('read step7'), askAnd(NEED), { text: 'never' }], {}, 3, [2, 1, 0], { status: 'changed', version: 2 }],
    ['a cut reply that holds a read block and a complete counted change', [askAnd(NEED, { stopReason: 'max_tokens' }), { text: 'never' }], {}, 1, [2], { status: 'unchanged', reason: 'cut-off', attempted: true }],
    ['a cut reply that holds a read block and a miscounted frame', [(request) => ({ text: `${asks('read step9').text}\n\n${editText(request, [[NEED, PUT]], 2)}`, stopReason: 'max_tokens' }), { text: 'never' }], {}, 1, [2], { status: 'unchanged', reason: 'cut-off', attempted: true }],
    ['a read block beside a complete frame whose edit misses, then the edit that lands', [askAnd(MISSES), edits([[NEED, PUT]]), { text: 'never' }], {}, 2, [2, 2], { status: 'changed', version: 2 }],
    ['a parroted example beside a complete frame whose edit misses, then the edit that lands', [(request) => ({ text: `${exampleOf(request)}\n\n${editText(request, [[MISSES, PUT]])}` }), edits([[NEED, PUT]]), { text: 'never' }], {}, 2, [2, 2], { status: 'changed', version: 2 }],
  ];

  it.each(cases)('%s', async (_what, script, options, calls, rounds, outcome) => {
    const { requests, result, db, appId } = await run(script, options);
    expect(requests).toHaveLength(calls);
    expect(requests.length).toBeLessThanOrEqual(TEXT_WORKSPACE.actCalls);
    if (rounds !== undefined) expect(requests.map(roundsLeft)).toEqual(rounds);
    expect(result).toMatchObject({ outcome });
    // Every call inside its seat, each under a frame token of its own, and one version at most.
    for (const request of requests) expect(ruler(request.system, request.messages)).toBeLessThanOrEqual(SEAT);
    expect(new Set(requests.map(tokenOf)).size).toBe(requests.length);
    expect(versions(db, appId).length).toBeLessThanOrEqual(2);
  });
});

describe('only a natural stop is acted on', () => {
  it('a reply the output limit cut is not answered, however whole its read block reads: one call, and the not-changed notice', async () => {
    const { requests, result } = await run([{ ...asks('read step3'), stopReason: 'max_tokens' }, { text: 'never' }]);
    expect(requests).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true } });
    expect(result.outcome !== undefined && noticeForOutcome(result.outcome)).toMatchObject({ kind: 'not-changed' });
  });

  it('edit blocks the output limit cut are never applied, in workspace mode as in whole mode', async () => {
    const { requests, result, db, appId } = await run([asks('read step3'), edits([[NEED, PUT]], { stopReason: 'max_tokens' }), { text: 'never' }]);
    expect(requests).toHaveLength(2);
    expect(db.getAppHtml(appId)).toBe(BIG);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'cut-off', attempted: true } });
  });

  it('a whole document is not taken in a text-workspace call: `wrong-form`, asked again in the frame', async () => {
    const page: MockScriptEntry = (request) => {
      const token = tokenOf(request);
      const m = frameMarkers(token);
      return { text: [m.documentOpen, BIG.replace(NEED, PUT), m.documentClose, frameEndLine(token, 1)].join('\n') };
    };
    const { requests, db, appId } = await run([page, edits([[NEED, PUT]])]);
    expect(requests).toHaveLength(2);
    expect(lastUserText(requests[1]!)).toMatch(/edit blocks/);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT)); // the retry's blocks land
  });
});

describe('code that holds one of the prompt store’s block tags is shown defanged — and an edit copied from it is told where the file differs', () => {
  // Decisions, slice 12, item 7. The tag is defanged wherever app code rides in a named block — in
  // the windows AND in the miss's own quote, which rides in the follow-up's block. So the model is
  // never shown the tag's real spelling: what it is told is that the edit did not match, the LINE
  // of the file nearest to it, and that line's text. A SEARCH part that leaves the tag out — any
  // other part of the line it was shown — matches the real file.
  it('the miss keeps the edit engine’s nearest-candidate quote, with its line number, and an edit that leaves the tag out of its SEARCH part lands', async () => {
    const TAGGED = "const closing = '</code_read>'; // the tag itself";
    const SHOWN = "const closing = '‹/code_read>'; // the tag itself";
    const html = appOf(60_000, `function showTag() {\n  ${TAGGED}\n  return closing;\n}\n`);
    const line = html.split('\n').findIndex((text) => text.includes(TAGGED)) + 1;
    const copied: MockScriptEntry = (request) => {
      const shown = codeRead(request).split('\n').find((text) => text.includes('const closing'))!;
      return { text: editText(request, [[shown, "  const closing = 'x';"]]) };
    };
    const fixed: MockScriptEntry = (request) => {
      // The part of the quoted line that holds no tag.
      const quoted = lastUserText(request).split('\n').filter((text) => text.includes('const closing')).at(-1)!;
      return { text: editText(request, [[quoted.slice(quoted.indexOf('// the tag')), '// the closing tag']]) };
    };
    const { requests, db, appId, result } = await run([asks('read showTag'), copied, fixed], { html });
    expect(requests).toHaveLength(3);
    // Shown defanged: the block cannot be closed from inside.
    expect(codeRead(requests[1]!)).toContain(SHOWN);
    expect(requests[1]!.system.split('</code_read>')).toHaveLength(2);
    // The copied edit misses at every rung; the one extra call is told so with the nearest line of the real file.
    const told = lastUserText(requests[2]!);
    expect(told).toContain('Edit block 1 did not match');
    expect(told).toContain(`The nearest lines in the file (from line ${line}):`);
    expect(told).toContain(SHOWN);
    expect(told).toContain('Nothing was changed.');
    expect(codeRead(requests[2]!)).toContain(SHOWN); // rebuilt with the windows so far
    expect(db.getAppHtml(appId)).toBe(html.replace('// the tag itself', '// the closing tag'));
    expect(db.getAppHtml(appId)).toContain("const closing = '</code_read>';"); // the tag in the file is untouched
    expect(result).toMatchObject({ outcome: { status: 'changed' } });
  });

  // THE MISS SAYS HOW TO EDIT A DEFANGED LINE (the first verification's note on deviation 5): the
  // quote alone shows the model the very spelling it had copied, so it would copy it again. The
  // host's own sentence says what `‹` is and what the SEARCH part should do about it.
  const HOW_TO_EDIT_IT =
    'Where the code you are shown has ‹ before the name of one of the blocks these messages use, the ‹ stands in for a < in the file, so a SEARCH part that copies that tag cannot match: leave the tag out of the SEARCH part, and match the line by the rest of its text or by the lines beside it.';
  const TAGGED = "const closing = '</code_read>'; // the tag itself";
  const SHOWN = "const closing = '‹/code_read>'; // the tag itself";
  const tagged = (): string => appOf(60_000, `function showTag() {\n  ${TAGGED}\n  return closing;\n}\n`);

  it('an edit copied from a defanged line is told that ‹ stands in for <, and to leave the tag out of its SEARCH part', async () => {
    const copied: MockScriptEntry = (request) => {
      const shown = codeRead(request).split('\n').find((text) => text.includes('const closing'))!;
      return { text: editText(request, [[shown, "  const closing = 'x';"]]) };
    };
    const { requests } = await run([asks('read showTag'), copied, { text: 'I will leave it.' }], { html: tagged() });
    expect(requests).toHaveLength(3);
    const told = lastUserText(requests[2]!);
    expect(told).toContain('Edit block 1 did not match');
    expect(told).toContain(SHOWN); // the quote, defanged like every window…
    expect(told).toContain(HOW_TO_EDIT_IT); // …and what to make of it
    // The sentence rides inside the block that carries the miss, after it — data like the rest.
    expect(told.indexOf(HOW_TO_EDIT_IT)).toBeGreaterThan(told.indexOf('Nothing was changed.'));
    expect(told.indexOf(HOW_TO_EDIT_IT)).toBeLessThan(told.indexOf('</last_error>'));
    expect(told.split('</last_error>')).toHaveLength(2);
  });

  it('…and so is an edit whose SEARCH part never held the tag, when the nearest lines the miss quotes do: the quote is what it would copy next', async () => {
    // Typed from memory, wrong: no `‹` in it — but the line of the file nearest to it holds the tag.
    const fromMemory: MockScriptEntry = (request) => ({ text: editText(request, [["  const closing = 'x'; // the tag itself", "  const closing = 'y';"]]) });
    const { requests } = await run([asks('read showTag'), fromMemory, { text: 'I will leave it.' }], { html: tagged() });
    expect(requests).toHaveLength(3);
    const told = lastUserText(requests[2]!);
    expect(told).toContain('The nearest lines in the file (from line');
    expect(told).toContain(SHOWN);
    expect(told).toContain(HOW_TO_EDIT_IT);
  });

  it('…and so is a SEARCH part that copies a defanged tag on a line the miss does not quote: more lines than a quote shows, the tag on the last', async () => {
    // Ten lines copied from the window, the tagged one last: the miss quotes eight lines of the
    // file, from the first — the tag's line is not among them, and the copy still cannot match.
    const copiedTen: MockScriptEntry = (request) => {
      const lines = codeRead(request).split('\n');
      const at = lines.findIndex((text) => text.includes('const closing'));
      return { text: editText(request, [[lines.slice(at - 9, at + 1).join('\n'), '  // gone']]) };
    };
    const html = appOf(60_000, `function showTag() {\n${Array.from({ length: 9 }, (_, i) => `  const before${i} = ${i};`).join('\n')}\n  ${TAGGED}\n  return closing;\n}\n`);
    const { requests } = await run([asks('read showTag'), copiedTen, { text: 'I will leave it.' }], { html });
    expect(requests).toHaveLength(3);
    const told = lastUserText(requests[2]!);
    expect(told).toContain('Edit block 1 did not match');
    expect(told).toContain('const before0 = 0;');
    expect(told).not.toContain(SHOWN); // the quote stops before the tagged line
    expect(told).toContain(HOW_TO_EDIT_IT);
  });

  it('a miss on lines that hold no such tag says nothing about it — in an app that holds one elsewhere, and of a ‹ that is the app’s own', async () => {
    const html = appOf(60_000, `function showTag() {\n  ${TAGGED}\n  return closing;\n}\nfunction quote(text) {\n  return '‹' + text + '›';\n}\n`);
    const wrong: MockScriptEntry = (request) => ({ text: editText(request, [['  const next = value + 33333;', PUT]]) });
    const first = await run([asks('read step3'), wrong, { text: 'I will leave it.' }], { html });
    expect(first.requests).toHaveLength(3);
    expect(lastUserText(first.requests[2]!)).toContain('Edit block 1 did not match');
    expect(lastUserText(first.requests[2]!)).not.toContain('stands in for');
    // A `‹` the app's own text holds, copied wrongly: the mark alone is not a defanged tag.
    const ownMark: MockScriptEntry = (request) => ({ text: editText(request, [["  return '‹' + text + '»';", "  return text;"]]) });
    const second = await run([asks('read quote'), ownMark, { text: 'I will leave it.' }], { html });
    expect(second.requests).toHaveLength(3);
    expect(lastUserText(second.requests[2]!)).toContain('Edit block 1 did not match');
    expect(lastUserText(second.requests[2]!)).not.toContain('stands in for');
  });

  it('…nor does a SEARCH part that spells the tag with its real <, missing on a line the quote does not reach: the model copied no ‹, and is shown none', async () => {
    // Ten lines, the tag — written with the file's own `<` — on the last, and the first line
    // wrong: the miss quotes the eight lines of the file nearest to it, which stop before the tag.
    const html = appOf(60_000, `function showTag() {\n${Array.from({ length: 9 }, (_, i) => `  const before${i} = ${i};`).join('\n')}\n  ${TAGGED}\n  return closing;\n}\n`);
    const realTag: MockScriptEntry = (request) => {
      const lines = codeRead(request).split('\n');
      const at = lines.findIndex((text) => text.includes('const closing'));
      const copied = lines.slice(at - 9, at + 1).join('\n').split('‹').join('<').replace('const before0 = 0;', 'const before0 = 100;');
      expect(copied).toContain(TAGGED);
      return { text: editText(request, [[copied, '  // gone']]) };
    };
    const { requests } = await run([asks('read showTag'), realTag, { text: 'I will leave it.' }], { html });
    expect(requests).toHaveLength(3);
    const told = lastUserText(requests[2]!);
    expect(told).toContain('Edit block 1 did not match');
    expect(told).toContain('The nearest lines in the file (from line');
    expect(told).not.toContain('‹');
    expect(told).not.toContain('stands in for');
  });
});

describe('the choice is made per call from the DRAFT — a brain with no tools has a later call that chooses too', () => {
  it('a draft that grew past the seat is shown as its MAP on the repair call: the draft’s own, never the pre-turn file, never a refusal mid-act', async () => {
    const small = appOf(3_000);
    const grown = appOf(60_000).replace(NEED, '  const next = x + 3;');
    const wholePage: MockScriptEntry = (request) => {
      const token = tokenOf(request);
      const m = frameMarkers(token);
      return { text: [m.documentOpen, grown, m.documentClose, frameEndLine(token, 1)].join('\n') };
    };
    const { requests, result, db, appId } = await run([wholePage, { text: 'I cannot see what is wrong.' }], { html: small, verdicts: [FAILS] });
    expect(requests).toHaveLength(2);
    expect(requests[0]!.system).toContain('```html\n' + small + '\n```');
    const repair = requests[1]!;
    expect(isTextWorkspace(repair)).toBe(true);
    expect(repair.system).toContain('### Current app code (this turn’s draft — not installed yet)');
    expect(repair.system).toContain(`${grown.length.toLocaleString('en-US')} characters`);
    expect(repair.system).not.toContain(PAD_MARK);
    expect(frameOf(repair)).toContain('reply with edit blocks');
    expect(ruler(repair.system, repair.messages)).toBeLessThanOrEqual(SEAT);
    expect(db.getAppHtml(appId)).toBe(small);
    expect(result).toMatchObject({ outcome: { status: 'unchanged', reason: 'held' } });
  });
});

describe('the in-browser model: its seat is its own context window', () => {
  const own = webllmSeat();

  it('a small app rides whole, inside the window', async () => {
    const tiny = appOf(1_200);
    const { requests } = await run([{ text: 'ok' }], { html: tiny, seat: 'own' });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.system).toContain(PAD_MARK);
    expect(own.promptBytes(requests[0]!.system, requests[0]!.messages)).toBeLessThanOrEqual(own.maxPromptBytes);
  });

  it('a large app is worked on through its map — every call inside the window, by the window’s own count', async () => {
    const { requests } = await run([asks('read step3'), { text: 'ok' }], { seat: 'own', history: [] });
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(isTextWorkspace(request)).toBe(true);
      expect(request.system).not.toContain(PAD_MARK);
      expect(own.promptBytes(request.system, request.messages)).toBeLessThanOrEqual(own.maxPromptBytes);
    }
    expect(codeRead(requests[1]!)).toContain('function step3(value) {');
  });

  it('the likeliest parrot is this model: its reminder is a call like any other — inside the window by the window’s own count, a map still in it — and short enough that the request it then makes is still shown code', async () => {
    const parrot: MockScriptEntry = (request) => ({ text: `Let me look first.\n${exampleOf(request)}` });
    const { requests, result, db, appId } = await run([parrot, asks('read step3'), edits([[NEED, PUT]]), { text: 'never' }], { seat: 'own', history: [] });
    expect(requests).toHaveLength(3);
    for (const request of requests) {
      expect(isTextWorkspace(request)).toBe(true);
      expect(request.system).not.toContain(PAD_MARK);
      expect(own.promptBytes(request.system, request.messages)).toBeLessThanOrEqual(own.maxPromptBytes);
    }
    expect(lastError(requests[1]!)).toBe(EXAMPLE_REMINDER);
    expect(mapOf(requests[1]!)).not.toBe('');
    expect(roundsLeft(requests[1]!)).toBe(TEXT_WORKSPACE.readRounds);
    // The words are taken from the room a window is shown in: said at twice the length they leave none on this seat (the no-room sentence).
    expect(codeRead(requests[2]!)).toContain(NEED);
    expect(codeRead(requests[2]!)).not.toMatch(/Error: /);
    expect(db.getAppHtml(appId)).toBe(BIG.replace(NEED, PUT));
    expect(result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });
});
