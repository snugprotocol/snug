// openai.ts — OpenAI Chat Completions adapter (streaming + tools).
// Reached ONLY via runAgentTurn (single choke point). Browser-safe: fetch + Web Streams.

import { truncationFor } from './cut-call.js';
import {
  cancelledResult,
  chatCompletionsAuthFailure,
  chatCompletionsLimit,
  httpErrorResult,
  isAbortError,
  networkErrorResult,
  redactThenCap,
  streamDroppedResult,
  thrownMessage,
  withLimit,
} from './errors.js';
import { keyScrubber } from './key-scrub.js';
import { outputCeiling } from './model-limits.js';
import { parseSse, tryParseJsonRecord } from './sse.js';
import type { AdapterMessage, AdapterResult, AgentAdapter, FetchLike, TokenUsage, ToolCall } from './types.js';

export const OPENAI_DEFAULT_MODEL = 'gpt-4o';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
/** Matches the anthropic adapter: an app build can emit a whole single-file app. */
const DEFAULT_MAX_TOKENS = 128_000;

export interface OpenAiAdapterOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  /** Output ceiling; app builds are long, so the default matches the anthropic adapter. */
  maxTokens?: number;
  /**
   * `apiKey` is a placeholder this package made up, not a credential: the local adapter sends
   * the word `local` where its caller gave no key, to keep the wire shape valid. The error
   * scrub then leaves that word alone in a person's own diagnostics ("could not load the local
   * model"). NEVER set for a key anyone supplied — a person's, a hub's or a runner's token.
   */
  placeholderKey?: boolean;
  /** Injectable for fixture-based tests — adapter tests never hit the network. */
  fetch?: FetchLike;
}

/**
 * A key-shaped token this adapter was never given (a proxy's own upstream key, another key
 * pasted into a prompt): `sk-` at the start of a word and eight or more key characters — the
 * shape of OpenAI's, Anthropic's and their look-alikes' keys, as the playground's shape list
 * spells it. At a word's start only, so `task-…` and `disk-…` stay words. Linear over any text:
 * its one open-ended repeat is the last thing in the pattern, so a start that fails is given up
 * within eleven characters and a start that matches is never re-read.
 */
const KEY_SHAPE = /\bsk-[A-Za-z0-9_-]{8,}/g;

/**
 * Whether the endpoint is OpenAI's own. Two things turn on it. `stream_options` is OpenAI's
 * own field: on a stream, usage is reported only when `include_usage` asks for it (one extra
 * chunk before `[DONE]`, its `choices` empty), and another OpenAI-compatible server may reject
 * a field it does not know — the failure class that broke every local turn once
 * (`max_completion_tokens`) — so it goes to `api.openai.com` and nowhere else. And a 401 or a
 * 403 is named as OpenAI's only when OpenAI answered it (`chatCompletionsAuthFailure`). EXACT
 * hostname, port-insensitive, as the Anthropic caching gate is.
 */
function isOpenAiHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === 'api.openai.com';
  } catch {
    return false;
  }
}

/** System prompt travels as the leading `system` message; tool results as `role: "tool"`. */
function toOpenAiMessages(system: string, messages: AdapterMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const message of messages) {
    if (message.role === 'user') {
      out.push({ role: 'user', content: message.content });
    } else if (message.role === 'assistant') {
      const calls = message.toolCalls ?? [];
      out.push({
        role: 'assistant',
        content: message.content === '' && calls.length > 0 ? null : message.content,
        ...(calls.length > 0
          ? {
              tool_calls: calls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.input) },
              })),
            }
          : {}),
      });
    } else {
      out.push({ role: 'tool', tool_call_id: message.toolCallId, content: message.content });
    }
  }
  return out;
}

