// artifact.spec.ts — the host kit inside the Claude artifact runtime, FAKED on the real
// built page (TASK-20260905-binding-a-artifacts) — and, since the September chat runtime was
// measured gone (TASK-20261003 R5 C2), a page that still meets that runtime's flat
// `window.claude.complete` booting as a plain page. The fakes record every call; the
// page is the real one, served by the suite's static server and, for the hand-in and the
// seed, re-served with blocks spliced in through `page.route` (never by writing into
// dist/ — check-host-kit refuses a second file). The REAL runtimes are the owner's walk
// (AC13), journaled with the artifact URL.
import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Browser, type FrameLocator, type Locator, type Page } from '@playwright/test';

import { wrapAsViewerPage } from '../../../scripts/fixtures/viewer-wrapper.mjs';
import { readBundleBlocks, readDbBlock, tokenizeTopLevel, unwrapViewerPage, upsertBundleBlock } from '../../../scripts/lib/page-blocks.mjs';
import { fakeRecord, installHostedFake, installSeptemberChatFake } from './artifact-helpers';
import { KIT_DIST_FILE, KIT_URL, buildProbeUserFile, capsAppHtml, installRoutePolicy, watchConsole } from './helpers';

const frameElement = (page: Page): Locator => page.locator('[data-testid="frame-wrap"] iframe').first();
const appFrame = (page: Page): FrameLocator => page.frameLocator('[data-testid="frame-wrap"] iframe[sandbox="allow-scripts"]');
const INSTALLED_ROUTE = /#\/run\/(?!starter--)[0-9a-f-]{8,}/;
const LINEAGE = '0f5e1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';

const builtPage = (): string => fs.readFileSync(KIT_DIST_FILE, 'utf8');

type Wrap = (kitHtml: string) => string;

/**
 * The contract-0.2.67 stored form (TASK-20261003 R5 C3), cut from a REAL read-back — the
 * chat-created artifact of 2026-10-03, a complete document inside the platform's skeleton
 * (`scripts/fixtures/readback-0.2.67/`) — never restated: the exact bytes before and after
 * the document it carries, put around the kit page instead.
 */
const wrapInSkeleton: Wrap = (() => {
  const readBack = fs.readFileSync(path.resolve(path.dirname(KIT_DIST_FILE), '../../../scripts/fixtures/readback-0.2.67/chat-created-nested-document.html'), 'utf8');
  const carried = unwrapViewerPage(readBack).html;
  if (carried === undefined) throw new Error('the 0.2.67 read-back no longer unwraps — the grammar and its fixture disagree');
  const at = readBack.indexOf(carried);
  const [before, after] = [readBack.slice(0, at), readBack.slice(at + carried.length)];
  return (kitHtml) => `${before}${kitHtml}${after}`;
})();

/**
 * Serve `html` at the kit URL instead of dist/ — WRAPPED the way the platform stores and
 * serves a published page. The default is the September viewer's wrapper (its skeleton and
 * injected runtime around the kit's whole document; measured on the real artifact, AC13
 * 2026-09-06); `wrapInSkeleton` is 0.2.67's. Every hosted test that reads the page's own
 * source (the save act's fetch, the hand-in's blocks) runs against a wrapped page.
 */
async function servePage(page: Page, html: string, wrap: Wrap = wrapAsViewerPage): Promise<void> {
  await page.route(KIT_URL, (route) => route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, body: wrap(html) }));
}

async function installChessAndMove(page: Page): Promise<void> {
  await page.goto(KIT_URL);
  await page.getByRole('button', { name: 'open chess' }).click();
  await page.getByTestId('starter-install').click();
  await expect(page).toHaveURL(INSTALLED_ROUTE, { timeout: 20_000 });
  await expect(frameElement(page)).toBeVisible({ timeout: 20_000 });
  const app = appFrame(page);
  await expect(app.getByRole('grid', { name: 'chessboard' })).toBeVisible({ timeout: 30_000 });
  await app.getByRole('button', { name: /^e2 / }).click();
  await app.getByRole('button', { name: /^e4 / }).click();
}

