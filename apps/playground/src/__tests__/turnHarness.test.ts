// turnHarness.test.ts — TASK-20261221-proven-updates slice 14: the harness's own parts, each alone.
//  - the per-act allowance: one pool, three pins, and what "left" means for each;
//  - the segment runner on the scripted mock: when it ends a segment (the provider's count, else
//    the estimate, plus the tool results no count holds yet), that a segment always makes a call,
//    what each kind of ending leads to, and that a turn with no `next` is one segment;
//  - the act's ledger and the handoff note: built from tool INPUTS, capped, and never from a
//    tool's output or a provider's words.

import { mockAdapter, type AdapterRequest, type AgentTool, type MockScriptEntry, type MockTurn } from '@snugprotocol/adapters';
import { APP_DOC_WRITE_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME } from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import { contextBudgetFor, endsSegment, segmentLimitsFor, type SegmentLimits } from '../agent/contextBudget.js';
import {
  ACT_PINS,
  createActAllowance,
  createActLedger,
  failingWindow,
  loweredTokens,
  renderHandoffNote,
  requestChars,
  runBuilderTurn,
  type Handoff,
  type HarnessNumbers,
  type RunBuilderTurnOptions,
  type TurnSegment,
} from '../agent/turnHarness.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME } from '../agent/workspaceTools.js';

describe('the allowance of one user act', () => {
  it('a segment may begin while a segment, a round trip and tokens are left — and is drawn only then', () => {
    const allowance = createActAllowance({ segments: 2, roundTrips: 3, promptTokens: 1_000 });
    expect(allowance.pins).toEqual({ segments: 2, roundTrips: 3, promptTokens: 1_000 });
    expect(allowance.beginSegment()).toBe(true);
    expect(allowance.beginSegment()).toBe(true);
    expect(allowance.canBegin()).toBe(false);
    expect(allowance.beginSegment()).toBe(false);
    expect(allowance.spent.segments).toBe(2); // a refused draw draws nothing
    expect(allowance.canContinue()).toBe(true);
  });

  it('round trips: the last one may be made, the one after it may not', () => {
    const allowance = createActAllowance({ segments: 9, roundTrips: 3, promptTokens: 1_000_000 });
    allowance.noteRoundTrip(10);
    allowance.noteRoundTrip(10);
    expect(allowance.roundTripsLeft()).toBe(1);
    expect(allowance.canContinue()).toBe(true);
    allowance.noteRoundTrip(10);
    expect(allowance.roundTripsLeft()).toBe(0);
    expect(allowance.canContinue()).toBe(false);
    expect(allowance.canBegin()).toBe(false);
  });

  it('tokens: an act under its ceiling may send again; at or past it, not — and a count that is not a number counts nothing', () => {
    const allowance = createActAllowance({ segments: 9, roundTrips: 99, promptTokens: 100 });
    allowance.noteRoundTrip(99);
    expect(allowance.canContinue()).toBe(true);
    allowance.noteRoundTrip(Number.NaN);
    allowance.noteRoundTrip(-5);
    expect(allowance.spent).toEqual({ segments: 0, roundTrips: 3, promptTokens: 99 });
    allowance.noteRoundTrip(1);
    expect(allowance.canContinue()).toBe(false);
  });

  it('two acts are two pools', () => {
    const one = createActAllowance();
    one.beginSegment();
    expect(createActAllowance().spent.segments).toBe(0);
    expect(one.pins).toEqual(ACT_PINS);
  });
});

describe('lowering a limit', () => {
  it('to the provider’s number when it names a smaller one, else half — never below one', () => {
    expect(loweredTokens(128_000, 40_000)).toBe(40_000);
    expect(loweredTokens(128_000, undefined)).toBe(64_000);
    expect(loweredTokens(128_000, 128_000)).toBe(64_000); // a number that lowers nothing is no help
    expect(loweredTokens(128_000, 500_000)).toBe(64_000);
    expect(loweredTokens(128_000, Number.NaN)).toBe(64_000);
    expect(loweredTokens(128_000, -4)).toBe(64_000);
    expect(loweredTokens(1, undefined)).toBe(1);
  });
});

// ───────────────────────────────────────────────────────────────────────── the segment runner

const echo: AgentTool = { def: { name: 'echo', description: 'echo', inputSchema: { type: 'object', properties: {} } }, run: (input) => String(input.text ?? '') };
const call = (text: string, more: Partial<MockTurn> = {}): MockTurn => ({ text: '', toolCalls: [{ name: 'echo', input: { text } }], ...more });
const SYSTEM = 'stable prefix|per-turn block';

interface Ran {
  requests: AdapterRequest[];
  handoffs: Handoff[];
  run: Awaited<ReturnType<typeof runBuilderTurn>>;
}

async function drive(script: MockScriptEntry[], options: Partial<RunBuilderTurnOptions> & { numbers?: () => HarnessNumbers; noNext?: boolean } = {}): Promise<Ran> {
  const requests: AdapterRequest[] = [];
  const handoffs: Handoff[] = [];
  const first: TurnSegment = { system: SYSTEM, messages: [{ role: 'user', content: 'go' }], tools: [echo] };
  const { noNext, ...rest } = options;
  const run = await runBuilderTurn({
    adapter: mockAdapter(script, { onRequest: (request) => requests.push(request) }),
    signal: new AbortController().signal,
    allowance: createActAllowance(),
    first,
    cachePrefixChars: 'stable prefix'.length,
    numbers: () => ({ handoffTokens: 1_000, charsPerToken: 3, maxOutputTokens: undefined }),
    ...(noNext === true
      ? {}
      : {
          next: (handoff: Handoff) => {
            handoffs.push(handoff);
            return { system: SYSTEM, messages: [{ role: 'user', content: `note ${handoffs.length}: ${handoff.cause}` }], tools: [echo] };
          },
        }),
    ...rest,
  });
  return { requests, handoffs, run };
}

