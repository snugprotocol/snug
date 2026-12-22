// localLimits.test.ts — TASK-20261221-proven-updates S13 (AC12, the local half; AC13's sentence on
// the local default): a person may DECLARE two numbers for their own local model — its context
// window and its maximum output, in tokens. They are validated where they are typed, kept in the
// file like the other local settings, behind the same endpoint-confirm guard as an imported
// endpoint, and reach the budget only through `turnLimits` → `knownLimitsFor` → `modelLimits`.
// Absent means today's defaults exactly: 8,192 out, a 32,768 assumed window, no app rides whole.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createTurnAdapter } from '../agent/adapter.js';
import { contextBudgetFor } from '../agent/contextBudget.js';
import { turnLimits } from '../agent/modelLimitsSource.js';
import {
  declaredLocalLimits,
  endpointsNeedConfirmStore,
  hydrateSettings,
  leavesTooLittleRoom,
  LOCAL_WORKING_ROOM_TOKENS,
  localLimitsStore,
  markEndpointsNeedConfirm,
  setLocalLimits,
  validateLocalLimitsInput,
} from '../state/mode.js';
import { installTestUserDb } from './userdbTestHelper.js';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  localLimitsStore.set(undefined);
  endpointsNeedConfirmStore.set(false);
});
afterEach(() => {
  localLimitsStore.set(undefined);
  endpointsNeedConfirmStore.set(false);
});

describe('validateLocalLimitsInput — where the numbers are typed (C5)', () => {
  it('both empty: nothing declared, no error', () => {
    expect(validateLocalLimitsInput('', '')).toEqual({ declared: undefined });
    expect(validateLocalLimitsInput('  ', '')).toEqual({ declared: undefined });
  });

  it('a clean pair is declared as numbers', () => {
    expect(validateLocalLimitsInput('32768', '4096')).toEqual({ declared: { contextTokens: 32_768, maxOutputTokens: 4096 } });
    expect(validateLocalLimitsInput(' 8192 ', '8192')).toEqual({ declared: { contextTokens: 8192, maxOutputTokens: 8192 } });
  });

  it.each([
    ['zero', '0'],
    ['a negative', '-5'],
    ['a fraction', '2.5'],
    ['exponent notation', '1e5'],
    ['a plus sign', '+5'],
    ['a thousands separator', '32,768'],
    ['words', 'big'],
    ['hex', '0x20'],
    ['not a safe integer', '9007199254740993'],
    ['an overflowing digit string', '9'.repeat(400)],
  ])('refuses %s in the window with a sentence naming the field', (_label, text) => {
    const result = validateLocalLimitsInput(text, '10');
    expect(result.declared).toBeUndefined();
    expect(result.windowError).toMatch(/context window/i);
    expect(result.outputError).toBeUndefined();
  });

  it.each([
    ['zero', '0'],
    ['a fraction', '1.5'],
    ['exponent notation', '1e3'],
    ['a negative', '-1'],
  ])('refuses %s in the max output with a sentence naming the field', (_label, text) => {
    const result = validateLocalLimitsInput('32768', text);
    expect(result.declared).toBeUndefined();
    expect(result.outputError).toMatch(/max(imum)? output/i);
    expect(result.windowError).toBeUndefined();
  });

  it('one filled and the other empty is refused on the EMPTY one (a touched, empty field)', () => {
    expect(validateLocalLimitsInput('32768', '')).toMatchObject({ declared: undefined, outputError: expect.stringMatching(/max(imum)? output/i) });
    expect(validateLocalLimitsInput('', '4096')).toMatchObject({ declared: undefined, windowError: expect.stringMatching(/context window/i) });
  });

  it('an output limit above the window is refused, on the output field', () => {
    const result = validateLocalLimitsInput('4096', '4097');
    expect(result.declared).toBeUndefined();
    expect(result.outputError).toMatch(/cannot be more than the context window/i);
    // Equal is fine.
    expect(validateLocalLimitsInput('4096', '4096').declared).toEqual({ contextTokens: 4096, maxOutputTokens: 4096 });
  });
});

