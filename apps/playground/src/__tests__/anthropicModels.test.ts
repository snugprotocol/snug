// anthropicModels.test.ts — TASK-20261221-claude-key-models, slice 3: the page's account list
// (`state/anthropicModels.ts`), the level row (`providerEffort:anthropic` in `state/mode.ts`) and the
// derivations every surface and send reads (plan §5, §6; AC1, AC2, AC5, AC6, AC7, AC8).
//
// Pinned, each with the mutation it catches:
//   - THE KEY'S IDENTITY IS A COUNTER. A saved key and a file swap each bump the generation and drop
//     the old list AT ONCE (a list fetched with one key is never offered under another); only a saved
//     key lists models unasked, debounced (Settings writes the key per keystroke) — a hydrate makes NO
//     request (no boot egress); a newer generation aborts the older fetch and its late answer never lands;
//   - `ensureAnthropicModels()` is once per generation and THE GATE LIVES IN THE STORE: no request in
//     chatgpt, subscription or local mode, under a demo, WebLLM or host brain, without a key, or where
//     the brain settings are hidden (`allows('brainSettings')` false) — the save and the refresh too;
//   - FAILURE IS NAMED BY CODE with the adapter's fixed sentence (401 / 403 / anything else), never a
//     provider word; the fallback order is this generation's last list (kept, stale) → the catalogue,
//     marked not from the account; an all-invalid page is NOT "your account has no models"; a key the
//     transport cannot put in a header is NEVER SENT and says so in the page's own words — its own code
//     and fixed sentence, which no adapter code shares: Anthropic did not reject what it never saw
//     (slice 3 fix 1, the verifier's note 9), and it is not "unavailable" either;
//   - C1: the key is in no store snapshot, no view and no failure — even when the transport throws
//     text that quotes it;
//   - `resolveAnthropicModel`: explicit → the `providerModel:anthropic` row → the catalogue's default
//     when the account lists it or no list exists → the list's first (AC8); an id the account no longer
//     lists still routes and is reported `unlisted` (AC5);
//   - `anthropicEffortFor`: an unattended step → nothing, always (AC7); a level the resolved model does
//     not list → nothing; no list → nothing (nothing is known to be admitted);
//   - `anthropicModelsReadyBounded()` waits for a fetch in flight (and the debounce before it), at most
//     the bound, and never starts one; `anthropicModelsForSend()` is what a key turn awaits: an ATTENDED
//     send with nothing asked yet for this key asks once, through the gate, and waits the same bound;
//     an UNATTENDED one starts nothing (slice 3 fix 1, the conductor's decision on note 7);
//   - the level row is checked at the settings boundary, both ways (set and hydrate).
//
// Seams: the platform is set ONCE with a switchable fake fetch behind `fetchImpl` (what the page hands
// `listAnthropicModels`), a `brain` getter and a mutable capabilities object, so one module graph covers
// every gate row. The user db is the real in-memory one. No network, no real key.
//
// RED until `state/anthropicModels.ts`, the `providerEffort:anthropic` row and the generation bump exist.

import { ANTHROPIC_DEFAULT_MODEL, ANTHROPIC_ERROR_CODES, ANTHROPIC_ERROR_SENTENCES, POPULAR_MODELS } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform, type PlatformBrain, type SnugPlatform } from '../platform/platform.js';
import {
  ANTHROPIC_KEY_UNSENDABLE,
  ANTHROPIC_KEY_UNSENDABLE_SENTENCE,
  ANTHROPIC_MODELS_DEBOUNCE_MS,
  ANTHROPIC_MODELS_READY_BOUND_MS,
  ANTHROPIC_MODELS_TIMEOUT_MS,
  anthropicEffortFor,
  anthropicModelInfo,
  anthropicModelView,
  anthropicModelsForSend,
  anthropicModelsReadyBounded,
  anthropicModelsStore,
  anthropicTurnOptions,
  byokModelOptions,
  ensureAnthropicModels,
  refreshAnthropicModels,
  resetAnthropicModelsForTests,
  resolveAnthropicModel,
  type AnthropicModelsState,
} from '../state/anthropicModels.js';
import { effortForSend } from '../state/effort.js';
import {
  anthropicEffortStore,
  byokKeyPresenceStore,
  hydrateSettings,
  modeStore,
  providerModelsStore,
  providerStore,
  setAnthropicEffort,
  setByokKey,
  setProviderModel,
} from '../state/mode.js';
import { webgpuStore, webllmFlagStore } from '../state/webllm.js';
import {
  ACCOUNT_MODELS,
  ACCOUNT_WITHOUT_DEFAULT,
  FAKE_KEY,
  HAIKU,
  OPUS,
  OTHER_FAKE_KEY,
  SONNET,
  deferredResponse,
  fakeAnthropic,
  header,
  modelsPage,
  rawModel,
  settle,
} from './anthropicModelsTestHelper.js';
import { installTestUserDb } from './userdbTestHelper.js';

const anthropic = fakeAnthropic();
const seat: { brain: PlatformBrain | undefined; capabilities: SnugPlatform['capabilities'] } = {
  brain: undefined,
  capabilities: { subscriptionMode: true, hubSyncOrigin: false, lanHttpPrivate: false },
};

setPlatform({
  kind: 'web',
  get brain() {
    return seat.brain;
  },
  capabilities: seat.capabilities,
  fetchImpl: anthropic.fetchImpl,
});

const HOST_BRAIN: PlatformBrain = {
  kind: 'host',
  label: 'kit',
  adapter: { complete: async () => ({ ok: false, code: 'X', message: 'x', retryable: false }) },
  streaming: true,
  tools: false,
};

let db: UserDb;

