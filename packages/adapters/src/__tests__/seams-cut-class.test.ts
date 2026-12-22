/**
 * TASK-20261221-proven-updates S9, fix 1 (AC18) — ONE rule for "did this call arrive whole",
 * proven as a CLASS: the same scenarios through every adapter that reads a provider stream,
 * each through `runAgentTurn`.
 *
 * Slice 9's verification found the Responses adapter trusting its closing event: a call that
 * received `function_call_arguments.done` with cut arguments was counted whole and dispatched
 * with `{}`. The other two adapters checked the arguments, but only of the LAST call. The rule
 * is now one function (`cut-call.ts`) that all three call:
 *
 *   a call is whole only when the provider closed it AND its arguments are one whole JSON
 *   object; the first call that is not whole is the cut call, and neither it nor any call
 *   after it runs.
 *
 * Every row below asserts, per adapter: which calls were dispatched (never the cut one, never
 * anything with `{}`), that the loop ended, and that no assistant message was sent back.
 *
 * Two things this file states on purpose:
 * - The honest assumption (unchanged): a cut that happens to leave one whole JSON object cannot
 *   be told from a call that finished — a whole object cannot be continued — so it is taken as
 *   complete and runs.
 * - Ruling 12: a reply the OUTPUT cap cut in which EVERY call is whole is a tool round like any
 *   other — the calls run, the message goes back whole with their results, the loop goes on.
 *   That is the one scenario here where the loop does not end.
 *
 * Streams are transcribed from documentation, never recorded (`seam-streams.ts`); no key, no
 * network call.
 */

import { describe, expect, it } from 'vitest';

import { runAgentTurn, type AgentTool, type AgentTurnEvent } from '../agent-turn.js';
import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import type { AdapterResult, AgentAdapter, FetchLike } from '../types.js';
import { abortErrorStream, block, fakeFetch, sseResponse, streamOf } from './helpers.js';
import { chat, claude } from './seam-streams.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };
const EDIT = { name: 'edit', description: 'd', inputSchema: { type: 'object' } };

/** One tool call as a scenario states it. */
interface CallSpec {
  /** Its arguments exactly as they arrive. */
  args: string;
  /** `false`: the provider never closes it — no `content_block_stop`, no `.done`. Chat Completions has no closing event. */
  closed?: false;
}

interface Reply {
  calls: CallSpec[];
  /** Text the reply holds after its calls. */
  textAfter?: string;
}

/** Arguments that arrived whole; the path says which call they belong to. */
const whole = (n: number): CallSpec => ({ args: JSON.stringify({ path: `f${n}.html`, text: 'x' }) });
const inputOf = (call: CallSpec): unknown => JSON.parse(call.args);
/** Arguments the limit cut. */
const CUT = '{"path":"g.html","text":"<!doctype html><ht';
const cut = (): CallSpec => ({ args: CUT });
const idOf = (at: number): string => `c${at + 1}`;

const bearer: BearerSource = { get: async () => ({ ok: true, token: 't' }), refresh: async () => ({ ok: true, token: 't' }), redact: (text) => text };
const ev = (type: string, payload: Record<string, unknown>): string => block(type, JSON.stringify({ type, ...payload }));
const rText = (delta: string): string => ev('response.output_text.delta', { output_index: 0, delta });
const rAdded = (index: number, callId: string): string =>
  ev('response.output_item.added', { output_index: index, item: { type: 'function_call', arguments: '', call_id: callId, name: 'edit' } });
const rDelta = (index: number, delta: string): string => ev('response.function_call_arguments.delta', { output_index: index, delta });
const rDone = (index: number, args: string): string => ev('response.function_call_arguments.done', { output_index: index, arguments: args });
const rIncomplete = ev('response.incomplete', { response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } });
const rCompleted = ev('response.completed', { response: {} });
const rCall = (call: CallSpec, at: number): string => rAdded(at + 1, idOf(at)) + rDelta(at + 1, call.args) + (call.closed !== false ? rDone(at + 1, call.args) : '');

/** One provider wire: how a reply the output limit cut arrives on it, and a plain final reply. */
interface Wire {
  name: string;
  adapter(fetchImpl: FetchLike): AgentAdapter;
  cutReply(reply: Reply): Response;
  finalReply(): Response;
}

