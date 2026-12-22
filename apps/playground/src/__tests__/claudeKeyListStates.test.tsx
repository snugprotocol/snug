// claudeKeyListStates.test.tsx — TASK-20261221-claude-key-models, slice 4 fix 1: what each picker SAYS
// in each state of the list (AC1, AC2, AC5, AC8), and what Settings' "try again" does to the keyboard.
//
// THE CLAIM ABOUT THE ACCOUNT. "(not on your account)" is a statement about what an account offers,
// so it may appear only when the list on screen IS the account's own list for the key the file holds
// now — the list this page fetched this session (fresh, being refreshed, or kept after a refresh
// failed). Whenever the list on screen is the reviewed CATALOGUE — no key, a key Anthropic has not
// answered for yet, a first fetch that failed, a NEW key whose own list has not landed — nobody knows
// what the account has: a chosen model the catalogue lacks reads "<id> (not listed)", stays selected,
// can be chosen and still routes, and nothing on the page says anything about the account. Pinned for
// every surface that can show the words — Settings, the brain chip's popover, the per-app pin, the
// builder's select — in every one of those states, and for the thinking-level control, whose levels
// are the account's facts too (no control over the catalogue; never the previous key's levels).
//
// The drift this catches: Settings and the chip passed "(not on your account)" unconditionally, so a
// model picked from the account's own list read "claude-opus-5-5 (not on your account)" offline —
// directly above "showing Snug's standard Claude models — not from your account."
//
// THE KEYBOARD AND THE SCREEN READER. Activating "try again" must not drop keyboard focus to
// `<body>`: the button stays mounted (busy, `aria-disabled`, never `disabled`) while Anthropic is
// asked again, is still the focused control when the retry fails again, and hands focus to the model
// select when the retry ends in anything that takes the button away. "asking Anthropic for your
// models…" is said in a live region that is THERE before it speaks (one inserted together with its
// text is not announced by every screen reader) — in Settings and in the chip's popover.
//
// Seams: the platform is set ONCE with the fake Anthropic as `fetchImpl`; the user db is the real
// in-memory one. No network, no real key.

import { ANTHROPIC_ERROR_CODES, ANTHROPIC_ERROR_SENTENCES, POPULAR_MODELS } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setPlatform } from '../platform/platform.js';
import { BuilderModelSelect } from '../run/BuilderModelSelect.js';
import { ModelSelect, byokModelGroup } from '../run/ModelSelect.js';
import {
  ANTHROPIC_KEY_UNSENDABLE,
  ANTHROPIC_MODELS_DEBOUNCE_MS,
  anthropicModelView,
  anthropicModelsStore,
  refreshAnthropicModels,
  resetAnthropicModelsForTests,
  resolveAnthropicModel,
  type AnthropicModelsState,
} from '../state/anthropicModels.js';
import { appModelStore, appProviderStore, resolveModelForApp, setAppPin } from '../state/appModel.js';
import { builderPickStore } from '../state/builderModel.js';
import {
  anthropicEffortStore,
  byokKeyPresenceStore,
  modeStore,
  modelStore,
  providerChoiceStore,
  providerModelsStore,
  providerStore,
  setByokKey,
} from '../state/mode.js';
import { ollamaStore } from '../state/ollama.js';
import { webgpuStore, webllmFlagStore } from '../state/webllm.js';
import { CLAUDE_KEY_COPY, claudeUnlistedSuffix } from '../ui/claudeKeyCopy.js';
import { BrainChip } from '../views/BrainChip.js';
import { SettingsView } from '../views/SettingsView.js';
import {
  ACCOUNT_MODELS,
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
} from './anthropicModelsTestHelper.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const anthropic = fakeAnthropic();

setPlatform({
  kind: 'web',
  capabilities: { subscriptionMode: true, hubSyncOrigin: false, lanHttpPrivate: false },
  fetchImpl: anthropic.fetchImpl,
});

const APP = 'app-claude-key-states';
const ACCOUNT_NAMES = ['Claude Opus 5.5', 'Claude Sonnet 5', 'Claude Haiku 4.5'];
const CATALOGUE_NAMES = POPULAR_MODELS.anthropic.map((model) => model.label);
/** A model no list here has: not the catalogue's, not the account's. */
const RETIRED = 'claude-retired-1';
const UNAVAILABLE = ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE];
/** The words under test, by value — a reworded claim reds here. */
const ON_ACCOUNT = '(not on your account)';
const NOT_LISTED = '(not listed)';
/** What nothing on the page may say while the list on screen is not the account's own. */
const CLAIM = 'not on your account';