/** A key in the file with its presence known — no generation bump, no debounce: the test asks for the list itself. */
function seedKey(key: string = FAKE_KEY): void {
  db.setSecret('byok:anthropic', key);
  byokKeyPresenceStore.set({ anthropic: true, openai: false });
}

/** No Anthropic key in the file, and the page knows it. */
function clearKey(): void {
  db.deleteSecret('byok:anthropic');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
}

const state = (): AnthropicModelsState => anthropicModelsStore.get();
const ids = (): string[] => (state().models ?? []).map((model) => model.id);
const view = (pin?: string) => anthropicModelView(state(), providerModelsStore.get().anthropic, pin);

/** Everything a surface could render or a snapshot could carry — the haystack the key must never be in. */
const everythingHeld = (): string => JSON.stringify({ state: state(), view: view(), options: byokModelOptions('anthropic') });

beforeEach(async () => {
  resetAnthropicModelsForTests();
  anthropic.reset();
  seat.brain = undefined;
  delete seat.capabilities.brainSettings;
  db = await installTestUserDb();
  modeStore.set('byok');
  providerStore.set('anthropic');
  providerModelsStore.set({});
  anthropicEffortStore.set(undefined);
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
  webllmFlagStore.set(false);
  webgpuStore.set('unknown');
});

afterEach(() => {
  resetAnthropicModelsForTests();
  vi.useRealTimers();
  modeStore.set('byok');
  providerStore.set('mock');
});

// ---------------------------------------------------------------------------------------------
// The list comes from the account (AC1) — and its failures are named (AC5, AC8)
// ---------------------------------------------------------------------------------------------

describe('the list comes from the account, over the platform fetch', () => {
  it('a refresh lists the models in the API’s order with their display names, levels and ceilings', async () => {
    seedKey();
    await refreshAnthropicModels();
    expect(state().status).toBe('ready');
    expect(ids()).toEqual([OPUS, SONNET, HAIKU]);
    expect(state().models?.map((model) => model.name)).toEqual(['Claude Opus 5.5', 'Claude Sonnet 5', 'Claude Haiku 4.5']);
    expect(state().models?.[0]).toMatchObject({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], adaptive: true, maxTokens: 128_000, maxInputTokens: 1_000_000 });
    expect(state().models?.[2]).toMatchObject({ levels: [], adaptive: false, maxTokens: 32_000 });
    expect(state().failure).toBeUndefined();
  });

  it('the key goes to api.anthropic.com alone, in its header, with redirects refused — read from the file at fetch time', async () => {
    seedKey();
    await refreshAnthropicModels();
    const [call] = anthropic.modelCalls();
    expect(anthropic.calls).toHaveLength(1);
    expect(new URL(call!.url).origin).toBe('https://api.anthropic.com');
    expect(call!.url).not.toContain(FAKE_KEY);
    expect(header(call, 'x-api-key')).toBe(FAKE_KEY);
    expect(call!.init?.redirect).toBe('error');
    // …and a key changed in the file since is the one the NEXT fetch reads: nothing was kept.
    db.setSecret('byok:anthropic', OTHER_FAKE_KEY);
    await refreshAnthropicModels();
    expect(header(anthropic.modelCalls()[1], 'x-api-key')).toBe(OTHER_FAKE_KEY);
  });

  it('a key padded with whitespace in a foreign file is trimmed before it is sent', async () => {
    seedKey(`  ${FAKE_KEY}\n`);
    await refreshAnthropicModels();
    expect(header(anthropic.modelCalls()[0], 'x-api-key')).toBe(FAKE_KEY);
    expect(state().status).toBe('ready');
  });

  it.each([
    ['a line break inside it', `${FAKE_KEY.slice(0, 20)}\n${FAKE_KEY.slice(20)}`],
    ['a space inside it', `${FAKE_KEY.slice(0, 20)} ${FAKE_KEY.slice(20)}`],
    ['a character a header cannot carry', `${FAKE_KEY}\u2603`],
    ['a control character', `${FAKE_KEY.slice(0, 30)}\u0007${FAKE_KEY.slice(30)}`],
  ])('a key with %s is never sent (no transport could carry it as a key), and the page says THAT — not "Anthropic didn’t accept it", not "unavailable"', async (_name, key) => {
    seedKey(key);
    await refreshAnthropicModels();
    expect(anthropic.calls).toHaveLength(0);
    expect(state().status).toBe('failed');
    expect(state().failure).toEqual({ code: ANTHROPIC_KEY_UNSENDABLE, message: ANTHROPIC_KEY_UNSENDABLE_SENTENCE, retryable: false });
    // Anthropic never saw this key: none of the adapter's codes or sentences is true of it.
    expect(state().failure?.code).not.toBe(ANTHROPIC_ERROR_CODES.KEY_REJECTED);
    expect(Object.values(ANTHROPIC_ERROR_SENTENCES)).not.toContain(state().failure?.message);
    // …and a surface reads it through the same seat as every other failure: the catalogue is offered, not from the account.
    expect(view().failure).toEqual(state().failure);
    expect(view().fromAccount).toBe(false);
    expect(everythingHeld()).not.toContain(FAKE_KEY.slice(0, 20));
  });

  it('the page’s own failure is NOT an adapter code, and its one fixed sentence says the key was not sent — pinned by value', () => {
    expect(ANTHROPIC_KEY_UNSENDABLE).toBe('ANTHROPIC_KEY_UNSENDABLE');
    expect(Object.values(ANTHROPIC_ERROR_CODES) as string[]).not.toContain(ANTHROPIC_KEY_UNSENDABLE);
    expect(Object.keys(ANTHROPIC_ERROR_SENTENCES)).not.toContain(ANTHROPIC_KEY_UNSENDABLE);
    expect(ANTHROPIC_KEY_UNSENDABLE_SENTENCE).toBe(
      "This API key wasn't sent to Anthropic — it has a space, a line break or another character a key can't contain. Paste it again in Settings.",
    );
    // It never says what did not happen: Anthropic neither accepted nor rejected anything.
    expect(ANTHROPIC_KEY_UNSENDABLE_SENTENCE).not.toMatch(/accept|reject|allow|unavailable/i);
  });

  it('a key Anthropic DID see and refuse stays the adapter’s named result — the two are told apart by code, and a fixed key clears the page’s own', async () => {
    seedKey(`${FAKE_KEY.slice(0, 20)} ${FAKE_KEY.slice(20)}`);
    await refreshAnthropicModels();
    expect(state().failure?.code).toBe(ANTHROPIC_KEY_UNSENDABLE);
    expect(anthropic.calls).toHaveLength(0);
    // The same characters without the space: now it IS sent, and Anthropic's answer is the one shown.
    db.setSecret('byok:anthropic', FAKE_KEY);
    anthropic.models = () => new Response('{}', { status: 401 });
    await refreshAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().failure).toEqual({
      code: ANTHROPIC_ERROR_CODES.KEY_REJECTED,
      message: ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.KEY_REJECTED],
      retryable: false,
    });
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await refreshAnthropicModels();
    expect(state().failure).toBeUndefined();
    expect(state().status).toBe('ready');
  });

  it.each([
    [401, ANTHROPIC_ERROR_CODES.KEY_REJECTED, false],
    [403, ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED, false],
    [429, ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true],
    [500, ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true],
    [404, ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false],
  ] as const)('HTTP %i is the named result %s with the adapter’s fixed sentence — and not a word of the body', async (status, code, retryable) => {
    seedKey();
    anthropic.models = () => new Response(JSON.stringify({ error: { message: `invalid x-api-key ${FAKE_KEY} PROVIDER-PROSE` } }), { status });
    await refreshAnthropicModels();
    expect(state().status).toBe('failed');
    expect(state().failure).toEqual({ code, message: ANTHROPIC_ERROR_SENTENCES[code], retryable });
    expect(everythingHeld()).not.toContain('PROVIDER-PROSE');
    expect(everythingHeld()).not.toContain(FAKE_KEY);
  });

  it('a transport that throws text quoting the key is "unavailable" — the text is dropped, the key is nowhere held', async () => {
    seedKey();
    anthropic.models = () => Promise.reject(new TypeError(`Invalid header value "${FAKE_KEY}"`));
    await refreshAnthropicModels();
    expect(state().failure).toEqual({
      code: ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE,
      message: ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE],
      retryable: true,
    });
    expect(everythingHeld()).not.toContain(FAKE_KEY);
  });

  it('an all-invalid page is not "your account has no models": it is a failed list, and the catalogue is offered instead', async () => {
    seedKey();
    anthropic.models = () => modelsPage([{ id: 'not a model id', display_name: 'x' }, { id: '', display_name: 'y' }]);
    await refreshAnthropicModels();
    expect(state().status).toBe('failed');
    expect(state().models).toBeUndefined();
    expect(state().failure).toMatchObject({ code: ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, retryable: false });
    expect(view().fromAccount).toBe(false);
    expect(view().models.map((model) => model.id)).toEqual(POPULAR_MODELS.anthropic.map((model) => model.id));
    expect(resolveAnthropicModel()).toBe(ANTHROPIC_DEFAULT_MODEL);
  });

  it('C1: after a ready list the key is in no snapshot, view or option', async () => {
    seedKey();
    await refreshAnthropicModels();
    expect(state().status).toBe('ready');
    expect(everythingHeld()).not.toContain(FAKE_KEY);
    expect(everythingHeld()).not.toContain('sk-ant-');
    expect(Object.keys(state()).sort()).toEqual(['generation', 'models', 'status']);
  });
});

