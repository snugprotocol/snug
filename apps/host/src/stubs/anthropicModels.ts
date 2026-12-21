// The kit's `state/anthropicModels.ts` (TASK-20261221-claude-key-models, slice 4): the page's list of
// the Claude models an ACCOUNT offers for the key the file holds — fetched from Anthropic with that
// key, kept in memory, read by the key option's pickers and by a key turn's adapter arm. THE KIT
// NEVER LISTS MODELS AND NEVER SENDS A KEY TURN: the real module's gate asks Anthropic nothing unless
// the brain is the file's own and the platform shows the brain settings, and every kit platform pins
// its brain (the host's, or the demo brain) and hides those settings (`hostCapabilities`:
// `brainSettings: false`). So in the kit the real module could only ever hold `{ status: 'idle' }`,
// offer the reviewed catalogue, and answer a send "no list, no level" — and its fetch path, with the
// adapters package's Models-API client behind it, was dead weight in a page with a byte ceiling.
//
// This stub gives exactly those answers. INERT where the kit does reach it — `state/mode.ts` calls
// `anthropicKeyChanged` on every hydrate, `state/effort.ts` awaits `anthropicModelsForSend` and reads
// `anthropicEffortFor` — and inert for the pickers' reads too (the real module's own answers with no
// list: the catalogue, marked not from the account), so a picker that ever rendered here would show
// what the real one shows with a closed gate. LOUD on the two calls only a key turn makes
// (`resolveAnthropicModel`, `anthropicTurnOptions` — the adapter's `anthropic` arm, which no pinned
// brain can reach): a throw beats a Claude turn the kit was never meant to send.
//
// `apps/host/vite.config.ts` swaps the module by resolved path; `kitDeadLanes.test.ts` §9 pins the
// swap, the closed gate under the kit's platform, this surface against the real module's answers, and
// mirrors its type surface with `expectTypeOf`. The playground and the desktop keep the real module.

import {
  ANTHROPIC_DEFAULT_MODEL,
  POPULAR_MODELS,
  popularModelsFor,
  type AnthropicAdapterOptions,
  type AnthropicErrorCode,
  type AnthropicModel,
  type PopularModel,
} from '@snugprotocol/adapters';

import type { Store } from '@playground/state/store.js';

/** The real module's page-own failure code and its sentence — kept by value; nothing here ever raises them. */
export const ANTHROPIC_KEY_UNSENDABLE = 'ANTHROPIC_KEY_UNSENDABLE';
export const ANTHROPIC_KEY_UNSENDABLE_SENTENCE =
  "This API key wasn't sent to Anthropic — it has a space, a line break or another character a key can't contain. Paste it again in Settings.";

export type AnthropicModelsFailureCode = AnthropicErrorCode | typeof ANTHROPIC_KEY_UNSENDABLE;

export interface AnthropicModelsFailure {
  code: AnthropicModelsFailureCode;
  message: string;
  retryable: boolean;
}

export interface AnthropicModelsState {
  generation: number;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  models?: readonly AnthropicModel[];
  failure?: AnthropicModelsFailure;
}

export interface AnthropicModelView {
  models: readonly AnthropicModel[];
  fromAccount: boolean;
  stale: boolean;
  defaultId: string;
  defaultName: string;
  resolved: AnthropicModel | undefined;
  unlisted: string | undefined;
  levels: readonly string[];
  failure: AnthropicModelsFailure | undefined;
}

/** The real module's three bounds — numbers the kit never waits. */
export const ANTHROPIC_MODELS_DEBOUNCE_MS = 500;
export const ANTHROPIC_MODELS_READY_BOUND_MS = 3_000;
export const ANTHROPIC_MODELS_TIMEOUT_MS = 10_000;

/** Nothing was ever asked, and nothing ever will be. */
const IDLE: AnthropicModelsState = { generation: 0, status: 'idle' };

/** A store that holds one value for good: a set is ignored, a subscriber is never called. */
export const anthropicModelsStore: Store<AnthropicModelsState> = {
  get: () => IDLE,
  set: () => undefined,
  subscribe: () => () => undefined,
};

const LOUD = 'the host kit sends no Claude key turn — its brain is pinned (state/anthropicModels is stubbed out, see apps/host/vite.config.ts)';

/** A key changed or the file was swapped: there is no list to drop and none to ask for. */
export function anthropicKeyChanged(_cause: 'saved' | 'file'): void {
  // Nothing held.
}

export function ensureAnthropicModels(): Promise<void> {
  return Promise.resolve();
}

export function refreshAnthropicModels(): Promise<void> {
  return Promise.resolve();
}

export function anthropicModelsReadyBounded(_wait?: (ms: number) => Promise<void>): Promise<void> {
  return Promise.resolve();
}

export function anthropicModelsForSend(_unattended: boolean, _wait?: (ms: number) => Promise<void>): Promise<void> {
  return Promise.resolve();
}

/** A constant needs no subscription and no effect — the hook-shaped name is kept for the surfaces that call it. */
export function useAnthropicModels(): AnthropicModelsState {
  return IDLE;
}

export function resolveAnthropicModel(_explicit?: string): string {
  throw new Error(LOUD);
}

/** No list, so nothing is known about any model. */
export function anthropicModelInfo(_id: string | undefined): AnthropicModel | undefined {
  return undefined;
}

/** No list, so no level is known to be admitted: nothing is sent. */
export function anthropicEffortFor(_model: string | undefined, _unattended: boolean): string | undefined {
  return undefined;
}

export function anthropicTurnOptions(_model: string | undefined, _effort: string | undefined): Pick<AnthropicAdapterOptions, 'model' | 'modelInfo' | 'effort'> {
  throw new Error(LOUD);
}

/** The real module's view with no list: the reviewed catalogue, not from the account, nothing failed. */
export function anthropicModelView(_state: AnthropicModelsState, stored: string | undefined, pin?: string): AnthropicModelView {
  const models: readonly AnthropicModel[] = POPULAR_MODELS.anthropic.map(({ id, label }) => ({ id, name: label, levels: [], adaptive: false }));
  const defaultId = stored ?? ANTHROPIC_DEFAULT_MODEL;
  const chosen = pin ?? defaultId;
  const resolved = models.find((model) => model.id === chosen);
  return {
    models,
    fromAccount: false,
    stale: false,
    defaultId,
    defaultName: models.find((model) => model.id === defaultId)?.name ?? defaultId,
    resolved,
    unlisted: resolved === undefined ? chosen : undefined,
    levels: [],
    failure: undefined,
  };
}

/** The reviewed catalogue for every provider — the real module's answer with no list. */
export function byokModelOptions(provider: string, _state?: AnthropicModelsState): readonly PopularModel[] {
  return popularModelsFor(provider);
}

export function resetAnthropicModelsForTests(): void {
  // Nothing was fetched, so there is nothing to drop.
}
