// contextBudget.test.ts — TASK-20261221-proven-updates AC13, AC19 (slice 11): the budgets a
// builder turn works inside are DERIVED from the resolved model's limits — the whole-file share,
// the history share, the tool-result cap, the map's room, the handoff line — and every number
// that is not derived sits in ONE table with its reason. Pure: no model call, no store, no key.

import { modelLimits } from '@snugprotocol/adapters';
import { describe, expect, it } from 'vitest';

import {
  BUDGET_TABLE,
  appViewFor,
  calibrateCharsPerToken,
  contextBudgetFor,
  estimateTokens,
  fitHistory,
  messagesChars,
  refusalCharsPerToken,
  workspaceRoomChars,
  type TurnLimits,
} from '../agent/contextBudget.js';
import { WORKSPACE_CAPS } from '../agent/workspaceTools.js';

const known = (kind: TurnLimits['kind'], inputTokens: number | undefined, outputTokens: number | undefined): TurnLimits => ({
  kind,
  model: 'm',
  limits: { ...(inputTokens !== undefined ? { inputTokens } : {}), ...(outputTokens !== undefined ? { outputTokens } : {}), source: 'known' },
});
const table = (kind: TurnLimits['kind'], model: string): TurnLimits => ({ kind, model, limits: modelLimits(kind, model) });