let db: UserDb;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

/** Time passes (the debounce, the user db's write-throughs, every chained promise) inside `act`. */
async function tick(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function mount(tree: React.ReactElement): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter>{tree}</MemoryRouter>);
  });
  await tick();
  await tick();
}

async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = undefined;
  root = undefined;
}

const byId = <T extends Element = HTMLElement>(id: string): T | null => (document.querySelector(`[data-testid="${id}"]`) as T | null) ?? null;
const textOf = (id: string): string | undefined => byId(id)?.textContent ?? undefined;
const labels = (select: HTMLSelectElement | null): string[] => Array.from(select?.options ?? []).map((option) => option.textContent ?? '');
/** The rows a user can choose (a failure's sentence is a row that cannot be). */
const choosable = (select: HTMLSelectElement | null): string[] =>
  Array.from(select?.options ?? [])
    .filter((option) => !option.disabled)
    .map((option) => option.textContent ?? '');

async function click(element: Element | null): Promise<void> {
  if (element === null) throw new Error('nothing to click');
  await act(async () => {
    (element as HTMLElement).click();
  });
  await tick();
  await tick();
}

/** A user types (or pastes) into an input. */
async function type(input: HTMLInputElement | null, value: string): Promise<void> {
  if (input === null) throw new Error('no input to type into');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await tick();
}

/** Anthropic is asked again and has not answered. */
async function refreshOut(): Promise<void> {
  await act(async () => {
    void refreshAnthropicModels();
  });
  await tick();
}

/** What "Anthropic" answers is settled by hand, inside `act`. */
async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
  });
  await tick();
  await tick();
}

const unanswered = (): Promise<Response> => new Promise<Response>(() => undefined);
const page = (): string => document.body.textContent ?? '';
const keyInput = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('#byok-key-anthropic');
const settingsModel = (): HTMLSelectElement | null => byId<HTMLSelectElement>('provider-model-anthropic');

// ---------------------------------------------------------------------------------------------
// The four surfaces that can show the words
// ---------------------------------------------------------------------------------------------

interface Surface {
  name: string;
  /** Render the surface — and open it, where it is something a user opens. */
  show: () => Promise<void>;
  /** Its model select. */
  select: () => HTMLSelectElement | null;
  /** The user's choice, stored the way this surface's choice is stored. */
  choose: (id: string) => void;
  /** The select's value for a chosen id. */
  valueOf: (id: string) => string;
  /** The model a turn made from this surface's choice runs on. */
  routed: () => string;
  /** How this surface says the list on screen is the catalogue, once a fetch has failed. */
  catalogueLabel: () => string | undefined;
  catalogueWords: string;
}

/** The Claude group's label in a header select — where those two say what list they show. */
const groupLabel = (select: HTMLSelectElement | null): string | undefined => select?.querySelector('optgroup')?.label;

const SURFACES: readonly Surface[] = [
  {
    name: 'Settings',
    show: () => mount(<SettingsView />),
    select: settingsModel,
    choose: (id) => providerModelsStore.set({ anthropic: id }),
    valueOf: (id) => id,
    routed: () => resolveAnthropicModel(),
    catalogueLabel: () => textOf('anthropic-models-note'),
    catalogueWords: CLAUDE_KEY_COPY.catalogue,
  },
  {
    name: 'the brain chip’s popover',
    show: async () => {
      await mount(<BrainChip />);
      await click(byId('brain-chip'));
    },
    select: () => byId<HTMLSelectElement>('brain-menu-model-select'),
    choose: (id) => providerModelsStore.set({ anthropic: id }),
    valueOf: (id) => id,
    routed: () => resolveAnthropicModel(),
    catalogueLabel: () => textOf('brain-menu-models-note'),
    catalogueWords: CLAUDE_KEY_COPY.catalogue,
  },
  {
    name: 'the per-app pin (run header)',
    show: () => mount(<ModelSelect appId={APP} />),
    select: () => byId<HTMLSelectElement>('app-model-select'),
    choose: (id) => setAppPin(APP, { provider: 'anthropic', model: id }),
    valueOf: (id) => `anthropic:${id}`,
    routed: () => resolveAnthropicModel(resolveModelForApp(APP)),
    catalogueLabel: () => groupLabel(byId<HTMLSelectElement>('app-model-select')),
    catalogueWords: `Anthropic (${CLAUDE_KEY_COPY.catalogueGroup})`,
  },
  {
    name: 'the builder’s select',
    show: () => mount(<BuilderModelSelect />),
    select: () => byId<HTMLSelectElement>('builder-model-select'),
    choose: (id) => builderPickStore.set({ provider: 'anthropic', model: id }),
    valueOf: (id) => `anthropic:${id}`,
    routed: () => resolveAnthropicModel(builderPickStore.get()?.model),
    catalogueLabel: () => groupLabel(byId<HTMLSelectElement>('builder-model-select')),
    catalogueWords: `Anthropic (${CLAUDE_KEY_COPY.catalogueGroup})`,
  },
];

