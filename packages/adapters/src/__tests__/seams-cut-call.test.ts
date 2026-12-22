/**
 * TASK-20261221-proven-updates S9 (AC18, adapter half) — a cut reply never runs a tool.
 *
 * Before this slice a reply cut by the output cap INSIDE a tool call still dispatched that
 * tool with `{}` and replayed it (probed on this branch — task file, binding item 2). Now the
 * adapter FLAGS the reply (`truncated`: which limit, how many of `toolCalls` arrived whole,
 * which call was cut) and the loop never dispatches a cut call. Calls that completed before
 * the cut run. The loop then ENDS: with thinking blocks replayed, an assistant message sent
 * back without its cut `tool_use` is a 400 and so is a `tool_use` left without a result — so
 * a truncated reply is never replayed. What follows is the caller's decision.
 *
 * `toolCalls` itself is unchanged (the cut call is still listed when it was listed before):
 * `truncated.completeCalls` is what separates the calls that may run from the one that may not.
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentTool, type AgentTurnEvent } from '../agent-turn.js';
import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import type { AdapterRequest, AdapterResult, AgentAdapter } from '../types.js';
import { abortErrorStream, block, fakeFetch, sseResponse, streamOf } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };
const EDIT = { name: 'edit', description: 'd', inputSchema: { type: 'object' } };

const WHOLE = ['{"path":"a.html",', '"text":"x"}'];
const CUT = ['{"path":"b.html","text":"<!doctype html><ht'];

async function claudeReply(stream: string): Promise<AdapterResult> {
  const { fetchImpl } = fakeFetch(() => sseResponse(stream));
  return anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, tools: [EDIT] });
}

describe('anthropic — a reply cut by a limit', () => {
  it('cut inside the second call: the first is whole, the second is flagged and never counted as complete', async () => {
    const result = await claudeReply(
      claude.start() + claude.text(0, 'Editing.') + claude.toolUse(1, 'toolu_a', 'edit', WHOLE) + claude.toolUse(2, 'toolu_b', 'edit', CUT) + claude.end('max_tokens'),
    );
    expect(result).toEqual({
      ok: true,
      text: 'Editing.',
      toolCalls: [
        { id: 'toolu_a', name: 'edit', input: { path: 'a.html', text: 'x' } },
        { id: 'toolu_b', name: 'edit', input: {} },
      ],
      stopReason: 'max_tokens',
      model: 'claude-sonnet-5',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'toolu_b', name: 'edit' } },
    });
    // Never replayed, so the blocks that only a replay needs are not handed on.
    expect(result).not.toHaveProperty('providerContent');
  });

  it('cut before the block was even closed: the call is not listed, and is still named', async () => {
    const result = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_b', 'edit', CUT, false) + claude.end('max_tokens'));
    expect(result).toMatchObject({ ok: true, toolCalls: [], stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 0, cutCall: { id: 'toolu_b', name: 'edit' } } });
  });

  it('cut before any input arrived: an empty input under a limit stop is a cut call, never `{}`', async () => {
    const result = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_b', 'edit', []) + claude.end('max_tokens'));
    expect(result).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 0, cutCall: { id: 'toolu_b', name: 'edit' } } });
  });

  it('the last call’s input parses whole: no call was cut, the reply is still flagged and still ends the loop', async () => {
    const result = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_a', 'edit', WHOLE) + claude.end('max_tokens'));
    expect(result).toMatchObject({ toolCalls: [{ id: 'toolu_a' }], stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1 } });
    expect((result as { truncated?: object }).truncated).not.toHaveProperty('cutCall');
  });

  it('cut in text AFTER a whole call: flagged, the call is complete', async () => {
    const result = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_a', 'edit', WHOLE) + claude.text(1, 'And then') + claude.end('max_tokens'));
    expect(result).toMatchObject({ text: 'And then', stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1 } });
  });

  it('only the LAST block can have been cut: an earlier call whose JSON is broken is today’s `{}` call, and complete', async () => {
    const result = await claudeReply(
      claude.start() + claude.toolUse(0, 'toolu_a', 'edit', ['{"path":']) + claude.toolUse(1, 'toolu_b', 'edit', CUT) + claude.end('max_tokens'),
    );
    expect(result).toMatchObject({ toolCalls: [{ id: 'toolu_a', input: {} }, { id: 'toolu_b' }], truncated: { completeCalls: 1, cutCall: { id: 'toolu_b' } } });
  });

  it('the context window as the limit (`model_context_window_exceeded`): classified, where it fell to `end` before', async () => {
    const inCall = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_b', 'edit', CUT) + claude.end('model_context_window_exceeded'));
    expect(inCall).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'context', completeCalls: 0, cutCall: { id: 'toolu_b', name: 'edit' } } });
    const inText = await claudeReply(claude.start() + claude.text(0, '{"rows":[') + claude.end('model_context_window_exceeded'));
    expect(inText).toEqual({ ok: true, text: '{"rows":[', toolCalls: [], stopReason: 'max_tokens', model: 'claude-sonnet-5', truncated: { kind: 'context', completeCalls: 0 } });
  });

  it('UNCHANGED: text alone cut by the output cap is `max_tokens` and nothing more', async () => {
    const result = await claudeReply(claude.start() + claude.text(0, '{"rows":[') + claude.end('max_tokens'));
    expect(result).toEqual({ ok: true, text: '{"rows":[', toolCalls: [], stopReason: 'max_tokens', model: 'claude-sonnet-5' });
  });

  it('UNCHANGED: a reply that ended in `tool_use` is not flagged — even when a call’s JSON does not parse', async () => {
    const result = await claudeReply(claude.start() + claude.toolUse(0, 'toolu_a', 'edit', ['{"path":']) + claude.end('tool_use'));
    expect(result).toMatchObject({ toolCalls: [{ id: 'toolu_a', name: 'edit', input: {} }], stopReason: 'tool_use' });
    expect(result).not.toHaveProperty('truncated');
    expect(result).toHaveProperty('providerContent');
  });
});

describe('chat completions — finish_reason "length"', () => {
  const reply = async (stream: string): Promise<AdapterResult> => {
    const { fetchImpl } = fakeFetch(() => sseResponse(stream));
    return openaiAdapter({ apiKey: 'k', fetch: fetchImpl }).complete({ ...hi, tools: [EDIT] });
  };

  it('cut inside the second call', async () => {
    const result = await reply(chat.text('Editing.') + chat.call(0, 'call_a', 'edit', WHOLE) + chat.call(1, 'call_b', 'edit', CUT) + chat.finish('length') + chat.done);
    expect(result).toEqual({
      ok: true,
      text: 'Editing.',
      toolCalls: [
        { id: 'call_a', name: 'edit', input: { path: 'a.html', text: 'x' } },
        { id: 'call_b', name: 'edit', input: {} },
      ],
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'call_b', name: 'edit' } },
    });
  });

  it('cut before any argument arrived, and a last call that parses whole', async () => {
    const empty = await reply(chat.call(0, 'call_b', 'edit', []) + chat.finish('length') + chat.done);
    expect(empty).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 0, cutCall: { id: 'call_b', name: 'edit' } } });
    const whole = await reply(chat.call(0, 'call_a', 'edit', WHOLE) + chat.finish('length') + chat.done);
    expect((whole as { truncated?: object }).truncated).toEqual({ kind: 'output', completeCalls: 1 });
    expect(whole).toMatchObject({ stopReason: 'max_tokens' });
  });

  it('UNCHANGED: `tool_calls` with unparseable arguments is today’s `{}` call; `length` on text alone is `max_tokens` only', async () => {
    const broken = await reply(chat.call(0, 'call_a', 'edit', ['{"path":']) + chat.finish('tool_calls') + chat.done);
    expect(broken).toEqual({ ok: true, text: '', toolCalls: [{ id: 'call_a', name: 'edit', input: {} }], stopReason: 'tool_use' });
    const text = await reply(chat.text('{"rows":[') + chat.finish('length') + chat.done);
    expect(text).toEqual({ ok: true, text: '{"rows":[', toolCalls: [], stopReason: 'max_tokens' });
  });
});

describe('responses (ChatGPT plan) — `max_output_tokens` and the client-side ceiling are both the output limit', () => {
  const bearer: BearerSource = { get: async () => ({ ok: true, token: 't' }), refresh: async () => ({ ok: true, token: 't' }), redact: (text) => text };
  const ev = (type: string, payload: Record<string, unknown>) => block(type, JSON.stringify({ type, ...payload }));
  const fnAdded = (index: number, callId: string) =>
    ev('response.output_item.added', { output_index: index, item: { type: 'function_call', arguments: '', call_id: callId, name: 'edit' } });
  const argsDelta = (index: number, delta: string) => ev('response.function_call_arguments.delta', { output_index: index, delta });
  const argsDone = (index: number, args: string) => ev('response.function_call_arguments.done', { output_index: index, arguments: args });
  const incomplete = ev('response.incomplete', { response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } });

  it('`response.incomplete` inside the second call: the first has its `.done`, the second does not', async () => {
    const stream = fnAdded(0, 'call_a') + argsDelta(0, WHOLE.join('')) + argsDone(0, WHOLE.join('')) + fnAdded(1, 'call_b') + argsDelta(1, CUT[0]!) + incomplete;
    const { fetchImpl } = fakeFetch(() => new Response(streamOf(stream), { status: 200 }));
    const result = await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }).complete({ ...hi, tools: [EDIT] });
    expect(result).toEqual({
      ok: true,
      text: '',
      toolCalls: [
        { id: 'call_a', name: 'edit', input: { path: 'a.html', text: 'x' } },
        { id: 'call_b', name: 'edit', input: {} },
      ],
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'call_b', name: 'edit' } },
    });
  });

  it('the character ceiling hit inside a call is `kind: "output"`, and the cut call is flagged', async () => {
    const chunks = [fnAdded(0, 'call_b'), ...Array.from({ length: 10 }, () => argsDelta(0, '0123456789'))];
    const { fetchImpl } = fakeFetch((_url, init) => new Response(abortErrorStream(init.signal, ...chunks), { status: 200 }));
    const result = await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl, maxTokens: 10 }).complete({ ...hi, tools: [EDIT] });
    expect(result).toMatchObject({
      ok: true,
      toolCalls: [{ id: 'call_b', name: 'edit', input: {} }],
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 0, cutCall: { id: 'call_b', name: 'edit' } },
    });
  }, 5_000);

  it('UNCHANGED: text alone cut by either is `max_tokens` and nothing more', async () => {
    const { fetchImpl } = fakeFetch(() => new Response(streamOf(ev('response.output_text.delta', { output_index: 0, delta: 'Once' }) + incomplete), { status: 200 }));
    const result = await openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }).complete(hi);
    expect(result).toEqual({ ok: true, text: 'Once', toolCalls: [], stopReason: 'max_tokens' });
  });
});

describe('runAgentTurn — the cut call is never dispatched, the loop ends, the whole calls ran', () => {
  function editTool(ran: unknown[]): AgentTool {
    return { def: EDIT, run: (input) => (ran.push(input), 'edited') };
  }
  function counting(inner: AgentAdapter) {
    const requests: AdapterRequest[] = [];
    return { requests, adapter: { complete: (request: AdapterRequest) => (requests.push({ ...request, messages: [...request.messages] }), inner.complete(request)) } };
  }
  const cutStream =
    claude.start({ input_tokens: 900 }) +
    claude.thinking(0, 'Two edits.', 'TRANSCRIBED-illustrative-signature-0009+/==') +
    claude.text(1, 'Editing.') +
    claude.toolUse(2, 'toolu_a', 'edit', WHOLE) +
    claude.toolUse(3, 'toolu_b', 'edit', CUT) +
    claude.end('max_tokens', 128_000);

  it('through the Anthropic adapter: one request, the first edit ran, the cut one did not, nothing is replayed', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(cutStream));
    const ran: unknown[] = [];
    const events: AgentTurnEvent[] = [];
    const result = await runAgentTurn({
      adapter: anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }),
      ...hi,
      tools: [editTool(ran)],
      onEvent: (event) => events.push(event),
    });
    expect(result).toEqual({
      ok: true,
      text: 'Editing.',
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'toolu_b', name: 'edit' } },
    });
    expect(ran).toEqual([{ path: 'a.html', text: 'x' }]);
    expect(calls, 'a truncated reply ends the loop: its assistant message is never sent back').toHaveLength(1);
    expect(events.filter((event) => event.type === 'tool_call').map((event) => (event.type === 'tool_call' ? event.call.id : ''))).toEqual(['toolu_a']);
    expect(events.filter((event) => event.type === 'tool_result')).toHaveLength(1);
  });

  it('a cut call alone: nothing is dispatched at all (it used to run with `{}`)', async () => {
    const { calls, fetchImpl } = fakeFetch(() => sseResponse(claude.start() + claude.toolUse(0, 'toolu_b', 'edit', CUT) + claude.end('max_tokens')));
    const ran: unknown[] = [];
    const result = await runAgentTurn({ adapter: anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }), ...hi, tools: [editTool(ran)] });
    expect(ran).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: '', stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 0, cutCall: { id: 'toolu_b', name: 'edit' } } });
  });

  it('through Chat Completions and Responses the same holds', async () => {
    const ranChat: unknown[] = [];
    const chatFetch = fakeFetch(() => sseResponse(chat.call(0, 'call_a', 'edit', WHOLE) + chat.call(1, 'call_b', 'edit', CUT) + chat.finish('length') + chat.done));
    const chatResult = await runAgentTurn({ adapter: openaiAdapter({ apiKey: 'k', fetch: chatFetch.fetchImpl }), ...hi, tools: [editTool(ranChat)] });
    expect(ranChat).toEqual([{ path: 'a.html', text: 'x' }]);
    expect(chatFetch.calls).toHaveLength(1);
    expect(chatResult).toMatchObject({ ok: true, stopReason: 'max_tokens', truncated: { completeCalls: 1, cutCall: { id: 'call_b' } } });
  });

  it('an adapter that says `max_tokens` with tool calls and no detail: which call was cut is unknown, so none runs', async () => {
    const vague: AgentAdapter = {
      complete: async () => ({ ok: true, text: 't', toolCalls: [{ id: 'x1', name: 'edit', input: { path: 'a' } }, { id: 'x2', name: 'edit', input: {} }], stopReason: 'max_tokens' }),
    };
    const { requests, adapter } = counting(vague);
    const ran: unknown[] = [];
    const result = await runAgentTurn({ adapter, ...hi, tools: [editTool(ran)] });
    expect(ran).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: 't', stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 0 } });
  });

  it.each([
    ['negative', -1, 0],
    ['past the list', 99, 2],
    ['fractional', 1.5, 1],
    ['not a number', Number.NaN, 0],
  ])('a `completeCalls` that is %s never runs more than it can mean, and the result says what ran', async (_label, completeCalls, expected) => {
    const odd: AgentAdapter = {
      complete: async () => ({
        ok: true,
        text: '',
        toolCalls: [{ id: 'x1', name: 'edit', input: { n: 1 } }, { id: 'x2', name: 'edit', input: { n: 2 } }],
        stopReason: 'max_tokens',
        truncated: { kind: 'output', completeCalls },
      }),
    };
    const ran: unknown[] = [];
    const result = await runAgentTurn({ adapter: odd, ...hi, tools: [editTool(ran)] });
    expect(ran).toHaveLength(expected);
    expect(result).toEqual({ ok: true, text: '', stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: expected } });
  });

  it('a truncated reply reports usage like any other when it was asked for', async () => {
    const { fetchImpl } = fakeFetch(() => sseResponse(cutStream));
    const result = await runAgentTurn({ adapter: anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }), ...hi, tools: [editTool([])], reportUsage: true });
    expect(result).toMatchObject({ stopReason: 'max_tokens', usage: { roundTrips: 1, last: { promptTokens: 900, outputTokens: 128_000 }, total: { promptTokens: 900, outputTokens: 128_000 } } });
  });

  it('UNCHANGED: a whole tool round still loops, and a cut FINAL text reply is `max_tokens` with no flag', async () => {
    let turn = 0;
    const { calls, fetchImpl } = fakeFetch(() => {
      turn += 1;
      return sseResponse(
        turn === 1 ? claude.start() + claude.toolUse(0, 'toolu_a', 'edit', WHOLE) + claude.end('tool_use') : claude.start() + claude.text(0, '{"rows":[') + claude.end('max_tokens'),
      );
    });
    const ran: unknown[] = [];
    const result = await runAgentTurn({ adapter: anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }), ...hi, tools: [editTool(ran)] });
    expect(result).toEqual({ ok: true, text: '{"rows":[', stopReason: 'max_tokens' });
    expect(Object.keys(result)).toEqual(['ok', 'text', 'stopReason']);
    expect(calls).toHaveLength(2);
    expect(ran).toHaveLength(1);
  });
});
