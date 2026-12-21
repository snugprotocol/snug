// The capability parser and the request-params function (TASK-20261221-claude-key-models S1,
// AC2/AC3). Pinned per capability SHAPE — the five shapes of plan F4, `capabilities: null`, an
// unknown future level — never per model id. Fixtures are transcribed from the docs
// (fixtures/anthropic/PROVENANCE.md); no key, no network.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { anthropicRequestParams, parseAnthropicModel, type AnthropicModel } from '../index.js';

const FIXTURES = join(__dirname, 'fixtures', 'anthropic');
const page = JSON.parse(readFileSync(join(FIXTURES, 'models-list.json'), 'utf8')) as { data: unknown[] };
const raw = (id: string): Record<string, unknown> => {
  const found = page.data.find((m) => (m as { id: string }).id === id);
  if (found === undefined) throw new Error(`fixture lacks ${id}`);
  return structuredClone(found) as Record<string, unknown>;
};
const parsed = (id: string): AnthropicModel => {
  const model = parseAnthropicModel(raw(id));
  if (model === undefined) throw new Error(`fixture ${id} did not parse`);
  return model;
};

const ALL_FIVE = ['low', 'medium', 'high', 'xhigh', 'max'];

describe('parseAnthropicModel — one shape per row', () => {
  it.each([
    ['adaptive, every level, disabled refused', 'claude-opus-5-5', ALL_FIVE, true, 128_000, 1_000_000],
    ['adaptive, disabled accepted', 'claude-sonnet-5', ALL_FIVE, true, 128_000, 1_000_000],
    ['adaptive, xhigh null', 'claude-opus-4-6', ['low', 'medium', 'high', 'max'], true, 128_000, 1_000_000],
    ['effort without adaptive', 'claude-opus-4-5', ['low', 'medium', 'high'], false, 64_000, 200_000],
    ['no effort, enabled only', 'claude-haiku-4-5', [], false, 64_000, 200_000],
  ])('%s', (_shape, id, levels, adaptive, maxTokens, maxInputTokens) => {
    expect(parsed(id)).toEqual({ id, name: raw(id)['display_name'], levels, adaptive, maxTokens, maxInputTokens });
  });

  it('keeps the levels in the API’s key order, not a fixed ladder', () => {
    const model = raw('claude-opus-5-5');
    model['capabilities'] = {
      effort: { max: { supported: true }, supported: true, low: { supported: true } },
      thinking: { types: { adaptive: { supported: true } } },
    };
    expect(parseAnthropicModel(model)?.levels).toEqual(['max', 'low']);
  });

  it('capabilities: null → no levels, not adaptive', () => {
    const model = raw('claude-opus-5-5');
    model['capabilities'] = null;
    expect(parseAnthropicModel(model)).toEqual({
      id: 'claude-opus-5-5',
      name: 'Claude Opus 5.5',
      levels: [],
      adaptive: false,
      maxTokens: 128_000,
      maxInputTokens: 1_000_000,
    });
  });

  it('capabilities absent → no levels, not adaptive', () => {
    const model = raw('claude-opus-5-5');
    delete model['capabilities'];
    expect(parseAnthropicModel(model)).toMatchObject({ levels: [], adaptive: false });
  });

  it('an unknown future level the model supports is offered in Anthropic’s own word', () => {
    const model = raw('claude-opus-5-5');
    (model['capabilities'] as { effort: Record<string, unknown> }).effort['ultra'] = { supported: true };
    expect(parseAnthropicModel(model)?.levels).toEqual([...ALL_FIVE, 'ultra']);
  });

  it('a level whose name is not a plain token is dropped (it would reach a select and a request body)', () => {
    const model = raw('claude-opus-5-5');
    const effort = (model['capabilities'] as { effort: Record<string, unknown> }).effort;
    effort['Ultra Max!'] = { supported: true };
    effort['<script>'] = { supported: true };
    effort['a'.repeat(33)] = { supported: true };
    expect(parseAnthropicModel(model)?.levels).toEqual(ALL_FIVE);
  });

  it('effort.supported false hides every level even when a leaf says supported', () => {
    const model = raw('claude-opus-5-5');
    (model['capabilities'] as { effort: { supported: boolean } }).effort.supported = false;
    expect(parseAnthropicModel(model)?.levels).toEqual([]);
  });

  it('a leaf that is not {supported: true} is not a level', () => {
    const model = raw('claude-opus-5-5');
    const effort = (model['capabilities'] as { effort: Record<string, unknown> }).effort;
    effort['low'] = { supported: 'yes' };
    effort['medium'] = true;
    effort['high'] = null;
    expect(parseAnthropicModel(model)?.levels).toEqual(['xhigh', 'max']);
  });

  it('a missing display_name falls back to the id', () => {
    const model = raw('claude-opus-5-5');
    delete model['display_name'];
    expect(parseAnthropicModel(model)?.name).toBe('claude-opus-5-5');
  });

  it('a max_tokens that is not a positive integer is left out', () => {
    for (const bad of [0, -1, 1.5, '128000', null]) {
      const model = raw('claude-opus-5-5');
      model['max_tokens'] = bad;
      expect(parseAnthropicModel(model)).not.toHaveProperty('maxTokens');
    }
  });

  it('keeps the input ceiling beside the output one (max_input_tokens → maxInputTokens)', () => {
    expect(parsed('claude-opus-5-5')).toMatchObject({ maxTokens: 128_000, maxInputTokens: 1_000_000 });
    expect(parsed('claude-haiku-4-5')).toMatchObject({ maxTokens: 64_000, maxInputTokens: 200_000 });
  });

  it('an absent max_input_tokens is left out, and the output ceiling is still kept', () => {
    const model = raw('claude-opus-5-5');
    delete model['max_input_tokens'];
    const result = parseAnthropicModel(model);
    expect(result).not.toHaveProperty('maxInputTokens');
    expect(result?.maxTokens).toBe(128_000);
  });

  it('a max_input_tokens that is not a positive integer is left out', () => {
    for (const bad of [0, -1, 1.5, '1000000', null, Number.MAX_SAFE_INTEGER + 2, Number.NaN, Number.POSITIVE_INFINITY, {}, [1_000_000]]) {
      const model = raw('claude-opus-5-5');
      model['max_input_tokens'] = bad;
      const result = parseAnthropicModel(model);
      expect(result).not.toHaveProperty('maxInputTokens');
      expect(result?.maxTokens).toBe(128_000);
    }
  });

  it('the two ceilings are read independently — a bad max_tokens does not drop the input ceiling', () => {
    const model = raw('claude-opus-5-5');
    model['max_tokens'] = '128000';
    const result = parseAnthropicModel(model);
    expect(result).not.toHaveProperty('maxTokens');
    expect(result?.maxInputTokens).toBe(1_000_000);
  });

  it('thinking.supported false → not adaptive, even when the adaptive leaf says supported', () => {
    const model = raw('claude-opus-5-5');
    (model['capabilities'] as { thinking: { supported: unknown } }).thinking.supported = false;
    expect(parseAnthropicModel(model)).toMatchObject({ adaptive: false, levels: ALL_FIVE });
  });

  it('thinking.supported absent or not literally true → not adaptive (nothing is assumed)', () => {
    for (const bad of [undefined, null, 'true', 1, { supported: true }]) {
      const model = raw('claude-opus-5-5');
      const thinking = (model['capabilities'] as { thinking: Record<string, unknown> }).thinking;
      if (bad === undefined) delete thinking['supported'];
      else thinking['supported'] = bad;
      expect(parseAnthropicModel(model)?.adaptive).toBe(false);
    }
  });

  it('thinking.supported true alone is not adaptive — the adaptive leaf must say so too', () => {
    const model = raw('claude-opus-5-5');
    const thinking = (model['capabilities'] as { thinking: Record<string, unknown> }).thinking;
    thinking['types'] = { enabled: { supported: true } };
    expect(parseAnthropicModel(model)?.adaptive).toBe(false);
    delete thinking['types'];
    expect(parseAnthropicModel(model)?.adaptive).toBe(false);
  });

  it('a model whose id fails isModelId is dropped (the settings boundary, ADR-0078 §6)', () => {
    for (const id of ['', 'has space', 'a/b', '../x', 42, undefined]) {
      const model = raw('claude-opus-5-5');
      model['id'] = id;
      expect(parseAnthropicModel(model)).toBeUndefined();
    }
  });

  it('is total: anything that is not a record is undefined, never a throw', () => {
    for (const value of [null, undefined, 'x', 1, [], true]) {
      expect(parseAnthropicModel(value)).toBeUndefined();
    }
  });
});

