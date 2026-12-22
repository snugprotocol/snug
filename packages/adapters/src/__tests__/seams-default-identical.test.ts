/**
 * TASK-20261221-proven-updates S9 — BYTE-IDENTICAL BY DEFAULT.
 *
 * Every seam of this slice is opt-in. With none of the new options set, each adapter sends the
 * body it sent before the slice and `runAgentTurn` returns the result it returned — pinned here
 * as literal bytes and literal key lists, so any drift fails. (The Anthropic FIRST request is
 * pinned key for key by the key-models task in `anthropic-thinking.test.ts`; this file pins the
 * second request of a tool loop, the cached body, and the other three adapters.)
 *
 * These are characterization pins: they pass before the slice and must keep passing after.
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentTool, type AgentTurnEvent } from '../agent-turn.js';
import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { localAdapter } from '../local.js';
import { mockAdapter } from '../mock.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import type { AdapterMessage, AdapterRequest, AgentAdapter } from '../types.js';
import { block, fakeFetch, sseResponse, streamOf } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const TOOL = { name: 'echo', description: 'Echoes.', inputSchema: { type: 'object', properties: { v: { type: 'number' } } } };

/** The second request of a tool loop: history, a reply with its own blocks, a plain reply, results. */
const LOOP: AdapterMessage[] = [
  { role: 'user', content: 'go' },
  {
    role: 'assistant',
    content: 'Calling.',
    toolCalls: [{ id: 'toolu_1', name: 'echo', input: { v: 1 } }],
    providerContent: {
      provider: 'anthropic',
      blocks: [
        { type: 'thinking', thinking: 'Hm.', signature: 'TRANSCRIBED-illustrative-signature-0012+/==' },
        { type: 'text', text: 'Calling.' },
        { type: 'tool_use', id: 'toolu_1', name: 'echo', input: { v: 1 } },
      ],
    },
  },
  { role: 'tool', toolCallId: 'toolu_1', content: 'echoed:1' },
  { role: 'assistant', content: '', toolCalls: [{ id: 'toolu_2', name: 'echo', input: { v: 2 } }] },
  { role: 'tool', toolCallId: 'toolu_2', content: 'echoed:2' },
];
const request = { system: 'SYS', messages: LOOP, tools: [TOOL] };

const CLAUDE_OK = claude.start() + claude.text(0, 'ok') + claude.end('end_turn');
const CHAT_OK = chat.text('ok') + chat.finish('stop') + chat.done;

describe('request bodies, byte for byte', () => {
  it('anthropic — a tool-loop request with no new option', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_OK));
    await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete(request);
    expect(calls[0]!.init.body).toBe(
      '{"model":"claude-sonnet-5","max_tokens":128000,"system":"SYS","stream":true,"messages":[' +
        '{"role":"user","content":"go"},' +
        '{"role":"assistant","content":[{"type":"thinking","thinking":"Hm.","signature":"TRANSCRIBED-illustrative-signature-0012+/=="},{"type":"text","text":"Calling."},{"type":"tool_use","id":"toolu_1","name":"echo","input":{"v":1}}]},' +
        '{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_1","content":"echoed:1"}]},' +
        '{"role":"assistant","content":[{"type":"tool_use","id":"toolu_2","name":"echo","input":{"v":2}}]},' +
        '{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_2","content":"echoed:2"}]}' +
        '],"tools":[{"name":"echo","description":"Echoes.","input_schema":{"type":"object","properties":{"v":{"type":"number"}}}}]}',
    );
  });

  it('anthropic — `cache: true` alone is one breakpoint on one system block (ADR-0012)', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CLAUDE_OK));
    await anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ system: 'SYS', messages: [{ role: 'user', content: 'go' }], cache: true, maxOutputTokens: 512 });
    expect(calls[0]!.init.body).toBe(
      '{"model":"claude-sonnet-5","max_tokens":512,"system":[{"type":"text","text":"SYS","cache_control":{"type":"ephemeral"}}],"stream":true,"messages":[{"role":"user","content":"go"}]}',
    );
  });

  const CHAT_BODY =
    '"stream":true,"max_completion_tokens":MAX,"messages":[' +
    '{"role":"system","content":"SYS"},' +
    '{"role":"user","content":"go"},' +
    '{"role":"assistant","content":"Calling.","tool_calls":[{"id":"toolu_1","type":"function","function":{"name":"echo","arguments":"{\\"v\\":1}"}}]},' +
    '{"role":"tool","tool_call_id":"toolu_1","content":"echoed:1"},' +
    '{"role":"assistant","content":null,"tool_calls":[{"id":"toolu_2","type":"function","function":{"name":"echo","arguments":"{\\"v\\":2}"}}]},' +
    '{"role":"tool","tool_call_id":"toolu_2","content":"echoed:2"}' +
    '],"tools":[{"type":"function","function":{"name":"echo","description":"Echoes.","parameters":{"type":"object","properties":{"v":{"type":"number"}}}}}]}';

  it('chat completions — no stream_options, no cache field', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_OK));
    await openaiAdapter({ apiKey: 'k', fetch: fetchImpl }).complete(request);
    expect(calls[0]!.init.body).toBe(`{"model":"gpt-4o",${CHAT_BODY.replace('MAX', '128000')}`);
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('local — the same wire with the 8,192 cap', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(CHAT_OK));
    await localAdapter({ fetch: fetchImpl, model: 'llama3.2' }).complete(request);
    expect(calls[0]!.init.body).toBe(`{"model":"llama3.2",${CHAT_BODY.replace('MAX', '8192')}`);
  });

  it('responses (ChatGPT plan) — exactly model, instructions, input, tools, store, stream', async () => {
    const bearer: BearerSource = { get: async () => ({ ok: true, token: 't' }), refresh: async () => ({ ok: true, token: 't' }), redact: (text) => text };
    const done = block('response.completed', JSON.stringify({ type: 'response.completed', response: {} }));
    const { calls, fetchImpl } = fakeFetch(() => new Response(streamOf(done), { status: 200 }));
    await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }).complete(request);
    expect(calls[0]!.init.body).toBe(
      '{"model":"gpt-5","instructions":"SYS","input":[' +
        '{"role":"user","content":"go"},' +
        '{"role":"assistant","content":"Calling."},' +
        '{"type":"function_call","call_id":"toolu_1","name":"echo","arguments":"{\\"v\\":1}"},' +
        '{"type":"function_call_output","call_id":"toolu_1","output":"echoed:1"},' +
        '{"type":"function_call","call_id":"toolu_2","name":"echo","arguments":"{\\"v\\":2}"},' +
        '{"type":"function_call_output","call_id":"toolu_2","output":"echoed:2"}' +
        '],"tools":[{"type":"function","name":"echo","description":"Echoes.","parameters":{"type":"object","properties":{"v":{"type":"number"}}}}],"store":false,"stream":true}',
    );
  });
});

