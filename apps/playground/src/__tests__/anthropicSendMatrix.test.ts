// anthropicSendMatrix.test.ts — TASK-20261221-claude-key-models, slice 3: ONE effort read per send
// (`state/effort.ts` `effortForSend`) and the Anthropic arm of `createTurnAdapter`, crossed over every
// seat that builds a key turn (plan §5–§7; AC3, AC5, AC6, AC7; the verifiers' notes carried to this
// slice — slice 2 findings 4 and 6).
//
// THE MATRIX: the app transport (direct, and the per-send resolution with a per-app pin), the builder,
// the connection inferrer and the scheduled agent — each asserted TWICE: on the options the Messages
// adapter was built with (a pass-through spy on `anthropicAdapter`) AND on the request body that left
// the page (the platform's fetch), because `modelInfo` for another id is dropped silently by the
// adapter — a level that reaches the options but not the wire is the bug the spy alone would miss.
//
// Pinned, each with the mutation it catches:
//   - an interactive turn carries the stored level as `output_config.effort`, with `thinking:
//     {type:"adaptive"}` only for a model that admits it, and `max_tokens` clamped to the model's own
//     ceiling; the level is read PER SEND;
//   - the SAME resolved id is `model` and `modelInfo.id`; the arm never passes `baseUrl`; the POST goes
//     to `https://api.anthropic.com/v1/messages` and nowhere else;
//   - an unattended (scheduled) step carries NO level — the tool-free step's transport and the tool
//     loop's own adapter config — yet still gets the model's ceiling (AC7);
//   - a failed list never blocks a turn and never moves it: the turn goes to the model the user chose,
//     on Anthropic, with no level; a model the account no longer lists still routes (AC5);
//   - a send while the list is loading waits (bounded) and carries the level; when the list never
//     answers, the send goes at the bound, without a level, to the same model;
//   - a send never asks for the list itself, and never in another mode;
//   - `providerContent` (a reply's opaque thinking blocks) rides only the loop that produced it: it is
//     sent back within the tool loop, absent from the turn's result, absent from the next turn's
//     history, and reduced to a one-line marker in the inspector (never a signature, never a key).
//
// Seams: `@snugprotocol/adapters` partially mocked — the classic factories are pass-through SPIES over
// the real ones; the platform is set once with a switchable fake fetch behind `fetchImpl`. The scheduled
// agent runs for real over an in-memory user db with a fake Access Service. No network, no real key.
//
// RED until `state/effort.ts`, `state/anthropicModels.ts`, the Anthropic arm and the inspector's strip exist.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { AdapterMessage, AgentTool, AgentTurnEvent, AnthropicAdapterOptions } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { buildAppRequest, type ScheduledTask } from '@snugprotocol/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@snugprotocol/adapters', async (importOriginal) => {
  const real = await importOriginal<typeof import('@snugprotocol/adapters')>();
  return {
    ...real,
    anthropicAdapter: vi.fn(real.anthropicAdapter),
    openaiAdapter: vi.fn(real.openaiAdapter),
    localAdapter: vi.fn(real.localAdapter),
    mockAdapter: vi.fn(real.mockAdapter),
    openaiResponsesAdapter: vi.fn(real.openaiResponsesAdapter),
  };
});

import * as adapters from '@snugprotocol/adapters';

import { __setAccessServiceForTests } from '../access/service.js';
import type { ArtifactSink } from '../agent/artifactSink.js';
import { createDirectBuilder } from '../agent/builder.js';
import { completeWithAdapter, liveInferenceAdapter } from '../agent/inferrerAdapter.js';
import { createAppTransport, createDirectAppTransport } from '../agent/transport.js';
import { setPlatform } from '../platform/platform.js';
import { initialLlmInspectorState, llmInspectorReduce, type LlmInspectorState } from '../run/llmInspector.js';
import { executeAppAgent } from '../schedule/appAgent.js';
import type { AppThinkStep } from '../schedule/appThink.js';
import type { StepContext } from '../schedule/engine-types.js';
import {
  ANTHROPIC_MODELS_READY_BOUND_MS,
  anthropicModelsStore,
  ensureAnthropicModels,
  refreshAnthropicModels,
  resetAnthropicModelsForTests,
} from '../state/anthropicModels.js';
import { appModelStore, appProviderStore, setAppPin } from '../state/appModel.js';
import { effortForSend } from '../state/effort.js';
import {
  anthropicEffortStore,
  byokKeyPresenceStore,
  endpointsNeedConfirmStore,
  modeStore,
  modelStore,
  providerChoiceStore,
  providerModelsStore,
  providerStore,
  setAnthropicEffort,
} from '../state/mode.js';
import { __resetNetStateForTests } from '../state/net.js';
import { webgpuStore, webllmFlagStore } from '../state/webllm.js';
import {
  FAKE_KEY,
  HAIKU,
  OPUS,
  SONNET,
  deferredResponse,
  fakeAnthropic,
  header,
  messageStream,
  modelsPage,
  ACCOUNT_MODELS,
  settle,
} from './anthropicModelsTestHelper.js';
import { installTestUserDb } from './userdbTestHelper.js';