describe('when a segment ends at the handoff line', () => {
  it('a provider that counts ZERO prompt tokens is not believed: the estimate decides, as when no count is given', async () => {
    // The first tool result is 3,300 characters — 1,100 tokens at three a token, over the line of
    // 1,000 — so the second request is over the line by the estimate, and by any true count.
    const zero = { usage: { promptTokens: 0, outputTokens: 1 } };
    const counted = await drive([call('r'.repeat(3_300), zero), call('x', zero), { text: 'done' }]);
    const uncounted = await drive([call('r'.repeat(3_300)), call('x'), { text: 'done' }]);
    expect(uncounted.handoffs).toEqual([{ cause: 'budget', lastError: '', said: '' }]);
    expect(counted.handoffs).toEqual(uncounted.handoffs);
  });

  // (Slice 19, rule 1: a conversation that has made ONE round trip always makes a second, so the
  // line is met here by the second request's count — before, the first's.)
  it('the provider’s count: prompt + reply + the tool results since, at the line → the next round is a fresh segment; one token under → it goes on', async () => {
    // The tool result is 30 characters: 10 tokens at three characters a token.
    const result = 'r'.repeat(30);
    const opening = call('', { usage: { promptTokens: 100, outputTokens: 1 } });
    const at = await drive([opening, call(result, { usage: { promptTokens: 980, outputTokens: 10 } }), { text: 'done' }]);
    expect(at.requests).toHaveLength(3);
    expect(at.handoffs).toEqual([{ cause: 'budget', lastError: '', said: '' }]);
    expect(at.requests[2]!.messages).toEqual([{ role: 'user', content: 'note 1: budget' }]);

    const under = await drive([opening, call(result, { usage: { promptTokens: 979, outputTokens: 10 } }), { text: 'done' }]);
    expect(under.handoffs).toEqual([]);
    expect(under.requests[2]!.messages.length).toBeGreaterThan(1); // the same conversation went on
    expect(under.run).toMatchObject({ ended: 'final', segments: 1, result: { ok: true, text: 'done', stopReason: 'end' } });
  });

  it('no count: the estimate of the request as sent, its reply and the results — at the characters-per-token the caller states', async () => {
    // (Slice 19, rule 1: the line is met by the conversation's SECOND request — see the row above.)
    const turn = call('r'.repeat(300));
    const opening = call('');
    const probe = await drive([opening, turn, { text: 'done' }], { numbers: () => ({ handoffTokens: 1_000_000, charsPerToken: 3, maxOutputTokens: undefined }) });
    const sent = requestChars(probe.requests[1]!);
    const reply = 'echo'.length + JSON.stringify({ text: 'r'.repeat(300) }).length;
    const estimate = (cpt: number): number => Math.ceil(sent / cpt) + Math.ceil(reply / cpt) + Math.ceil(300 / cpt);

    const at = await drive([opening, turn, { text: 'done' }], { numbers: () => ({ handoffTokens: estimate(3), charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(at.handoffs).toHaveLength(1);
    const under = await drive([opening, turn, { text: 'done' }], { numbers: () => ({ handoffTokens: estimate(3) + 1, charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(under.handoffs).toHaveLength(0);
    // A calibrated ratio moves the estimate: at five characters a token the same conversation is smaller.
    const calibrated = await drive([opening, turn, { text: 'done' }], { numbers: () => ({ handoffTokens: estimate(5), charsPerToken: 5, maxOutputTokens: undefined }) });
    expect(calibrated.handoffs).toHaveLength(1);
    expect(estimate(5)).toBeLessThan(estimate(3));
  });

  it('a provider’s count is handed to the caller with what was sent — the calibration', async () => {
    const counted: [number, number][] = [];
    const { requests } = await drive([{ text: 'done', usage: { promptTokens: 77 } }], { onCounted: (chars, tokens) => counted.push([chars, tokens]) });
    expect(counted).toEqual([[requestChars(requests[0]!), 77]]);
  });

  it('a fresh segment always makes at least one call, however far over the line it starts', async () => {
    // (Slice 19, rule 1: over the LINE a conversation now goes on while its next request fits; what
    // ends each of these after its one call is a window their requests do not fit — 4,000 tokens.)
    const heavy = (_request: AdapterRequest, index: number): MockTurn => call(`step ${index}`, { usage: { promptTokens: 5_000, outputTokens: 1 } });
    const { requests, run } = await drive(Array.from({ length: 30 }, () => heavy), { numbers: () => ({ handoffTokens: 1_000, fitTokens: 4_000, charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(requests).toHaveLength(ACT_PINS.segments); // one call per segment, then the pool is empty
    expect(run).toMatchObject({ ended: 'allowance', segments: ACT_PINS.segments, result: { ok: true, stopReason: 'end' } });
  });

  it('with no line there is no handoff; with no `next` there is none either — the turn is one segment', async () => {
    const heavy = call('x', { usage: { promptTokens: 5_000, outputTokens: 1 } });
    const noLine = await drive([heavy, { text: 'done' }], { numbers: () => ({ handoffTokens: undefined, charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(noLine.handoffs).toHaveLength(0);
    expect(noLine.run.segments).toBe(1);
    const single = await drive([heavy, { text: 'done' }], { noNext: true });
    expect(single.requests).toHaveLength(2);
    expect(single.requests[1]!.messages.length).toBeGreaterThan(1);
    expect(single.run).toMatchObject({ ended: 'final', segments: 1 });
  });

  it('every request of every segment carries the cache split, asks for usage, and the lowered reply size once one is set', async () => {
    let max: number | undefined;
    const { requests } = await drive([call('a', { usage: { promptTokens: 5_000 } }), { text: 'done' }], {
      // (Slice 19, rule 1: the second request is a fresh segment's because the first does not FIT — a window of 4,000 tokens.)
      numbers: () => ({ handoffTokens: 1_000, fitTokens: 4_000, charsPerToken: 3, maxOutputTokens: max }),
      onEvent: (event) => {
        if (event.type === 'round_trip') max = 2_048;
      },
    });
    expect(requests.map((r) => [r.cache, r.cachePrefixChars, r.reportUsage, r.maxOutputTokens])).toEqual([
      [true, 13, true, undefined],
      [true, 13, true, 2_048],
    ]);
  });

  it('the text of every segment is one text, a paragraph apart; events carry the act’s round-trip offset', async () => {
    const offsets: number[] = [];
    const { run } = await drive([call('a', { text: 'First.', usage: { promptTokens: 5_000 } }), { text: 'Second.' }], {
      onEvent: (event, offset) => {
        if (event.type === 'round_trip_start') offsets.push(event.index + offset);
      },
    });
    expect(run.result).toMatchObject({ ok: true, text: 'First.\n\nSecond.' });
    expect(offsets).toEqual([0, 1]);
  });
});

// ───────────────────────────────────────────── slice 19 — the line is about what a conversation ADDS

describe('where a conversation ends: past the line AND past its own first request, or when it would not fit (slice 19, rule 1)', () => {
  const limits: SegmentLimits = { handoffTokens: 1_000, growthTokens: 670, fitTokens: 2_000 };

  it('the rule, at ±1 token', () => {
    const ends = (firstTokens: number, nextTokens: number, roundTrips = 2, over = limits): boolean => endsSegment(over, { firstTokens, nextTokens, roundTrips });
    // A first request well under the line: the line itself ends it, as it always did.
    expect(ends(100, 999)).toBe(false);
    expect(ends(100, 1_000)).toBe(true);
    // A first request near the line: the conversation gets its margin first.
    expect(ends(600, 1_269)).toBe(false);
    expect(ends(600, 1_270)).toBe(true);
    // A first request OVER the line: it goes on until first + margin…
    expect(ends(1_200, 1_869)).toBe(false);
    expect(ends(1_200, 1_870)).toBe(true);
    // …or until the next request would not fit, whichever is first.
    expect(ends(1_500, 2_000)).toBe(false);
    expect(ends(1_500, 2_001)).toBe(true);
    // One round trip: only a request that does not FIT ends it.
    expect(ends(100, 1_999, 1)).toBe(false);
    expect(ends(100, 2_000, 1)).toBe(false);
    expect(ends(100, 2_001, 1)).toBe(true);
    // No margin stated: the line alone. No line and no window: nothing ends it.
    expect(ends(900, 1_000, 2, { handoffTokens: 1_000, growthTokens: undefined, fitTokens: undefined })).toBe(true);
    expect(ends(900, 9_999_999, 9, { handoffTokens: undefined, growthTokens: undefined, fitTokens: undefined })).toBe(false);
    expect(ends(900, 2_001, 1, { handoffTokens: undefined, growthTokens: undefined, fitTokens: 2_000 })).toBe(true);
  });

  it('the numbers follow the budget: the line, two thirds of it for the margin, and the window less the smallest result', () => {
    const local = (window: number, output: number): ReturnType<typeof segmentLimitsFor> =>
      segmentLimitsFor(contextBudgetFor({ kind: 'local', model: 'm', limits: { inputTokens: window, outputTokens: output, source: 'known' } }));
    // 24,000 / 8,192 — the window of the browser proof's finding: 15,808 tokens for a request.
    expect(local(24_000, 8_192)).toEqual({ handoffTokens: 9_484, growthTokens: 6_354, fitTokens: 15_608 });
    expect(local(16_384, 4_096)).toEqual({ handoffTokens: 7_372, growthTokens: 4_939, fitTokens: 12_088 });
    // A conversation that starts AT the line may grow to the edge of the window: line + margin is past what fits.
    for (const [window, output] of [[16_384, 4_096], [24_000, 8_192], [32_768, 8_192], [128_000, 16_384], [200_000, 64_000]] as const) {
      const at = local(window, output);
      expect(at.handoffTokens! + at.growthTokens!).toBeGreaterThanOrEqual(at.fitTokens!);
    }
    // A window so large the line is the table's cap: the margin is two thirds of THAT, not of the window.
    expect(local(1_000_000, 128_000)).toEqual({ handoffTokens: 160_000, growthTokens: 107_200, fitTokens: 871_800 });
    // No limits seam: no line and no window.
    expect(segmentLimitsFor(contextBudgetFor(undefined))).toEqual({ handoffTokens: undefined, growthTokens: undefined, fitTokens: undefined });
  });

  it('NO budget handoff while a segment holds only its first request and one round trip, as long as the next request fits — however far over the line it started', async () => {
    // The first request counts 5,000 tokens against a line of 1,000; the window fits 10,000.
    const numbers = (): HarnessNumbers => ({ handoffTokens: 1_000, growthTokens: 670, fitTokens: 10_000, charsPerToken: 3, maxOutputTokens: undefined });
    const { requests, handoffs, run } = await drive([call('a', { usage: { promptTokens: 5_000, outputTokens: 1 } }), { text: 'done' }], { numbers });
    expect(handoffs).toEqual([]);
    expect(requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']); // the model reads what its tool returned
    expect(run).toMatchObject({ ended: 'final', segments: 1, result: { ok: true, text: 'done' } });
    // Even a first round trip that adds MORE than the margin — a 3,000-character result, 1,000 tokens,
    // on a first request under the line — does not end it: a fresh context would gain nothing yet.
    const large = await drive([call('r'.repeat(3_000), { usage: { promptTokens: 500, outputTokens: 10 } }), { text: 'done' }], { numbers });
    expect(large.handoffs).toEqual([]);
    expect(large.requests[1]!.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
    // (The same growth after a SECOND round trip is past the line and the margin, and ends it.)
    const second = await drive([call('a', { usage: { promptTokens: 500, outputTokens: 10 } }), call('r'.repeat(3_000), { usage: { promptTokens: 520, outputTokens: 10 } }), { text: 'done' }], { numbers });
    expect(second.handoffs.map((h) => h.cause)).toEqual(['budget']);
    // …and a next request that would NOT fit ends it even then: the same reply against a window of 5,001.
    const tight = await drive([call('a', { usage: { promptTokens: 5_000, outputTokens: 1 } }), { text: 'done' }], { numbers: () => ({ ...numbers(), fitTokens: 5_001 }) });
    expect(tight.handoffs.map((h) => h.cause)).toEqual(['budget']);
    expect(tight.requests[1]!.messages).toHaveLength(1);
  });

  it('a segment whose first request is over the line goes on, round after round, until it has added the margin — then hands off', async () => {
    // Each round adds 100 tokens to a first request of 1,200 (the line is 1,000, the margin 670).
    const grows = (_request: AdapterRequest, index: number): MockTurn => call('x', { usage: { promptTokens: 1_200 + index * 100, outputTokens: 0 } });
    const numbers = (): HarnessNumbers => ({ handoffTokens: 1_000, growthTokens: 670, fitTokens: 10_000, charsPerToken: 3, maxOutputTokens: undefined });
    const asked: string[] = [];
    const { requests } = await drive([...Array.from({ length: 12 }, () => grows), { text: 'done' }], { numbers, next: (handoff) => (asked.push(handoff.cause), undefined) });
    // 1,200 + 670 = 1,870. The requests counted 1,200 … 1,900 are sent — eight, each extending the
    // one before; after the eighth the next would be 1,901: past the margin, and the segment ends.
    expect(requests.map((r) => r.messages.length)).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
    expect(asked).toEqual(['budget']);
  });

  it('the first request is measured by the estimate when the provider counts nothing — and by the ratio as it stands at the check', async () => {
    const probe = await drive([call('a'), call('b'), { text: 'done' }], { numbers: () => ({ handoffTokens: 1_000_000, charsPerToken: 3, maxOutputTokens: undefined }) });
    const first = Math.ceil(requestChars(probe.requests[0]!) / 3);
    const next = Math.ceil(requestChars(probe.requests[1]!) / 3) + Math.ceil(('echo'.length + JSON.stringify({ text: 'b' }).length) / 3) + 1;
    // A line of 1: only the margin decides. With a margin of exactly what was added it ends; one more and it goes on.
    const at = await drive([call('a'), call('b'), { text: 'done' }], { numbers: () => ({ handoffTokens: 1, growthTokens: next - first, charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(at.handoffs).toHaveLength(1);
    const under = await drive([call('a'), call('b'), { text: 'done' }], { numbers: () => ({ handoffTokens: 1, growthTokens: next - first + 1, charsPerToken: 3, maxOutputTokens: undefined }) });
    expect(under.handoffs).toHaveLength(0);
  });

  it('nothing as large as a refused request is sent again: over the ceiling a refusal left, the segment ends whatever the line says', async () => {
    const probe = await drive([call('a'), { text: 'done' }]);
    const next = requestChars(probe.requests[0]!) + 'echo'.length + JSON.stringify({ text: 'a' }).length + 1;
    const numbers = (ceilingChars: number) => (): HarnessNumbers => ({ handoffTokens: 1_000_000, ceilingChars, charsPerToken: 3, maxOutputTokens: undefined });
    const at = await drive([call('a'), { text: 'done' }], { numbers: numbers(next) });
    expect(at.handoffs).toHaveLength(0); // exactly at the ceiling: it is sent
    const over = await drive([call('a'), { text: 'done' }], { numbers: numbers(next - 1) });
    expect(over.handoffs.map((h) => h.cause)).toEqual(['budget']);
  });

  it('a refusal hands the caller what was sent, in characters — what the refusal shows about the estimate', async () => {
    const seen: [string, number | undefined, number, number][] = [];
    const refused: MockTurn = { text: '', error: { code: 'E', message: 'body', retryable: false, limit: { kind: 'context', max: 9_000 } } };
    const { requests } = await drive([refused, { text: 'done' }], { onLimit: (limit, filledTokens, sentChars) => seen.push([limit.kind, limit.max, filledTokens, sentChars]) });
    const sent = requestChars(requests[0]!);
    expect(seen).toEqual([['context', 9_000, Math.ceil(sent / 3), sent]]);
  });
});

describe('what a turn SAID is each round trip’s text, a paragraph apart (slice 19, rule 6)', () => {
  it('in the result and in what streams: no round trip’s words run into the next one’s', async () => {
    const deltas: string[] = [];
    const { run } = await drive([call('a', { text: 'Making the change.' }), call('b'), { text: 'The heading now reads Tally two.' }], {
      numbers: () => ({ handoffTokens: undefined, charsPerToken: 3, maxOutputTokens: undefined }),
      onDelta: (delta) => deltas.push(delta),
    });
    expect(run.result).toMatchObject({ ok: true, text: 'Making the change.\n\nThe heading now reads Tally two.' });
    expect(deltas.join('')).toBe('Making the change.\n\nThe heading now reads Tally two.');
  });

  it('across segments too, once — and a failed round keeps what was said before it', async () => {
    const twoSegments = await drive([call('a', { text: 'First.', usage: { promptTokens: 5_000 } }), call('b', { text: 'Second.' }), { text: 'Third.' }], {
      numbers: () => ({ handoffTokens: 1_000, fitTokens: 4_000, charsPerToken: 3, maxOutputTokens: undefined }),
    });
    expect(twoSegments.run.segments).toBe(2);
    expect(twoSegments.run.result).toMatchObject({ ok: true, text: 'First.\n\nSecond.\n\nThird.' });
    const failed = await drive([call('a', { text: 'One.' }), call('b', { text: 'Two.' }), { text: '', error: { code: 'E', message: 'down', retryable: true } }], { noNext: true });
    expect(failed.run.result).toMatchObject({ ok: false, partialText: 'One.Two.' }); // the loop's own partial text, untouched
  });
});

describe('what each ending leads to', () => {
  it('a cut call: the next segment, told which call — and with no `next`, the cut reply as it was', async () => {
    const cut: MockTurn = { ...call('whole'), truncated: { cutCall: { name: 'echo' } } };
    const { handoffs, requests, run } = await drive([cut, { text: 'done' }]);
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]!.cause).toBe('cut');
    expect(handoffs[0]!.lastError).toBe('Your last reply was cut off by the output limit inside a call to the echo tool. That call was NOT applied — the 1 call before it in the same reply was. Make that change again, as smaller edits.');
    expect(requests).toHaveLength(2);
    expect(run.result).toMatchObject({ ok: true, stopReason: 'end' });

    const single = await drive([cut, { text: 'never' }], { noNext: true });
    expect(single.requests).toHaveLength(1);
    expect(single.run).toMatchObject({ ended: 'final', result: { ok: true, stopReason: 'max_tokens', truncated: { cutCall: { name: 'echo' } } } });
  });

  it('a reply cut after whole calls: with a `next` it is not replayed; with none the loop goes on as it always did', async () => {
    const cut: MockTurn = { ...call('whole'), truncated: {} };
    const handed = await drive([cut, { text: 'done' }]);
    expect(handed.handoffs.map((h) => h.cause)).toEqual(['cut']);
    expect(handed.requests[1]!.messages).toHaveLength(1);
    const single = await drive([cut, { text: 'done' }], { noNext: true });
    expect(single.requests[1]!.messages.length).toBeGreaterThan(1);
    expect(single.run.result).toMatchObject({ ok: true, text: 'done', stopReason: 'end' });
  });

  // Fix 1, ruling 1: where the runner has a `next`, a cut reply ends its segment whether or not
  // the act has another segment to hand it to.
  it('a reply cut after whole calls with NO segment left: the act ends there — the reply is not sent back, `next` is not asked, and its call ran', async () => {
    const ran: string[] = [];
    const tool: AgentTool = {
      ...echo,
      run: (input) => {
        ran.push(String(input.text));
        return 'ok';
      },
    };
    const cut: MockTurn = { ...call('whole', { text: 'Cut he' }), truncated: {} };
    for (const drawn of [0, 5]) {
      // The last segment of a pool of one; and the sixth of the act's six, five drawn before the run.
      const allowance = createActAllowance(drawn === 0 ? { ...ACT_PINS, segments: 1 } : ACT_PINS);
      for (let i = 0; i < drawn; i++) allowance.beginSegment();
      ran.length = 0;
      const { requests, handoffs, run } = await drive([cut, { text: 'never' }], { allowance, first: { system: SYSTEM, messages: [{ role: 'user', content: 'go' }], tools: [tool] } });
      expect(requests).toHaveLength(1);
      expect(handoffs).toEqual([]);
      expect(ran).toEqual(['whole']);
      expect(run).toEqual({ ended: 'allowance', segments: 1, result: { ok: true, text: 'Cut he', stopReason: 'end' } });
      expect(allowance.canBegin()).toBe(false);
    }
  });

  it('…and a cut reply whose next segment cannot be built stays a cut: the turn’s own ending, not sent back either', async () => {
    const cut: MockTurn = { ...call('whole', { text: 'Cut he' }), truncated: {} };
    const { requests, run } = await drive([cut, { text: 'never' }], { next: () => undefined });
    expect(requests).toHaveLength(1);
    expect(run).toEqual({ ended: 'final', segments: 1, result: { ok: true, text: 'Cut he', stopReason: 'max_tokens' } });
  });

  it('a context refusal: the caller lowers the budget BEFORE the next segment is built; with no `next` the error stands', async () => {
    const order: string[] = [];
    const refused: MockTurn = { text: '', error: { code: 'E', message: 'secret words', retryable: false, limit: { kind: 'context', max: 9_000 } } };
    const { handoffs, run } = await drive([refused, { text: 'done' }], {
      onLimit: (limit) => order.push(`limit ${limit.kind} ${limit.max}`),
      next: (handoff) => {
        order.push(`next ${handoff.cause}`);
        return { system: SYSTEM, messages: [{ role: 'user', content: handoff.lastError }], tools: [echo] };
      },
    });
    expect(order).toEqual(['limit context 9000', 'next overflow']);
    expect(handoffs).toEqual([]);
    expect(run.result).toMatchObject({ ok: true, text: 'done' });
    const single = await drive([refused], { noNext: true });
    expect(single.run).toMatchObject({ ended: 'final', result: { ok: false, code: 'E' } });
  });

  it('what the note is told of a limit is its kind and a number — never the provider’s words', async () => {
    const refused: MockTurn = { text: '', error: { code: 'E', message: 'sk-live-SECRET in the body', retryable: false, limit: { kind: 'context', max: 9_000 } } };
    const { handoffs } = await drive([refused, { text: 'done' }]);
    expect(handoffs[0]!.lastError).toBe('The provider refused the last request as too large for the model’s context (the limit it named: 9,000 tokens). Nothing of that request was answered: if you were waiting for a tool’s result, ask for it again.');
  });

  it('the next segment cannot be built: the run ends where it is, with what it has', async () => {
    // (Slice 19, rule 1: the segment ends after its one call because its next request does not fit — a window of 4,000 tokens.)
    const { run, requests } = await drive([call('a', { text: 'So far.', usage: { promptTokens: 5_000 } }), { text: 'never' }], {
      next: () => undefined,
      numbers: () => ({ handoffTokens: 1_000, fitTokens: 4_000, charsPerToken: 3, maxOutputTokens: undefined }),
    });
    expect(requests).toHaveLength(1);
    expect(run).toMatchObject({ ended: 'allowance', result: { ok: true, text: 'So far.', stopReason: 'end' } });
  });

  it('a caller’s smaller cap on one segment keeps the loop’s own ending', async () => {
    const { run, requests } = await drive(Array.from({ length: 10 }, () => call('x')), { noNext: true, maxSegmentRoundTrips: 3 });
    expect(requests).toHaveLength(3);
    expect(run.result).toMatchObject({ ok: false });
  });
});

// ───────────────────────────────────────────────────────────────────────── the ledger and the note

const FILE = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n');

describe('the act’s ledger is built from tool inputs', () => {
  it('edits and writes, in order, each side clamped to one line', () => {
    const ledger = createActLedger();
    ledger.noteChange(FILE, FILE.replace('line 3', 'row 3'), { edits: [{ oldString: 'line 3', newString: 'row 3' }] });
    ledger.noteChange(FILE, FILE, { edits: [{ oldString: 'a\n  b', newString: '' }, { oldString: 'x'.repeat(500), newString: 'y' }] });
    ledger.noteChange(FILE, 'new file', { title: 'Second try' });
    expect(ledger.changeCount).toBe(3);
    const text = ledger.changes(10_000).split('\n');
    expect(text[0]).toBe('1. edit — replaced “line 3” with “row 3”');
    expect(text[1]).toMatch(/^2\. edit — removed “a b”; replaced “x{119}…” with “y”$/);
    expect(text[2]).toBe('3. whole-file write — 8 characters, titled “Second try”');
  });

  it('a ledger longer than its room keeps the newest and counts the rest', () => {
    const ledger = createActLedger();
    for (let i = 0; i < 20; i++) ledger.noteChange(FILE, FILE, { edits: [{ oldString: `old ${i}`, newString: `new ${i}` }] });
    const text = ledger.changes(200);
    expect(text.length).toBeLessThanOrEqual(200 + 90);
    expect(text).toMatch(/^\(1[5-9] earlier entries are not listed — they are in the draft all the same\)\n/);
    expect(text).toContain('20. edit — replaced “old 19” with “new 19”');
    expect(text).not.toContain('“old 0”');
  });

  it('effects: a schema statement, a doc and a contract the tool ACCEPTED — never one it refused, and never a tool’s own output', () => {
    const ledger = createActLedger();
    ledger.noteToolResult(SCHEMA_APPLY_TOOL_NAME, { statements: ['CREATE TABLE a (id INTEGER)', ''] }, 'Applied 1 statement(s). SECRET-OUTPUT');
    ledger.noteToolResult(SCHEMA_APPLY_TOOL_NAME, { statements: ['CREATE TABLE b (id INTEGER)'] }, 'Error: near "TABEL"');
    ledger.noteToolResult(APP_DOC_WRITE_TOOL_NAME, { slug: 'overview', content: 'DOC BODY' }, 'Updated app doc "overview".');
    ledger.noteToolResult(RUNTIME_CONTRACT_WRITE_TOOL_NAME, { overview: 'x' }, 'Staged the runtime contract');
    ledger.noteToolResult('provider_fetch', { url: 'https://example.test' }, 'CONNECTION-DATA');
    ledger.noteEffect('staged a schedule suggestion for the user to accept');
    const text = ledger.effects(10_000);
    expect(text.split('\n')).toHaveLength(4);
    expect(text).toContain('CREATE TABLE a (id INTEGER)');
    expect(text).toContain('wrote the app doc “overview”');
    expect(text).toContain('staged the app’s runtime contract');
    expect(text).toContain('staged a schedule suggestion');
    expect(text).not.toMatch(/TABLE b|SECRET-OUTPUT|DOC BODY|CONNECTION-DATA|example\.test/);
  });

  it('the last note is the model’s newest text that says something', () => {
    const ledger = createActLedger();
    ledger.noteReply('The plan.');
    ledger.noteReply('   ');
    ledger.noteReply('');
    expect(ledger.lastNote).toBe('The plan.');
  });

  it('reads are cut again from the file as it is: lines above an edit stay, lines below it move, a rewrite keeps only the names', () => {
    const ledger = createActLedger();
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 2, endLine: 4 });
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 30, endLine: 32 });
    ledger.noteToolCall('echo', { startLine: 1, endLine: 2 });
    const after = FILE.replace('line 10', 'line 10\nadded a\nadded b');
    ledger.noteChange(FILE, after, { edits: [{ oldString: 'line 10', newString: 'line 10\nadded a\nadded b' }] });
    const text = ledger.reads(after, { maxChars: 10_000, maxResultChars: 2_000 });
    expect(text).toMatch(/lines 2–4 of 42\]\nline 2\nline 3\nline 4/);
    expect(text).toMatch(/lines 32–34 of 42\]\nline 30\nline 31\nline 32/);
    expect(text.indexOf('lines 2–4')).toBeLessThan(text.indexOf('lines 32–34')); // oldest first
    ledger.noteChange(after, 'x\ny', { title: 't' });
    expect(ledger.reads('x\ny', { maxChars: 10_000, maxResultChars: 2_000 })).toBe('');
  });

  // Slice 19, rule 2: the browser proof's model searched, was handed to a fresh context, and was shown nothing.
  it('a SEARCH survives too: it is run again on the file as it is, so its places are at current line numbers — bounded like a read, and never the old result', () => {
    const ledger = createActLedger();
    ledger.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: 'line 30', contextLines: 5, maxHits: 50 });
    const first = ledger.reads(FILE, { maxChars: 10_000, maxResultChars: 2_000 });
    expect(first).toBe('[app search · "line 30" · 1 match]\n— line 30 · match on line 30 —\nline 30');
    // Two lines are added above it: the same search now names line 32.
    const after = FILE.replace('line 10', 'line 10\nadded a\nadded b');
    ledger.noteChange(FILE, after, { edits: [{ oldString: 'line 10', newString: 'line 10\nadded a\nadded b' }] });
    expect(ledger.reads(after, { maxChars: 10_000, maxResultChars: 2_000 })).toContain('— line 32 · match on line 32 —\nline 30');
    // In order with the reads, oldest first; the same search asked twice is kept once.
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 2, endLine: 3 });
    ledger.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: 'line 30' });
    const both = ledger.reads(after, { maxChars: 10_000, maxResultChars: 2_000 });
    expect(both.match(/\[app search · /g)).toHaveLength(1);
    expect(both.indexOf('[app code · ')).toBeLessThan(both.indexOf('[app search · '));
    // A whole-file write keeps a search (its text may still be there) as it keeps a read by name.
    ledger.noteChange(after, 'x\nline 30\ny', { title: 't' });
    expect(ledger.reads('x\nline 30\ny', { maxChars: 10_000, maxResultChars: 2_000 })).toBe('[app search · "line 30" · 1 match]\n— line 2 · match on line 2 —\nline 30');
  });

  it('a search in a note says WHERE, briefly: eight places at most, no lines around them, inside the room it is given — and an input the tool refuses is not shown', () => {
    // Two hundred places, each two lines from the next (places on neighbouring lines are shown as one).
    const many = Array.from({ length: 600 }, (_, i) => (i % 3 === 0 ? `row ${i} says hello ${'·'.repeat(150)}` : `quiet ${i}`)).join('\n');
    const ledger = createActLedger();
    ledger.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: 'hello', contextLines: 5, maxHits: 50 });
    const text = ledger.reads(many, { maxChars: 10_000, maxResultChars: 2_000 });
    expect(text.split('\n')[0]).toBe('[app search · "hello" · 200 matches · showing 8]');
    expect(text).toContain('⟦192 more matches not shown');
    expect(text.split('\n').filter((line) => line.startsWith('row '))).toHaveLength(8);
    expect(text).not.toContain('quiet '); // the matching lines alone: none around them, whatever the call had asked for
    expect(text.length).toBeLessThanOrEqual(2_000);
    // Inside a smaller room: fewer places, never more characters than it was given.
    const tight = ledger.reads(many, { maxChars: 700, maxResultChars: 2_000 });
    expect(tight.length).toBeLessThanOrEqual(700);
    expect(tight).toMatch(/^\[app search · "hello" · 200 matches · showing [1-3]\]/);
    // With no room for the smallest result, nothing is shown.
    expect(ledger.reads(many, { maxChars: 500, maxResultChars: 2_000 })).toBe('');
    const refused = createActLedger();
    refused.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: 'x'.repeat(500) });
    refused.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: '' });
    refused.noteToolCall(APP_SEARCH_TOOL_NAME, { pattern: 42 });
    expect(refused.reads(many, { maxChars: 10_000, maxResultChars: 2_000 })).toBe('');
  });

  it('reads that do not fit their room are left out whole, newest kept', () => {
    const ledger = createActLedger();
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 1, endLine: 20 });
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 21, endLine: 40 });
    const text = ledger.reads(FILE, { maxChars: 700, maxResultChars: 2_000 });
    expect(text).toContain('line 40');
    expect(text).not.toContain('line 1\n');
  });
});

