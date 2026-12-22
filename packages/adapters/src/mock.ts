// mock.ts — deterministic scripted adapter: powers tests, the offline demo, and the E2E.

import { ERROR_CODES } from '@snugprotocol/protocol';

import type { AdapterRequest, AdapterResult, AgentAdapter, LimitHit, LimitKind, TokenUsage, ToolCall } from './types.js';

export interface MockTurn {
  /** Deltas streamed to onDelta; defaults to `[text]` (or nothing when text is ''). */
  deltas?: string[];
  /** Tool calls requested after the text; ids are generated deterministically. */
  toolCalls?: Array<{ name: string; input: Record<string, unknown> }>;
  /** Full text of the turn (callers usually make this deltas.join('')). */
  text: string;
  /**
   * Scripted failure — returned instead of a success result. `limit` scripts a classified
   * limit error: the provider refused the request for its size (see `AdapterError.limit`).
   */
  error?: { code: string; message: string; retryable: boolean; limit?: LimitHit };
  /** Script a cap-truncated turn; ignored when the turn carries tool calls. */
  stopReason?: 'max_tokens';
  /** Usage the provider "reported" for this turn — returned as scripted, asked for or not. */
  usage?: TokenUsage;
  /**
   * Script a reply a limit cut short (see `Truncation`): `toolCalls` are the calls that
   * arrived whole; `cutCall` names one the limit cut, which follows them in the result with
   * an empty input, as a real adapter lists it. `kind` defaults to `'output'`. The result's
   * stop reason is `max_tokens`.
   */
  truncated?: { kind?: LimitKind; cutCall?: { name: string } };
}

/** A scripted turn, or a function that answers one from the request it was sent. */
export type MockScriptEntry = MockTurn | ((request: AdapterRequest, index: number) => MockTurn);

export interface MockAdapterOptions {
  /**
   * Told of every request before it is answered — the 0-based index and a snapshot (the
   * messages array is a copy, so a conversation that keeps growing does not grow it).
   */
  onRequest?: (request: AdapterRequest, index: number) => void;
}

/**
 * Scripted adapter: each complete() call consumes the next turn in order. Fully
 * deterministic — tool-call ids are `call_<turn>_<n>`. A turn is data, or a function of the
 * request when the answer should follow what was sent. A call past the end of the script
 * returns a HOST_ERROR result (errors as data, never thrown).
 */
export function mockAdapter(script: readonly MockScriptEntry[], options: MockAdapterOptions = {}): AgentAdapter {
  let turn = 0;
  return {
    async complete(request): Promise<AdapterResult> {
      const { onDelta } = request;
      const snapshot = (): AdapterRequest => ({ ...request, messages: [...request.messages] });
      options.onRequest?.(snapshot(), turn);
      const entry = script[turn];
      const current = typeof entry === 'function' ? entry(snapshot(), turn) : entry;
      if (current === undefined) {
        return {
          ok: false,
          code: ERROR_CODES.HOST_ERROR,
          message: `mock script exhausted after ${script.length} turn(s)`,
          retryable: false,
        };
      }
      turn += 1;
      if (current.error !== undefined) return { ok: false, ...current.error };
      const deltas = current.deltas ?? (current.text === '' ? [] : [current.text]);
      for (const delta of deltas) onDelta?.(delta);
      const toolCalls: ToolCall[] = (current.toolCalls ?? []).map((call, i) => ({
        id: `call_${turn}_${i + 1}`,
        name: call.name,
        input: call.input,
      }));
      const usage = current.usage !== undefined ? { usage: { ...current.usage } } : {};
      if (current.truncated !== undefined) {
        const completeCalls = toolCalls.length;
        const cut = current.truncated.cutCall;
        const cutCall = cut !== undefined ? { id: `call_${turn}_${completeCalls + 1}`, name: cut.name } : undefined;
        if (cutCall !== undefined) toolCalls.push({ ...cutCall, input: {} });
        return {
          ok: true,
          text: current.text,
          toolCalls,
          stopReason: 'max_tokens',
          ...usage,
          truncated: { kind: current.truncated.kind ?? 'output', completeCalls, ...(cutCall !== undefined ? { cutCall } : {}) },
        };
      }
      return {
        ok: true,
        text: current.text,
        toolCalls,
        stopReason: toolCalls.length > 0 ? 'tool_use' : (current.stopReason ?? 'end'),
        ...usage,
      };
    },
  };
}
