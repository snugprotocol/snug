// anthropicModels.ts — the account's Claude models for the key the file holds
// (TASK-20261221-claude-key-models, plan §5–§6; AC1, AC2, AC5, AC7, AC8). The Claude half of what
// `chatgptPlan.ts` works out for the ChatGPT plan: which models the account offers, which one a key
// turn runs on, which thinking levels that model has, and which level a send carries — ONE derivation
// each, read by the adapter arm, the send paths and every picker.
//
// MEMORY ONLY, AND NEVER THE KEY (C1). The list lives in this page and nowhere else: not the user file,
// not a browser store, not an export. It is keyed by a GENERATION counter — the key's identity on this
// page — bumped by every saved Anthropic key and every file swap (`anthropicKeyChanged`, called from
// `state/mode.ts`). The key itself is read from the file at fetch time, handed to
// `listAnthropicModels`, and dropped with that call's frame: this module holds no key, no hash of one
// and no text a provider sent — a failure is the adapter's CODE and its fixed sentence, looked up here
// by code, so even an adapter that came to forward provider prose could not put it in this store. One
// failure is the page's own, with its own code and sentence: a key that was never sent, because no
// transport could carry it (`ANTHROPIC_KEY_UNSENDABLE`) — Anthropic did not reject what it never saw.
//
// WHEN ANTHROPIC IS ASKED. Four triggers, and no other: a saved key (debounced — Settings saves per
// keystroke), Settings opening (`refreshAnthropicModels`), the first render of a picker that shows
// the list (`ensureAnthropicModels`, once per generation) — and an ATTENDED SEND that finds nothing
// asked yet for this key (`anthropicModelsForSend`: the same once-per-generation ask, at the moment
// the user is sending to Anthropic anyway), so the first send after a reload carries the stored level
// and the model's ceiling instead of dropping them silently until some picker happens to render. A
// BOOT ASKS NOTHING, and so does an always-mounted surface; an UNATTENDED send (a scheduled step, a
// run nobody started) starts nothing either. Every send then waits, bounded, for a list on its way
// (`anthropicModelsReadyBounded`) — a list that fails or never answers never holds a turn, and a fetch
// that never answers is itself ended at `ANTHROPIC_MODELS_TIMEOUT_MS`, so it stops being "on its way".
// THE GATE LIVES HERE, not in the hooks (a picker calls its hooks before it knows it renders nothing):
// no request unless the mode is `byok`, the brain is the file's own (no demo, WebLLM or host brain),
// an Anthropic key is present and this platform shows the brain settings at all.
//
// FAILURE NEVER REROUTES (AC5, ADR-0071). A list that could not be fetched is named, and the choices
// fall back to this generation's last list (kept, stale) or else the reviewed catalogue, marked not
// from the account. The model a turn runs on is still the one the user chose: nothing here can move a
// turn to another model, vendor or mode, and a model the account no longer lists still routes.
//
// No `console.*` on this path: a thrown transport error can quote the key it was handed.

import { useEffect } from 'react';

import {
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_ERROR_CODES,
  ANTHROPIC_ERROR_SENTENCES,
  POPULAR_MODELS,
  listAnthropicModels,
  popularModelsFor,
  type AnthropicAdapterOptions,
  type AnthropicErrorCode,
  type AnthropicModel,
  type AnthropicModelsResult,
  type FetchLike,
  type PopularModel,
} from '@snugprotocol/adapters';

import { allows, getPlatform } from '../platform/platform.js';
// NOTE: `mode.ts` imports `anthropicKeyChanged` from THIS module, so this is a cycle (and a longer one
// runs through `webllm.ts`). It is safe for the reason `mode.ts` records beside `hasChatgptSeat`:
// nothing here touches the other side at module-evaluation time — the stores below are read only
// inside functions — and what `mode.ts` calls is a hoisted function declaration.
import { anthropicEffortStore, byokKeyPresenceStore, getByokKey, modeStore, providerModelsStore } from './mode.js';
import { createStore, useStore } from './store.js';
import { currentBrain } from './webllm.js';