describe('runAgentTurn — what it asks of an adapter and what it returns, key for key', () => {
  const echo: AgentTool = { def: TOOL, run: (input) => `echoed:${String(input.v)}` };
  const script = () => mockAdapter([{ text: 'Calling.', toolCalls: [{ name: 'echo', input: { v: 1 } }] }, { text: ' Done.' }]);
  const spy = (inner: AgentAdapter) => {
    const requests: AdapterRequest[] = [];
    return { requests, adapter: { complete: (r: AdapterRequest) => (requests.push({ ...r, messages: [...r.messages] }), inner.complete(r)) } };
  };

  it('a tool round then a final reply', async () => {
    const { requests, adapter } = spy(script());
    const events: AgentTurnEvent[] = [];
    const result = await runAgentTurn({ adapter, system: 'SYS', messages: [{ role: 'user', content: 'go' }], tools: [echo], onEvent: (event) => events.push(event) });
    expect(JSON.stringify(result)).toBe('{"ok":true,"text":"Calling. Done.","stopReason":"end"}');
    expect(requests.map((r) => Object.keys(r))).toEqual([
      ['system', 'messages', 'tools', 'signal', 'onDelta'],
      ['system', 'messages', 'tools', 'signal', 'onDelta'],
    ]);
    expect(JSON.stringify(requests[1]!.messages)).toBe(
      '[{"role":"user","content":"go"},{"role":"assistant","content":"Calling.","toolCalls":[{"id":"call_1_1","name":"echo","input":{"v":1}}]},{"role":"tool","toolCallId":"call_1_1","content":"echoed:1"}]',
    );
    expect(events.map((event) => event.type)).toEqual(['round_trip_start', 'round_trip', 'tool_call', 'tool_result', 'round_trip_start', 'round_trip']);
    const trip = events[1]!;
    expect(trip.type === 'round_trip' && Object.keys(trip.request)).toEqual(['system', 'messages', 'tools']);
    expect(trip.type === 'round_trip' && JSON.stringify(trip.response)).toBe(
      '{"ok":true,"text":"Calling.","toolCalls":[{"id":"call_1_1","name":"echo","input":{"v":1}}],"stopReason":"tool_use"}',
    );
  });

  it('`cache` and `maxOutputTokens` are still the only optional keys, in their old places', async () => {
    const { requests, adapter } = spy(script());
    await runAgentTurn({ adapter, system: 'SYS', messages: [{ role: 'user', content: 'go' }], tools: [echo], cache: true, maxOutputTokens: 9 });
    expect(Object.keys(requests[0]!)).toEqual(['system', 'messages', 'tools', 'signal', 'onDelta', 'cache', 'maxOutputTokens']);
  });

  it.each([
    ['a reply cut by the output cap (text alone)', [{ text: '{"rows":[', stopReason: 'max_tokens' as const }], '{"ok":true,"text":"{\\"rows\\":[","stopReason":"max_tokens"}'],
    ['an adapter error', [{ text: '', error: { code: 'NETWORK_ERROR', message: 'down', retryable: true } }], '{"ok":false,"code":"NETWORK_ERROR","message":"down","retryable":true}'],
    ['an exhausted script', [], '{"ok":false,"code":"HOST_ERROR","message":"mock script exhausted after 0 turn(s)","retryable":false}'],
  ])('%s', async (_label, turns, expected) => {
    const result = await runAgentTurn({ adapter: mockAdapter(turns), system: 'S', messages: [{ role: 'user', content: 'x' }] });
    expect(JSON.stringify(result)).toBe(expected);
  });

  it('the iteration cap', async () => {
    const looping = mockAdapter(Array.from({ length: 4 }, () => ({ text: 't', toolCalls: [{ name: 'echo', input: { v: 1 } }] })));
    const result = await runAgentTurn({ adapter: looping, system: 'S', messages: [{ role: 'user', content: 'x' }], tools: [echo], maxIterations: 2 });
    expect(JSON.stringify(result)).toBe(
      '{"ok":false,"code":"HOST_ERROR","message":"tool loop exceeded 2 iterations without a final reply","retryable":false,"partialText":"tt"}',
    );
  });
});
