// anthropic.ts — Anthropic Messages API adapter (streaming + tool use).
// Reached ONLY via runAgentTurn (single choke point). Browser-safe: fetch + Web Streams.

import { ERROR_CODES } from '@snugprotocol/protocol';

import { anthropicRequestParams, type AnthropicModel } from './anthropic-capabilities.js';
import { isWholeToolRound, truncationFor, type ReceivedCall } from './cut-call.js';
import {
  ANTHROPIC_ERROR_CODES,
  anthropicErrorResult,
  anthropicKeyFailure,
  anthropicLimit,
  cancelledResult,
  httpErrorResult,
  isAbortError,
  networkErrorResult,
  streamDroppedResult,
  thrownMessage,
  withLimit,
} from './errors.js';
import { keyScrubber } from './key-scrub.js';
import { outputCeiling } from './model-limits.js';
import { parseSse, tryParseJsonRecord } from './sse.js';
import type {
  AdapterMessage,
  AdapterResult,
  AgentAdapter,
  FetchLike,
  LimitKind,
  ProviderContent,
  TokenUsage,
  ToolCall,
} from './types.js';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5';
const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_BASE_URL = 'https://api.anthropic.com';
/**
 * App building is a heavy, long-context task: a single artifact_write can carry a whole
 * single-file app. 8192 truncated real builds mid-file, so the default is the model's
 * 128K output ceiling. No beta header is needed — 128K output is built in on Claude 4.6+
 * (the old `output-128k-2025-02-19` opt-in is legacy and a no-op). The request MUST be
 * streamed at this size, which this adapter always does.
 */
const DEFAULT_MAX_TOKENS = 128_000;

export interface AnthropicAdapterOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  maxTokens?: number;
  /**
   * What the account's model list says this model admits (TASK-20261221-claude-key-models,
   * plan §2/§3). Applied only when its `id` is the model sent — another model's capabilities
   * say nothing about this one. Absent → today's request exactly: no `thinking`, no
   * `output_config`, the adapter's own `max_tokens`.
   */
  modelInfo?: AnthropicModel;
  /**
   * The chosen thinking level, in Anthropic's words (ADR-0070). Sent as `output_config.effort`
   * only when `modelInfo` lists it; otherwise nothing is sent and the model's default applies.
   */
  effort?: string;
  /** Injectable for fixture-based tests — adapter tests never hit the network. */
  fetch?: FetchLike;
}

/**
 * Caching is an Anthropic-API feature. A `baseUrl` pointing anywhere else is an
 * OpenAI-compatible or local server that will reject `cache_control` as an unknown
 * field — the same failure class that `max_completion_tokens` caused on local turns in
 * the parent task. Opting in cannot override this (AC14).
 *
 * EXACT hostname match on purpose: `endsWith` also accepted sibling domains
 * (`notapi.anthropic.com`), and a proxy there is exactly the unknown-field hazard this
 * gate exists to avoid. `hostname` (never `host`) keeps the gate port-insensitive.
 */
function supportsCaching(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === 'api.anthropic.com';
  } catch {
    return false;
  }
}

type WireMessage = { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] };

const EPHEMERAL = { type: 'ephemeral' } as const;

/**
 * Where a split of `system` may fall: `offset` floored and kept off the middle of a surrogate
 * pair (half a character is not text). Anything that leaves one side empty answers 0 — "do not
 * split" — because an empty text block is not a block the API takes.
 */
function splitPoint(text: string, offset: number): number {
  if (!Number.isFinite(offset)) return 0;
  let at = Math.floor(offset);
  if (at <= 0 || at >= text.length) return 0;
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) at -= 1;
  return at;
}

/**
 * `system` as cached blocks. One block with one breakpoint caches tools + system together
 * (render order is tools -> system -> messages; ADR-0012). With a split point there are two:
 * the stable prefix — read back by every turn that shares it — and the per-turn rest, read
 * back by the later requests of the same tool loop.
 */
function cachedSystem(system: string, prefixChars: number | undefined): Record<string, unknown>[] {
  const at = prefixChars === undefined ? 0 : splitPoint(system, prefixChars);
  const parts = at === 0 ? [system] : [system.slice(0, at), system.slice(at)];
  return parts.map((text) => ({ type: 'text', text, cache_control: EPHEMERAL }));
}

