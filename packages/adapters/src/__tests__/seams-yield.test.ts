/**
 * TASK-20261221-proven-updates S9 — the yield hook.
 *
 * `shouldYield(state)` is asked at the TOP of an iteration, once every tool result of the
 * previous one is in the conversation — never between a `tool_use` and its result, and never
 * before the first request (a call always makes at least one). It is told what the provider
 * reported and how many characters of tool results were appended since (context the provider
 * has not counted yet). Answering true ends the call with `stopReason: 'yielded'` and `usage`.
 * The loop knows nothing about why a caller yields. Without the hook nothing changes.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';

import { runAgentTurn, type AgentTool, type AgentTurnResult, type AgentTurnUsage, type AgentYieldState, type YieldingAgentTurnResult } from '../agent-turn.js';
import { mockAdapter, type MockTurn } from '../mock.js';
import type { AdapterRequest, AgentAdapter } from '../types.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'go' }] };

function harness(script: MockTurn[]) {
  const log: string[] = [];
  const requests: AdapterRequest[] = [];
  const inner = mockAdapter(script);
  const adapter: AgentAdapter = {
    complete(request) {
      log.push(`request ${requests.length}`);
      requests.push({ ...request, messages: [...request.messages] });
      return inner.complete(request);
    },
  };
  const tool = (name: string, output: string): AgentTool => ({
    def: { name, description: 'd', inputSchema: { type: 'object' } },
    run: async () => {
      log.push(`run ${name}`);
      await Promise.resolve();
      log.push(`done ${name}`);
      return output;
    },
  });
  return { log, requests, adapter, tools: [tool('read', 'r'.repeat(40)), tool('search', 's'.repeat(7))] };
}

const TWO_ROUNDS: MockTurn[] = [
  { text: 'a', toolCalls: [{ name: 'read', input: {} }, { name: 'search', input: {} }], usage: { promptTokens: 1000, outputTokens: 10 } },
  { text: 'b', toolCalls: [{ name: 'search', input: {} }], usage: { promptTokens: 1200, outputTokens: 20, cacheReadTokens: 1000 } },
  { text: 'c', usage: { promptTokens: 1300, outputTokens: 5 } },
];

describe('shouldYield — where it is asked', () => {
  it('after every tool result of the previous iteration, never between a call and its result, never before the first request', async () => {
    const { log, adapter, tools } = harness(TWO_ROUNDS);
    const states: AgentYieldState[] = [];
    const result = await runAgentTurn({
      adapter,
      ...hi,
      tools,
      shouldYield: (state) => {
        log.push(`yield? ${state.iteration}`);
        states.push(structuredClone(state));
        return false;
      },
    });
    expect(log).toEqual([
      'request 0',
      'run read',
      'done read',
      'run search',
      'done search',
      'yield? 1',
      'request 1',
      'run search',
      'done search',
      'yield? 2',
      'request 2',
    ]);
    expect(states).toEqual([
      {
        iteration: 1,
        pendingResultChars: 47,
        usage: { roundTrips: 1, last: { promptTokens: 1000, outputTokens: 10 }, total: { promptTokens: 1000, outputTokens: 10 } },
      },
      {
        iteration: 2,
        pendingResultChars: 7,
        usage: {
          roundTrips: 2,
          last: { promptTokens: 1200, outputTokens: 20, cacheReadTokens: 1000 },
          total: { promptTokens: 2200, outputTokens: 30, cacheReadTokens: 1000 },
        },
      },
    ]);
    // Not asked after the final reply: there is nothing left to yield from.
    expect(result).toEqual({
      ok: true,
      text: 'abc',
      stopReason: 'end',
      usage: { roundTrips: 3, last: { promptTokens: 1300, outputTokens: 5 }, total: { promptTokens: 3500, outputTokens: 35, cacheReadTokens: 1000 } },
    });
  });

  it('answering true returns `yielded` with the text so far and the usage — and sends nothing more', async () => {
    const { log, requests, adapter, tools } = harness(TWO_ROUNDS);
    const result = await runAgentTurn({ adapter, ...hi, tools, shouldYield: (state) => state.usage.last?.promptTokens !== undefined && state.usage.last.promptTokens >= 1000 });
    expect(result).toEqual({
      ok: true,
      text: 'a',
      stopReason: 'yielded',
      usage: { roundTrips: 1, last: { promptTokens: 1000, outputTokens: 10 }, total: { promptTokens: 1000, outputTokens: 10 } },
    });
    expect(requests).toHaveLength(1);
    // Both tools of the round finished before the loop let go: no call is left without its result.
    expect(log).toEqual(['request 0', 'run read', 'done read', 'run search', 'done search']);
  });

  it('yielding later keeps every earlier round whole', async () => {
    const { requests, adapter, tools } = harness(TWO_ROUNDS);
    const result = await runAgentTurn({ adapter, ...hi, tools, shouldYield: (state) => state.iteration === 2 });
    expect(result).toMatchObject({ ok: true, text: 'ab', stopReason: 'yielded', usage: { roundTrips: 2 } });
    expect(requests).toHaveLength(2);
    // The second request carried both results of the first round, each right after its call.
    expect(requests[1]!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'tool']);
  });

  it('a turn with no tool round never asks', async () => {
    let asked = 0;
    const result = await runAgentTurn({ adapter: mockAdapter([{ text: 'x' }]), ...hi, shouldYield: () => ((asked += 1), true) });
    expect(asked).toBe(0);
    expect(result).toEqual({ ok: true, text: 'x', stopReason: 'end', usage: { roundTrips: 1, total: {} } });
  });

  it('the hook asks adapters for usage (it is told nothing otherwise)', async () => {
    const { requests, adapter, tools } = harness(TWO_ROUNDS);
    await runAgentTurn({ adapter, ...hi, tools, shouldYield: () => false });
    expect(requests.map((request) => request.reportUsage)).toEqual([true, true, true]);
  });

  it('the round-trip cap still holds with a hook that never yields', async () => {
    const looping = mockAdapter(Array.from({ length: 5 }, () => ({ text: '', toolCalls: [{ name: 'read', input: {} }] })));
    const { tools } = harness([]);
    const result = await runAgentTurn({ adapter: looping, ...hi, tools, maxIterations: 2, shouldYield: () => false });
    expect(result).toMatchObject({ ok: false, code: 'HOST_ERROR', retryable: false, usage: { roundTrips: 2 } });
  });
});

/**
 * Ruling 12 (fix 1): a reply the OUTPUT cap cut whose calls are all whole is a tool round like any
 * other — the calls run, the loop goes on, and the hook is asked at the top of the next iteration
 * as usual. What is new for the hook: its state says that the reply it follows was cut, so a
 * caller with somewhere better to go on (a fresh segment) can yield there. The key is absent
 * after a reply that was not cut, and nothing about it reaches a result.
 */
