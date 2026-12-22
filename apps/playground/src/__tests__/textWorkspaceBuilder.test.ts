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
});
