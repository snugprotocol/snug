/**
 * TASK-20261221-proven-updates S9 (AC18, adapter half) — `AdapterError.limit`.
 *
 * A provider's own "too large" answer is classified per adapter into
 * `limit: { kind: 'context' | 'output', max? }`; `max` only when the provider names a number.
 * Code, message and `retryable` are exactly what they were: an unclassified error is today's
 * result, key for key.
 *
 * C1: the classifier reads structured fields (status, `error.type`, `error.code`, a numeric
 * field) or text that has ALREADY been through the adapter's scrub. It adds a kind and a
 * number and nothing else — no provider text reaches a message through it — and the
 * 401/403 rule (no provider prose at all) is untouched.
 *
 * Where each body comes from (read 2026-12-21 unless said otherwise):
 * - Anthropic body shape `{type:"error", error:{type, message}, request_id}` and 413
 *   `request_too_large` ("Request exceeds the maximum allowed number of bytes"):
 *   platform.claude.com/docs/en/api/errors.
 * - Anthropic 400 `invalid_request_error` ("prompt is too long") for input over the window:
 *   platform.claude.com/docs/en/build-with-claude/context-windows. The page gives only those
 *   four words; the `: N tokens > M maximum` tail, the `input length and max_tokens exceed
 *   context limit` form and the `max_tokens: N > M` form are NOT documented — they are the
 *   shapes commonly seen, transcribed here as ASSUMPTIONS (slice journal). A message that
 *   does not match is unclassified.
 * - OpenAI: the docs say to "Check `error.code` for the reason" (developers.openai.com/api/docs/
 *   guides/error-codes) but list no context-overflow code and show no body; the
 *   `context_length_exceeded` code, its message and the `max_tokens is too large` message are
 *   ASSUMPTIONS, as is llama.cpp's `exceed_context_size_error` (not in its server README).
 */

import { describe, expect, it } from 'vitest';

import { anthropicAdapter } from '../anthropic.js';
import type { BearerSource } from '../bearer-source.js';
import { localAdapter } from '../local.js';
import { openaiAdapter } from '../openai.js';
import { openaiResponsesAdapter } from '../openai-responses.js';
import { block, fakeFetch, streamOf } from './helpers.js';
import { jsonError } from './seam-streams.js';

const hi = { system: 'S', messages: [{ role: 'user' as const, content: 'hi' }] };
const FAKE_KEY = 'sk-ant-api03-FAKEfakeFAKEfakeFAKEfake0000';

const claudeError = (type: string, message: string) => ({ type: 'error', error: { type, message }, request_id: 'req_transcribed' });

async function claude(status: number, body: unknown) {
  const { fetchImpl } = fakeFetch(() => jsonError(status, body));
  return anthropicAdapter({ apiKey: FAKE_KEY, fetch: fetchImpl }).complete(hi);
}

