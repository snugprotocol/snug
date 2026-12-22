/**
 * TASK-20261221-proven-updates S9, fix 1 — `cut-call.ts`, the one place that decides whether a
 * tool call arrived whole and what a limit did to a reply. The class is proven through the
 * adapters in `seams-cut-class.test.ts`; this file pins the rule itself, and that no adapter
 * keeps a copy of it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { isWholeCall, isWholeToolRound, truncationFor, type ReceivedCall } from '../cut-call.js';

const call = (over: Partial<ReceivedCall> = {}): ReceivedCall => ({ id: 'c', name: 'edit', args: '{"a":1}', closed: true, followed: false, ...over });

describe('isWholeCall — closed by the provider AND one whole JSON object', () => {
  it('a closed call whose arguments are one JSON object is whole — the empty object too', () => {
    expect(isWholeCall(call())).toBe(true);
    expect(isWholeCall(call({ args: '{}' }))).toBe(true);
    expect(isWholeCall(call({ args: ' {"a":{"b":[1,2]}} ' }))).toBe(true);
  });

  it.each(['{"content":"<h', '{"a":1', '{"a":1}}', '{"a":1}{"b":2}', 'x', '"x"', '[]', '[{"a":1}]', 'null', '12', 'true', ' '])(
    'arguments %j are not one whole JSON object: not whole, closed or not, followed or not',
    (args) => {
      expect(isWholeCall(call({ args }))).toBe(false);
      expect(isWholeCall(call({ args, followed: true }))).toBe(false);
    },
  );

  it('a call the provider never closed is not whole, whatever arrived', () => {
    expect(isWholeCall(call({ closed: false }))).toBe(false);
    expect(isWholeCall(call({ closed: false, followed: true }))).toBe(false);
    expect(isWholeCall(call({ closed: false, args: '' }))).toBe(false);
  });

  it('EMPTY arguments: a call that takes none when the reply went on after it, a cut when it is where the reply ends', () => {
    expect(isWholeCall(call({ args: '', followed: true }))).toBe(true);
    expect(isWholeCall(call({ args: '', followed: false }))).toBe(false);
  });
});

describe('truncationFor — the first call that is not whole is the cut call', () => {
  const bad = (id: string): ReceivedCall => call({ id, args: '{"a":' });
  const good = (id: string, followed = true): ReceivedCall => call({ id, followed });

  it('counts the whole calls before the first one that is not, and names that one', () => {
    expect(truncationFor('output', [bad('a'), good('b'), good('c', false)])).toEqual({ kind: 'output', completeCalls: 0, cutCall: { id: 'a', name: 'edit' } });
    expect(truncationFor('output', [good('a'), bad('b'), good('c', false)])).toEqual({ kind: 'output', completeCalls: 1, cutCall: { id: 'b', name: 'edit' } });
    expect(truncationFor('output', [good('a'), good('b'), bad('c')])).toEqual({ kind: 'output', completeCalls: 2, cutCall: { id: 'c', name: 'edit' } });
  });

  it('every call whole: all of them count and no call is named', () => {
    const all = truncationFor('output', [good('a'), good('b', false)]);
    expect(all).toEqual({ kind: 'output', completeCalls: 2 });
    expect(all).not.toHaveProperty('cutCall');
  });

  it('a reply with no call: nothing to flag under the output cap, the kind alone under the context window', () => {
    expect(truncationFor('output', [])).toBeUndefined();
    expect(truncationFor('context', [])).toEqual({ kind: 'context', completeCalls: 0 });
  });

  it('the context window is read by the same rule', () => {
    expect(truncationFor('context', [good('a'), bad('b')])).toEqual({ kind: 'context', completeCalls: 1, cutCall: { id: 'b', name: 'edit' } });
  });
});

describe('isWholeToolRound — when a cut reply is still a tool round to go on from (ruling 12)', () => {
  it('only the OUTPUT cap, only with calls, only when every one of them is whole', () => {
    expect(isWholeToolRound({ kind: 'output', completeCalls: 2 }, 2)).toBe(true);
    expect(isWholeToolRound({ kind: 'output', completeCalls: 1 }, 2), 'a call past the count was cut').toBe(false);
    expect(isWholeToolRound({ kind: 'output', completeCalls: 1, cutCall: { id: 'x', name: 'edit' } }, 1), 'a cut call that was never listed').toBe(false);
    expect(isWholeToolRound({ kind: 'output', completeCalls: 0 }, 0), 'no call: nothing to go on from').toBe(false);
    expect(isWholeToolRound({ kind: 'context', completeCalls: 2 }, 2), 'the context window: another request meets the same wall').toBe(false);
  });
});

describe('no adapter keeps a rule of its own (source guard)', () => {
  const source = (file: string): string => readFileSync(fileURLToPath(new URL(`../${file}`, import.meta.url)), 'utf8');

  it.each(['anthropic.ts', 'openai.ts', 'responses-wire.ts'])('%s reads a cut reply through `truncationFor`', (file) => {
    expect(source(file)).toMatch(/from '\.\/cut-call\.js'/);
    expect(source(file)).toMatch(/truncationFor\(/);
  });

  it.each(['anthropic.ts', 'openai.ts', 'openai-responses.ts', 'responses-wire.ts', 'local.ts'])('%s builds no truncation by hand', (file) => {
    // A `Truncation` literal needs these two keys; only `cut-call.ts` (the rule), the loop and the mock write them.
    expect(source(file)).not.toMatch(/completeCalls\s*:/);
    expect(source(file)).not.toMatch(/cutCall\s*:/);
  });
});
