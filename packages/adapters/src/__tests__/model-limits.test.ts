/**
 * TASK-20261221-proven-updates S9 (AC12, adapter half) — the limits seam and the ONE clamp.
 *
 * `modelLimits(kind, model, known?)` answers from the first tier that HAS the model: the
 * caller's list (the account's own — `AnthropicModel` fits it as it stands), else the fixed
 * table (every number with its source and the date it was read), else the kind's stated
 * default, which is the adapter's own ceiling and says nothing about the model's context.
 * An unknown model is never guessed at.
 *
 * `outputCeiling` is the one rule every adapter's `max_tokens` goes through.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { anthropicRequestParams, parseAnthropicModel, type AnthropicModel } from '../anthropic-capabilities.js';
import { anthropicAdapter } from '../anthropic.js';
import { LOCAL_DEFAULT_MAX_TOKENS, localAdapter } from '../local.js';
import { DEFAULT_OUTPUT_TOKENS, MODEL_LIMITS_TABLE, modelLimits, outputCeiling } from '../model-limits.js';
import { openaiAdapter } from '../openai.js';
import { RESPONSES_DEFAULT_MAX_TOKENS } from '../openai-responses.js';
import { fakeFetch, sseResponse } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const CLAUDE_OK = claude.start() + claude.text(0, 'ok') + claude.end('end_turn');
const CHAT_OK = chat.text('ok') + chat.finish('stop') + chat.done;

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };

describe('modelLimits — the first tier that has the model answers alone', () => {
  it('the caller’s list wins, and an AnthropicModel is a list entry as it stands', () => {
    const model = parseAnthropicModel({ id: 'claude-sonnet-5', max_tokens: 64_000, max_input_tokens: 500_000 }) as AnthropicModel;
    expect(modelLimits('anthropic', 'claude-sonnet-5', [model])).toEqual({ inputTokens: 500_000, outputTokens: 64_000, source: 'known' });
  });

  it('a listed model with no stated ceilings answers no number — the table is not consulted for it', () => {
    expect(modelLimits('anthropic', 'claude-sonnet-5', [{ id: 'claude-sonnet-5' }])).toEqual({ source: 'known' });
    expect(modelLimits('anthropic', 'claude-sonnet-5', [{ id: 'claude-sonnet-5', maxTokens: 32_000 }])).toEqual({
      outputTokens: 32_000,
      source: 'known',
    });
  });

  it('a list without the model falls to the table', () => {
    expect(modelLimits('anthropic', 'claude-haiku-4-5', [{ id: 'claude-sonnet-5', maxTokens: 1 }])).toEqual({
      inputTokens: 200_000,
      outputTokens: 64_000,
      source: 'table',
    });
    expect(modelLimits('anthropic', 'claude-sonnet-5')).toEqual({ inputTokens: 1_000_000, outputTokens: 128_000, source: 'table' });
  });

  it('a list entry counts only positive safe integers — anything else is not a ceiling', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(modelLimits('local', 'm', [{ id: 'm', maxTokens: bad, maxInputTokens: bad }])).toEqual({ source: 'known' });
    }
  });

  it('an unknown model answers the kind’s stated default: the adapter’s own ceiling, and NO context size', () => {
    expect(modelLimits('anthropic', 'claude-not-a-model')).toEqual({ outputTokens: 128_000, source: 'default' });
    expect(modelLimits('openai', 'gpt-not-a-model')).toEqual({ outputTokens: 128_000, source: 'default' });
    expect(modelLimits('chatgpt', 'gpt-not-a-model')).toEqual({ outputTokens: 128_000, source: 'default' });
    expect(modelLimits('local', 'llama3.2')).toEqual({ outputTokens: 8192, source: 'default' });
    for (const kind of ['anthropic', 'openai', 'chatgpt', 'local'] as const) {
      expect(modelLimits(kind, 'no-such-model')).not.toHaveProperty('inputTokens');
    }
  });

  it('a near miss is not a hit: ids match exactly (no prefix, date-suffix or case guessing)', () => {
    for (const near of ['claude-sonnet-5-20260101', 'Claude-Sonnet-5', 'claude-sonnet', ' claude-sonnet-5', 'toString', '__proto__', 'constructor']) {
      expect(modelLimits('anthropic', near).source, near).toBe('default');
    }
  });

  it('one kind’s table says nothing about another’s model', () => {
    expect(modelLimits('openai', 'claude-sonnet-5').source).toBe('default');
    expect(modelLimits('local', 'claude-sonnet-5')).toEqual({ outputTokens: 8192, source: 'default' });
  });

  it('the local brain: 8,192 unless the caller declares more (a declared value is a list entry)', () => {
    expect(modelLimits('local', 'qwen2.5-coder', [{ id: 'qwen2.5-coder', maxInputTokens: 32_768, maxTokens: 16_384 }])).toEqual({
      inputTokens: 32_768,
      outputTokens: 16_384,
      source: 'known',
    });
  });
});

describe('the fixed table — every number has a source and the date it was read', () => {
  it('each row states positive integers, a source URL and an ISO date', () => {
    const rows = Object.values(MODEL_LIMITS_TABLE).flatMap((byModel) => Object.entries(byModel));
    expect(rows.length).toBeGreaterThan(0);
    for (const [id, row] of rows) {
      expect(Number.isSafeInteger(row.inputTokens) && row.inputTokens > 0, id).toBe(true);
      expect(Number.isSafeInteger(row.outputTokens) && row.outputTokens > 0, id).toBe(true);
      expect(row.outputTokens, id).toBeLessThanOrEqual(row.inputTokens);
      expect(row.source, id).toMatch(/^https:\/\/\S+/);
      expect(row.read, id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('holds the adapter’s default model, so the default route has known limits', () => {
    expect(MODEL_LIMITS_TABLE.anthropic['claude-sonnet-5']).toMatchObject({ inputTokens: 1_000_000, outputTokens: 128_000 });
    expect(MODEL_LIMITS_TABLE.local).toEqual({});
  });

  it('the stated defaults ARE the adapters’ own ceilings (a drift here would be two numbers for one rule)', async () => {
    expect(DEFAULT_OUTPUT_TOKENS).toEqual({ anthropic: 128_000, openai: 128_000, chatgpt: RESPONSES_DEFAULT_MAX_TOKENS, local: LOCAL_DEFAULT_MAX_TOKENS });
    const a = fakeFetch(() => sseResponse(CLAUDE_OK));
    await anthropicAdapter({ apiKey: 'k', fetch: a.fetchImpl }).complete(hi);
    expect(a.calls[0]!.bodyJson.max_tokens).toBe(DEFAULT_OUTPUT_TOKENS.anthropic);
    const o = fakeFetch(() => sseResponse(CHAT_OK));
    await openaiAdapter({ apiKey: 'k', fetch: o.fetchImpl }).complete(hi);
    expect(o.calls[0]!.bodyJson.max_completion_tokens).toBe(DEFAULT_OUTPUT_TOKENS.openai);
    const l = fakeFetch(() => sseResponse(CHAT_OK));
    await localAdapter({ fetch: l.fetchImpl }).complete(hi);
    expect(l.calls[0]!.bodyJson.max_completion_tokens).toBe(DEFAULT_OUTPUT_TOKENS.local);
  });
});

describe('outputCeiling — the one rule: narrowed by the model’s limit and by the turn, never raised', () => {
  it('answers the adapter’s own ceiling when nothing narrows it', () => {
    expect(outputCeiling(128_000)).toBe(128_000);
    expect(outputCeiling(128_000, undefined, undefined)).toBe(128_000);
  });

  it('the model’s limit narrows and never raises', () => {
    expect(outputCeiling(128_000, 64_000)).toBe(64_000);
    expect(outputCeiling(4096, 64_000)).toBe(4096);
  });

  it('the per-turn cap narrows and never raises (ADR-0018 D4)', () => {
    expect(outputCeiling(128_000, undefined, 512)).toBe(512);
    expect(outputCeiling(8192, undefined, 100_000)).toBe(8192);
    expect(outputCeiling(128_000, 64_000, 100_000)).toBe(64_000);
    expect(outputCeiling(128_000, 64_000, 256)).toBe(256);
  });
});

describe('ONE mechanism: the Anthropic clamp reads the model’s limit through modelLimits', () => {
  const models: AnthropicModel[] = [
    { id: 'claude-haiku-4-5', name: 'h', levels: [], adaptive: false, maxTokens: 64_000, maxInputTokens: 200_000 },
    { id: 'claude-sonnet-5', name: 's', levels: [], adaptive: false, maxTokens: 300_000 },
    { id: 'claude-opus-5', name: 'o', levels: [], adaptive: false },
  ];

  it('the adapter’s max_tokens is outputCeiling(own, modelLimits(…known).outputTokens, perTurn) for every shape', async () => {
    for (const modelInfo of models) {
      for (const perTurn of [undefined, 1000, 500_000]) {
        for (const own of [undefined, 4096]) {
          const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_OK));
          const adapter = anthropicAdapter({ apiKey: 'k', fetch: fetchImpl, modelInfo, ...(own !== undefined ? { maxTokens: own } : {}) });
          await adapter.complete({ ...hi, ...(perTurn !== undefined ? { maxOutputTokens: perTurn } : {}) });
          const limit = modelLimits('anthropic', modelInfo.id, [modelInfo]).outputTokens;
          expect(calls[0]!.bodyJson.max_tokens, `${modelInfo.id}/${perTurn}/${own}`).toBe(outputCeiling(own ?? 128_000, limit, perTurn));
        }
      }
    }
  });

  it('anthropicRequestParams’ cap is that same number', () => {
    for (const model of models) {
      expect(anthropicRequestParams(model).maxTokensCap).toBe(modelLimits('anthropic', model.id, [model]).outputTokens);
    }
  });

  it('the table never clamps a request on its own — only a list the caller supplied does (the default body is unchanged)', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_OK));
    await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl, model: 'claude-haiku-4-5' }).complete(hi);
    expect(modelLimits('anthropic', 'claude-haiku-4-5').outputTokens).toBe(64_000);
    expect(calls[0]!.bodyJson.max_tokens).toBe(128_000);
  });

  it('no adapter keeps a clamp of its own beside the rule (source guard)', () => {
    for (const file of ['anthropic.ts', 'openai.ts', 'openai-responses.ts', 'local.ts', 'anthropic-capabilities.ts']) {
      const source = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
      expect(source, `${file} clamps on its own`).not.toMatch(/Math\.min\(/);
    }
    for (const file of ['anthropic.ts', 'openai.ts', 'openai-responses.ts']) {
      const source = readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');
      expect(source, `${file} does not use the rule`).toMatch(/outputCeiling\(/);
    }
  });
});
