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
import { endpointsNeedConfirmStore, hydrateSettings, localLimitsStore, modeStore, modelStore, setLocalLimits } from '../state/mode.js';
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

/** Leave the field (React's onBlur is the bubbling focusout) — one of the two ways a draft is committed. */
async function leave(id: string): Promise<void> {
  const el = field(id);
  if (el === null) throw new Error(`no #${id}`);
  await act(async () => {
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await flush();
  });
}

/** Press Enter in the field — the other way a draft is committed. */
async function pressEnter(id: string): Promise<void> {
  const el = field(id);
  if (el === null) throw new Error(`no #${id}`);
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
  });
}

async function unmount(): Promise<void> {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = undefined;
  root = undefined;
}

/** A pair already declared and in the file before the view opens. */
async function declared(contextTokens: number, maxOutputTokens: number): Promise<void> {
  setLocalLimits({ contextTokens, maxOutputTokens });
  await flush();
}

const inUse = (): HTMLElement | null => container?.querySelector<HTMLElement>('[data-testid="local-limits-in-use"]') ?? null;
const caution = (): HTMLElement | null => container?.querySelector<HTMLElement>('[data-testid="local-limits-caution"]') ?? null;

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
    // The smallest useful window is said beside the field — the measured rule (ruling 4), not "16,000".
    expect(text).toMatch(/9,000/);
    expect(text).not.toMatch(/16,000/);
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
    await leave('local-max-output');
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
    await leave('local-max-output');
    expect(localLimitsStore.get()).toBeUndefined();
    await typeInto('local-max-output', '2048');
    expect(errorOf('local-max-output')).toBeUndefined();
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 4096, maxOutputTokens: 2048 });
  });

  it('clearing both fields takes the declaration away, row and all', async () => {
    await render();
    await typeInto('local-context-window', '32768');
    await typeInto('local-max-output', '4096');
    await leave('local-max-output');
    expect(db.getSetting('localContextTokens')).toBe(32_768);
    await typeInto('local-context-window', '');
    await leave('local-context-window');
    // Half-cleared and left: nothing withdrawn yet.
    expect(localLimitsStore.get()).toEqual({ contextTokens: 32_768, maxOutputTokens: 4096 });
    await typeInto('local-max-output', '');
    await leave('local-max-output');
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

describe('whose numbers they are (ruling 1)', () => {
  it('the hint says the pair is for EVERY local model the file uses, stays when the model changes, and to declare the smallest', async () => {
    await render();
    const hint = container?.querySelector('#local-context-window-hint')?.textContent ?? '';
    expect(hint).toMatch(/every local model/i);
    expect(hint).toMatch(/single app/i);
    expect(hint).toMatch(/stay when you change the model/i);
    expect(hint).toMatch(/smallest/i);
  });
});

describe('declaring is a deliberate act: a draft, committed on leaving the field or Enter (ruling 2)', () => {
  it('typing 32768 over a declared 16384 writes nothing — not the 3, not the 32768 — until the field is left', async () => {
    await declared(65_536, 16_384);
    await render();
    expect(field('local-max-output')?.value).toBe('16384');
    for (const partial of ['3', '32', '327', '3276', '32768']) {
      await typeInto('local-max-output', partial);
      expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
      expect(db.getSetting('localMaxOutputTokens')).toBe(16_384);
      expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ inputTokens: 65_536, outputTokens: 16_384, source: 'known' });
    }
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 32_768 });
    expect(db.getSetting('localMaxOutputTokens')).toBe(32_768);
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ inputTokens: 65_536, outputTokens: 32_768, source: 'known' });
  });

  it('Enter commits a valid draft too', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-context-window', '131072');
    expect(localLimitsStore.get()?.contextTokens).toBe(65_536);
    await pressEnter('local-context-window');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 131_072, maxOutputTokens: 16_384 });
    expect(db.getSetting('localContextTokens')).toBe(131_072);
  });

  it('from a DECLARED pair, a wrong character changes nothing stored or used — and the window error is an alert (ruling 6)', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-context-window', '65536x');
    await leave('local-context-window');
    await pressEnter('local-context-window');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(db.getSetting('localContextTokens')).toBe(65_536);
    expect(db.getSetting('localMaxOutputTokens')).toBe(16_384);
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ inputTokens: 65_536, outputTokens: 16_384, source: 'known' });
    // The window's own error is announced, tied to its field.
    expect(field('local-context-window')?.getAttribute('aria-invalid')).toBe('true');
    const ref = field('local-context-window')?.getAttribute('aria-describedby')?.split(' ').find((t) => t.endsWith('-error'));
    expect(ref).toBe('local-context-window-error');
    expect(container?.querySelector('#local-context-window-error')?.getAttribute('role')).toBe('alert');
    // The in-use line says what IS in use, and that the draft is not saved and why.
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/65,536/);
    expect(line).toMatch(/16,384/);
    expect(line).toMatch(/not saved yet/i);
    expect(line).toMatch(/context window must be a whole number/i);
  });

  it('from a DECLARED pair, a half-filled draft left behind withdraws nothing; the line says so', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-max-output', '');
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(db.getSetting('localMaxOutputTokens')).toBe(16_384);
    expect(turnLimits('local', 'llama3.2')?.limits.source).toBe('known');
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/In use: 65,536 window \/ 16,384 max output/);
    expect(line).toMatch(/not saved yet/i);
    expect(line).toMatch(/enter the max output too/i);
  });

  it('clearing both fields and leaving withdraws the declaration; the line names the defaults by their numbers', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-context-window', '');
    await typeInto('local-max-output', '');
    expect(localLimitsStore.get()).toBeDefined();
    await leave('local-max-output');
    expect(localLimitsStore.get()).toBeUndefined();
    expect(db.getSetting('localContextTokens')).toBeUndefined();
    expect(db.getSetting('localMaxOutputTokens')).toBeUndefined();
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ outputTokens: 8192, source: 'default' });
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/cautious defaults/i);
    expect(line).toMatch(/32,768/);
    expect(line).toMatch(/8,192/);
    expect(line).not.toMatch(/not saved/i);
  });

  it('leaving Settings mid-edit and coming back shows the stored pair, still in use', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-max-output', '3');
    await unmount();
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    await render();
    expect(field('local-context-window')?.value).toBe('65536');
    expect(field('local-max-output')?.value).toBe('16384');
    expect(inUse()?.textContent ?? '').not.toMatch(/not saved/i);
  });

  it('on commit the fields show the number as stored — no padding, no leading zeros', async () => {
    await render();
    await typeInto('local-context-window', ' 0065536 ');
    await typeInto('local-max-output', '016384');
    await pressEnter('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(field('local-context-window')?.value).toBe('65536');
    expect(field('local-max-output')?.value).toBe('16384');
    expect(inUse()?.textContent ?? '').not.toMatch(/not saved/i);
  });

  it('a reload shows what the in-use line showed', async () => {
    await render();
    await typeInto('local-context-window', '65536');
    await typeInto('local-max-output', '16384');
    await leave('local-max-output');
    const before = inUse()?.textContent ?? '';
    expect(before).toMatch(/In use: 65,536 window \/ 16,384 max output/);
    await unmount();
    localLimitsStore.set(undefined);
    hydrateSettings(db);
    modeStore.set('local');
    await render();
    expect(inUse()?.textContent).toBe(before);
    expect(field('local-context-window')?.value).toBe('65536');
    expect(field('local-max-output')?.value).toBe('16384');
  });
});