describe('shouldYield — after a reply the output cap cut', () => {
  const CUT_ROUND: MockTurn[] = [
    { text: 'a', toolCalls: [{ name: 'read', input: { p: 1 } }, { name: 'search', input: { q: 'x' } }], truncated: {}, usage: { promptTokens: 1000, outputTokens: 8192 } },
    { text: 'b', toolCalls: [{ name: 'search', input: { q: 'y' } }], usage: { promptTokens: 1200, outputTokens: 20 } },
    { text: 'c', usage: { promptTokens: 1300, outputTokens: 5 } },
  ];

  it('every call whole: the calls run, the hook is asked where it always is — and is told the reply was cut, for that iteration only', async () => {
    const { log, requests, adapter, tools } = harness(CUT_ROUND);
    const states: AgentYieldState[] = [];
    const result = await runAgentTurn({
      adapter,
      ...hi,
      tools,
      shouldYield: (state) => {
        log.push(`yield? ${state.iteration}`);
        states.push(structuredClone(state));
        return false;
      },
    });
    expect(log).toEqual(['request 0', 'run read', 'done read', 'run search', 'done search', 'yield? 1', 'request 1', 'run search', 'done search', 'yield? 2', 'request 2']);
    expect(states[0]).toEqual({
      iteration: 1,
      pendingResultChars: 47,
      truncated: { kind: 'output', completeCalls: 2 },
      usage: { roundTrips: 1, last: { promptTokens: 1000, outputTokens: 8192 }, total: { promptTokens: 1000, outputTokens: 8192 } },
    });
    // The round after it was not cut: the key is gone, not `undefined`.
    expect(states[1]).toMatchObject({ iteration: 2, pendingResultChars: 7 });
    expect(Object.keys(states[1]!).sort()).toEqual(['iteration', 'pendingResultChars', 'usage']);
    // The cut reply went back whole with both results, each right after its call.
    expect(requests[1]!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'tool']);
    expect(result).toMatchObject({ ok: true, text: 'abc', stopReason: 'end', usage: { roundTrips: 3 } });
    expect(result).not.toHaveProperty('truncated');
  });

  it('a caller may yield on it: both calls have their results, nothing more is sent', async () => {
    const { log, requests, adapter, tools } = harness(CUT_ROUND);
    const result = await runAgentTurn({ adapter, ...hi, tools, shouldYield: (state) => state.truncated !== undefined });
    expect(result).toEqual({
      ok: true,
      text: 'a',
      stopReason: 'yielded',
      usage: { roundTrips: 1, last: { promptTokens: 1000, outputTokens: 8192 }, total: { promptTokens: 1000, outputTokens: 8192 } },
    });
    expect(requests).toHaveLength(1);
    expect(log).toEqual(['request 0', 'run read', 'done read', 'run search', 'done search']);
  });

  it('a round that was not cut never carries the key', async () => {
    const { adapter, tools } = harness(TWO_ROUNDS);
    const keys: string[][] = [];
    await runAgentTurn({ adapter, ...hi, tools, shouldYield: (state) => (keys.push(Object.keys(state).sort()), false) });
    expect(keys).toEqual([
      ['iteration', 'pendingResultChars', 'usage'],
      ['iteration', 'pendingResultChars', 'usage'],
    ]);
  });

  it.each([
    ['a cut call', { cutCall: { name: 'search' } }, { kind: 'output', completeCalls: 1, cutCall: { id: 'call_1_2', name: 'search' } }],
    ['the context window', { kind: 'context' as const }, { kind: 'context', completeCalls: 1 }],
  ])('%s still ends the loop there: the hook is never asked', async (_label, truncated, expected) => {
    const { log, requests, adapter, tools } = harness([{ text: 'a', toolCalls: [{ name: 'read', input: { p: 1 } }], truncated }, { text: 'never' }]);
    let asked = 0;
    const result = await runAgentTurn({ adapter, ...hi, tools, shouldYield: () => ((asked += 1), false) });
    expect(asked).toBe(0);
    expect(requests).toHaveLength(1);
    expect(log).toEqual(['request 0', 'run read', 'done read']);
    expect(result).toMatchObject({ ok: true, text: 'a', stopReason: 'max_tokens', truncated: expected });
  });
});

