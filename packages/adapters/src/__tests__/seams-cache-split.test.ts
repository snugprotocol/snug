/**
 * TASK-20261221-proven-updates S9 (AC21, adapter half) — the cache split (amends ADR-0012 §2).
 *
 * With `cache: true` AND `cachePrefixChars`, the Anthropic adapter sends `system` as two cached
 * text blocks split at that offset — the stable prefix, then the per-turn rest — and puts a
 * third breakpoint on the newest tool result, so a tool loop reads back everything it already
 * sent (three of the four breakpoints the API allows; prompt-caching page, read 2026-12-21:
 * "You can define up to 4 cache breakpoints", tool results are cacheable content blocks).
 *
 * The split is a property of the whole `runAgentTurn` call: replayed thinking blocks are valid
 * only while `system`, `tools` and every earlier message are unchanged, so `system` is delivered
 * the same way on every iteration. Moving a `cache_control` marker is not an edit of a message.
 * Adapters without cache control ignore the option; without it nothing changes.
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentRoundTrip, type AgentTool } from '../agent-turn.js';
import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { localAdapter } from '../local.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import type { AdapterMessage, AdapterRequest, AgentAdapter, FetchLike } from '../types.js';
import { block, fakeFetch, sseResponse, streamOf } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const STABLE = 'You build apps. Rules: one file.\n';
const PER_TURN = '<app_map>index.html 1-200</app_map>';
const SYSTEM = STABLE + PER_TURN;
const EPHEMERAL = { type: 'ephemeral' };
const TOOL = { name: 'app_read', description: 'Reads.', inputSchema: { type: 'object' } };

const CLAUDE_OK = claude.start({ input_tokens: 5 }) + claude.text(0, 'ok') + claude.end('end_turn', 1);

const THINKING_REPLY_BLOCKS = [
  { type: 'thinking', thinking: 'Read first.', signature: 'TRANSCRIBED-illustrative-signature-0010+/==' },
  { type: 'text', text: 'Reading.' },
  { type: 'tool_use', id: 'toolu_1', name: 'app_read', input: { from: 1 } },
  { type: 'tool_use', id: 'toolu_2', name: 'app_read', input: { from: 50 } },
];

const LOOP: AdapterMessage[] = [
  { role: 'user', content: 'change it' },
  {
    role: 'assistant',
    content: 'Reading.',
    toolCalls: [
      { id: 'toolu_1', name: 'app_read', input: { from: 1 } },
      { id: 'toolu_2', name: 'app_read', input: { from: 50 } },
    ],
    providerContent: { provider: 'anthropic', blocks: THINKING_REPLY_BLOCKS },
  },
  { role: 'tool', toolCallId: 'toolu_1', content: 'lines 1-49' },
  { role: 'tool', toolCallId: 'toolu_2', content: 'lines 50-99' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'toolu_3', name: 'app_read', input: { from: 100 } }] },
  { role: 'tool', toolCallId: 'toolu_3', content: 'lines 100-149' },
];

async function claudeBody(request: Partial<AdapterRequest>, baseUrl?: string) {
  const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_OK));
  const adapter = anthropicAdapter({ apiKey: 'k', fetch: fetchImpl, ...(baseUrl !== undefined ? { baseUrl } : {}) });
  await adapter.complete({ system: SYSTEM, messages: [{ role: 'user', content: 'hi' }], ...request });
  return calls[0]!;
}

const markers = (body: unknown): number => JSON.stringify(body).split('"cache_control"').length - 1;

describe('anthropic — system in two cached blocks, plus the newest tool result', () => {
  it('splits `system` at the offset: the stable prefix, then the per-turn rest, each a breakpoint', async () => {
    const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars: STABLE.length });
    expect(bodyJson.system).toEqual([
      { type: 'text', text: STABLE, cache_control: EPHEMERAL },
      { type: 'text', text: PER_TURN, cache_control: EPHEMERAL },
    ]);
    // No tool result yet (the first request of a loop): two breakpoints, none on the messages.
    expect(bodyJson.messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(markers(bodyJson)).toBe(2);
  });

  it('marks the NEWEST tool result and no other — three breakpoints in all, of the four allowed', async () => {
    const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars: STABLE.length, messages: LOOP, tools: [TOOL] });
    expect(bodyJson.messages).toEqual([
      { role: 'user', content: 'change it' },
      // The reply's own blocks go back exactly as they came (thinking first, unchanged).
      { role: 'assistant', content: THINKING_REPLY_BLOCKS },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'lines 1-49' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'lines 50-99' },
        ],
      },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_3', name: 'app_read', input: { from: 100 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_3', content: 'lines 100-149', cache_control: EPHEMERAL }] },
    ]);
    expect(markers(bodyJson)).toBe(3);
    expect(markers(bodyJson.tools)).toBe(0);
  });

  it('of several results answering one reply, the last one carries the breakpoint', async () => {
    const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars: STABLE.length, messages: LOOP.slice(0, 4), tools: [TOOL] });
    const messages = bodyJson.messages as Array<{ content: unknown }>;
    expect(messages.at(-1)!.content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_1', content: 'lines 1-49' },
      { type: 'tool_result', tool_use_id: 'toolu_2', content: 'lines 50-99', cache_control: EPHEMERAL },
    ]);
    expect(markers(bodyJson)).toBe(3);
  });

  it('a user message after the newest tool result leaves the breakpoint on that result', async () => {
    const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars: STABLE.length, messages: [...LOOP.slice(0, 4), { role: 'user', content: 'and?' }], tools: [TOOL] });
    expect(markers(bodyJson)).toBe(3);
    expect(JSON.stringify((bodyJson.messages as unknown[]).at(-1))).not.toContain('cache_control');
  });

  it.each([
    ['zero', 0],
    ['the whole text', SYSTEM.length],
    ['past the end', SYSTEM.length + 10],
    ['negative', -3],
    ['not a number', Number.NaN],
  ])('an offset with nothing on one side (%s) sends ONE cached block — never an empty text block', async (_label, cachePrefixChars) => {
    const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars });
    expect(bodyJson.system).toEqual([{ type: 'text', text: SYSTEM, cache_control: EPHEMERAL }]);
  });

  it('a fractional offset is floored; an offset inside a surrogate pair steps back to before it', async () => {
    const floored = await claudeBody({ cache: true, cachePrefixChars: STABLE.length + 0.9 });
    expect((floored.bodyJson.system as Array<{ text: string }>).map((part) => part.text)).toEqual([STABLE, PER_TURN]);
    const emoji = await claudeBody({ cache: true, cachePrefixChars: 3, system: 'ab😀cd' });
    expect((emoji.bodyJson.system as Array<{ text: string }>).map((part) => part.text)).toEqual(['ab', '😀cd']);
  });

  it('the two blocks join back to exactly the system text, whatever the offset', async () => {
    for (let offset = 1; offset < SYSTEM.length; offset += 7) {
      const { bodyJson } = await claudeBody({ cache: true, cachePrefixChars: offset });
      expect((bodyJson.system as Array<{ text: string }>).map((part) => part.text).join('')).toBe(SYSTEM);
    }
  });
});

describe('the split is opt-in twice over — and never reaches a server that cannot take it', () => {
  it('DEFAULT: `cache` alone is ADR-0012’s single breakpoint on the last system block, none on the messages', async () => {
    const { bodyJson } = await claudeBody({ cache: true, messages: LOOP, tools: [TOOL] });
    expect(bodyJson.system).toEqual([{ type: 'text', text: SYSTEM, cache_control: EPHEMERAL }]);
    expect(markers(bodyJson)).toBe(1);
  });

  it('`cachePrefixChars` without `cache` is nothing at all: the body is byte-identical to the default', async () => {
    const plain = await claudeBody({ messages: LOOP, tools: [TOOL] });
    const offsetOnly = await claudeBody({ messages: LOOP, tools: [TOOL], cachePrefixChars: STABLE.length });
    expect(offsetOnly.init.body).toBe(plain.init.body);
    expect(markers(plain.bodyJson)).toBe(0);
    expect(plain.bodyJson.system).toBe(SYSTEM);
  });

  it('an endpoint that is not Anthropic’s gets no `cache_control`, asked or not (ADR-0012 §3)', async () => {
    const plain = await claudeBody({ messages: LOOP, tools: [TOOL] }, 'http://localhost:11434');
    const asked = await claudeBody({ messages: LOOP, tools: [TOOL], cache: true, cachePrefixChars: STABLE.length }, 'http://localhost:11434');
    expect(asked.init.body).toBe(plain.init.body);
  });

  it('Chat Completions, the local adapter and Responses ignore both options: their bodies do not move', async () => {
    const request = { system: SYSTEM, messages: LOOP, tools: [TOOL] };
    const split = { ...request, cache: true, cachePrefixChars: STABLE.length };
    const CHAT_OK = chat.text('ok') + chat.finish('stop') + chat.done;

    for (const build of [(fetch: FetchLike) => openaiAdapter({ apiKey: 'k', fetch }), (fetch: FetchLike) => localAdapter({ fetch })]) {
      const a = fakeFetch(() => sseResponse(CHAT_OK));
      await build(a.fetchImpl).complete(request);
      const b = fakeFetch(() => sseResponse(CHAT_OK));
      await build(b.fetchImpl).complete(split);
      expect(b.calls[0]!.init.body).toBe(a.calls[0]!.init.body);
      expect(markers(b.calls[0]!.bodyJson)).toBe(0);
    }

    const bearer: BearerSource = { get: async () => ({ ok: true, token: 't' }), refresh: async () => ({ ok: true, token: 't' }), redact: (text) => text };
    const done = block('response.completed', JSON.stringify({ type: 'response.completed', response: {} }));
    const a = fakeFetch(() => new Response(streamOf(done), { status: 200 }));
    await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: a.fetchImpl }).complete(request);
    const b = fakeFetch(() => new Response(streamOf(done), { status: 200 }));
    await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: b.fetchImpl }).complete(split);
    expect(b.calls[0]!.init.body).toBe(a.calls[0]!.init.body);
  });
});

describe('runAgentTurn — one way of delivering `system` for the whole call', () => {
  const read: AgentTool = { def: TOOL, run: (input) => `lines from ${String(input.from)}` };
  /** Iteration 1 writes the prefix; 2 and 3 read it back — as a provider would report it. */
  const legs = [
    claude.start({ input_tokens: 40, cache_creation_input_tokens: 5000, cache_read_input_tokens: 0 }) +
      claude.thinking(0, 'Read first.', 'TRANSCRIBED-illustrative-signature-0011+/==') +
      claude.toolUse(1, 'toolu_1', 'app_read', ['{"from":1}']) +
      claude.end('tool_use', 30),
    claude.start({ input_tokens: 20, cache_creation_input_tokens: 400, cache_read_input_tokens: 5000 }) +
      claude.toolUse(0, 'toolu_2', 'app_read', ['{"from":50}']) +
      claude.end('tool_use', 25),
    claude.start({ input_tokens: 15, cache_creation_input_tokens: 300, cache_read_input_tokens: 5400 }) + claude.text(0, 'Done.') + claude.end('end_turn', 4),
  ];

  async function loop(options: { cache?: boolean; cachePrefixChars?: number; reportUsage?: boolean }) {
    let leg = 0;
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(legs[leg++]!));
    const trips: AgentRoundTrip[] = [];
    const result = await runAgentTurn({
      adapter: anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }),
      system: SYSTEM,
      messages: [{ role: 'user', content: 'change it' }],
      tools: [read],
      onEvent: (event) => {
        if (event.type === 'round_trip') trips.push(event);
      },
      ...options,
    });
    return { calls, trips, result };
  }

  it('every iteration sends the same two system blocks and the same tools; the tail breakpoint follows the newest result', async () => {
    const { calls } = await loop({ cache: true, cachePrefixChars: STABLE.length });
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.bodyJson.system).toEqual(calls[0]!.bodyJson.system);
      expect(JSON.stringify(call.bodyJson.system)).toBe(JSON.stringify(calls[0]!.bodyJson.system));
      expect(call.bodyJson.tools).toEqual(calls[0]!.bodyJson.tools);
    }
    expect(calls.map((call) => markers(call.bodyJson))).toEqual([2, 3, 3]);
    // Marker aside, each request's messages extend the previous request's, byte for byte.
    const unmarked = (body: Record<string, unknown>) => JSON.stringify(body.messages).split(',"cache_control":{"type":"ephemeral"}').join('');
    expect(unmarked(calls[1]!.bodyJson).startsWith(unmarked(calls[0]!.bodyJson).slice(0, -1))).toBe(true);
    expect(unmarked(calls[2]!.bodyJson).startsWith(unmarked(calls[1]!.bodyJson).slice(0, -1))).toBe(true);
    // The thinking block of leg one goes back first and unchanged on both later requests.
    for (const call of calls.slice(1)) {
      const assistant = (call.bodyJson.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>)[1]!;
      expect(assistant.content[0]).toEqual({ type: 'thinking', thinking: 'Read first.', signature: 'TRANSCRIBED-illustrative-signature-0011+/==' });
    }
  });

  it('cache reads are reported per round trip and in the result: iteration 2 reads the prefix iteration 1 wrote', async () => {
    const { trips, result } = await loop({ cache: true, cachePrefixChars: STABLE.length, reportUsage: true });
    const usages = trips.map((trip) => (trip.response.ok ? trip.response.usage : undefined));
    expect(usages).toEqual([
      { inputTokens: 40, outputTokens: 30, cacheCreationTokens: 5000, cacheReadTokens: 0, promptTokens: 5040 },
      { inputTokens: 20, outputTokens: 25, cacheCreationTokens: 400, cacheReadTokens: 5000, promptTokens: 5420 },
      { inputTokens: 15, outputTokens: 4, cacheCreationTokens: 300, cacheReadTokens: 5400, promptTokens: 5715 },
    ]);
    expect(result).toMatchObject({
      ok: true,
      stopReason: 'end',
      usage: { roundTrips: 3, last: { cacheReadTokens: 5400, promptTokens: 5715 }, total: { promptTokens: 16_175, cacheReadTokens: 10_400, cacheCreationTokens: 5700, outputTokens: 59 } },
    });
  });

  it('DEFAULT: with `cache` alone every iteration is ADR-0012’s one breakpoint; with neither there is none', async () => {
    const cached = await loop({ cache: true });
    expect(cached.calls.map((call) => markers(call.bodyJson))).toEqual([1, 1, 1]);
    const plain = await loop({});
    expect(plain.calls.map((call) => markers(call.bodyJson))).toEqual([0, 0, 0]);
    expect(plain.calls.every((call) => call.bodyJson.system === SYSTEM)).toBe(true);
    expect(plain.result).toEqual({ ok: true, text: 'Done.', stopReason: 'end' });
  });

  it('forwards `cachePrefixChars` to the adapter only when the caller set it', async () => {
    const seen: AdapterRequest[] = [];
    const adapter: AgentAdapter = { complete: async (request) => (seen.push({ ...request }), { ok: true, text: 'x', toolCalls: [], stopReason: 'end' }) };
    await runAgentTurn({ adapter, system: SYSTEM, messages: [{ role: 'user', content: 'x' }], cache: true, cachePrefixChars: 12 });
    await runAgentTurn({ adapter, system: SYSTEM, messages: [{ role: 'user', content: 'x' }], cache: true });
    expect(seen[0]).toMatchObject({ cache: true, cachePrefixChars: 12 });
    expect(seen[1]).not.toHaveProperty('cachePrefixChars');
  });
});
