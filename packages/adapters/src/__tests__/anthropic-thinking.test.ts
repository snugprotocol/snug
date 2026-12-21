// The Messages wire on the Claude key route (TASK-20261221-claude-key-models S2, AC3/AC6): the
// chosen level is sent only as the chosen model's capabilities admit, thinking blocks ride the
// tool loop unchanged, a refusal is a named result, and the key never reaches a failure. A fake
// fetch only — no real key, no network: FAKE_KEY is a made-up string shaped like one so the leak
// asserts mean something. The streams and the model list are TRANSCRIBED from the docs
// (fixtures/anthropic/PROVENANCE.md), not recorded.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ANTHROPIC_ERROR_CODES,
  ANTHROPIC_ERROR_SENTENCES,
  anthropicAdapter,
  openaiAdapter,
  parseAnthropicModel,
  runAgentTurn,
  type AdapterMessage,
  type AgentTool,
  type AnthropicModel,
  type ProviderContent,
  type ToolDef,
} from '../index.js';
import { block, fakeFetch, sseResponse } from './helpers.js';

const FAKE_KEY = 'sk-ant-api03-FAKE-not-a-real-key-0123456789abcdefABCDEF';
const FIXTURES = join(__dirname, 'fixtures', 'anthropic');
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');
const LEG1 = fixture('thinking-tool-leg1.sse');
const LEG2 = fixture('thinking-tool-leg2.sse');
const REFUSAL = fixture('refusal.sse');

const models = (JSON.parse(fixture('models-list.json')) as { data: unknown[] }).data.map((raw) => {
  const model = parseAnthropicModel(raw);
  if (model === undefined) throw new Error('fixture model failed to parse');
  return model;
});
const byId = (id: string): AnthropicModel => {
  const model = models.find((candidate) => candidate.id === id);
  if (model === undefined) throw new Error(`no fixture model ${id}`);
  return model;
};

const TOOL: ToolDef = {
  name: 'snug_app_builder',
  description: 'Retrieves the knowledge base.',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
};

const TEXT_STREAM =
  block('message_start', '{"type":"message_start","message":{"id":"msg_1"}}') +
  block('content_block_start', '{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}') +
  block('content_block_delta', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}') +
  block('content_block_stop', '{"type":"content_block_stop","index":0}') +
  block('message_delta', '{"type":"message_delta","delta":{"stop_reason":"end_turn"}}') +
  block('message_stop', '{"type":"message_stop"}');

/** Leg one's content as Anthropic sent it — what F5/F6 say must go back, whole and in order. */
const LEG1_BLOCKS: Record<string, unknown>[] = [
  {
    type: 'thinking',
    thinking: 'The person wants a habit tracker. I should read the template section of the knowledge base first.',
    signature: 'TRANSCRIBED-illustrative-signature-0001+/==',
  },
  { type: 'redacted_thinking', data: 'TRANSCRIBED-illustrative-redacted-data-0002+/==' },
  { type: 'text', text: 'Let me check the template first — “é” ✓.' },
  { type: 'tool_use', id: 'toolu_transcribed_01', name: 'snug_app_builder', input: { query: 'template' } },
];

const hi: AdapterMessage[] = [{ role: 'user', content: 'hi' }];

/** Every key anywhere in a JSON value — for "never sent" asserts that cannot miss a nesting. */
function keysDeep(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) keysDeep(item, into);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysDeep(inner, into);
    }
  }
  return into;
}

const NEVER_SENT = ['budget_tokens', 'temperature', 'top_p', 'top_k', 'tool_choice', 'max_input_tokens'];

function assertNothingForbidden(body: Record<string, unknown>): void {
  const keys = keysDeep(body);
  for (const key of NEVER_SENT) expect(keys.has(key), `body carries ${key}`).toBe(false);
  const thinking = body['thinking'] as Record<string, unknown> | undefined;
  if (thinking !== undefined) expect(thinking).toEqual({ type: 'adaptive' });
}

async function bodyFor(options: { model?: string; modelInfo?: AnthropicModel; effort?: string }, maxOutputTokens?: number) {
  const { calls, fetchImpl } = fakeFetch(() => sseResponse(TEXT_STREAM));
  const adapter = anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl, ...options });
  const result = await adapter.complete({ system: 'S', messages: hi, ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}) });
  expect(result.ok).toBe(true);
  return calls[0]!;
}

