/**
 * TASK-20261221-proven-updates S9 — total usage, opt-in (`reportUsage`).
 *
 * `usage.promptTokens` is the TOTAL prompt size of the request on every adapter. Anthropic's
 * `input_tokens` is only what came after the last cache breakpoint, so its total is
 * `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` (prompt-caching page,
 * read 2026-12-21). Chat Completions and Responses report one prompt count that already holds
 * the cached tokens (the Plan's reading; `cached_tokens` is documented only as "Cached tokens
 * present in the prompt" — recorded as an assumption in the slice journal).
 *
 * Nothing here changes a default: without `reportUsage` no body and no result moves.
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentTool } from '../agent-turn.js';
import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { localAdapter } from '../local.js';
import { mockAdapter } from '../mock.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import type { AdapterRequest, AgentAdapter } from '../types.js';
import { block, fakeFetch, sseResponse, streamOf } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };

const CLAUDE_CACHED =
  claude.start({ input_tokens: 12, cache_creation_input_tokens: 300, cache_read_input_tokens: 2048 }) + claude.text(0, 'ok') + claude.end('end_turn', 5);
const CLAUDE_PLAIN = claude.start({ input_tokens: 1234 }) + claude.text(0, 'ok') + claude.end('end_turn', 9);
const CLAUDE_SILENT = claude.start() + claude.text(0, 'ok') + claude.end('end_turn');

const CHAT_USAGE = { prompt_tokens: 3000, completion_tokens: 7, total_tokens: 3007, prompt_tokens_details: { cached_tokens: 1024 } };
/** As `include_usage` streams it: the finish chunk, then one chunk with empty `choices` carrying usage. */
const CHAT_WITH_USAGE_CHUNK = chat.text('ok') + chat.finish('stop') + chat.usage(CHAT_USAGE) + chat.done;

describe('anthropic — promptTokens is input + cache creation + cache read', () => {
  it('sums the three when the caller asked', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_CACHED));
    const result = await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 5, cacheCreationTokens: 300, cacheReadTokens: 2048, promptTokens: 2360 });
  });

  it('with no cache fields reported the total is input_tokens, and the cache fields stay ABSENT', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_PLAIN));
    const result = await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toEqual({ inputTokens: 1234, outputTokens: 9, promptTokens: 1234 });
  });

  it('a provider that reported no input count gets no total invented for it', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_SILENT));
    const result = await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    if (!result.ok) throw new Error('expected ok');
    expect(result).not.toHaveProperty('usage');
  });

  it('DEFAULT: without reportUsage the usage object is today’s, with no promptTokens', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_CACHED));
    const result = await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete(hi);
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 5, cacheCreationTokens: 300, cacheReadTokens: 2048 });
    expect(Object.keys(calls[0]!.bodyJson)).toEqual(['model', 'max_tokens', 'system', 'stream', 'messages']);
  });

  it('asking for usage changes nothing in the request body', async () => {
    const plain = fakeFetch(() => sseResponse(CLAUDE_PLAIN));
    await anthropicAdapter({ apiKey: 'k', fetch: plain.fetchImpl }).complete(hi);
    const asked = fakeFetch(() => sseResponse(CLAUDE_PLAIN));
    await anthropicAdapter({ apiKey: 'k', fetch: asked.fetchImpl }).complete({ ...hi, reportUsage: true });
    expect(asked.calls[0]!.init.body).toBe(plain.calls[0]!.init.body);
  });
});

describe('chat completions — usage on a stream needs stream_options.include_usage, sent only to api.openai.com', () => {
  it('asks api.openai.com for it, reads the usage-only chunk, and reports prompt_tokens as the total', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_WITH_USAGE_CHUNK));
    const result = await openaiAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    expect(calls[0]!.bodyJson.stream_options).toEqual({ include_usage: true });
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toEqual({ inputTokens: 3000, outputTokens: 7, cacheReadTokens: 1024, promptTokens: 3000 });
    expect(result.stopReason).toBe('end');
    expect(result.text).toBe('ok');
  });

  it('DEFAULT: without reportUsage the body is today’s — no stream_options — and the result is today’s', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_WITH_USAGE_CHUNK));
    const result = await openaiAdapter({ apiKey: 'k', fetch: fetchImpl }).complete(hi);
    expect(Object.keys(calls[0]!.bodyJson)).toEqual(['model', 'stream', 'max_completion_tokens', 'messages']);
    // Today a chunk with no choice is skipped whole, usage and all: unchanged unless usage was asked for.
    expect(result).toEqual({ ok: true, text: 'ok', toolCalls: [], stopReason: 'end' });
  });

  it.each([
    ['an OpenAI-compatible host', 'https://openrouter.example/api/v1'],
    ['a sibling domain', 'https://notapi.openai.com/v1'],
    ['a suffix trick', 'https://api.openai.com.evil.test/v1'],
    ['a local server', 'http://localhost:1234/v1'],
    ['not a URL', 'not a url'],
  ])('never sends stream_options to %s, asked or not', async (_label, baseUrl) => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_WITH_USAGE_CHUNK));
    const result = await openaiAdapter({ apiKey: 'k', fetch: fetchImpl, baseUrl }).complete({ ...hi, reportUsage: true });
    expect(calls[0]!.bodyJson).not.toHaveProperty('stream_options');
    // A server that reports usage anyway is still read, and totalled.
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toMatchObject({ promptTokens: 3000 });
  });

  it('the gate is the hostname, whatever the port or path', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_WITH_USAGE_CHUNK));
    await openaiAdapter({ apiKey: 'k', fetch: fetchImpl, baseUrl: 'https://api.openai.com:443/v1' }).complete({ ...hi, reportUsage: true });
    expect(calls[0]!.bodyJson.stream_options).toEqual({ include_usage: true });
  });

  it('the local adapter never sends it (its endpoint is the user’s own server)', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_WITH_USAGE_CHUNK));
    const result = await localAdapter({ fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    expect(Object.keys(calls[0]!.bodyJson)).toEqual(['model', 'stream', 'max_completion_tokens', 'messages']);
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toMatchObject({ inputTokens: 3000, promptTokens: 3000 });
  });

  it('usage on the finish chunk (servers that put it there) is totalled the same way', async () => {
    const stream = chat.text('ok') + block(null, JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 5 } })) + chat.done;
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    const result = await openaiAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, reportUsage: true });
    if (!result.ok) throw new Error('expected ok');
    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 5, promptTokens: 30 });
  });
});