// Fix 1, ruling 2. A remembered read is shown again as "what you had read, as it is now": after an
// edit it is the lines of that read which are still in the file, at the numbers they have now —
// with what was written INSIDE it. The two corners the slice's first verification found (an edit
// that reaches from above the read into it; a read whose every line is gone) are the first rows;
// the rows after them were right before and stay as they were.
describe('a read by line numbers, after an edit, is the lines of it that are still there (AC17)', () => {
  const lines = (from: number, to: number): string[] => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => `line ${from + i}`);
  /** `file` with its lines `from`–`to` replaced by `put`: none → deleted; `to = from − 1` → `put` is inserted before line `from`. */
  const splice = (file: string, from: number, to: number, put: readonly string[]): string => {
    const all = file.split('\n');
    all.splice(from - 1, to - from + 1, ...put);
    return all.join('\n');
  };
  type Step = [from: number, to: number, put: readonly string[]];
  type Shown = { range: string; code: string[] };
  /** What the note shows of a read of `read` after each of `steps` in turn, one edit a step: the header's line range and the code under it. `undefined` — nothing. */
  const recut = (read: [number, number], ...steps: Step[]): Shown | undefined => {
    const ledger = createActLedger();
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: read[0], endLine: read[1] });
    let file = FILE;
    for (const [from, to, put] of steps) {
      const next = splice(file, from, to, put);
      ledger.noteChange(file, next, { edits: [{ oldString: file.split('\n').slice(from - 1, to).join('\n'), newString: put.join('\n') }] });
      file = next;
    }
    const text = ledger.reads(file, { maxChars: 10_000, maxResultChars: 4_000 });
    if (text === '') return undefined;
    const [header, ...code] = text.split('\n');
    return { range: /^\[app code · lines? (\d+(?:–\d+)?) of \d+\]$/.exec(header!)?.[1] ?? `unreadable header: ${header}`, code };
  };
  const NEW = ['new a', 'new b'];

  it('the helper cuts FILE as it says', () => {
    expect(splice(FILE, 5, 12, NEW).split('\n')).toEqual([...lines(1, 4), ...NEW, ...lines(13, 40)]);
    expect(splice(FILE, 8, 25, []).split('\n')).toEqual([...lines(1, 7), ...lines(26, 40)]);
    expect(splice(FILE, 15, 14, NEW).split('\n')).toEqual([...lines(1, 14), ...NEW, ...lines(15, 40)]);
    expect(recut([10, 20])).toEqual({ range: '10–20', code: lines(10, 20) });
  });

  describe('the two corners', () => {
    it('an edit that reaches from above the read into it keeps the lines that are still there: read 10–20, then lines 5–12 become two lines → 13–20, now at 7–14', () => {
      expect(recut([10, 20], [5, 12, NEW])).toEqual({ range: '7–14', code: lines(13, 20) });
    });

    it('a read whose every line was deleted is dropped: read 10–20, then lines 8–25 are deleted → nothing, not the line that now sits at 10', () => {
      expect(recut([10, 20], [8, 25, []])).toBeUndefined();
    });
  });

  describe('…and their neighbours', () => {
    const rows: [string, [number, number], Step, Shown | undefined][] = [
      ['the same reach from above, as a pure deletion (5–12 deleted)', [10, 20], [5, 12, []], { range: '5–12', code: lines(13, 20) }],
      ['an edit that reaches from inside the read past its END keeps the lines above it (18–25 become two)', [10, 20], [18, 25, NEW], { range: '10–17', code: lines(10, 17) }],
      ['…as a pure deletion (18–25 deleted)', [10, 20], [18, 25, []], { range: '10–17', code: lines(10, 17) }],
      ['…and when what is written is longer than what it replaced (18–25 become twelve lines)', [10, 20], [18, 25, lines(101, 112)], { range: '10–17', code: lines(10, 17) }],
      ['every line replaced by other code, from above to below (8–25 become two)', [10, 20], [8, 25, NEW], undefined],
      ['exactly the read’s lines deleted (10–20)', [10, 20], [10, 20, []], undefined],
      ['deleted from its first line to below it (10–25)', [10, 20], [10, 25, []], undefined],
      ['deleted from above it to its last line (8–20)', [10, 20], [8, 20, []], undefined],
      ['a one-line read whose line is deleted', [10, 10], [10, 10, []], undefined],
      ['a deletion that ends on the line above the read moves it whole (5–9 deleted)', [10, 20], [5, 9, []], { range: '5–15', code: lines(10, 20) }],
      ['a deletion that starts on the line below the read leaves it (21–30 deleted)', [10, 20], [21, 30, []], { range: '10–20', code: lines(10, 20) }],
    ];
    it.each(rows)('%s', (_name, read, step, shown) => {
      expect(recut(read, step)).toEqual(shown);
    });
  });

  describe('what was already exact stays exact', () => {
    const rows: [string, Step, Shown][] = [
      ['lines inserted above (before line 5)', [5, 4, NEW], { range: '12–22', code: lines(10, 20) }],
      ['lines deleted above (3–4)', [3, 4, []], { range: '8–18', code: lines(10, 20) }],
      ['lines replaced above, by fewer (2–6 become two)', [2, 6, NEW], { range: '7–17', code: lines(10, 20) }],
      ['lines inserted inside (before line 15): the read grows around them', [15, 14, NEW], { range: '10–22', code: [...lines(10, 14), ...NEW, ...lines(15, 20)] }],
      ['lines deleted inside (14–15): it shrinks', [14, 15, []], { range: '10–18', code: [...lines(10, 13), ...lines(16, 20)] }],
      ['lines replaced inside (12–17 become two)', [12, 17, NEW], { range: '10–16', code: [...lines(10, 11), ...NEW, ...lines(18, 20)] }],
      ['lines inserted below (before line 25)', [25, 24, NEW], { range: '10–20', code: lines(10, 20) }],
      ['lines deleted below (25–26)', [25, 26, []], { range: '10–20', code: lines(10, 20) }],
      ['its first line replaced by two', [10, 10, NEW], { range: '10–21', code: [...NEW, ...lines(11, 20)] }],
      ['its first line deleted', [10, 10, []], { range: '10–19', code: lines(11, 20) }],
      ['lines inserted at its first line (before line 10): they open it', [10, 9, NEW], { range: '10–22', code: [...NEW, ...lines(10, 20)] }],
      ['its last line replaced by two', [20, 20, NEW], { range: '10–21', code: [...lines(10, 19), ...NEW] }],
      ['its last line deleted', [20, 20, []], { range: '10–19', code: lines(10, 19) }],
      ['lines inserted before its last line', [20, 19, NEW], { range: '10–22', code: [...lines(10, 19), ...NEW, 'line 20'] }],
      ['lines inserted after its last line (before line 21): not part of it', [21, 20, NEW], { range: '10–20', code: lines(10, 20) }],
      ['exactly its lines replaced by other code: what was written in their place', [10, 20, NEW], { range: '10–11', code: NEW }],
    ];
    it.each(rows)('%s', (_name, step, shown) => {
      expect(recut([10, 20], step)).toEqual(shown);
    });
  });

  it('edit after edit: each moves the read from where the one before left it', () => {
    // Two lines go in above it (it is at 12–22); its own "line 14" and "line 15" come out (12–20);
    // then the reach from above — the lines now at 8–13, "line 6" to "line 11", become two.
    expect(recut([10, 20], [5, 4, NEW], [16, 17, []], [8, 13, NEW])).toEqual({ range: '10–16', code: ['line 12', 'line 13', ...lines(16, 20)] });
  });

  it('among lines that repeat, no line is counted both above the change and below it: two of three equal lines go, and a read of the first two keeps the first', () => {
    const before = ['top', 'same', 'same', 'same', 'end'].join('\n');
    const after = ['top', 'same', 'end'].join('\n');
    const ledger = createActLedger();
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 2, endLine: 3 });
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 5, endLine: 5 });
    ledger.noteChange(before, after, { edits: [{ oldString: 'same\nsame\nsame', newString: 'same' }] });
    expect(ledger.reads(after, { maxChars: 10_000, maxResultChars: 4_000 })).toBe('[app code · line 2 of 3]\nsame\n\n[app code · line 3 of 3]\nend');
  });

  it('several edits in ONE call are followed one by one: a read between two of them is moved by the one above it, not lost between them', () => {
    const ledger = createActLedger();
    ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 10, endLine: 20 });
    // One call: two lines become one at line 5 (a line fewer above the read), and line 30 is rewritten below it.
    const after = FILE.replace('line 5\nline 6\n', 'line five-six\n').replace('line 30', 'line thirty');
    ledger.noteChange(FILE, after, { edits: [{ oldString: 'line 5\nline 6\n', newString: 'line five-six\n' }, { oldString: 'line 30', newString: 'line thirty' }] });
    const text = ledger.reads(after, { maxChars: 10_000, maxResultChars: 4_000 });
    expect(text.split('\n')).toEqual(['[app code · lines 9–19 of 39]', ...lines(10, 20)]);
  });

  describe('…and a call whose edits cannot be followed one by one is ONE change from its first line to its last: a read inside it is dropped, one outside it is exact', () => {
    const merged = FILE.replace('line 5\nline 6\n', 'line five-six\n').replace('line 30', 'line thirty');
    const merge = { oldString: 'line 5\nline 6\n', newString: 'line five-six\n' };
    const rewrite = { oldString: 'line 30', newString: 'line thirty' };
    const rows: [string, string, { oldString: string; newString: string }[], string[]][] = [
      // The first input is not in the text at all.
      ['an input that does not apply', merged, [{ oldString: 'no such text', newString: 'x' }, rewrite], ['[app code · lines 32–35 of 39]', ...lines(33, 36)]],
      // Both inputs apply — and the text they were said to produce has "line 2" gone as well.
      ['inputs that apply but do not arrive at the text', merged.replace('line 2\n', ''), [merge, rewrite], ['[app code · lines 31–34 of 38]', ...lines(33, 36)]],
    ];
    it.each(rows)('%s', (_name, after, edits, shown) => {
      const ledger = createActLedger();
      ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 10, endLine: 20 });
      ledger.noteToolCall(APP_READ_TOOL_NAME, { startLine: 33, endLine: 36 });
      ledger.noteChange(FILE, after, { edits });
      expect(ledger.reads(after, { maxChars: 10_000, maxResultChars: 4_000 }).split('\n')).toEqual(shown);
    });
  });
});