describe('the request with no level chosen and no capabilities supplied is today’s, pinned', () => {
  it('sends exactly model, max_tokens, system, stream and messages — no thinking, no output_config', async () => {
    const call = await bodyFor({});
    expect(call.bodyJson).toEqual({
      model: 'claude-sonnet-5',
      max_tokens: 128_000,
      system: 'S',
      stream: true,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(Object.keys(call.bodyJson)).toEqual(['model', 'max_tokens', 'system', 'stream', 'messages']);
  });

  it('a level with no model info sends nothing for it (nothing is known to be admitted)', async () => {
    const call = await bodyFor({ effort: 'high' });
    expect(call.bodyJson).not.toHaveProperty('thinking');
    expect(call.bodyJson).not.toHaveProperty('output_config');
    expect(call.bodyJson['max_tokens']).toBe(128_000);
  });

  it('refuses to follow a redirect on the POST (the key would ride it)', async () => {
    const call = await bodyFor({});
    expect(call.init.redirect).toBe('error');
    expect(call.url).toBe('https://api.anthropic.com/v1/messages');
  });
});

describe('the body per capability SHAPE (transcribed list, never per id)', () => {
  // [model, effort, expected thinking, expected output_config]
  const rows: [string, string | undefined, unknown, unknown][] = [
    ['claude-opus-5-5', undefined, undefined, undefined],
    ['claude-opus-5-5', 'max', { type: 'adaptive' }, { effort: 'max' }],
    ['claude-opus-5-5', 'xhigh', { type: 'adaptive' }, { effort: 'xhigh' }],
    ['claude-sonnet-5', 'low', { type: 'adaptive' }, { effort: 'low' }],
    ['claude-opus-4-6', 'xhigh', undefined, undefined], // xhigh: null → not a level of this model
    ['claude-opus-4-6', 'medium', { type: 'adaptive' }, { effort: 'medium' }],
    ['claude-opus-4-5', 'high', undefined, { effort: 'high' }], // effort without adaptive: the level alone
    ['claude-opus-4-5', 'max', undefined, undefined], // max: {supported:false}
    ['claude-haiku-4-5', 'high', undefined, undefined], // no effort at all
    ['claude-haiku-4-5', undefined, undefined, undefined],
    ['claude-sonnet-5', 'ultra', undefined, undefined], // an unknown level is never sent
  ];

  it.each(rows)('%s at %s', async (id, effort, thinking, outputConfig) => {
    const modelInfo = byId(id);
    const call = await bodyFor({ model: id, modelInfo, ...(effort !== undefined ? { effort } : {}) });
    expect(call.bodyJson['model']).toBe(id);
    expect(call.bodyJson['thinking']).toEqual(thinking);
    expect(call.bodyJson['output_config']).toEqual(outputConfig);
    assertNothingForbidden(call.bodyJson);
  });

  it('a model with capabilities: null takes no level and no thinking', async () => {
    const modelInfo = parseAnthropicModel({ id: 'claude-future-1', capabilities: null, max_tokens: 32_000 })!;
    const call = await bodyFor({ model: 'claude-future-1', modelInfo, effort: 'high' });
    expect(call.bodyJson).not.toHaveProperty('thinking');
    expect(call.bodyJson).not.toHaveProperty('output_config');
    expect(call.bodyJson['max_tokens']).toBe(32_000);
  });

  it('model info for a DIFFERENT model than the one sent is not applied (its capabilities are another model’s)', async () => {
    const call = await bodyFor({ model: 'claude-haiku-4-5', modelInfo: byId('claude-opus-5-5'), effort: 'max' });
    expect(call.bodyJson['model']).toBe('claude-haiku-4-5');
    expect(call.bodyJson).not.toHaveProperty('thinking');
    expect(call.bodyJson).not.toHaveProperty('output_config');
    expect(call.bodyJson['max_tokens']).toBe(128_000);
  });

  it('with no model option the model info names the model sent', async () => {
    const call = await bodyFor({ modelInfo: byId('claude-opus-4-5'), effort: 'low' });
    expect(call.bodyJson['model']).toBe('claude-opus-4-5');
    expect(call.bodyJson['output_config']).toEqual({ effort: 'low' });
  });
});

describe('max_tokens: one rule — the model’s reported ceiling where known, clamping, never raising', () => {
  it('clamps the default to a lower model ceiling', async () => {
    const call = await bodyFor({ model: 'claude-haiku-4-5', modelInfo: byId('claude-haiku-4-5') });
    expect(call.bodyJson['max_tokens']).toBe(64_000);
  });

  it('a smaller per-turn cap still wins', async () => {
    const call = await bodyFor({ model: 'claude-haiku-4-5', modelInfo: byId('claude-haiku-4-5') }, 4096);
    expect(call.bodyJson['max_tokens']).toBe(4096);
  });

  it('a larger model ceiling never raises the adapter’s own', async () => {
    const huge = parseAnthropicModel({ id: 'claude-big-1', max_tokens: 1_000_000, max_input_tokens: 2_000_000 })!;
    const call = await bodyFor({ model: 'claude-big-1', modelInfo: huge });
    expect(call.bodyJson['max_tokens']).toBe(128_000);
  });

  it('an unknown ceiling leaves today’s value', async () => {
    const unknown = parseAnthropicModel({ id: 'claude-unknown-1' })!;
    const call = await bodyFor({ model: 'claude-unknown-1', modelInfo: unknown });
    expect(call.bodyJson['max_tokens']).toBe(128_000);
  });
});

describe('thinking blocks are collected in stream order', () => {
  it('a tool_use reply carries every block, whole and in order, as providerContent', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(LEG1));
    const adapter = anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl });
    const result = await adapter.complete({ system: 'S', messages: hi, tools: [TOOL] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toBe('Let me check the template first — “é” ✓.');
    expect(result.toolCalls).toEqual([{ id: 'toolu_transcribed_01', name: 'snug_app_builder', input: { query: 'template' } }]);
    expect(result.stopReason).toBe('tool_use');
    const expected: ProviderContent = { provider: 'anthropic', blocks: LEG1_BLOCKS };
    expect(result.providerContent).toEqual(expected);
    expect(JSON.stringify(result.providerContent?.blocks)).toBe(JSON.stringify(LEG1_BLOCKS));
  });

  it('keeps a thinking block whose text is omitted (display default) — signature only, never dropped', async () => {
    const stream = LEG2.replace('"stop_reason":"end_turn"', '"stop_reason":"tool_use"').replace(
      block('content_block_stop', '{"type":"content_block_stop","index":1}'),
      block('content_block_stop', '{"type":"content_block_stop","index":1}') +
        block('content_block_start', '{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_2","name":"snug_app_builder","input":{}}}') +
        block('content_block_stop', '{"type":"content_block_stop","index":2}'),
    );
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi, tools: [TOOL] });
    expect(result.ok && result.providerContent?.blocks[0]).toEqual({
      type: 'thinking',
      thinking: '',
      signature: 'TRANSCRIBED-illustrative-signature-0003+/==',
    });
  });

  it('a final reply (no tool call) carries no providerContent — the blocks live only within a tool loop', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(LEG2));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result).toEqual({
      ok: true,
      text: ' Here is your tracker.',
      toolCalls: [],
      stopReason: 'end',
      usage: { inputTokens: 2311, outputTokens: 42 },
      model: 'claude-sonnet-5',
    });
  });
});

