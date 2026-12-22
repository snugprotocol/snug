// claudeKeyPickers.test.tsx — TASK-20261221-claude-key-models, slice 4: every picker offers the
// account's Claude models and, where the chosen model has them, its thinking levels (plan §8, §9;
// AC1, AC2, AC4, AC5, AC6, AC8). Settings' Anthropic rows, the brain chip's popover, the per-app
// model pin in the run header and the builder's model select — rendered for real, over the page's
// own stores, with a fake Anthropic behind the platform's `fetchImpl`.
//
// Pinned, each with the drift it catches:
//   - SAVING A KEY IS ONE ACT (AC8): a key typed into Settings shows the account's models at once —
//     API order, `display_name` as the label — with no reload and no second step;
//   - THE LEVEL CONTROL IS THE MODEL'S (AC2): only the levels the chosen model marks supported, plus
//     "model default"; no control for a model with none; a stored level the model lacks is shown as
//     what is sent — the model's default — never as chosen;
//   - A FAILED LIST IS NAMED WHERE THE USER LOOKS (AC5), by `failure.message` EXACTLY as page state
//     holds it (the adapter's sentence for 401 / 403 / unavailable, the page's own for a key never
//     sent), with this session's last list or else the catalogue offered and LABELLED; in the two
//     header selects the sentence is the Claude group's last row — one that cannot be chosen — and
//     the select's description; a model the ACCOUNT'S OWN list lacks is shown "(not on your
//     account)", stays selected and still routes (over the catalogue the same id reads "(not
//     listed)" — the rule and its states are `claudeKeyListStates.test.tsx`'s);
//   - SETTINGS OPENING ASKS AGAIN (AC1); the CHIP AT REST ASKS NOTHING — its popover opening does;
//     a picker that renders nothing (the demo brain chosen with a key still saved) asks nothing;
//   - ONE LIST, EVERY PICKER (AC4): the chip's popover and both selects list the same models, and the
//     inherit labels name the account's `display_name`, not the catalogue's;
//   - `display_name` IS TEXT: markup in a name is never parsed;
//   - C1: the key is in no rendered node but its own input — even when Anthropic's answer echoes it.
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
import { ModelSelect } from '../run/ModelSelect.js';
import {
  ANTHROPIC_KEY_UNSENDABLE_SENTENCE,
  ANTHROPIC_MODELS_DEBOUNCE_MS,
  anthropicModelsStore,
  refreshAnthropicModels,
  resetAnthropicModelsForTests,
  resolveAnthropicModel,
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
} from '../state/mode.js';
import { ollamaStore } from '../state/ollama.js';
import { webgpuStore, webllmFlagStore } from '../state/webllm.js';
import { CLAUDE_KEY_COPY } from '../ui/claudeKeyCopy.js';
import { BrainChip } from '../views/BrainChip.js';
import { SettingsView } from '../views/SettingsView.js';
import { ACCOUNT_WITHOUT_DEFAULT, FAKE_KEY, HAIKU, OPUS, SONNET, fakeAnthropic, modelsPage, rawModel } from './anthropicModelsTestHelper.js';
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

const APP = 'app-claude-key';
const ACCOUNT_NAMES = ['Claude Opus 5.5', 'Claude Sonnet 5', 'Claude Haiku 4.5'];
const ACCOUNT_IDS = [OPUS, SONNET, HAIKU];
const CATALOGUE_NAMES = POPULAR_MODELS.anthropic.map((model) => model.label);
const RETIRED = 'claude-retired-1';
const REJECTED = ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.KEY_REJECTED];
const NOT_PERMITTED = ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED];
const UNAVAILABLE = ANTHROPIC_ERROR_SENTENCES[ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE];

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
const values = (select: HTMLSelectElement | null): string[] => Array.from(select?.options ?? []).map((option) => option.value);
const groupLabels = (select: HTMLSelectElement | null): string[] => Array.from(select?.querySelectorAll('optgroup') ?? []).map((group) => group.label);
/** The rows a user can choose (a failure's sentence is a row that cannot be). */
const choosable = (select: HTMLSelectElement | null): string[] =>
  Array.from(select?.options ?? [])
    .filter((option) => !option.disabled)
    .map((option) => option.textContent ?? '');
