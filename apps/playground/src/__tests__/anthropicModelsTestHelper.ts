// anthropicModelsTestHelper.ts — the shared fakes for the Claude-key suites
// (TASK-20261221-claude-key-models, slice 3): a made-up key, an account's model list shaped as
// `GET /v1/models` answers it (plan F1/F2 — TRANSCRIBED from the docs, like the adapters' fixtures;
// no key ever reached an agent), and a switchable fake fetch behind the platform seam so a test
// decides per call what "Anthropic" answers. No network, no real key.

import { ANTHROPIC_DEFAULT_MODEL } from '@snugprotocol/adapters';

/** A made-up key in Anthropic's shape, assembled so no scanner reads it as a real one. */
export const FAKE_KEY = ['sk', 'ant', 'api03', 'FAKE-claude-key-models-slice3-0123456789-abcdefghij'].join('-');
export const OTHER_FAKE_KEY = ['sk', 'ant', 'api03', 'OTHER-claude-key-models-slice3-9876543210-zyxwvutsrq'].join('-');

const leaf = (supported: boolean): { supported: boolean } => ({ supported });

const LEVEL_KEYS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

/** One entry of a models page: `levels` are the effort levels marked supported, `adaptive` the thinking type. */
export function rawModel(id: string, displayName: string, levels: readonly string[], adaptive: boolean, maxTokens = 64_000): Record<string, unknown> {
  return {
    type: 'model',
    id,
    display_name: displayName,
    created_at: '2026-01-01T00:00:00Z',
    max_input_tokens: 1_000_000,
    max_tokens: maxTokens,
    capabilities: {
      thinking: { supported: adaptive, types: { adaptive: leaf(adaptive), enabled: leaf(false) } },
      effort: { supported: levels.length > 0, ...Object.fromEntries(LEVEL_KEYS.map((key) => [key, leaf(levels.includes(key))])) },
    },
  };
}

export const OPUS = 'claude-opus-5-5';
export const SONNET = ANTHROPIC_DEFAULT_MODEL;
export const HAIKU = 'claude-haiku-4-5';

/** The account's list in the API's order (newest first): all five levels; three levels; no level axis at all. */
export const ACCOUNT_MODELS: readonly Record<string, unknown>[] = [
  rawModel(OPUS, 'Claude Opus 5.5', ['low', 'medium', 'high', 'xhigh', 'max'], true, 128_000),
  rawModel(SONNET, 'Claude Sonnet 5', ['low', 'medium', 'high'], true, 64_000),
  rawModel(HAIKU, 'Claude Haiku 4.5', [], false, 32_000),
];

/** An account that does not offer the catalogue's default model at all. */
export const ACCOUNT_WITHOUT_DEFAULT: readonly Record<string, unknown>[] = [
  rawModel(OPUS, 'Claude Opus 5.5', ['low', 'medium', 'high', 'xhigh', 'max'], true, 128_000),
  rawModel(HAIKU, 'Claude Haiku 4.5', [], false, 32_000),
];

export function modelsPage(data: readonly unknown[]): Response {
  return new Response(JSON.stringify({ data, has_more: false, first_id: null, last_id: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** A minimal, well-formed Messages stream: one text block, `end_turn`. */
export function messageStream(text = '{"message":"ok"}'): Response {
  const sse = [
    'event: message_start',
    'data: {"type":"message_start","message":{"model":"as-sent","usage":{"input_tokens":1,"output_tokens":0}}}',
    '',
    'event: content_block_start',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
    '',
    'event: content_block_delta',
    `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })}`,
    '',
    'event: content_block_stop',
    'data: {"type":"content_block_stop","index":0}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
  ].join('\n');
  return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

export interface FakeAnthropic {
  /** Every request the page made, in order. */
  readonly calls: FetchCall[];
  /** What the models endpoint answers — replace per test. */
  models: (call: FetchCall) => Promise<Response> | Response;
  /** What the Messages endpoint answers — replace per test. */
  messages: (call: FetchCall) => Promise<Response> | Response;
  /** The platform's `fetchImpl`. */
  readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  readonly modelCalls: () => FetchCall[];
  readonly messageCalls: () => FetchCall[];
  /** The JSON body of the n-th Messages POST. */
  readonly body: (index?: number) => Record<string, unknown>;
  reset(): void;
}

export const isModelsUrl = (url: string): boolean => new URL(url).pathname === '/v1/models';

export function fakeAnthropic(): FakeAnthropic {
  const calls: FetchCall[] = [];
  const fake: FakeAnthropic = {
    calls,
    models: () => modelsPage(ACCOUNT_MODELS),
    messages: () => messageStream(),
    fetchImpl: async (input, init) => {
      const call: FetchCall = { url: String(input), init };
      calls.push(call);
      return isModelsUrl(call.url) ? fake.models(call) : fake.messages(call);
    },
    modelCalls: () => calls.filter((call) => isModelsUrl(call.url)),
    messageCalls: () => calls.filter((call) => !isModelsUrl(call.url)),
    body: (index = 0) => {
      const call = calls.filter((entry) => !isModelsUrl(entry.url))[index];
      if (call === undefined || typeof call.init?.body !== 'string') throw new Error(`no Messages POST at index ${index}`);
      return JSON.parse(call.init.body) as Record<string, unknown>;
    },
    reset() {
      calls.length = 0;
      fake.models = () => modelsPage(ACCOUNT_MODELS);
      fake.messages = () => messageStream();
    },
  };
  return fake;
}

/** A promise a test settles by hand — "Anthropic has not answered yet". */
export function deferredResponse(): { promise: Promise<Response>; resolve: (response: Response) => void; reject: (error: unknown) => void } {
  let resolve!: (response: Response) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export const header = (call: FetchCall | undefined, name: string): string | undefined => {
  const headers = call?.init?.headers;
  if (headers === undefined) return undefined;
  return new Headers(headers as HeadersInit).get(name) ?? undefined;
};

/** Macrotask turn: lets the user-db write-throughs and every chained promise land. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * For a suite whose subject is NOT the model list but whose sends reach the key option: an attended
 * key turn asks Anthropic for the account's models (the list's fourth trigger), and with no platform
 * fetch that request would leave the test process for the real `api.anthropic.com`. This answers
 * exactly that request "unavailable" — the turn then goes on without a list, as it does offline —
 * and passes every other request through untouched. Returns the undo.
 */
export function answerModelListUnavailable(): () => void {
  const real = globalThis.fetch;
  const guarded = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (/^https:\/\/api\.anthropic\.com\/v1\/models(\?|$)/.test(url)) return Promise.resolve(new Response('{}', { status: 503 }));
    return real(input, init);
  }) as typeof fetch;
  globalThis.fetch = guarded;
  return () => {
    if (globalThis.fetch === guarded) globalThis.fetch = real;
  };
}