/**
 * The page's OWN failure, beside the adapter's: the key in the file is not one a transport can carry
 * (`KEY_SHAPE`), so it was NEVER SENT. Anthropic did not reject what it never saw, so none of the
 * adapter's codes is true of it — a surface tells "not sent" from "rejected by Anthropic" by this
 * code. PAGE STATE ONLY: not an adapter code, never a turn's result, never on a wire.
 */
export const ANTHROPIC_KEY_UNSENDABLE = 'ANTHROPIC_KEY_UNSENDABLE';

/** Its one fixed sentence, pinned by value: what did not happen, why, and what to do. Shown as is. */
export const ANTHROPIC_KEY_UNSENDABLE_SENTENCE =
  "This API key wasn't sent to Anthropic — it has a space, a line break or another character a key can't contain. Paste it again in Settings.";

/** What a list failure is named by: one of the adapter's codes (Anthropic, or the way to it, answered) or the page's own. */
export type AnthropicModelsFailureCode = AnthropicErrorCode | typeof ANTHROPIC_KEY_UNSENDABLE;

/** Why the last fetch failed: a named code and its one fixed sentence — never provider text. */
export interface AnthropicModelsFailure {
  code: AnthropicModelsFailureCode;
  message: string;
  retryable: boolean;
}

export interface AnthropicModelsState {
  /** The key's identity on this page: a counter, bumped by every saved key and every file swap. */
  generation: number;
  /** `idle`: nothing asked for this key yet. `loading`: a fetch is out. `ready` / `failed`: how the last one ended. */
  status: 'idle' | 'loading' | 'ready' | 'failed';
  /**
   * The account's models for THIS generation, in the API's order — never empty. Kept through a
   * refresh and after one that failed (the list is then stale, and `failure` says why).
   */
  models?: readonly AnthropicModel[];
  failure?: AnthropicModelsFailure;
}

export const anthropicModelsStore = createStore<AnthropicModelsState>({ generation: 0, status: 'idle' });

/** Settings writes the key per keystroke: a half-typed key is not worth a request. */
export const ANTHROPIC_MODELS_DEBOUNCE_MS = 500;

/** How long a send waits for a list already on its way before it goes without one (the plan keeper's bound). */
export const ANTHROPIC_MODELS_READY_BOUND_MS = 3_000;

/**
 * How long ONE list fetch may take, all its pages together. A request that never answers would
 * otherwise stay "on its way" until the key changed or the page reloaded, and every attended send
 * would wait its whole bound for it again. At the timeout the request is aborted and the list has
 * failed like any other that could not be fetched — named, retryable, and in no send's way.
 */
export const ANTHROPIC_MODELS_TIMEOUT_MS = 10_000;

/**
 * What an API key can be made of: visible ASCII, nothing else. A key holding a line break, a space or
 * a character outside it is one no transport can carry as a key (a real `fetch` throws on the header
 * before any request) — it is refused HERE, never sent, and named as exactly that
 * (`ANTHROPIC_KEY_UNSENDABLE`): not "Anthropic didn't accept it", not "Anthropic is unavailable".
 */
const KEY_SHAPE = /^[\x21-\x7E]+$/;

/** The key was never sent — the page's own failure, with the page's own sentence. Nothing to retry until the key changes. */
const KEY_UNSENDABLE: AnthropicModelsFailure = { code: ANTHROPIC_KEY_UNSENDABLE, message: ANTHROPIC_KEY_UNSENDABLE_SENTENCE, retryable: false };

/** The catalogue as models: ids and reviewed labels, and nothing known about what they admit. */
const CATALOGUE: readonly AnthropicModel[] = POPULAR_MODELS.anthropic.map(({ id, label }) => ({ id, name: label, levels: [], adaptive: false }));

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** The fetch that is out for the current generation, if any. Its promise never rejects. */
let inFlight: { controller: AbortController; promise: Promise<void> } | undefined;
/** A saved key waiting out the debounce; `settled` resolves when its fetch ends or it is superseded. */
let debounced: { timer: ReturnType<typeof setTimeout>; settled: Deferred } | undefined;
/** This generation's one unasked-for attempt was made (`ensureAnthropicModels` is once per generation). */
let attempted = false;