describe('setLocalLimits — the store, and the row in the file', () => {
  it('declares, persists, hydrates back, and clears', async () => {
    const db = await installTestUserDb();
    setLocalLimits({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    await flush();
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(db.getSetting('localContextTokens')).toBe(65_536);
    expect(db.getSetting('localMaxOutputTokens')).toBe(16_384);

    localLimitsStore.set(undefined);
    hydrateSettings(db);
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });

    setLocalLimits(undefined);
    await flush();
    expect(localLimitsStore.get()).toBeUndefined();
    expect(db.getSetting('localContextTokens')).toBeUndefined();
    expect(db.getSetting('localMaxOutputTokens')).toBeUndefined();
  });

  it('refuses an invalid pair even when called directly: nothing is declared', async () => {
    await installTestUserDb();
    setLocalLimits({ contextTokens: 1000, maxOutputTokens: 5000 });
    expect(localLimitsStore.get()).toBeUndefined();
    setLocalLimits({ contextTokens: Number.NaN, maxOutputTokens: 10 });
    expect(localLimitsStore.get()).toBeUndefined();
    setLocalLimits({ contextTokens: 2.5, maxOutputTokens: 1 });
    expect(localLimitsStore.get()).toBeUndefined();
  });

  it('an absent row hydrates as undeclared; a foreign file’s bad rows are dropped (C5)', async () => {
    const db = await installTestUserDb();
    hydrateSettings(db);
    expect(localLimitsStore.get()).toBeUndefined();
    for (const [window, output] of [
      ['32768', 4096], // a string
      [32_768, 0],
      [-1, -1],
      [1000, 5000], // output above the window
      [32_768, undefined], // half a pair
      [1e300, 5],
    ] as const) {
      db.setSetting('localContextTokens', window);
      if (output === undefined) db.deleteSetting('localMaxOutputTokens');
      else db.setSetting('localMaxOutputTokens', output);
      hydrateSettings(db);
      expect(localLimitsStore.get()).toBeUndefined();
    }
  });

  it('the hydrate reads TWO rows, each a number — a whole pair in one row is not a declaration (ruling 5)', async () => {
    const db = await installTestUserDb();
    const pairInOneRow = { contextTokens: 65_536, maxOutputTokens: 16_384 };
    // The pair in the window row, no output row: before ruling 5 this hydrated as declared.
    db.setSetting('localContextTokens', pairInOneRow);
    db.deleteSetting('localMaxOutputTokens');
    hydrateSettings(db);
    expect(localLimitsStore.get()).toBeUndefined();
    // The pair in the window row beside a valid output row: still not a number in the window row.
    db.setSetting('localMaxOutputTokens', 16_384);
    hydrateSettings(db);
    expect(localLimitsStore.get()).toBeUndefined();
    // Two numbers, as the app writes them: declared.
    db.setSetting('localContextTokens', 65_536);
    hydrateSettings(db);
    expect(localLimitsStore.get()).toEqual(pairInOneRow);
  });
});

describe('the budget: absent is today, byte for byte', () => {
  it('no declaration: local limits are the stated default and the assumed window', () => {
    expect(turnLimits('local', 'llama3.2')).toEqual({
      kind: 'local',
      model: 'llama3.2',
      limits: { outputTokens: 8192, source: 'default' },
    });
    const budget = contextBudgetFor(turnLimits('local', 'llama3.2'));
    expect(budget.window).toBe('assumed');
    expect(budget.wholeFileChars).toBe(0);
    expect(budget.outputTokens).toBe(8192);
  });

  it('no declaration: the adapter asks for 8,192', async () => {
    expect(await capSentFor()).toBe(8192);
  });
});