const WIRES: Wire[] = [
  {
    name: 'anthropic (`stop_reason: max_tokens`)',
    adapter: (fetchImpl) => anthropicAdapter({ apiKey: 'k', fetch: fetchImpl }),
    cutReply: ({ calls, textAfter }) =>
      sseResponse(
        claude.start() +
          claude.text(0, 'Editing.') +
          calls.map((call, at) => claude.toolUse(at + 1, idOf(at), 'edit', [call.args], call.closed !== false)).join('') +
          (textAfter !== undefined ? claude.text(calls.length + 1, textAfter) : '') +
          claude.end('max_tokens'),
      ),
    finalReply: () => sseResponse(claude.start() + claude.text(0, ' Done.') + claude.end('end_turn')),
  },
  {
    name: 'chat completions (`finish_reason: length`)',
    adapter: (fetchImpl) => openaiAdapter({ apiKey: 'k', fetch: fetchImpl }),
    cutReply: ({ calls, textAfter }) =>
      sseResponse(
        chat.text('Editing.') +
          calls.map((call, at) => chat.call(at, idOf(at), 'edit', [call.args])).join('') +
          (textAfter !== undefined ? chat.text(textAfter) : '') +
          chat.finish('length') +
          chat.done,
      ),
    finalReply: () => sseResponse(chat.text(' Done.') + chat.finish('stop') + chat.done),
  },
  {
    name: 'responses, the ChatGPT route (`response.incomplete`, max_output_tokens)',
    adapter: (fetchImpl) => openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }),
    cutReply: ({ calls, textAfter }) =>
      new Response(streamOf(rText('Editing.') + calls.map(rCall).join('') + (textAfter !== undefined ? rText(textAfter) : '') + rIncomplete), { status: 200 }),
    finalReply: () => new Response(streamOf(rText(' Done.') + rCompleted), { status: 200 }),
  },
];

/** Run one tool loop whose first reply is `first`; any later request gets the wire's plain final reply. */
async function play(wire: Wire, first: (init: RequestInit) => Response, adapter?: (fetchImpl: FetchLike) => AgentAdapter) {
  const dispatched: unknown[] = [];
  const events: AgentTurnEvent[] = [];
  const fake = fakeFetch((_url, init) => (fake.calls.length === 1 ? first(init) : wire.finalReply()));
  const tool: AgentTool = { def: EDIT, run: (input) => (dispatched.push(input), 'edited') };
  const result = await runAgentTurn({ adapter: (adapter ?? wire.adapter)(fake.fetchImpl), ...hi, tools: [tool], onEvent: (event) => events.push(event) });
  const replies: AdapterResult[] = events.flatMap((event) => (event.type === 'round_trip' ? [event.response] : []));
  const dispatchedIds = events.flatMap((event) => (event.type === 'tool_call' ? [event.call.id] : []));
  return { result, dispatched, dispatchedIds, replies, requests: fake.calls.map((call) => String(call.init.body)) };
}

/** [what the limit did, the calls as they arrived, how many of them — from the front — may run]. */
type Row = [name: string, calls: CallSpec[], ran: number];

const NOT_AN_OBJECT = ['"x"', '[]', 'null', '12'];

const ROWS: Row[] = [
  ['the cut is in the FIRST of three calls — the two whole calls after it do not run either', [cut(), whole(2), whole(3)], 0],
  ['the cut is in a MIDDLE call of three', [whole(1), cut(), whole(3)], 1],
  ['the cut is in the LAST of three calls', [whole(1), whole(2), cut()], 2],
  ['a call that received its closing event with cut arguments (the verifier’s probe: `{"content":"<h`)', [whole(1), { args: '{"content":"<h' }], 1],
  ['a call alone, cut', [cut()], 0],
  ['a block or item that never closes', [whole(1), { args: CUT, closed: false }], 1],
  ['a block or item that never closes, alone', [{ args: CUT, closed: false }], 0],
  ['a block or item that never closes, with a whole call after it — that one does not run either', [{ args: CUT, closed: false }, whole(2)], 0],
  ['none of the last call’s arguments arrived', [whole(1), { args: '' }], 1],
  ...NOT_AN_OBJECT.flatMap((json): Row[] => [
    [`arguments that are valid JSON but not an object — ${json} — in the last call`, [whole(1), { args: json }], 1],
    [`arguments that are valid JSON but not an object — ${json} — in the first call`, [{ args: json }, whole(2)], 0],
  ]),
];