const unchoosable = (select: HTMLSelectElement | null): string[] =>
  Array.from(select?.options ?? [])
    .filter((option) => option.disabled)
    .map((option) => option.textContent ?? '');
/** What a screen reader reads as the select's description. */
const describedBy = (select: HTMLSelectElement | null): string | undefined => {
  const id = select?.getAttribute('aria-describedby');
  return id === null || id === undefined ? undefined : (document.getElementById(id)?.textContent ?? undefined);
};

/** A user picks an option: the value is set the way a browser sets it, then React hears `change`. */
async function choose(select: HTMLSelectElement | null, value: string): Promise<void> {
  if (select === null) throw new Error('no select to choose from');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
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

async function click(element: Element | null): Promise<void> {
  if (element === null) throw new Error('nothing to click');
  await act(async () => {
    (element as HTMLElement).click();
  });
  await tick();
  await tick();
}

/** The account's list is already on this page (some picker asked earlier). */
async function listReady(): Promise<void> {
  await act(async () => {
    await refreshAnthropicModels();
  });
  expect(anthropicModelsStore.get().status).toBe('ready');
}

/** Every element that carries `needle` in a text node of its own or in any attribute. */
function holders(needle: string): Element[] {
  const found = new Set<Element>();
  for (const element of Array.from(document.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) if (attribute.value.includes(needle)) found.add(element);
    for (const node of Array.from(element.childNodes)) if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').includes(needle)) found.add(element);
  }
  return [...found];
}

const settingsModel = (): HTMLSelectElement | null => byId<HTMLSelectElement>('provider-model-anthropic');
const settingsLevel = (): HTMLSelectElement | null => byId<HTMLSelectElement>('provider-effort-anthropic');
const keyInput = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('#byok-key-anthropic');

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
// Settings — the key's own rows
// ---------------------------------------------------------------------------------------------

describe('Settings: saving a key shows the account’s models at once (AC1, AC8)', () => {
  it('a key typed into the field lists the account’s models — API order, display_name — with no reload and no second act', async () => {
    db.deleteSecret('byok:anthropic');
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    providerStore.set('mock');
    await mount(<SettingsView />);
    expect(settingsModel()).toBeNull();
    expect(anthropic.modelCalls()).toHaveLength(0);

    await type(keyInput(), FAKE_KEY);
    // The row is there at once, on the catalogue, and nothing is said to be wrong while the key settles.
    expect(labels(settingsModel())).toEqual([`provider default (${CATALOGUE_NAMES[POPULAR_MODELS.anthropic.findIndex((model) => model.id === SONNET)]})`, ...CATALOGUE_NAMES]);
    expect(byId('anthropic-models-failure')).toBeNull();
    expect(byId('anthropic-models-note')).toBeNull();

    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS);
    await tick();
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(labels(settingsModel())).toEqual(['provider default (Claude Sonnet 5)', ...ACCOUNT_NAMES]);
    expect(values(settingsModel())).toEqual(['', ...ACCOUNT_IDS]);
    // The model already configured — here none, so the catalogue's default, which the account lists — is what is selected.
    expect(settingsModel()?.value).toBe('');
    expect(resolveAnthropicModel()).toBe(SONNET);
    expect(byId('anthropic-models-failure')).toBeNull();
    expect(byId('anthropic-models-note')).toBeNull();
    expect(anthropic.messageCalls()).toHaveLength(0);
  });

  it('a model already configured stays selected when the list lands', async () => {
    providerModelsStore.set({ anthropic: OPUS });
    await mount(<SettingsView />);
    expect(settingsModel()?.value).toBe(OPUS);
    expect(labels(settingsModel())).toEqual(['provider default (Claude Sonnet 5)', ...ACCOUNT_NAMES]);
  });

  it('an account without the catalogue’s default: "provider default" names the list’s first model', async () => {
    anthropic.models = () => modelsPage(ACCOUNT_WITHOUT_DEFAULT);
    await mount(<SettingsView />);
    expect(labels(settingsModel())[0]).toBe('provider default (Claude Opus 5.5)');
  });

  it('opening Settings asks for the list again, whatever is held (AC1)', async () => {
    await listReady();
    expect(anthropic.modelCalls()).toHaveLength(1);
    await mount(<SettingsView />);
    expect(anthropic.modelCalls()).toHaveLength(2);
    await unmount();
    await mount(<SettingsView />);
    expect(anthropic.modelCalls()).toHaveLength(3);
    expect(labels(settingsModel())).toEqual(['provider default (Claude Sonnet 5)', ...ACCOUNT_NAMES]);
  });

  it('the plan-credits line sits under the Anthropic key field — key saved or not — and under no other provider’s (AC9)', async () => {
    await mount(<SettingsView />);
    expect(textOf('anthropic-plan-credits')).toBe(CLAUDE_KEY_COPY.planCredits);
    expect(byId('provider-row-anthropic')?.contains(byId('anthropic-plan-credits'))).toBe(true);
    expect(byId('provider-row-openai')?.textContent ?? '').not.toContain('monthly credits');
    await unmount();

    db.deleteSecret('byok:anthropic');
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    await mount(<SettingsView />);
    expect(textOf('anthropic-plan-credits')).toBe(CLAUDE_KEY_COPY.planCredits);
  });

  it('OpenAI’s row keeps the reviewed catalogue', async () => {
    db.setSecret('byok:openai', 'sk-openai-fake-0123456789');
    byokKeyPresenceStore.set({ anthropic: true, openai: true });
    await mount(<SettingsView />);
    expect(labels(byId<HTMLSelectElement>('provider-model-openai')).slice(1)).toEqual(POPULAR_MODELS.openai.map((model) => model.label));
    expect(byId('provider-effort-openai')).toBeNull();
  });
});

