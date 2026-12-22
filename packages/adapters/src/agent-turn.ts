// agent-turn.ts — THE single choke point through which any provider is called
// (task contract: no other module touches an adapter). Runs the system prompt +
// message history + tool-dispatch loop; with no tools it is JSON-only mode.

import { ERROR_CODES } from '@snugprotocol/protocol';

import { isWholeToolRound } from './cut-call.js';
import type {
  AdapterError,
  AdapterMessage,
  AdapterResult,
  AgentAdapter,
  TokenUsage,
  ToolCall,
  ToolDef,
  Truncation,
} from './types.js';

export interface AgentTool {
  def: ToolDef;
  /** Tool execution; a thrown error is fed back to the model as an error string. */
  run: (input: Record<string, unknown>) => string | Promise<string>;
}

/**
 * One completed adapter round-trip — the observation the LLM inspector renders.
 * Emitted per iteration with the request AS SENT and the result AS RECEIVED. Purely
 * an observation channel: nothing here is persisted (TASK-20260803-hub-ops).
 */
export interface AgentRoundTrip {
  /** 0-based iteration index within this turn. */
  index: number;
  request: { system: string; messages: AdapterMessage[]; tools?: ToolDef[]; maxOutputTokens?: number };
  response: AdapterResult;
  durationMs: number;
}

/**
 * A round trip that has STARTED but not returned. Emitted before `adapter.complete()`
 * is awaited, so the surface can show the call in flight with a live timer instead of
 * nothing at all until it finishes (AC8). Carries the request as sent; the response and
 * duration arrive later on the matching `round_trip`, correlated by `index`.
 */
export interface AgentRoundTripStart {
  index: number;
  request: { system: string; messages: AdapterMessage[]; tools?: ToolDef[]; maxOutputTokens?: number };
}

export type AgentTurnEvent =
  /**
   * `roundTripIndex` is the round trip that REQUESTED the tool. Note this is not literal
   * containment: the model requests tools at the end of round trip N, and they execute
   * between N and N+1. Attributing them to N is a deliberate presentation choice so the
   * UI can nest tools under the call that asked for them (D0/Q3).
   */
  | { type: 'tool_call'; call: ToolCall; roundTripIndex: number }
  /** `durationMs` brackets the TOOL HANDLER, not the LLM call. */
  | { type: 'tool_result'; call: ToolCall; output: string; roundTripIndex: number; durationMs: number }
  | ({ type: 'round_trip_start' } & AgentRoundTripStart)
  | ({ type: 'round_trip' } & AgentRoundTrip);

export interface RunAgentTurnOptions {
  adapter: AgentAdapter;
  system: string;
  messages: AdapterMessage[];
  /** Omitted/empty ⇒ JSON-only mode: the adapter receives NO tools. */
  tools?: AgentTool[];
  /** Cap on adapter round-trips (default 6); exceeding it is a terminal error result. */
  maxIterations?: number;
  /**
   * Ask for prompt caching on the stable tools+system prefix for this turn (AC12).
   *
   * Set by the CALLER, because only it knows the turn's shape: a builder/agent turn has
   * a large repeated prefix worth caching, an app-frame envelope does not (D0/Q2).
   */
  cache?: boolean;
  /**
   * Per-turn output ceiling, forwarded verbatim to the adapter (ADR-0018 D4).
   *
   * Set by the CALLER for the same reason as `cache`: only the call site knows whether
   * this turn is a Chess move under a runtime contract or an open-ended build. Adapters
   * clamp it against their own ceiling, so this can narrow but never widen.
   */
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** Streamed deltas from every iteration, in order — callers accumulate. */
  onDelta?: (delta: string) => void;
  onEvent?: (event: AgentTurnEvent) => void;
  /**
   * Ask for `usage` on the result (and for the total prompt size from each adapter —
   * `AdapterRequest.reportUsage`). Off by default: nothing is added to a request or a result.
   */
  reportUsage?: boolean;
  /**
   * Forwarded verbatim to the adapter on EVERY iteration (`AdapterRequest.cachePrefixChars`):
   * the split is a property of the whole call, never of one request of it.
   */
  cachePrefixChars?: number;
  /**
   * Let the caller end the call between two rounds (TASK-20261221-proven-updates S9). Asked at
   * the TOP of an iteration — after EVERY tool result of the previous one is in the
   * conversation, never between a tool call and its result, and never before the first
   * request (a call always makes at least one). Answering `true` returns
   * `stopReason: 'yielded'` with `usage`; nothing more is sent.
   *
   * The loop does not know why a caller yields — a context budget, a time limit, anything.
   * It keeps no conversation for the caller either: a caller that goes on builds its next
   * request itself. Setting the hook asks for usage, as `reportUsage` does. The default
   * never yields.
   */
  shouldYield?: (state: AgentYieldState) => boolean;
}

