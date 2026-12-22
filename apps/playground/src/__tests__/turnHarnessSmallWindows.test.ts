// turnHarnessSmallWindows.test.ts — TASK-20261221-proven-updates slice 19: the harness on the
// windows local models commonly have. The browser proof (slice 7) found that on a window under
// about 24,400 tokens the harness handed off after every round trip; this file is the grid that
// was MEASURED before the handoff rule was redesigned, kept as a test — the browser proof's own
// two apps, each declared window and reply size, and the undeclared default. Nothing reports
// usage (a local wire does not), so every size is the estimate at three characters a token.
//
// Run with MEASURE=1 to print the table the journal records.

import type { AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_HTML_TOO_LARGE_CODE } from '../agent/appContext.js';
import { CONTEXT_WINDOW_TOO_SMALL_CODE } from '../agent/builder.js';
import { BUDGET_TABLE, contextBudgetFor, estimateTokens, refusalCharsPerToken, segmentLimitsFor } from '../agent/contextBudget.js';
import { HARNESS_LIMITS, requestChars } from '../agent/turnHarness.js';
import { noticeForOutcome } from '../agent/turnOutcome.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME } from '../agent/workspaceTools.js';
import {
  ATLAS,
  ATLAS_CHANGE,
  DONE_TEXT,
  TALLY,
  TALLY_CHANGE,
  changeModel,
  driveChange,
  isHandoffNote,
  lastToolResult,
  localLimits,
  repeat,
  type Change,
  type Driven,
} from './smallWindowsFixture.js';

const h = vi.hoisted(() => ({ script: [] as unknown[], requests: [] as unknown[] }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: () => mockAdapter(h.script as MockScriptEntry[], { onRequest: (request) => h.requests.push(request) }),
  };
});

beforeEach(() => {
  h.script = [];
  h.requests = [];
});

const WINDOWS = [12_288, 16_384, 20_480, 24_000, 32_768] as const;
const REPLIES = [4_096, 8_192] as const;
type Cell = [name: string, window: number | undefined, reply: number];
const GRID: Cell[] = [...WINDOWS.flatMap((window) => REPLIES.map((reply): Cell => [`${window.toLocaleString('en-US')} / ${reply.toLocaleString('en-US')}`, window, reply])), ['undeclared (32,768 assumed) / 8,192', undefined, 8_192]];
const APPS: [name: string, html: string, change: Change][] = [
  ['Atlas', ATLAS, ATLAS_CHANGE],
  ['Tally', TALLY, TALLY_CHANGE],
];

const report: string[] = [];
const outcomeOf = (driven: Driven): string => {
  const { result } = driven;
  if (result.outcome?.status === 'changed') return `CHANGED v${result.outcome.version}${result.outcome.stoppedEarly !== undefined ? ` (stopped early: ${result.outcome.stoppedEarly})` : ''}`;
  return `not changed — ${result.ok ? result.stopReason : `${result.code}`} / ${result.outcome?.status === 'unchanged' ? result.outcome.reason : '?'}`;
};

/** What is left for a request of a declared window: the budget's own arithmetic. */
const usableOf = (window: number | undefined, reply: number): number => contextBudgetFor(localLimits(window, reply)).inputTokens!;
/**
 * MEASURED (see the journal's grid): the large app's turn is refused before any model call when
 * under about 9,400 tokens are left for a request — its instructions, tools, head, the smallest
 * map and one read window do not fit — and the 61-line app's, sent whole, under about 8,650.
 * Every cell of the grid below is on one side of both or the other.
 */
const refusedBeforeAnyCall = (window: number | undefined, reply: number): boolean => usableOf(window, reply) < 8_650;

