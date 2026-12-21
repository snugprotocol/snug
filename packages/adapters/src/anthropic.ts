// anthropic.ts — Anthropic Messages API adapter (streaming + tool use).
// Reached ONLY via runAgentTurn (single choke point). Browser-safe: fetch + Web Streams.

import { ERROR_CODES } from '@snugprotocol/protocol';

import { anthropicRequestParams, type AnthropicModel } from './anthropic-capabilities.js';
import {
  ANTHROPIC_ERROR_CODES,
  anthropicErrorResult,
  cancelledResult,
  httpErrorResult,
  isAbortError,
  networkErrorResult,
  redactThenCap,
  streamDroppedResult,
} from './errors.js';
import { parseSse, tryParseJsonRecord } from './sse.js';
import type {
  AdapterMessage,
  AdapterResult,
  AgentAdapter,
  FetchLike,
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

/** A key-shaped token the adapter never saw (another key pasted into a prompt, a proxy's echo). */
const ANTHROPIC_KEY_SHAPE = /sk-ant-[A-Za-z0-9_-]{8,}/g;

/**
 * The shortest run of the key's own characters read as an echo of it: short enough that the
 * visible ends of a masked echo are seen (`sk-ant-` alone is seven), long enough that the
 * provider's ordinary words — `x-api-key` among them — never are.
 */
const KEY_FRAGMENT_MIN = 6;

/** `\uXXXX`, `&#NN;` / `&#xHH;` and `%HH` — the spellings an echo can hide a character behind. */
const ESCAPED_CHARACTER = /\\+u([0-9a-fA-F]{4})|&#x([0-9a-fA-F]{1,6});?|&#([0-9]{1,7});?|%([0-9a-fA-F]{2})/g;
/** Layers of escaping undone before giving up: an escape of an escape of an escape, and one more. */
const SPELL_OUT_ROUNDS = 4;

function spellOut(match: string, unicode?: string, hex?: string, decimal?: string, percent?: string): string {
  const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(unicode ?? hex ?? percent ?? '', 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
}

/**
 * The text as written, then with its escapes spelled out, round after round. For DETECTION
 * only (scrub on both sides of a step that decodes — lesson 2026-08-20): nothing built here is
 * ever forwarded, so a wrong decoding can only withhold a message, never write one.
 */
function spelledOutViews(text: string): string[] {
  const views = [text];
  let last = text;
  for (let round = 0; round < SPELL_OUT_ROUNDS; round += 1) {
    const next = last.replace(ESCAPED_CHARACTER, spellOut);
    if (next === last) break;
    views.push(next);
    last = next;
  }
  return views;
}

/**
 * The ONE path every provider-originated string takes before it can reach a failure result
 * (plan §3, AC6) — an HTTP error body's `error.message`, the in-stream `error` event and a
 * thrown fetch's text. In order, and all of it BEFORE the cap (`redactThenCap`, the one home
 * of redact-then-cap — its JWT backstop included):
 * 1. the whole key — as sent and trimmed — is replaced in place;
 * 2. if any run of `KEY_FRAGMENT_MIN` of the key's characters is still there, as written or
 *    behind escapes, NOTHING is forwarded: that is a partial, masked or re-encoded echo, and
 *    how much more of the key the rest of the text holds cannot be known (a mask's last four
 *    characters match nothing);
 * 3. a key-shaped token the adapter never saw is replaced.
 */
function keyScrubber(apiKey: string): (text: string) => string {
  const key = apiKey.trim();
  const secrets = [...new Set([apiKey, key])].filter((secret) => secret !== '');
  const fragments = new Set<string>();
  for (let at = 0; at + KEY_FRAGMENT_MIN <= key.length; at += 1) fragments.add(key.slice(at, at + KEY_FRAGMENT_MIN));
  const holdsPartOfKey = (text: string): boolean => {
    for (const fragment of fragments) if (text.includes(fragment)) return true;
    return false;
  };
  const redact = (text: string): string => {
    const whole = secrets.reduce((acc, secret) => acc.split(secret).join('***'), text);
    if (spelledOutViews(whole).some(holdsPartOfKey)) return '';
    return whole.replace(ANTHROPIC_KEY_SHAPE, '***');
  };
  return (text) => redactThenCap(text, redact);
}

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

/** One content block as it streams — rebuilt whole by `content_block_stop`. */
type StreamedBlock =
  | { kind: 'verbatim'; block: Record<string, unknown> }
  | { kind: 'text'; text: string }
  | { kind: 'tool_use'; id: string; name: string; json: string; done?: ToolCall };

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
  // ONE rule for the ceiling: the model's reported `max_tokens` where known clamps the
  // adapter's own; it never raises it.
  const maxTokens = Math.min(options.maxTokens ?? DEFAULT_MAX_TOKENS, params.maxTokensCap ?? Number.POSITIVE_INFINITY);
  const scrub = keyScrubber(options.apiKey);

  // Whether this endpoint COULD cache; whether a given turn SHOULD is per-request.
  const endpointSupportsCaching = supportsCaching(baseUrl);

  return {
    async complete({ system, messages, tools, signal, onDelta, cache, maxOutputTokens }): Promise<AdapterResult> {
      const caching = cache === true && endpointSupportsCaching;
      // The per-turn cap NARROWS the construction ceiling and can never widen it (D4).
      const turnMaxTokens =
        maxOutputTokens === undefined ? maxTokens : Math.min(maxOutputTokens, maxTokens);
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
            // volatile tail (messages) deliberately carries none: a breakpoint there
            // would write a fresh entry per request and never read one.
            system: caching ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : system,
            stream: true,
            messages: toAnthropicMessages(messages),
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
        // Text that held part of it is withheld whole, and the result reads as any other network failure.
        const failure = networkErrorResult(undefined);
        return err instanceof Error ? { ...failure, message: scrub(err.message) || failure.message } : failure;
      }
      if (!response.ok) {
        // 401/403 are about the credential itself, and a masked echo of it (`sk-ant-…wxyz`)
        // is beyond any value scrub — so the body is never read and no provider text is
        // forwarded at all (the ChatGPT-plan rule, `preStreamError`; the models list does the same).
        if (response.status === 401 || response.status === 403) {
          discard(response);
          return httpErrorResult(response.status);
        }
        return httpErrorResult(response.status, scrub(errorBodyText(await safeText(response))));
      }

      let text = '';
      const toolCalls: ToolCall[] = [];
      const streamed: StreamedBlock[] = [];
      const byIndex = new Map<number, StreamedBlock>();
      let completed = false;
      let dropped = false;
      let truncated = false;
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
            if (stopReason === 'max_tokens') truncated = true;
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
      const providerContent: ProviderContent | undefined =
        toolCalls.length > 0 ? { provider: 'anthropic', blocks: blocksOf(streamed) } : undefined;
      return {
        ok: true,
        text,
        toolCalls,
        stopReason: toolCalls.length > 0 ? 'tool_use' : truncated ? 'max_tokens' : 'end',
        ...(Object.keys(usage).length > 0 ? { usage } : {}),
        ...(wireModel !== undefined ? { model: wireModel } : {}),
        ...(providerContent !== undefined ? { providerContent } : {}),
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