const anthropic = fakeAnthropic();

setPlatform({
  kind: 'web',
  capabilities: { subscriptionMode: true, hubSyncOrigin: false, lanHttpPrivate: false },
  fetchImpl: anthropic.fetchImpl,
});

/** The adapters package's own transcribed thinking tool loop (slice 2) — one source for the stream's shape. */
const FIXTURES = path.resolve(__dirname, '../../../../packages/adapters/src/__tests__/fixtures/anthropic');
const sseFixture = (name: string): Response =>
  new Response(readFileSync(path.join(FIXTURES, name), 'utf8'), { status: 200, headers: { 'content-type': 'text/event-stream' } });

const NOW = '2026-12-21T09:00:00.000Z';
const OPENAI_KEY = 'sk-proj-test-openai-key-that-must-never-be-used-here-0123456789';
const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
/** The adapter's own ceiling when the model's is not known (`anthropic.ts`). */
const ADAPTER_MAX_TOKENS = 128_000;

let db: UserDb;
let appId: string;

const sink: ArtifactSink = {
  write: () => Promise.resolve({ id: 'app-x', displayName: 'unused', version: 1 }),
  ensureTargetId: () => Promise.resolve('app-x'),
};

const signal = (): AbortSignal => new AbortController().signal;
const wire = (): string => buildAppRequest({ appId, instanceId: 'inst-1', requestId: 'req-1', action: 'ask', payload: { q: 'hello' } });

const anthropicSpy = () => vi.mocked(adapters.anthropicAdapter);
/** The options of the n-th Messages adapter built. */
const built = (index = 0): AnthropicAdapterOptions => {
  const call = anthropicSpy().mock.calls[index];
  if (call === undefined) throw new Error(`no anthropicAdapter call at index ${index}`);
  return call[0];
};

/** What one seat sends: every row of the matrix drives its seat through this one shape. */
interface Seat {
  name: string;
  /** Whether a person is waiting on this turn — a scheduled step is not. */
  attended: boolean;
  send(pin?: string): Promise<unknown>;
}

function task(steps: AppThinkStep[]): ScheduledTask {
  return {
    id: 'task-1',
    title: 'morning check',
    enabled: true,
    enabledAt: NOW,
    provenance: 'user',
    steps,
    spec: { kind: 'daily', time: '08:00', tz: 'device' },
    cron: '0 8 * * *',
    missedPolicy: 'ask',
    staleAfterMs: 60_000,
    alert: 'inbox',
    appVersions: {},
    createdAt: NOW,
    updatedAt: NOW,
    consecutiveFailures: 0,
    unseenResults: 0,
  };
}

function stepContext(step: AppThinkStep): StepContext {
  return {
    task: task([step]),
    run: { id: 'run-7', taskId: 'task-1', dueAt: NOW, trigger: 'due' },
    db,
    signal: signal(),
    now: () => new Date(NOW),
    spent: () => ({ ai: 0, net: 0 }),
  };
}

/** A per-app pin (the BYOK family) or none — set before the seat sends. */
function pinTo(model: string | undefined): void {
  setAppPin(appId, model === undefined ? undefined : { provider: 'anthropic', model });
}