describe.each(WIRES)('one rule for a cut call — $name', (wire) => {
  it.each(ROWS)('%s', async (_name, calls, ran) => {
    const { result, dispatched, dispatchedIds, replies, requests } = await play(wire, () => wire.cutReply({ calls }));
    const truncated = { kind: 'output', completeCalls: ran, cutCall: { id: idOf(ran), name: 'edit' } };

    // Which calls ran: exactly the whole ones before the cut — never the cut one, never one after it.
    expect(dispatchedIds).toEqual(calls.slice(0, ran).map((_call, at) => idOf(at)));
    expect(dispatched).toEqual(calls.slice(0, ran).map(inputOf));
    for (const input of dispatched) expect(input, 'nothing is dispatched with an empty input').not.toEqual({});
    // The loop ended on the cut reply, and nothing was sent back: one request, and it holds no call.
    expect(requests).toHaveLength(1);
    for (const at of calls.keys()) expect(requests[0]).not.toContain(`"${idOf(at)}"`);
    expect(result).toEqual({ ok: true, text: 'Editing.', stopReason: 'max_tokens', truncated });
    // The adapter itself says so — the loop is not guessing.
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({ ok: true, stopReason: 'max_tokens', truncated });
    expect(replies[0]).not.toHaveProperty('providerContent');
  });

  it('RULING 12 — a whole call followed by cut text: no call was cut, so it runs, goes back whole with its result, and the loop goes on', async () => {
    const calls = [whole(1)];
    const { result, dispatched, replies, requests } = await play(wire, () => wire.cutReply({ calls, textAfter: ' And then' }));
    expect(dispatched).toEqual([{ path: 'f1.html', text: 'x' }]);
    expect(replies[0]).toMatchObject({ ok: true, stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1 } });
    expect((replies[0] as { truncated?: object }).truncated).not.toHaveProperty('cutCall');
    // The loop went on: a second request carries the call, whole, and its result.
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain('"c1"');
    expect(requests[1]).toContain('f1.html');
    expect(requests[1]).toContain('edited');
    expect(result).toEqual({ ok: true, text: 'Editing. And then Done.', stopReason: 'end' });
  });

  it('THE HONEST ASSUMPTION — a cut that leaves one whole JSON object is taken as complete: it cannot be told from a call that finished', async () => {
    // The cap fell right after the closing brace of the second call. Nothing says whether more
    // was coming; what arrived is a whole object, and a whole object cannot be continued.
    const calls = [whole(1), whole(2)];
    const { result, dispatched, replies, requests } = await play(wire, () => wire.cutReply({ calls }));
    expect(dispatched).toEqual(calls.map(inputOf));
    expect(replies[0]).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 2 } });
    expect(requests).toHaveLength(2);
    expect(result).toEqual({ ok: true, text: 'Editing. Done.', stopReason: 'end' });
  });

  it('a call that takes NO arguments is still a call: empty arguments are a cut only where the reply ends', async () => {
    // The provider closed the first call with no arguments and went on to a second: the first is
    // a call to a tool that takes none — the same call, with the same `{}`, a reply that was not
    // cut delivers. (Where the empty call is the LAST thing the reply holds it is a cut — a row above.)
    const calls = [{ args: '' }, whole(2)];
    const { dispatched, dispatchedIds, replies, requests } = await play(wire, () => wire.cutReply({ calls }));
    expect(dispatchedIds).toEqual(['c1', 'c2']);
    expect(dispatched).toEqual([{}, { path: 'f2.html', text: 'x' }]);
    expect(replies[0]).toMatchObject({ truncated: { kind: 'output', completeCalls: 2 } });
    expect(requests).toHaveLength(2);
  });
});