// ---------------------------------------------------------------------------------------------
// The gate and the fetch
// ---------------------------------------------------------------------------------------------

/**
 * Whether this page may ask Anthropic for the list at all (see the header). Every trigger passes
 * through here, so the host kit, the ChatGPT plan, the hub and a local model never list models.
 */
function mayList(): boolean {
  return modeStore.get() === 'byok' && byokKeyPresenceStore.get().anthropic && allows('brainSettings') && currentBrain().kind === 'settings';
}

const failureOf = (code: AnthropicErrorCode, retryable: boolean): AnthropicModelsFailure => ({
  code,
  message: ANTHROPIC_ERROR_SENTENCES[code],
  retryable,
});

/**
 * A failed RESULT (Anthropic, or the way to it, answered) as this store keeps it: one of the three
 * list codes, with the sentence looked up HERE by code — the result's own `message` is never read, so
 * no text from outside can enter the store.
 */
function namedFailure(result: Extract<AnthropicModelsResult, { ok: false }>): AnthropicModelsFailure {
  if (result.code === ANTHROPIC_ERROR_CODES.KEY_REJECTED) return failureOf(ANTHROPIC_ERROR_CODES.KEY_REJECTED, false);
  if (result.code === ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED) return failureOf(ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED, false);
  return failureOf(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, result.retryable);
}

type ListOutcome = { kind: 'no-key' } | { kind: 'models'; models: readonly AnthropicModel[] } | { kind: 'failed'; failure: AnthropicModelsFailure };

/**
 * `run` under the list's one timeout. The signal `run` is given aborts when the caller's does or when
 * the time is up; at the timeout this resolves `'timeout'` WITHOUT waiting for `run` to notice — a
 * transport that ignores an abort is not waited for either. The timer never outlives `run`.
 */
function withinTimeout<T>(signal: AbortSignal, run: (signal: AbortSignal) => Promise<T>): Promise<T | 'timeout'> {
  const bounded = new AbortController();
  const stop = (): void => bounded.abort();
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  return new Promise<T | 'timeout'>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      resolve('timeout');
    }, ANTHROPIC_MODELS_TIMEOUT_MS);
    run(bounded.signal)
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      });
  });
}

/**
 * One fetch. THE KEY LIVES IN THIS FRAME ONLY: read from the file now, trimmed, shape-checked, handed
 * to the adapter's list call over the platform's fetch (the desktop's native transport, the browser's
 * own) and gone when this returns. Never throws.
 */
async function listOnce(signal: AbortSignal): Promise<ListOutcome> {
  try {
    const key = (await getByokKey('anthropic'))?.trim();
    if (key === undefined || key === '') return { kind: 'no-key' };
    if (!KEY_SHAPE.test(key)) return { kind: 'failed', failure: KEY_UNSENDABLE };
    const platformFetch = getPlatform().fetchImpl;
    const fetchImpl: FetchLike = platformFetch ?? ((input, init) => globalThis.fetch(input, init));
    const result = await withinTimeout(signal, (bounded) => listAnthropicModels({ apiKey: key, fetch: fetchImpl, signal: bounded }));
    if (result === 'timeout') return { kind: 'failed', failure: failureOf(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, true) };
    if (!result.ok) return { kind: 'failed', failure: namedFailure(result) };
    // An account lists at least one model. A page with none Snug would store (every id malformed) is
    // a list that could not be read — never "your account has no models".
    if (result.models.length === 0) return { kind: 'failed', failure: failureOf(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false) };
    return { kind: 'models', models: result.models };
  } catch {
    // The user file could not be read, or the adapter threw against its contract: the thrown text is dropped.
    return { kind: 'failed', failure: failureOf(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, false) };
  }
}

