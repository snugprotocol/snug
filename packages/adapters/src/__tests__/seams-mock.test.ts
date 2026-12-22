/**
 * TASK-20261221-proven-updates S9 — what the scripted mock can now script, so the playground's
 * harness tests (slices 11 and 14) can drive every seam without a provider: reported usage, a
 * reply cut by a limit, a classified limit error, and requests it can observe or answer from.
 * A script that uses none of it plays exactly as before (mock.test.ts, unedited).
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentTool } from '../agent-turn.js';
import { mockAdapter, type MockTurn } from '../mock.js';
import type { AdapterRequest } from '../types.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'go' }] };
const edit = (ran: unknown[]): AgentTool => ({ def: { name: 'edit', description: 'd', inputSchema: { type: 'object' } }, run: (input) => (ran.push(input), 'ok') });

describe('MockTurn.usage', () => {
  it('is returned as scripted, on a final turn and on a tool turn', async () => {
    const adapter = mockAdapter([
      { text: '', toolCalls: [{ name: 'edit', input: {} }], usage: { promptTokens: 900, cacheCreationTokens: 800 } },
      { text: 'done', usage: { promptTokens: 950, outputTokens: 3, cacheReadTokens: 800 } },
    ]);
    expect(await adapter.complete(hi)).toEqual({
      ok: true,
      text: '',
      toolCalls: [{ id: 'call_1_1', name: 'edit', input: {} }],
      stopReason: 'tool_use',
      usage: { promptTokens: 900, cacheCreationTokens: 800 },
    });
    expect(await adapter.complete(hi)).toEqual({ ok: true, text: 'done', toolCalls: [], stopReason: 'end', usage: { promptTokens: 950, outputTokens: 3, cacheReadTokens: 800 } });
  });

  it('a turn with none scripted carries none (the default is unchanged)', async () => {
    expect(await mockAdapter([{ text: 'x' }]).complete({ ...hi, reportUsage: true })).toEqual({ ok: true, text: 'x', toolCalls: [], stopReason: 'end' });
  });
});

describe('MockTurn.truncated — a reply cut by a limit', () => {
  it('cut inside a call: the scripted calls are whole, the cut one follows them with an empty input', async () => {
    const adapter = mockAdapter([{ text: 'Editing.', toolCalls: [{ name: 'edit', input: { n: 1 } }], truncated: { cutCall: { name: 'edit' } } }]);
    expect(await adapter.complete(hi)).toEqual({
      ok: true,
      text: 'Editing.',
      toolCalls: [
        { id: 'call_1_1', name: 'edit', input: { n: 1 } },
        { id: 'call_1_2', name: 'edit', input: {} },
      ],
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'call_1_2', name: 'edit' } },
    });
  });

  it('cut after whole calls, and cut by the context window', async () => {
    const afterCalls = await mockAdapter([{ text: '', toolCalls: [{ name: 'edit', input: {} }], truncated: {} }]).complete(hi);
    expect(afterCalls).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1 } });
    const context = await mockAdapter([{ text: 'par', truncated: { kind: 'context' } }]).complete(hi);
    expect(context).toEqual({ ok: true, text: 'par', toolCalls: [], stopReason: 'max_tokens', truncated: { kind: 'context', completeCalls: 0 } });
  });

  it('drives the loop: the whole call runs, the cut call never does, and the script’s next turn is never asked for', async () => {
    const ran: unknown[] = [];
    const requests: AdapterRequest[] = [];
    const adapter = mockAdapter(
      [{ text: 'Editing.', toolCalls: [{ name: 'edit', input: { n: 1 } }], truncated: { cutCall: { name: 'edit' } }, usage: { promptTokens: 10, outputTokens: 8192 } }, { text: 'never' }],
      { onRequest: (request) => requests.push(request) },
    );
    const result = await runAgentTurn({ adapter, ...hi, tools: [edit(ran)], reportUsage: true });
    expect(result).toEqual({
      ok: true,
      text: 'Editing.',
      stopReason: 'max_tokens',
      truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'call_1_2', name: 'edit' } },
      usage: { roundTrips: 1, last: { promptTokens: 10, outputTokens: 8192 }, total: { promptTokens: 10, outputTokens: 8192 } },
    });
    expect(ran).toEqual([{ n: 1 }]);
    expect(requests).toHaveLength(1);
  });

  it('UNCHANGED: `stopReason: "max_tokens"` on a tool turn is still ignored without `truncated`', async () => {
    const result = await mockAdapter([{ text: '', toolCalls: [{ name: 'edit', input: {} }], stopReason: 'max_tokens' }]).complete(hi);
    expect(result).toEqual({ ok: true, text: '', toolCalls: [{ id: 'call_1_1', name: 'edit', input: {} }], stopReason: 'tool_use' });
  });
});

describe('MockTurn.error.limit — a classified limit error', () => {
  it('rides the scripted error, and through the loop', async () => {
    const turn: MockTurn = { text: '', error: { code: 'HOST_ERROR', message: 'HTTP 400: prompt is too long', retryable: false, limit: { kind: 'context', max: 200_000 } } };
    const expected = { ok: false, code: 'HOST_ERROR', message: 'HTTP 400: prompt is too long', retryable: false, limit: { kind: 'context', max: 200_000 } };
    expect(await mockAdapter([turn]).complete(hi)).toEqual(expected);
    expect(await runAgentTurn({ adapter: mockAdapter([turn]), ...hi })).toEqual(expected);
  });

  it('an output-cap rejection is scripted the same way', async () => {
    const result = await mockAdapter([{ text: '', error: { code: 'HOST_ERROR', message: 'HTTP 400', retryable: false, limit: { kind: 'output', max: 16_384 } } }]).complete(hi);
    expect(result).toMatchObject({ ok: false, limit: { kind: 'output', max: 16_384 } });
  });
});

describe('request-observing mode', () => {
  it('`onRequest` sees every request in order, with the messages as they stood when it was sent', async () => {
    const seen: Array<{ index: number; request: AdapterRequest }> = [];
    const adapter = mockAdapter([{ text: 'a', toolCalls: [{ name: 'edit', input: {} }] }, { text: 'b' }], {
      onRequest: (request, index) => seen.push({ index, request }),
    });
    await runAgentTurn({ adapter, system: 'SYS', messages: [{ role: 'user', content: 'go' }], tools: [edit([])], cache: true, cachePrefixChars: 2, maxOutputTokens: 77 });
    expect(seen.map((entry) => entry.index)).toEqual([0, 1]);
    // A snapshot: the loop went on to append to its conversation, the first request did not grow.
    expect(seen[0]!.request.messages).toEqual([{ role: 'user', content: 'go' }]);
    expect(seen[1]!.request.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    // Append-only is checkable from here: request 2 starts with request 1.
    expect(seen[1]!.request.messages.slice(0, 1)).toEqual(seen[0]!.request.messages);
    expect(seen[0]!.request).toMatchObject({ system: 'SYS', cache: true, cachePrefixChars: 2, maxOutputTokens: 77 });
    expect(seen[0]!.request.tools?.map((tool) => tool.name)).toEqual(['edit']);
  });

  it('a turn may be a function of the request — e.g. usage that follows what was sent', async () => {
    const sized = (request: AdapterRequest): MockTurn['usage'] => {
      const chars = request.system.length + JSON.stringify(request.messages).length;
      const prefix = Math.floor((request.cachePrefixChars ?? 0) / 4);
      return { promptTokens: Math.ceil(chars / 4), cacheReadTokens: request.messages.length > 1 ? prefix : 0 };
    };
    const adapter = mockAdapter([
      (request) => ({ text: '', toolCalls: [{ name: 'edit', input: {} }], usage: sized(request) }),
      (request, index) => ({ text: `turn ${index}`, usage: sized(request) }),
    ]);
    const result = await runAgentTurn({ adapter, system: 'P'.repeat(400) + 'tail', messages: [{ role: 'user', content: 'go' }], tools: [edit([])], cache: true, cachePrefixChars: 400, reportUsage: true });
    expect(result).toMatchObject({ ok: true, text: 'turn 1', usage: { roundTrips: 2, last: { cacheReadTokens: 100 }, total: { cacheReadTokens: 100 } } });
  });

  it('a function turn can script an error or a cut reply like any other turn', async () => {
    const adapter = mockAdapter([() => ({ text: '', error: { code: 'HOST_ERROR', message: 'm', retryable: false, limit: { kind: 'context' } } })]);
    expect(await adapter.complete(hi)).toEqual({ ok: false, code: 'HOST_ERROR', message: 'm', retryable: false, limit: { kind: 'context' } });
  });

  it('past the end of the script the observer is still told, and the answer is the same exhausted error', async () => {
    const seen: number[] = [];
    const adapter = mockAdapter([], { onRequest: (_request, index) => seen.push(index) });
    expect(await adapter.complete(hi)).toMatchObject({ ok: false, code: 'HOST_ERROR', message: 'mock script exhausted after 0 turn(s)' });
    expect(seen).toEqual([0]);
  });
});