describe('a declared pair reaches turnLimits as KNOWN, the budget and the adapter’s cap', () => {
  beforeEach(() => setLocalLimits({ contextTokens: 65_536, maxOutputTokens: 16_384 }));

  it('turnLimits answers the declared numbers, known — for any local model id, and for none', () => {
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ inputTokens: 65_536, outputTokens: 16_384, source: 'known' });
    expect(turnLimits('local', undefined)?.limits).toEqual({ inputTokens: 65_536, outputTokens: 16_384, source: 'known' });
  });

  it('the budget is the known regime: a small app rides whole, shares grow past the assumed ones', () => {
    const declared = contextBudgetFor(turnLimits('local', 'llama3.2'));
    expect(declared.window).toBe('known');
    expect(declared.wholeFileChars).toBeGreaterThan(0);
    setLocalLimits(undefined);
    const absent = contextBudgetFor(turnLimits('local', 'llama3.2'));
    expect(absent.wholeFileChars).toBe(0);
    expect(declared.historyChars).toBeGreaterThan(absent.historyChars);
    expect(declared.outputTokens).toBe(16_384);
  });

  it('the adapter’s cap follows the declared output', async () => {
    expect(await capSentFor()).toBe(16_384);
  });

  it('the declaration is for the LOCAL brain only: no other kind reads it', () => {
    expect(turnLimits('openai', 'gpt-4o')?.limits.source).toBe('table');
    expect(turnLimits('openai', 'gpt-next')?.limits.source).toBe('default');
    expect(turnLimits('anthropic', 'claude-haiku-4-5')?.limits.source).toBe('table');
    expect(turnLimits('chatgpt', undefined)?.limits.source).toBe('default');
  });
});