/**
 * The third breakpoint of a split request: on the NEWEST tool result, so each request of a
 * tool loop reads back the conversation the previous one wrote. It moves forward every
 * iteration; a `cache_control` marker is not part of a message's content, so moving it edits
 * nothing a replayed thinking block is bound to. The blocks are this request's own copies.
 */
function markNewestToolResult(messages: WireMessage[]): void {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const content = messages[at]?.content;
    if (!Array.isArray(content)) continue;
    const last = content[content.length - 1];
    if (last?.type === 'tool_result') {
      last.cache_control = EPHEMERAL;
      return;
    }
  }
}

/**
 * Map normalized messages to Anthropic shape: assistant tool calls become `tool_use`
 * content blocks; tool results become `tool_result` blocks on a user message, with
 * consecutive results merged into ONE user message (roles must alternate).
 */
function toAnthropicMessages(messages: AdapterMessage[]): WireMessage[] {
  const out: WireMessage[] = [];
  for (const message of messages) {
    if (message.role === 'user') {
      out.push({ role: 'user', content: message.content });
    } else if (message.role === 'assistant') {
      // The reply's own blocks, whole and in order, when this loop produced it (F5/F6);
      // history from the user's file has none and goes as text + tool_use, as before.
      if (message.providerContent?.provider === 'anthropic') {
        out.push({ role: 'assistant', content: message.providerContent.blocks.map((block) => ({ ...block })) });
        continue;
      }
      const blocks: Record<string, unknown>[] = [];
      if (message.content !== '') blocks.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.input });
      }
      out.push({ role: 'assistant', content: blocks });
    } else {
      const block = { type: 'tool_result', tool_use_id: message.toolCallId, content: message.content };
      const last = out[out.length - 1];
      if (last !== undefined && last.role === 'user' && Array.isArray(last.content)) {
        last.content.push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
    }
  }
  return out;
}

function parseToolInput(json: string): Record<string, unknown> {
  return tryParseJsonRecord(json === '' ? '{}' : json) ?? {};
}

/**
 * The reply's calls as the one rule reads them (`cut-call.ts`), for a reply a limit stopped
 * (`stop_reason` `max_tokens`, or `model_context_window_exceeded` — "Treat the response as
 * truncated", handling-stop-reasons page): its `tool_use` blocks in the order it opened them.
 *
 * `toolCalls` lists a block when it CLOSES, so a block counts as closed only where that list
 * holds it at its own place. The whole calls counted from the front here are then the front of
 * `toolCalls` by construction — on any real stream, where blocks close in the order they
 * open, and on one that closes them out of turn, where the count simply stops. A block is
 * `followed` when it is not the last one the reply started.
 */
function receivedCalls(streamed: StreamedBlock[], toolCalls: ToolCall[]): ReceivedCall[] {
  const last = streamed[streamed.length - 1];
  return streamed
    .filter((entry): entry is ToolUseBlock => entry.kind === 'tool_use')
    .map((entry, at) => ({
      id: entry.id,
      name: entry.name,
      args: entry.json,
      closed: entry.done !== undefined && toolCalls[at] === entry.done,
      followed: entry !== last,
    }));
}

/**
 * A key-shaped token the adapter never saw (another key pasted into a prompt, a proxy's echo).
 * Linear over any text: its one open-ended repeat is the last thing in the pattern, so a start
 * that fails is given up within fifteen characters and a start that matches is never re-read.
 */
const ANTHROPIC_KEY_SHAPE = /sk-ant-[A-Za-z0-9_-]{8,}/g;

// The key scrub itself — the whole key, a run of its characters, the escapes an echo hides
// behind — lives in `key-scrub.ts` since the Chat Completions route came to need it too
// (TASK-20261221-proven-updates S20). Re-exported for the adapter test that counts its reads.
export { spellOutEscapes } from './key-scrub.js';

/**
 * The provider's own words from an error body: ONLY the decoded string `error.message` of a
 * JSON object. Every other body — text, HTML, a JSON string or array, several records, bytes
 * that are not text, nothing at all — forwards nothing, because nothing in it was decoded: an
 * echo of the key written with escapes or entities would pass any scrub over the raw text
 * (lesson L206; verify slice 2, finding 1). The status still names the failure.
 */