async function fetchInto(generation: number, signal: AbortSignal): Promise<void> {
  const outcome = await listOnce(signal);
  // Superseded while it was out (a newer key, a file swap): the answer belongs to another key.
  if (signal.aborted || anthropicModelsStore.get().generation !== generation) return;
  const kept = anthropicModelsStore.get().models;
  if (outcome.kind === 'models') anthropicModelsStore.set({ generation, status: 'ready', models: outcome.models });
  else if (outcome.kind === 'no-key') anthropicModelsStore.set({ generation, status: 'idle' });
  else anthropicModelsStore.set({ generation, status: 'failed', ...(kept !== undefined ? { models: kept } : {}), failure: outcome.failure });
}

/** Ask now — or join the fetch already out. Resolves when it ended; never rejects; nothing happens behind a closed gate. */
function list(): Promise<void> {
  if (inFlight !== undefined) return inFlight.promise;
  if (!mayList()) return Promise.resolve();
  attempted = true;
  // A saved key still waiting out its debounce is answered by this fetch instead of a second one.
  const waiting = debounced;
  if (waiting !== undefined) {
    clearTimeout(waiting.timer);
    debounced = undefined;
  }
  const { generation, models } = anthropicModelsStore.get();
  const controller = new AbortController();
  const promise = fetchInto(generation, controller.signal).then(() => {
    if (inFlight?.controller === controller) inFlight = undefined;
    waiting?.settled.resolve();
  });
  inFlight = { controller, promise };
  anthropicModelsStore.set({ generation, status: 'loading', ...(models !== undefined ? { models } : {}) });
  return promise;
}

/** Stop everything that belongs to the generation that just ended; whoever waited on it is released. */
function supersede(): void {
  if (debounced !== undefined) {
    clearTimeout(debounced.timer);
    debounced.settled.resolve();
    debounced = undefined;
  }
  if (inFlight !== undefined) {
    inFlight.controller.abort();
    inFlight = undefined;
  }
  attempted = false;
}

// ---------------------------------------------------------------------------------------------
// The triggers
// ---------------------------------------------------------------------------------------------

/**
 * The Anthropic key this page works with may have changed: `'saved'` — the user saved (or cleared)
 * one; `'file'` — the file was swapped under the page (boot, import, a sync pull). Either way the list
 * fetched with the old key is dropped AT ONCE and a fetch still out is aborted. Only a saved key asks
 * for the new list, after the debounce; a file swap asks nothing (no boot egress).
 *
 * A FUNCTION DECLARATION on purpose — `state/mode.ts` calls it across an import cycle.
 */
export function anthropicKeyChanged(cause: 'saved' | 'file'): void {
  supersede();
  anthropicModelsStore.set({ generation: anthropicModelsStore.get().generation + 1, status: 'idle' });
  if (cause !== 'saved' || !mayList()) return;
  const settled = deferred();
  const timer = setTimeout(() => {
    if (debounced?.settled !== settled) return;
    debounced = undefined;
    void list().then(settled.resolve);
  }, ANTHROPIC_MODELS_DEBOUNCE_MS);
  debounced = { timer, settled };
}

/**
 * The first render of a picker that shows the list: fetch it, ONCE per generation. Later renders, a
 * list already there and a list that failed all ask nothing (a failed list is retried by a refresh or
 * a new key, never by a render loop). Safe to call from any surface in any mode — see `mayList`.
 */
export function ensureAnthropicModels(): Promise<void> {
  if (inFlight !== undefined) return inFlight.promise;
  if (debounced !== undefined) return debounced.settled.promise;
  if (attempted || anthropicModelsStore.get().status !== 'idle') return Promise.resolve();
  return list();
}

/** Settings opened: ask again, whatever is held (AC1). A fetch already out is joined, not doubled. */
export function refreshAnthropicModels(): Promise<void> {
  return list();
}

const realWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The bounded wait for a list ALREADY on its way (a fetch out, or a saved key's debounce and the fetch
 * behind it): it resolves when that list lands or after `ANTHROPIC_MODELS_READY_BOUND_MS`, whichever
 * comes first, and at once when nothing is on its way. It never asks Anthropic for anything itself,
 * and a list that failed or never answers never holds its caller. `wait` is injectable for the suites.
 */
export function anthropicModelsReadyBounded(wait: (ms: number) => Promise<void> = realWait): Promise<void> {
  const pending = debounced?.settled.promise ?? inFlight?.promise;
  if (pending === undefined) return Promise.resolve();
  return Promise.race([pending, wait(ANTHROPIC_MODELS_READY_BOUND_MS)]);
}

/**
 * What a key turn on Anthropic awaits before it reads the model's levels and ceiling (`state/effort.ts`).
 *
 * AN ATTENDED SEND IS A TRIGGER: when nothing has been asked for this key yet — a page reloaded, no
 * picker rendered — it asks NOW, exactly as a picker's first render would (`ensureAnthropicModels`:
 * once per generation, through the gate, joining a fetch or a debounce already out), so the stored
 * level and the ceiling ride the first send. The request goes to Anthropic at a moment the user is
 * sending to Anthropic anyway; a boot still asks nothing. A list that FAILED is not asked for again
 * by the next send (Settings opening or a new key asks again) — the turn goes without a level.
 *
 * AN UNATTENDED SEND STARTS NOTHING: nobody chose this moment, so a scheduled step never adds a
 * request of its own. Either kind then takes the bounded wait above, and never longer.
 */
export function anthropicModelsForSend(unattended: boolean, wait: (ms: number) => Promise<void> = realWait): Promise<void> {
  if (!unattended) void ensureAnthropicModels();
  return anthropicModelsReadyBounded(wait);
}

/**
 * Store-reactive read for a picker, asking for the list on its first render and again whenever the
 * key, the mode or the key's presence changes (each can open the gate; `ensureAnthropicModels` decides).
 */
export function useAnthropicModels(): AnthropicModelsState {
  const state = useStore(anthropicModelsStore);
  const mode = useStore(modeStore);
  const hasKey = useStore(byokKeyPresenceStore).anthropic;
  useEffect(() => {
    void ensureAnthropicModels();
  }, [state.generation, mode, hasKey]);
  return state;
}

// ---------------------------------------------------------------------------------------------
// The model choice — ONE derivation for the adapter arm, the send paths and every surface
// ---------------------------------------------------------------------------------------------

/** With nothing stored: the catalogue's default when the account lists it or no list exists, else the list's first (AC8). */
function defaultModelOf(account: readonly AnthropicModel[] | undefined): string {
  if (account === undefined || account.some((model) => model.id === ANTHROPIC_DEFAULT_MODEL)) return ANTHROPIC_DEFAULT_MODEL;
  return account[0]?.id ?? ANTHROPIC_DEFAULT_MODEL;
}

/**
 * The model a key turn runs on: the caller's (a per-app pin, resolved per send) → the
 * `providerModel:anthropic` row → the default above. An id the account does not (or no longer) list
 * is returned as given — the user chose it, and nothing here substitutes another (AC5).
 */
export function resolveAnthropicModel(explicit?: string): string {
  return explicit ?? providerModelsStore.get().anthropic ?? defaultModelOf(anthropicModelsStore.get().models);
}

/**
 * What the account's list says about one model — its levels, whether it admits adaptive thinking, and
 * its `maxTokens` / `maxInputTokens` ceilings — or `undefined` when this page has no list for the key
 * or the list does not have the id. Callers that budget a context read the ceilings from here.
 */
export function anthropicModelInfo(id: string | undefined): AnthropicModel | undefined {
  if (id === undefined) return undefined;
  return anthropicModelsStore.get().models?.find((model) => model.id === id);
}

/**
 * The thinking level a key turn carries (plan §6; AC2, AC7). An UNATTENDED turn (a scheduled step,
 * with or without tools) carries none, ever: nothing is sent and the model's own default applies —
 * nobody is watching the spend. An interactive turn carries the stored `providerEffort:anthropic`
 * row, read PER SEND, but only when the resolved model LISTS that level; with no list nothing is
 * known to be admitted, so nothing is sent. `undefined` means no level is sent.
 */
