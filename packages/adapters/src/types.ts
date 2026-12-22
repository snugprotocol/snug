// types.ts — the provider-agnostic adapter contract (dependency injection via plain
// interfaces, per docs/standards/typescript.md). Browser-safe: the BYOK playground
// constructs adapters directly, so nothing here may touch Node APIs.

/** Provider-agnostic tool definition; providers map it to their own wire shape. */
export interface ToolDef {
  name: string;
  description: string;
  /** JSON Schema (draft-07-ish object schema) for the tool input. */
  inputSchema: Record<string, unknown>;
}

/** One tool invocation requested by the model. */
export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/**
 * A provider's own content blocks for one assistant reply, in stream order and unchanged —
 * what that provider requires back, whole, with the tool results that answer it
 * (TASK-20261221-claude-key-models S2). Anthropic: every `thinking` (with its opaque
 * `signature`) and `redacted_thinking` block alongside the `text` and `tool_use` blocks
 * (F5: an edited, reordered or partly dropped run is a 400). Opaque to everything but the
 * adapter named by `provider`; other adapters ignore it. Lives only within the tool loop
 * that produced it — never persisted.
 */
export interface ProviderContent {
  readonly provider: 'anthropic';
  readonly blocks: readonly Readonly<Record<string, unknown>>[];
}

/**
 * Normalized conversation message. `tool` messages carry a tool result back to the
 * model; adapters translate them into the provider's shape (Anthropic: `tool_result`
 * user blocks; OpenAI: `role: "tool"` messages).
 */
export type AdapterMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; providerContent?: ProviderContent }
  | { role: 'tool'; toolCallId: string; content: string };

export interface AdapterRequest {
  system: string;
  messages: AdapterMessage[];
  /** Omitted or empty ⇒ no tools are offered (JSON-only mode). */
  tools?: ToolDef[];
  signal?: AbortSignal;
  /** Streamed DELTAS (not cumulative) — callers accumulate. */
  onDelta?: (delta: string) => void;
  /**
   * Ask for prompt caching on the STABLE PREFIX (tools + system) for THIS turn.
   *
   * Per-turn rather than per-adapter because one adapter instance can serve turns of
   * different shapes: the hub's `/invoke` builds a single adapter that answers both the
   * builder path (large repeated prefix — worth caching) and the app-frame path (small
   * self-contained envelopes, below the model-dependent minimum — where a breakpoint
   * would pay a 1.25x write premium on a prefix that is never read). Only the caller
   * knows which turn it is running. Providers that do not support caching ignore it.
   */
  cache?: boolean;
  /**
   * Output ceiling for THIS turn (TASK-20260811, ADR-0018 D4).
   *
   * Per-turn for the same reason as `cache`: one adapter instance serves turns of very
   * different shapes, and only the caller knows whether this one is a Chess move (a few
   * hundred tokens of JSON) or an open-ended generation. A construction-time cap cannot
   * tell them apart.
   *
   * CLAMPED, NEVER RAISED — adapters narrow their own ceiling by this value and ignore a
   * larger one, so local mode's 8K rule survives a contract that asks for more.
   *
   * OPT-IN: omitted means today's default exactly. The app transport sets it only when the
   * app's runtime contract specifies one, because capping a contract-less legacy app would
   * be a silent truncation regression (AC-F1-4).
   */
  maxOutputTokens?: number;
  /**
   * Ask for the TOTAL prompt size of this request in `usage.promptTokens`
   * (TASK-20261221-proven-updates S9). Opt-in because it is the only thing here that can touch
   * a request body: Chat Completions reports usage on a stream only when asked
   * (`stream_options.include_usage`), and that field is sent to `api.openai.com` alone — other
   * OpenAI-compatible servers may reject it. Omitted means today's body and today's `usage`.
   */
  reportUsage?: boolean;
  /**
   * Where the STABLE part of `system` ends, in UTF-16 code units — a refinement of `cache`,
   * never a second switch: without `cache: true` it does nothing (ADR-0012, amended by
   * TASK-20261221-proven-updates). With both, the Anthropic adapter sends `system` as two
   * cached blocks split here (the prefix every turn shares, then the per-turn rest) and puts a
   * third breakpoint on the newest tool result. Adapters without cache control ignore it.
   *
   * A caller sets it ONCE for a whole tool loop: replayed thinking blocks are valid only while
   * `system`, `tools` and every earlier message are unchanged, so how `system` is delivered
   * must not differ between two requests of one conversation.
   */
  cachePrefixChars?: number;
}

/** Which provider limit was met: the model's context window, or its output cap. */
export type LimitKind = 'context' | 'output';