function errorBodyText(body: string): string {
  const message = asRecord(tryParseJsonRecord(body)?.error)?.message;
  return typeof message === 'string' ? message : '';
}

/**
 * The structured `error.type` of an error body — compared against fixed names by the limit
 * classifier and never forwarded, so it needs no scrub.
 */
function errorBodyType(body: string): string | undefined {
  const type = asRecord(tryParseJsonRecord(body)?.error)?.type;
  return typeof type === 'string' ? type : undefined;
}

/** One content block as it streams — rebuilt whole by `content_block_stop`. */
type StreamedBlock =
  | { kind: 'verbatim'; block: Record<string, unknown> }
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; id: string; name: string; json: string; done?: ToolCall };

type ToolUseBlock = Extract<StreamedBlock, { kind: 'tool_use' }>;

/**
 * The reply's blocks in stream order, as Anthropic requires them back (F5/F6): `thinking` and
 * `redacted_thinking` with every field they arrived with, deltas appended; `text` and `tool_use`
 * in the shape this adapter always sent. An empty `text` block is left out, as it always was;
 * an unfinished `tool_use` is left out, as its call is.
 */
function blocksOf(streamed: StreamedBlock[]): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [];
  for (const entry of streamed) {
    if (entry.kind === 'verbatim') blocks.push(entry.block);
    else if (entry.kind === 'text') {
      if (entry.text !== '') blocks.push({ type: 'text', text: entry.text });
    } else if (entry.done !== undefined) {
      blocks.push({ type: 'tool_use', id: entry.done.id, name: entry.done.name, input: entry.done.input });
    }
  }
  return blocks;
}

function appendString(block: Record<string, unknown>, field: string, delta: string): void {
  const current = block[field];
  block[field] = `${typeof current === 'string' ? current : ''}${delta}`;
}