describe('the browser proof’s apps on small windows (slice 19 — the measurement, and what it pins)', () => {
  it('the fixtures are the sizes the proof names', () => {
    expect(ATLAS.length).toBeGreaterThan(175_000);
    expect(ATLAS.length).toBeLessThan(190_000);
    expect(TALLY.trimEnd().split('\n').length).toBe(61);
  });

  describe.each(APPS)('%s', (app, html, change) => {
    it.each(GRID)('%s: search → read → edit lands as ONE version in ONE conversation — or the turn is refused by name before any call', async (name, window, reply) => {
      const limits = localLimits(window, reply);
      const budget = contextBudgetFor(limits);
      const driven = await driveChange(h, { html, name: app, script: repeat(changeModel(change)), limits });
      const first = driven.chars[0];
      report.push(
        `${app} | ${name} | usable ${budget.inputTokens} | line ${budget.handoffTokens} | first request ${first === undefined ? '— (none sent)' : `${first} chars = ${estimateTokens(first)} tokens`} | requests ${driven.requests.length} | conversations ${driven.allowance.spent.segments} (round trips each: ${driven.perSegment.join(', ') || '—'}) | largest ${Math.max(0, ...driven.chars.map((c) => estimateTokens(c)))} tokens | ${outcomeOf(driven)}`,
      );
      // Whatever the window: no request is ever estimated over what the window leaves for one.
      if (budget.inputTokens !== undefined) for (const chars of driven.chars) expect(estimateTokens(chars)).toBeLessThanOrEqual(budget.inputTokens);
      if (refusedBeforeAnyCall(window, reply)) {
        expect(driven.requests).toHaveLength(0);
        expect(driven.result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE, stopReason: 'not-run' });
        return;
      }
      // THE FINDING, FIXED: on every window that holds the turn at all, the change is one conversation.
      expect(driven.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2, edits: 1 } });
      expect(driven.allowance.spent.segments).toBe(1);
      expect(driven.requests.some(isHandoffNote)).toBe(false);
      expect(driven.db.getAppHtml(driven.appId)).toContain(change.to);
      expect(driven.db.listAppVersions(driven.appId).map((v) => v.version)).toEqual([2, 1]);
      expect(noticeForOutcome(driven.result.outcome)).toBeUndefined();
      // Every request after the first EXTENDS the one before it: the model reads what its tool returned.
      for (let i = 1; i < driven.requests.length; i++) {
        expect(driven.requests[i]!.messages.slice(0, driven.requests[i - 1]!.messages.length)).toEqual(driven.requests[i - 1]!.messages);
        expect(driven.requests[i]!.messages.at(-1)!.role).toBe('tool');
      }
    });

    it.each(GRID)('%s: a read at its cap first, then search → read → edit — still one conversation', async (name, window, reply) => {
      const limits = localLimits(window, reply);
      const driven = await driveChange(h, { html, name: app, script: repeat(changeModel(change, { peek: true })), limits });
      report.push(`${app} (read-heavy) | ${name} | requests ${driven.requests.length} | conversations ${driven.allowance.spent.segments} (round trips each: ${driven.perSegment.join(', ') || '—'}) | ${outcomeOf(driven)}`);
      if (refusedBeforeAnyCall(window, reply)) {
        expect(driven.requests).toHaveLength(0);
        return;
      }
      expect(driven.result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
      expect(driven.allowance.spent.segments).toBe(1);
    });
  });

  it('prints what was measured (MEASURE=1)', () => {
    if (process.env.MEASURE === '1') console.log(`\n${report.join('\n')}\n`);
    expect(report.length).toBeGreaterThan(0);
  });
});

// ───────────────────────────────────────────────────────────── finding 1 — "a fix must make true"