describe('Settings: the thinking level is the chosen model’s own (AC2)', () => {
  it('lists exactly the levels the model marks supported, plus "model default"; no control for a model with none', async () => {
    await mount(<SettingsView />);
    // Nothing stored: the default model (Sonnet 5) has three levels.
    expect(labels(settingsLevel())).toEqual([CLAUDE_KEY_COPY.levelDefault, 'low', 'medium', 'high']);
    expect(CLAUDE_KEY_COPY.levelDefault).toBe('model default');
    expect(settingsLevel()?.value).toBe('');

    await choose(settingsModel(), OPUS);
    expect(providerModelsStore.get().anthropic).toBe(OPUS);
    expect(labels(settingsLevel())).toEqual(['model default', 'low', 'medium', 'high', 'xhigh', 'max']);

    await choose(settingsModel(), HAIKU);
    expect(settingsLevel()).toBeNull();
  });

  it('choosing a level stores it in Anthropic’s own word; "model default" clears it', async () => {
    await mount(<SettingsView />);
    await choose(settingsLevel(), 'high');
    expect(anthropicEffortStore.get()).toBe('high');
    expect(settingsLevel()?.value).toBe('high');
    await choose(settingsLevel(), '');
    expect(anthropicEffortStore.get()).toBeUndefined();
  });

  it('a stored level the chosen model does not offer is shown as what is sent — the model’s default — and is not offered', async () => {
    anthropicEffortStore.set('max');
    await mount(<SettingsView />);
    expect(labels(settingsLevel())).toEqual(['model default', 'low', 'medium', 'high']);
    expect(settingsLevel()?.value).toBe('');
    // The row outlives the model change: a model that has the level shows it chosen again.
    await choose(settingsModel(), OPUS);
    expect(settingsLevel()?.value).toBe('max');
  });

  it('no level control while the list is the catalogue (nothing is known to be admitted)', async () => {
    anthropic.models = () => new Response('{}', { status: 503 });
    await mount(<SettingsView />);
    expect(settingsModel()).not.toBeNull();
    expect(settingsLevel()).toBeNull();
  });
});