describe('the handoff note', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `message ${i} ${'m'.repeat(300)}` }));
  const ledger = (): ReturnType<typeof createActLedger> => {
    const l = createActLedger();
    l.noteReply('p'.repeat(6_000));
    l.noteChange(FILE, FILE, { edits: [{ oldString: 'one', newString: 'two' }] });
    l.noteToolCall(APP_READ_TOOL_NAME, { startLine: 1, endLine: 5 });
    return l;
  };

  it('inside its cap: the request and the last error whole, the plan clamped, the newest history that fits', () => {
    const note = renderHandoffNote({ cause: 'cut', request: 'do it', history, ledger: ledger(), draftHtml: FILE, includeReads: true, lastError: 'what was cut', maxChars: 7_500, maxResultChars: 2_000 });
    expect(note.length).toBeLessThanOrEqual(7_500);
    expect(note).toContain('<user_request>\ndo it\n</user_request>');
    expect(note).toContain('<last_error>\nwhat was cut\n</last_error>');
    expect(note).toContain(`${'p'.repeat(4_000)}\n…[the rest of this note is not shown]`);
    expect(note).toContain('1. edit — replaced “one” with “two”');
    expect(note).toContain('lines 1–5 of 40]\nline 1');
    expect(note).toContain('message 9 ');
    expect(note).not.toContain('message 0 ');
    // One character of room less than the kept history needs drops the oldest kept message, whole.
    const kept = (text: string): number => (text.match(/message \d /g) ?? []).length;
    const tighter = renderHandoffNote({ cause: 'cut', request: 'do it', history, ledger: ledger(), draftHtml: FILE, includeReads: true, lastError: 'what was cut', maxChars: note.length - 1, maxResultChars: 2_000 });
    expect(kept(tighter)).toBe(kept(note) - 1);
  });

  it('with no cap everything rides; with `includeReads: false` no window does; an extra window is added as given', () => {
    const all = renderHandoffNote({ cause: 'held', request: 'do it', history, ledger: ledger(), draftHtml: FILE, includeReads: false, extraReads: 'THE FAILING WINDOW', lastError: 'reasons', maxResultChars: 2_000 });
    expect(all).toContain('p'.repeat(6_000));
    expect(all).toContain('message 0 ');
    expect(all).toContain('<code_read>\nTHE FAILING WINDOW\n</code_read>');
    expect(all).not.toContain('lines 1–5');
  });

  it('never carries an app map: the per-turn block does', () => {
    expect(renderHandoffNote({ cause: 'budget', request: 'r', history: [], ledger: createActLedger(), includeReads: false, lastError: '', maxResultChars: 2_000 })).not.toContain('<app_map>');
  });
});

describe('the failing window of a held draft', () => {
  it('is cut around the first reason that names a line, under the file’s own numbers', () => {
    const text = failingWindow(FILE, ['Script error.', 'TypeError: x (line 20)'], 4_000);
    expect(text).toMatch(/^The part of the draft the start-up check’s error points into/);
    expect(text).toMatch(/lines 6–26 of 40\]\nline 6\n/);
    expect(text).toContain('line 26');
  });

  it('no line reported, or a line past the file: no window', () => {
    expect(failingWindow(FILE, ['Script error.'], 4_000)).toBe('');
    expect(failingWindow(FILE, undefined, 4_000)).toBe('');
    expect(failingWindow(FILE, ['x (line 999)'], 4_000)).toMatch(/lines 40–40 of 40|^$/);
  });
});
