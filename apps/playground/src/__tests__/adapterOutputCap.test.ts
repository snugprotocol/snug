// adapterOutputCap.test.ts — TASK-20261221-proven-updates AC12, the playground half (slice 11):
// `createTurnAdapter` is the ONE construction site every turn goes through, and it hands each
// provider adapter the resolved model's OUTPUT limit as `maxTokens` — one cap, from the one limits
// function (the adapters' `outputCeiling` is the only place it is applied). A model nobody knows
// gets the adapter's own ceiling, as before; the local brain stays at 8,192.
//
// The adapters are MOCKED to record their construction options (the `platformAdapterFetch`
// pattern): what is under test is what `createTurnAdapter` passes, not what an adapter does with it.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const created = vi.hoisted(() => [] as Array<{ adapter: string; options: Record<string, unknown> }>);

vi.mock('@snugprotocol/adapters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@snugprotocol/adapters')>();
  const record =
    (adapter: string) =>
    (options: Record<string, unknown> = {}) => {
      created.push({ adapter, options });
      return { complete: async () => Promise.reject(new Error('not runnable in this test')) };
    };
  return {
    ...actual,
    localAdapter: record('local'),
    anthropicAdapter: record('anthropic'),
    openaiAdapter: record('openai'),
    openaiResponsesAdapter: record('chatgpt'),
  };
});

import { DEFAULT_OUTPUT_TOKENS, outputCeiling } from '@snugprotocol/adapters';

import { createTurnAdapter } from '../agent/adapter.js';
import { anthropicModelsStore } from '../state/anthropicModels.js';
import { chatgptModelStore, providerModelsStore } from '../state/mode.js';

const KEY = 'k-test';
const built = (): Record<string, unknown> => created[created.length - 1]!.options;

beforeEach(() => {
  created.length = 0;
  anthropicModelsStore.set({ generation: 1, status: 'idle' });
  providerModelsStore.set({});
  chatgptModelStore.set(undefined);
});

describe('createTurnAdapter passes the model’s output limit as the adapter’s one cap (AC12)', () => {
  it('a Claude model in the table: its 64,000, where the adapter’s own ceiling is 128,000', () => {
    createTurnAdapter({ mode: 'byok', provider: 'anthropic', key: KEY, model: 'claude-haiku-4-5' }, 'chat');
    expect(built()['maxTokens']).toBe(64_000);
  });

  it('a Claude model the account lists: the account’s number — the same one `modelInfo` carries, so nothing clamps twice', () => {
    anthropicModelsStore.set({
      generation: 1,
      status: 'ready',
      models: [{ id: 'claude-haiku-4-5', name: 'Haiku', levels: [], adaptive: false, maxTokens: 32_000, maxInputTokens: 200_000 }],
    });
    createTurnAdapter({ mode: 'byok', provider: 'anthropic', key: KEY, model: 'claude-haiku-4-5' }, 'app');
    expect(built()['maxTokens']).toBe(32_000);
    expect(built()['modelInfo']).toMatchObject({ id: 'claude-haiku-4-5', maxTokens: 32_000 });
    // The one clamp, applied to the one number twice, is that number.
    expect(outputCeiling(32_000, 32_000)).toBe(32_000);
  });

  it('a listed Claude model that states no ceiling: no cap is passed — the adapter keeps its own', () => {
    anthropicModelsStore.set({ generation: 1, status: 'ready', models: [{ id: 'claude-quiet-1', name: 'Quiet', levels: [], adaptive: false }] });
    createTurnAdapter({ mode: 'byok', provider: 'anthropic', key: KEY, model: 'claude-quiet-1' }, 'chat');
    expect('maxTokens' in built()).toBe(false);
  });

  it('an OpenAI model in the table: 16,384 — a rewrite is no longer asked for 128,000 tokens the model cannot give', () => {
    createTurnAdapter({ mode: 'byok', provider: 'openai', key: KEY, model: 'gpt-4o' }, 'chat');
    expect(built()['maxTokens']).toBe(16_384);
    createTurnAdapter({ mode: 'byok', provider: 'openai', key: KEY }, 'chat'); // no model → the adapter's default model
    expect(built()['maxTokens']).toBe(16_384);
  });

  it.each([
    ['anthropic', { mode: 'byok', provider: 'anthropic', key: KEY, model: 'claude-unlisted-9' }],
    ['openai', { mode: 'byok', provider: 'openai', key: KEY, model: 'gpt-next' }],
  ] as const)('an unknown %s model: the kind’s stated default, which IS its adapter’s own ceiling — the request is the one it was', (kind, config) => {
    createTurnAdapter(config, 'chat');
    expect(built()['maxTokens']).toBe(DEFAULT_OUTPUT_TOKENS[kind]);
    expect(DEFAULT_OUTPUT_TOKENS[kind]).toBe(128_000);
  });

  it('the ChatGPT plan: the stated default (its route takes no server cap; the adapter’s character ceiling is unchanged)', () => {
    chatgptModelStore.set('gpt-plan-1');
    createTurnAdapter({ mode: 'chatgpt', provider: 'openai' }, 'chat');
    expect(created[created.length - 1]!.adapter).toBe('chatgpt');
    expect(built()['maxTokens']).toBe(128_000);
  });

  it('the local brain stays at 8,192 — for any model name, with or without one', () => {
    createTurnAdapter({ mode: 'local', provider: 'mock', model: 'llama3.2' }, 'chat');
    expect(built()['maxTokens']).toBe(8_192);
    createTurnAdapter({ mode: 'local', provider: 'mock' }, 'app');
    expect(built()['maxTokens']).toBe(8_192);
  });

  it('the cap is a number and nothing else rides with it: no key, no header, no list goes anywhere new', () => {
    createTurnAdapter({ mode: 'byok', provider: 'openai', key: KEY, model: 'gpt-4o' }, 'chat');
    expect(Object.keys(built()).sort()).toEqual(['apiKey', 'maxTokens', 'model']);
  });
});
