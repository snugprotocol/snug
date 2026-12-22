// e2e/proven-updates-harness.ts — the shared fixtures and helpers of proven-updates.spec.ts
// (TASK-20261221-proven-updates, slice 7). Not a spec (the name carries no `.spec`), and nothing
// in `src/` imports it.
//
// What every test of that spec gets, without asking:
//   brain  a scripted local model on the loopback (fixtures/scripted-brain.ts), started for the
//          test and closed with it;
//   watch  three standing checks, asserted when the test ends —
//            1. NOTHING LEAVES THE MACHINE: every request the browser makes is to the app's own
//               dev server or to the scripted brain; anything else is refused before it is sent
//               and fails the test (no real model, no real CDN, no real key — C1, C5);
//            2. EVERY APP FRAME IS SANDBOXED AS C2 SAYS: every iframe that entered the page — the
//               running app's and the hidden rehearsal's — carried `sandbox="allow-scripts"`
//               exactly, when it was inserted and for as long as it lived;
//            3. THE SCRIPT WAS THE WHOLE CONVERSATION: no builder request went unanswered by a
//               step, and no request of a kind the spec did not expect was made.

import fs from 'node:fs';

import { expect, test as base, type FrameLocator, type Locator, type Page } from '@playwright/test';

import { APP_PORT } from './helpers';
import { ScriptedBrain, type Gate } from './fixtures/scripted-brain';

export const hasApp = process.env.SNUG_E2E_HAS_APP === '1';

/** One document given to one iframe, as the page saw it: at the frame's insertion, or when its `srcdoc` was written. */
export interface SeenFrame {
  /** The `sandbox` attribute at that moment (`null` = none). */
  sandbox: string | null;
  /** Inside the hidden rehearsal host (`data-testid="rehearsal-host"`). */
  rehearsal: boolean;
  /** Inside the run view's frame wrapper (`data-testid="frame-wrap"`). */
  live: boolean;
  /** Still in the document when it was noted (a development build mounts, unmounts and mounts again). */
  connected: boolean;
  /** `visibility` of the frame as computed then. */
  visibility: string;
  /** The `<h1 id="title">` text of the document it was given (its `srcdoc`), when it has one. */
  heading: string | null;
}

export interface Watch {
  /** Requests to any host but the app's and the brain's — refused, and expected to be none. */
  readonly outside: string[];
  /** Hosts the browser did reach, de-duplicated. */
  readonly reached: Set<string>;
  /** Every document given to an iframe so far, in order (see `SeenFrame`). */
  frames: () => Promise<SeenFrame[]>;
  /** Every later write to an iframe's `sandbox` attribute (expected: none). */
  sandboxWrites: () => Promise<Array<string | null>>;
  /** Every text the chat's status lines (`update-checking`, `turn-activity`) have shown, in order, repeats collapsed. */
  labels: () => Promise<string[]>;
}

declare global {
  interface Window {
    __provenFrames?: SeenFrame[];
    __provenSandboxWrites?: Array<string | null>;
    __provenLabels?: string[];
  }
}

/** Runs in the page before any of its scripts: note every iframe as it is inserted, and every document it is given. */
function recordFrames(): void {
  if (window.top !== window) return; // the app page only — never inside an app's own frame
  const seen: SeenFrame[] = [];
  const writes: Array<string | null> = [];
  window.__provenFrames = seen;
  window.__provenSandboxWrites = writes;
  // Every text the chat's two status lines have shown — the start-up check's and the turn's own.
  // A label that is on screen for half a second is seen here when it is drawn, not polled for.
  const labels: string[] = [];
  window.__provenLabels = labels;
  const noteLabels = (): void => {
    for (const line of document.querySelectorAll('[data-testid="update-checking"], [data-testid="turn-activity"]')) {
      const text = line.textContent ?? '';
      if (text !== '' && labels[labels.length - 1] !== text) labels.push(text);
    }
  };
  const known = new WeakSet<Element>();
  const note = (frame: HTMLIFrameElement): void => {
    known.add(frame);
    const heading = /<h1 id="title">([^<]*)<\/h1>/.exec(frame.getAttribute('srcdoc') ?? '');
    seen.push({
      sandbox: frame.getAttribute('sandbox'),
      rehearsal: frame.closest('[data-testid="rehearsal-host"]') !== null,
      live: frame.closest('[data-testid="frame-wrap"]') !== null,
      connected: frame.isConnected,
      visibility: getComputedStyle(frame).visibility,
      heading: heading === null ? null : (heading[1] ?? null),
    });
  };
  new MutationObserver((records) => {
    noteLabels();
    for (const record of records) {
      if (record.type === 'characterData') continue;
      if (record.type === 'attributes') {
        if (!(record.target instanceof HTMLIFrameElement)) continue;
        if (record.attributeName === 'sandbox') {
          if (known.has(record.target)) writes.push(record.target.getAttribute('sandbox'));
        } else {
          note(record.target); // a new document for a frame already in the page
        }
        continue;
      }
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node instanceof HTMLIFrameElement) note(node);
        for (const frame of node.querySelectorAll('iframe')) note(frame);
      }
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['sandbox', 'srcdoc'] });
}