describe('the caution uses the budget’s own arithmetic (fix 2, ruling 2)', () => {
  /** What the budget leaves for input with this pair declared — through the real store, `turnLimits` and `contextBudgetFor`. */
  const budgetRoomFor = (contextTokens: number, maxOutputTokens: number): number => {
    setLocalLimits({ contextTokens, maxOutputTokens });
    const room = contextBudgetFor(turnLimits('local', 'llama3.2')).inputTokens;
    if (room === undefined) throw new Error('a declared pair has a known window');
    return room;
  };

  it('over a grid of pairs, the caution shows exactly when the budget leaves under 9,000 tokens of input', () => {
    const windows = [1, 2, 4096, 8999, 9000, 9001, 12_000, 13_095, 13_096, 16_384, 17_997, 17_998, 17_999, 18_000, 18_001, 18_002, 24_576, 32_768, 65_536, 131_072, 1_000_000];
    let compared = 0;
    for (const w of windows) {
      const half = Math.floor(w / 2);
      const outputs = [1, 2, 4096, 4097, 8192, 8998, 8999, 9000, 9001, 16_384, half - 1, half, half + 1, w - 9001, w - 9000, w - 8999, w - 1, w];
      for (const m of new Set(outputs)) {
        if (m < 1 || m > w) continue;
        const pair = { contextTokens: w, maxOutputTokens: m };
        expect({ pair, cautioned: leavesTooLittleRoom(pair) }).toEqual({ pair, cautioned: budgetRoomFor(w, m) < LOCAL_WORKING_ROOM_TOKENS });
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(250);
  });

  it('under the half-window line the reserve is the max output: ±1 around 9,000 left', () => {
    expect(leavesTooLittleRoom({ contextTokens: 13_096, maxOutputTokens: 4096 })).toBe(false); // 9,000 left
    expect(leavesTooLittleRoom({ contextTokens: 13_096, maxOutputTokens: 4097 })).toBe(true); // 8,999
    expect(leavesTooLittleRoom({ contextTokens: 13_095, maxOutputTokens: 4096 })).toBe(true); // 8,999
    expect(leavesTooLittleRoom({ contextTokens: 13_097, maxOutputTokens: 4096 })).toBe(false); // 9,001
    expect(leavesTooLittleRoom({ contextTokens: 9001, maxOutputTokens: 1 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 9000, maxOutputTokens: 1 })).toBe(true);
    expect(leavesTooLittleRoom({ contextTokens: 16_384, maxOutputTokens: 8192 })).toBe(true); // 8,192 left
  });

  it('over the half-window line the reserve is half the window, rounded down as the budget rounds it', () => {
    // The same number in both fields works once the window is big enough: half of it is set aside, not all.
    expect(leavesTooLittleRoom({ contextTokens: 18_000, maxOutputTokens: 18_000 })).toBe(false); // 9,000 left
    expect(leavesTooLittleRoom({ contextTokens: 65_536, maxOutputTokens: 65_536 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 65_536, maxOutputTokens: 60_000 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 32_768, maxOutputTokens: 32_768 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 20_000, maxOutputTokens: 20_000 })).toBe(false);
    // 17,999: half is 8,999.5, the budget sets aside 8,999 and leaves 9,000 — no caution.
    expect(leavesTooLittleRoom({ contextTokens: 17_999, maxOutputTokens: 17_999 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 17_998, maxOutputTokens: 17_998 })).toBe(true); // 8,999 left
    // Across the line at 18,000 (half 9,000): 8,999 / 9,000 / 9,001 out all leave at least 9,000.
    expect(leavesTooLittleRoom({ contextTokens: 18_000, maxOutputTokens: 8999 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 18_000, maxOutputTokens: 9000 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 18_000, maxOutputTokens: 9001 })).toBe(false);
    // Across the line at 17,998 (half 8,999): 8,998 out leaves 9,000; 8,999 and 9,000 leave 8,999.
    expect(leavesTooLittleRoom({ contextTokens: 17_998, maxOutputTokens: 8998 })).toBe(false);
    expect(leavesTooLittleRoom({ contextTokens: 17_998, maxOutputTokens: 8999 })).toBe(true);
    expect(leavesTooLittleRoom({ contextTokens: 17_998, maxOutputTokens: 9000 })).toBe(true);
  });
});

describe('imported values sit behind the endpoint-confirm guard', () => {
  it('numbers that arrived by import are not used until the endpoint is confirmed', async () => {
    const db = await installTestUserDb();
    db.setSetting('localContextTokens', 65_536);
    db.setSetting('localMaxOutputTokens', 16_384);
    // What an import does: the file's rows land, the gate is armed, settings re-hydrate.
    markEndpointsNeedConfirm();
    await flush(); // the row is written behind the store
    hydrateSettings(db);
    await flush();
    expect(declaredLocalLimits()).toBeUndefined();
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ outputTokens: 8192, source: 'default' });
    expect(await capSentFor()).toBe(8192);
  });

  it('and are used once the person confirms — the existing confirm, nothing new', async () => {
    const { confirmEndpoints } = await import('../state/mode.js');
    const db = await installTestUserDb();
    db.setSetting('localContextTokens', 65_536);
    db.setSetting('localMaxOutputTokens', 16_384);
    markEndpointsNeedConfirm();
    await flush(); // the row is written behind the store
    hydrateSettings(db);
    expect(declaredLocalLimits()).toBeUndefined();
    confirmEndpoints();
    expect(declaredLocalLimits()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(turnLimits('local', 'llama3.2')?.limits.source).toBe('known');
  });
});

/** The `max_completion_tokens` a local turn sends, through the real adapter and a stubbed fetch (no network). */
async function capSentFor(): Promise<unknown> {
  let body: Record<string, unknown> | undefined;
  const sse = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const fetchStub = (async (_url: unknown, init?: { body?: string }) => {
    body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const adapter = createTurnAdapter({ mode: 'local', provider: 'mock', model: 'llama3.2', fetch: fetchStub }, 'chat');
  await adapter.complete({ system: 's', messages: [{ role: 'user', content: 'hi' }] });
  return body?.max_completion_tokens;
}