describe('a two-leg tool round trip passes leg one’s blocks back unchanged', () => {
  const tools: AgentTool[] = [{ def: TOOL, run: () => 'template section' }];

  it('the second request carries thinking + redacted_thinking + text + tool_use byte-identical and in order', async () => {
    const legs = [LEG1, LEG2];
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(legs.shift()!));
    const history: AdapterMessage[] = [
      { role: 'user', content: 'earlier ask' },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'user', content: 'build me a habit tracker' },
    ];
    const result = await runAgentTurn({
      adapter: anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }),
      system: 'S',
      messages: history,
      tools,
    });
    expect(result).toEqual({ ok: true, text: 'Let me check the template first — “é” ✓. Here is your tracker.', stopReason: 'end' });
    expect(calls).toHaveLength(2);
    const sent = calls[1]!.bodyJson['messages'] as { role: string; content: unknown }[];
    // Earlier history (from the user's file) stays text-only — allowed outside a tool loop (F6).
    expect(sent[0]).toEqual({ role: 'user', content: 'earlier ask' });
    expect(sent[1]).toEqual({ role: 'assistant', content: [{ type: 'text', text: 'earlier answer' }] });
    expect(sent[2]).toEqual({ role: 'user', content: 'build me a habit tracker' });
    // Leg one, whole.
    expect(sent[3]!.role).toBe('assistant');
    expect(JSON.stringify(sent[3]!.content)).toBe(JSON.stringify(LEG1_BLOCKS));
    expect(sent[4]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_transcribed_01', content: 'template section' }],
    });
    expect(sent).toHaveLength(5);
    // The first request was today's shape: no thinking replay where there was nothing to replay.
    expect(calls[0]!.bodyJson['messages']).toEqual([
      { role: 'user', content: 'earlier ask' },
      { role: 'assistant', content: [{ type: 'text', text: 'earlier answer' }] },
      { role: 'user', content: 'build me a habit tracker' },
    ]);
  });

  it('an assistant message without providerContent maps as today (text + tool_use)', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(TEXT_STREAM));
    await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({
      system: 'S',
      messages: [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: '', toolCalls: [{ id: 't1', name: 'snug_app_builder', input: { query: 'x' } }] },
        { role: 'tool', toolCallId: 't1', content: 'ok' },
      ],
    });
    expect((calls[0]!.bodyJson['messages'] as unknown[])[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 't1', name: 'snug_app_builder', input: { query: 'x' } }],
    });
  });

  it('other adapters ignore providerContent', async () => {
    const openaiStream =
      block(null, '{"choices":[{"delta":{"content":"ok"},"finish_reason":null}]}') +
      block(null, '{"choices":[{"delta":{},"finish_reason":"stop"}]}') +
      block(null, '[DONE]');
    const withField: AdapterMessage[] = [
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: 'x',
        toolCalls: [{ id: 't1', name: 'snug_app_builder', input: {} }],
        providerContent: { provider: 'anthropic', blocks: LEG1_BLOCKS },
      },
      { role: 'tool', toolCallId: 't1', content: 'ok' },
    ];
    const without: AdapterMessage[] = withField.map((message) =>
      message.role === 'assistant' ? { role: 'assistant', content: message.content, toolCalls: message.toolCalls! } : message,
    );
    const a = fakeFetch(() => sseResponse(openaiStream));
    const b = fakeFetch(() => sseResponse(openaiStream));
    await openaiAdapter({ apiKey: 'k', fetch: a.fetchImpl }).complete({ system: 'S', messages: withField });
    await openaiAdapter({ apiKey: 'k', fetch: b.fetchImpl }).complete({ system: 'S', messages: without });
    expect(a.calls[0]!.bodyJson).toEqual(b.calls[0]!.bodyJson);
  });
});

