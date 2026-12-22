// localLimitsSettings.test.tsx — TASK-20261221-proven-updates S13 (AC12, the local half), through the
// RENDERED Settings view: the two fields in the local-model section, validated where they are typed,
// announced and tied to their field, persisted like the other local settings, and — pinned through
// Settings' real state, not only an injected seam — a declared window makes the local brain `known`.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { UserDb } from '@snugprotocol/db';

import { contextBudgetFor } from '../agent/contextBudget.js';
import { turnLimits } from '../agent/modelLimitsSource.js';
import { endpointsNeedConfirmStore, hydrateSettings, localLimitsStore, modeStore, modelStore } from '../state/mode.js';
import { ollamaStore } from '../state/ollama.js';
import { SettingsView } from '../views/SettingsView.js';
import { installTestUserDb } from './userdbTestHelper.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let db: UserDb;

beforeEach(async () => {
  localStorage.clear();
  modeStore.set('local');
  modelStore.set('llama3.2');
  ollamaStore.set('unknown');
  localLimitsStore.set(undefined);
  endpointsNeedConfirmStore.set(false);
  db = await installTestUserDb();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = undefined;
  root = undefined;
});

async function render(): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <SettingsView />
      </MemoryRouter>,
    );
  });
  await act(async () => {
    await flush();
  });
}

const field = (id: string): HTMLInputElement | null => container?.querySelector<HTMLInputElement>(`#${id}`) ?? null;

async function typeInto(id: string, value: string): Promise<void> {
  const el = field(id);
  if (el === null) throw new Error(`no #${id}`);
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  });
}

const errorOf = (id: string): string | undefined => {
  const el = field(id);
  const ref = el?.getAttribute('aria-describedby')?.split(' ').find((token) => token.endsWith('-error'));
  return ref !== undefined ? (container?.querySelector(`#${ref}`)?.textContent ?? undefined) : undefined;
};

describe('the local-limits fields', () => {
  it('are in the local section only, each with a label, and say what leaving them empty means', async () => {
    await render();
    expect(field('local-context-window')).not.toBeNull();
    expect(field('local-max-output')).not.toBeNull();
    expect(container?.querySelector('label[for="local-context-window"]')?.textContent).toMatch(/context window/i);
    expect(container?.querySelector('label[for="local-max-output"]')?.textContent).toMatch(/max(imum)? output/i);
    const text = container?.textContent ?? '';
    expect(text).toMatch(/leave both empty/i);
    expect(text).toMatch(/32,768/);
    expect(text).toMatch(/8,192/);
    // The smallest useful window is said beside the field.
    expect(text).toMatch(/16,000/);
    // Digits only: a text input with a numeric keypad hint, no number-spinner exponent entry.
    expect(field('local-context-window')?.getAttribute('inputmode')).toBe('numeric');

    await act(async () => {
      modeStore.set('byok');
      await flush();
    });
    expect(field('local-context-window')).toBeNull();
  });

  it('an empty pair declares nothing and shows no error', async () => {
    await render();
    expect(localLimitsStore.get()).toBeUndefined();
    expect(field('local-context-window')?.getAttribute('aria-invalid')).not.toBe('true');
    expect(container?.querySelector('[role="alert"]')).toBeNull();
  });

  it('a valid pair is stored, persisted, and makes the local brain known through the REAL state', async () => {
    await render();
    await typeInto('local-context-window', '65536');
    await typeInto('local-max-output', '16384');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(db.getSetting('localContextTokens')).toBe(65_536);
    expect(db.getSetting('localMaxOutputTokens')).toBe(16_384);
    const turn = turnLimits('local', 'llama3.2');
    expect(turn?.limits).toEqual({ inputTokens: 65_536, outputTokens: 16_384, source: 'known' });
    expect(contextBudgetFor(turn).window).toBe('known');
    expect(contextBudgetFor(turn).wholeFileChars).toBeGreaterThan(0);
  });

  it('one filled and the other empty: an error on the empty field, nothing declared', async () => {
    await render();
    await typeInto('local-context-window', '32768');
    expect(localLimitsStore.get()).toBeUndefined();
    expect(field('local-max-output')?.getAttribute('aria-invalid')).toBe('true');
    expect(errorOf('local-max-output')).toMatch(/max(imum)? output/i);
    expect(container?.querySelector('[role="alert"]')).not.toBeNull();
  });

  it.each(['0', '-3', '2.5', '1e4', 'abc'])('refuses "%s" in the window beside the field and declares nothing', async (text) => {
    await render();
    await typeInto('local-max-output', '100');
    await typeInto('local-context-window', text);
    expect(localLimitsStore.get()).toBeUndefined();
    expect(field('local-context-window')?.getAttribute('aria-invalid')).toBe('true');
    expect(errorOf('local-context-window')).toMatch(/context window/i);
    expect(turnLimits('local', 'llama3.2')?.limits.source).toBe('default');
  });

  it('an output above the window is refused on the output field; fixing it declares the pair', async () => {
    await render();
    await typeInto('local-context-window', '4096');
    await typeInto('local-max-output', '8192');
    expect(localLimitsStore.get()).toBeUndefined();
    expect(errorOf('local-max-output')).toMatch(/cannot be more than the context window/i);
    await typeInto('local-max-output', '2048');
    expect(errorOf('local-max-output')).toBeUndefined();
    expect(localLimitsStore.get()).toEqual({ contextTokens: 4096, maxOutputTokens: 2048 });
  });

  it('clearing both fields takes the declaration away, row and all', async () => {
    await render();
    await typeInto('local-context-window', '32768');
    await typeInto('local-max-output', '4096');
    await typeInto('local-context-window', '');
    await typeInto('local-max-output', '');
    expect(localLimitsStore.get()).toBeUndefined();
    expect(db.getSetting('localContextTokens')).toBeUndefined();
    expect(container?.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows what the file already holds after a reload', async () => {
    db.setSetting('localContextTokens', 32_768);
    db.setSetting('localMaxOutputTokens', 4096);
    hydrateSettings(db);
    await render();
    expect(field('local-context-window')?.value).toBe('32768');
    expect(field('local-max-output')?.value).toBe('4096');
  });

  it('imported values are shown for review, but not used until the endpoint is confirmed', async () => {
    db.setSetting('localContextTokens', 32_768);
    db.setSetting('localMaxOutputTokens', 4096);
    db.setSetting('needsEndpointConfirm', true);
    hydrateSettings(db);
    await render();
    expect(field('local-context-window')?.value).toBe('32768');
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ outputTokens: 8192, source: 'default' });
    const confirm = [...(container?.querySelectorAll('button') ?? [])].find((b) => /these settings are mine/.test(b.textContent ?? ''));
    expect(confirm).toBeDefined();
    await act(async () => {
      confirm!.click();
      await flush();
    });
    expect(turnLimits('local', 'llama3.2')?.limits.source).toBe('known');
  });
});
