// claude-key-models.spec.ts — TASK-20261221-claude-key-models, slice 4 (AC1, AC2, AC4, AC5, AC8), in a
// REAL browser on the demo-free path: a Claude key saved in Settings shows the ACCOUNT's models at
// once, and the same list — with a thinking level where the chosen model has one — is offered by the
// brain chip's popover, the build page's select and an owned app's header.
//
// "Anthropic" here is a routed fake: every request to `https://api.anthropic.com` is answered by this
// file, so nothing leaves the machine and the key is a made-up string no agent or account ever held
// (C1). What only a browser can show, and so is asserted here rather than in the unit suites:
//   - the request really is the browser's own cross-origin GET, with the key in `x-api-key`, the
//     browser-access header and the Models API version — and NOTHING is asked before a key is saved;
//   - the rendered selects carry the account's names in the API's order, as TEXT (a name with markup
//     in it creates no element);
//   - the chip's level row is one control: a segment tap and the native select agree;
//   - a list that fails is named in place by the adapter's sentence, the earlier list is kept and
//     labelled, and at 375 px Settings and the build page do not scroll sideways (jsdom has no layout
//     — lessons/browsers.md). In the two header selects the sentence is the Claude group's last row —
//     one that cannot be chosen — and the select's accessible description, so the run header's
//     geometry is THE SAME with and without a failure: measured 2026-12-21, the sentence as a visible
//     note beside the select widened its label by 34 px and squeezed the next control;
//   - the KEYBOARD: "try again" pressed with Enter stays the focused control while Anthropic is asked
//     again (held open here) and when it fails again, and a retry that works hands focus to the model
//     select — a real browser's focus, which drops to `<body>` when a focused control is removed.
//
// A MEASURED FACT THIS SPEC DOES NOT FIX (recorded as an annotation, and in the task's journal): an
// owned app's header with a key saved already scrolls a 375 px page sideways — by 21 px on the
// pre-slice selects too (the model select is 132 px of a 351 px row; `mobile.spec.ts` runs the demo
// brain, which renders no select). The stylesheet is outside this slice; what is pinned here is that
// a failed list changes nothing about it.

import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page, type Request } from '@playwright/test';

import { CLAUDE_KEY_COPY } from '../src/ui/claudeKeyCopy';
import { AWAITS_INTEGRATION, playgroundDir } from './helpers';

const hasApp = process.env.SNUG_E2E_HAS_APP === '1';

/** A made-up key in Anthropic's shape, assembled so no scanner reads it as a real one. */
const FAKE_KEY = ['sk', 'ant', 'api03', 'E2E-claude-key-models-slice4-0123456789-abcdefghij'].join('-');

/** The adapter's fixed sentence for an unreachable list, read from its ONE home — never retyped here. */
const UNAVAILABLE = /\[ANTHROPIC_ERROR_CODES\.MODELS_UNAVAILABLE\]: "([^"]+)"/.exec(
  fs.readFileSync(path.join(playgroundDir(), '..', '..', 'packages', 'adapters', 'src', 'errors.ts'), 'utf8'),
)?.[1];

const leaf = (supported: boolean): { supported: boolean } => ({ supported });
const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
function model(id: string, displayName: string, levels: readonly string[], adaptive: boolean): Record<string, unknown> {
  return {
    type: 'model',
    id,
    display_name: displayName,
    created_at: '2026-01-01T00:00:00Z',
    max_input_tokens: 1_000_000,
    max_tokens: 64_000,
    capabilities: {
      thinking: { supported: adaptive, types: { adaptive: leaf(adaptive), enabled: leaf(false) } },
      effort: { supported: levels.length > 0, ...Object.fromEntries(LEVELS.map((key) => [key, leaf(levels.includes(key))])) },
    },
  };
}

const HOSTILE = 'Haiku <img src=x onerror="window.__pwned=1"> 4.5';
/** The account's list, newest first — names no catalogue of ours carries, so a catalogue label cannot pass for one. */
const ACCOUNT = [
  model('claude-opus-5-5', 'Opus 5.5 (as the account names it)', ['low', 'medium', 'high', 'xhigh', 'max'], true),
  model('claude-sonnet-5', 'Sonnet 5 (as the account names it)', ['low', 'medium', 'high'], true),
  model('claude-haiku-4-5', HOSTILE, [], false),
];
const NAMES = ['Opus 5.5 (as the account names it)', 'Sonnet 5 (as the account names it)', HOSTILE];

interface FakeAnthropic {
  /** Every models request the browser made (preflights excluded). */
  readonly lists: Request[];
  /** Every other request to Anthropic. */
  readonly others: Request[];
  /** What the models endpoint answers next. */
  status: number;
  /** While set, a models request is held open — "Anthropic has not answered yet" — until it resolves. */
  hold: Promise<void> | undefined;
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };

async function routeAnthropic(page: Page): Promise<FakeAnthropic> {
  const fake: FakeAnthropic = { lists: [], others: [], status: 200, hold: undefined };
  await page.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (new URL(request.url()).pathname !== '/v1/models') {
      fake.others.push(request);
      return route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: '{}' });
    }
    fake.lists.push(request);
    if (fake.hold !== undefined) await fake.hold;
    if (fake.status !== 200) return route.fulfill({ status: fake.status, headers: CORS, contentType: 'application/json', body: '{}' });
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: 'application/json',
      body: JSON.stringify({ data: ACCOUNT, has_more: false, first_id: null, last_id: null }),
    });
  });
  return fake;
}

const sidewaysOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  expect(await sidewaysOverflow(page), 'the page must never scroll sideways').toBeLessThanOrEqual(1);
}

/**
 * Where the run header's controls sit AT REST — every direct child of the header, its buttons and the
 * select. The pointer is parked off the header first (a hovered button lifts by a pixel) and running
 * transitions are waited out, so two reads differ only when the layout does.
 */
async function headerGeometry(page: Page): Promise<string[]> {
  await page.mouse.move(2, 700);
  return page.evaluate(async () => {
    await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
    return Array.from(document.querySelectorAll('.run-header > *, .run-header button, [data-testid="app-model-select"]')).map((el) => {
      const box = el.getBoundingClientRect();
      return `${el.tagName}:${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)}x${Math.round(box.height)}`;
    });
  });
}

const fixture = (name: string): string => fs.readFileSync(path.join(playgroundDir(), 'e2e', 'fixtures', name), 'utf8');
const bundle = (displayName: string, html: string): Buffer =>
  Buffer.from(
    JSON.stringify({
      format: 'snug-app-bundle/1',
      lineage: crypto.randomUUID(),
      sharedAt: new Date().toISOString(),
      app: { displayName, usesDb: true },
      html,
      connections: [],
    }),
  );