// ---------------------------------------------------------------------------------------------
// The key's identity is a generation counter (plan §5)
// ---------------------------------------------------------------------------------------------

describe('a saved key and a file swap each start a new generation', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('saving a key drops the old list at once, then lists the new key’s models after the debounce — no second act', async () => {
    seedKey();
    await refreshAnthropicModels();
    const before = state().generation;
    anthropic.models = () => modelsPage(ACCOUNT_WITHOUT_DEFAULT);

    await setByokKey('anthropic', OTHER_FAKE_KEY);
    expect(state().generation).toBe(before + 1);
    expect(state().status).toBe('idle');
    expect(state().models).toBeUndefined();
    expect(anthropic.modelCalls()).toHaveLength(1); // nothing sent yet: the debounce is running

    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS - 1);
    expect(anthropic.modelCalls()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(anthropic.modelCalls()).toHaveLength(2);
    expect(header(anthropic.modelCalls()[1], 'x-api-key')).toBe(OTHER_FAKE_KEY);
    expect(state().status).toBe('ready');
    expect(ids()).toEqual([OPUS, HAIKU]);
  });

  it('a key typed one character at a time makes ONE request, with the key as it stands at the end', async () => {
    for (const length of [FAKE_KEY.length - 2, FAKE_KEY.length - 1, FAKE_KEY.length]) {
      await setByokKey('anthropic', FAKE_KEY.slice(0, length));
      await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS - 100);
    }
    expect(anthropic.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(header(anthropic.modelCalls()[0], 'x-api-key')).toBe(FAKE_KEY);
    expect(state().status).toBe('ready');
  });

  it('an invalid key says so right after it is saved — before any chat turn (AC8)', async () => {
    anthropic.models = () => new Response('{}', { status: 401 });
    await setByokKey('anthropic', FAKE_KEY);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS);
    expect(state().failure?.code).toBe(ANTHROPIC_ERROR_CODES.KEY_REJECTED);
    expect(anthropic.messageCalls()).toHaveLength(0);
  });

  it('clearing the key drops the list and asks Anthropic nothing', async () => {
    seedKey();
    await refreshAnthropicModels();
    await setByokKey('anthropic', '');
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS * 2);
    expect(state()).toEqual({ generation: state().generation, status: 'idle' });
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('a key saved for the OTHER provider leaves the list and its generation alone', async () => {
    seedKey();
    await refreshAnthropicModels();
    const before = state();
    await setByokKey('openai', 'sk-proj-some-openai-key-0123456789');
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS * 2);
    expect(state()).toBe(before);
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('a file swap (hydrate) drops the old list and makes NO request — no boot egress', async () => {
    seedKey();
    await refreshAnthropicModels();
    const before = state().generation;
    hydrateSettings(db);
    expect(state()).toEqual({ generation: before + 1, status: 'idle' });
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS * 4);
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('a newer generation aborts the older fetch, and the older answer never lands — not even for a moment', async () => {
    const first = deferredResponse();
    const second = deferredResponse();
    const answers = [first, second];
    anthropic.models = () => answers.shift()!.promise;
    const seen: AnthropicModelsState[] = [];
    const stop = anthropicModelsStore.subscribe(() => seen.push(state()));

    await setByokKey('anthropic', FAKE_KEY);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().status).toBe('loading');
    const firstSignal = anthropic.modelCalls()[0]!.init?.signal;
    expect(firstSignal?.aborted).toBe(false);

    await setByokKey('anthropic', OTHER_FAKE_KEY);
    expect(firstSignal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS);
    expect(anthropic.modelCalls()).toHaveLength(2);

    // The superseded fetch answers late, with a list that belongs to the OLD key.
    first.resolve(modelsPage([rawModel('claude-old-key-only', 'Old key only', ['low'], true)]));
    await vi.advanceTimersByTimeAsync(0);
    expect(state().status).toBe('loading');
    second.resolve(modelsPage(ACCOUNT_MODELS));
    await vi.advanceTimersByTimeAsync(0);
    stop();

    expect(state().status).toBe('ready');
    expect(ids()).toEqual([OPUS, SONNET, HAIKU]);
    expect(seen.some((snapshot) => (snapshot.models ?? []).some((model) => model.id === 'claude-old-key-only'))).toBe(false);
  });

  it('a file swap aborts a fetch in flight, and its answer is dropped', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    seedKey();
    void ensureAnthropicModels();
    await vi.advanceTimersByTimeAsync(0);
    expect(state().status).toBe('loading');
    hydrateSettings(db);
    expect(anthropic.modelCalls()[0]!.init?.signal?.aborted).toBe(true);
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await vi.advanceTimersByTimeAsync(0);
    expect(state().status).toBe('idle');
    expect(state().models).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// ensure: once per generation, and the gate lives in the store (plan §5)
// ---------------------------------------------------------------------------------------------

describe('ensureAnthropicModels — once per generation', () => {
  it('the first call fetches; later calls (every picker’s render) do not', async () => {
    seedKey();
    await Promise.all([ensureAnthropicModels(), ensureAnthropicModels(), ensureAnthropicModels()]);
    await ensureAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().status).toBe('ready');
  });

  it('a failed list is not retried by a render — only a refresh (Settings opening) or a new key asks again', async () => {
    seedKey();
    anthropic.models = () => new Response('{}', { status: 500 });
    await ensureAnthropicModels();
    await ensureAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().status).toBe('failed');
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await refreshAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(2);
    expect(state().status).toBe('ready');
    expect(state().failure).toBeUndefined();
  });

  it('a refresh while a fetch is in flight joins it — one request', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    seedKey();
    const ensured = ensureAnthropicModels();
    const refreshed = refreshAnthropicModels();
    await settle();
    expect(anthropic.modelCalls()).toHaveLength(1);
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await Promise.all([ensured, refreshed]);
    expect(state().status).toBe('ready');
  });
});