const SEATS: readonly Seat[] = [
  {
    name: 'the app transport (direct)',
    attended: true,
    send: (pin) =>
      createDirectAppTransport({ mode: 'byok', provider: 'anthropic', appId, ...(pin !== undefined ? { model: pin } : {}), needsConfirm: () => false }).send(wire(), {
        signal: signal(),
      }),
  },
  {
    name: 'the app transport (resolved per send, the pin from the app’s rows)',
    attended: true,
    send: (pin) => {
      pinTo(pin);
      return createAppTransport('byok', 'anthropic', { appId }).send(wire(), { signal: signal() });
    },
  },
  {
    name: 'the builder',
    attended: true,
    send: (pin) => {
      pinTo(pin);
      return createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, appId, needsConfirm: () => false }).send({ message: 'make me a tracker', tools: [] }, {}, signal());
    },
  },
  {
    name: 'the connection inferrer',
    attended: true,
    send: async (pin) => {
      pinTo(pin);
      const live = await liveInferenceAdapter(appId);
      if (!live.ok) throw new Error('the inferrer found no live adapter');
      return completeWithAdapter(live.adapter, 'infer the connection')('<provider_docs>docs</provider_docs>', { signal: signal() });
    },
  },
  {
    name: 'the scheduled step without tools (the app transport, unattended)',
    attended: false,
    send: (pin) => {
      pinTo(pin);
      return createAppTransport('byok', 'anthropic', { appId, unattended: true }).send(wire(), { signal: signal() });
    },
  },
  {
    name: 'the scheduled agent (the tool loop)',
    attended: false,
    send: async (pin) => {
      pinTo(pin);
      const step: AppThinkStep = { kind: 'app-think', appId, prompt: 'what changed this week?', context: { maxRows: 50 }, tools: true };
      const outcome = await executeAppAgent(step, stepContext(step));
      if (outcome.status !== 'ok') throw new Error(`the scheduled agent did not run: ${outcome.status} — ${outcome.summary}`);
      return outcome;
    },
  },
];

beforeEach(async () => {
  resetAnthropicModelsForTests();
  anthropic.reset();
  __resetNetStateForTests();
  db = await installTestUserDb();
  appId = db.installApp({ displayName: 'Ledger', description: 'Ledger keeps notes', html: '<html>v1</html>' }).appId;
  db.setSecret('byok:anthropic', FAKE_KEY);
  db.setSecret('byok:openai', OPENAI_KEY);
  byokKeyPresenceStore.set({ anthropic: true, openai: true });
  modeStore.set('byok');
  providerStore.set('anthropic');
  providerChoiceStore.set(undefined);
  providerModelsStore.set({});
  modelStore.set(undefined);
  anthropicEffortStore.set(undefined);
  endpointsNeedConfirmStore.set(false);
  appModelStore.set({});
  appProviderStore.set({});
  webllmFlagStore.set(false);
  webgpuStore.set('unknown');
  __setAccessServiceForTests({
    materialise: () => Promise.resolve({ tables: [], skipped: [], readOnlyTables: [] }),
    recordRead: () => Promise.resolve({ recorded: [], refused: [] }),
  } as never);
  for (const factory of [adapters.anthropicAdapter, adapters.openaiAdapter, adapters.localAdapter, adapters.mockAdapter, adapters.openaiResponsesAdapter]) {
    vi.mocked(factory).mockClear();
  }
});

afterEach(async () => {
  // Real timers FIRST: a row that failed under fake ones must not leave this hook waiting on a clock nobody advances.
  vi.useRealTimers();
  await settle();
  __setAccessServiceForTests();
  resetAnthropicModelsForTests();
  modeStore.set('byok');
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
});

/** The account's list, fetched as a picker's first render would. */
async function listReady(): Promise<void> {
  await ensureAnthropicModels();
  expect(anthropicModelsStore.get().status).toBe('ready');
}

/** Every turn in this file goes to Anthropic's Messages endpoint with the key in its header — and nowhere else. */
function expectOnlyAnthropic(): void {
  for (const call of anthropic.messageCalls()) {
    expect(call.url).toBe(MESSAGES_URL);
    expect(header(call, 'x-api-key')).toBe(FAKE_KEY);
  }
  expect(anthropic.calls.every((call) => new URL(call.url).origin === 'https://api.anthropic.com')).toBe(true);
  expect(vi.mocked(adapters.openaiAdapter)).not.toHaveBeenCalled();
  expect(vi.mocked(adapters.openaiResponsesAdapter)).not.toHaveBeenCalled();
  expect(vi.mocked(adapters.localAdapter)).not.toHaveBeenCalled();
  expect(vi.mocked(adapters.mockAdapter)).not.toHaveBeenCalled();
  for (const [options] of anthropicSpy().mock.calls) {
    expect('baseUrl' in options, 'the page’s arm never passes baseUrl').toBe(false);
    expect(options.apiKey).toBe(FAKE_KEY);
    if (options.modelInfo !== undefined) expect(options.modelInfo.id, 'modelInfo describes the model sent').toBe(options.model);
  }
}