describe('Settings: a failed list is named in place, by the sentence page state holds (AC5, AC8)', () => {
  it.each([
    { status: 401, sentence: REJECTED, code: ANTHROPIC_ERROR_CODES.KEY_REJECTED },
    { status: 403, sentence: NOT_PERMITTED, code: ANTHROPIC_ERROR_CODES.KEY_NOT_PERMITTED },
  ])('a $status says so before any chat turn does, and offers the catalogue labelled as not from the account', async ({ status, sentence, code }) => {
    anthropic.models = () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${FAKE_KEY}` } }), { status });
    await mount(<SettingsView />);
    expect(textOf('anthropic-models-failure')).toBe(sentence);
    expect(textOf('anthropic-models-failure')).toBe(anthropicModelsStore.get().failure?.message);
    expect(byId('anthropic-models-failure')?.getAttribute('role')).toBe('alert');
    expect(byId('anthropic-models-failure')?.getAttribute('data-code')).toBe(code);
    expect(textOf('anthropic-models-note')).toBe(CLAUDE_KEY_COPY.catalogue);
    expect(labels(settingsModel()).slice(1)).toEqual(CATALOGUE_NAMES);
    // A new key is the remedy, not another try with this one.
    expect(byId('anthropic-models-retry')).toBeNull();
    expect(anthropic.messageCalls()).toHaveLength(0);
  });

  it('Anthropic unreachable: the sentence, the labelled catalogue, and "try again" — which asks again and clears it', async () => {
    anthropic.models = () => {
      throw new TypeError('Failed to fetch');
    };
    await mount(<SettingsView />);
    expect(textOf('anthropic-models-failure')).toBe(UNAVAILABLE);
    expect(textOf('anthropic-models-note')).toBe(CLAUDE_KEY_COPY.catalogue);
    expect(byId('anthropic-models-retry')?.textContent).toBe(CLAUDE_KEY_COPY.retry);

    anthropic.reset();
    await click(byId('anthropic-models-retry'));
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(byId('anthropic-models-failure')).toBeNull();
    expect(byId('anthropic-models-note')).toBeNull();
    expect(byId('anthropic-models-retry')).toBeNull();
    expect(labels(settingsModel()).slice(1)).toEqual(ACCOUNT_NAMES);
  });

  it('a key that was never sent says exactly that — the page’s own sentence, not Anthropic’s rejection', async () => {
    db.setSecret('byok:anthropic', `${FAKE_KEY.slice(0, 20)} ${FAKE_KEY.slice(20)}`);
    await mount(<SettingsView />);
    expect(textOf('anthropic-models-failure')).toBe(ANTHROPIC_KEY_UNSENDABLE_SENTENCE);
    expect(textOf('anthropic-models-note')).toBe(CLAUDE_KEY_COPY.catalogue);
    expect(anthropic.modelCalls()).toHaveLength(0);
  });

  it('a refresh that fails keeps this session’s list, says it is the earlier one, and names why', async () => {
    await listReady();
    anthropic.models = () => new Response('{}', { status: 503 });
    await mount(<SettingsView />);
    expect(labels(settingsModel()).slice(1)).toEqual(ACCOUNT_NAMES);
    expect(textOf('anthropic-models-failure')).toBe(UNAVAILABLE);
    expect(textOf('anthropic-models-note')).toBe(CLAUDE_KEY_COPY.stale);
    // The levels of that list still apply.
    expect(labels(settingsLevel())).toEqual(['model default', 'low', 'medium', 'high']);
  });

  it('a model the account no longer lists is shown as such, stays selected, and still routes', async () => {
    providerModelsStore.set({ anthropic: RETIRED });
    await mount(<SettingsView />);
    expect(settingsModel()?.value).toBe(RETIRED);
    expect(labels(settingsModel())).toEqual(['provider default (Claude Sonnet 5)', ...ACCOUNT_NAMES, `${RETIRED} ${CLAUDE_KEY_COPY.unlisted}`]);
    expect(CLAUDE_KEY_COPY.unlisted).toBe('(not on your account)');
    expect(resolveAnthropicModel()).toBe(RETIRED);
    // Nothing is known about what it admits: no level control.
    expect(settingsLevel()).toBeNull();
  });

  it('while Anthropic has not answered, the row says it is asking — and says nothing is wrong', async () => {
    anthropic.models = () => new Promise<Response>(() => undefined);
    await mount(<SettingsView />);
    expect(textOf('anthropic-models-loading')).toBe(CLAUDE_KEY_COPY.loading);
    expect(byId('anthropic-models-loading')?.getAttribute('role')).toBe('status');
    expect(byId('anthropic-models-failure')).toBeNull();
    expect(labels(settingsModel()).slice(1)).toEqual(CATALOGUE_NAMES);
  });
});

describe('Settings: the key is in no rendered node but its own input (C1, AC6)', () => {
  it.each([
    { name: 'with the account’s list', answer: () => modelsPage([rawModel(OPUS, 'Claude Opus 5.5', ['low'], true)]) },
    { name: 'with a 401 whose body echoes the key', answer: () => new Response(JSON.stringify({ error: { message: `invalid x-api-key ${FAKE_KEY}` } }), { status: 401 }) },
    {
      name: 'with a transport error that quotes the key',
      answer: () => {
        throw new TypeError(`fetch failed for x-api-key ${FAKE_KEY}`);
      },
    },
  ])('$name', async ({ answer }) => {
    anthropic.models = answer;
    await mount(
      <>
        <BrainChip />
        <SettingsView />
        <ModelSelect appId={APP} />
        <BuilderModelSelect />
      </>,
    );
    await click(byId('brain-chip'));
    expect(anthropic.modelCalls().length).toBeGreaterThan(0);
    // Not vacuous: the key IS on the page — in its own field.
    expect(keyInput()?.value).toBe(FAKE_KEY);
    expect(holders(FAKE_KEY).filter((element) => element !== keyInput())).toEqual([]);
    expect(holders(FAKE_KEY.slice(0, 24)).filter((element) => element !== keyInput())).toEqual([]);
    expect(JSON.stringify(anthropicModelsStore.get())).not.toContain(FAKE_KEY);
  });
});

// ---------------------------------------------------------------------------------------------
// The brain chip
// ---------------------------------------------------------------------------------------------

describe('the brain chip: at rest it asks nothing; its popover offers the model and the level (AC4)', () => {
  it('a mounted chip makes no request — opening its popover asks once', async () => {
    await mount(<BrainChip />);
    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS * 4);
    expect(byId('brain-chip')?.getAttribute('data-brain')).toBe('anthropic');
    expect(anthropic.calls).toHaveLength(0);
    expect(anthropicModelsStore.get().status).toBe('idle');

    await click(byId('brain-chip'));
    expect(anthropic.modelCalls()).toHaveLength(1);
    // Closing and opening again is not a new ask: once per key generation.
    await click(byId('brain-chip'));
    await click(byId('brain-chip'));
    expect(anthropic.modelCalls()).toHaveLength(1);
  });

  it('the popover lists the account’s models by name and the default model’s levels; a pick is the key’s default model', async () => {
    await mount(<BrainChip />);
    await click(byId('brain-chip'));
    const model = (): HTMLSelectElement | null => byId<HTMLSelectElement>('brain-menu-model-select');
    const level = (): HTMLSelectElement | null => byId<HTMLSelectElement>('brain-menu-effort');
    expect(labels(model())).toEqual(['default (Claude Sonnet 5)', ...ACCOUNT_NAMES]);
    expect(values(model())).toEqual(['', ...ACCOUNT_IDS]);
    expect(model()?.getAttribute('aria-label')).toBe('model');
    expect(labels(level())).toEqual(['model default', 'low', 'medium', 'high']);
    expect(level()?.getAttribute('aria-label')).toBe('thinking level');

    await choose(model(), OPUS);
    expect(providerModelsStore.get().anthropic).toBe(OPUS);
    expect(labels(level())).toEqual(['model default', 'low', 'medium', 'high', 'xhigh', 'max']);
    await choose(level(), 'xhigh');
    expect(anthropicEffortStore.get()).toBe('xhigh');
    // The segments are the same control for a pointer: one tap sets the level.
    await click(byId('brain-level-default'));
    expect(anthropicEffortStore.get()).toBeUndefined();

    await choose(model(), HAIKU);
    expect(level()).toBeNull();
  });

  it('a failed list is named in the popover by the sentence page state holds, with the catalogue labelled', async () => {
    anthropic.models = () => new Response('{}', { status: 401 });
    await mount(<BrainChip />);
    await click(byId('brain-chip'));
    expect(textOf('brain-menu-models-failure')).toBe(REJECTED);
    expect(byId('brain-menu-models-failure')?.getAttribute('role')).toBe('alert');
    expect(textOf('brain-menu-models-note')).toBe(CLAUDE_KEY_COPY.catalogue);
    expect(labels(byId<HTMLSelectElement>('brain-menu-model-select')).slice(1)).toEqual(CATALOGUE_NAMES);
    expect(byId('brain-menu-effort')).toBeNull();
  });

  it('an unlisted default model is shown as such in the popover and stays selected', async () => {
    providerModelsStore.set({ anthropic: RETIRED });
    await mount(<BrainChip />);
    await click(byId('brain-chip'));
    const model = byId<HTMLSelectElement>('brain-menu-model-select');
    expect(model?.value).toBe(RETIRED);
    expect(labels(model).at(-1)).toBe(`${RETIRED} (not on your account)`);
  });

  it('on another brain the popover carries no Claude model control and asks nothing', async () => {
    db.setSecret('byok:openai', 'sk-openai-fake-0123456789');
    byokKeyPresenceStore.set({ anthropic: true, openai: true });
    providerStore.set('openai');
    await mount(<BrainChip />);
    await click(byId('brain-chip'));
    expect(byId('brain-chip')?.getAttribute('data-brain')).toBe('openai');
    expect(byId('brain-menu-model-select')).toBeNull();
    expect(anthropic.modelCalls()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
// The per-app pin and the builder's select
// ---------------------------------------------------------------------------------------------

describe('the per-app model pin (run header) offers the account’s models (AC4, AC5)', () => {
  const select = (): HTMLSelectElement | null => byId<HTMLSelectElement>('app-model-select');

  it('the Anthropic group is the account’s list in its order; the inherit label names the account’s display_name', async () => {
    anthropic.models = () => modelsPage([rawModel(OPUS, 'Claude Opus 5.5', ['low'], true), rawModel(SONNET, 'Sonnet Five (as the account names it)', ['low'], true)]);
    await mount(<ModelSelect appId={APP} />);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(labels(select())).toEqual(['default (Anthropic · Sonnet Five (as the account names it))', 'Claude Opus 5.5', 'Sonnet Five (as the account names it)']);
    expect(values(select())).toEqual(['', `anthropic:${OPUS}`, `anthropic:${SONNET}`]);
    expect(groupLabels(select())).toEqual(['Anthropic']);
    expect(byId('app-model-list-note')).toBeNull();
    expect(unchoosable(select())).toEqual([]);
    expect(select()?.hasAttribute('aria-describedby')).toBe(false);
  });

  it('an account without the catalogue’s default: the inherit label names the model a turn would run on', async () => {
    anthropic.models = () => modelsPage(ACCOUNT_WITHOUT_DEFAULT);
    await mount(<ModelSelect appId={APP} />);
    expect(labels(select())[0]).toBe('default (Anthropic · Claude Opus 5.5)');
    expect(resolveAnthropicModel(resolveModelForApp(APP))).toBe(OPUS);
  });

  it('a pick pins the app within the key family, as before', async () => {
    await mount(<ModelSelect appId={APP} />);
    await choose(select(), `anthropic:${OPUS}`);
    expect(appProviderStore.get()[APP]).toBe('anthropic');
    expect(appModelStore.get()[APP]).toBe(OPUS);
    expect(select()?.value).toBe(`anthropic:${OPUS}`);
  });

  it('a pinned model the account no longer lists is shown "(not on your account)", stays selected, and still routes', async () => {
    setAppPin(APP, { provider: 'anthropic', model: RETIRED });
    await mount(<ModelSelect appId={APP} />);
    expect(select()?.value).toBe(`anthropic:${RETIRED}`);
    expect(labels(select())).toEqual(['default (Anthropic · Claude Sonnet 5)', ...ACCOUNT_NAMES, `${RETIRED} (not on your account)`]);
    expect(resolveModelForApp(APP)).toBe(RETIRED);
    expect(resolveAnthropicModel(resolveModelForApp(APP))).toBe(RETIRED);
  });

  it('a failed list is named IN the list by the sentence page state holds — a row that cannot be chosen, and the select’s description; the catalogue is offered, its group labelled', async () => {
    anthropic.models = () => new Response('{}', { status: 403 });
    await mount(<ModelSelect appId={APP} />);
    expect(choosable(select()).slice(1)).toEqual(CATALOGUE_NAMES);
    // The sentence is the Claude group's LAST row, exactly as page state holds it.
    expect(unchoosable(select())).toEqual([NOT_PERMITTED]);
    expect(select()?.querySelector('optgroup')?.lastElementChild?.textContent).toBe(anthropicModelsStore.get().failure?.message);
    expect(describedBy(select())).toBe(NOT_PERMITTED);
    expect(byId('app-model-list-note')?.getAttribute('role')).toBe('status');
    // Off screen: a standing sentence in the header's cluster changes its geometry (measured in the e2e spec).
    expect(byId('app-model-list-note')?.className).toBe('visually-hidden');
    expect(groupLabels(select())).toEqual([`Anthropic (${CLAUDE_KEY_COPY.catalogueGroup})`]);
    // A catalogue pin still pins.
    await choose(select(), `anthropic:${SONNET}`);
    expect(appModelStore.get()[APP]).toBe(SONNET);
  });

  it('a stale list says so in the group label', async () => {
    await listReady();
    anthropic.models = () => new Response('{}', { status: 500 });
    await act(async () => {
      await refreshAnthropicModels();
    });
    await mount(<ModelSelect appId={APP} />);
    expect(choosable(select()).slice(1)).toEqual(ACCOUNT_NAMES);
    expect(groupLabels(select())).toEqual([`Anthropic (${CLAUDE_KEY_COPY.staleGroup})`]);
    expect(unchoosable(select())).toEqual([UNAVAILABLE]);
    expect(describedBy(select())).toBe(UNAVAILABLE);
  });

  it('a pinned provider whose key is gone keeps its own mark and names no list failure', async () => {
    setAppPin(APP, { provider: 'anthropic', model: SONNET });
    db.setSecret('byok:openai', 'sk-openai-fake-0123456789');
    db.deleteSecret('byok:anthropic');
    byokKeyPresenceStore.set({ anthropic: false, openai: true });
    providerStore.set('openai');
    await mount(<ModelSelect appId={APP} />);
    expect(groupLabels(select())).toEqual(['Anthropic (key missing)', 'OpenAI']);
    expect(unchoosable(select())).toEqual([]);
    expect(byId('app-model-list-note')).toBeNull();
    expect(anthropic.modelCalls()).toHaveLength(0);
  });

  it('a display_name is text: markup in it is never parsed', async () => {
    const hostile = '<img src=x onerror="window.__pwned=1"><b>Opus</b>';
    anthropic.models = () => modelsPage([rawModel(OPUS, hostile, ['low'], true), rawModel(SONNET, 'Claude Sonnet 5', ['low'], true)]);
    await mount(
      <>
        <BrainChip />
        <SettingsView />
        <ModelSelect appId={APP} />
        <BuilderModelSelect />
      </>,
    );
    await click(byId('brain-chip'));
    for (const id of ['app-model-select', 'builder-model-select', 'provider-model-anthropic', 'brain-menu-model-select']) {
      expect(labels(byId<HTMLSelectElement>(id)), id).toContain(hostile);
    }
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(document.querySelector('option b')).toBeNull();
  });

  it('the demo brain chosen with a key still saved: no picker, and no request', async () => {
    providerStore.set('mock');
    providerChoiceStore.set('mock');
    await mount(
      <>
        <ModelSelect appId={APP} />
        <BuilderModelSelect />
      </>,
    );
    await tick(ANTHROPIC_MODELS_DEBOUNCE_MS * 4);
    expect(select()).toBeNull();
    expect(byId('builder-model-select')).toBeNull();
    expect(anthropic.calls).toHaveLength(0);
  });
});

describe('the builder’s model select offers the account’s models (AC4, AC5)', () => {
  const select = (): HTMLSelectElement | null => byId<HTMLSelectElement>('builder-model-select');

  it('lists the account’s models in its order, and a pick is the thread’s', async () => {
    await mount(<BuilderModelSelect />);
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(labels(select())).toEqual(['default (Anthropic · Claude Sonnet 5)', ...ACCOUNT_NAMES]);
    expect(values(select())).toEqual(['', ...ACCOUNT_IDS.map((id) => `anthropic:${id}`)]);
    await choose(select(), `anthropic:${HAIKU}`);
    expect(builderPickStore.get()).toEqual({ provider: 'anthropic', model: HAIKU });
    expect(select()?.value).toBe(`anthropic:${HAIKU}`);
  });

  it('a pick the account does not list is shown as such and stays selected', async () => {
    builderPickStore.set({ provider: 'anthropic', model: RETIRED });
    await mount(<BuilderModelSelect />);
    expect(select()?.value).toBe(`anthropic:${RETIRED}`);
    expect(labels(select()).at(-1)).toBe(`${RETIRED} (not on your account)`);
  });

  it('a failed list is named in the list — the group’s last row and the select’s description — with the catalogue’s group labelled', async () => {
    anthropic.models = () => {
      throw new TypeError('Failed to fetch');
    };
    await mount(<BuilderModelSelect />);
    expect(choosable(select()).slice(1)).toEqual(CATALOGUE_NAMES);
    expect(unchoosable(select())).toEqual([UNAVAILABLE]);
    expect(describedBy(select())).toBe(UNAVAILABLE);
    expect(textOf('builder-model-list-note')).toBe(anthropicModelsStore.get().failure?.message);
    expect(groupLabels(select())).toEqual([`Anthropic (${CLAUDE_KEY_COPY.catalogueGroup})`]);
  });
});

describe('one list, every picker (AC4)', () => {
  it('the chip’s popover, Settings and both selects list the same models from ONE request', async () => {
    await mount(
      <>
        <BrainChip />
        <ModelSelect appId={APP} />
        <BuilderModelSelect />
      </>,
    );
    await click(byId('brain-chip'));
    expect(anthropic.modelCalls()).toHaveLength(1);
    const offered = (id: string): string[] => labels(byId<HTMLSelectElement>(id)).slice(1);
    expect(offered('brain-menu-model-select')).toEqual(ACCOUNT_NAMES);
    expect(offered('app-model-select')).toEqual(ACCOUNT_NAMES);
    expect(offered('builder-model-select')).toEqual(ACCOUNT_NAMES);
  });

  it('a new default model chosen in one picker renames the inherit label in the others', async () => {
    await mount(
      <>
        <BrainChip />
        <ModelSelect appId={APP} />
        <BuilderModelSelect />
      </>,
    );
    await click(byId('brain-chip'));
    await choose(byId<HTMLSelectElement>('brain-menu-model-select'), OPUS);
    expect(labels(byId<HTMLSelectElement>('app-model-select'))[0]).toBe('default (Anthropic · Claude Opus 5.5)');
    expect(labels(byId<HTMLSelectElement>('builder-model-select'))[0]).toBe('default (Anthropic · Claude Opus 5.5)');
  });
});