export const test = base.extend<{ brain: ScriptedBrain; watch: Watch }>({
  brain: async ({}, use) => {
    const brain = await ScriptedBrain.start();
    await use(brain);
    await brain.close();
  },
  watch: [
    async ({ page, brain }, use, testInfo) => {
      const allowed = new Set([`127.0.0.1:${APP_PORT}`, brain.host]);
      const outside: string[] = [];
      const reached = new Set<string>();
      await page.context().route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return route.fallback();
        if (allowed.has(url.host)) {
          reached.add(url.host);
          return route.fallback();
        }
        outside.push(`${route.request().method()} ${url.origin}${url.pathname}`);
        return route.abort('blockedbyclient');
      });
      await page.addInitScript(recordFrames);
      const watch: Watch = {
        outside,
        reached,
        frames: () => page.evaluate(() => window.__provenFrames ?? []),
        sandboxWrites: () => page.evaluate(() => window.__provenSandboxWrites ?? []),
        labels: () => page.evaluate(() => window.__provenLabels ?? []),
      };
      await use(watch);

      // ---- a test that failed — or is EXPECTED to (a row kept for a product defect; none today) — leaves its
      // evidence: the conversation as the app sent it, what the chat said, the frames, the screen.
      // (`SNUG_E2E_EVIDENCE=1` writes it for every test — to look at what a passing row showed.)
      if (process.env.SNUG_E2E_EVIDENCE === '1' || testInfo.status !== 'passed' || testInfo.expectedStatus !== 'passed' || brain.exhausted > 0 || brain.other.length > 0) {
        // Written as files under the test's own output folder (test-results/<test>/), so they are there to read after a run.
        fs.mkdirSync(testInfo.outputDir, { recursive: true });
        fs.writeFileSync(testInfo.outputPath('conversation.json'), JSON.stringify(conversationOf(brain), null, 2));
        fs.writeFileSync(testInfo.outputPath('rail.txt'), await page.locator('.rail').innerText().catch(() => ''));
        fs.writeFileSync(testInfo.outputPath('frames.json'), JSON.stringify(await watch.frames().catch(() => []), null, 2));
        await page.screenshot({ path: testInfo.outputPath('screen.png'), fullPage: true }).catch(() => undefined);
      }

      // ---- the standing checks (skipped for a test that never opened the app)
      if (page.url() === 'about:blank') return;
      expect(outside, 'no request may leave for a host that is not this machine’s app or the scripted brain').toEqual([]);
      const frames = await watch.frames();
      expect(frames.filter((frame) => frame.sandbox !== 'allow-scripts'), 'C2: every app frame — running or rehearsed — is sandbox="allow-scripts" exactly').toEqual([]);
      expect(await watch.sandboxWrites(), 'C2: no frame’s sandbox attribute is written after it is inserted').toEqual([]);
      expect(brain.exhausted, 'every builder request was answered by a scripted step').toBe(0);
      expect(brain.remaining, 'every scripted step was used — a turn that made FEWER model calls than its script expected is a failure too').toBe(0);
      expect(brain.strays, 'the app asks its local endpoint for chat completions and nothing else').toEqual([]);
      expect(brain.other.map((request) => request.system.slice(0, 80)), 'no model request of an unexpected kind').toEqual([]);
      expect(brain.requests.every((request) => request.placeholderAuth), 'C1: the only credential on the wire is the local adapter’s placeholder — no key').toBe(true);
    },
    { auto: true },
  ],
});

export { expect };

/** The conversation in brief — what a failed test attaches: every request's kind, tools, block tail and messages. */
function conversationOf(brain: ScriptedBrain): unknown[] {
  const brief = (text: string | null, max: number): string => ((text ?? '').length <= max ? (text ?? '') : `${(text ?? '').slice(0, max)} … (${(text ?? '').length} chars)`);
  return brain.requests.map((request) => ({
    n: request.n,
    kind: request.kind,
    answered: request.answered,
    chars: request.chars,
    measured: request.measured,
    systemChars: request.system.length,
    maxTokens: request.body.max_completion_tokens,
    tools: request.toolNames,
    systemTail: request.system.slice(-2500),
    messages: request.messages.map((message) => ({
      role: message.role,
      content: brief(message.content, 3000),
      ...(message.tool_calls !== undefined ? { tool_calls: brief(JSON.stringify(message.tool_calls), 1500) } : {}),
    })),
  }));
}

/** The running app's frame, by the exact sandbox C2 requires. */
export const appFrame = (page: Page): FrameLocator => page.frameLocator('[data-testid="frame-wrap"] iframe[sandbox="allow-scripts"]');