describe('finding 1: the handoff line is measured from what a conversation adds (rule 1)', () => {
  it('declared 24,000 / 8,192, the large app: the change lands as v2 and request 2 is [user, assistant, tool] — the search result is READ, not handed off', async () => {
    const limits = localLimits(24_000, 8_192);
    const budget = contextBudgetFor(limits);
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: repeat(changeModel(ATLAS_CHANGE)), limits });
    // The condition of the finding still holds: the conversation's own first request is within a
    // round trip of the line (9,484) — the old rule handed it off with the search result unread.
    const first = estimateTokens(driven.chars[0]!);
    expect(first).toBeGreaterThan(budget.handoffTokens! - 100);
    expect(estimateTokens(driven.chars[1]!)).toBeGreaterThan(budget.handoffTokens!);
    expect(driven.requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    expect(lastToolResult(driven.requests[1]!)).toMatch(/^\[app search · "function renderBanner" · 1 match\]/);
    expect(driven.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2 } });
    expect(driven.requests).toHaveLength(4);
  });

  it('where the first request is OVER the line (16,384 / 4,096: 9,400 tokens against 7,372) the conversation still runs until the window is full — never one round trip a conversation', async () => {
    const limits = localLimits(16_384, 4_096);
    const budget = contextBudgetFor(limits);
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: repeat(changeModel(ATLAS_CHANGE, { peek: true })), limits });
    expect(estimateTokens(driven.chars[0]!)).toBeGreaterThan(budget.handoffTokens! + 1_500);
    expect(driven.perSegment).toEqual([5]);
    // The read at its cap (2,949 characters here) rode in the conversation with everything else, inside the window.
    expect(Math.max(...driven.chars.map((c) => estimateTokens(c)))).toBeLessThanOrEqual(segmentLimitsFor(budget).fitTokens!);
    expect(driven.result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });

  it('a conversation that would not FIT is what ends: with 9,500 tokens left the large app’s turn makes its one call, cannot carry the result on, and says so by name — the window, not "the most calls"', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: repeat(changeModel(ATLAS_CHANGE)), limits: localLimits(9_500 + 4_096, 4_096) });
    expect(driven.requests).toHaveLength(1);
    expect(driven.result).toMatchObject({ ok: true, stopReason: 'allowance', outcome: { status: 'unchanged', reason: 'no-change', attempted: true, retryable: false } });
    const notice = noticeForOutcome(driven.result.outcome);
    expect(notice?.message).toBe(
      'your app was not changed — the model’s context window (9,500 tokens for a request) filled up before the change was made, and has no room to carry it on beside the builder’s own instructions — a larger window is needed',
    );
    expect(driven.db.listAppVersions(driven.appId).map((v) => v.version)).toEqual([1]);
  });
});

// ───────────────────────────────────────────────────────────── rule 2 — a search survives a handoff

describe('rule 2: a search survives a handoff as a read does', () => {
  const bannerLine = ATLAS.split('\n').findIndex((line) => line.includes('function renderBanner() {')) + 1;
  /** The model searches, and its reply is cut by the output cap after the call ran: the next request is a fresh conversation. */
  const cutSearch: MockTurn = { text: 'Looking for the place.', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: ATLAS_CHANGE.pattern, contextLines: 5 } }], truncated: {} };

  it.each([
    ['24,000 / 8,192', 24_000, 8_192],
    ['16,384 / 4,096', 16_384, 4_096],
  ] as const)('%s: the note carries the place the search found, at its current line — so the fresh conversation READS it, and does not search again', async (_name, window, reply) => {
    const limits = localLimits(window, reply);
    const budget = contextBudgetFor(limits);
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [cutSearch, ...repeat(changeModel(ATLAS_CHANGE))], limits });
    const fresh = driven.requests[1]!;
    expect(isHandoffNote(fresh)).toBe(true);
    const note = String(fresh.messages[0]!.content);
    const carried = /<code_read>\n([\s\S]*?)\n<\/code_read>/.exec(note)?.[1] ?? '';
    expect(carried).toBe(`[app search · "function renderBanner" · 1 match]\n— line ${bannerLine} · match on line ${bannerLine} —\n  function renderBanner() {`);
    // Bounded like the reads: inside one result's cap and the note's own.
    expect(carried.length).toBeLessThanOrEqual(budget.toolResultChars);
    expect(note.length).toBeLessThanOrEqual(Math.floor((budget.handoffTokens! * budget.charsPerToken * HARNESS_LIMITS.noteSharePct) / 100));
    // What the model does next is read that line; the act searched ONCE.
    const calls = driven.requests.flatMap((request) => request.messages).filter((m) => m.role === 'assistant').flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []) : []));
    const second = driven.requests[2]!.messages.find((m) => m.role === 'assistant');
    expect(second?.role === 'assistant' && second.toolCalls?.[0]).toMatchObject({ name: APP_READ_TOOL_NAME, input: { startLine: bannerLine, endLine: bannerLine + 2 } });
    expect(calls.filter((call) => call.name === APP_SEARCH_TOOL_NAME)).toHaveLength(0); // the cut reply is never replayed, and no later reply searched
    expect(driven.result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
    expect(driven.allowance.spent.segments).toBe(2);
  });
});

