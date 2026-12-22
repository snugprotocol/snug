// errors.ts — shared error-result constructors (errors as data, never thrown).
// Codes come from the protocol's ERROR_CODES where one exists; STREAM_DROPPED is the
// transport-level extension named by the runner transport contract (R5: receivers
// classify unknown codes as HOST_ERROR and honor `retryable`).

import { ERROR_CODES, jwtShapeInText } from '@snugprotocol/protocol';

import { CHATGPT_ERROR_CODES, type ChatgptErrorCode } from './bearer-source.js';
import { tryParseJsonRecord } from './sse.js';
import type { AdapterError, LimitHit } from './types.js';

/** A connection that ended before a terminal event — retryable by contract. */
export const STREAM_DROPPED_CODE = 'STREAM_DROPPED';

/** Provider detail is capped so one error can never carry a whole echoed request body. */
export const ERROR_DETAIL_CAP = 200;

export function httpErrorResult(status: number, detail?: string): AdapterError {
  const suffix = detail !== undefined && detail !== '' ? `: ${detail.slice(0, ERROR_DETAIL_CAP)}` : '';
  return {
    ok: false,
    code: ERROR_CODES.HOST_ERROR,
    message: `HTTP ${status}${suffix}`,
    retryable: status === 429 || status >= 500,
  };
}

/**
 * What a thrown value says for itself: its `message`, when it is an `Error` with a string one.
 * Total — the read is guarded, so a `message` that is not a string, a getter that throws or a
 * revoked proxy is a failure with no words of its own, never an exception out of the `catch`
 * that asked (errors are data: nothing a send fails with is thrown on).
 */
export function thrownMessage(err: unknown): string | undefined {
  try {
    const message: unknown = err instanceof Error ? err.message : undefined;
    return typeof message === 'string' ? message : undefined;
  } catch {
    return undefined;
  }
}

export function networkErrorResult(err: unknown): AdapterError {
  return {
    ok: false,
    code: ERROR_CODES.NETWORK_ERROR,
    message: thrownMessage(err) ?? 'network request failed',
    retryable: true,
  };
}

export function cancelledResult(): AdapterError {
  return { ok: false, code: ERROR_CODES.CANCELLED, message: 'request aborted', retryable: false };
}

export function streamDroppedResult(): AdapterError {
  return {
    ok: false,
    code: STREAM_DROPPED_CODE,
    message: 'stream ended before completion',
    retryable: true,
  };
}