export const rail = (page: Page): Locator => page.locator('.rail');
export const composer = (page: Page): Locator => page.getByRole('textbox', { name: 'message the agent' });
export const notice = (page: Page): Locator => page.getByTestId('update-notice');

/** What a person declares for their local model in Settings' two fields. */
export interface DeclaredLimits {
  window: number;
  output: number;
}

/**
 * Choose the local model in Settings and point it at the scripted brain — the clicks and typing a
 * person makes. With `declare`, the two limits are typed into their fields and saved with Enter.
 * No key is typed anywhere: the local brain has none.
 */
export async function chooseLocalBrain(page: Page, brain: ScriptedBrain, declare?: DeclaredLimits): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('group', { name: 'where the agent runs' }).getByRole('button', { name: 'local model' }).click();
  await page.locator('#local-url').fill(brain.url);
  await page.locator('#model-id').fill('scripted-local');
  await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-brain', 'local');
  if (declare !== undefined) await declareLimits(page, declare);
}

/** Type the two limits and press Enter; the in-use line then states them. */
export async function declareLimits(page: Page, limits: DeclaredLimits): Promise<void> {
  await page.locator('#local-context-window').fill(String(limits.window));
  await page.locator('#local-max-output').fill(String(limits.output));
  await page.locator('#local-max-output').press('Enter');
  await expect(page.getByTestId('local-limits-in-use')).toContainText(limits.window.toLocaleString('en-US'));
  await expect(page.getByTestId('local-limits-in-use')).toContainText(limits.output.toLocaleString('en-US'));
}

/**
 * Install an app into the file through Settings' "add a shared app" — a click path, never a seam
 * — and land on its run view with the chat open. Answers the app's id.
 */
export async function installApp(page: Page, displayName: string, html: string, opts: { usesDb?: boolean } = {}): Promise<string> {
  if (!/\/settings$/.test(page.url())) await page.goto('/settings');
  const bundle = Buffer.from(
    JSON.stringify({
      format: 'snug-app-bundle/1',
      lineage: crypto.randomUUID(),
      sharedAt: new Date().toISOString(),
      app: { displayName, usesDb: opts.usesDb ?? false },
      html,
      connections: [],
    }),
  );
  await page.locator('[data-testid="add-shared-app"] input[type="file"]').setInputFiles({ name: `${displayName.toLowerCase()}.snug`, mimeType: 'application/json', buffer: bundle });
  await expect(page).toHaveURL(/\/run\/shared--[0-9a-f]{64}/, { timeout: 20_000 });
  await page.getByTestId('shared-install').click();
  await expect(page).toHaveURL(/\/run\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(appFrame(page).locator('#status')).toHaveText('ready', { timeout: 30_000 });
  await openRailTab(page, 'chat');
  await expect(composer(page)).toBeVisible();
  return new URL(page.url()).pathname.split('/').pop()!;
}

export async function openRailTab(page: Page, tab: 'chat' | 'inspector' | 'docs' | 'versions'): Promise<void> {
  const button = page.getByRole('group', { name: 'rail tabs' }).getByRole('button', { name: tab, exact: true });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
}

/** Send one message in the rail chat, as a person does: type it, press Enter. */
export async function say(page: Page, text: string): Promise<void> {
  await composer(page).fill(text);
  await composer(page).press('Enter');
}

/** The turn is over: the composer's button is `send` again (it is `stop` while a turn runs). */
export async function turnOver(page: Page, timeout = 30_000): Promise<void> {
  await expect(rail(page).getByRole('button', { name: 'stop' })).toHaveCount(0, { timeout });
  await expect(rail(page).getByRole('button', { name: 'send' })).toBeVisible();
}

/** The Versions tab's rows, newest first (`v2 current`, `v1 factory`), read and the chat tab restored. */
export async function versions(page: Page): Promise<string[]> {
  await openRailTab(page, 'versions');
  await expect(page.locator('.version-row-title').first()).toBeVisible();
  const rows = (await page.locator('.version-row-title').allTextContents()).map((row) =>
    row
      .replace(/(current|factory)/g, ' $1')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  await openRailTab(page, 'chat');
  return rows;
}

/** The rehearsal frames the page has mounted so far. */
export async function rehearsals(watch: Watch): Promise<SeenFrame[]> {
  return (await watch.frames()).filter((frame) => frame.rehearsal);
}

/** The text of every message of a recorded request, joined — for "this was (not) sent". */
export const sentText = (request: { system: string; messages: Array<{ content: string | null; tool_calls?: unknown }> }): string =>
  [request.system, ...request.messages.map((message) => `${message.content ?? ''}${message.tool_calls !== undefined ? JSON.stringify(message.tool_calls) : ''}`)].join('\n');

/** A request is being held at this gate — waited for on the gate itself, with a deadline. */
export async function heldAt(gate: Gate, what: string): Promise<void> {
  await expect.poll(() => gate.arrived, { message: `the model was asked ${what}`, timeout: 30_000 }).toBe(true);
}