/** What `runAgentTurn` spent, when asked (`reportUsage`, or a `shouldYield` hook). */
export interface AgentTurnUsage {
  /** Adapter round trips made by this call, including one that failed. */
  roundTrips: number;
  /**
   * The newest round trip's usage as its adapter reported it — absent when it reported none.
   * Its `promptTokens` is the size of the conversation as it was last sent.
   */
  last?: TokenUsage;
  /** Sums over every round trip of this call. A field is absent until a round trip reports it. */
  total: { promptTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheCreationTokens?: number };
}

/** What `shouldYield` is told. */
export interface AgentYieldState {
  /** 0-based index of the iteration about to start — at least 1. */
  iteration: number;
  usage: AgentTurnUsage;
  /**
   * Characters of the tool results appended since the last request: context the next request
   * will carry that no provider count includes yet.
   */
  pendingResultChars: number;
  /**
   * Present only when the reply just answered was cut by the OUTPUT cap after calls that all
   * arrived whole: the loop ran them and goes on as it always did, and a caller with somewhere
   * better to go on from (a fresh segment) may yield here instead. `completeCalls` is how many
   * calls that reply held. Absent — the key itself — after a reply that was not cut.
   */
  truncated?: Truncation;
}

/**
 * `stopReason` is the FINAL iteration's — the one that produced the reply the caller
 * will parse. `max_tokens` means that reply was cut off by the output cap and is
 * incomplete through no fault of the model (TASK-20260812 AC3: the bridge must not
 * charge a parse-failure strike for it). `tool_use` never reaches the caller: the
 * loop only returns after an iteration with no tool calls — or after a reply a limit cut
 * short in a way it cannot go on from (`truncated`; see `Truncation`): a tool call was cut, or
 * the limit was the context window. The calls that arrived whole were run, the cut one was
 * not, and nothing was sent back. A reply the output cap cut whose calls are ALL whole is not
 * such a reply: it is a tool round like any other, and never shows on the result.
 *
 * `usage` is present only when the caller asked for it.
 */
export type AgentTurnResult =
  | { ok: true; text: string; stopReason: 'end' | 'max_tokens'; truncated?: Truncation; usage?: AgentTurnUsage }
  | (AdapterError & { usage?: AgentTurnUsage });

/**
 * What a call that passed `shouldYield` can also answer. A separate type on purpose: every
 * caller without the hook keeps compiling against the two stop reasons it always had.
 */
export type YieldingAgentTurnResult = AgentTurnResult | { ok: true; text: string; stopReason: 'yielded'; usage: AgentTurnUsage };

/**
 * Cap on adapter round-trips per turn — a runaway-loop backstop, NOT a task budget.
 *
 * This was 6, which a real data-backed app build reaches on its own (KB consult ×2 ->
 * schema_apply -> artifact_write -> app_doc_write -> sign-off): builds died on the cap
 * with a terminal error, which is the "long builds silently drop" report. A ceiling that
 * a legitimate build can reach is a cliff, not a backstop — so it now sits far above any
 * real build while still bounding an infinite tool loop.
 */
export const DEFAULT_MAX_ITERATIONS = 48;

/**
 * Run one agent turn to completion. Returns the concatenation of all assistant text
 * across iterations — exactly what was streamed through onDelta, so host-side delta
 * accumulation and the final text agree.
 */