/** Every thinking-level control a Claude key surface can render (the two header selects have none). */
const levelControls = (): Element[] => Array.from(document.querySelectorAll('[data-testid="provider-effort-anthropic"], [data-testid="brain-menu-effort"]'));

const optionFor = (surface: Surface, id: string): HTMLOptionElement | undefined =>
  Array.from(surface.select()?.options ?? []).find((option) => option.value === surface.valueOf(id));

/**
 * THE CATALOGUE IS ON SCREEN: the chosen model is shown as the chosen model — "(not listed)", a fact
 * about the list on screen — selected, choosable and routed; nothing on the page says anything about
 * the account; and no thinking-level control exists (nothing is known about any model).
 */
function expectNoClaim(surface: Surface, id: string): void {
  const select = surface.select();
  expect(select, `${surface.name}: the select is there`).not.toBeNull();
  expect(anthropicModelsStore.get().models, 'this page holds no list for the key').toBeUndefined();
  // The list on screen is the catalogue, and the chosen model is its one extra row.
  expect(choosable(select).slice(1)).toEqual([...CATALOGUE_NAMES, `${id} ${NOT_LISTED}`]);
  const option = optionFor(surface, id);
  expect(option?.textContent).toBe(`${id} ${NOT_LISTED}`);
  expect(option?.disabled).toBe(false);
  expect(select?.value).toBe(surface.valueOf(id));
  expect(surface.routed()).toBe(id);
  expect(page()).not.toContain(CLAIM);
  expect(levelControls()).toEqual([]);
}

/** THE ACCOUNT'S OWN LIST for this key is on screen: a model it lacks is said to be not on the account — and still chosen, still routed. */
function expectClaim(surface: Surface, id: string): void {
  const select = surface.select();
  expect(anthropicModelsStore.get().models, 'this page holds the account’s list').toBeDefined();
  expect(choosable(select).slice(1)).toEqual([...ACCOUNT_NAMES, `${id} ${ON_ACCOUNT}`]);
  const option = optionFor(surface, id);
  expect(option?.textContent).toBe(`${id} ${ON_ACCOUNT}`);
  expect(option?.disabled).toBe(false);
  expect(select?.value).toBe(surface.valueOf(id));
  expect(surface.routed()).toBe(id);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetAnthropicModelsForTests();
  anthropic.reset();
  localStorage.clear();
  db = await installTestUserDb();
  db.setSecret('byok:anthropic', FAKE_KEY);
  byokKeyPresenceStore.set({ anthropic: true, openai: false });
  modeStore.set('byok');
  providerStore.set('anthropic');
  providerChoiceStore.set(undefined);
  providerModelsStore.set({});
  anthropicEffortStore.set(undefined);
  modelStore.set(undefined);
  appModelStore.set({});
  appProviderStore.set({});
  builderPickStore.set(undefined);
  ollamaStore.set('unknown');
  webllmFlagStore.set(false);
  webgpuStore.set('unknown');
});