// ───────────────────────────────────────────────────────────── finding 2 / rule 3 — the tools' caps

describe('finding 2: every read and search result is at most the budget’s share AT THE MOMENT OF THE CALL (rule 3)', () => {
  const peek: MockTurn = { text: 'Reading the top of the file.', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 1, endLine: 4000 } }] };
  const page: MockTurn = { text: '', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 400, endLine: 4400 } }] };
  const wideSearch: MockTurn = { text: '', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: 'of the atlas grid', contextLines: 5, maxHits: 50 } }] };
  const refusal = (max: number): MockTurn => ({ text: '', error: { code: 'PROVIDER_ERROR', message: 'HTTP 400: {"error":{"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error","n_prompt_tokens":99999}}', retryable: false, limit: { kind: 'context', max } } });

  it('after an OVERFLOW that comes once the conversation has grown: the provider names 28,000 tokens, and the next read and search are cut to the lowered budget’s share — the retry is smaller, fits, and the change lands', async () => {
    const declared = localLimits(65_536, 8_192);
    const before = contextBudgetFor(declared);
    const N = 28_000;
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [peek, page, refusal(N), peek, wideSearch, ...repeat(changeModel(ATLAS_CHANGE))], limits: declared });
    // The conversation grew by two reads at the cap of the window it began with (13,762 characters each)…
    expect(lastToolResult(driven.requests[1]!).length).toBeLessThanOrEqual(before.toolResultChars);
    expect(lastToolResult(driven.requests[1]!).length).toBeGreaterThan(before.toolResultChars - 600);
    // …and the third request was refused: C characters did not fit N tokens.
    const C = driven.chars[2]!;
    const ratio = refusalCharsPerToken(C, N, 3);
    expect(ratio).toBeGreaterThan(2); // numbers a real server could produce: a little over two characters a token
    expect(ratio).toBeLessThan(3);
    const lowered = contextBudgetFor(localLimits(N, 8_192), { charsPerToken: ratio });
    expect(lowered.toolResultChars).toBeLessThan(before.toolResultChars / 3);

    const retry = driven.requests[3]!;
    expect(isHandoffNote(retry)).toBe(true);
    // RULE 4: the retry is sized at the refusal's own ratio, and fits N less the reply's reserve.
    expect(driven.chars[3]!).toBeLessThanOrEqual(Math.floor(lowered.inputTokens! * ratio));
    expect(driven.chars[3]!).toBeLessThanOrEqual(Math.floor((C * lowered.inputTokens!) / N));
    // …with a smaller map share and smaller windows: both follow the lowered budget.
    const mapOf = (request: AdapterRequest): string => /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(request.system)?.[1] ?? '';
    expect(mapOf(retry).length).toBeLessThanOrEqual(lowered.mapChars);
    expect(mapOf(retry).length).toBeLessThan(mapOf(driven.requests[0]!).length);
    const recut = /<code_read>\n([\s\S]*?)\n<\/code_read>/.exec(String(retry.messages[0]!.content))?.[1] ?? '';
    expect(recut).toMatch(/^\[app code · lines /);
    expect(recut.length).toBeLessThanOrEqual(lowered.toolResultChars * 2);
    // RULE 3: the SAME tools, asked again — a read of 4,000 lines and a wide search — now answer inside the lowered share.
    const read = lastToolResult(driven.requests[4]!);
    expect(read).toMatch(/continues at line \d+/);
    expect(read.length).toBeLessThanOrEqual(lowered.toolResultChars);
    expect(read.length).toBeGreaterThan(lowered.toolResultChars - 600);
    const search = lastToolResult(driven.requests[5]!);
    expect(search).toMatch(/^\[app search · "of the atlas grid" · \d+\+? matches · showing \d+\]/);
    expect(search.length).toBeLessThanOrEqual(lowered.toolResultChars);
    // PINNED: no request after an overflow is as large as the one refused.
    for (const chars of driven.chars.slice(3)) expect(chars).toBeLessThan(C);
    // C1: nothing of the provider's body is in any later request.
    expect(JSON.stringify(driven.requests.slice(3))).not.toMatch(/exceeds the available context size|exceed_context_size_error|n_prompt_tokens|99999/);
    expect(driven.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2 } });
  });

  it('after a CALIBRATION: a provider that counts two characters a token moves the cap of the very next read — inside the same conversation, whose earlier bytes do not move', async () => {
    const declared = localLimits(65_536, 8_192);
    const assumed = contextBudgetFor(declared);
    const counted = contextBudgetFor(declared, { charsPerToken: 2 });
    expect(counted.toolResultChars).toBeLessThan(assumed.toolResultChars);
    // The provider counts each request at half its characters: two characters a token.
    const counting = (turn: MockTurn): MockScriptEntry => (request) => ({ ...turn, usage: { promptTokens: Math.ceil(requestChars(request) / 2), outputTokens: 5 } });
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [counting(peek), counting(wideSearch), ...repeat(changeModel(ATLAS_CHANGE))], limits: declared });
    const read = lastToolResult(driven.requests[1]!);
    expect(read.length).toBeLessThanOrEqual(counted.toolResultChars);
    expect(read.length).toBeGreaterThan(counted.toolResultChars - 600);
    expect(lastToolResult(driven.requests[2]!).length).toBeLessThanOrEqual(counted.toolResultChars);
    // One conversation: the system text and the tool list are the same bytes on every request of it.
    expect(driven.perSegment).toEqual([driven.requests.length]);
    for (const request of driven.requests) {
      expect(request.system).toBe(driven.requests[0]!.system);
      expect(JSON.stringify(request.tools)).toBe(JSON.stringify(driven.requests[0]!.tools));
    }
    expect(driven.result).toMatchObject({ ok: true, outcome: { status: 'changed', version: 2 } });
  });
});