describe('anthropic', () => {
  it('prompt too long, with the numbers → context, max = the stated maximum', async () => {
    const result = await claude(400, claudeError('invalid_request_error', 'prompt is too long: 208310 tokens > 200000 maximum'));
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: 'HTTP 400: prompt is too long: 208310 tokens > 200000 maximum',
      retryable: false,
      limit: { kind: 'context', max: 200_000 },
    });
  });

  it('prompt too long, as documented (no number) → context, no max', async () => {
    const result = await claude(400, claudeError('invalid_request_error', 'prompt is too long'));
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 400: prompt is too long', retryable: false, limit: { kind: 'context' } });
  });

  it('input plus max_tokens over the window (earlier models) → context, max = the window', async () => {
    const message = 'input length and `max_tokens` exceed context limit: 188240 + 21333 > 200000, decrease input length or `max_tokens` and try again';
    const result = await claude(400, claudeError('invalid_request_error', message));
    expect(result).toMatchObject({ ok: false, code: 'HOST_ERROR', message: `HTTP 400: ${message}`, limit: { kind: 'context', max: 200_000 } });
  });

  it('max_tokens over the model’s output limit → output, max = the model’s limit', async () => {
    const message = 'max_tokens: 200000 > 128000, which is the maximum allowed number of output tokens for claude-sonnet-5';
    const result = await claude(400, claudeError('invalid_request_error', message));
    expect(result).toMatchObject({ ok: false, message: `HTTP 400: ${message}`, retryable: false, limit: { kind: 'output', max: 128_000 } });
  });

  it('413 request_too_large → context (its limit is bytes, so no max); a 413 that does not say so is not classified', async () => {
    const result = await claude(413, claudeError('request_too_large', 'Request exceeds the maximum allowed number of bytes'));
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: 'HTTP 413: Request exceeds the maximum allowed number of bytes',
      retryable: false,
      limit: { kind: 'context' },
    });
    // The documented `error.type` decides with the status: a proxy's own 413 is today's result.
    expect(await claude(413, '<html>too large</html>')).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 413', retryable: false });
    expect(await claude(413, claudeError('invalid_request_error', 'nope'))).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 413: nope', retryable: false });
    expect(await claude(400, claudeError('request_too_large', 'nope'))).not.toHaveProperty('limit');
  });

  it.each([
    ['another 400', 400, 'messages: roles must alternate between "user" and "assistant"'],
    ['a mention that is not the error', 400, 'tools.0.description: the prompt is too long to summarise here'],
    ['the right words under the wrong status', 500, 'prompt is too long: 208310 tokens > 200000 maximum'],
    ['the right words on a 429', 429, 'max_tokens: 200000 > 128000, which is the maximum allowed number of output tokens for x'],
  ])('UNCLASSIFIED stays exactly today’s result: %s', async (_label, status, message) => {
    const result = await claude(status, claudeError('invalid_request_error', message));
    expect(result).not.toHaveProperty('limit');
    expect(Object.keys(result)).toEqual(['ok', 'code', 'message', 'retryable']);
    expect(result).toMatchObject({ ok: false, code: 'HOST_ERROR', retryable: status === 429 || status >= 500 });
  });

  it('a number too long to be a token count still names the limit, without a max', async () => {
    const result = await claude(400, claudeError('invalid_request_error', 'prompt is too long: 1 tokens > 99999999999999999999 maximum'));
    expect(result).toMatchObject({ limit: { kind: 'context' } });
    expect((result as { limit?: { max?: number } }).limit).not.toHaveProperty('max');
  });

  it('C1: 401 and 403 keep their fixed sentences and are never classified, whatever the body says', async () => {
    for (const status of [401, 403]) {
      const result = await claude(status, claudeError('invalid_request_error', 'prompt is too long: 208310 tokens > 200000 maximum'));
      expect(result).not.toHaveProperty('limit');
      expect(JSON.stringify(result)).not.toContain('too long');
      expect(result).toMatchObject({ ok: false, code: status === 401 ? 'ANTHROPIC_KEY_REJECTED' : 'ANTHROPIC_KEY_NOT_PERMITTED' });
    }
  });

  it('C1: a message the scrub withholds (it echoes part of the key) is not read by the classifier either', async () => {
    const echo = FAKE_KEY.slice(10, 22);
    const result = await claude(400, claudeError('invalid_request_error', `prompt is too long: 208310 tokens > 200000 maximum (key ${echo})`));
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 400', retryable: false });
    expect(JSON.stringify(result)).not.toContain(echo);
  });
});

const openaiError = (message: string, code: string | null, extra: Record<string, unknown> = {}) => ({
  error: { message, type: 'invalid_request_error', param: null, code, ...extra },
});
const CONTEXT_MESSAGE =
  "This model's maximum context length is 128000 tokens. However, your messages resulted in 130532 tokens. Please reduce the length of the messages.";

async function chatError(status: number, body: unknown, local = false) {
  const { fetchImpl } = fakeFetch(() => jsonError(status, body));
  const adapter = local ? localAdapter({ fetch: fetchImpl }) : openaiAdapter({ apiKey: 'sk-openai-fake', fetch: fetchImpl });
  return adapter.complete(hi);
}