describe('the line that says what is in use (ruling 3)', () => {
  it('is a polite status, read from the store: the defaults by their numbers when nothing is declared', async () => {
    await render();
    const line = inUse();
    expect(line?.getAttribute('role')).toBe('status');
    expect(line?.textContent ?? '').toMatch(/In use: Snug’s cautious defaults — 32,768 window \/ 8,192 max output/);
  });

  it('a valid draft not yet committed: the line still shows the stored numbers and says the draft is not saved yet', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-context-window', '131072');
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/In use: 65,536 window \/ 16,384 max output/);
    expect(line).toMatch(/not saved yet/i);
    expect(line).not.toMatch(/131,072/);
  });

  it('while an imported file awaits confirmation: its numbers are not used until it is confirmed', async () => {
    db.setSetting('localContextTokens', 65_536);
    db.setSetting('localMaxOutputTokens', 16_384);
    db.setSetting('needsEndpointConfirm', true);
    hydrateSettings(db);
    modeStore.set('local');
    await render();
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/32,768/);
    expect(line).toMatch(/8,192/);
    expect(line).toMatch(/not used until/i);
    expect(line).not.toMatch(/In use: 65,536/);
  });
});

describe('a caution, not a wall, for numbers too small to work with (ruling 4)', () => {
  // (Slice 19, rule 5: the room is 11,000 where slice 13 had 9,000, and the words say what is true of it.)
  it('window less max output under about 11,000: a polite caution, and the pair is still declared', async () => {
    await render();
    await typeInto('local-context-window', '16384');
    await typeInto('local-max-output', '8192');
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 16_384, maxOutputTokens: 8192 });
    const note = caution();
    expect(note?.getAttribute('role')).toBe('status');
    const words = (note?.textContent ?? '').replace(/\s+/g, ' ');
    expect(words).toMatch(/too little room to change an existing app/i);
    // The number, why, what may happen, and the smallest window that works with THIS max output.
    expect(words).toContain('leaves under about 11,000 tokens');
    expect(words).toContain('its own instructions and tools take about 9,000 of them');
    expect(words).toContain('a change may stop part-way or be refused');
    expect(words).toContain('with this max output the smallest window that gives it room is 19,192 tokens');
    expect(field('local-max-output')?.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('the budget’s own rule: the reply never takes more than half the window, so the same number in both fields can work (fix 2, ruling 2)', async () => {
    await render();
    // (Slice 19, rule 5: 22,000 and 21,998 where 18,000 and 17,998 stood — half of each is the new room, ±1.)
    await typeInto('local-context-window', '22000');
    await typeInto('local-max-output', '22000');
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 22_000, maxOutputTokens: 22_000 });
    expect(caution()).toBeNull();
    await typeInto('local-context-window', '21998');
    await typeInto('local-max-output', '21998');
    await leave('local-max-output');
    expect(caution()).not.toBeNull();
    // The caution and the hint say the rule as the budget works it.
    expect(caution()?.textContent ?? '').toMatch(/never more than half the window/i);
    const hint = container?.querySelector('#local-context-window-hint')?.textContent ?? '';
    expect(hint).toMatch(/never more than half the window/i);
    const said = hint.replace(/\s+/g, ' ');
    expect(said).toContain('what is left should be at least about 11,000 tokens');
    expect(said).toContain('Snug’s own instructions and tools take about 9,000 of them whatever the app');
    // The smallest workable window, said plainly beside the fields — for the default max output and for a small one.
    expect(said).toContain('the smallest window Snug can change an existing app in is 19,192 tokens with a max output of 8,192, or 15,096 with a max output of 4,096');
  });

  // (Slice 19, rule 5: 15,096 / 4,096 leaves exactly the new room, as 13,096 / 4,096 left the old.)
  it('room enough (65,536 / 16,384, or exactly 11,000 left): no caution', async () => {
    await declared(65_536, 16_384);
    await render();
    expect(caution()).toBeNull();
    await typeInto('local-context-window', '15096');
    await typeInto('local-max-output', '4096');
    await leave('local-max-output');
    expect(caution()).toBeNull();
    await typeInto('local-max-output', '4097');
    await leave('local-max-output');
    expect(caution()).not.toBeNull();
  });
});