export function runAgentTurn(options: RunAgentTurnOptions & { shouldYield?: undefined }): Promise<AgentTurnResult>;
export function runAgentTurn(options: RunAgentTurnOptions): Promise<YieldingAgentTurnResult>;
export async function runAgentTurn(options: RunAgentTurnOptions): Promise<YieldingAgentTurnResult> {
  const { adapter, system, signal, onDelta, onEvent, shouldYield } = options;
  const tools = options.tools ?? [];
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const defs = tools.length > 0 ? tools.map((tool) => tool.def) : undefined;
  const conversation: AdapterMessage[] = [...options.messages];
  let text = '';
  // Opt-in accounting: when the caller did not ask, `spent` is empty and nothing is added.
  const wantUsage = options.reportUsage === true || shouldYield !== undefined;
  const usage: AgentTurnUsage = { roundTrips: 0, total: {} };
  const snapshot = (): AgentTurnUsage => ({ ...usage, total: { ...usage.total } });
  const spent = (): { usage?: AgentTurnUsage } => (wantUsage ? { usage: snapshot() } : {});
  let pendingResultChars = 0;
  // Set while the reply just answered was cut by the output cap and still went on (ruling 12).
  let cutRound: Truncation | undefined;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    // The one place a caller may end the call: every tool result of the previous iteration is
    // appended, so no `tool_use` is left without its result.
    if (
      iteration > 0 &&
      shouldYield?.({ iteration, usage: snapshot(), pendingResultChars, ...(cutRound !== undefined ? { truncated: cutRound } : {}) }) === true
    ) {
      return { ok: true, text, stopReason: 'yielded', usage: snapshot() };
    }
    pendingResultChars = 0;
    cutRound = undefined;
    // Snapshot the request as sent — the inspector renders this, and `conversation`
    // keeps growing, so a live reference would show the wrong thing later.
    const request = {
      system,
      messages: [...conversation],
      ...(defs !== undefined ? { tools: defs } : {}),
      ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
    };
    const startedAt = now();
    // Emitted BEFORE the await: a 30-minute build must show the call in flight, not an
    // empty panel until it returns. Same `index` correlates it with the `round_trip`.
    onEvent?.({ type: 'round_trip_start', index: iteration, request });
    // The await is GUARDED (TASK-20260813 AC7). An adapter is contracted to report
    // failure as `ok:false`, but not every one honours it: the webllm adapter throws on
    // its function-calling path, and an aborted completion rejects with an AbortError.
    // An escaping rejection used to skip the `round_trip` emit below, leaving the entry
    // opened by `round_trip_start` pending FOREVER — which is the inspector timer that
    // "keeps running after the call is done and moves to the next one".
    //
    // Converting to an `ok:false` result rather than rethrowing keeps one exit shape for
    // the whole loop: the existing `!result.ok` branch preserves partial text from
    // earlier iterations, which a rethrow would discard.
    let result: AdapterResult;
    try {
      result = await adapter.complete({
        system,
        messages: conversation,
        tools: defs,
        signal,
        onDelta,
        ...(options.cache === true ? { cache: true } : {}),
        ...(options.maxOutputTokens !== undefined ? { maxOutputTokens: options.maxOutputTokens } : {}),
        ...(wantUsage ? { reportUsage: true } : {}),
        ...(options.cachePrefixChars !== undefined ? { cachePrefixChars: options.cachePrefixChars } : {}),
      });
    } catch (cause) {
      result = thrownToResult(cause);
    }
    onEvent?.({ type: 'round_trip', index: iteration, request, response: result, durationMs: now() - startedAt });
    if (wantUsage) account(usage, result);
    if (!result.ok) {
      // Text from EARLIER completed iterations is real work — a drop on iteration N
      // must not discard what iterations 0..N-1 already streamed.
      const partial = `${text}${result.partialText ?? ''}`;
      return partial === '' && !wantUsage ? result : { ...result, ...(partial !== '' ? { partialText: partial } : {}), ...spent() };
    }
    text += result.text;

    // A reply a limit cut short ENDS the loop when the loop cannot go on from it (ruling 12): a
    // call was cut — an assistant message missing its cut `tool_use`, or a `tool_use` with no
    // result, is a 400 once thinking blocks are replayed — or the limit was the context window,
    // which the next request would meet again. Such a reply is never sent back. The calls that
    // arrived whole are run — their work is real — and the cut call never is: it used to be
    // dispatched with `{}`. What follows is the caller's decision.
    const truncated = truncationOf(result);
    if (truncated !== undefined) {
      // The count is an adapter's word, and adapters live outside this package too: it is read
      // as a whole number of calls from the front, never a negative index, never past the list.
      const whole = result.toolCalls.slice(0, wholeCount(truncated.completeCalls));
      const cut: Truncation = { ...truncated, completeCalls: whole.length };
      if (!isWholeToolRound(cut, result.toolCalls.length)) {
        for (const call of whole) {
          onEvent?.({ type: 'tool_call', call, roundTripIndex: iteration });
          const toolStartedAt = now();
          const output = await dispatch(tools, call);
          onEvent?.({ type: 'tool_result', call, output, roundTripIndex: iteration, durationMs: now() - toolStartedAt });
        }
        return { ok: true, text, stopReason: 'max_tokens', truncated: cut, ...spent() };
      }
      // The output cap cut the reply and every call it holds is whole: nothing is missing from
      // the message, so it is a tool round like any other — the path below, unchanged, as before
      // the slice. Only the yield hook is told, at the top of the next iteration.
      cutRound = cut;
    }

    if (result.toolCalls.length === 0) {
      return { ok: true, text, stopReason: result.stopReason === 'max_tokens' ? 'max_tokens' : 'end', ...spent() };
    }

    // The reply's own blocks go back with the results, unchanged (thinking blocks must —
    // F5); they live only in this turn's `conversation`, never in what the caller keeps.
    conversation.push({
      role: 'assistant',
      content: result.text,
      toolCalls: result.toolCalls,
      ...(result.providerContent !== undefined ? { providerContent: result.providerContent } : {}),
    });
    for (const call of result.toolCalls) {
      onEvent?.({ type: 'tool_call', call, roundTripIndex: iteration });
      // The timing seam is the handler. `dispatch` turns a thrown error into an error
      // string rather than rethrowing, so a failed tool is timed like any other.
      const toolStartedAt = now();
      const output = await dispatch(tools, call);
      onEvent?.({ type: 'tool_result', call, output, roundTripIndex: iteration, durationMs: now() - toolStartedAt });
      conversation.push({ role: 'tool', toolCallId: call.id, content: output });
      pendingResultChars += output.length;
    }
  }

  return {
    ok: false,
    code: ERROR_CODES.HOST_ERROR,
    message: `tool loop exceeded ${maxIterations} iterations without a final reply`,
    retryable: false,
    ...(text !== '' ? { partialText: text } : {}),
    ...spent(),
  };
}