export function openaiAdapter(options: OpenAiAdapterOptions): AgentAdapter {
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  const model = options.model ?? OPENAI_DEFAULT_MODEL;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const openaiHost = isOpenAiHost(baseUrl);
  const usageOnRequest = openaiHost;
  // What the limit classifier may read of a provider message: this key replaced, JWT shapes
  // replaced, capped. Only a number ever comes out of it (`chatCompletionsLimit`).
  const scrub = (text: string): string =>
    redactThenCap(text, (raw) => (options.apiKey === '' ? raw : raw.split(options.apiKey).join('***')));
  // What a failure's MESSAGE may keep of provider-originated text (C1; R-129) — an error body's
  // excerpt, a thrown fetch's words: the bearer this adapter sends replaced where it stands,
  // nothing at all when part of it is still there, key-shaped tokens replaced, and only then
  // the cap. The package's one key scrub; a placeholder is not a key.
  const key = keyScrubber(options.placeholderKey === true ? '' : options.apiKey, KEY_SHAPE);

  return {
    async complete({ system, messages, tools, signal, onDelta, maxOutputTokens, reportUsage }): Promise<AdapterResult> {
      // The per-turn cap NARROWS the construction ceiling and can never widen it (D4).
      // This is also what keeps local mode's 8K rule intact: `localAdapter` builds this
      // adapter with LOCAL_DEFAULT_MAX_TOKENS, so a contract asking for more is clamped.
      const turnMaxTokens = outputCeiling(maxTokens, undefined, maxOutputTokens);
      const wantUsage = reportUsage === true;
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify({
            model,
            stream: true,
            max_completion_tokens: turnMaxTokens,
            messages: toOpenAiMessages(system, messages),
            ...(tools !== undefined && tools.length > 0
              ? {
                  tools: tools.map((tool) => ({
                    type: 'function',
                    function: {
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.inputSchema,
                    },
                  })),
                }
              : {}),
            ...(wantUsage && usageOnRequest ? { stream_options: { include_usage: true } } : {}),
          }),
          signal,
        });
      } catch (err) {
        if (isAbortError(err) || signal?.aborted === true) return cancelledResult();
        // A transport's own text can carry the bearer (an invalid-header error quotes the
        // value). Text that held part of it is withheld whole, and the result reads as any
        // other network failure — as does a thrown value with no words to read.
        const failure = networkErrorResult(undefined);
        return { ...failure, message: key.scrub(thrownMessage(err) ?? '') || failure.message };
      }
      if (!response.ok) {
        // 401/403 are about the credential itself, and the provider repeats the bearer it was
        // sent — sometimes masked to its ends, which is beyond any value scrub. So the body is
        // never read and no provider text is forwarded at all: the NAMED result and its one
        // fixed sentence, as the Claude-key and ChatGPT-plan routes answer.
        const authFailure = chatCompletionsAuthFailure(response.status, openaiHost);
        if (authFailure !== undefined) {
          discard(response);
          return authFailure;
        }
        const body = await safeText(response);
        // The message keeps the body's first characters as it always did — after the key scrub.
        // The classifier reads what it read before and adds a kind and a number, nothing else.
        return withLimit(httpErrorResult(response.status, key.scrub(body, asDecoded)), chatCompletionsLimit(response.status, body, scrub));
      }

      let text = '';
      let finishReason: string | null = null;
      let wireModel: string | undefined;
      const usage: TokenUsage = {};
      const pending = new Map<number, { id: string; name: string; args: string }>();
      try {
        for await (const event of parseSse(response.body)) {
          if (event.data.trim() === '[DONE]') break;
          const chunk = tryParseJsonRecord(event.data);
          if (chunk === null) continue; // malformed block tolerated
          const choice = Array.isArray(chunk.choices) ? asRecord(chunk.choices[0]) : null;
          if (choice === null) {
            // The usage-only chunk `include_usage` adds has no choice. It is read only when
            // usage was asked for: unasked, a chunk without a choice is skipped whole, as before.
            if (wantUsage) readUsage(usage, asRecord(chunk.usage));
            continue;
          }
          const delta = asRecord(choice.delta);
          if (delta !== null) {
            if (typeof delta.content === 'string' && delta.content !== '') {
              text += delta.content;
              onDelta?.(delta.content);
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const raw of delta.tool_calls) {
                const call = asRecord(raw);
                if (call === null) continue;
                const index = typeof call.index === 'number' ? call.index : 0;
                const entry = pending.get(index) ?? { id: '', name: '', args: '' };
                if (typeof call.id === 'string' && call.id !== '') entry.id = call.id;
                const fn = asRecord(call.function);
                if (fn !== null) {
                  if (typeof fn.name === 'string' && fn.name !== '') entry.name = fn.name;
                  if (typeof fn.arguments === 'string') entry.args += fn.arguments;
                }
                pending.set(index, entry);
              }
            }
          }
          if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') {
            finishReason = choice.finish_reason;
          }
          if (typeof chunk.model === 'string') wireModel = chunk.model;
          // Usage rides on the final chunk a choice arrives on, where a server puts it there.
          readUsage(usage, asRecord(chunk.usage));
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted === true) return cancelledResult();
        return { ...streamDroppedResult(), ...(text !== '' ? { partialText: text } : {}) };
      }
      // No finish_reason means the stream died mid-reply — keep what was already written.
      if (finishReason === null) {
        return { ...streamDroppedResult(), ...(text !== '' ? { partialText: text } : {}) };
      }

      const calls = [...pending.entries()].sort(([a], [b]) => a - b).map(([, entry]) => entry);
      const toolCalls: ToolCall[] = calls.map((entry) => ({
        id: entry.id,
        name: entry.name,
        input: tryParseJsonRecord(entry.args === '' ? '{}' : entry.args) ?? {},
      }));
      // `length`: the output cap cut the reply. Which of its calls arrived whole is the one
      // rule's to say (`cut-call.ts`). This wire has no closing event, so a call's arguments
      // alone decide, and a call is followed when another comes after it. A cut call stays
      // listed, as it always was — the count of whole calls is what keeps it from running.
      const truncated =
        finishReason === 'length'
          ? truncationFor(
              'output',
              calls.map((entry, at) => ({ id: entry.id, name: entry.name, args: entry.args, closed: true, followed: at < calls.length - 1 })),
            )
          : undefined;
      // The total: `prompt_tokens` is the whole prompt, cached tokens included.
      if (wantUsage && usage.inputTokens !== undefined) usage.promptTokens = usage.inputTokens;
      return {
        ok: true,
        text,
        toolCalls,
        stopReason:
          truncated !== undefined
            ? 'max_tokens'
            : finishReason === 'tool_calls' || toolCalls.length > 0
              ? 'tool_use'
              : finishReason === 'length'
                ? 'max_tokens'
                : 'end',
        ...(Object.keys(usage).length > 0 ? { usage } : {}),
        ...(wireModel !== undefined ? { model: wireModel } : {}),
        ...(truncated !== undefined ? { truncated } : {}),
      };
    },
  };
}