describe('the caution never vanishes while a small pair is in use (fix 2, ruling 3)', () => {
  it('a valid typed pair is what the caution describes, even over a roomy stored pair', async () => {
    await declared(65_536, 16_384);
    await render();
    expect(caution()).toBeNull();
    await typeInto('local-context-window', '16384');
    await typeInto('local-max-output', '8192');
    // Not left yet: the roomy pair is stored and in use, the typed pair is cautioned.
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(caution()?.textContent ?? '').toMatch(/with these numbers/i);
  });

  it('a wrong character over a small pair in use: the caution stays, about the numbers in use', async () => {
    await declared(16_384, 8192);
    await render();
    expect(caution()?.textContent ?? '').toMatch(/with these numbers/i);
    await typeInto('local-context-window', '16384x');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 16_384, maxOutputTokens: 8192 });
    expect(caution()).not.toBeNull();
    expect(caution()?.textContent ?? '').toMatch(/with the numbers in use/i);
  });

  it('a half-filled draft over a small pair in use: the caution stays', async () => {
    await declared(16_384, 8192);
    await render();
    await typeInto('local-max-output', '');
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 16_384, maxOutputTokens: 8192 });
    expect(caution()?.textContent ?? '').toMatch(/with the numbers in use/i);
  });

  it('both fields cleared but not yet left: the small pair is still in use, and so is the caution', async () => {
    await declared(16_384, 8192);
    await render();
    await typeInto('local-context-window', '');
    await typeInto('local-max-output', '');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 16_384, maxOutputTokens: 8192 });
    expect(caution()?.textContent ?? '').toMatch(/with the numbers in use/i);
    await leave('local-max-output');
    // Withdrawn: the defaults are in use and leave room — no caution.
    expect(localLimitsStore.get()).toBeUndefined();
    expect(caution()).toBeNull();
  });
});