test.describe('the Claude key’s models and levels (TASK-20261221-claude-key-models)', () => {
  test.skip(!hasApp, AWAITS_INTEGRATION);

  test('a saved key lists the account’s models at once; the chip, the build page and an app header offer the same; a failed list is named in place and moves nothing at 375 px', async ({ page }) => {
    test.setTimeout(150_000);
    expect(UNAVAILABLE, 'the adapter’s sentence was found in its home').toBeTruthy();
    const anthropic = await routeAnthropic(page);

    // ---- No key yet: Settings opens, and Anthropic is asked nothing. ----
    await page.goto('/settings');
    await expect(page.getByTestId('provider-row-anthropic')).toBeVisible();
    await expect(page.getByTestId('provider-model-anthropic')).toHaveCount(0);
    expect(anthropic.lists).toHaveLength(0);

    // ---- ONE act: the key goes in, the account's models are there (AC8). ----
    await page.locator('#byok-key-anthropic').fill(FAKE_KEY);
    const settingsModel = page.getByTestId('provider-model-anthropic');
    await expect(settingsModel.locator('option')).toHaveText(['provider default (Sonnet 5 (as the account names it))', ...NAMES], { timeout: 15_000 });
    expect(anthropic.lists).toHaveLength(1);
    const asked = anthropic.lists[0]!;
    expect(asked.method()).toBe('GET');
    expect(new URL(asked.url()).origin).toBe('https://api.anthropic.com');
    expect(await asked.headerValue('x-api-key')).toBe(FAKE_KEY);
    expect(await asked.headerValue('anthropic-version')).toBe('2026-10-21');
    expect(await asked.headerValue('anthropic-dangerous-direct-browser-access')).toBe('true');
    // A name is text: the markup in one created nothing.
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(page.getByTestId('anthropic-models-failure')).toHaveCount(0);
    await expect(page.getByTestId('anthropic-models-note')).toHaveCount(0);

    // ---- The level is the chosen model's own (AC2). ----
    const settingsLevel = page.getByTestId('provider-effort-anthropic');
    await expect(settingsLevel.locator('option')).toHaveText([CLAUDE_KEY_COPY.levelDefault, 'low', 'medium', 'high']);
    await settingsModel.selectOption('claude-opus-5-5');
    await expect(settingsLevel.locator('option')).toHaveText([CLAUDE_KEY_COPY.levelDefault, 'low', 'medium', 'high', 'xhigh', 'max']);
    await settingsLevel.selectOption('xhigh');
    await settingsModel.selectOption('claude-haiku-4-5');
    await expect(settingsLevel).toHaveCount(0);
    await settingsModel.selectOption('claude-opus-5-5');
    await expect(settingsLevel).toHaveValue('xhigh');
    // The key is on screen nowhere (its own field is a password input, whose value is not page text).
    await expect(page.locator('body')).not.toContainText(FAKE_KEY);

    // ---- The chip's popover: the same list, the same level, one control two ways. ----
    const chip = page.getByTestId('brain-chip');
    await expect(chip).toHaveAttribute('data-brain', 'anthropic');
    await chip.click();
    const chipModel = page.getByTestId('brain-menu-model-select');
    await expect(chipModel.locator('option')).toHaveText(['default (Sonnet 5 (as the account names it))', ...NAMES]);
    await expect(chipModel).toHaveValue('claude-opus-5-5');
    const chipLevel = page.getByTestId('brain-menu-effort');
    await expect(chipLevel).toHaveValue('xhigh');
    await expect(page.getByTestId('brain-level-xhigh')).toHaveAttribute('data-selected', 'true');
    // A tap on a segment is a tap on the level (the overlap is real geometry — click through it).
    const low = page.getByTestId('brain-level-low');
    const box = await low.boundingBox();
    expect(box, 'the segment has a box').not.toBeNull();
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(chipLevel).toHaveValue('low');
    await expect(settingsLevel).toHaveValue('low');
    // Keyboard and screen reader: the native select IS the control — the tap left focus on it, and it
    // is the one combobox named "thinking level" (the segments are hidden from assistive technology).
    await expect(chipLevel).toBeFocused();
    await expect(page.getByTestId('brain-menu').getByRole('combobox', { name: 'thinking level' })).toHaveCount(1);
    await expect(page.getByTestId('brain-menu').getByRole('combobox', { name: 'model' })).toHaveCount(1);
    await chipLevel.selectOption('xhigh');
    await expect(page.getByTestId('brain-level-xhigh')).toHaveAttribute('data-selected', 'true');
    await expect(settingsLevel).toHaveValue('xhigh');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('brain-menu')).toHaveCount(0);
    // Every picker read ONE list.
    expect(anthropic.lists).toHaveLength(1);

    // ---- An owned app's header (installed through Settings — a click path, never a reload). ----
    await page
      .locator('[data-testid="add-shared-app"] input[type="file"]')
      .setInputFiles({ name: 'ledger.snug', mimeType: 'application/json', buffer: bundle('Ledger', fixture('access-source.html')) });
    await expect(page).toHaveURL(/\/run\/shared--[0-9a-f]{64}/, { timeout: 20_000 });
    await page.getByTestId('shared-install').click();
    await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/, { timeout: 20_000 });
    const appModel = page.getByTestId('app-model-select');
    await expect(appModel.locator('option')).toHaveText(['default (Anthropic · Opus 5.5 (as the account names it))', ...NAMES]);
    await expect(appModel.locator('optgroup')).toHaveAttribute('label', 'Anthropic');
    await appModel.selectOption('anthropic:claude-sonnet-5');
    await expect(appModel).toHaveValue('anthropic:claude-sonnet-5');
    await expect(page.getByTestId('app-model-list-note')).toHaveCount(0);
    const runUrl = page.url();
    // The header at 375 px while the list is healthy — the baseline a failure must not move.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByTestId('share-app')).toBeVisible();
    const healthyHeader = await headerGeometry(page);
    const healthyOverflow = await sidewaysOverflow(page);
    test.info().annotations.push({
      type: 'measured',
      description: `an owned app's header with a Claude key saved overflows a 375 px page by ${healthyOverflow} px with a healthy list (21 px on the pre-slice selects, 2026-12-21) — not fixed here`,
    });

    // ---- The build page's select. ----
    await page.getByRole('link', { name: 'build' }).click();
    const builderModel = page.getByTestId('builder-model-select');
    await expect(builderModel.locator('option')).toHaveText(['default (Anthropic · Opus 5.5 (as the account names it))', ...NAMES]);
    expect(anthropic.lists).toHaveLength(1);

    // ---- Anthropic stops answering: Settings opening asks again (AC1), and the failure is named in place (AC5). ----
    anthropic.status = 503;
    await page.getByRole('link', { name: 'settings' }).click();
    const failure = page.getByTestId('anthropic-models-failure');
    await expect(failure).toHaveText(UNAVAILABLE!, { timeout: 15_000 });
    expect(anthropic.lists).toHaveLength(2);
    await expect(page.getByTestId('anthropic-models-note')).toHaveText(CLAUDE_KEY_COPY.stale);
    // The earlier list is kept, with its levels; the chosen model is still the chosen model.
    await expect(settingsModel.locator('option')).toHaveText(['provider default (Sonnet 5 (as the account names it))', ...NAMES]);
    await expect(settingsModel).toHaveValue('claude-opus-5-5');
    await expect(settingsLevel).toHaveValue('xhigh');
    await expect(page.getByTestId('anthropic-models-retry')).toBeVisible();
    await expectNoHorizontalScroll(page);

    // ---- The keyboard on "try again": Enter, and focus never leaves the button while Anthropic is asked — nor when it fails again. ----
    const retry = page.getByTestId('anthropic-models-retry');
    let answer!: () => void;
    anthropic.hold = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(retry).toHaveAttribute('aria-busy', 'true');
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    // Never the `disabled` attribute: a focused control that becomes disabled loses the keyboard.
    expect(await retry.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false);
    await expect(retry).toBeFocused();
    // What is happening is said, in the status region; the earlier list stays where it was.
    const asking = page.getByTestId('anthropic-models-loading');
    await expect(asking).toHaveAttribute('role', 'status');
    await expect(asking).toHaveText(CLAUDE_KEY_COPY.loading);
    await expect(asking).toBeVisible();
    await expect(failure).toHaveCount(0);
    await expect(settingsModel.locator('option')).toHaveText(['provider default (Sonnet 5 (as the account names it))', ...NAMES]);
    // A second press while it is out asks nothing more.
    await page.keyboard.press('Enter');
    expect(anthropic.lists).toHaveLength(3);
    anthropic.hold = undefined;
    answer();
    await expect(failure).toHaveText(UNAVAILABLE!, { timeout: 15_000 });
    await expect(retry).toBeFocused();
    await expect(retry).toHaveAttribute('aria-busy', 'false');
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
    // The region is still on the page, silent — it was there before it spoke, and is after.
    await expect(asking).toHaveCount(1);
    await expect(asking).toHaveText('');
    expect(anthropic.lists).toHaveLength(3);
    await expectNoHorizontalScroll(page);

    // The build page, 375 px: the sentence is the group's last row and the select's description.
    await page.getByRole('link', { name: 'build' }).click();
    await expect(builderModel.locator('optgroup')).toHaveAttribute('label', `Anthropic (${CLAUDE_KEY_COPY.staleGroup})`);
    await expect(builderModel.locator('option:disabled')).toHaveText([UNAVAILABLE!]);
    await expect(builderModel).toHaveAccessibleDescription(UNAVAILABLE!);
    await expect(builderModel).toBeVisible();
    await expectNoHorizontalScroll(page);

    // The app's header, 375 px, with the list failed — back by history, never a reload.
    await page.goBack();
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(runUrl);
    await expect(appModel.locator('option:disabled')).toHaveText([UNAVAILABLE!]);
    await expect(appModel).toHaveAccessibleDescription(UNAVAILABLE!);
    await expect(appModel.locator('optgroup')).toHaveAttribute('label', `Anthropic (${CLAUDE_KEY_COPY.staleGroup})`);
    await expect(appModel).toHaveValue('anthropic:claude-sonnet-5');
    await expect(appModel).toBeVisible();
    await expect(page.getByTestId('share-app')).toBeVisible();
    await expect(page.getByTestId('schedule-app')).toBeVisible();
    // A failed list moves NOTHING in the header: the same boxes, the same overflow as with a healthy one.
    expect(await headerGeometry(page)).toEqual(healthyHeader);
    expect(await sidewaysOverflow(page)).toBe(healthyOverflow);

    // ---- "try again" is the act: Anthropic answers, and the note is gone everywhere. ----
    anthropic.status = 200;
    await page.getByRole('link', { name: 'settings' }).click();
    await expect(failure).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('anthropic-models-note')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(FAKE_KEY);

    // ---- And by the keyboard: a retry that WORKS takes the button away — focus goes to the model select, never to <body>. ----
    anthropic.status = 503;
    await page.getByRole('link', { name: 'build' }).click();
    await page.getByRole('link', { name: 'settings' }).click();
    await expect(failure).toHaveText(UNAVAILABLE!, { timeout: 15_000 });
    anthropic.status = 200;
    await retry.focus();
    await page.keyboard.press('Enter');
    await expect(failure).toHaveCount(0, { timeout: 15_000 });
    await expect(retry).toHaveCount(0);
    await expect(settingsModel).toBeFocused();
    await expect(settingsModel.locator('option')).toHaveText(['provider default (Sonnet 5 (as the account names it))', ...NAMES]);
    await expectNoHorizontalScroll(page);
  });
});