describe('stop_reason "refusal" is a named result, never an empty reply', () => {
  it('a refused turn is MODEL_REFUSED with its fixed sentence, partial text kept, not retryable', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(REFUSAL));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result).toEqual({
      ok: false,
      code: ANTHROPIC_ERROR_CODES.MODEL_REFUSED,
      message: ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.MODEL_REFUSED],
      retryable: false,
      partialText: 'I can start on th',
    });
  });

  it('a refusal with no text yet carries no partialText', async () => {
    const stream =
      block('message_start', '{"type":"message_start","message":{"id":"msg_r"}}') +
      block('message_delta', '{"type":"message_delta","delta":{"stop_reason":"refusal"}}') +
      block('message_stop', '{"type":"message_stop"}');
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result).toEqual({
      ok: false,
      code: 'MODEL_REFUSED',
      message: ANTHROPIC_ERROR_SENTENCES.MODEL_REFUSED,
      retryable: false,
    });
  });

  it('a refusal mid-tool-loop ends the turn named, keeping every leg’s text, with no further request', async () => {
    const legs = [LEG1, REFUSAL];
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(legs.shift()!));
    const result = await runAgentTurn({
      adapter: anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }),
      system: 'S',
      messages: hi,
      tools: [{ def: TOOL, run: () => 'section' }],
    });
    expect(calls).toHaveLength(2);
    expect(result).toEqual({
      ok: false,
      code: 'MODEL_REFUSED',
      message: ANTHROPIC_ERROR_SENTENCES.MODEL_REFUSED,
      retryable: false,
      partialText: 'Let me check the template first — “é” ✓.I can start on th',
    });
  });

  it('a refusal that arrives with a tool call still wins — no tool runs', async () => {
    const stream = LEG1.replace('"stop_reason":"tool_use"', '"stop_reason":"refusal"');
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    let ran = false;
    const result = await runAgentTurn({
      adapter: anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }),
      system: 'S',
      messages: hi,
      tools: [{ def: TOOL, run: () => ((ran = true), 'x') }],
    });
    expect(ran).toBe(false);
    expect(result).toMatchObject({ ok: false, code: 'MODEL_REFUSED', retryable: false });
  });
});