export function anthropicEffortFor(model: string | undefined, unattended: boolean): string | undefined {
  if (unattended) return undefined;
  const stored = anthropicEffortStore.get();
  if (stored === undefined) return undefined;
  return anthropicModelInfo(resolveAnthropicModel(model))?.levels.includes(stored) === true ? stored : undefined;
}

/**
 * What the adapter arm hands the Messages adapter beside the key and the fetch: the resolved model,
 * the account's facts about THAT model (the same id — the adapter drops facts about another), and the
 * level the caller read for this send. Typed to these three fields: a base URL can never ride here,
 * so a key turn always goes to the adapter's own pinned `api.anthropic.com`.
 */
export function anthropicTurnOptions(model: string | undefined, effort: string | undefined): Pick<AnthropicAdapterOptions, 'model' | 'modelInfo' | 'effort'> {
  const resolved = resolveAnthropicModel(model);
  const modelInfo = anthropicModelInfo(resolved);
  return {
    model: resolved,
    ...(modelInfo !== undefined ? { modelInfo } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
}

/** What every surface that offers a Claude model on the key renders from — see `anthropicModelView`. */
export interface AnthropicModelView {
  /** The models offered: the account's (API order) when this page has them, else the catalogue. */
  models: readonly AnthropicModel[];
  /** Whether `models` is the account's own list. `false` → the catalogue: say "not from your account". */
  fromAccount: boolean;
  /** The account's list, but the latest refresh failed — `failure` says why. */
  stale: boolean;
  /** The default: the stored `providerModel:anthropic` row, else `resolveAnthropicModel`'s fallback. */
  defaultId: string;
  /** The default's display name — the id itself when the offered models do not have it (never hidden). */
  defaultName: string;
  /** The model a think would run on — the pin when given, else the default — when the offered models have it. */
  resolved: AnthropicModel | undefined;
  /** That model's id when the offered models do NOT have it — said, never silently "default"; it still routes. */
  unlisted: string | undefined;
  /** The resolved model's levels — empty means no level control (and always empty off the catalogue). */
  levels: readonly string[];
  /** Why the last fetch failed, while that stands — the code to switch on and the sentence to show. */
  failure: AnthropicModelsFailure | undefined;
}

/** Pure over the store's state, so a surface re-renders from `useAnthropicModels()` — the `chatgptModelView` shape. */
export function anthropicModelView(state: AnthropicModelsState, stored: string | undefined, pin?: string): AnthropicModelView {
  const account = state.models;
  const models = account ?? CATALOGUE;
  const defaultId = stored ?? defaultModelOf(account);
  const chosen = pin ?? defaultId;
  const resolved = models.find((model) => model.id === chosen);
  return {
    models,
    fromAccount: account !== undefined,
    stale: account !== undefined && state.status === 'failed',
    defaultId,
    defaultName: models.find((model) => model.id === defaultId)?.name ?? defaultId,
    resolved,
    unlisted: resolved === undefined ? chosen : undefined,
    levels: resolved?.levels ?? [],
    failure: state.failure,
  };
}

/**
 * The model menu for one keyed provider: the account's list for Anthropic when this page has it
 * (`display_name` as the label — text from a network response: render it as text, never as markup),
 * else the reviewed catalogue; always the catalogue for OpenAI; nothing for the demo brain.
 */
export function byokModelOptions(provider: string, state: AnthropicModelsState = anthropicModelsStore.get()): readonly PopularModel[] {
  if (provider === 'anthropic' && state.models !== undefined) return state.models.map(({ id, name }) => ({ id, label: name }));
  return popularModelsFor(provider);
}

/** Test seam: drop the list, the fetch in flight and the debounce; the generation starts over. */
export function resetAnthropicModelsForTests(): void {
  supersede();
  anthropicModelsStore.set({ generation: 0, status: 'idle' });
}