// ───────────────────────────────────────────────────────────── finding 3 / rule 4 — a first-request refusal

describe('finding 3: after a context refusal of a segment’s FIRST request naming N, the host ends by name — or sends a retry sized at the refusal’s own ratio that fits (rule 4)', () => {
  const BODY = 'HTTP 400: {"error":{"code":400,"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error","n_prompt_tokens":10400,"n_ctx":8192}}';
  const refusal = (max?: number): MockTurn => ({ text: '', error: { code: 'PROVIDER_ERROR', message: BODY, retryable: false, limit: { kind: 'context', ...(max !== undefined ? { max } : {}) } } });
  const PROVIDER_WORDS = /exceeds the available context size|exceed_context_size_error|n_prompt_tokens|n_ctx|10400|HTTP 400/;

  it('the realistic case — an undeclared local model whose server’s window is 8,192: ONE request, then host words that name the window and what the builder needs; the provider’s body is in none of them', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [refusal(8_192), ...repeat(changeModel(ATLAS_CHANGE))], limits: localLimits(undefined, 8_192), changeRequested: true });
    expect(driven.requests).toHaveLength(1);
    expect(driven.result).toMatchObject({ ok: false, code: CONTEXT_WINDOW_TOO_SMALL_CODE, retryable: false, stopReason: 'error', outcome: { status: 'unchanged', reason: 'failed' } });
    const message = driven.result.ok ? '' : driven.result.message;
    expect(message).toBe(
      'the model’s server refused the request as too large for its context window, which it gave as 8,192 tokens, and the builder could not make a request small enough to send: its own instructions and tools take about 9,000 tokens before the app’s outline, the conversation and the reply. Nothing was changed. Load the model with a context window that leaves about 11,000 tokens beside its reply, and declare that window in Settings',
    );
    // C1: the host's words, the provider's NUMBER — and nothing else of its body, anywhere on the result.
    expect(JSON.stringify(driven.result)).not.toMatch(PROVIDER_WORDS);
    expect(driven.db.listAppVersions(driven.appId).map((v) => v.version)).toEqual([1]);
  });

  it('…and a refusal that names no number says so without one', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: Array.from({ length: 8 }, () => refusal()), limits: localLimits(undefined, 8_192) });
    expect(driven.result).toMatchObject({ ok: false, code: CONTEXT_WINDOW_TOO_SMALL_CODE });
    const message = driven.result.ok ? '' : driven.result.message;
    expect(message).toMatch(/^the model’s server refused the request as too large for its context window, and the builder could not make a request small enough to send: /);
    expect(JSON.stringify(driven.result)).not.toMatch(PROVIDER_WORDS);
    for (let i = 1; i < driven.chars.length; i++) expect(driven.chars[i]!).toBeLessThan(driven.chars[i - 1]!);
  });

  // Every window a server might name for this request: the two endings are the ONLY two.
  it.each([4_096, 8_192, 9_000, 10_000, 12_000, 14_000, 16_384, 20_000, 24_000, 28_000, 30_000, 32_000])(
    'the provider names %i tokens: nothing more is sent and the turn ends by name — or what is sent next fits N less the reply’s reserve at the refusal’s ratio; never a request as large as the one refused',
    async (N) => {
      const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [refusal(N), ...repeat(changeModel(ATLAS_CHANGE))], limits: localLimits(undefined, 8_192) });
      const C = driven.chars[0]!;
      const usable = usableOf(N, 8_192);
      if (driven.requests.length === 1) {
        expect(driven.result).toMatchObject({ ok: false, code: CONTEXT_WINDOW_TOO_SMALL_CODE });
        expect(driven.result.ok ? '' : driven.result.message).toContain(`which it gave as ${N.toLocaleString('en-US')} tokens`);
      } else {
        // P is at least N, so C/N is the most characters a token can be: at that ratio the retry fits.
        for (const chars of driven.chars.slice(1)) expect(chars).toBeLessThanOrEqual(Math.floor((C * usable) / N));
        expect(isHandoffNote(driven.requests[1]!)).toBe(true);
      }
      for (const chars of driven.chars.slice(1)) expect(chars).toBeLessThan(C);
      expect(JSON.stringify([driven.result, driven.requests.slice(1)])).not.toMatch(PROVIDER_WORDS);
    },
  );

  it('the staged numbers of the browser proof’s old row (30,237 characters refused at 30,000 tokens — under one character a token) end by name: the request cannot be made to fit what that refusal shows', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [refusal(30_000), ...repeat(changeModel(ATLAS_CHANGE))], limits: localLimits(undefined, 8_192) });
    expect(driven.requests).toHaveLength(1);
    expect(driven.result).toMatchObject({ ok: false, code: CONTEXT_WINDOW_TOO_SMALL_CODE });
  });

  it('a first request made large by the thread’s history CAN be retried: the note carries less history, the map takes a smaller share, and the retry fits — the change lands in the same turn', async () => {
    // A long thread: about 12,000 characters replayed with the first request, on a declared 65,536 / 4,096 window.
    const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), content: `turn ${i} ${'h'.repeat(990)}` }));
    const declared = localLimits(65_536, 4_096);
    const N = 20_000;
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: [refusal(N), ...repeat(changeModel(ATLAS_CHANGE))], limits: declared, history });
    const C = driven.chars[0]!;
    const ratio = refusalCharsPerToken(C, N, 3);
    expect(ratio).toBeGreaterThan(2); // a ratio a real tokenizer has
    const lowered = contextBudgetFor(localLimits(N, 4_096), { charsPerToken: ratio });
    const retry = driven.requests[1]!;
    expect(isHandoffNote(retry)).toBe(true);
    expect(driven.chars[1]!).toBeLessThanOrEqual(Math.floor(lowered.inputTokens! * ratio));
    expect(driven.chars[1]!).toBeLessThan(C);
    // Less history: the newest turns that fit the lowered note, whole — not all twelve.
    const kept = /<earlier_messages>\n([\s\S]*?)\n<\/earlier_messages>/.exec(String(retry.messages[0]!.content))?.[1] ?? '';
    expect(kept).toContain('turn 11 ');
    expect(kept).not.toContain('turn 0 ');
    expect(JSON.stringify(driven.requests.slice(1))).not.toMatch(PROVIDER_WORDS);
    expect(driven.result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2 } });
  });
});