describe('the key never reaches a failure (C1)', () => {
  const escaped = [...FAKE_KEY].map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  const assertNoKey = (message: string): void => {
    expect(message).not.toContain(FAKE_KEY);
    expect(message).not.toContain(FAKE_KEY.slice(0, 24));
    expect(message).not.toContain(escaped.slice(0, 24));
  };

  it.each([
    ['a plain echo in error.message', `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key ${FAKE_KEY}"}}`],
    ['a \\u-escaped echo in error.message', `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key ${escaped}"}}`],
    ['an echo outside error.message', `{"type":"error","error":{"type":"invalid_request_error","message":"bad"},"request":{"key":"${escaped}"}}`],
    ['a JSON body with no error.message', `{"detail":"${escaped}"}`],
    ['a non-JSON body', `<html>upstream rejected ${FAKE_KEY}</html>`],
  ])('an HTTP error body with %s', async (_label, body) => {
    const { fetchImpl } = fakeFetch(() => new Response(body, { status: 401 }));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/^HTTP 401/);
    assertNoKey(result.message);
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
  });

  it('keeps the provider’s own words when they carry no key (extracted, capped)', async () => {
    const body = `{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: too large ${'x'.repeat(400)}"}}`;
    const { fetchImpl } = fakeFetch(() => new Response(body, { status: 400 }));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message.startsWith('HTTP 400: max_tokens: too large x')).toBe(true);
    expect(result.message).not.toContain('invalid_request_error');
    expect(result.message.length).toBeLessThanOrEqual('HTTP 400: '.length + 200);
  });

  it.each([
    ['plain', FAKE_KEY],
    ['\\u-escaped', escaped],
  ])('an in-stream SSE error event echoing the key (%s)', async (_label, echo) => {
    const stream =
      block('message_start', '{"type":"message_start","message":{"id":"msg_e"}}') +
      block('content_block_start', '{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}') +
      block('content_block_delta', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Part"}}') +
      block('error', `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded for ${echo}"}}`);
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result).toMatchObject({ ok: false, code: 'HOST_ERROR', retryable: true, partialText: 'Part' });
    if (result.ok) return;
    expect(result.message).toContain('Overloaded for');
    assertNoKey(result.message);
  });

  it('a key-shaped string the adapter never saw is scrubbed too (shape backstop)', async () => {
    const other = 'sk-ant-api03-SOME-OTHER-made-up-key-zyxwvu9876543210';
    const { fetchImpl } = fakeFetch(() => new Response(`{"error":{"message":"wrong key ${other}"}}`, { status: 401 }));
    const result = await anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete({ system: 'S', messages: hi });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).not.toContain(other.slice(0, 20));
  });

  it('a fetch that throws text carrying the key yields NETWORK_ERROR without it', async () => {
    const adapter = anthropicAdapter({
      apiKey: FAKE_KEY,
      fetch: () => Promise.reject(new TypeError(`Headers.append: "${FAKE_KEY}" is an invalid header value.`)),
    });
    const result = await adapter.complete({ system: 'S', messages: hi });
    expect(result).toMatchObject({ ok: false, code: 'NETWORK_ERROR', retryable: true });
    if (!result.ok) assertNoKey(result.message);
  });
});