describe('responses (ChatGPT plan) — input_tokens already holds the cached tokens', () => {
  const bearer: BearerSource = {
    get: async () => ({ ok: true, token: 'tok' }),
    refresh: async () => ({ ok: true, token: 'tok' }),
    redact: (text) => text.split('tok').join('***'),
  };
  const ev = (type: string, payload: Record<string, unknown>) => block(type, JSON.stringify({ type, ...payload }));
  const stream =
    ev('response.output_text.delta', { output_index: 0, delta: 'ok' }) +
    ev('response.completed', {
      response: { model: 'gpt-5', usage: { input_tokens: 35, output_tokens: 95, input_tokens_details: { cached_tokens: 7, cache_write_tokens: 0 } } },
    });

  async function run(request: Partial<AdapterRequest>) {
    const { calls, fetchImpl } = fakeFetch(() => new Response(streamOf(stream), { status: 200 }));
    const result = await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }).complete({ ...hi, ...request });
    return { calls, result };
  }

  it('reports input_tokens as the total, and the body is unchanged by the ask', async () => {
    const asked = await run({ reportUsage: true });
    const plain = await run({});
    if (!asked.result.ok || !plain.result.ok) throw new Error('expected ok');
    expect(asked.result.usage).toEqual({ inputTokens: 35, outputTokens: 95, cacheReadTokens: 7, cacheCreationTokens: 0, promptTokens: 35 });
    expect(plain.result.usage).toEqual({ inputTokens: 35, outputTokens: 95, cacheReadTokens: 7, cacheCreationTokens: 0 });
    expect(asked.calls[0]!.init.body).toBe(plain.calls[0]!.init.body);
    expect(Object.keys(asked.calls[0]!.bodyJson)).toEqual(['model', 'instructions', 'input', 'store', 'stream']);
  });
});

describe('runAgentTurn — `usage` on the result, only when asked', () => {
  const echo: AgentTool = { def: { name: 'echo', description: 'd', inputSchema: { type: 'object' } }, run: () => 'out' };
  const script = () =>
    mockAdapter([
      { text: 'a', toolCalls: [{ name: 'echo', input: {} }], usage: { promptTokens: 1000, outputTokens: 10, cacheCreationTokens: 900 } },
      { text: 'b', usage: { promptTokens: 1100, outputTokens: 20, cacheReadTokens: 900 } },
    ]);
  const spy = (inner: AgentAdapter) => {
    const requests: AdapterRequest[] = [];
    const adapter: AgentAdapter = { complete: (request) => (requests.push({ ...request }), inner.complete(request)) };
    return { requests, adapter };
  };

  it('carries the round-trip count, the newest round trip’s usage and the sums', async () => {
    const { requests, adapter } = spy(script());
    const result = await runAgentTurn({ adapter, ...hi, tools: [echo], reportUsage: true });
    expect(result).toEqual({
      ok: true,
      text: 'ab',
      stopReason: 'end',
      usage: {
        roundTrips: 2,
        last: { promptTokens: 1100, outputTokens: 20, cacheReadTokens: 900 },
        total: { promptTokens: 2100, outputTokens: 30, cacheCreationTokens: 900, cacheReadTokens: 900 },
      },
    });
    expect(requests.map((request) => request.reportUsage)).toEqual([true, true]);
  });

  it('a round trip that reported nothing leaves `last` absent and the sums as they stood', async () => {
    const adapter = mockAdapter([{ text: 'a', toolCalls: [{ name: 'echo', input: {} }], usage: { promptTokens: 7 } }, { text: 'b' }]);
    const result = await runAgentTurn({ adapter, ...hi, tools: [echo], reportUsage: true });
    expect(result).toEqual({ ok: true, text: 'ab', stopReason: 'end', usage: { roundTrips: 2, total: { promptTokens: 7 } } });
  });

  it('an error result carries what was spent before it', async () => {
    const adapter = mockAdapter([
      { text: 'a', toolCalls: [{ name: 'echo', input: {} }], usage: { promptTokens: 50, outputTokens: 5 } },
      { text: '', error: { code: 'HOST_ERROR', message: 'HTTP 400', retryable: false } },
    ]);
    const result = await runAgentTurn({ adapter, ...hi, tools: [echo], reportUsage: true });
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: 'HTTP 400',
      retryable: false,
      partialText: 'a',
      usage: { roundTrips: 2, total: { promptTokens: 50, outputTokens: 5 } },
    });
  });

  it('DEFAULT: not asked → no `usage` on the result and no `reportUsage` on any request', async () => {
    const { requests, adapter } = spy(script());
    const result = await runAgentTurn({ adapter, ...hi, tools: [echo] });
    expect(result).toEqual({ ok: true, text: 'ab', stopReason: 'end' });
    expect(Object.keys(result)).toEqual(['ok', 'text', 'stopReason']);
    for (const request of requests) expect(request).not.toHaveProperty('reportUsage');
  });
});
