// modelLimitsSource.test.ts — TASK-20261221-proven-updates AC12, the playground half (slice 11):
// ONE place answers "what are this turn's model limits", from what the page already holds — the
// account's own list for a Claude key, else the adapters' fixed table, else the kind's stated
// default — and `createTurnAdapter` hands that answer's output limit to the adapter as its ONE cap.
// A lookup is a read of page memory: it takes no key, makes no request and logs nothing (C1).

import { modelLimits, type AnthropicModel } from '@snugprotocol/adapters';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ADAPTER_KINDS } from '../agent/adapter.js';
import { turnLimits } from '../agent/modelLimitsSource.js';
import { anthropicModelsStore } from '../state/anthropicModels.js';
import { chatgptModelStore, providerModelsStore } from '../state/mode.js';

const ACCOUNT: AnthropicModel[] = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', levels: [], adaptive: true, maxTokens: 96_000, maxInputTokens: 500_000 },
  { id: 'claude-quiet-1', name: 'Quiet', levels: [], adaptive: false },
];

beforeEach(() => {
  anthropicModelsStore.set({ generation: 1, status: 'idle' });
  providerModelsStore.set({});
  chatgptModelStore.set(undefined);
});

afterEach(() => {
  anthropicModelsStore.set({ generation: 0, status: 'idle' });
  providerModelsStore.set({});
  chatgptModelStore.set(undefined);
  vi.restoreAllMocks();
});

describe('turnLimits — the first tier that has the model answers (AC12)', () => {
  it('a Claude key: the fixed table when this page holds no list for the key', () => {
    expect(turnLimits('anthropic', 'claude-haiku-4-5')).toEqual({
      kind: 'anthropic',
      model: 'claude-haiku-4-5',
      limits: { inputTokens: 200_000, outputTokens: 64_000, source: 'table' },
    });
  });

  it('a Claude key: the ACCOUNT’s own numbers win over the table once the list is here', () => {
    anthropicModelsStore.set({ generation: 1, status: 'ready', models: ACCOUNT });
    expect(turnLimits('anthropic', 'claude-opus-5-5')?.limits).toEqual({ inputTokens: 500_000, outputTokens: 96_000, source: 'known' });
    // A listed model that states no ceiling answers no number — never the table's, never a guess.
    expect(turnLimits('anthropic', 'claude-quiet-1')?.limits).toEqual({ source: 'known' });
    // A model the account does not list falls to the table.
    expect(turnLimits('anthropic', 'claude-haiku-4-5')?.limits.source).toBe('table');
  });

  it('a Claude key with no model given: the model the turn will run on (the stored row, else the default)', () => {
    providerModelsStore.set({ anthropic: 'claude-haiku-4-5' });
    expect(turnLimits('anthropic', undefined)).toMatchObject({ model: 'claude-haiku-4-5', limits: { outputTokens: 64_000 } });
  });

  it('an OpenAI key: the table for a listed model, the adapter’s default model when none is given, the stated default for any other', () => {
    expect(turnLimits('openai', 'gpt-4o-mini')?.limits).toEqual({ inputTokens: 128_000, outputTokens: 16_384, source: 'table' });
    expect(turnLimits('openai', undefined)).toMatchObject({ model: 'gpt-4o', limits: { outputTokens: 16_384 } });
    expect(turnLimits('openai', 'gpt-next')?.limits).toEqual({ outputTokens: 128_000, source: 'default' });
  });

  it('the ChatGPT plan: no row exists, so the stated default — and no window', () => {
    chatgptModelStore.set('gpt-plan-1');
    expect(turnLimits('chatgpt', undefined)).toEqual({ kind: 'chatgpt', model: 'gpt-plan-1', limits: { outputTokens: 128_000, source: 'default' } });
  });

  it('the local brain: 8,192 out and NO window unless a person declared one (slice 13)', () => {
    expect(turnLimits('local', 'llama3.2')).toEqual({ kind: 'local', model: 'llama3.2', limits: { outputTokens: 8_192, source: 'default' } });
    expect(turnLimits('local', undefined)?.limits).toEqual({ outputTokens: 8_192, source: 'default' });
  });

  it('a brain with no limits seam answers undefined: the in-browser model, a host brain, the demo', () => {
    for (const kind of ['webllm', 'host', 'demo'] as const) expect(turnLimits(kind, 'anything')).toBeUndefined();
    // …and every kind the adapter knows is answered one way or the other (no throw on a new one).
    for (const kind of ADAPTER_KINDS) expect(() => turnLimits(kind, undefined)).not.toThrow();
  });

  it('is the adapters’ own function over the page’s list — the same number the Anthropic adapter clamps by', () => {
    anthropicModelsStore.set({ generation: 1, status: 'ready', models: ACCOUNT });
    expect(turnLimits('anthropic', 'claude-opus-5-5')?.limits).toEqual(modelLimits('anthropic', 'claude-opus-5-5', [ACCOUNT[0]!]));
  });

  it('C1: a lookup makes no request and writes nothing to the console', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.reject(new Error('no network in a limits lookup')));
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    anthropicModelsStore.set({ generation: 1, status: 'ready', models: ACCOUNT });
    for (const kind of ADAPTER_KINDS) turnLimits(kind, 'claude-opus-5-5');
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const spy of consoles) expect(spy).not.toHaveBeenCalled();
    // The signature has nowhere to put a key: a kind and a model id.
    expect(turnLimits.length).toBe(2);
  });
});