describe('the in-use line claims no provenance (fix 2, ruling 1)', () => {
  it('numbers typed while an imported file awaits confirmation: not used until it is confirmed — and not said to have come with it', async () => {
    db.setSetting('needsEndpointConfirm', true);
    hydrateSettings(db);
    modeStore.set('local');
    await render();
    await typeInto('local-context-window', '65536');
    await typeInto('local-max-output', '16384');
    await pressEnter('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 65_536, maxOutputTokens: 16_384 });
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ outputTokens: 8192, source: 'default' });
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/In use: Snug’s cautious defaults — 32,768 window \/ 8,192 max output/);
    expect(line).toMatch(/the numbers in these fields are not used until you confirm the imported file’s settings above/i);
    expect(line).not.toMatch(/came with/i);
  });

  it('numbers that did arrive with the file: the same sentence', async () => {
    db.setSetting('localContextTokens', 65_536);
    db.setSetting('localMaxOutputTokens', 16_384);
    db.setSetting('needsEndpointConfirm', true);
    hydrateSettings(db);
    modeStore.set('local');
    await render();
    const line = inUse()?.textContent ?? '';
    expect(line).toMatch(/the numbers in these fields are not used until you confirm the imported file’s settings above/i);
    expect(line).not.toMatch(/came with/i);
  });
});

describe('two pins the verifier found missing (fix 2, ruling 4)', () => {
  it('a pair hydrated while Settings is open replaces the fields; leaving a field then keeps it, not the stale draft', async () => {
    await declared(65_536, 16_384);
    await render();
    expect(field('local-context-window')?.value).toBe('65536');
    await act(async () => {
      db.setSetting('localContextTokens', 32_768);
      db.setSetting('localMaxOutputTokens', 4096);
      hydrateSettings(db);
      modeStore.set('local');
      await flush();
    });
    expect(localLimitsStore.get()).toEqual({ contextTokens: 32_768, maxOutputTokens: 4096 });
    expect(field('local-context-window')?.value).toBe('32768');
    expect(field('local-max-output')?.value).toBe('4096');
    await leave('local-context-window');
    await leave('local-max-output');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 32_768, maxOutputTokens: 4096 });
    expect(db.getSetting('localContextTokens')).toBe(32_768);
    expect(db.getSetting('localMaxOutputTokens')).toBe(4096);
  });

  it('leaving the WINDOW field saves a valid pair', async () => {
    await declared(65_536, 16_384);
    await render();
    await typeInto('local-context-window', '131072');
    expect(localLimitsStore.get()?.contextTokens).toBe(65_536);
    await leave('local-context-window');
    expect(localLimitsStore.get()).toEqual({ contextTokens: 131_072, maxOutputTokens: 16_384 });
    expect(db.getSetting('localContextTokens')).toBe(131_072);
    expect(turnLimits('local', 'llama3.2')?.limits).toEqual({ inputTokens: 131_072, outputTokens: 16_384, source: 'known' });
  });
});

describe('the hint’s words (fix 2, ruling 5)', () => {
  it('says to declare the smallest of each, and that a number is saved only when the two make a valid pair', async () => {
    await render();
    const hint = container?.querySelector('#local-context-window-hint')?.textContent ?? '';
    expect(hint).toMatch(/declare the smallest of each/i);
    expect(hint).toMatch(/a number is saved when you leave its field or press Enter and the two make a valid pair/i);
  });
});