/**
 * Usage as the wire reports it. OpenAI reports cache reads as
 * `prompt_tokens_details.cached_tokens` — normalized to the same TokenUsage shape as
 * Anthropic's so the UI has one contract. Absent stays absent (AC13).
 */
function readUsage(usage: TokenUsage, wire: Record<string, unknown> | null): void {
  if (wire === null) return;
  if (typeof wire.prompt_tokens === 'number') usage.inputTokens = wire.prompt_tokens;
  if (typeof wire.completion_tokens === 'number') usage.outputTokens = wire.completion_tokens;
  const details = asRecord(wire.prompt_tokens_details);
  if (typeof details?.cached_tokens === 'number') usage.cacheReadTokens = details.cached_tokens;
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

/** Joins the strings of a decoded body: a character no key holds, so no run of a key's characters spans two of them. */
const STRING_BREAK = '\u0000';

/**
 * An error body as a reader that DECODES it would see it: every string and property name of the
 * JSON value it parses to, or nothing when it is not JSON. For the key scrub's search only —
 * never forwarded. A raw body can write a key with JSON's own escapes (`\/` for a slash, a
 * `\u` for anything), and whoever receives the excerpt can undo them; the search has to read
 * what they would. One parse and one walk with its own stack: linear in the body, and a value
 * nested deeper than the parser will go is simply not JSON here.
 */
function asDecoded(body: string): string {
  let root: unknown;
  try {
    root = JSON.parse(body);
  } catch {
    return '';
  }
  const strings: string[] = [];
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === 'string') strings.push(value);
    else if (Array.isArray(value)) for (const item of value) pending.push(item);
    else if (typeof value === 'object' && value !== null) {
      for (const [name, item] of Object.entries(value)) {
        strings.push(name);
        pending.push(item);
      }
    }
  }
  return strings.join(STRING_BREAK);
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}