describe('chat completions (OpenAI and OpenAI-compatible)', () => {
  it('code context_length_exceeded → context, max from the message when it names one; the message is today’s', async () => {
    const body = openaiError(CONTEXT_MESSAGE, 'context_length_exceeded', { param: 'messages' });
    const result = await chatError(400, body);
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: `HTTP 400: ${JSON.stringify(body).slice(0, 200)}`,
      retryable: false,
      limit: { kind: 'context', max: 128_000 },
    });
  });

  it('the code alone is enough; with no number there is no max', async () => {
    const result = await chatError(400, openaiError('Your input exceeds the context window of this model.', 'context_length_exceeded'));
    expect(result).toMatchObject({ limit: { kind: 'context' } });
    expect((result as { limit?: object }).limit).toEqual({ kind: 'context' });
  });

  it('the message alone (servers that send no code, e.g. vLLM-style) → context', async () => {
    const result = await chatError(400, { error: { message: CONTEXT_MESSAGE, type: 'BadRequestError', code: 400 } }, true);
    expect(result).toMatchObject({ limit: { kind: 'context', max: 128_000 } });
  });

  it('llama.cpp’s exceed_context_size_error → context, max = its numeric n_ctx field', async () => {
    const body = { error: { code: 400, message: 'the request exceeds the available context size, try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: 9000, n_ctx: 8192 } };
    expect(await chatError(400, body, true)).toMatchObject({ ok: false, code: 'HOST_ERROR', limit: { kind: 'context', max: 8192 } });
    const noNumber = { error: { ...body.error, n_ctx: '8192' } };
    expect((await chatError(400, noNumber, true) as { limit?: object }).limit).toEqual({ kind: 'context' });
  });

  it.each(['max_tokens', 'max_completion_tokens'])('%s above the model’s limit → output, max = what the model supports', async (param) => {
    const message = `${param} is too large: 128000. This model supports at most 16384 completion tokens, whereas you provided 128000.`;
    const result = await chatError(400, openaiError(message, 'invalid_value', { param }));
    expect(result).toMatchObject({ ok: false, retryable: false, limit: { kind: 'output', max: 16_384 } });
  });

  it.each([
    ['another code', 400, openaiError('Invalid schema for function', 'invalid_function_parameters')],
    ['the code under a 429', 429, openaiError(CONTEXT_MESSAGE, 'context_length_exceeded')],
    ['a body that is not JSON', 400, `<html>${CONTEXT_MESSAGE}</html>`],
    ['a JSON body with no error object', 400, { message: CONTEXT_MESSAGE, code: 'context_length_exceeded' }],
  ])('UNCLASSIFIED stays exactly today’s result: %s', async (_label, status, body) => {
    const result = await chatError(status, body);
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: `HTTP ${status}: ${raw.slice(0, 200)}`, retryable: status === 429 });
  });
});

describe('responses (ChatGPT plan)', () => {
  const TOKEN = 'tok-AAAA-bearer';
  const bearer: BearerSource = {
    get: async () => ({ ok: true, token: TOKEN }),
    refresh: async () => ({ ok: true, token: TOKEN }),
    redact: (text) => text.split(TOKEN).join('***'),
  };
  const ev = (type: string, payload: Record<string, unknown>) => block(type, JSON.stringify({ type, ...payload }));
  const run = (respond: () => Response) => {
    const { fetchImpl } = fakeFetch(respond);
    return openaiResponsesAdapter({ bearer, model: 'gpt-5', fetch: fetchImpl }).complete(hi);
  };
  const WINDOW = 'Your input exceeds the context window of this model. Please adjust your input and try again.';

  it('a pre-stream 400 with code context_length_exceeded → context; the message is the redacted, capped detail as before', async () => {
    const result = await run(() => jsonError(400, openaiError(`${WINDOW} (${TOKEN})`, 'context_length_exceeded', { param: 'input' })));
    expect(result).toEqual({ ok: false, code: 'HOST_ERROR', message: `HTTP 400: ${WINDOW} (***)`, retryable: false, limit: { kind: 'context' } });
  });

  it('response.failed with that code → context, partial text kept', async () => {
    const stream =
      ev('response.output_text.delta', { output_index: 0, delta: 'Par' }) +
      ev('response.failed', { response: { status: 'failed', error: { code: 'context_length_exceeded', message: WINDOW } } });
    const result = await run(() => new Response(streamOf(stream), { status: 200 }));
    expect(result).toEqual({
      ok: false,
      code: 'HOST_ERROR',
      message: `context_length_exceeded: ${WINDOW}`,
      retryable: false,
      partialText: 'Par',
      limit: { kind: 'context' },
    });
  });

  it('an `error` event with that code → context', async () => {
    const result = await run(() => new Response(streamOf(ev('error', { code: 'context_length_exceeded', message: WINDOW, param: null })), { status: 200 }));
    expect(result).toMatchObject({ ok: false, code: 'HOST_ERROR', limit: { kind: 'context' } });
  });

  it('UNCLASSIFIED stays today’s: another failure code, and a 400 with another code', async () => {
    const failed = await run(() => new Response(streamOf(ev('response.failed', { response: { error: { code: 'server_error', message: 'boom' } } })), { status: 200 }));
    expect(failed).toEqual({ ok: false, code: 'HOST_ERROR', message: 'server_error: boom', retryable: false });
    const pre = await run(() => jsonError(400, openaiError('Unsupported parameter: max_output_tokens', 'unsupported_parameter')));
    expect(pre).toEqual({ ok: false, code: 'HOST_ERROR', message: 'HTTP 400: Unsupported parameter: max_output_tokens', retryable: false });
  });

  it('C1: 403 / 429 / 503 keep their fixed sentences and their bodies stay unread — never classified', async () => {
    for (const status of [403, 429, 503]) {
      const result = await run(() => jsonError(status, openaiError(WINDOW, 'context_length_exceeded')));
      expect(result).not.toHaveProperty('limit');
      expect(JSON.stringify(result)).not.toContain('context window');
    }
  });
});