// ───────────────────────────────────────────────────────────── rule 5 — the numbers Settings says

describe('rule 5: the numbers Settings says are the budget table’s rows, tied to what the builder really sends', () => {
  it('the builder’s own instructions and tools measure within a tenth of the row a person is told ("about 9,000 tokens")', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: repeat(changeModel(ATLAS_CHANGE)), limits: localLimits(24_000, 8_192) });
    const request = driven.requests[0]!;
    // The layers, the tool definitions, and the workspace instructions around the map: everything
    // but the app's own part of the block (its head and its map) and the message.
    const block = request.system.slice(request.cachePrefixChars!);
    const instructions = block.slice(block.indexOf('## Working on a large app'));
    const map = /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(instructions)?.[1] ?? '';
    expect(instructions.length).toBeGreaterThan(1_000);
    const own = estimateTokens(request.cachePrefixChars! + JSON.stringify(request.tools).length + instructions.length - map.length);
    expect(Math.abs(own - BUDGET_TABLE.builderOwnTokens.value)).toBeLessThan(BUDGET_TABLE.builderOwnTokens.value / 10);
  });

  it.each(APPS)('with exactly the working room left (%s), a change is ONE conversation — straight to the place, and after a read at its cap', async (app, html, change) => {
    const room = BUDGET_TABLE.workingRoomTokens.value;
    const limits = localLimits(room + 4_096, 4_096);
    expect(contextBudgetFor(limits).inputTokens).toBe(room);
    for (const peek of [false, true]) {
      const driven = await driveChange(h, { html, name: app, script: repeat(changeModel(change, { peek })), limits });
      expect({ peek, segments: driven.allowance.spent.segments, outcome: driven.result.outcome?.status }).toEqual({ peek, segments: 1, outcome: 'changed' });
    }
  });

  it('…and well under it the large app’s turn is not sent at all: 9,300 left is refused before any model call, by name', async () => {
    const driven = await driveChange(h, { html: ATLAS, name: 'Atlas', script: repeat(changeModel(ATLAS_CHANGE)), limits: localLimits(9_300 + 4_096, 4_096) });
    expect(driven.requests).toHaveLength(0);
    expect(driven.result).toMatchObject({ ok: false, code: APP_HTML_TOO_LARGE_CODE });
  });
});

// ───────────────────────────────────────────────────────────── rule 6 — what the turn says

describe('rule 6: a turn’s message is each round trip’s words, a paragraph apart', () => {
  it('"Making the change." does not run into the sentence after it', async () => {
    const driven = await driveChange(h, { html: TALLY, name: 'Tally', script: repeat(changeModel(TALLY_CHANGE)), limits: localLimits(65_536, 16_384) });
    expect(driven.result).toMatchObject({ ok: true, text: `Making the change.\n\n${DONE_TEXT}`, outcome: { status: 'changed', version: 2 } });
  });
});