/** Total, as `thrownMessage` is: a value that cannot be asked its name is not an abort. */
export function isAbortError(err: unknown): boolean {
  try {
    return err instanceof Error && err.name === 'AbortError';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// The ChatGPT-plan route (TASK-20261023-siwc-chatgpt-plan D3/D5, ADR-0078 §3/§5)
// ---------------------------------------------------------------------------------------------

/**
 * One fixed sentence per named code — the ONLY prose a CHATGPT_* result ever carries. The
 * route's 401 echoes the bearer it was sent and its 403 talks about API keys, and OpenAI's
 * masked-prefix echoes defeat value scrubs, so these states forward no provider text at all:
 * a person reads what to do next (sign in, allow the plan, review usage, wait), never a
 * fragment of a token. Pinned by value in the adapter test — surfaces may have learned them.
 */
export const CHATGPT_ERROR_SENTENCES: Record<ChatgptErrorCode, string> = {
  [CHATGPT_ERROR_CODES.SIGN_IN_NEEDED]: 'Sign in to ChatGPT to continue.',
  [CHATGPT_ERROR_CODES.PLAN_NOT_GRANTED]:
    "ChatGPT plan usage isn't allowed for Snug — allow it in Settings, or use a key or a local model.",
  [CHATGPT_ERROR_CODES.USAGE_LIMIT]: "Usage limit reached — Review your plan or this app's limit in ChatGPT settings.",
  [CHATGPT_ERROR_CODES.USAGE_UNAVAILABLE]: 'ChatGPT plan usage is unavailable right now — try again shortly.',
};

/** A named ChatGPT-plan result: the fixed sentence, `retryable` as decided by the caller, partial text kept. */
export function chatgptErrorResult(code: ChatgptErrorCode, retryable: boolean, partialText = ''): AdapterError {
  return {
    ok: false,
    code,
    message: CHATGPT_ERROR_SENTENCES[code],
    retryable,
    ...(partialText !== '' ? { partialText } : {}),
  };
}

/**
 * Redact, THEN cap — in that order, because a token straddling the cut would otherwise leave
 * an unmatched prefix behind that no later scrub can recognise. `redact` is the bearer
 * source's exact-value scrub over every token it handed out (after a refresh-and-retry the
 * failing attempt's bearer is a different one); the JWT-shape backstop from `packages/protocol`
 * catches a token the source never saw. Callers pass text AFTER any JSON extraction, since a
 * `\u`-escaped echo inside a raw body would slip past a scrub over the raw text (lesson L206).
 *
 * The answer is exactly `redact(text).replace(jwtShapeInText(), '***')` cut at `cap` — pinned
 * against that definition by the adapter test. The backstop is walked from the left and stops
 * once `cap` characters are kept: a token is still matched whole, however far past the cut it
 * runs, but text the cap drops is never searched for one. The matcher is bounded, not cheap —
 * thousands of steps from every `eyJ` it tries, 3 s for a megabyte of `-eyJ-eyJ…` when run over
 * the whole text (measured 2026-12-21) — and an error body is as long as its sender likes. Walked
 * this way the backstop's cost follows `cap`, never the length of the text.
 */
export function redactThenCap(text: string, redact: (text: string) => string, cap = ERROR_DETAIL_CAP): string {
  const scrubbed = redact(text);
  // Sticky: a match is tried at `at` and nowhere else. The shape keeps its one home.
  const jwtHere = new RegExp(jwtShapeInText().source, 'y');
  let kept = '';
  let at = 0;
  while (at < scrubbed.length && kept.length < cap) {
    jwtHere.lastIndex = at;
    if (jwtHere.test(scrubbed)) {
      kept += '***';
      at = jwtHere.lastIndex;
    } else {
      kept += scrubbed.charAt(at);
      at += 1;
    }
  }
  return kept.length > cap ? kept.slice(0, cap) : kept;
}

// ---------------------------------------------------------------------------------------------
// The Claude key route (TASK-20261221-claude-key-models, plan §1/§3)
// ---------------------------------------------------------------------------------------------

/**
 * The named results of the Anthropic key route. Strings on the wire that apps classify as
 * `HOST_ERROR` honouring `retryable` (R5) — no protocol change. `KEY_REJECTED` and
 * `KEY_NOT_PERMITTED` are Anthropic's two answers about the key itself (a 401, a 403), the same
 * from every call that sends it — the models list and a send (`anthropicKeyFailure`);
 * `MODELS_UNAVAILABLE` is the models list failing for any other reason; `MODEL_REFUSED` is a turn
 * that ended in `stop_reason: "refusal"` (HTTP 200) — named, never rerouted to another model
 * (ADR-0071). Pinned by value in the adapter test — surfaces may have learned them.
 */
export const ANTHROPIC_ERROR_CODES = {
  KEY_REJECTED: 'ANTHROPIC_KEY_REJECTED',
  KEY_NOT_PERMITTED: 'ANTHROPIC_KEY_NOT_PERMITTED',
  MODELS_UNAVAILABLE: 'ANTHROPIC_MODELS_UNAVAILABLE',
  MODEL_REFUSED: 'MODEL_REFUSED',
} as const;

export type AnthropicErrorCode = (typeof ANTHROPIC_ERROR_CODES)[keyof typeof ANTHROPIC_ERROR_CODES];

/**
 * One fixed sentence per named code — the ONLY prose these results carry. An Anthropic 401 can
 * echo the key it was sent, so no provider text is forwarded at all (the ChatGPT-plan rule,
 * C1): a person reads what to do next, never a fragment of a key.
 */
export const ANTHROPIC_ERROR_SENTENCES: Record<AnthropicErrorCode, string> = {
  [ANTHROPIC_ERROR_CODES.KEY_REJECTED]: "Anthropic didn't accept this API key — check it in Settings.",
  [ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED]:
    "Anthropic doesn't allow this API key to do that — check the key's permissions and model access in your Anthropic account.",
  [ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE]: "Couldn't get your models from Anthropic right now — try again shortly.",
  [ANTHROPIC_ERROR_CODES.MODEL_REFUSED]: 'The model declined this request — rephrase it, or pick another model.',
};

/** A named Anthropic-route result: the fixed sentence, `retryable` as decided by the caller, partial text kept. */
export function anthropicErrorResult(code: AnthropicErrorCode, retryable: boolean, partialText = ''): AdapterError {
  return {
    ok: false,
    code,
    message: ANTHROPIC_ERROR_SENTENCES[code],
    retryable,
    ...(partialText !== '' ? { partialText } : {}),
  };
}

/**
 * A 401 or a 403 from Anthropic, named — ONE mapping for every call that sends the key, so the
 * models list and a send cannot come to spell one answer two ways, and a surface tells the two
 * apart by `code`, never by matching message text (ADR-0078 §3; AC5/AC8). A 401 is a key
 * Anthropic does not accept. A 403 is a key it accepts but does not allow this: the key's own
 * permissions, the organisation's model access or its policy. Neither is retryable, and neither
 * carries a word of the provider's — the caller leaves the body unread, because a 401 can echo
 * the key and a masked echo is beyond any scrub. Not told apart, because that would take the
 * body: an organisation that refuses browser requests answers 401 too (plan F9) and reads as a
 * rejected key. Any other status is not about the key: `undefined`.
 */
export function anthropicKeyFailure(status: number): AdapterError | undefined {
  if (status === 401) return anthropicErrorResult(ANTHROPIC_ERROR_CODES.KEY_REJECTED, false);
  if (status === 403) return anthropicErrorResult(ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED, false);
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// The Chat Completions route (TASK-20261221-proven-updates S20; closes R-129)
// ---------------------------------------------------------------------------------------------

/**
 * The named results of the Chat Completions route — the OpenAI key, a local model, the hub
 * server and the kit's runner all build that one adapter. Strings on the wire that apps
 * classify as `HOST_ERROR` honouring `retryable` (R5) — no protocol change. Two pairs, because
 * the route serves two kinds of endpoint and a sentence must be true of the one that answered:
 * `KEY_*` are `api.openai.com`'s 401 and 403; `ENDPOINT_*` are any other server's — a local
 * model, a proxy, the kit's runner — which may expect no key at all and has no OpenAI account
 * to check. Pinned by value in the adapter test — surfaces may have learned them.
 */
export const CHAT_COMPLETIONS_ERROR_CODES = {
  KEY_REJECTED: 'OPENAI_KEY_REJECTED',
  KEY_NOT_PERMITTED: 'OPENAI_KEY_NOT_PERMITTED',
  ENDPOINT_UNAUTHORIZED: 'MODEL_ENDPOINT_UNAUTHORIZED',
  ENDPOINT_FORBIDDEN: 'MODEL_ENDPOINT_FORBIDDEN',
} as const;

export type ChatCompletionsErrorCode = (typeof CHAT_COMPLETIONS_ERROR_CODES)[keyof typeof CHAT_COMPLETIONS_ERROR_CODES];

/**
 * One fixed sentence per named code — the ONLY prose these results carry. The provider's 401
 * repeats the bearer it was sent (measured on `api.openai.com`, 2026-10-23), sometimes masked
 * to its first characters and its last four, which no value scrub can recognise — so no
 * provider text is forwarded at all (the ChatGPT-plan and Claude-key rule, C1). A person reads
 * what happened and what to check, never a fragment of a key. OpenAI answers 401 for a key it
 * does not know AND for one without the permission a request needs, and 403 for a key or a
 * region it does not serve: the sentences say no more than that.
 */
export const CHAT_COMPLETIONS_ERROR_SENTENCES: Record<ChatCompletionsErrorCode, string> = {
  [CHAT_COMPLETIONS_ERROR_CODES.KEY_REJECTED]: 'OpenAI refused this API key — check it in Settings, and its permissions in your OpenAI account.',
  [CHAT_COMPLETIONS_ERROR_CODES.KEY_NOT_PERMITTED]:
    "OpenAI refused this request (HTTP 403) — it does that for a key or a region it doesn't allow. Check the key's access in your OpenAI account.",
  [CHAT_COMPLETIONS_ERROR_CODES.ENDPOINT_UNAUTHORIZED]:
    "The model endpoint refused this request as not authorized (HTTP 401) — it may expect a key this request didn't carry, or doesn't accept the one it did.",
  [CHAT_COMPLETIONS_ERROR_CODES.ENDPOINT_FORBIDDEN]:
    'The model endpoint refused this request (HTTP 403) — it may not allow requests from this page (for Ollama: set OLLAMA_ORIGINS).',
};

/**
 * A 401 or a 403 from a Chat Completions endpoint, named — neither retryable, neither carrying
 * a word of the provider's: the caller leaves the body unread. `openai` is whether the endpoint
 * is `api.openai.com` itself (the caller's exact-hostname check). Any other status is not about
 * the credential: `undefined`.
 */
export function chatCompletionsAuthFailure(status: number, openai: boolean): AdapterError | undefined {
  if (status !== 401 && status !== 403) return undefined;
  const codes = CHAT_COMPLETIONS_ERROR_CODES;
  const code = status === 401 ? (openai ? codes.KEY_REJECTED : codes.ENDPOINT_UNAUTHORIZED) : openai ? codes.KEY_NOT_PERMITTED : codes.ENDPOINT_FORBIDDEN;
  return { ok: false, code, message: CHAT_COMPLETIONS_ERROR_SENTENCES[code], retryable: false };
}

// ---------------------------------------------------------------------------------------------
// Limit classification (TASK-20261221-proven-updates S9, AC18)
// ---------------------------------------------------------------------------------------------
//
// A provider's own "too large" answer, read into `AdapterError.limit`. Two rules hold for every
// function here (C1):
// 1. It reads STRUCTURED fields (the status, `error.type`, `error.code`, a numeric field) or
//    text its caller has ALREADY scrubbed — never a raw provider string.
// 2. It produces a kind and, at most, a number. No text leaves it, so it cannot carry a
//    credential into a message; the error's code, message and `retryable` are its caller's.
//
// Only the shapes named below are classified. Anything else answers `undefined` and the error
// stays exactly what it was. Which of these shapes are documented and which are assumed is
// recorded beside each; an assumed shape that turns out wrong is an unclassified error.

/** At most twelve digits: a token count, never a number long enough to lose precision. */
const COUNT = '(\\d{1,12})';

/**
 * Anthropic, HTTP 400 `invalid_request_error`. Documented (context-windows page, read
 * 2026-12-21): the words "prompt is too long". ASSUMED, from the errors commonly seen: the
 * `: N tokens > M maximum` tail, and the two other forms.
 */
const ANTHROPIC_PROMPT_TOO_LONG = new RegExp(`^prompt is too long(?:: \\d{1,12} tokens > ${COUNT} maximum)?`);
const ANTHROPIC_INPUT_PLUS_OUTPUT = new RegExp(`^input length and \`max_tokens\` exceed context limit: \\d{1,12} \\+ \\d{1,12} > ${COUNT}`);
const ANTHROPIC_MAX_TOKENS = new RegExp(`^max_tokens: \\d{1,12} > ${COUNT}, which is the maximum allowed number of output tokens`);

/** OpenAI-compatible, HTTP 400 — every shape here is ASSUMED (the error-codes guide shows no body). */
const OPENAI_CONTEXT_LENGTH = new RegExp(`maximum context length is ${COUNT} tokens`);
const OPENAI_MAX_TOKENS = new RegExp(`^max(?:_completion)?_tokens is too large: \\d{1,12}\\. This model supports at most ${COUNT} completion tokens`);
/** The code OpenAI's APIs are seen to answer for input over the window. */
const CONTEXT_LENGTH_EXCEEDED = 'context_length_exceeded';
/** llama.cpp's server: `error.type`, with the window in the numeric `error.n_ctx`. */
const LLAMA_CONTEXT_SIZE = 'exceed_context_size_error';

function tokenCount(value: unknown): number | undefined {
  const count = typeof value === 'string' ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : undefined;
}

function limitHit(kind: LimitHit['kind'], max: unknown): LimitHit {
  const count = tokenCount(max);
  return count === undefined ? { kind } : { kind, max: count };
}

/** `error` with `limit` set when there is one; the SAME object when there is not. */
export function withLimit(error: AdapterError, limit: LimitHit | undefined): AdapterError {
  return limit === undefined ? error : { ...error, limit };
}

/**
 * An Anthropic HTTP error. `type` is the body's structured `error.type`; `scrubbed` is the
 * adapter's scrubbed `error.message` — the text the result's message is built from, after the
 * key scrub and the cap. A 413 counts only as the documented `request_too_large` ("Request
 * exceeds the maximum allowed number of bytes"): its limit is in bytes, so it names no `max`,
 * and a 413 from anything in between that does not say so is not classified.
 */
export function anthropicLimit(status: number, type: string | undefined, scrubbed: string): LimitHit | undefined {
  if (status === 413) return type === 'request_too_large' ? { kind: 'context' } : undefined;
  if (status !== 400) return undefined;
  const tooLong = ANTHROPIC_PROMPT_TOO_LONG.exec(scrubbed) ?? ANTHROPIC_INPUT_PLUS_OUTPUT.exec(scrubbed);
  if (tooLong !== null) return limitHit('context', tooLong[1]);
  const maxTokens = ANTHROPIC_MAX_TOKENS.exec(scrubbed);
  return maxTokens === null ? undefined : limitHit('output', maxTokens[1]);
}

/**
 * A Chat Completions HTTP error from OpenAI or an OpenAI-compatible server. The body is parsed
 * here for its structured fields; `error.message` is read only through `scrub`, and only for
 * a number.
 */
export function chatCompletionsLimit(status: number, body: string, scrub: (text: string) => string): LimitHit | undefined {
  if (status !== 400) return undefined;
  const raw = tryParseJsonRecord(body)?.error;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const error = raw as Record<string, unknown>;
  if (error.type === LLAMA_CONTEXT_SIZE) return limitHit('context', typeof error.n_ctx === 'number' ? error.n_ctx : undefined);
  const message = typeof error.message === 'string' ? scrub(error.message) : '';
  const context = OPENAI_CONTEXT_LENGTH.exec(message);
  if (error.code === CONTEXT_LENGTH_EXCEEDED || context !== null) return limitHit('context', context?.[1]);
  const maxTokens = OPENAI_MAX_TOKENS.exec(message);
  return maxTokens === null ? undefined : limitHit('output', maxTokens[1]);
}

/**
 * A Responses failure by its `code` alone — pre-stream (HTTP 400) or in the stream
 * (`response.failed`, `error`). The message this route sends names no number.
 */
export function responsesLimit(code: unknown): LimitHit | undefined {
  return code === CONTEXT_LENGTH_EXCEEDED ? { kind: 'context' } : undefined;
}