export function anthropicAdapter(options: AnthropicAdapterOptions): AgentAdapter {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const model = options.model ?? options.modelInfo?.id ?? ANTHROPIC_DEFAULT_MODEL;
  // Capabilities apply only to the model they describe; anything else sends today's request.
  const params = options.modelInfo?.id === model ? anthropicRequestParams(options.modelInfo, options.effort) : {};
  // The adapter's own ceiling. The model's reported `max_tokens` (`params.maxTokensCap`, read
  // through `modelLimits`) and the per-turn cap narrow it per request — ONE rule, `outputCeiling`.
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const { scrub } = keyScrubber(options.apiKey, ANTHROPIC_KEY_SHAPE);

  // Whether this endpoint COULD cache; whether a given turn SHOULD is per-request.
  const endpointSupportsCaching = supportsCaching(baseUrl);

  return {
    async complete({ system, messages, tools, signal, onDelta, cache, maxOutputTokens, reportUsage, cachePrefixChars }): Promise<AdapterResult> {
      const caching = cache === true && endpointSupportsCaching;
      // The split refines a cached request; it is never a second way to ask for caching.
      const split = caching && cachePrefixChars !== undefined;
      // The model's limit and the per-turn cap NARROW the ceiling and can never widen it (D4).
      const turnMaxTokens = outputCeiling(maxTokens, params.maxTokensCap, maxOutputTokens);
      const wireMessages = toAnthropicMessages(messages);
      if (split) markNewestToolResult(wireMessages);
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/v1/messages`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': options.apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
            // BYOK runs in the page (ADR-0008); Anthropic requires this explicit opt-in
            // before it will serve CORS to browser callers. Keys are the user's own.
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model,
            max_tokens: turnMaxTokens,
            // Render order is tools -> system -> messages, so ONE breakpoint on the last
            // system block caches tools+system together — the whole stable prefix. The
            // volatile tail (messages) carries none by default: a breakpoint there on a
            // single-request turn would write a fresh entry and never read one. A caller
            // running a tool loop asks for the split (`cachePrefixChars`): two system blocks
            // and the newest tool result — three of the four breakpoints allowed.
            system: caching ? cachedSystem(system, split ? cachePrefixChars : undefined) : system,
            stream: true,
            messages: wireMessages,
            ...(tools !== undefined && tools.length > 0
              ? {
                  tools: tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    input_schema: tool.inputSchema,
                  })),
                }
              : {}),
            // Only what the chosen model admits, and only when a level was chosen (plan §2).
            ...(params.thinking !== undefined ? { thinking: params.thinking } : {}),
            ...(params.output_config !== undefined ? { output_config: params.output_config } : {}),
          }),
          // A redirect would carry `x-api-key` to wherever it points (C1); the desktop
          // transport already refuses them (`maxRedirections: 0`).
          redirect: 'error',
          signal,
        });
      } catch (err) {
        if (isAbortError(err) || signal?.aborted === true) return cancelledResult();
        // A transport's own text can carry the key (an invalid-header error quotes the value).
        // Text that held part of it is withheld whole, and the result reads as any other network
        // failure — as does a thrown value with no words to read (`thrownMessage` is total: this
        // arm answers a result whatever was thrown).
        const failure = networkErrorResult(undefined);
        return { ...failure, message: scrub(thrownMessage(err) ?? '') || failure.message };
      }
      if (!response.ok) {
        // 401/403 are about the credential itself, and a masked echo of it (`sk-ant-…wxyz`)
        // is beyond any value scrub — so the body is never read and no provider text is
        // forwarded at all. What the person reads instead is the NAMED result and its one fixed
        // sentence (ADR-0078 §3; the ChatGPT-plan rule, `preStreamError`) — the same code the
        // models list answers, so a surface never matches on message text.
        const keyFailure = anthropicKeyFailure(response.status);
        if (keyFailure !== undefined) {
          discard(response);
          return keyFailure;
        }
        // The limit is read from the status, the structured `error.type` and the SCRUBBED
        // message — the same text the result carries, never the raw body (C1).
        const body = await safeText(response);
        const detail = scrub(errorBodyText(body));
        return withLimit(httpErrorResult(response.status, detail), anthropicLimit(response.status, errorBodyType(body), detail));
      }

      let text = '';
      const toolCalls: ToolCall[] = [];
      const streamed: StreamedBlock[] = [];
      const byIndex = new Map<number, StreamedBlock>();
      let completed = false;
      let dropped = false;
      let limitStop: LimitKind | undefined;
      let refused = false;
      let wireModel: string | undefined;
      const usage: TokenUsage = {};
      try {
        for await (const event of parseSse(response.body)) {
          const payload = tryParseJsonRecord(event.data);
          if (payload === null) continue; // malformed block tolerated
          const type = typeof payload.type === 'string' ? payload.type : event.event;
          const index = typeof payload.index === 'number' ? payload.index : -1;
          if (type === 'content_block_start') {
            const block = asRecord(payload.content_block);
            let entry: StreamedBlock | undefined;
            if (block?.type === 'tool_use') {
              entry = { kind: 'tool_use', id: String(block.id ?? ''), name: String(block.name ?? ''), json: '' };
            } else if (block?.type === 'thinking' || block?.type === 'redacted_thinking') {
              // Kept with every field it arrived with; a redacted block arrives whole (F6).
              entry = { kind: 'verbatim', block: { ...block } };
            } else if (block?.type === 'text') {
              entry = { kind: 'text', text: '' };
            }
            if (entry !== undefined) {
              streamed.push(entry);
              byIndex.set(index, entry);
            }
          } else if (type === 'content_block_delta') {
            const delta = asRecord(payload.delta);
            if (delta === null) continue;
            const entry = byIndex.get(index);
            if (delta.type === 'text_delta' && typeof delta.text === 'string') {
              text += delta.text;
              if (entry?.kind === 'text') entry.text += delta.text;
              onDelta?.(delta.text);
            } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
              if (entry?.kind === 'tool_use') entry.json += delta.partial_json;
            } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              if (entry?.kind === 'verbatim') appendString(entry.block, 'thinking', delta.thinking);
            } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
              if (entry?.kind === 'verbatim') appendString(entry.block, 'signature', delta.signature);
            }
          } else if (type === 'content_block_stop') {
            const entry = byIndex.get(index);
            byIndex.delete(index);
            if (entry?.kind === 'tool_use' && entry.done === undefined) {
              entry.done = { id: entry.id, name: entry.name, input: parseToolInput(entry.json) };
              toolCalls.push(entry.done);
            }
          } else if (type === 'message_stop') {
            completed = true;
            break;
          } else if (type === 'error') {
            const message = asRecord(payload.error)?.message;
            return {
              ok: false,
              code: ERROR_CODES.HOST_ERROR,
              message: (typeof message === 'string' ? scrub(message) : '') || 'provider stream error',
              retryable: true,
              ...(text !== '' ? { partialText: text } : {}),
            };
          } else if (type === 'message_start') {
            // Usage rides here (input + cache) and on message_delta (output) — observation
            // only. The cache fields are set ONLY when the provider reported them, so an
            // absent field stays absent rather than becoming a misleading 0 (AC13).
            const message = asRecord(payload.message);
            // The model as the provider resolved it — an alias may differ from what we sent.
            if (typeof message?.model === 'string') wireModel = message.model;
            const usageRecord = asRecord(message?.usage);
            if (typeof usageRecord?.input_tokens === 'number') usage.inputTokens = usageRecord.input_tokens;
            if (typeof usageRecord?.cache_creation_input_tokens === 'number') {
              usage.cacheCreationTokens = usageRecord.cache_creation_input_tokens;
            }
            if (typeof usageRecord?.cache_read_input_tokens === 'number') {
              usage.cacheReadTokens = usageRecord.cache_read_input_tokens;
            }
          } else if (type === 'message_delta') {
            const usageRecord = asRecord(payload.usage);
            if (typeof usageRecord?.output_tokens === 'number') usage.outputTokens = usageRecord.output_tokens;
            const stopReason = asRecord(payload.delta)?.stop_reason;
            if (stopReason === 'max_tokens') limitStop = 'output';
            // The reply filled the context window before it reached `max_tokens` (4.5+).
            if (stopReason === 'model_context_window_exceeded') limitStop = 'context';
            if (stopReason === 'refusal') refused = true;
          }
          // ping — nothing to collect
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted === true) return cancelledResult();
        dropped = true;
      }
      // A refusal is the turn's answer (HTTP 200, F7): named, never an empty reply and never
      // rerouted to another model (ADR-0071). Read before anything else the stream carried —
      // a tool call in a refused reply is not run.
      if (refused) return anthropicErrorResult(ANTHROPIC_ERROR_CODES.MODEL_REFUSED, false, text);
      // A stream that ends without message_stop lost the rest of the reply — but NOT what
      // it already wrote. A 30-minute build that drops at minute 28 keeps its work.
      if (dropped || !completed) return { ...streamDroppedResult(), ...(text !== '' ? { partialText: text } : {}) };
      const truncation = limitStop === undefined ? undefined : truncationFor(limitStop, receivedCalls(streamed, toolCalls));
      // The blocks go back with the tool results, so they are handed on exactly when the loop
      // sends this reply back: an uncut reply, or one the output cap cut whose calls are all
      // whole (ruling 12 — the same blocks that went back before the slice). A reply holding a
      // cut call, or stopped by the context window, is never sent back.
      const sentBack = truncation === undefined || isWholeToolRound(truncation, toolCalls.length);
      const providerContent: ProviderContent | undefined =
        toolCalls.length > 0 && sentBack ? { provider: 'anthropic', blocks: blocksOf(streamed) } : undefined;
      // The total: `input_tokens` is only what followed the last cache breakpoint.
      if (reportUsage === true && usage.inputTokens !== undefined) {
        usage.promptTokens = usage.inputTokens + (usage.cacheCreationTokens ?? 0) + (usage.cacheReadTokens ?? 0);
      }
      return {
        ok: true,
        text,
        toolCalls,
        stopReason: limitStop !== undefined ? 'max_tokens' : toolCalls.length > 0 ? 'tool_use' : 'end',
        ...(Object.keys(usage).length > 0 ? { usage } : {}),
        ...(wireModel !== undefined ? { model: wireModel } : {}),
        ...(providerContent !== undefined ? { providerContent } : {}),
        ...(truncation !== undefined ? { truncated: truncation } : {}),
      };
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Free the connection of a response whose body is deliberately not read; never throws. */
function discard(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}