// ---------------------------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------------------------

describe.each(SEATS)('$name', (seat) => {
  it('the default model with a stored level: the level reaches the wire only for a turn someone is waiting on; the ceiling always does', async () => {
    await listReady();
    setAnthropicEffort('high');
    await seat.send();
    expect(anthropicSpy()).toHaveBeenCalledTimes(1);
    expect(built()).toMatchObject({ apiKey: FAKE_KEY, model: SONNET, modelInfo: { id: SONNET, maxTokens: 64_000 } });
    expect(anthropic.messageCalls()).toHaveLength(1);
    const body = anthropic.body();
    expect(body.model).toBe(SONNET);
    expect(body.max_tokens).toBe(64_000);
    if (seat.attended) {
      expect(built().effort).toBe('high');
      expect(body.output_config).toEqual({ effort: 'high' });
      expect(body.thinking).toEqual({ type: 'adaptive' });
    } else {
      expect('effort' in built(), 'an unattended step is built without a level').toBe(false);
      expect('output_config' in body).toBe(false);
      expect('thinking' in body).toBe(false);
    }
    expectOnlyAnthropic();
  });

  it('a pinned model with all five levels: the stored top level goes only to an attended turn', async () => {
    await listReady();
    setAnthropicEffort('max');
    await seat.send(OPUS);
    const body = anthropic.body();
    expect(built()).toMatchObject({ model: OPUS, modelInfo: { id: OPUS } });
    expect(body.model).toBe(OPUS);
    expect(body.output_config).toEqual(seat.attended ? { effort: 'max' } : undefined);
    expect(body.thinking).toEqual(seat.attended ? { type: 'adaptive' } : undefined);
    expectOnlyAnthropic();
  });

  it('a model with no level axis is sent NO level and no thinking field, attended or not — and its lower ceiling', async () => {
    await listReady();
    setAnthropicEffort('high');
    await seat.send(HAIKU);
    const body = anthropic.body();
    expect(body.model).toBe(HAIKU);
    expect('output_config' in body).toBe(false);
    expect('thinking' in body).toBe(false);
    expect(body.max_tokens).toBe(32_000);
    expect('effort' in built()).toBe(false);
    for (const never of ['budget_tokens', 'temperature', 'top_p', 'top_k', 'tool_choice']) expect(never in body, never).toBe(false);
    expectOnlyAnthropic();
  });

  it('a model the account no longer lists still routes, as chosen, with nothing it might reject', async () => {
    await listReady();
    setAnthropicEffort('high');
    await seat.send('claude-retired-1');
    const body = anthropic.body();
    expect(built().model).toBe('claude-retired-1');
    expect(built().modelInfo).toBeUndefined();
    expect(body.model).toBe('claude-retired-1');
    expect('output_config' in body).toBe(false);
    expect('thinking' in body).toBe(false);
    expectOnlyAnthropic();
  });

  it('a failed list never blocks the turn and never moves it: same vendor, the model chosen, no level', async () => {
    anthropic.models = () => new Response('{}', { status: 500 });
    await ensureAnthropicModels();
    expect(anthropicModelsStore.get().status).toBe('failed');
    setAnthropicEffort('high');
    providerModelsStore.set({ anthropic: OPUS });
    const result = await seat.send();
    expect(result).toBeDefined();
    expect(anthropic.modelCalls(), 'the send did not ask for the list again').toHaveLength(1);
    expect(anthropic.messageCalls()).toHaveLength(1);
    const body = anthropic.body();
    expect(body.model).toBe(OPUS);
    expect('output_config' in body).toBe(false);
    expect(body.max_tokens).toBe(ADAPTER_MAX_TOKENS);
    expectOnlyAnthropic();
  });

  it('a send never asks Anthropic for the list itself: on a page that never rendered a picker it goes at once, with today’s request', async () => {
    setAnthropicEffort('high');
    await seat.send();
    expect(anthropic.modelCalls()).toHaveLength(0);
    expect(anthropic.messageCalls()).toHaveLength(1);
    const body = anthropic.body();
    expect(body.model).toBe(SONNET);
    expect('output_config' in body).toBe(false);
    expect('thinking' in body).toBe(false);
    expectOnlyAnthropic();
  });

  it('a send while the list is loading WAITS for it — the level (attended) and the ceiling ride the first send', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    void ensureAnthropicModels();
    await settle();
    expect(anthropicModelsStore.get().status).toBe('loading');
    setAnthropicEffort('medium');
    const sent = seat.send();
    await settle();
    await settle();
    expect(anthropic.messageCalls(), 'nothing is sent while the list is out').toHaveLength(0);
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await sent;
    const body = anthropic.body();
    expect(body.max_tokens).toBe(64_000);
    expect(body.output_config).toEqual(seat.attended ? { effort: 'medium' } : undefined);
    expect(built().modelInfo?.id).toBe(SONNET);
    expectOnlyAnthropic();
  });
});

