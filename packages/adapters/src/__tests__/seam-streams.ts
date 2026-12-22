// Stream builders for the limit / usage / cut-call / cache seams (TASK-20261221-proven-updates S9).
//
// TRANSCRIBED from documentation, never recorded — no key and no network call made these (C1).
// - Anthropic event sequence (`message_start` → `content_block_*` → `message_delta` → `message_stop`)
//   and `input_json_delta`: the Messages streaming reference, as the sibling fixtures in
//   `fixtures/anthropic/PROVENANCE.md` cite it.
// - `stop_reason: "max_tokens"` and `"model_context_window_exceeded"`:
//   platform.claude.com/docs/en/build-with-claude/handling-stop-reasons (read 2026-12-21) —
//   "Claude stopped because it reached the model's context window limit." / "Treat the response
//   as truncated."
// - `usage.input_tokens` / `cache_creation_input_tokens` / `cache_read_input_tokens`:
//   platform.claude.com/docs/en/build-with-claude/prompt-caching (read 2026-12-21) —
//   "total_input_tokens = cache_read_input_tokens + cache_creation_input_tokens + input_tokens".
// - Chat Completions chunks and the usage-only final chunk under `stream_options.include_usage`
//   ("the `choices` field will always be an empty array"): the Chat Completions API reference
//   (developers.openai.com/api/reference/resources/chat, read 2026-12-21).
// What a reply cut INSIDE a tool call looks like on the wire (a closed block whose JSON does not
// parse) is the shape the key-models task probed on this branch (task file, binding item 2).

import { block } from './helpers.js';

const json = (value: unknown): string => JSON.stringify(value);

/** Anthropic Messages stream parts. */
export const claude = {
  start(usage?: Record<string, number>, model = 'claude-sonnet-5'): string {
    return block('message_start', json({ type: 'message_start', message: { id: 'msg_t', model, ...(usage ? { usage } : {}) } }));
  },
  text(index: number, text: string): string {
    return (
      block('content_block_start', json({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } })) +
      block('content_block_delta', json({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })) +
      block('content_block_stop', json({ type: 'content_block_stop', index }))
    );
  },
  /** A `tool_use` block whose input arrives as `chunks`; `closed: false` leaves out `content_block_stop`. */
  toolUse(index: number, id: string, name: string, chunks: string[], closed = true): string {
    return (
      block('content_block_start', json({ type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } })) +
      chunks
        .map((partial) => block('content_block_delta', json({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: partial } })))
        .join('') +
      (closed ? block('content_block_stop', json({ type: 'content_block_stop', index })) : '')
    );
  },
  thinking(index: number, thinking: string, signature: string): string {
    return (
      block('content_block_start', json({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } })) +
      block('content_block_delta', json({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking } })) +
      block('content_block_delta', json({ type: 'content_block_delta', index, delta: { type: 'signature_delta', signature } })) +
      block('content_block_stop', json({ type: 'content_block_stop', index }))
    );
  },
  end(stopReason: string, outputTokens?: number): string {
    return (
      block('message_delta', json({ type: 'message_delta', delta: { stop_reason: stopReason }, ...(outputTokens !== undefined ? { usage: { output_tokens: outputTokens } } : {}) })) +
      block('message_stop', json({ type: 'message_stop' }))
    );
  },
};

/** Chat Completions stream parts. */
export const chat = {
  text(content: string): string {
    return block(null, json({ choices: [{ delta: { content } }] }));
  },
  /** One tool call's opening chunk (id + name) followed by its argument chunks. */
  call(index: number, id: string, name: string, chunks: string[]): string {
    return (
      block(null, json({ choices: [{ delta: { tool_calls: [{ index, id, type: 'function', function: { name, arguments: '' } }] } }] })) +
      chunks.map((args) => block(null, json({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: args } }] } }] }))).join('')
    );
  },
  finish(reason: string): string {
    return block(null, json({ choices: [{ delta: {}, finish_reason: reason }] }));
  },
  /** The usage-only chunk `include_usage` adds before `[DONE]`: `choices` is empty. */
  usage(usage: Record<string, unknown>): string {
    return block(null, json({ choices: [], usage }));
  },
  done: 'data: [DONE]\n\n',
};

export function jsonError(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : json(body), { status, headers: { 'content-type': 'application/json' } });
}