describe('the budget table — every fixed number has its reason beside it (AC19)', () => {
  it('each row is a positive number and a sentence that says why', () => {
    const rows = Object.entries(BUDGET_TABLE);
    expect(rows.length).toBeGreaterThanOrEqual(12);
    for (const [name, row] of rows) {
      expect(Number.isFinite(row.value) && row.value > 0, name).toBe(true);
      expect(row.reason.length, name).toBeGreaterThan(40);
      expect(row.reason.trim().endsWith('.'), name).toBe(true);
    }
  });

  // Slice 19: what the browser proof measured replaces a number nobody had measured since slice 11.
  it('the undeclared local window’s reason states what the builder’s own instructions and tools measure now — about 9,000 tokens, not 5,500', () => {
    const reason = BUDGET_TABLE.localUndeclaredWindowTokens.reason;
    expect(reason).toContain('about 9,000 tokens of builder instructions and tool definitions');
    expect(reason).not.toMatch(/5,500|19,000/);
    // …and the smallest request is what `nextResultChars` says it is: the read tools' own floor.
    expect(BUDGET_TABLE.nextResultChars.value).toBe(WORKSPACE_CAPS.minResultChars);
  });

  it('what a refusal shows about the estimate: a request of C characters that did not fit N tokens was more than N tokens (slice 19, rule 4)', () => {
    // 30,000 characters refused at 12,000 tokens: no more than 2.5 characters a token.
    expect(refusalCharsPerToken(30_000, 12_000, 3)).toBe(2.5);
    // A refusal the estimate already explains shows nothing new: 29,595 characters is 9,865 tokens at three, over a window of 8,192.
    expect(refusalCharsPerToken(29_595, 8_192, 3)).toBe(3);
    // Never raised by a refusal, and never under the table's floor (0.98 characters a token is not a tokenizer).
    expect(refusalCharsPerToken(30_000, 12_000, 2.2)).toBe(2.2);
    expect(refusalCharsPerToken(30_237, 30_000, 3)).toBe(2);
    expect(refusalCharsPerToken(30_237, 30_000, 5)).toBe(2);
    // A refusal that names no number, or one that is no count, says nothing about the ratio.
    for (const named of [undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(refusalCharsPerToken(30_000, named, 3)).toBe(3);
    expect(refusalCharsPerToken(0, 12_000, 3)).toBe(3);
    expect(refusalCharsPerToken(Number.NaN, 12_000, 3)).toBe(3);
  });

  it('pins the numbers (a change here is a decision, not a refactor)', () => {
    expect(Object.fromEntries(Object.entries(BUDGET_TABLE).map(([name, row]) => [name, row.value]))).toEqual({
      charsPerToken: 3,
      charsPerTokenMin: 2,
      charsPerTokenMax: 5,
      replyReservePct: 50,
      wholeFileInputPct: 25,
      wholeFileOutputPct: 75,
      historyPct: 10,
      historyMaxChars: 60_000,
      toolResultPct: 8,
      toolResultMaxChars: 24_000,
      mapPct: 4,
      mapMaxChars: 40_000,
      handoffPct: 60,
      handoffMaxTokens: 160_000,
      // Slice 19: the growth margin, the room a request must leave, and the two numbers Settings says.
      handoffGrowthPct: 67,
      nextResultChars: 600,
      unknownWindowTokens: 128_000,
      unknownWholeFileChars: 140_000,
      unknownHistoryChars: 10_000,
      unknownToolResultChars: 12_000,
      unknownMapChars: 12_000,
      localUndeclaredWindowTokens: 32_768,
      builderOwnTokens: 9_000,
      workingRoomTokens: 11_000,
      subscriptionHtmlChars: 140_000,
      schemaChars: 10_000,
      docsChars: 20_000,
    });
  });
});

describe('contextBudgetFor — a known window: every share is derived from it', () => {
  it('a 200K / 64K model: the INPUT share binds the whole file (a quarter of what the reply leaves)', () => {
    const budget = contextBudgetFor(table('anthropic', 'claude-haiku-4-5'));
    // 200,000 − 64,000 = 136,000 usable; a quarter is 34,000 tokens; × 3 chars.
    expect(budget).toEqual({
      window: 'known',
      inputTokens: 136_000,
      outputTokens: 64_000,
      charsPerToken: 3,
      wholeFileChars: 102_000,
      historyChars: 40_800,
      toolResultChars: 24_000,
      mapChars: 16_320,
      handoffTokens: 81_600,
    });
  });

  it('a 1M / 128K model: the OUTPUT limit binds the whole file (a rewrite must fit three quarters of it)', () => {
    const budget = contextBudgetFor(table('anthropic', 'claude-fable-5-2'));
    expect(budget.inputTokens).toBe(872_000);
    // input share: 218,000 tokens → 654,000 chars; output share: 96,000 tokens → 288,000 chars.
    expect(budget.wholeFileChars).toBe(288_000);
    // …and the raised numbers stop at their ceilings.
    expect(budget.historyChars).toBe(60_000);
    expect(budget.toolResultChars).toBe(24_000);
    expect(budget.mapChars).toBe(40_000);
    expect(budget.handoffTokens).toBe(160_000);
  });

  it('a 128K / 16,384 model: a rewrite needs far more output than the cap gives, so the whole file is small', () => {
    const budget = contextBudgetFor(table('openai', 'gpt-4o'));
    expect(budget.inputTokens).toBe(111_616);
    expect(budget.wholeFileChars).toBe(36_864); // floor(16,384 × 75 / 100) × 3
    expect(budget.historyChars).toBe(33_483); // floor(111,616 × 10 / 100) × 3
    expect(budget.handoffTokens).toBe(66_969);
  });

  it('the whole-file line moves in whole tokens of whichever share binds — the smaller of the two, never a blend', () => {
    // Output-bound: the line is floor(out × 75 / 100) × 3 (the input share here is 60,000 chars).
    expect(contextBudgetFor(known('anthropic', 100_000, 20_000)).wholeFileChars).toBe(45_000);
    expect(contextBudgetFor(known('anthropic', 100_000, 20_001)).wholeFileChars).toBe(45_000); // floor(15,000.75)
    expect(contextBudgetFor(known('anthropic', 100_000, 20_002)).wholeFileChars).toBe(45_003);
    // Input-bound: the line is floor(usable × 25 / 100) × 3 (the output share here is 90,000 chars).
    expect(contextBudgetFor(known('anthropic', 60_000, 40_000)).wholeFileChars).toBe(22_500); // the reserve is capped at half: 30,000 usable
    expect(contextBudgetFor(known('anthropic', 60_004, 40_000)).wholeFileChars).toBe(22_500); // 30,002 usable → floor(7,500.5)
    expect(contextBudgetFor(known('anthropic', 60_008, 40_000)).wholeFileChars).toBe(22_503);
  });

  it('the reply never reserves more than half the window (a declared output as large as the context)', () => {
    const budget = contextBudgetFor(known('local', 8_192, 8_192));
    expect(budget.inputTokens).toBe(4_096);
    expect(budget.wholeFileChars).toBe(3_072); // a quarter of 4,096 tokens
    expect(budget.window).toBe('known');
  });

  it('a known window with no stated output cap: only the input share binds', () => {
    const budget = contextBudgetFor(known('anthropic', 200_000, undefined));
    expect(budget.inputTokens).toBe(200_000);
    expect(budget.outputTokens).toBeUndefined();
    expect(budget.wholeFileChars).toBe(150_000);
  });
});

describe('contextBudgetFor — an unknown window raises nothing', () => {
  it('an unlisted model on a keyed provider keeps the pre-task numbers (its provider names an overflow)', () => {
    const budget = contextBudgetFor({ kind: 'anthropic', model: 'test-model', limits: modelLimits('anthropic', 'test-model') });
    expect(budget).toEqual({
      window: 'assumed',
      inputTokens: 128_000,
      outputTokens: 128_000,
      charsPerToken: 3,
      wholeFileChars: 140_000,
      historyChars: 10_000,
      toolResultChars: 12_000,
      mapChars: 12_000,
      handoffTokens: 76_800,
    });
    expect(contextBudgetFor({ kind: 'chatgpt', model: 'gpt-plan', limits: modelLimits('chatgpt', 'gpt-plan') }).wholeFileChars).toBe(140_000);
  });

  it('a listed model that states an output cap but no window: the output share still binds', () => {
    expect(contextBudgetFor(known('anthropic', undefined, 32_000)).wholeFileChars).toBe(72_000);
  });

  it('a brain with no limits seam (the in-browser model, a host brain, the demo) keeps the pre-task numbers and has no handoff line', () => {
    expect(contextBudgetFor(undefined)).toEqual({
      window: 'none',
      charsPerToken: 3,
      wholeFileChars: 140_000,
      historyChars: 10_000,
      toolResultChars: 12_000,
      mapChars: 12_000,
    });
  });

  it('THE LOCAL DEFAULT (AC13): with no declared context the whole-file share is nothing — any existing app is worked on through the map', () => {
    const budget = contextBudgetFor({ kind: 'local', model: 'llama3.2', limits: modelLimits('local', 'llama3.2') });
    expect(budget.window).toBe('assumed');
    expect(budget.wholeFileChars).toBe(0);
    expect(budget.outputTokens).toBe(8_192); // the local output cap stays 8,192 (AC12)
    // The rest is budgeted as a 32,768-token window minus the reply: 24,576 tokens.
    expect(budget.inputTokens).toBe(24_576);
    expect(budget.historyChars).toBe(7_371);
    expect(budget.toolResultChars).toBe(5_898);
    expect(budget.mapChars).toBe(2_949);
    expect(budget.handoffTokens).toBe(14_745);
  });

  it('a local model whose limits were declared is budgeted like any known window (slice 13 supplies them)', () => {
    const declared = modelLimits('local', 'llama3.2', [{ id: 'llama3.2', maxInputTokens: 131_072, maxTokens: 16_384 }]);
    const budget = contextBudgetFor({ kind: 'local', model: 'llama3.2', limits: declared });
    expect(budget.window).toBe('known');
    expect(budget.wholeFileChars).toBe(36_864);
  });
});

// Slice 11 fix 1, ruling 3. Slice 13 feeds this function numbers a person typed; before the fix
// only the adapters' `tokenCeiling` stood between such a number and the shares (a `TurnLimits`
// built any other way gave NaN or negative shares, and a turn refused for a window of "zero").
describe('contextBudgetFor — a limit that is not a finite positive number is NOT STATED, whatever built the limits', () => {
  const NOT_A_LIMIT = [
    ['NaN', Number.NaN],
    ['a negative', -5],
    ['zero', 0],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['−Infinity', Number.NEGATIVE_INFINITY],
  ] as const;

  it.each(NOT_A_LIMIT)('a WINDOW of %s on a keyed provider: the pre-task numbers, exactly as with no window stated', (_name, bad) => {
    const budget = contextBudgetFor(known('openai', bad, 16_384));
    expect(budget).toStrictEqual(contextBudgetFor(known('openai', undefined, 16_384)));
    expect(budget.window).toBe('assumed');
    expect(budget.inputTokens).toBe(128_000);
    expect(budget.wholeFileChars).toBe(36_864); // the stated output cap still binds a rewrite
    expect(budget.historyChars).toBe(10_000);
  });

  it.each(NOT_A_LIMIT)('a WINDOW of %s on the local brain: the undeclared default — the map, a small window', (_name, bad) => {
    const budget = contextBudgetFor(known('local', bad, 8_192));
    expect(budget).toStrictEqual(contextBudgetFor(table('local', 'llama3.2')));
    expect(budget.window).toBe('assumed');
    expect(budget.wholeFileChars).toBe(0);
    expect(budget.historyChars).toBe(7_371);
  });

  it.each(NOT_A_LIMIT)('an OUTPUT limit of %s beside a real window: no cap is stated — no reserve, and only the input share binds', (_name, bad) => {
    const budget = contextBudgetFor(known('anthropic', 200_000, bad));
    expect(budget).toStrictEqual(contextBudgetFor(known('anthropic', 200_000, undefined)));
    expect(budget.window).toBe('known');
    expect(budget.inputTokens).toBe(200_000);
    expect('outputTokens' in budget).toBe(false);
    expect(budget.wholeFileChars).toBe(150_000);
  });

  it.each(NOT_A_LIMIT)('an OUTPUT limit of %s with no window: the pre-task numbers and no stated cap', (_name, bad) => {
    const budget = contextBudgetFor(known('anthropic', undefined, bad));
    expect(budget).toStrictEqual(contextBudgetFor(known('anthropic', undefined, undefined)));
    expect('outputTokens' in budget).toBe(false);
    expect(budget.wholeFileChars).toBe(140_000);
  });

  it('for every pairing of a bad limit, a missing one and a real one, on every kind: each number in the budget is finite and not negative', () => {
    const values = [undefined, ...NOT_A_LIMIT.map(([, value]) => value), 1, 2.5, 8_192, 200_000, Number.MAX_SAFE_INTEGER];
    for (const kind of ['anthropic', 'openai', 'chatgpt', 'local'] as const) {
      for (const window of values) {
        for (const output of values) {
          const budget = contextBudgetFor(known(kind, window, output));
          for (const [name, value] of Object.entries(budget)) {
            if (typeof value !== 'number') continue;
            expect(Number.isFinite(value) && value >= 0, `${kind} window=${String(window)} output=${String(output)} → ${name}=${value}`).toBe(true);
          }
        }
      }
    }
  });

  it('a real limit beside a bad one is still used: the window alone, or the output cap alone', () => {
    expect(contextBudgetFor(known('local', 131_072, Number.NaN)).wholeFileChars).toBe(98_304); // a quarter of the whole window
    expect(contextBudgetFor(known('openai', -1, 32_000)).wholeFileChars).toBe(72_000); // the output share, under the old 140,000
  });
});

describe('chars per token — 3 until a provider has counted', () => {
  it('estimateTokens rounds up, so an estimate never under-counts', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(3)).toBe(1);
    expect(estimateTokens(4)).toBe(2);
    expect(estimateTokens(10, 4)).toBe(3);
  });

  it('calibrateCharsPerToken is the measured ratio, clamped to 2–5; a count that cannot be used answers 3', () => {
    expect(calibrateCharsPerToken(40_000, 10_000)).toBe(4);
    expect(calibrateCharsPerToken(35_000, 10_000)).toBe(3.5);
    expect(calibrateCharsPerToken(10_000, 10_000)).toBe(2);
    expect(calibrateCharsPerToken(90_000, 10_000)).toBe(5);
    for (const tokens of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(calibrateCharsPerToken(40_000, tokens)).toBe(3);
    expect(calibrateCharsPerToken(0, 100)).toBe(3);
  });

  it('a calibrated ratio moves every share measured in characters, and no share measured in tokens', () => {
    const limits = table('anthropic', 'claude-haiku-4-5');
    const at3 = contextBudgetFor(limits);
    const at4 = contextBudgetFor(limits, { charsPerToken: 4 });
    expect(at4.charsPerToken).toBe(4);
    expect(at4.wholeFileChars).toBe(136_000);
    expect(at4.handoffTokens).toBe(at3.handoffTokens);
    expect(at4.inputTokens).toBe(at3.inputTokens);
    // An out-of-range ratio is clamped like a measured one.
    expect(contextBudgetFor(limits, { charsPerToken: 40 }).charsPerToken).toBe(5);
    expect(contextBudgetFor(limits, { charsPerToken: Number.NaN }).charsPerToken).toBe(3);
  });
});

describe('appViewFor — whole, or workspace, never truncated (AC13)', () => {
  it('at the share the file rides whole; one character over it is the map', () => {
    expect(appViewFor(102_000, 102_000, true)).toBe('whole');
    expect(appViewFor(102_001, 102_000, true)).toBe('workspace');
    expect(appViewFor(0, 0, true)).toBe('whole');
    expect(appViewFor(1, 0, true)).toBe('workspace');
  });

  it('a turn that cannot work through the map (no tools) is refused, never sent cut', () => {
    expect(appViewFor(140_000, 140_000, false)).toBe('whole');
    expect(appViewFor(140_001, 140_000, false)).toBe('refuse');
  });
});

describe('fitHistory — the newest turns that fit, whole, in order', () => {
  const turns = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), content: `${i}`.repeat(100) }));

  it('keeps the newest messages whose characters fit and drops the rest from the old end', () => {
    expect(fitHistory(turns, 1_000)).toEqual(turns);
    expect(fitHistory(turns, 999)).toEqual(turns.slice(1));
    expect(fitHistory(turns, 250)).toEqual(turns.slice(8));
    expect(fitHistory(turns, 99)).toEqual([]);
    expect(fitHistory(turns, 0)).toEqual([]);
  });

  it('stops at the first message that does not fit — an older, shorter one is never pulled past it', () => {
    const mixed = [{ role: 'user' as const, content: 'short' }, { role: 'assistant' as const, content: 'x'.repeat(500) }, { role: 'user' as const, content: 'newest' }];
    expect(fitHistory(mixed, 100)).toEqual([mixed[2]]);
  });

  it('returns the same array when everything fits (no copy, so an unchanged request stays unchanged)', () => {
    expect(fitHistory(turns, 60_000)).toBe(turns);
  });

  it('counts a structured message by its serialised size', () => {
    const structured = [{ role: 'user' as const, content: [{ type: 'text', text: 'x'.repeat(50) }] }];
    expect(fitHistory(structured, 60)).toEqual([]);
    expect(fitHistory(structured, 200)).toEqual(structured);
  });

  // Slice 11 fix 1, ruling 2: what the builder's room check sets aside for a call's messages.
  it('messagesChars is the ruler fitHistory trims by: what a list of messages costs a request, so what fits a share never measures more than it', () => {
    expect(messagesChars([])).toBe(0);
    expect(messagesChars(turns)).toBe(1_000);
    expect(messagesChars(fitHistory(turns, 999))).toBe(900);
    expect(messagesChars(fitHistory(turns, 250))).toBe(200);
    const structured = [{ role: 'user' as const, content: [{ type: 'text', text: 'x'.repeat(50) }] }];
    expect(messagesChars(structured)).toBe(JSON.stringify(structured[0]!.content).length);
    expect(messagesChars([...turns, ...structured])).toBe(1_000 + JSON.stringify(structured[0]!.content).length);
  });
});