afterEach(async () => {
  await unmount();
  resetAnthropicModelsForTests();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
// The words, and the one rule that picks them
// ---------------------------------------------------------------------------------------------

describe('"(not on your account)" is said only over the account’s own list for the current key', () => {
  it('the two phrases are these', () => {
    expect(CLAUDE_KEY_COPY.unlisted).toBe(ON_ACCOUNT);
    expect(CLAUDE_KEY_COPY.notListed).toBe(NOT_LISTED);
  });

  it('the rule, over every state the store can hold: the claim needs a list; without one the id is only "not listed"', () => {
    const models = [{ id: SONNET, name: 'Claude Sonnet 5', levels: ['low'], adaptive: true }];
    const failure = { code: ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, message: UNAVAILABLE, retryable: true };
    const without: AnthropicModelsState[] = [
      { generation: 1, status: 'idle' },
      { generation: 1, status: 'loading' },
      { generation: 1, status: 'failed', failure },
    ];
    const withList: AnthropicModelsState[] = [
      { generation: 1, status: 'ready', models },
      { generation: 1, status: 'loading', models },
      { generation: 1, status: 'failed', models, failure },
    ];
    for (const state of without) expect(claudeUnlistedSuffix(anthropicModelView(state, RETIRED)), state.status).toBe(NOT_LISTED);
    for (const state of withList) expect(claudeUnlistedSuffix(anthropicModelView(state, RETIRED)), state.status).toBe(ON_ACCOUNT);
  });

  it('a provider whose key is gone makes no claim about an account — whatever list a page might hold', () => {
    const held: AnthropicModelsState = { generation: 1, status: 'ready', models: [{ id: SONNET, name: 'Claude Sonnet 5', levels: [], adaptive: false }] };
    expect(byokModelGroup('anthropic', held, OPUS, true).options.at(-1)).toEqual({ id: OPUS, label: `${OPUS} ${NOT_LISTED}` });
    // With the key there, the same list makes the claim.
    expect(byokModelGroup('anthropic', held, OPUS, false).options.at(-1)).toEqual({ id: OPUS, label: `${OPUS} ${ON_ACCOUNT}` });
    // OpenAI has no account list at all: its catalogue's words, as before.
    expect(byokModelGroup('openai', held, 'gpt-retired', false).options.at(-1)).toEqual({ id: 'gpt-retired', label: `gpt-retired ${NOT_LISTED}` });
  });
});

describe.each(SURFACES)('$name: what a chosen model the list lacks is called, state by state', (surface) => {
  it('a key Anthropic has not answered for yet — the catalogue is on screen: "(not listed)", chosen, routed, and no word about the account', async () => {
    anthropic.models = unanswered;
    // The model a user picks from their account's own list — which the catalogue does not carry.
    surface.choose(OPUS);
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('loading');
    expect(anthropic.modelCalls()).toHaveLength(1);
    expectNoClaim(surface, OPUS);
  });

  it.each([
    {
      name: 'Anthropic unreachable',
      answer: (): Response => {
        throw new TypeError('Failed to fetch');
      },
    },
    { name: 'a 503', answer: (): Response => new Response('{}', { status: 503 }) },
    { name: 'a key Anthropic refused (401)', answer: (): Response => new Response('{}', { status: 401 }) },
  ])('the first fetch failed ($name) — the catalogue is on screen, and labelled: "(not listed)", chosen, routed, and no word about the account', async ({ answer }) => {
    anthropic.models = answer;
    surface.choose(OPUS);
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('failed');
    expectNoClaim(surface, OPUS);
    expect(surface.catalogueLabel()).toBe(surface.catalogueWords);
  });

  it('a key that cannot be sent at all (the page’s own failure — Anthropic is never asked) — the catalogue is on screen, and labelled: "(not listed)", chosen, routed, and no word about the account', async () => {
    db.setSecret('byok:anthropic', `${FAKE_KEY.slice(0, 20)} ${FAKE_KEY.slice(20)}`);
    surface.choose(OPUS);
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('failed');
    expect(anthropicModelsStore.get().failure?.code).toBe(ANTHROPIC_KEY_UNSENDABLE);
    expect(anthropic.modelCalls()).toHaveLength(0);
    expectNoClaim(surface, OPUS);
    expect(surface.catalogueLabel()).toBe(surface.catalogueWords);
  });

  it('the account’s own list for this key — fresh, while it is refreshed, and kept after a refresh failed: "(not on your account)"', async () => {
    surface.choose(RETIRED);
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('ready');
    expectClaim(surface, RETIRED);

    // A refresh is out: what is on screen is still this key's own list.
    const refresh = deferredResponse();
    anthropic.models = () => refresh.promise;
    await refreshOut();
    expect(anthropicModelsStore.get().status).toBe('loading');
    expectClaim(surface, RETIRED);

    // The refresh failed: this session's list is kept — the account's, for this key.
    await settle(() => refresh.resolve(new Response('{}', { status: 503 })));
    expect(anthropicModelsStore.get().status).toBe('failed');
    expectClaim(surface, RETIRED);
  });

  it('a NEW key: the list the previous key fetched is never used to say what the new account has', async () => {
    surface.choose(RETIRED);
    await surface.show();
    expectClaim(surface, RETIRED);

    // A refresh for the OLD key is still out when the new key is saved.
    const lateOld = deferredResponse();
    anthropic.models = () => lateOld.promise;
    await refreshOut();
    const asked = anthropic.modelCalls().length;
    const answerNew = deferredResponse();
    anthropic.models = () => answerNew.promise;
    await act(async () => {
      await setByokKey('anthropic', OTHER_FAKE_KEY);
    });

    // AT ONCE — before the new key has been asked for anything.
    expect(anthropic.modelCalls()).toHaveLength(asked);
    expect(anthropicModelsStore.get().status).toBe('idle');
    expectNoClaim(surface, RETIRED);

    // The old key's answer lands late. It is another account's list: it never reaches the screen.
    await settle(() => lateOld.resolve(modelsPage(ACCOUNT_MODELS)));
    expectNoClaim(surface, RETIRED);

    // The new key's own list is on its way.
    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await tick();
    expect(anthropic.modelCalls()).toHaveLength(asked + 1);
    expect(header(anthropic.modelCalls().at(-1), 'x-api-key')).toBe(OTHER_FAKE_KEY);
    expect(anthropicModelsStore.get().status).toBe('loading');
    expectNoClaim(surface, RETIRED);

    // The new account DOES list the model: it is shown by that account's name for it. Saying it was
    // "not on your account" at any moment before this would have been false.
    await settle(() => answerNew.resolve(modelsPage([...ACCOUNT_MODELS, rawModel(RETIRED, 'Claude Retired (the new account has it)', ['low'], true)])));
    expect(anthropicModelsStore.get().status).toBe('ready');
    expect(optionFor(surface, RETIRED)?.textContent).toBe('Claude Retired (the new account has it)');
    expect(surface.select()?.value).toBe(surface.valueOf(RETIRED));
    expect(page()).not.toContain(CLAIM);
    expect(page()).not.toContain(NOT_LISTED);
  });

  it('a new key whose first fetch fails: still the catalogue, still no word about the account', async () => {
    surface.choose(RETIRED);
    await surface.show();
    expectClaim(surface, RETIRED);
    anthropic.models = () => new Response('{}', { status: 503 });
    await act(async () => {
      await setByokKey('anthropic', OTHER_FAKE_KEY);
    });
    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await tick();
    expect(anthropicModelsStore.get().status).toBe('failed');
    expectNoClaim(surface, RETIRED);
    expect(surface.catalogueLabel()).toBe(surface.catalogueWords);
  });
});

describe('no key: nothing on any surface says anything about an account', () => {
  beforeEach(() => {
    db.deleteSecret('byok:anthropic');
    providerModelsStore.set({ anthropic: OPUS });
  });

  it('Settings: no Claude model row and no level row at all — only the key field', async () => {
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    providerStore.set('mock');
    anthropicEffortStore.set('max');
    await mount(<SettingsView />);
    expect(keyInput()).not.toBeNull();
    expect(settingsModel()).toBeNull();
    expect(levelControls()).toEqual([]);
    expect(page()).not.toContain(CLAIM);
    expect(page()).not.toContain(OPUS);
    expect(anthropic.calls).toHaveLength(0);
  });

  it('the brain chip: its popover carries no Claude model control', async () => {
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    providerStore.set('mock');
    await mount(<BrainChip />);
    expect(page()).not.toContain(CLAIM);
    await click(byId('brain-chip'));
    expect(byId('brain-chip')?.getAttribute('data-brain')).toBe('demo');
    expect(byId('brain-menu')).not.toBeNull();
    expect(byId('brain-menu-model-select')).toBeNull();
    expect(levelControls()).toEqual([]);
    expect(page()).not.toContain(CLAIM);
    expect(anthropic.calls).toHaveLength(0);
  });

  it('the per-app pin: a Claude pin whose key is gone is "(not listed)" under "key missing" — selected, routed, and nothing asked', async () => {
    db.setSecret('byok:openai', 'sk-openai-fake-0123456789');
    byokKeyPresenceStore.set({ anthropic: false, openai: true });
    providerStore.set('openai');
    setAppPin(APP, { provider: 'anthropic', model: OPUS });
    await mount(<ModelSelect appId={APP} />);
    const select = byId<HTMLSelectElement>('app-model-select');
    expect(Array.from(select?.querySelectorAll('optgroup') ?? []).map((group) => group.label)).toEqual(['Anthropic (key missing)', 'OpenAI']);
    expect(Array.from(select?.querySelector('optgroup')?.querySelectorAll('option') ?? []).map((option) => option.textContent)).toEqual([...CATALOGUE_NAMES, `${OPUS} ${NOT_LISTED}`]);
    expect(select?.value).toBe(`anthropic:${OPUS}`);
    expect(resolveModelForApp(APP)).toBe(OPUS);
    expect(page()).not.toContain(CLAIM);
    expect(anthropic.calls).toHaveLength(0);
  });

  it('the builder’s select: no Claude group, so no Claude words', async () => {
    db.setSecret('byok:openai', 'sk-openai-fake-0123456789');
    byokKeyPresenceStore.set({ anthropic: false, openai: true });
    providerStore.set('openai');
    builderPickStore.set({ provider: 'anthropic', model: OPUS });
    await mount(<BuilderModelSelect />);
    const select = byId<HTMLSelectElement>('builder-model-select');
    expect(Array.from(select?.querySelectorAll('optgroup') ?? []).map((group) => group.label)).toEqual(['OpenAI']);
    expect(page()).not.toContain(CLAIM);
    expect(anthropic.calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
// The thinking level — the account's facts about a model, under the same rule
// ---------------------------------------------------------------------------------------------

const LEVEL_SURFACES = [
  { name: 'Settings', show: SURFACES[0]!.show, level: () => byId<HTMLSelectElement>('provider-effort-anthropic') },
  { name: 'the brain chip’s popover', show: SURFACES[1]!.show, level: () => byId<HTMLSelectElement>('brain-menu-effort') },
] as const;

describe.each(LEVEL_SURFACES)('$name: the level control is offered only from the current key’s own list', (surface) => {
  it('no control while Anthropic has not answered for this key — and the stored level is kept, not cleared', async () => {
    anthropic.models = unanswered;
    providerModelsStore.set({ anthropic: SONNET });
    anthropicEffortStore.set('high');
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('loading');
    expect(surface.level()).toBeNull();
    expect(anthropicEffortStore.get()).toBe('high');
  });

  it('no control after a first fetch that failed', async () => {
    anthropic.models = () => {
      throw new TypeError('Failed to fetch');
    };
    providerModelsStore.set({ anthropic: SONNET });
    anthropicEffortStore.set('high');
    await surface.show();
    expect(anthropicModelsStore.get().status).toBe('failed');
    expect(surface.level()).toBeNull();
    expect(anthropicEffortStore.get()).toBe('high');
  });

  it('the account’s list: the chosen model’s own levels, with the stored one chosen — also while refreshed and after a failed refresh', async () => {
    providerModelsStore.set({ anthropic: OPUS });
    anthropicEffortStore.set('max');
    await surface.show();
    expect(labels(surface.level())).toEqual(['model default', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(surface.level()?.value).toBe('max');
    const refresh = deferredResponse();
    anthropic.models = () => refresh.promise;
    await refreshOut();
    expect(surface.level()?.value).toBe('max');
    await settle(() => refresh.resolve(new Response('{}', { status: 503 })));
    expect(anthropicModelsStore.get().status).toBe('failed');
    expect(labels(surface.level())).toEqual(['model default', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(surface.level()?.value).toBe('max');
  });

  it('a NEW key: the previous key’s levels are gone at once, and the control comes back with the new account’s levels only', async () => {
    providerModelsStore.set({ anthropic: OPUS });
    anthropicEffortStore.set('max');
    await surface.show();
    expect(surface.level()?.value).toBe('max');

    const answerNew = deferredResponse();
    anthropic.models = () => answerNew.promise;
    await act(async () => {
      await setByokKey('anthropic', OTHER_FAKE_KEY);
    });
    // At once, and while the new key's list is on its way: nothing is known about the model.
    expect(surface.level()).toBeNull();
    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await tick();
    expect(anthropicModelsStore.get().status).toBe('loading');
    expect(surface.level()).toBeNull();

    // On the new account the same model has one level: the control offers that one, and the stored
    // "max" — which this account's model does not have — is not shown as chosen.
    await settle(() => answerNew.resolve(modelsPage([rawModel(OPUS, 'Claude Opus 5.5', ['low'], true), rawModel(HAIKU, 'Claude Haiku 4.5', [], false)])));
    expect(labels(surface.level())).toEqual(['model default', 'low']);
    expect(surface.level()?.value).toBe('');
    expect(anthropicEffortStore.get()).toBe('max');
  });
});

// ---------------------------------------------------------------------------------------------
// Settings: "try again" and the keyboard
// ---------------------------------------------------------------------------------------------

describe('Settings: "try again" never drops keyboard focus to <body>', () => {
  const retry = (): HTMLButtonElement | null => byId<HTMLButtonElement>('anthropic-models-retry');
  const unreachable = (): Response => {
    throw new TypeError('Failed to fetch');
  };

  /** Settings open on a list Anthropic could not be reached for, with the keyboard on "try again". */
  async function focusedOnRetry(): Promise<HTMLButtonElement> {
    anthropic.models = unreachable;
    await mount(<SettingsView />);
    const button = retry();
    if (button === null) throw new Error('no "try again"');
    button.focus();
    expect(document.activeElement).toBe(button);
    anthropic.calls.length = 0;
    return button;
  }

  it('while Anthropic is asked again the SAME button stays, focused — busy and aria-disabled, never `disabled` — and a second press asks nothing more', async () => {
    const button = await focusedOnRetry();
    const again = deferredResponse();
    anthropic.models = () => again.promise;
    await click(button);

    expect(anthropicModelsStore.get().status).toBe('loading');
    expect(retry(), 'the same node, not a new one').toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe(CLAUDE_KEY_COPY.retry);
    // What is happening is said — and the failure that is being retried is not, meanwhile.
    expect(textOf('anthropic-models-loading')).toBe(CLAUDE_KEY_COPY.loading);
    expect(byId('anthropic-models-failure')).toBeNull();
    expect(anthropic.modelCalls()).toHaveLength(1);
    await click(button);
    await click(button);
    expect(anthropic.modelCalls()).toHaveLength(1);

    // It fails AGAIN: the same button, still focused, and ready for another press.
    await settle(() => again.reject(new TypeError('Failed to fetch')));
    expect(textOf('anthropic-models-failure')).toBe(UNAVAILABLE);
    expect(retry()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    expect(textOf('anthropic-models-loading')).toBe('');
    anthropic.models = unreachable;
    await click(button);
    expect(anthropic.modelCalls()).toHaveLength(2);
    expect(retry()).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  it('when the retry works the button goes — and focus is on the model select, which now holds the account’s list', async () => {
    const button = await focusedOnRetry();
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await click(button);
    expect(anthropicModelsStore.get().status).toBe('ready');
    expect(retry()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(settingsModel());
    expect(labels(settingsModel()).slice(1)).toEqual(ACCOUNT_NAMES);
  });

  it('when the retry is answered by a refusal — a key is not fixed by another try, so the button goes — focus is on the model select', async () => {
    const button = await focusedOnRetry();
    anthropic.models = () => new Response('{}', { status: 401 });
    await click(button);
    expect(anthropicModelsStore.get().failure?.code).toBe(ANTHROPIC_ERROR_CODES.KEY_REJECTED);
    expect(retry()).toBeNull();
    expect(document.activeElement).toBe(settingsModel());
  });

  it('focus that is somewhere else stays there: a retry that works does not pull it to the model select', async () => {
    const button = await focusedOnRetry();
    keyInput()!.focus();
    anthropic.models = () => modelsPage(ACCOUNT_MODELS);
    await click(button);
    expect(retry()).toBeNull();
    expect(document.activeElement).toBe(keyInput());
  });

  it('with this session’s earlier list on screen: the retry says it is asking, keeps the list, and keeps focus', async () => {
    await act(async () => {
      await refreshAnthropicModels();
    });
    anthropic.models = () => new Response('{}', { status: 503 });
    await mount(<SettingsView />);
    expect(textOf('anthropic-models-note')).toBe(CLAUDE_KEY_COPY.stale);
    const button = retry()!;
    button.focus();
    const again = deferredResponse();
    anthropic.models = () => again.promise;
    await click(button);
    expect(textOf('anthropic-models-loading')).toBe(CLAUDE_KEY_COPY.loading);
    expect(labels(settingsModel()).slice(1)).toEqual(ACCOUNT_NAMES);
    expect(document.activeElement).toBe(button);
    await settle(() => again.resolve(modelsPage(ACCOUNT_MODELS)));
    expect(retry()).toBeNull();
    expect(textOf('anthropic-models-loading')).toBe('');
    expect(document.activeElement).toBe(settingsModel());
  });
});

// ---------------------------------------------------------------------------------------------
// The asking state — a live region that is there before it speaks
// ---------------------------------------------------------------------------------------------

describe('"asking Anthropic for your models…" is the changing TEXT of a region already on the page', () => {
  it('Settings: the status region exists, empty and out of the layout, before the first request — then says it is asking — then is empty again; one node throughout', async () => {
    db.deleteSecret('byok:anthropic');
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    providerStore.set('mock');
    const first = deferredResponse();
    anthropic.models = () => first.promise;
    await mount(<SettingsView />);
    expect(byId('anthropic-models-loading')).toBeNull();

    await type(keyInput(), FAKE_KEY);
    // The key is saved and nothing has been asked yet (the debounce): the region is already there, silent.
    const region = byId('anthropic-models-loading');
    expect(region).not.toBeNull();
    expect(anthropic.modelCalls()).toHaveLength(0);
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.textContent).toBe('');
    expect(region?.className).toBe('visually-hidden');

    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await tick();
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(byId('anthropic-models-loading'), 'the same node — its text changed').toBe(region);
    expect(region?.textContent).toBe(CLAUDE_KEY_COPY.loading);
    expect(region?.className).toBe('hint');

    await settle(() => first.resolve(modelsPage(ACCOUNT_MODELS)));
    expect(byId('anthropic-models-loading')).toBe(region);
    expect(region?.textContent).toBe('');
    expect(region?.className).toBe('visually-hidden');
    expect(labels(settingsModel()).slice(1)).toEqual(ACCOUNT_NAMES);
  });

  it('Settings: a refresh over a list already on screen says nothing (nothing on screen is in doubt)', async () => {
    await act(async () => {
      await refreshAnthropicModels();
    });
    anthropic.models = unanswered;
    await mount(<SettingsView />);
    expect(anthropicModelsStore.get().status).toBe('loading');
    expect(textOf('anthropic-models-loading')).toBe('');
  });

  it('the chip’s popover: says it is asking while the first answer is on its way, in one status region that outlives the answer', async () => {
    const first = deferredResponse();
    anthropic.models = () => first.promise;
    await mount(<BrainChip />);
    expect(byId('brain-menu-models-loading')).toBeNull();
    await click(byId('brain-chip'));
    const region = byId('brain-menu-models-loading');
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.textContent).toBe(CLAUDE_KEY_COPY.loading);
    expect(region?.className).toBe('brain-menu-hint');
    expect(byId('brain-menu-models-failure')).toBeNull();

    await settle(() => first.resolve(modelsPage(ACCOUNT_MODELS)));
    expect(byId('brain-menu-models-loading')).toBe(region);
    expect(region?.textContent).toBe('');
    expect(region?.className).toBe('visually-hidden');
    expect(labels(byId<HTMLSelectElement>('brain-menu-model-select')).slice(1)).toEqual(ACCOUNT_NAMES);
  });

  it('the chip’s popover: a first fetch that fails is the failure’s to say — the asking region falls silent', async () => {
    anthropic.models = () => new Response('{}', { status: 503 });
    await mount(<BrainChip />);
    await click(byId('brain-chip'));
    expect(textOf('brain-menu-models-failure')).toBe(UNAVAILABLE);
    expect(textOf('brain-menu-models-loading')).toBe('');
  });
});