describe('the gate lives in the store: no request to Anthropic unless the key option is the brain', () => {
  const GATES: ReadonlyArray<readonly [string, () => void]> = [
    ['chatgpt mode', () => modeStore.set('chatgpt')],
    ['subscription mode', () => modeStore.set('subscription')],
    ['local mode', () => modeStore.set('local')],
    ['no Anthropic key', () => clearKey()],
    [
      'the WebLLM brain override',
      () => {
        webllmFlagStore.set(true);
        webgpuStore.set('yes');
      },
    ],
    [
      'the demo brain override (no WebGPU)',
      () => {
        webllmFlagStore.set(true);
        webgpuStore.set('no');
      },
    ],
    ['a platform-pinned host brain', () => void (seat.brain = HOST_BRAIN)],
    ['a platform-pinned demo brain', () => void (seat.brain = { kind: 'demo' })],
    ['brain settings hidden on this platform', () => void (seat.capabilities.brainSettings = false)],
  ];

  it.each(GATES)('%s: ensure, refresh and a saved key all make no request', async (_name, arrange) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    seedKey();
    arrange();
    await ensureAnthropicModels();
    await refreshAnthropicModels();
    if (byokKeyPresenceStore.get().anthropic) await setByokKey('anthropic', OTHER_FAKE_KEY);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS * 2);
    await anthropicModelsReadyBounded();
    // A SEND is a trigger too (slice 3 fix 1) — and it passes the same gate: an attended key turn's
    // wait, and the one effort read that takes it, ask nothing here either.
    await anthropicModelsForSend(false);
    await effortForSend({ mode: 'byok', provider: 'anthropic' }, undefined, false);
    expect(anthropic.calls).toHaveLength(0);
    expect(state().status).toBe('idle');
    expect(state().models).toBeUndefined();
  });

  it('control: with the key option as the brain the same calls DO reach Anthropic', async () => {
    seedKey();
    await ensureAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('a gate that opens later lets the next ensure through (it was never counted as this generation’s attempt)', async () => {
    seedKey();
    modeStore.set('chatgpt');
    await ensureAnthropicModels();
    expect(anthropic.calls).toHaveLength(0);
    modeStore.set('byok');
    await ensureAnthropicModels();
    expect(anthropic.modelCalls()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Fallback order, the view and the model a turn runs on (AC5, AC8)
// ---------------------------------------------------------------------------------------------

describe('fallback order: this generation’s last list (stale) → the catalogue, marked not from the account', () => {
  it('a failed refresh keeps the list this page already fetched for this key, and says why it is stale', async () => {
    seedKey();
    await refreshAnthropicModels();
    anthropic.models = () => new Response('{}', { status: 503 });
    await refreshAnthropicModels();
    expect(state().status).toBe('failed');
    expect(ids()).toEqual([OPUS, SONNET, HAIKU]);
    const shown = view();
    expect(shown.fromAccount).toBe(true);
    expect(shown.stale).toBe(true);
    expect(shown.failure?.code).toBe(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE);
    expect(shown.models.map((model) => model.id)).toEqual([OPUS, SONNET, HAIKU]);
    // …and a turn still gets that list's facts: the level and the ceiling.
    expect(anthropicTurnOptions(OPUS, 'max')).toMatchObject({ model: OPUS, modelInfo: { id: OPUS, maxTokens: 128_000 }, effort: 'max' });
    expect(anthropicModelInfo(OPUS)).toMatchObject({ maxTokens: 128_000, maxInputTokens: 1_000_000 });
    expect(anthropicModelInfo('claude-retired-1')).toBeUndefined();
    expect(anthropicModelInfo(undefined)).toBeUndefined();
  });

  it('with no list for this key, the catalogue is offered — labelled by the view as NOT from the account, with no level control', async () => {
    seedKey();
    anthropic.models = () => Promise.reject(new TypeError('Failed to fetch'));
    await refreshAnthropicModels();
    const shown = view();
    expect(shown.fromAccount).toBe(false);
    expect(shown.stale).toBe(false);
    expect(shown.failure?.code).toBe(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE);
    expect(shown.models.map((model) => [model.id, model.name])).toEqual(POPULAR_MODELS.anthropic.map((model) => [model.id, model.label]));
    expect(shown.models.every((model) => model.levels.length === 0 && !model.adaptive && model.maxTokens === undefined)).toBe(true);
    expect(shown.levels).toEqual([]);
    expect(byokModelOptions('anthropic')).toEqual(POPULAR_MODELS.anthropic);
  });

  it('before any fetch (idle) the catalogue stands in, with no failure to report', () => {
    const shown = view();
    expect(shown).toMatchObject({ fromAccount: false, stale: false, failure: undefined, defaultId: ANTHROPIC_DEFAULT_MODEL, unlisted: undefined });
  });

  it('byokModelOptions: the account’s list for Anthropic (display names, API order), the catalogue for OpenAI and the demo brain', async () => {
    seedKey();
    await refreshAnthropicModels();
    expect(byokModelOptions('anthropic')).toEqual([
      { id: OPUS, label: 'Claude Opus 5.5' },
      { id: SONNET, label: 'Claude Sonnet 5' },
      { id: HAIKU, label: 'Claude Haiku 4.5' },
    ]);
    expect(byokModelOptions('openai')).toEqual(POPULAR_MODELS.openai);
    expect(byokModelOptions('mock')).toEqual([]);
  });
});

describe('anthropicModelView — what every picker renders from', () => {
  beforeEach(async () => {
    seedKey();
    await refreshAnthropicModels();
  });

  it('nothing stored: the catalogue’s default, because the account lists it — with ITS levels', () => {
    expect(view()).toMatchObject({
      fromAccount: true,
      stale: false,
      defaultId: SONNET,
      defaultName: 'Claude Sonnet 5',
      resolved: { id: SONNET },
      unlisted: undefined,
      levels: ['low', 'medium', 'high'],
    });
  });

  it('a stored default wins; a pin wins over it; a model with no supported level has no level control', () => {
    providerModelsStore.set({ anthropic: OPUS });
    expect(view()).toMatchObject({ defaultId: OPUS, defaultName: 'Claude Opus 5.5', levels: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(view(HAIKU)).toMatchObject({ defaultId: OPUS, resolved: { id: HAIKU }, levels: [], unlisted: undefined });
  });

  it('an id the account no longer lists is SAID (unlisted), keeps its id as its name, and has no level control', () => {
    providerModelsStore.set({ anthropic: 'claude-retired-1' });
    expect(view()).toMatchObject({ defaultId: 'claude-retired-1', defaultName: 'claude-retired-1', resolved: undefined, unlisted: 'claude-retired-1', levels: [] });
    expect(view('claude-pinned-gone')).toMatchObject({ unlisted: 'claude-pinned-gone', levels: [] });
  });

  it('an account without the catalogue’s default: the list’s first is the default', async () => {
    anthropic.models = () => modelsPage(ACCOUNT_WITHOUT_DEFAULT);
    await refreshAnthropicModels();
    expect(view()).toMatchObject({ defaultId: OPUS, defaultName: 'Claude Opus 5.5', resolved: { id: OPUS } });
  });
});

describe('resolveAnthropicModel — the model a key turn runs on, ONE derivation', () => {
  it('explicit → the providerModel:anthropic row → the catalogue’s default when no list exists', () => {
    expect(resolveAnthropicModel()).toBe(ANTHROPIC_DEFAULT_MODEL);
    providerModelsStore.set({ anthropic: OPUS });
    expect(resolveAnthropicModel()).toBe(OPUS);
    expect(resolveAnthropicModel(HAIKU)).toBe(HAIKU);
  });

  it('with a list: the catalogue’s default when the account lists it, else the list’s first (AC8)', async () => {
    seedKey();
    await refreshAnthropicModels();
    expect(resolveAnthropicModel()).toBe(ANTHROPIC_DEFAULT_MODEL);
    anthropic.models = () => modelsPage(ACCOUNT_WITHOUT_DEFAULT);
    await refreshAnthropicModels();
    expect(resolveAnthropicModel()).toBe(OPUS);
  });

  it('an id the account no longer lists still routes — nothing switches model on its own (AC5)', async () => {
    seedKey();
    await refreshAnthropicModels();
    providerModelsStore.set({ anthropic: 'claude-retired-1' });
    expect(resolveAnthropicModel()).toBe('claude-retired-1');
    expect(resolveAnthropicModel('claude-pinned-gone')).toBe('claude-pinned-gone');
    expect(anthropicTurnOptions('claude-pinned-gone', 'high')).toEqual({ model: 'claude-pinned-gone', effort: 'high' });
  });
});

describe('anthropicTurnOptions — what the adapter arm hands the Messages adapter', () => {
  it('the SAME resolved id as `model` and as `modelInfo.id`, the level as given — and never a base URL', async () => {
    seedKey();
    await refreshAnthropicModels();
    const options = anthropicTurnOptions(undefined, 'medium');
    expect(options.model).toBe(SONNET);
    expect(options.modelInfo?.id).toBe(options.model);
    expect(options.effort).toBe('medium');
    expect(Object.keys(anthropicTurnOptions(OPUS, undefined)).sort()).toEqual(['model', 'modelInfo']);
    expect(Object.keys(options).sort()).toEqual(['effort', 'model', 'modelInfo']);
    expect('baseUrl' in options).toBe(false);
    expect(JSON.stringify(options)).not.toContain(FAKE_KEY);
  });

  it('no list: the model alone — nothing is known to be admitted', () => {
    expect(anthropicTurnOptions(undefined, undefined)).toEqual({ model: ANTHROPIC_DEFAULT_MODEL });
  });
});

// ---------------------------------------------------------------------------------------------
// The level row and the level a turn carries (AC2, AC7; plan §6)
// ---------------------------------------------------------------------------------------------

describe('providerEffort:anthropic — the level row, checked at the settings boundary', () => {
  it('a level is stored in its own row and hydrates back; clearing deletes the row', async () => {
    setAnthropicEffort('high');
    await settle();
    expect(anthropicEffortStore.get()).toBe('high');
    expect(db.getSetting('providerEffort:anthropic')).toBe('high');
    anthropicEffortStore.set(undefined);
    hydrateSettings(db);
    expect(anthropicEffortStore.get()).toBe('high');
    setAnthropicEffort(undefined);
    await settle();
    expect(anthropicEffortStore.get()).toBeUndefined();
    expect(db.getSetting('providerEffort:anthropic')).toBeUndefined();
  });

  it('it is its OWN row: the ChatGPT plan’s level is neither read nor written, and no name is mapped between them', async () => {
    db.setSetting('providerEffort:chatgpt', 'ultra');
    hydrateSettings(db);
    expect(anthropicEffortStore.get()).toBeUndefined();
    setAnthropicEffort('xhigh');
    await settle();
    expect(db.getSetting('providerEffort:chatgpt')).toBe('ultra');
    expect(db.getSetting('providerEffort:anthropic')).toBe('xhigh');
  });

  it.each(['High', 'very high', 'x'.repeat(40), '', '  ', '{"effort":"max"}', '9high'])('a value that is not level-shaped (%j) is refused by the setter', async (value) => {
    setAnthropicEffort('low');
    await settle();
    setAnthropicEffort(value);
    await settle();
    // Empty clears (as the plan's level row does); anything else malformed changes nothing.
    const expected = value.trim() === '' ? undefined : 'low';
    expect(anthropicEffortStore.get()).toBe(expected);
    expect(db.getSetting('providerEffort:anthropic')).toBe(expected);
  });

  it.each([42, 'Max', 'has space', null, { effort: 'max' }])('a row from a foreign file that is not level-shaped (%j) is dropped at hydrate', (value) => {
    db.setSetting('providerEffort:anthropic', value);
    hydrateSettings(db);
    expect(anthropicEffortStore.get()).toBeUndefined();
  });
});

describe('anthropicEffortFor — the level a key turn carries', () => {
  beforeEach(async () => {
    seedKey();
    await refreshAnthropicModels();
  });

  it('an interactive turn carries the stored level when the resolved model lists it', () => {
    anthropicEffortStore.set('high');
    expect(anthropicEffortFor(undefined, false)).toBe('high');
    expect(anthropicEffortFor(OPUS, false)).toBe('high');
  });

  it('a level the resolved model does not list is NOT sent — the pin, the default row and the fallback all resolve first', () => {
    anthropicEffortStore.set('xhigh');
    expect(anthropicEffortFor(OPUS, false)).toBe('xhigh');
    expect(anthropicEffortFor(undefined, false)).toBeUndefined(); // the default (Sonnet) stops at high
    expect(anthropicEffortFor(HAIKU, false)).toBeUndefined(); // no level axis at all
    providerModelsStore.set({ anthropic: OPUS });
    expect(anthropicEffortFor(undefined, false)).toBe('xhigh');
    expect(anthropicEffortFor('claude-retired-1', false)).toBeUndefined(); // not on the account: nothing known
  });

  it('an unattended step carries NO level — whatever is stored, whatever the model offers (AC7)', () => {
    for (const stored of ['low', 'high', 'max']) {
      anthropicEffortStore.set(stored);
      for (const model of [undefined, OPUS, SONNET, HAIKU]) expect(anthropicEffortFor(model, true)).toBeUndefined();
    }
  });

  it('nothing stored → nothing sent (the model’s own default)', () => {
    expect(anthropicEffortFor(OPUS, false)).toBeUndefined();
  });

  it('no list (a new generation): a stored level is not sent — nothing is known to be admitted', () => {
    anthropicEffortStore.set('high');
    hydrateSettings(db);
    anthropicEffortStore.set('high');
    expect(anthropicEffortFor(OPUS, false)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// The bounded wait the send paths take (plan §5)
// ---------------------------------------------------------------------------------------------

describe('anthropicModelsReadyBounded — a send waits for a list in flight, never for ever, and never starts one', () => {
  it('idle: resolves at once and asks Anthropic nothing', async () => {
    seedKey();
    await anthropicModelsReadyBounded();
    expect(anthropic.calls).toHaveLength(0);
    expect(state().status).toBe('idle');
  });

  it('loading: resolves when the list lands', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    seedKey();
    void ensureAnthropicModels();
    await settle();
    let released = false;
    const waited = anthropicModelsReadyBounded(() => new Promise(() => undefined)).then(() => void (released = true));
    await settle();
    expect(released).toBe(false);
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await waited;
    expect(state().status).toBe('ready');
  });

  it('loading for ever: resolves at the bound, asked for exactly that long', async () => {
    anthropic.models = () => new Promise<Response>(() => undefined);
    seedKey();
    void ensureAnthropicModels();
    await settle();
    const waits: number[] = [];
    await anthropicModelsReadyBounded((ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    expect(waits).toEqual([ANTHROPIC_MODELS_READY_BOUND_MS]);
    expect(ANTHROPIC_MODELS_READY_BOUND_MS).toBe(3_000);
    expect(state().status).toBe('loading');
  });

  it('a key just saved: the wait covers the debounce AND the fetch behind it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await setByokKey('anthropic', FAKE_KEY);
    let released = false;
    const waited = anthropicModelsReadyBounded().then(() => void (released = true));
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS - 1);
    expect(released).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waited;
    expect(state().status).toBe('ready');
  });

  it('ready or failed: resolves at once', async () => {
    seedKey();
    await refreshAnthropicModels();
    const never = (): Promise<void> => new Promise(() => undefined);
    await anthropicModelsReadyBounded(never);
    anthropic.models = () => new Response('{}', { status: 500 });
    await refreshAnthropicModels();
    await anthropicModelsReadyBounded(never);
    expect(state().status).toBe('failed');
  });
});

describe('anthropicModelsForSend — what a key turn awaits: an attended send asks when nothing was asked yet, an unattended one never does', () => {
  const never = (): Promise<void> => new Promise(() => undefined);

  it('attended, nothing asked yet for this key: asks ONCE and resolves when the list lands', async () => {
    seedKey();
    await Promise.all([anthropicModelsForSend(false, never), anthropicModelsForSend(false, never), anthropicModelsForSend(false, never)]);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(header(anthropic.modelCalls()[0], 'x-api-key')).toBe(FAKE_KEY);
    expect(state().status).toBe('ready');
    await anthropicModelsForSend(false, never);
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('UNATTENDED, nothing asked yet: asks nothing and resolves at once — nobody chose this moment', async () => {
    seedKey();
    await anthropicModelsForSend(true, never);
    expect(anthropic.calls).toHaveLength(0);
    expect(state().status).toBe('idle');
  });

  it('unattended with a list already on its way: waits for it (the ceiling), and still starts none of its own', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    seedKey();
    void ensureAnthropicModels();
    await settle();
    let released = false;
    const waited = anthropicModelsForSend(true, never).then(() => void (released = true));
    await settle();
    expect(released).toBe(false);
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await waited;
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('attended, the list it asked for never answers: resolves at the bound, asked for exactly that long — and the request stays one', async () => {
    anthropic.models = () => new Promise<Response>(() => undefined);
    seedKey();
    const waits: number[] = [];
    const bound = (ms: number): Promise<void> => {
      waits.push(ms);
      return Promise.resolve();
    };
    await anthropicModelsForSend(false, bound);
    await settle();
    expect(waits).toEqual([ANTHROPIC_MODELS_READY_BOUND_MS]);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().status).toBe('loading');
    // The next send joins the fetch already out: it waits its own bound, and asks nothing more.
    await anthropicModelsForSend(false, bound);
    expect(waits).toEqual([ANTHROPIC_MODELS_READY_BOUND_MS, ANTHROPIC_MODELS_READY_BOUND_MS]);
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('attended, the list it asked for FAILED: no second ask by a later send — a refresh or a new key asks again', async () => {
    seedKey();
    anthropic.models = () => new Response('{}', { status: 503 });
    await anthropicModelsForSend(false, never);
    expect(state().status).toBe('failed');
    await anthropicModelsForSend(false, never);
    await anthropicModelsForSend(false, never);
    expect(anthropic.modelCalls()).toHaveLength(1);
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await refreshAnthropicModels();
    expect(state().status).toBe('ready');
    expect(anthropic.modelCalls()).toHaveLength(2);
  });

  it('attended with a list held (ready, or stale after a failed refresh): asks nothing', async () => {
    seedKey();
    await refreshAnthropicModels();
    await anthropicModelsForSend(false, never);
    anthropic.models = () => new Response('{}', { status: 500 });
    await refreshAnthropicModels();
    expect(state().models).toBeDefined();
    await anthropicModelsForSend(false, never);
    expect(anthropic.modelCalls()).toHaveLength(2);
  });

  it('attended while a saved key waits out its debounce: joins that one request instead of making a second', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await setByokKey('anthropic', FAKE_KEY);
    let released = false;
    const waited = anthropicModelsForSend(false).then(() => void (released = true));
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS - 1);
    expect(released).toBe(false);
    expect(anthropic.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await waited;
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(state().status).toBe('ready');
  });

  it('a file swap (a reload’s hydrate) still asks nothing by itself — the FIRST ATTENDED SEND after it is what asks', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    seedKey();
    hydrateSettings(db);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS * 4);
    expect(anthropic.calls, 'no boot egress').toHaveLength(0);
    anthropicEffortStore.set('high');
    expect(await effortForSend({ mode: 'byok', provider: 'anthropic' }, undefined, true), 'an unattended send starts no list and carries no level').toBeUndefined();
    expect(anthropic.calls).toHaveLength(0);
    expect(await effortForSend({ mode: 'byok', provider: 'anthropic' }, undefined, false), 'the stored level rides the first attended send after a reload').toBe('high');
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('C1: the list a send asked for leaves the key in no snapshot, view or option', async () => {
    seedKey();
    await anthropicModelsForSend(false, never);
    expect(state().status).toBe('ready');
    expect(everythingHeld()).not.toContain(FAKE_KEY);
    expect(Object.keys(state()).sort()).toEqual(['generation', 'models', 'status']);
  });
});

describe('the stored default model row is the keyed provider’s own (unchanged by this slice)', () => {
  it('setProviderModel("anthropic") is what the view and the resolution read', async () => {
    setProviderModel('anthropic', OPUS);
    await settle();
    expect(db.getSetting('providerModel:anthropic')).toBe(OPUS);
    expect(resolveAnthropicModel()).toBe(OPUS);
    expect(view().defaultId).toBe(OPUS);
  });
});

// ---------------------------------------------------------------------------------------------
// Slice 4 — ONE timeout on the list fetch (the slice-3 verifier's note: a hung list cost every
// attended send its 3 s wait until the key changed or the page reloaded)
// ---------------------------------------------------------------------------------------------

describe('a list fetch that never answers ends at its timeout — named, aborted, and no longer in any send’s way', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  /** A transport that never answers; `aborts` counts the requests it was told to give up on. */
  function hang(): { aborts: number } {
    const seen = { aborts: 0 };
    anthropic.models = (call) =>
      new Promise<Response>((_resolve, reject) => {
        call.init?.signal?.addEventListener('abort', () => {
          seen.aborts += 1;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    return seen;
  }

  it('the bound is ten seconds, and longer than a send’s wait', () => {
    expect(ANTHROPIC_MODELS_TIMEOUT_MS).toBe(10_000);
    expect(ANTHROPIC_MODELS_TIMEOUT_MS).toBeGreaterThan(ANTHROPIC_MODELS_READY_BOUND_MS);
  });

  it('still loading one tick before the timeout; at it, the request is aborted and the failure is the adapter’s "unavailable", retryable', async () => {
    const seen = hang();
    seedKey();
    const asked = refreshAnthropicModels();
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS - 1);
    expect(state().status).toBe('loading');
    expect(seen.aborts).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await asked;
    expect(seen.aborts).toBe(1);
    expect(state()).toEqual({
      generation: state().generation,
      status: 'failed',
      failure: { code: ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, message: ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE], retryable: true },
    });
    expect(view().fromAccount).toBe(false);
    expect(everythingHeld()).not.toContain(FAKE_KEY);
  });

  it('a transport that ignores the abort is not waited for either, and its late answer never lands', async () => {
    const pending = deferredResponse();
    anthropic.models = () => pending.promise;
    seedKey();
    const asked = refreshAnthropicModels();
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS);
    await asked;
    expect(state().status).toBe('failed');
    pending.resolve(modelsPage(ACCOUNT_MODELS));
    await vi.advanceTimersByTimeAsync(0);
    expect(state().status).toBe('failed');
    expect(state().models).toBeUndefined();
  });

  it('after the timeout a send waits for nothing and asks nothing more; a refresh asks again and can succeed', async () => {
    hang();
    seedKey();
    void ensureAnthropicModels();
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS);
    expect(state().status).toBe('failed');
    const waits: number[] = [];
    await anthropicModelsForSend(false, (ms) => {
      waits.push(ms);
      return new Promise(() => undefined);
    });
    expect(waits).toEqual([]);
    expect(anthropic.modelCalls()).toHaveLength(1);

    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await refreshAnthropicModels();
    expect(state().status).toBe('ready');
    expect(ids()).toEqual([OPUS, SONNET, HAIKU]);
  });

  it('a list that answers in time leaves no timer behind: nothing fails later', async () => {
    seedKey();
    await refreshAnthropicModels();
    expect(state().status).toBe('ready');
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS * 2);
    expect(state().status).toBe('ready');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a kept list survives a timed-out refresh, stale', async () => {
    seedKey();
    await refreshAnthropicModels();
    hang();
    const asked = refreshAnthropicModels();
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS);
    await asked;
    expect(state().status).toBe('failed');
    expect(ids()).toEqual([OPUS, SONNET, HAIKU]);
    expect(view().stale).toBe(true);
  });

  it('a newer key ends the older fetch’s timer with it: the old timeout never fails the new generation', async () => {
    hang();
    seedKey();
    void refreshAnthropicModels();
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS - 100);
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await setByokKey('anthropic', OTHER_FAKE_KEY);
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().status).toBe('ready');
    await vi.advanceTimersByTimeAsync(ANTHROPIC_MODELS_TIMEOUT_MS * 2);
    expect(state().status).toBe('ready');
  });
});