/**
 * A provider limit that REFUSED a request, read from the provider's own error. `max` is the
 * limit in tokens, and present only when the provider named a number.
 */
export interface LimitHit {
  kind: LimitKind;
  max?: number;
}

/**
 * A provider limit that CUT a reply short, where that changes what may be done with it: the
 * reply holds tool calls, or the limit was the context window. (Text alone cut by the output
 * cap is `stopReason: 'max_tokens'` and nothing more, as it always was.)
 *
 * What `runAgentTurn` does with one (task file, ruling 12):
 * - a call was cut (`cutCall`, or `completeCalls` short of the list), or `kind` is `'context'`
 *   — the loop ENDS. The reply is never sent back to the model: with thinking blocks replayed,
 *   an assistant message missing its cut `tool_use` is a 400, so is a `tool_use` left without a
 *   result, and past the context window the next request meets the same wall. The whole calls
 *   run first; what follows is the caller's decision.
 * - `kind` is `'output'` and every call is whole — a tool round like any other: the calls run,
 *   the message goes back whole with their results, and the loop goes on.
 *
 * Which calls are whole is one rule for every adapter (`cut-call.ts`).
 */
export interface Truncation {
  kind: LimitKind;
  /**
   * How many entries of `toolCalls`, counted from the front, arrived whole and may run. Any
   * entry after them is the call the limit cut, or follows it — its `input` is whatever
   * parsed, usually `{}` — and must never be dispatched.
   */
  completeCalls: number;
  /** The first call that did not arrive whole, when there is one. */
  cutCall?: { id: string; name: string };
}

/** Errors as data — never thrown across the adapter boundary. */
export interface AdapterError {
  ok: false;
  code: string;
  message: string;
  retryable: boolean;
  /**
   * Text streamed before the failure, when any. A long build that dies at minute 28
   * must not lose what it already wrote — callers render this alongside the error
   * instead of showing an empty reply.
   */
  partialText?: string;
  /**
   * Set when the provider refused the request for its size: the context window, or an output
   * cap above what the model allows. Classified per adapter from structured fields and from
   * text that has already been scrubbed; code, message and `retryable` are what they would
   * have been without it. Absent on every other error.
   */
  limit?: LimitHit;
}

/**
 * Token accounting, when the provider reports it. Observation only — never persisted.
 *
 * The cache fields are OPTIONAL AND ABSENT when the provider said nothing about caching
 * — never coerced to 0. The UI distinguishes "cached 0%" from "this provider does not
 * report caching", so an absent field and a zero mean different things (AC13).
 */
export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  /** Tokens written to the cache this request (paid at the ~1.25x write premium). */
  cacheCreationTokens?: number;
  /** Tokens served from the cache this request (paid at ~0.1x). */
  cacheReadTokens?: number;
  /**
   * The TOTAL prompt size of this request, cached or not — what a context budget compares
   * against. Present only when the request asked (`reportUsage`) and the provider reported an
   * input count. Anthropic: `input_tokens` + cache creation + cache read (its `input_tokens`
   * is only what followed the last breakpoint); Chat Completions and Responses: the one
   * prompt count they report, which already holds the cached tokens.
   */
  promptTokens?: number;
}

export type AdapterResult =
  | {
      ok: true;
      text: string;
      toolCalls: ToolCall[];
      /**
       * Why generation stopped. `max_tokens` means a limit cut the reply off — the OUTPUT CAP,
       * or on the Claude route the context window (`truncated.kind` tells the two apart) —
       * the text is incomplete through no fault of the model, so callers must never
       * treat it as model non-compliance (TASK-20260812: a truncated JSON reply was
       * indistinguishable from a non-JSON one and charged a parse-failure strike).
       */
      stopReason: 'end' | 'tool_use' | 'max_tokens';
      usage?: TokenUsage;
      /**
       * The model as reported ON THE WIRE by the provider — not the configured id, which
       * can be an alias the provider resolves to something else. Absent when the provider
       * did not say; the UI shows what was reported rather than guessing (AC4).
       */
      model?: string;
      /**
       * The reply's own blocks, set only when it asked for tools and the loop will send it back
       * with the results (see `ProviderContent`). Absent on a final reply, and on a reply a
       * limit cut that is never sent back (see `Truncation`).
       */
      providerContent?: ProviderContent;
      /** A limit cut this reply short — see `Truncation`. `stopReason` is then `max_tokens`. */
      truncated?: Truncation;
    }
  | AdapterError;

/** The one seam through which any provider is reached (see runAgentTurn). */
export interface AgentAdapter {
  complete(request: AdapterRequest): Promise<AdapterResult>;
}

/** Injectable fetch for fixture-based tests; defaults to the global. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