describe('anthropicRequestParams — only what the model admits', () => {
  // Whatever a row produces, these are never in it (plan F4: each 400s on some current model).
  const assertNeverForbidden = (params: object): void => {
    const json = JSON.stringify(params);
    for (const forbidden of ['budget_tokens', '"enabled"', '"disabled"', 'between_tools', 'temperature', 'top_p', 'top_k', 'tool_choice', 'max_input_tokens', 'InputTokens']) {
      expect(json).not.toContain(forbidden);
    }
    expect(Object.keys(params).every((key) => ['thinking', 'output_config', 'maxTokensCap'].includes(key))).toBe(true);
  };

  it.each([
    ['adaptive + every level: level and adaptive thinking', 'claude-opus-5-5', 'xhigh', { thinking: { type: 'adaptive' }, output_config: { effort: 'xhigh' }, maxTokensCap: 128_000 }],
    ['adaptive, disabled accepted: same request', 'claude-sonnet-5', 'low', { thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, maxTokensCap: 128_000 }],
    ['adaptive without xhigh: a listed level', 'claude-opus-4-6', 'max', { thinking: { type: 'adaptive' }, output_config: { effort: 'max' }, maxTokensCap: 128_000 }],
    ['adaptive without xhigh: xhigh is not listed → default', 'claude-opus-4-6', 'xhigh', { maxTokensCap: 128_000 }],
    ['effort-only: the level alone, no thinking', 'claude-opus-4-5', 'high', { output_config: { effort: 'high' }, maxTokensCap: 64_000 }],
    ['effort-only: a level it lacks → default', 'claude-opus-4-5', 'max', { maxTokensCap: 64_000 }],
    ['no effort, enabled only: nothing but the cap', 'claude-haiku-4-5', 'high', { maxTokensCap: 64_000 }],
  ])('%s', (_row, id, effort, expected) => {
    const params = anthropicRequestParams(parsed(id), effort);
    expect(params).toEqual(expected);
    assertNeverForbidden(params);
  });

  it('no level chosen → nothing but the cap (the model’s own default, F3)', () => {
    for (const id of ['claude-opus-5-5', 'claude-sonnet-5', 'claude-opus-4-6', 'claude-opus-4-5', 'claude-haiku-4-5']) {
      const params = anthropicRequestParams(parsed(id));
      expect(params).toEqual({ maxTokensCap: parsed(id).maxTokens });
      expect(anthropicRequestParams(parsed(id), '')).toEqual(params);
    }
  });

  it('capabilities: null → nothing sent, whatever level is asked for', () => {
    const model = raw('claude-opus-5-5');
    model['capabilities'] = null;
    const params = anthropicRequestParams(parseAnthropicModel(model), 'high');
    expect(params).toEqual({ maxTokensCap: 128_000 });
  });

  it('an unknown future level the model lists is sent as Anthropic named it', () => {
    const model = raw('claude-opus-5-5');
    (model['capabilities'] as { effort: Record<string, unknown> }).effort['ultra'] = { supported: true };
    const params = anthropicRequestParams(parseAnthropicModel(model), 'ultra');
    expect(params).toEqual({ thinking: { type: 'adaptive' }, output_config: { effort: 'ultra' }, maxTokensCap: 128_000 });
    assertNeverForbidden(params);
  });

  it('thinking.supported false: a chosen level goes alone — no thinking is sent to a model whose tree says it has none', () => {
    const model = raw('claude-opus-5-5');
    (model['capabilities'] as { thinking: { supported: unknown } }).thinking.supported = false;
    const params = anthropicRequestParams(parseAnthropicModel(model), 'high');
    expect(params).toEqual({ output_config: { effort: 'high' }, maxTokensCap: 128_000 });
    assertNeverForbidden(params);
  });

  it('the input ceiling is never sent and never becomes the cap', () => {
    const model = parsed('claude-opus-5-5');
    expect(model.maxInputTokens).toBe(1_000_000);
    for (const effort of [undefined, 'high', 'nope']) {
      const params = anthropicRequestParams(model, effort);
      expect(params.maxTokensCap).toBe(128_000);
      assertNeverForbidden(params);
    }
    const noOutputCeiling = raw('claude-opus-5-5');
    delete noOutputCeiling['max_tokens'];
    const params = anthropicRequestParams(parseAnthropicModel(noOutputCeiling), 'high');
    expect(params).not.toHaveProperty('maxTokensCap');
    assertNeverForbidden(params);
  });

  it('no model info (no list, the catalogue fallback) → nothing at all, even with a level', () => {
    expect(anthropicRequestParams(undefined, 'high')).toEqual({});
    expect(anthropicRequestParams()).toEqual({});
  });

  it('a model without a known ceiling carries no cap', () => {
    const model = raw('claude-opus-5-5');
    delete model['max_tokens'];
    expect(anthropicRequestParams(parseAnthropicModel(model), 'low')).toEqual({
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
    });
  });

  it('returns fresh objects — a caller mutating one cannot change the next request', () => {
    const model = parsed('claude-opus-5-5');
    const first = anthropicRequestParams(model, 'low');
    (first.output_config as { effort: string }).effort = 'max';
    expect(anthropicRequestParams(model, 'low').output_config).toEqual({ effort: 'low' });
  });
});