describe('workspaceRoomChars — what is left for the map once one window is set aside', () => {
  it('a known window: its characters minus what the request already holds and one window', () => {
    const budget = contextBudgetFor(known('local', 8_192, 4_096)); // 4,096 usable tokens → 12,288 chars
    expect(workspaceRoomChars(budget, { fixedChars: 10_000, windowChars: 600 })).toBe(1_688);
    expect(workspaceRoomChars(budget, { fixedChars: 12_000, windowChars: 600 })).toBe(-312);
  });

  it('an assumed or absent window answers undefined: nobody is refused on a guess', () => {
    expect(workspaceRoomChars(contextBudgetFor(table('local', 'llama3.2')), { fixedChars: 1e9, windowChars: 600 })).toBeUndefined();
    expect(workspaceRoomChars(contextBudgetFor(undefined), { fixedChars: 1e9, windowChars: 600 })).toBeUndefined();
  });
});

// Slice 14 (Decisions, "Slices 13 and 14", item 4). `stated` admitted any finite number above
// zero: from about 3.6e306 up `value * percent` overflows, and a window that large made every
// share 0 (every existing-app turn refused) or Infinity. A limit is a whole number of tokens —
// the adapters' own rule (`Number.isSafeInteger`) — so a number that is not one states nothing.
describe('contextBudgetFor — a limit is a SAFE INTEGER above zero (slice 14)', () => {
  const NOT_A_COUNT = [
    ['1e306', 1e306],
    ['3.6e306', 3.6e306],
    ['the largest double', Number.MAX_VALUE],
    ['2^53', 2 ** 53],
    ['a fraction', 1.5],
    ['a count and a half', 128_000.5],
  ] as const;

  it.each(NOT_A_COUNT)('a WINDOW of %s states nothing: the budget is the one with no window', (_name, bad) => {
    expect(contextBudgetFor(known('openai', bad, 16_384))).toStrictEqual(contextBudgetFor(known('openai', undefined, 16_384)));
    expect(contextBudgetFor(known('local', bad, 8_192))).toStrictEqual(contextBudgetFor(known('local', undefined, 8_192)));
  });

  it.each(NOT_A_COUNT)('an OUTPUT limit of %s states nothing: the budget is the one with no output cap', (_name, bad) => {
    expect(contextBudgetFor(known('anthropic', 200_000, bad))).toStrictEqual(contextBudgetFor(known('anthropic', 200_000, undefined)));
  });

  it('both that large: no share is 0 and none is infinite — the turn is budgeted as if neither had been given', () => {
    const budget = contextBudgetFor(known('openai', 1e308, 1e308));
    expect(budget).toStrictEqual(contextBudgetFor(known('openai', undefined, undefined)));
    for (const value of [budget.wholeFileChars, budget.historyChars, budget.toolResultChars, budget.mapChars, budget.handoffTokens!]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('the largest safe integer IS a statement, and every share of it is finite', () => {
    const budget = contextBudgetFor(known('openai', Number.MAX_SAFE_INTEGER, 16_384));
    expect(budget.window).toBe('known');
    for (const value of [budget.inputTokens!, budget.wholeFileChars, budget.historyChars, budget.toolResultChars, budget.mapChars, budget.handoffTokens!]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });
});