describe('the same rule where only one wire has the shape', () => {
  const [anthropic, , responses] = WIRES as [Wire, Wire, Wire];

  it.each([anthropic, responses])('$name — never closed, though what arrived parses: the provider did not say it was finished, so it is the cut call', async (wire) => {
    const calls: CallSpec[] = [whole(1), { args: whole(2).args, closed: false }];
    const { result, dispatched, requests } = await play(wire, () => wire.cutReply({ calls }));
    expect(dispatched).toEqual([{ path: 'f1.html', text: 'x' }]);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: 'Editing.', stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1, cutCall: { id: 'c2', name: 'edit' } } });
  });

  it('anthropic — an empty call followed by TEXT is a call that takes no arguments (the stream shows the reply went on)', async () => {
    const { dispatched, replies, requests } = await play(anthropic, () => anthropic.cutReply({ calls: [{ args: '' }], textAfter: ' And then' }));
    expect(dispatched).toEqual([{}]);
    expect(replies[0]).toMatchObject({ truncated: { kind: 'output', completeCalls: 1 } });
    expect(requests).toHaveLength(2);
  });

  it('anthropic — the CONTEXT window as the limit ends the loop even when every call is whole (another request would meet the same wall)', async () => {
    const stream = claude.start() + claude.text(0, 'Editing.') + claude.toolUse(1, 'c1', 'edit', [whole(1).args]) + claude.text(2, ' And then') + claude.end('model_context_window_exceeded');
    const { result, dispatched, requests } = await play(anthropic, () => sseResponse(stream));
    expect(dispatched).toEqual([{ path: 'f1.html', text: 'x' }]);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: 'Editing. And then', stopReason: 'max_tokens', truncated: { kind: 'context', completeCalls: 1 } });
  });

  it('anthropic — the context window cutting inside a call: the same rule, and the loop ends', async () => {
    const stream = claude.start() + claude.toolUse(0, 'c1', 'edit', [CUT]) + claude.toolUse(1, 'c2', 'edit', [whole(2).args]) + claude.end('model_context_window_exceeded');
    const { result, dispatched, requests } = await play(anthropic, () => sseResponse(stream));
    expect(dispatched).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: '', stopReason: 'max_tokens', truncated: { kind: 'context', completeCalls: 0, cutCall: { id: 'c1', name: 'edit' } } });
  });

  it('the ChatGPT route’s client-side character ceiling cutting inside a call: the whole call before it runs, the one being written does not', async () => {
    // maxTokens 20 → a ceiling of 80 characters. "Editing." (8) and the first call (29) fit; the
    // second call's arguments pass the ceiling while they are still arriving, so it has no `.done`.
    const first = whole(1);
    const chunks = [rText('Editing.'), rCall(first, 0), rAdded(2, 'c2'), ...Array.from({ length: 10 }, () => rDelta(2, '0123456789'))];
    const { result, dispatched, dispatchedIds, replies, requests } = await play(
      responses,
      (init) => new Response(abortErrorStream(init.signal, ...chunks), { status: 200 }),
      (fetchImpl) => openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl, maxTokens: 20 }),
    );
    const truncated = { kind: 'output', completeCalls: 1, cutCall: { id: 'c2', name: 'edit' } };
    expect(dispatchedIds).toEqual(['c1']);
    expect(dispatched).toEqual([{ path: 'f1.html', text: 'x' }]);
    expect(requests).toHaveLength(1);
    expect(result).toEqual({ ok: true, text: 'Editing.', stopReason: 'max_tokens', truncated });
    expect(replies[0]).toMatchObject({ stopReason: 'max_tokens', truncated });
  }, 5_000);

  it('the ChatGPT route’s ceiling falling on text after whole calls: no call was cut, so the loop goes on (ruling 12)', async () => {
    const chunks = [rText('Editing.'), rCall(whole(1), 0), ...Array.from({ length: 10 }, () => rText('0123456789'))];
    const { dispatched, replies, requests } = await play(
      responses,
      (init) => new Response(abortErrorStream(init.signal, ...chunks), { status: 200 }),
      (fetchImpl) => openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl, maxTokens: 20 }),
    );
    expect(dispatched).toEqual([{ path: 'f1.html', text: 'x' }]);
    expect(replies[0]).toMatchObject({ stopReason: 'max_tokens', truncated: { kind: 'output', completeCalls: 1 } });
    expect(requests).toHaveLength(2);
  }, 5_000);
});