describe('the bounded wait — a list that never answers does not hold a turn for ever', () => {
  it.each(SEATS)('$name: goes at the bound, to the model chosen, without a level', async (seat) => {
    anthropic.models = () => new Promise<Response>(() => undefined);
    void ensureAnthropicModels();
    await settle();
    setAnthropicEffort('high');
    await settle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const sent = seat.send(OPUS);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_READY_BOUND_MS - 1);
    expect(anthropic.messageCalls()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(50);
    vi.useRealTimers();
    await sent;
    expect(anthropic.messageCalls()).toHaveLength(1);
    const body = anthropic.body();
    expect(body.model).toBe(OPUS);
    expect('output_config' in body).toBe(false);
    expectOnlyAnthropic();
  });
});

describe('the level is read per send', () => {
  it('a level changed between two sends of ONE transport reaches the second; cleared → nothing sent', async () => {
    await listReady();
    const transport = createAppTransport('byok', 'anthropic', { appId });
    await transport.send(wire(), { signal: signal() });
    setAnthropicEffort('low');
    await transport.send(wire(), { signal: signal() });
    setAnthropicEffort('high');
    await transport.send(wire(), { signal: signal() });
    setAnthropicEffort(undefined);
    await transport.send(wire(), { signal: signal() });
    expect([0, 1, 2, 3].map((index) => (anthropic.body(index).output_config as { effort?: string } | undefined)?.effort)).toEqual([undefined, 'low', 'high', undefined]);
  });

  it('a level the new model does not offer stops being sent the moment the model changes', async () => {
    await listReady();
    setAnthropicEffort('xhigh');
    providerModelsStore.set({ anthropic: OPUS });
    const transport = createAppTransport('byok', 'anthropic', { appId });
    await transport.send(wire(), { signal: signal() });
    providerModelsStore.set({ anthropic: SONNET });
    await transport.send(wire(), { signal: signal() });
    expect(anthropic.body(0).output_config).toEqual({ effort: 'xhigh' });
    expect('output_config' in anthropic.body(1)).toBe(false);
  });
});