const bundle = (html: string, name = 'Pomodoro'): string =>
  JSON.stringify({ format: 'snug-app-bundle/1', lineage: LINEAGE, sharedAt: '2026-09-05T00:00:00.000Z', app: { displayName: name, usesDb: false }, html, connections: [] });
const appHtml = (body: string): string => `<!doctype html><html><head><meta charset="utf-8"><title>Pomodoro</title></head><body><h1 id="body">${body}</h1></body></html>`;

/**
 * AC5's save and seed, against the platform's stored form `wrap`: the save act fetches the
 * served (wrapped) page, lifts the kit document out, verifies it, splices the file in and
 * publishes the BARE page ONCE; a fresh browser seeds from the published page served wrapped
 * again.
 */
async function saveAndSeed(page: Page, browser: Browser, wrap: Wrap): Promise<void> {
  await installHostedFake(page);
  await installRoutePolicy(page, { allowJsDelivr: true });
  await servePage(page, builtPage(), wrap);
  await installChessAndMove(page);
  await page.getByTestId('your-file-chip').click();
  await expect(page.getByTestId('your-file-status')).toContainText('unsaved changes');
  await page.getByTestId('your-file-save').click();
  await expect.poll(async () => (await fakeRecord(page)).published.length, { timeout: 30_000 }).toBe(1);
  const published = (await fakeRecord(page)).published[0]!;
  expect(published.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
  // The BARE kit page went to publish — never a wrapper or its injected runtime. Read by
  // STRUCTURE (MIGRATED 2026-10-03, TASK-20261003 R5 C3 — was `not.toContain('frame-runtime')`):
  // since C3 the kit's own script carries the grammar that recognises both wrappers, their
  // measured markers included, so a substring search finds the kit's READER of a wrapper.
  // One <html>, and no classic <script> — the kind the September viewer injected.
  const top = tokenizeTopLevel(published);
  expect(top.filter((e) => e.name === 'html')).toHaveLength(1);
  expect(top.filter((e) => e.name === 'script' && e.attrs.type === undefined)).toEqual([]);
  expect(unwrapViewerPage(published)).toEqual({ html: published, wrapped: false });
  const block = readDbBlock(published);
  expect(block?.manifest).toMatchObject({ format: 'snug-db-block/1', saved: 1 });
  expect(block!.manifest!.bytes).toBeGreaterThan(10_000);
  // Strip through the tokenizer, never a regex: the kit's own script carries the literal
  // `<script type="text/plain" id="snug-db">` text (compose.ts), which a regex would start at.
  const stripped = `${published.slice(0, block!.index!)}${published.slice(block!.end! + 1)}`;
  expect(stripped.length).toBe(builtPage().length);
  expect(stripped).toBe(builtPage());
  // The real runtime reloads the view on publish, so the record STASHES the outcome for the
  // page that comes back (the fake does not reload; the stash is what proves it). The chip's
  // own status may already read "unsaved" again — the running chess app keeps flushing its
  // state to the bucket, which is exactly the working-copy design.
  expect(await page.evaluate(() => sessionStorage.getItem('snug-host:custody-note'))).toContain('saved to this artifact (save #1)');

  // A different browser (empty bucket) opening the PUBLISHED page finds the chess app: the seed.
  const context = await browser.newContext();
  const fresh = await context.newPage();
  await installHostedFake(fresh);
  await installRoutePolicy(fresh, { allowJsDelivr: true });
  await servePage(fresh, published, wrap);
  await fresh.goto(KIT_URL);
  await expect(fresh.getByTestId('installed-tile').filter({ hasText: /chess/i })).toHaveCount(1, { timeout: 20_000 });
  await fresh.getByTestId('your-file-chip').click();
  await expect(fresh.getByTestId('your-file-status')).toHaveCount(0);
  await context.close();
}

test.describe('A1 — the hosted artifact runtime (faked on the built page)', () => {
  test('AC1/AC10: the brain is Claude via sample — no call on load, ONE call per move on quick with cache off; the app frame cannot reach the page’s claude; net/auth false', async ({ page }) => {
    await installHostedFake(page);
    const policy = await installRoutePolicy(page, { allowJsDelivr: true });
    const errors = watchConsole(page);
    await page.goto(KIT_URL);
    await expect(page.getByTestId('brain-chip')).toContainText('Claude · this artifact’s viewer');
    await expect(page.getByTestId('your-file-chip')).toContainText('in this artifact');
    expect((await fakeRecord(page)).sampleCalls).toHaveLength(0); // never on load

    // The caps probe app: honest flags, the CSP signal, and the opaque-origin reach test.
    const file = await buildProbeUserFile();
    await page.goto(`${KIT_URL}#/settings`);
    page.on('dialog', (dialog) => void dialog.accept());
    await page.locator('label.file-btn', { hasText: 'import snug file' }).locator('input[type="file"]').setInputFiles({ name: 'probe.snug', mimeType: 'application/octet-stream', buffer: file });
    // An import replaces the whole file, so the kit asks first, in its own in-page dialog (TASK-20261231-hardening S5).
    await page.getByRole('dialog', { name: 'replace your snug data' }).getByRole('button', { name: 'replace', exact: true }).click();
    await page.goto(`${KIT_URL}#/`);
    await page.getByTestId('installed-tile').filter({ hasText: 'caps probe' }).locator('a.tile-link').click();
    const app = appFrame(page);
    await expect(app.locator('#status')).toHaveText(/done|error/, { timeout: 30_000 });
    const caps = JSON.parse(await app.locator('#caps').textContent().then((t) => t ?? '{}')) as Record<string, unknown>;
    expect(caps.net).toBe(false);
    expect(caps.auth).toBe(false);
    expect(caps.streaming).toBe(true);
    await expect(app.locator('#csp')).toContainText('violation:connect-src');
    await expect(app.locator('#reach')).toHaveText('parent:SecurityError top:SecurityError parent.parent:SecurityError');
    await expect(app.locator('#bridge')).toHaveText('no-reply'); // a runtime-shaped postMessage to top/parent is never answered
    const record = await fakeRecord(page);
    expect(record.sampleCalls).toHaveLength(1);
    const call = record.sampleCalls[0]!;
    expect(typeof call.input).toBe('string');
    expect(call.input as string).toContain('[SNUG_APP_REQUEST]');
    expect(call.options).toMatchObject({ cache: false, modelTier: 'quick', onText: 'fn', signal: 'signal' });
    // C1: nothing but the shaped prompt reached the host.
    for (const forbidden of ['sk-ant-e2e-must-never-be-used', 'Authorization', 'localUrl']) expect(call.input as string).not.toContain(forbidden);
    expect(policy.blocked).toEqual([]);
    // The probe's own blocked fetch logs the CSP refusal — that IS the enforcement signal, not a defect.
    expect(errors.filter((e) => !/connect-src|Refused to connect/.test(e))).toEqual([]);
  });

  test('AC1: chess plays a move answered by the fake viewer', async ({ page }) => {
    await installHostedFake(page);
    await installRoutePolicy(page, { allowJsDelivr: true });
    await installChessAndMove(page);
    const app = appFrame(page);
    await expect(app.getByText(/the fake viewer answers/)).toBeVisible({ timeout: 30_000 });
    const record = await fakeRecord(page);
    expect(record.sampleCalls).toHaveLength(1);
    expect(record.published).toHaveLength(0); // a move saves nothing to the artifact
  });

  test('AC5: "save to this artifact" fetches the served (viewer-wrapped) page, lifts the kit document out, verifies it, splices the file in, publishes the BARE page ONCE; a fresh browser seeds from the published page served wrapped again', async ({ page, browser }) => {
    await saveAndSeed(page, browser, wrapAsViewerPage);
  });

  test('AC5 under contract 0.2.67 (TASK-20261003 R5 C3): the same save and seed when the page is served in the platform’s SKELETON — a real read-back’s bytes around the kit page', async ({ page, browser }) => {
    await saveAndSeed(page, browser, wrapInSkeleton);
  });

  test('TASK-20260906 AC2/AC6: the thinking level — auto sends quick for a move; switching to complex makes no call and the next move carries complex; the choice survives a reload', async ({ page }) => {
    await installHostedFake(page);
    await installRoutePolicy(page, { allowJsDelivr: true });
    await installChessAndMove(page);
    const app = appFrame(page);
    await expect(app.getByText(/the fake viewer answers/)).toBeVisible({ timeout: 30_000 });
    expect((await fakeRecord(page)).sampleCalls.map((c) => c.options.modelTier)).toEqual(['quick']); // auto → quick for an app reply
    await page.getByTestId('brain-chip').click();
    const select = page.getByTestId('brain-menu-tier');
    await expect(select).toHaveValue('auto');
    await expect(page.getByTestId('brain-menu-tier').locator('option[value="default"]')).toHaveText(/the viewer’s default/);
    await select.selectOption('complex');
    await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-tier', 'complex');
    expect((await fakeRecord(page)).sampleCalls).toHaveLength(1); // the switch spent nothing
    await page.keyboard.press('Escape');
    await app.getByRole('button', { name: /^d2 / }).click();
    await app.getByRole('button', { name: /^d4 / }).click();
    await expect.poll(async () => (await fakeRecord(page)).sampleCalls.length, { timeout: 30_000 }).toBe(2);
    expect((await fakeRecord(page)).sampleCalls.map((c) => c.options.modelTier)).toEqual(['quick', 'complex']);
    // The choice lives in this browser: a reload boots on it, and boot makes no call.
    await page.reload();
    await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-tier', 'complex', { timeout: 20_000 });
    expect((await fakeRecord(page)).sampleCalls).toHaveLength(0);
  });

  test('TASK-20260906 AC4/AC6: a tier the plan lacks — the answer comes back on another tier, the option is disabled and annotated, the selection falls back, the note says so', async ({ page }) => {
    await installHostedFake(page, { substitute: { complex: 'default' } });
    await installRoutePolicy(page, { allowJsDelivr: true });
    await page.goto(KIT_URL);
    await page.getByTestId('brain-chip').click();
    await page.getByTestId('brain-menu-tier').selectOption('complex');
    await page.keyboard.press('Escape');
    await installChessAndMove(page);
    await expect(appFrame(page).getByText(/the fake viewer answers/)).toBeVisible({ timeout: 30_000 });
    expect((await fakeRecord(page)).sampleCalls.map((c) => c.options.modelTier)).toEqual(['complex']);
    await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-tier', 'default');
    await page.getByTestId('brain-chip').click();
    await expect(page.getByTestId('brain-menu-tier')).toHaveValue('default');
    await expect(page.getByTestId('brain-menu-tier').locator('option[value="complex"]')).toHaveJSProperty('disabled', true);
    await expect(page.getByTestId('brain-menu-tier').locator('option[value="complex"]')).toHaveText('complex — not on this plan, answered on default');
    await expect(page.getByTestId('brain-menu-tier-note')).toHaveText('asked for complex — this view answered on default (the viewer’s plan)');
  });

  test('AC12: not_writer flips the view read-only after the first refusal — the save act disappears, the chip says export', async ({ page }) => {
    await installHostedFake(page, { publish: { reject: 'not_writer' } });
    await installRoutePolicy(page, { allowJsDelivr: true });
    await installChessAndMove(page);
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-save')).toBeVisible(); // present until the first refusal
    await page.getByTestId('your-file-save').click();
    await expect(page.getByTestId('your-file-status')).toContainText('read-only');
    await expect(page.getByTestId('your-file-save')).toHaveCount(0);
  });

  test('AC6: export leaves through downloads.save as snug-user.snug.json — the wrapper the playground imports', async ({ page }) => {
    await installHostedFake(page);
    await installRoutePolicy(page, { allowJsDelivr: true });
    await installChessAndMove(page);
    await page.goto(`${KIT_URL}#/settings`);
    await page.getByRole('button', { name: /export/i }).first().click();
    await expect.poll(async () => (await fakeRecord(page)).saved.length, { timeout: 20_000 }).toBe(1);
    const saved = (await fakeRecord(page)).saved[0]!;
    expect(saved.filename).toBe('snug-user.snug.json');
    expect(saved.data.startsWith('{"format":"snug-user-file/1"')).toBe(true);
    expect((JSON.parse(saved.data) as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('AC8: a bundle block on the page installs the app at boot; a changed block updates it; the same block again installs nothing twice', async ({ page }) => {
    await installHostedFake(page);
    await installRoutePolicy(page, { allowJsDelivr: true });
    const v1 = upsertBundleBlock(builtPage(), LINEAGE, bundle(appHtml('pomodoro v1')));
    expect(readBundleBlocks(v1)).toHaveLength(1);
    await servePage(page, v1);
    await page.goto(KIT_URL);
    await expect(page.getByTestId('installed-tile').filter({ hasText: 'Pomodoro' })).toHaveCount(1, { timeout: 20_000 });
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-note')).toContainText('installed by your agent: Pomodoro');
    // The install is a db write behind the 250 ms persist debounce; a reload that outruns
    // it re-installs from the block on the next boot (idempotence would hide that as "installed"
    // twice). The chip's "unsaved changes" status is the STATE SIGNAL that the flush landed in
    // the bucket (the record flips dirty on the backend write) — wait on that, not on a clock.
    await expect(page.getByTestId('your-file-status')).toContainText('unsaved changes');
    await page.reload();
    await expect(page.getByTestId('installed-tile').filter({ hasText: 'Pomodoro' })).toHaveCount(1, { timeout: 20_000 });
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-note')).toHaveCount(0); // nothing handed in twice

    const v2 = upsertBundleBlock(builtPage(), LINEAGE, bundle(appHtml('pomodoro v2')));
    await page.unroute(KIT_URL);
    await servePage(page, v2);
    // A full reload (a same-URL goto is not one): the boot runs the hand-in over the new block.
    await page.reload();
    await expect(page.getByTestId('installed-tile').filter({ hasText: 'Pomodoro' })).toHaveCount(1, { timeout: 20_000 });
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-note')).toContainText('updated by your agent: Pomodoro · v2', { timeout: 15_000 });
    await page.getByTestId('installed-tile').filter({ hasText: 'Pomodoro' }).locator('a.tile-link').click();
    await expect(appFrame(page).locator('#body')).toHaveText('pomodoro v2', { timeout: 20_000 });
  });

  test('TASK-20260906 AC5: an app BUILT under the tool-free host brain announces and renders — the fake viewer copies the template out of the prompt it was sent', async ({ page }) => {
    await installHostedFake(page, { reply: { templateFromPrompt: true } });
    await installRoutePolicy(page, { allowJsDelivr: true });
    await page.goto(`${KIT_URL}#/build`);
    await expect(page.getByTestId('brain-chip')).toContainText('Claude · this artifact’s viewer');
    await page.getByRole('textbox', { name: 'describe your app' }).fill('build me a tiny app');
    await page.getByRole('button', { name: 'build', exact: true }).click();
    // The builder turn is ONE sample call on `default` (D15) and the artifact landing costs
    // exactly one more (contract synthesis — T4's pinned count); the prompt the builder
    // carried is SELF-SUFFICIENT: the template with the copy-exactly hooks, the persistence
    // rule, no tool it cannot call (the defect the hosted walk found — T4 journal 2026-09-06).
    await expect(page.getByTestId('artifact-card')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await fakeRecord(page)).sampleCalls.length, { timeout: 15_000 }).toBe(2);
    const record = await fakeRecord(page);
    const call = record.sampleCalls[0]!;
    expect(call.options).toMatchObject({ modelTier: 'default', cache: false });
    expect(typeof call.input).toBe('string'); // the first builder turn is ONE string on the wire
    const prompt = call.input as string;
    expect(prompt).toContain('## Full Template');
    expect(prompt).toContain('snug:app-announce');
    expect(prompt).toContain('## Storage Is Host-Brokered');
    expect(prompt).not.toContain('snug_app_builder');
    expect(prompt).not.toMatch(/Never write an app from memory/);
    // The built app is NOT a white page: the template renders "Connecting…" until the
    // host's ready frame answers its announce, then <main>. <main> in the DOM with the
    // connecting copy gone ⇔ the announce → host-ready round trip completed inside the
    // sandboxed frame. (Attached, not visible: the template's <main> is an empty shell
    // with no box of its own — a rule-following model fills it, the fake copies it bare.)
    await page.getByRole('link', { name: 'run it' }).click();
    await expect(page).toHaveURL(INSTALLED_ROUTE, { timeout: 20_000 });
    const app = appFrame(page);
    await expect(app.locator('main')).toBeAttached({ timeout: 30_000 });
    await expect(app.getByText('Connecting…')).toHaveCount(0);
    expect((await fakeRecord(page)).sampleCalls).toHaveLength(2); // the app itself thinks on nothing at load
    // The one extra call is the runtime-contract synthesis. The fake answers it with the
    // no-template marker (that prompt carries no "## Full Template"), so the app lands
    // contract-less by construction — a supported state (the runtime layers answer its
    // turns generically); this test's claim is the build leg, not the synthesis.
    expect(record.sampleCalls[1]!.input as string).toContain('runtime contract');
  });

  test('AC5 (artifact-static): use() resolves null for everything — nothing saves here, no save act, the demo brain', async ({ page }) => {
    await installHostedFake(page, { nulls: ['sample', 'artifact', 'downloads'] });
    await installRoutePolicy(page, { allowJsDelivr: true });
    await page.goto(KIT_URL);
    await expect(page.getByTestId('your-file-chip')).toContainText('not saved here');
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-save')).toHaveCount(0);
    await page.getByTestId('brain-chip').click();
    await expect(page.getByTestId('brain-menu')).toContainText('no host brain');
  });
});

test.describe('C2 — a page that meets only the September chat runtime (faked on the built page)', () => {
  // MIGRATED 2026-10-03 (TASK-20261003 R5 C2) from "A2 — the chat artifact runtime:
  // window.claude.complete is the brain (one string per move, streaming false), window.storage
  // is the file's home across a reload, export copies". That runtime was measured GONE: a chat
  // artifact runs in the hosted runtime (`window.claude = { use }`, no `complete`, no
  // `window.storage`), which the A1 legs above fake. A page that still meets the old shape is a
  // page with no host brain, and says exactly what a plain page says.
  test('flat window.claude.complete + window.storage: the demo brain answers and says so, the passport names a page in your browser, and neither complete nor storage is ever touched', async ({ page }) => {
    await installSeptemberChatFake(page);
    const policy = await installRoutePolicy(page, { allowJsDelivr: true });
    await page.goto(KIT_URL);
    await expect(page.getByTestId('brain-chip')).toContainText('demo brain');
    await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-brain', 'demo');
    await page.getByTestId('brain-chip').click();
    await expect(page.getByTestId('brain-menu')).toContainText('no host brain wired yet');
    await expect(page.getByTestId('brain-menu')).not.toContainText(/chat/i);
    await expect(page.getByTestId('brain-menu-tier')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('your-file-chip')).toContainText('your file: in this browser');

    await page.getByTestId('host-passport').click();
    const passport = page.getByTestId('host-passport-menu');
    await expect(passport).toContainText('a page in your browser');
    await expect(page.getByTestId('host-passport-row-thinks')).toHaveAttribute('data-can', 'false');
    await expect(page.getByTestId('host-passport-row-thinks')).toContainText('no brain is wired into this host yet — the demo brain answers, from a script.');
    await expect(passport).not.toContainText(/chat/i);
    await page.keyboard.press('Escape');
    // Booting touched nothing (the next navigation re-installs the fake with a fresh record).
    expect(await fakeRecord(page)).toMatchObject({ completeCalls: [], storageCalls: [] });

    // A move is answered by the demo brain — off-script by design, so chess plays a legal
    // move for it — and the page's `complete` is never called, its `storage` never read.
    await installChessAndMove(page);
    await expect(appFrame(page).getByText(/a legal move was played/)).toBeVisible({ timeout: 30_000 });
    const record = await fakeRecord(page);
    expect(record.completeCalls).toEqual([]);
    expect(record.storageCalls).toEqual([]);

    // Export with no `downloads` namespace — this page is `file`-class, as a plain file and a
    // static copy are: the text is copied and the chip names the size. Kept from the migrated
    // A2 leg, the suite's one browser-level check of the copy path.
    await page.goto(`${KIT_URL}#/settings`);
    await page.getByRole('button', { name: /export/i }).first().click();
    await page.getByTestId('your-file-chip').click();
    await expect(page.getByTestId('your-file-note')).toContainText(/copied \d+ KB/, { timeout: 20_000 });
    expect(policy.blocked).toEqual([]);
  });
});
