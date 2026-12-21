// anthropicModelsHook.test.tsx — TASK-20261221-claude-key-models, slice 3: `useAnthropicModels()`,
// the hook a picker reads the account's Claude models through (plan §5: "the first render of any
// picker that needs the list (`ensureAnthropicModels()`, once per generation)").
//
// Pinned: the first render asks for the list ONCE however many pickers mount and re-render; the hook
// re-renders when the list lands; a new key generation asks once more; a picker mounted in a mode
// where the key option is not the brain asks NOTHING (the gate is the store's — a picker calls its
// hooks before it knows it renders nothing), and asks when the mode later becomes `byok`.
//
// Seams: the platform's `fetchImpl` is the fake Anthropic; the user db is the in-memory one.

import type { UserDb } from '@snugprotocol/db';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setPlatform } from '../platform/platform.js';
import { anthropicKeyChanged, anthropicModelView, resetAnthropicModelsForTests, useAnthropicModels } from '../state/anthropicModels.js';
import { byokKeyPresenceStore, modeStore, providerModelsStore, providerStore } from '../state/mode.js';
import { FAKE_KEY, OPUS, SONNET, fakeAnthropic, settle } from './anthropicModelsTestHelper.js';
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

let db: UserDb;
let root: Root | undefined;
let container: HTMLElement | undefined;

/** A picker: the account's models by name, the way a `<select>` would list them. */
function Picker({ id }: { id: string }): React.ReactElement {
  const state = useAnthropicModels();
  const view = anthropicModelView(state, undefined);
  return (
    <span data-testid={id}>
      {state.status}:{view.fromAccount ? 'account' : 'catalogue'}:{view.models.map((model) => model.name).join('|')}
    </span>
  );
}

async function mount(pickers: number): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <>
        {Array.from({ length: pickers }, (_, index) => (
          <Picker key={index} id={`picker-${index}`} />
        ))}
      </>,
    );
  });
  await act(async () => {
    await settle();
  });
}

const text = (index = 0): string => container?.querySelector(`[data-testid="picker-${index}"]`)?.textContent ?? '';

beforeEach(async () => {
  resetAnthropicModelsForTests();
  anthropic.reset();
  db = await installTestUserDb();
  db.setSecret('byok:anthropic', FAKE_KEY);
  byokKeyPresenceStore.set({ anthropic: true, openai: false });
  modeStore.set('byok');
  providerStore.set('anthropic');
  providerModelsStore.set({});
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  root = undefined;
  container = undefined;
  resetAnthropicModelsForTests();
  modeStore.set('byok');
  providerStore.set('mock');
  byokKeyPresenceStore.set({ anthropic: false, openai: false });
});

describe('useAnthropicModels — a picker’s first render asks for the list, once', () => {
  it('three pickers mounting together make ONE request, and all show the account’s models when it lands', async () => {
    await mount(3);
    expect(anthropic.modelCalls()).toHaveLength(1);
    for (const index of [0, 1, 2]) expect(text(index)).toBe('ready:account:Claude Opus 5.5|Claude Sonnet 5|Claude Haiku 4.5');
  });

  it('re-renders do not ask again; a new key generation asks exactly once more', async () => {
    await mount(2);
    await act(async () => {
      providerModelsStore.set({ anthropic: OPUS });
      providerModelsStore.set({ anthropic: SONNET });
      await settle();
    });
    expect(anthropic.modelCalls()).toHaveLength(1);
    await act(async () => {
      anthropicKeyChanged('file');
      await settle();
    });
    expect(anthropic.modelCalls()).toHaveLength(2);
    expect(text()).toContain('ready:account:');
  });

  it('a picker mounted on the ChatGPT plan asks nothing and offers the catalogue; switching to the key option asks then', async () => {
    modeStore.set('chatgpt');
    await mount(1);
    expect(anthropic.calls).toHaveLength(0);
    expect(text()).toMatch(/^idle:catalogue:/);
    await act(async () => {
      modeStore.set('byok');
      await settle();
    });
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(text()).toMatch(/^ready:account:/);
  });

  it('a key that appears after the picker mounted (presence flips) is listed without a remount', async () => {
    db.deleteSecret('byok:anthropic');
    byokKeyPresenceStore.set({ anthropic: false, openai: false });
    await mount(1);
    expect(anthropic.calls).toHaveLength(0);
    await act(async () => {
      db.setSecret('byok:anthropic', FAKE_KEY);
      byokKeyPresenceStore.set({ anthropic: true, openai: false });
      await settle();
    });
    expect(anthropic.modelCalls()).toHaveLength(1);
    expect(text()).toMatch(/^ready:account:/);
  });
});