/**
 * The truncation a reply carries, if a limit cut it. An adapter that knows says so
 * (`truncated`). One that only says `max_tokens` on a reply holding tool calls cannot say which
 * call was cut — so none of them runs, and the loop ends there.
 */
function truncationOf(result: Extract<AdapterResult, { ok: true }>): Truncation | undefined {
  if (result.truncated !== undefined) return result.truncated;
  return result.stopReason === 'max_tokens' && result.toolCalls.length > 0 ? { kind: 'output', completeCalls: 0 } : undefined;
}

/** A count of calls as a non-negative whole number; anything that is not a number counts none. */
function wholeCount(count: number): number {
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/** Add one round trip to the running account. Observation only. */
function account(usage: AgentTurnUsage, result: AdapterResult): void {
  usage.roundTrips += 1;
  const reported = result.ok ? result.usage : undefined;
  if (reported === undefined) {
    delete usage.last;
    return;
  }
  usage.last = { ...reported };
  for (const field of ['promptTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens'] as const) {
    const value = reported[field];
    if (value !== undefined) usage.total[field] = (usage.total[field] ?? 0) + value;
  }
}

/** Monotonic where available (browser + node), wall-clock elsewhere. Observation only. */
function now(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

/**
 * Turn an escaped adapter rejection into the `ok:false` result the loop expects (AC7).
 *
 * An abort is reported as CANCELLED rather than HOST_ERROR and is NOT retryable: the
 * user stopped the turn on purpose, so a retry would fight them, and a surface that
 * renders it as a crash would be lying about what happened.
 *
 * The message is carried through verbatim because the LLM inspector renders it — the
 * one surface whose entire job is explaining what the model did. Collapsing a real
 * stack into "[object Object]" there would defeat the feature.
 */
function thrownToResult(cause: unknown): AdapterError {
  const aborted =
    (cause instanceof DOMException && cause.name === 'AbortError') ||
    (cause instanceof Error && cause.name === 'AbortError');
  const message = cause instanceof Error ? cause.message : String(cause);
  return aborted
    ? { ok: false, code: ERROR_CODES.CANCELLED, message: message === '' ? 'turn aborted' : message, retryable: false }
    : {
        ok: false,
        code: ERROR_CODES.HOST_ERROR,
        // Named so the inspector shows WHERE it broke, not just what was thrown.
        message: `adapter threw: ${message === '' ? String(cause) : message}`,
        retryable: false,
      };
}

/** Tool errors are data fed back to the model — a bad tool call must not kill the turn. */
async function dispatch(tools: AgentTool[], call: ToolCall): Promise<string> {
  const tool = tools.find((candidate) => candidate.def.name === call.name);
  if (tool === undefined) return `Error: unknown tool "${call.name}"`;
  try {
    return await tool.run(call.input);
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}
