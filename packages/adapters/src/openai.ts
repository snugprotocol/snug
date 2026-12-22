// openai.ts — OpenAI Chat Completions adapter (streaming + tools).
// Reached ONLY via runAgentTurn (single choke point). Browser-safe: fetch + Web Streams.

import {
  cancelledResult,
  chatCompletionsLimit,
  httpErrorResult,
  isAbortError,
  networkErrorResult,
  redactThenCap,
  streamDroppedResult,
  withLimit,
} from './errors.js';
import { outputCeiling } from './model-limits.js';
import { parseSse, tryParseJsonRecord } from './sse.js';
import type { AdapterMessage, AdapterResult, AgentAdapter, FetchLike, TokenUsage, ToolCall, Truncation } from './types.js';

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
  /** Injectable for fixture-based tests — adapter tests never hit the network. */
  fetch?: FetchLike;
}

/**
 * `stream_options` is OpenAI's own field: on a stream, usage is reported only when
 * `include_usage` asks for it (one extra chunk before `[DONE]`, its `choices` empty). Another
 * OpenAI-compatible server may reject a field it does not know — the failure class that broke
 * every local turn once (`max_completion_tokens`) — so it goes to `api.openai.com` and nowhere
 * else. EXACT hostname, port-insensitive, as the Anthropic caching gate is.
 */
function acceptsStreamOptions(baseUrl: string): boolean {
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
  const usageOnRequest = acceptsStreamOptions(baseUrl);
  // What the limit classifier may read of a provider message: this key replaced, JWT shapes
  // replaced, capped. Only a number ever comes out of it (`chatCompletionsLimit`).
  const scrub = (text: string): string =>
    redactThenCap(text, (raw) => (options.apiKey === '' ? raw : raw.split(options.apiKey).join('***')));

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
        return isAbortError(err) || signal?.aborted === true ? cancelledResult() : networkErrorResult(err);
      }
      if (!response.ok) {
        const body = await safeText(response);
        // The result is today's, whole; the classifier adds a kind and a number and nothing else.
        return withLimit(httpErrorResult(response.status, body), chatCompletionsLimit(response.status, body, scrub));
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
      // `length` with tool calls: the output cap cut the reply. Only the LAST call can have been
      // cut, and it was unless its arguments are one whole JSON object (a complete object cannot
      // be continued; empty or unparseable arguments were cut short). It stays listed, as it
      // always was — `completeCalls` is what keeps it from running.
      let truncated: Truncation | undefined;
      if (finishReason === 'length' && calls.length > 0) {
        const last = calls[calls.length - 1];
        const cut = last !== undefined && (last.args === '' || tryParseJsonRecord(last.args) === null) ? last : undefined;
        truncated = {
          kind: 'output',
          completeCalls: cut !== undefined ? calls.length - 1 : calls.length,
          ...(cut !== undefined ? { cutCall: { id: cut.id, name: cut.name } } : {}),
        };
      }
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

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}