describe('effortForSend — the one read, by route', () => {
  it('only a key turn on Anthropic reads the Anthropic level; every other route reads none of it', async () => {
    await listReady();
    setAnthropicEffort('high');
    expect(await effortForSend({ mode: 'byok', provider: 'anthropic' }, undefined, false)).toBe('high');
    expect(await effortForSend({ mode: 'byok', provider: 'anthropic' }, undefined, true)).toBeUndefined();
    expect(await effortForSend({ mode: 'byok', provider: 'openai' }, undefined, false)).toBeUndefined();
    expect(await effortForSend({ mode: 'byok', provider: 'mock' }, undefined, false)).toBeUndefined();
    for (const mode of ['local', 'webllm', 'host', 'chatgpt'] as const) {
      expect(await effortForSend({ mode, provider: 'anthropic' }, SONNET, false), mode).toBeUndefined();
    }
  });

  it('an OpenAI key turn is untouched: no level, no model info, the OpenAI adapter — and no list is asked for', async () => {
    providerStore.set('openai');
    anthropic.messages = () => new Response('{"error":{"message":"not under test"}}', { status: 400 });
    setAnthropicEffort('high');
    await createDirectAppTransport({ mode: 'byok', provider: 'openai', appId, needsConfirm: () => false }).send(wire(), { signal: signal() });
    expect(vi.mocked(adapters.openaiAdapter)).toHaveBeenCalledTimes(1);
    const options = vi.mocked(adapters.openaiAdapter).mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(Object.keys(options).sort()).toEqual(['apiKey', 'fetch']);
    expect(anthropicSpy()).not.toHaveBeenCalled();
    expect(anthropic.modelCalls()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
// providerContent: only inside the loop that produced it (slice 2, finding 4)
// ---------------------------------------------------------------------------------------------

describe('a reply’s thinking blocks ride the tool loop and nothing else', () => {
  const tool: AgentTool = {
    def: { name: 'snug_app_builder', description: 'consult the knowledge base', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
    run: () => 'the template section',
  };

  async function toolTurn(): Promise<{ result: unknown; events: AgentTurnEvent[] }> {
    const legs = [sseFixture('thinking-tool-leg1.sse'), sseFixture('thinking-tool-leg2.sse')];
    anthropic.messages = () => legs.shift() ?? messageStream('a later turn');
    const events: AgentTurnEvent[] = [];
    const builder = createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, appId, needsConfirm: () => false });
    const result = await builder.send({ message: 'make me a habit tracker', tools: [tool] }, { onLlmEvent: (event) => events.push(event) }, signal());
    return { result, events };
  }

  const blockTypes = (body: Record<string, unknown>): string[] =>
    (body.messages as Array<{ role: string; content: unknown }>).flatMap((message) =>
      Array.isArray(message.content) ? (message.content as Array<{ type: string }>).map((block) => `${message.role}:${block.type}`) : [`${message.role}:string`],
    );

  it('within the loop the blocks go back whole and in order — the control that the fixture really carries them', async () => {
    await listReady();
    const { result } = await toolTurn();
    expect(result).toMatchObject({ ok: true });
    expect(anthropic.messageCalls()).toHaveLength(2);
    expect(blockTypes(anthropic.body(1))).toEqual([
      'user:string',
      'assistant:thinking',
      'assistant:redacted_thinking',
      'assistant:text',
      'assistant:tool_use',
      'user:tool_result',
    ]);
    expect(JSON.stringify(anthropic.body(1))).toContain('TRANSCRIBED-illustrative-signature-0001');
  });

  it('the turn’s result carries text only — nothing a thread, an export or a pin could persist', async () => {
    await listReady();
    const { result } = await toolTurn();
    expect(Object.keys(result as object).sort()).toEqual(['ok', 'text']);
    expect(JSON.stringify(result)).not.toContain('signature');
    expect(JSON.stringify(result)).not.toContain('providerContent');
  });

  it('the next turn replays the history as text: no thinking block, no signature — and so nothing rides to another model', async () => {
    await listReady();
    const { result } = await toolTurn();
    const text = (result as { text: string }).text;
    setAppPin(appId, { provider: 'anthropic', model: OPUS });
    const builder = createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, appId, needsConfirm: () => false });
    await builder.send(
      {
        message: 'now make it blue',
        history: [
          { role: 'user', content: 'make me a habit tracker' },
          { role: 'assistant', content: text },
        ],
        tools: [tool],
      },
      {},
      signal(),
    );
    const next = anthropic.body(2);
    expect(next.model).toBe(OPUS);
    expect(blockTypes(next).some((type) => type.includes('thinking'))).toBe(false);
    expect(JSON.stringify(next)).not.toContain('TRANSCRIBED-illustrative');
    expect(JSON.stringify(next.messages)).not.toContain('signature');
  });

  it('the inspector shows the conversation as sent with the blocks reduced to a one-line marker — never a signature, never the key', async () => {
    await listReady();
    const { events } = await toolTurn();
    // The event itself (the adapters' observation) does carry the blocks: the strip is the inspector's.
    const second = events.find((event): event is Extract<AgentTurnEvent, { type: 'round_trip' }> => event.type === 'round_trip' && event.index === 1);
    const sentAssistant = second?.request.messages.find((message): message is Extract<AdapterMessage, { role: 'assistant' }> => message.role === 'assistant');
    expect(sentAssistant?.providerContent?.blocks).toHaveLength(4);

    const inspected = events.reduce<LlmInspectorState>((acc, event) => llmInspectorReduce(acc, event), initialLlmInspectorState);
    expect(inspected.entries).toHaveLength(2);
    const held = JSON.stringify(inspected);
    const heldMessages = JSON.stringify(inspected.entries.map((entry) => entry.messages));
    expect(held).not.toContain('TRANSCRIBED-illustrative');
    expect(heldMessages).not.toContain('signature');
    expect(heldMessages).not.toContain('thinking');
    expect(held).not.toContain(FAKE_KEY);
    expect(held).not.toContain('sk-ant-');
    const shown = inspected.entries[1]!.messages.find((message) => message.role === 'assistant') as Record<string, unknown>;
    expect(shown.content).toBe('Let me check the template first — “é” ✓.');
    expect(shown.toolCalls).toEqual([{ id: 'toolu_transcribed_01', name: 'snug_app_builder', input: { query: 'template' } }]);
    expect(typeof shown.providerContent).toBe('string');
    expect(shown.providerContent).toMatch(/^\[4 anthropic reply blocks sent back unchanged — not shown\]$/);
    expect(String(shown.providerContent)).not.toContain('\n');
    // A pending entry (the call still in flight) is stripped too — C1 does not wait for completion.
    const starts = events.filter((event) => event.type === 'round_trip_start');
    const pending = starts.reduce<LlmInspectorState>((acc, event) => llmInspectorReduce(acc, event), initialLlmInspectorState);
    expect(pending.entries).toHaveLength(2);
    expect(JSON.stringify(pending)).not.toContain('TRANSCRIBED-illustrative');
    expect(JSON.stringify(pending.entries.map((entry) => entry.messages))).not.toContain('signature');
    // …and the strip never altered what was sent: the event's own message still holds its blocks.
    expect(sentAssistant?.providerContent?.blocks).toHaveLength(4);
  });

  it('a message with no provider blocks is shown exactly as before', () => {
    const messages: AdapterMessage[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'checking', toolCalls: [{ id: 't1', name: 'lookup', input: { q: 'x' } }] },
      { role: 'tool', toolCallId: 't1', content: 'found' },
    ];
    const inspected = llmInspectorReduce(initialLlmInspectorState, { type: 'round_trip_start', index: 0, request: { system: 's', messages } });
    expect(inspected.entries[0]!.messages).toEqual(messages);
  });
});

// ---------------------------------------------------------------------------------------------
// C1: the key on the send paths
// ---------------------------------------------------------------------------------------------

describe('C1 — the key is in a header to api.anthropic.com and nowhere a surface reads', () => {
  it('a builder turn: the key is in no event the inspector is fed, no inspector entry and no result', async () => {
    await listReady();
    setAnthropicEffort('high');
    const events: AgentTurnEvent[] = [];
    const builder = createDirectBuilder({ mode: 'byok', provider: 'anthropic', sink, appId, needsConfirm: () => false });
    const result = await builder.send({ message: 'hello', tools: [] }, { onLlmEvent: (event) => events.push(event) }, signal());
    const inspected = events.reduce<LlmInspectorState>((acc, event) => llmInspectorReduce(acc, event), initialLlmInspectorState);
    for (const haystack of [JSON.stringify(events), JSON.stringify(inspected), JSON.stringify(result), JSON.stringify(anthropicModelsStore.get())]) {
      expect(haystack).not.toContain(FAKE_KEY);
    }
    // The key is in the request's header only — not its URL, not its body.
    for (const call of anthropic.calls) {
      expect(call.url).not.toContain(FAKE_KEY);
      expect(String(call.init?.body ?? '')).not.toContain(FAKE_KEY);
    }
  });

  it('a 401 on a send is the named result with the adapter’s sentence — the transport passes code and message through unchanged', async () => {
    await listReady();
    anthropic.messages = () => new Response(JSON.stringify({ error: { message: `invalid x-api-key ${FAKE_KEY}` } }), { status: 401 });
    const reply = await createDirectAppTransport({ mode: 'byok', provider: 'anthropic', appId, needsConfirm: () => false }).send(wire(), { signal: signal() });
    expect(reply).toEqual({
      ok: false,
      code: adapters.ANTHROPIC_ERROR_CODES.KEY_REJECTED,
      message: adapters.ANTHROPIC_ERROR_SENTENCES[adapters.ANTHROPIC_ERROR_CODES.KEY_REJECTED],
      retryable: false,
    });
  });

  it('a refresh after a send lists with the same key from the file — the store still holds none of it', async () => {
    await listReady();
    await createDirectAppTransport({ mode: 'byok', provider: 'anthropic', appId, needsConfirm: () => false }).send(wire(), { signal: signal() });
    await refreshAnthropicModels();
    expect(JSON.stringify(anthropicModelsStore.get())).not.toContain(FAKE_KEY);
    expect(anthropic.modelCalls()).toHaveLength(2);
  });
});