describe('DEFAULT — no hook, no yield, no new field', () => {
  it('the same script without the hook is today’s result and today’s requests', async () => {
    const { requests, adapter, tools } = harness(TWO_ROUNDS);
    const result = await runAgentTurn({ adapter, ...hi, tools });
    expect(result).toEqual({ ok: true, text: 'abc', stopReason: 'end' });
    expect(Object.keys(result)).toEqual(['ok', 'text', 'stopReason']);
    expect(requests).toHaveLength(3);
    for (const request of requests) expect(Object.keys(request)).toEqual(['system', 'messages', 'tools', 'signal', 'onDelta']);
  });
});

describe('types — `yielded` is typed only for a caller that passed the hook', () => {
  it('without the hook the result type is the one every existing caller compiles against', () => {
    const plain = runAgentTurn({ adapter: mockAdapter([{ text: 'x' }]), ...hi });
    expectTypeOf(plain).toEqualTypeOf<Promise<AgentTurnResult>>();
    type Stop = Extract<AgentTurnResult, { ok: true }>['stopReason'];
    expectTypeOf<Stop>().toEqualTypeOf<'end' | 'max_tokens'>();
  });

  it('with the hook the result type also admits `yielded`, which always carries usage', () => {
    const yielding = runAgentTurn({ adapter: mockAdapter([{ text: 'x' }]), ...hi, shouldYield: () => false });
    expectTypeOf(yielding).toEqualTypeOf<Promise<YieldingAgentTurnResult>>();
    type Yielded = Extract<YieldingAgentTurnResult, { stopReason: 'yielded' }>;
    expectTypeOf<Yielded['usage']>().toEqualTypeOf<AgentTurnUsage>();
  });
});
