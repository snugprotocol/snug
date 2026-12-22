// proven-updates.spec.ts — TASK-20261221-proven-updates, slice 7: the browser proof of AC11 and AC23.
//
// THE PROMISE UNDER TEST, in the owner's words: "any user should be able to update/change their
// app which might be already in running state", and a large app is changed "with llm turns
// efficiently … just like Claude code does". Sixteen slices built that from unit-tested pieces;
// this file drives the WHOLE path in a real browser, the way a person does: Settings → "local
// model" → an endpoint typed into its field → an app installed from a file → a message typed into
// the chat beside the running app. What is asserted is what the browser shows — the running
// frame's own rendered content, the Versions list, the notice under the reply — and what the app
// actually SENT to its model.
//
// THE MODEL IS A SCRIPT (fixtures/scripted-brain.ts): an OpenAI-compatible endpoint on the
// loopback, which is exactly what the `local` brain talks to. Every model request of this file is
// answered there, in order, from the test's own script, and recorded. There is no key (the local
// brain has none — C1) and no request leaves the machine: the harness refuses and fails on any
// request to another host, and checks that every app frame — the running one and the hidden
// rehearsal — is `sandbox="allow-scripts"` exactly (C2). See proven-updates-harness.ts.
//
// The apps (fixtures/proven-apps.ts) speak the bridge by hand and load nothing from a CDN:
//   Tally  stores NOTHING — the kind of app that was never rehearsed until slice 17;
//   Notes  creates a table and a row on its first open;
//   Atlas  about 180,000 characters of code, its heading written by one function in the middle.
//
// A row that cannot pass because the PRODUCT is wrong is kept, marked `test.fail()` with the
// defect named, and written up in the task's journal — never patched around here.

import fs from 'node:fs';
import path from 'node:path';

import { type Page } from '@playwright/test';

import { contextBudgetFor } from '../src/agent/contextBudget';
import { CHECKING_UPDATE_ACTIVITY, FRESH_CONTEXT_ACTIVITY, READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY } from '../src/agent/turnOutcome';
import { AWAITS_INTEGRATION, playgroundDir } from './helpers';
import {
  HEAD_CLOSE,
  HEAD_CLOSE_WITH_CDN,
  LARGE_APP_TARGET,
  MISSING_CALL_ERROR,
  OFF_ALLOWLIST_SCRIPT,
  SCRIPT_OPENING,
  THROWING_OPENING,
  atlasApp,
  heading,
  largeBannerLine,
  notesApp,
  tallyApp,
} from './fixtures/proven-apps';
import { createGate, llamaOverflow, type BrainRequest, type ReplyStep, type Step } from './fixtures/scripted-brain';
import {
  appFrame,
  chooseLocalBrain,
  composer,
  declareLimits,
  expect,
  hasApp,
  heldAt,
  installApp,
  notice,
  openRailTab,
  rail,
  rehearsals,
  say,
  sentText,
  test,
  turnOver,
  versions,
} from './proven-updates-harness';

// ---------------------------------------------------------------------------------------------
// The words of the product, read from their one home — never retyped here.

const source = (file: string): string => fs.readFileSync(path.join(playgroundDir(), 'src', file), 'utf8');
/** The fixed message the "continue" button sends (`useBuilderChat.ts`, which a Node process cannot import: it is a React hook). */
const CONTINUE_UPDATE_MESSAGE = /export const CONTINUE_UPDATE_MESSAGE = '([^']+)';/.exec(source('agent/useBuilderChat.ts'))?.[1];
/** What the chat says when the demo brain is asked to change an app that exists (same file). */
const DEMO_OVERWRITE_REFUSAL = /export const DEMO_OVERWRITE_REFUSAL =\s+'([^']+)';/.exec(source('agent/useBuilderChat.ts'))?.[1];

// ---------------------------------------------------------------------------------------------
// Scripted replies, as a model would make them.

const edit = (oldString: string, newString: string): { oldString: string; newString: string } => ({ oldString, newString });
const editCall = (...edits: Array<{ oldString: string; newString: string }>): ReplyStep => ({ text: 'Making the change.', toolCalls: [{ name: 'artifact_edit', input: { edits } }] });
const done = (text = 'Done.'): ReplyStep => ({ text });

/** What the newest tool result of a request says — the text a real model would read next. */
const lastToolResult = (request: BrainRequest): string => {
  const results = request.messages.filter((message) => message.role === 'tool');
  return results[results.length - 1]?.content ?? '';
};

/** The first line a big read asks for, and the last: far more than any budget's one-read cap holds. */
const PEEK = { startLine: 1, endLine: 4000 };

/**
 * A model that changes Atlas's heading the way the workspace instructions ask: SEARCH for the
 * function, READ the lines the search names, EDIT with text copied from what the read returned.
 * Steps two and three are functions of the request they answer — they use the line number and the
 * code the APP sent back, so a wrong line number or a mangled read fails the edit, as it would
 * for a real model. With `peek`, it first asks to read the top 4,000 lines — more than one read
 * may return — so the spec can see what the turn's budget cut that read to.
 */
function readThenEdit(to: string, opts: { peek?: boolean; afterSearch?: () => Promise<void>; afterRead?: () => Promise<void> } = {}): Step[] {
  return [
    ...(opts.peek === true ? [{ text: 'Reading the top of the file.', toolCalls: [{ name: 'app_read', input: PEEK }] }] : []),
    { text: 'Looking for the banner.', toolCalls: [{ name: 'app_search', input: { pattern: 'function renderBanner' } }] },
    (request) => {
      const line = /match on line (\d+)/.exec(lastToolResult(request));
      if (line === null) return { text: `(script: the search result names no line for renderBanner — ${lastToolResult(request).slice(0, 200)})` };
      const at = Number(line[1]);
      return { text: 'Reading it.', toolCalls: [{ name: 'app_read', input: { startLine: at, endLine: at + 2 } }], ...(opts.afterSearch !== undefined ? { before: opts.afterSearch } : {}) };
    },
    (request) => {
      const code = /[ \t]*function renderBanner\(\) \{\n[^\n]*\n/.exec(lastToolResult(request));
      if (code === null) return { text: `(script: the read did not return renderBanner — ${lastToolResult(request).slice(0, 200)})` };
      return {
        ...editCall(edit(code[0], code[0].replace(/return "[^"]*";/, `return ${JSON.stringify(to)};`))),
        ...(opts.afterRead !== undefined ? { before: opts.afterRead } : {}),
      };
    },
    done(`The banner now reads ${to}.`),
  ];
}

/** The result of the model's FIRST read in a conversation that began with `peek`. */
const peekResult = (requests: BrainRequest[]): string => lastToolResult(requests.find((request) => request.messages.some((message) => message.role === 'tool'))!);

/** The local model's limits as the budget reads them: a declared (or provider-named) window, or none. */
const localBudget = (window?: number, output = 8_192): ReturnType<typeof contextBudgetFor> =>
  contextBudgetFor({ kind: 'local', model: 'scripted-local', limits: { ...(window !== undefined ? { inputTokens: window } : {}), outputTokens: output, source: window !== undefined ? 'known' : 'default' } });

/** The `<app_map>` block of a workspace request's system text. */
const mapOf = (request: BrainRequest): string => /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(request.system)?.[1] ?? '';

/** A page-level marker that a reload or a navigation away would wipe: "without leaving the page". */
async function plantStayMarker(page: Page): Promise<string> {
  const marker = `stay-${Date.now()}`;
  await page.evaluate((value) => {
    (window as unknown as { __provenStay?: string }).__provenStay = value;
  }, marker);
  return marker;
}
const stayMarker = (page: Page): Promise<string | undefined> => page.evaluate(() => (window as unknown as { __provenStay?: string }).__provenStay);

/** Press the running app's own button: its script is alive and keeps its state. */
async function addOne(page: Page, expected: string): Promise<void> {
  await appFrame(page).locator('#inc').click();
  await expect(appFrame(page).locator('#count')).toHaveText(expected);
}

/** Ask the running app which tables its REAL database holds (its own button, its own query through the bridge). */
async function tablesInFile(page: Page): Promise<string> {
  await appFrame(page).locator('#probe').click();
  await expect(appFrame(page).locator('#tables')).not.toHaveText(/^(asking)?$/);
  return (await appFrame(page).locator('#tables').textContent()) ?? '';
}

const WORKSPACE_TOOLS = ['app_read', 'app_search', 'artifact_edit'];

test.describe('proven updates — a change asked for in an app’s chat lands in the running app, or says exactly why not', () => {
  test.skip(!hasApp, AWAITS_INTEGRATION);

  test('AC11(a): a chat edit changes what the RUNNING frame renders, without leaving the page — rehearsed first, ONE version for the request', async ({ page, brain, watch }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());
    const runUrl = page.url();
    const marker = await plantStayMarker(page);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    await addOne(page, '1');
    expect(await versions(page)).toEqual(['v1 current factory']);

    // Two edits in two round trips of ONE request: one version, not two (AC4).
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two'))), editCall(edit('>add one</button>', '>add 1</button>')), done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');

    // The frame the person is looking at now renders the new code.
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await expect(appFrame(page).locator('#inc')).toHaveText('add 1');
    await expect(appFrame(page).locator('#status')).toHaveText('ready');
    await turnOver(page);
    await expect(rail(page).locator('.chat-log')).toContainText('The heading now reads Tally two.');
    await expect(notice(page)).toHaveCount(0);

    // Without leaving the page: the same URL, the same document (a reload would have wiped the marker).
    expect(page.url()).toBe(runUrl);
    expect(await stayMarker(page)).toBe(marker);
    // ONE new version for the request, and it is the current one.
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    // It was REHEARSED first: the candidate booted in the hidden host before any visible frame held it —
    // and the version that was running was never rehearsed (the candidate started, so no baseline is needed).
    const frames = await watch.frames();
    const firstRehearsal = frames.findIndex((frame) => frame.rehearsal && frame.heading === 'Tally two');
    const firstLive = frames.findIndex((frame) => frame.live && frame.heading === 'Tally two');
    expect(firstRehearsal, 'the candidate was rehearsed').toBeGreaterThanOrEqual(0);
    expect(firstLive, 'the running frame took the new version').toBeGreaterThan(firstRehearsal);
    for (const frame of frames.filter((seen) => seen.rehearsal)) {
      expect(frame).toMatchObject({ sandbox: 'allow-scripts', visibility: 'hidden', heading: 'Tally two' });
    }
    // The rehearsal host is gone once the check is over, and the chat said it was checking while it ran.
    await expect(page.getByTestId('rehearsal-host')).toHaveCount(0);
    expect(await watch.labels()).toEqual([CHECKING_UPDATE_ACTIVITY]);

    // What was sent: one classifier call, then the builder's conversation — three requests, each extending the last.
    expect(brain.classifier).toHaveLength(1);
    expect(brain.builder).toHaveLength(3);
    expect(brain.builder[2]!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool']);
    expect(brain.builder[2]!.messages[2]!.content).toContain('draft');
  });

  test('AC11(b), an app with NO tables: a candidate that throws at start-up is NOT installed, the old app keeps running, the chat names the error with a retry — and a retry the model repairs lands ONE version', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());
    const marker = await plantStayMarker(page);
    await addOne(page, '1');
    await addOne(page, '2');

    // The candidate: a new heading, and a start-up that asks the database for a table and then throws.
    const LEAKY_THROWING_OPENING = `${SCRIPT_OPENING} window.addEventListener('message', function (e) { if (e.data && e.data.type === 'snug:host-ready') parent.postMessage({ v: 1, type: 'snug:db-request', requestId: 'leak-1', instanceId: e.data.instanceId, op: 'exec', sql: 'CREATE TABLE leaked (id INTEGER PRIMARY KEY)' }, '*'); }); ${THROWING_OPENING.slice(SCRIPT_OPENING.length).trim()}`;
    const breakIt = editCall(edit(heading('Tally one'), heading('Tally two')), edit(SCRIPT_OPENING, LEAKY_THROWING_OPENING));

    // ---- the first act: the model breaks the app and, told why, does not repair it.
    brain.script(breakIt, done('The heading now reads Tally two.'), done('I could not find the problem.'));
    await say(page, 'change the heading to Tally two');
    const held = notice(page);
    await expect(held).toBeVisible({ timeout: 45_000 });
    await turnOver(page);
    // While the host proved the candidate, the chat said so — and stopped saying so when the check was over.
    expect(await watch.labels()).toContain(CHECKING_UPDATE_ACTIVITY);
    await expect(page.getByTestId('update-checking')).toHaveCount(0);
    await expect(held).toHaveAttribute('data-kind', 'not-changed');
    await expect(held).toContainText('your app was not changed');
    await expect(held).toContainText(MISSING_CALL_ERROR);
    await expect(held.getByRole('button', { name: 'try again' })).toBeEnabled();

    // NOT installed: no new version, and the frame the person is looking at is the SAME frame —
    // old heading, the count it had, and it still answers its own button.
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    await expect(appFrame(page).locator('#count')).toHaveText('2');
    await addOne(page, '3');
    expect(await stayMarker(page)).toBe(marker);
    expect(await versions(page)).toEqual(['v1 current factory']);
    expect((await watch.frames()).some((frame) => frame.live && frame.heading === 'Tally two'), 'no visible frame was ever given the broken candidate').toBe(false);

    // The check really ran, on this table-less app: the candidate, then the running version beside it.
    const checked = (await rehearsals(watch)).map((frame) => frame.heading);
    expect(checked).toContain('Tally two');
    expect(checked).toContain('Tally one');

    // The model was told, in the same act: a FRESH conversation whose one message is the host's note.
    expect(brain.builder).toHaveLength(3);
    const repair = brain.builder[2]!;
    expect(repair.messages).toHaveLength(1);
    expect(repair.messages[0]!.role).toBe('user');
    expect(repair.messages[0]!.content).toContain('failed its start-up check');
    expect(repair.messages[0]!.content).toContain(MISSING_CALL_ERROR);
    expect(repair.messages[0]!.content).toContain('change the heading to Tally two');
    // Workspace mode (an undeclared local model): the note re-cuts what was read and the block shows the DRAFT's map.
    expect(repair.toolNames).toEqual(expect.arrayContaining(WORKSPACE_TOOLS));
    expect(repair.toolNames).not.toContain('artifact_write');

    // ---- the retry: the same words again; this time the model's second answer repairs the draft.
    brain.script(breakIt, done('The heading now reads Tally two.'), editCall(edit(LEAKY_THROWING_OPENING, SCRIPT_OPENING)), done('Fixed: the start-up call that did not exist is gone.'));
    await held.getByRole('button', { name: 'try again' }).click();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 45_000 });
    await expect(appFrame(page).locator('#status')).toHaveText('ready');
    await turnOver(page);
    // ONE new version: the broken draft was never a version, the repaired one is.
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    expect(await stayMarker(page)).toBe(marker);
    // The retry's own reply carries no notice (the earlier turn keeps its own).
    await expect(notice(page)).toHaveCount(1);

    // The retry re-sent the request as the person typed it.
    expect(brain.classifier).toHaveLength(2);
    expect(brain.classifier[1]!.messages[0]!.content).toContain('change the heading to Tally two');
    // The broken candidate asked the database for a table each time it was rehearsed (once in each
    // act). None of it reached the file: the app's real database still holds no table.
    expect(await tablesInFile(page)).toBe('none');
  });

  test('AC11(b), an app WITH tables: the throwing candidate is not installed, the old app keeps its data and keeps running, and the notice is still there after a reload', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Notes', notesApp(), { usesDb: true });
    await expect(appFrame(page).locator('#rows')).toHaveText('1');
    await addOne(page, '1');

    brain.script(editCall(edit(heading('Notes one'), heading('Notes two')), edit(SCRIPT_OPENING, THROWING_OPENING)), done('The heading now reads Notes two.'), done('I could not find the problem.'));
    await say(page, 'change the heading to Notes two');
    const held = notice(page);
    await expect(held).toBeVisible({ timeout: 45_000 });
    await turnOver(page);
    await expect(held).toHaveAttribute('data-kind', 'not-changed');
    await expect(held).toContainText('your app was not changed');
    await expect(held).toContainText(MISSING_CALL_ERROR);
    await expect(held.getByRole('button', { name: 'try again' })).toBeEnabled();

    await expect(appFrame(page).locator('#title')).toHaveText('Notes one');
    await expect(appFrame(page).locator('#rows')).toHaveText('1');
    await addOne(page, '2');
    expect(await versions(page)).toEqual(['v1 current factory']);
    const checked = (await rehearsals(watch)).map((frame) => frame.heading);
    expect(checked).toContain('Notes two');
    expect(checked).toContain('Notes one');
    // Its data is as it was: one table, one row — the rehearsals ran against copies.
    expect(await tablesInFile(page)).toBe('notes');

    // What is stored says the same: after a reload the app is the old one, with its row, and the notice stands.
    await page.reload();
    await expect(appFrame(page).locator('#title')).toHaveText('Notes one', { timeout: 30_000 });
    await expect(appFrame(page).locator('#rows')).toHaveText('1');
    await openRailTab(page, 'chat');
    await expect(notice(page)).toContainText('your app was not changed');
    await expect(notice(page)).toContainText(MISSING_CALL_ERROR);
  });

  test('C2: a candidate that pulls a script from a host outside the allowlist at start-up is caught by the real rehearsal, not installed, and named', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());

    // No `<script src>` in the markup for a static scan to find: the script element is made at
    // start-up, so only RUNNING the candidate under the frame's policy can catch it.
    const loader = `${SCRIPT_OPENING} var widget = document.createElement('script'); widget.src = '${OFF_ALLOWLIST_SCRIPT}'; document.head.appendChild(widget);`;
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two')), edit(SCRIPT_OPENING, loader)), done('Added the widget.'), done('I could not fix it.'));
    await say(page, 'add the widget and call it Tally two');
    const held = notice(page);
    await expect(held).toBeVisible({ timeout: 45_000 });
    await turnOver(page);
    await expect(held).toHaveAttribute('data-kind', 'not-changed');
    await expect(held).toContainText('your app was not changed');
    await expect(held).toContainText(new URL(OFF_ALLOWLIST_SCRIPT).host);

    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    expect(await versions(page)).toEqual(['v1 current factory']);
    // It was the REHEARSAL that caught it: the candidate ran in the hidden frame, and no visible frame ever held it.
    const frames = await watch.frames();
    expect(frames.some((frame) => frame.rehearsal && frame.heading === 'Tally two')).toBe(true);
    expect(frames.some((frame) => frame.live && frame.heading === 'Tally two')).toBe(false);
    // The frame's policy refused the script before any request was made (the harness would have
    // recorded — and refused — one that got as far as the network).
    expect(watch.outside).toEqual([]);
    // The model was told which host, in the repair note.
    expect(brain.builder[2]!.messages[0]!.content).toContain(new URL(OFF_ALLOWLIST_SCRIPT).host);
  });

  test('C2: a candidate whose markup names a script host outside the allowlist is refused by name before it is ever run', async ({ page, brain, watch }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());

    brain.script(editCall(edit(heading('Tally one'), heading('Tally two')), edit(HEAD_CLOSE, HEAD_CLOSE_WITH_CDN)), done('Added the widget.'), done('I could not fix it.'));
    await say(page, 'add the widget and call it Tally two');
    const held = notice(page);
    await expect(held).toBeVisible({ timeout: 45_000 });
    await turnOver(page);
    await expect(held).toHaveAttribute('data-kind', 'not-changed');
    await expect(held).toContainText('your app was not changed');
    await expect(held).toContainText(new URL(OFF_ALLOWLIST_SCRIPT).host);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    expect(await versions(page)).toEqual(['v1 current factory']);
    // Refused on its text: no frame — hidden or visible — was ever given this candidate.
    expect((await watch.frames()).some((frame) => frame.heading === 'Tally two')).toBe(false);
  });

  test('AC11(c): a turn in ANOTHER thread of the same app lands while the run view shows a different thread — and the frame still updates', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());
    const marker = await plantStayMarker(page);

    // The main thread's turn is held at the model while the person moves to a fresh thread.
    const atModel = createGate();
    brain.script({ ...editCall(edit(heading('Tally one'), heading('Tally two'))), before: atModel.wait }, done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');
    await heldAt(atModel, 'for the change');
    await rail(page).getByRole('button', { name: '+ new' }).click();
    // The view now shows the NEW thread: empty, and not busy.
    await expect(rail(page).getByText('keep talking')).toBeVisible();
    await expect(rail(page).locator('.chat-log')).toHaveCount(0);
    await expect(rail(page).getByRole('combobox', { name: 'switch thread' })).toBeVisible();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');

    // The other thread's turn now finishes — out of sight.
    atModel.open();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await expect(appFrame(page).locator('#status')).toHaveText('ready');
    // Still on the new thread: the turn that changed the app is not this thread's.
    await expect(rail(page).getByText('keep talking')).toBeVisible();
    expect(await stayMarker(page)).toBe(marker);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    // Back on the main thread, its conversation says what happened.
    await rail(page).getByRole('combobox', { name: 'switch thread' }).selectOption({ label: 'main thread' });
    await expect(rail(page).locator('.chat-log')).toContainText('The heading now reads Tally two.');
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
  });

  test('AC23: a LARGE app is changed by search → read → edit — the model is sent the map, never the file; the three labels show; the running frame shows the change', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    const html = atlasApp();
    // A declared window, so "large" is a fact about THIS app: its whole-file share is 36,864 characters.
    await chooseLocalBrain(page, brain, { window: 65_536, output: 16_384 });
    expect(html.length).toBeGreaterThan(4 * 36_864);
    await installApp(page, 'Atlas', html);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');
    const marker = await plantStayMarker(page);

    const searched = createGate();
    const read = createGate();
    brain.script(...readThenEdit('Atlas two', { peek: true, afterSearch: searched.wait, afterRead: read.wait }));
    await say(page, 'make the banner read Atlas two');
    // Each label is on screen while its step's result is with the model (the answer is held until it is seen).
    await heldAt(searched, 'to go on after its search');
    await expect(page.getByTestId('turn-activity')).toHaveText(SEARCHING_APP_ACTIVITY);
    searched.open();
    await heldAt(read, 'to go on after its read');
    await expect(page.getByTestId('turn-activity')).toHaveText(READING_APP_ACTIVITY);
    read.open();

    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await expect(appFrame(page).locator('#status')).toHaveText('ready');
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
    await expect(page.getByTestId('turn-activity')).toHaveCount(0);
    // Everything the chat's status line said during the turn, in order: each step by its name, then the start-up check.
    expect(await watch.labels()).toEqual([READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY, READING_APP_ACTIVITY, CHECKING_UPDATE_ACTIVITY]);
    expect(await stayMarker(page)).toBe(marker);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    // What the model was sent: the map and the read/search tools — and no whole-file write, no file.
    expect(brain.builder).toHaveLength(5);
    for (const request of brain.builder) {
      expect(request.toolNames).toEqual(expect.arrayContaining(WORKSPACE_TOOLS));
      expect(request.toolNames).not.toContain('artifact_write');
      expect(mapOf(request)).toContain('App file:');
      // A tile's label is code, not a name: it is in the file and never in the map.
      expect(request.system).not.toContain('tile 0002 of the atlas grid');
      // The whole conversation stays a fraction of the file it changes.
      expect(request.chars).toBeLessThan(html.length / 2);
      expect(request.body.max_completion_tokens).toBe(16_384);
    }
    // A read is BOUNDED by the turn's budget: asked for 4,000 lines, the model got one read's share
    // of this window — with where to go on — and no more.
    const cap = localBudget(65_536, 16_384).toolResultChars;
    const peeked = peekResult(brain.builder);
    expect(peeked).toMatch(/continues at line \d+/);
    expect(peeked.length).toBeLessThanOrEqual(cap);
    expect(peeked.length).toBeGreaterThan(cap * 0.9);
    // The search answered with a line; the read returned that function's own text; the edit copied it.
    expect(lastToolResult(brain.builder[2]!)).toContain('function renderBanner');
    expect(lastToolResult(brain.builder[3]!)).toContain(largeBannerLine('Atlas one').trim());
    expect(lastToolResult(brain.builder[4]!)).toContain('draft');
    expect(LARGE_APP_TARGET).toContain('renderBanner');
  });

  test('AC23: a context overflow on the FIRST request recovers in the same turn — the next request is the handoff note under a smaller budget, and the change lands', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    const html = atlasApp();
    await chooseLocalBrain(page, brain); // undeclared: Snug assumes 32,768 tokens; this server says its window is smaller
    const SMALLER_WINDOW = 30_000;
    await installApp(page, 'Atlas', html);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');

    const fresh = createGate();
    const [search, ...rest] = readThenEdit('Atlas two');
    brain.script(llamaOverflow(SMALLER_WINDOW, 31_000), { ...(search as ReplyStep), before: fresh.wait }, ...rest);
    await say(page, 'make the banner read Atlas two');
    // The host says what it is doing while the fresh conversation's first answer is awaited.
    await heldAt(fresh, 'to carry on in a fresh context');
    await expect(page.getByTestId('turn-activity')).toHaveText(FRESH_CONTEXT_ACTIVITY);
    fresh.open();

    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page);
    // ONE message from the person, one answer, no notice and no error line: the overflow was the host's to handle.
    await expect(notice(page)).toHaveCount(0);
    await expect(rail(page).locator('.chat-log')).toContainText('The banner now reads Atlas two.');
    await expect(rail(page).locator('.chat-log')).not.toContainText('exceeds the available context size');
    expect(await watch.labels()).toEqual([FRESH_CONTEXT_ACTIVITY, SEARCHING_APP_ACTIVITY, READING_APP_ACTIVITY, CHECKING_UPDATE_ACTIVITY]);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    const [refused, handoff] = brain.builder;
    expect(refused!.answered).toBe('error');
    expect(refused!.messages.map((message) => message.role)).toEqual(['user']);
    // The next request is a FRESH conversation: one message, the host's note — why, and what was asked.
    expect(handoff!.messages).toHaveLength(1);
    expect(handoff!.messages[0]!.role).toBe('user');
    const note = handoff!.messages[0]!.content ?? '';
    expect(note).toContain('Continuing a change in a fresh context');
    expect(note).toContain(`too large for the model’s context (the limit it named: ${SMALLER_WINDOW.toLocaleString('en-US')} tokens)`);
    expect(note).toContain('make the banner read Atlas two');
    // Nothing of the provider's own error text reaches the model.
    expect(note).not.toContain('exceed_context_size_error');
    expect(note).toMatch(/so the\s+host lowered its budget/);
    // Still the workspace, still no whole-file write — and every later request extends the fresh conversation.
    for (const request of brain.builder.slice(1)) {
      expect(request.toolNames).toEqual(expect.arrayContaining(WORKSPACE_TOOLS));
      expect(request.toolNames).not.toContain('artifact_write');
      expect(request.messages[0]!.content).toBe(note);
    }
    expect(brain.builder).toHaveLength(5);
  });

  test('AC18: a reply the output cap cut after a complete tool call is never sent back — the call that ran is kept, the next request is a fresh note, and the change lands', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());

    brain.script({ ...editCall(edit(heading('Tally one'), heading('Tally two'))), text: 'Changing the heading, and then I will', finish: 'length' }, done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    expect(brain.builder).toHaveLength(2);
    const after = brain.builder[1]!;
    // Never replayed: the request after the cut holds ONE user message — no assistant turn, no tool
    // call, no tool result. The cut reply's words are in it once, as data: the host's note quotes
    // the model's last stated plan.
    expect(after.messages.map((message) => message.role)).toEqual(['user']);
    expect(JSON.stringify(after.body)).not.toContain('call_scripted_');
    const note = after.messages[0]!.content ?? '';
    expect(note).toContain('Continuing a change in a fresh context');
    expect(note).toContain('cut off by the output limit after its 1 call, which all ran');
    expect(note.split('and then I will')).toHaveLength(2);
    expect(/<your_plan>\n([\s\S]*?)\n<\/your_plan>/.exec(note)?.[1]).toContain('and then I will');
    // The edit that ran is named as made, from the tool's own input.
    expect(note).toContain('Tally two');
  });

  test('AC18: a tool call the output cap cut in half is never applied — the model is told, and a turn that then changes nothing says the app was not changed', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());

    const whole = JSON.stringify({ edits: [edit(heading('Tally one'), heading('Tally two'))] });
    brain.script(
      { text: 'Changing the heading.', toolCalls: [{ name: 'artifact_edit', input: whole.slice(0, whole.length - 9) }], finish: 'length' },
      // Told its call was cut and not applied, this model claims the change anyway…
      done('The heading now reads Tally two.'),
      // …and, asked once more by the host (the app has not been changed), makes none.
      done('I have nothing to add.'),
    );
    await say(page, 'change the heading to Tally two');
    const unchanged = notice(page);
    await expect(unchanged).toBeVisible({ timeout: 30_000 });
    await turnOver(page);
    // The model's own words claim the change; the host's notice under them says what is true.
    await expect(rail(page).locator('.chat-log')).toContainText('The heading now reads Tally two.');
    await expect(unchanged).toHaveAttribute('data-kind', 'not-changed');
    await expect(unchanged).toContainText('your app was not changed');
    await expect(unchanged.getByRole('button', { name: 'try again' })).toBeEnabled();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    expect(await versions(page)).toEqual(['v1 current factory']);

    expect(brain.builder).toHaveLength(3);
    const after = brain.builder[1]!;
    expect(after.messages.map((message) => message.role)).toEqual(['user']);
    expect(after.messages[0]!.content).toContain('cut off by the output limit inside a call to the artifact_edit tool');
    expect(after.messages[0]!.content).toContain('That call was NOT applied');
    // The host asked once more before believing the reply (AC5's one follow-up) — and in no request
    // after the cut is the cut call itself: not as a tool call, not as a tool result.
    const followUp = brain.builder[2]!;
    expect(followUp.messages[followUp.messages.length - 1]!.content).toContain('The app has not been changed');
    for (const request of [after, followUp]) {
      expect(JSON.stringify(request.body)).not.toContain('call_scripted_');
      expect(request.messages.some((message) => message.role === 'tool' || message.tool_calls !== undefined)).toBe(false);
    }
  });

  test('AC22: a request that runs out of its allowance with an edit in the draft keeps the edit, says it stopped early, and "continue" carries on in the same thread', async ({ page, brain }) => {
    test.setTimeout(120_000);
    expect(CONTINUE_UPDATE_MESSAGE, 'the continue message was found in its home').toBeTruthy();
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());
    const marker = await plantStayMarker(page);

    // A model that makes its edit and then never stops looking: only the host's allowance ends it.
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two'))));
    brain.fallback = { text: 'Checking once more.', toolCalls: [{ name: 'app_search', input: { pattern: 'Tally' } }] };
    await say(page, 'change the heading to Tally two');
    const stopped = page.locator('[data-testid="update-notice"][data-kind="stopped-early"]');
    await expect(stopped).toBeVisible({ timeout: 90_000 });
    await turnOver(page);
    await expect(stopped).toContainText('your app was updated to version 2');
    await expect(stopped).toContainText('stopped early after 1 edit');
    await expect(stopped.getByRole('button', { name: 'continue' })).toBeEnabled();
    // The edit was kept, proven and installed: the running frame shows it.
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two');
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    expect(await stayMarker(page)).toBe(marker);

    // The allowance, as the browser spent it: never more than 64 round trips and 6 conversations for one request.
    const act = brain.builder;
    const conversations = act.filter((request) => request.messages.length === 1).length;
    expect(act.length).toBeLessThanOrEqual(64);
    expect(conversations).toBeLessThanOrEqual(6);
    test.info().annotations.push({ type: 'measured', description: `the act ended after ${act.length} builder round trips in ${conversations} conversations` });

    // "continue" is a NEW request in the same thread, in the host's fixed words — and it can finish the work.
    brain.fallback = undefined;
    brain.script(editCall(edit('>add one</button>', '>add 1</button>')), done('The button now reads add 1.'));
    await stopped.getByRole('button', { name: 'continue' }).click();
    await expect(appFrame(page).locator('#inc')).toHaveText('add 1', { timeout: 30_000 });
    await turnOver(page);
    await expect(rail(page).locator('.chat-log')).toContainText(CONTINUE_UPDATE_MESSAGE!);
    await expect(rail(page).locator('.chat-log')).toContainText('The button now reads add 1.');
    const next = brain.builder[act.length]!;
    expect(next.messages[next.messages.length - 1]).toMatchObject({ role: 'user', content: CONTINUE_UPDATE_MESSAGE });
    // The thread's history rides with it: what was asked, and the host's note that the app WAS updated and the turn not finished.
    expect(sentText(next)).toContain('change the heading to Tally two');
    expect(sentText(next)).toContain('[Host note: the app WAS updated by this reply, but the turn stopped before it was finished.]');
    expect(await versions(page)).toEqual(['v3 current', 'v2', 'v1 factory']);
    // The earlier turn keeps its notice; the continued one, which finished, has none.
    await expect(notice(page)).toHaveCount(1);
  });

  test('AC12/AC13: with nothing declared a small app is a workspace call; declared through Settings’ two fields, the in-use line shows them and the same app rides WHOLE with a write tool', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    // Nothing declared: the line states Snug's cautious defaults, by their numbers.
    await expect(page.getByTestId('local-limits-in-use')).toContainText('32,768');
    await expect(page.getByTestId('local-limits-in-use')).toContainText('8,192');
    await installApp(page, 'Tally', tallyApp());
    const runUrl = page.url();

    // ---- undeclared: the map, read/search, no whole-file write, an 8,192-token reply.
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two'))), done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await turnOver(page);
    const undeclared = brain.builder[0]!;
    expect(undeclared.toolNames).toEqual(expect.arrayContaining(WORKSPACE_TOOLS));
    expect(undeclared.toolNames).not.toContain('artifact_write');
    expect(mapOf(undeclared)).toContain('App file:');
    expect(undeclared.system).not.toContain('<button id="inc"');
    expect(undeclared.body.max_completion_tokens).toBe(8_192);

    // ---- declare the model's two limits, as a person does: Settings, two fields, Enter.
    await page.getByRole('link', { name: 'settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await declareLimits(page, { window: 65_536, output: 16_384 });
    await expect(page.getByTestId('local-limits-in-use')).toHaveText(/In use: 65,536 .* 16,384/);
    await page.goBack();
    await expect(page).toHaveURL(runUrl);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await openRailTab(page, 'chat');

    // ---- declared: the same small app now rides whole, with the whole-file write, and the declared reply size.
    const before = brain.builder.length;
    brain.script({ text: 'Rewriting it.', toolCalls: [{ name: 'artifact_write', input: { content: tallyApp('Tally three') } }] }, done('The heading now reads Tally three.'));
    await say(page, 'change the heading to Tally three');
    await expect(appFrame(page).locator('#title')).toHaveText('Tally three', { timeout: 30_000 });
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
    const declared = brain.builder[before]!;
    expect(declared.toolNames).toContain('artifact_write');
    expect(declared.toolNames).toContain('artifact_edit');
    expect(declared.toolNames).not.toContain('app_read');
    expect(declared.toolNames).not.toContain('app_search');
    expect(mapOf(declared)).toBe('');
    // The code itself rides in the request — the version that is running now.
    expect(declared.system).toContain('<button id="inc" type="button">add one</button>');
    expect(declared.system).toContain(heading('Tally two'));
    expect(declared.body.max_completion_tokens).toBe(16_384);
    expect(await versions(page)).toEqual(['v3 current', 'v2', 'v1 factory']);
  });

  test('AC6: while the running app is mid-think, a change that lands waits — a strip says "update ready"; "apply now" swaps at once, and without it the swap comes when the think ends', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp('Tally one', { asks: true }));

    // ---- the app asks its agent something, and the answer is held: the app is thinking.
    const firstThink = createGate();
    brain.think = { text: '{"answer":"forty-two"}', before: firstThink.wait };
    await appFrame(page).locator('#ask').click();
    await heldAt(firstThink, 'the app’s own question');
    await expect(appFrame(page).locator('#answer')).toHaveText('thinking');

    // A change asked for now is made, proven and SAVED — and does not pull the app out from under its think.
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two'))), done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');
    const strip = page.getByTestId('own-update-ready');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await expect(strip).toContainText('update ready');
    await turnOver(page);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    await expect(appFrame(page).locator('#answer')).toHaveText('thinking');

    // The think ends: the app gets its answer, and the saved version goes live by itself.
    firstThink.open();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await expect(strip).toHaveCount(0);

    // ---- again, and this time the person does not wait: "apply now".
    const secondThink = createGate();
    brain.think = { text: '{"answer":"forty-three"}', before: secondThink.wait };
    await appFrame(page).locator('#ask').click();
    await heldAt(secondThink, 'the app’s second question');
    brain.script(editCall(edit(heading('Tally two'), heading('Tally three'))), done('The heading now reads Tally three.'));
    await say(page, 'change the heading to Tally three');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await turnOver(page);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two');
    await page.getByTestId('own-update-apply').click();
    await expect(appFrame(page).locator('#title')).toHaveText('Tally three', { timeout: 30_000 });
    await expect(strip).toHaveCount(0);
    secondThink.open();
    // The held answer is delivered to a frame that is gone; the frame on screen is the new version, as it started.
    await expect.poll(() => brain.idle).toBe(true);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally three');
    await expect(appFrame(page).locator('#answer')).toHaveText('');
    expect(await versions(page)).toEqual(['v3 current', 'v2', 'v1 factory']);
    expect(brain.thinks).toHaveLength(2);
  });

  test('FINDING — after an overflow on the FIRST request, what the host sends next should be smaller than the request that was refused', async ({ page, brain }) => {
    // THE DEFECT (TASK-20261221-proven-updates, slice 7 — journaled). A provider that refuses the
    // act's FIRST request has refused the builder's instructions, the tool list, the app's map and
    // one message. The host lowers its budget and hands off — and the fresh conversation carries
    // the same instructions, the same tools, the same map, and a NOTE in place of the message:
    // measured here, 31,594 characters after 30,237 were refused. Nothing was shed, so a server
    // that counts would refuse it again (the scripted one above answers because it is a script).
    // "Recovers in the same turn" is true of an overflow that comes after a conversation has
    // grown; for a first request the retry cannot fit where the original did not.
    // Remove this `test.fail` when the retry after a first-request overflow is smaller than what
    // was refused — or is not made, and the turn says by name that the model's window is too small.
    test.fail(true, 'the request sent after a first-request overflow is larger than the request the provider refused');
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Atlas', atlasApp());
    brain.script(llamaOverflow(30_000, 31_000), ...readThenEdit('Atlas two'));
    await say(page, 'make the banner read Atlas two');
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page);
    const [refused, next] = brain.builder;
    test.info().annotations.push({ type: 'measured', description: `refused: ${refused!.chars} characters; sent next: ${next!.chars} characters` });
    expect(next!.chars).toBeLessThan(refused!.chars);
  });

  test('FINDING — after a provider names a smaller window, a read should be cut to the LOWERED budget’s share, not to the share of the window the act started with', async ({ page, brain }) => {
    // THE DEFECT (TASK-20261221-proven-updates, slice 7 — journaled). The act's workspace tool list
    // is built once (`builder.ts`, `workspaceTools()`), and `app_read` / `app_search` capture the
    // one-result cap of the budget AS IT WAS THEN. When a provider then refuses a request and names
    // its real window, the budget is lowered and the conversation restarts under it — but every
    // read of the act is still cut to the OLD cap (here 5,898 characters, where the lowered budget's
    // share is 5,232). The lowered budget does not reach the tools.
    // Remove this `test.fail` when a read's cap follows the budget in force when the read is made.
    test.fail(true, 'app_read / app_search keep the result cap of the budget the act started with after an overflow lowers it');
    const SMALLER_WINDOW = 30_000;
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Atlas', atlasApp());
    brain.script(llamaOverflow(SMALLER_WINDOW, 31_000), ...readThenEdit('Atlas two', { peek: true }));
    await say(page, 'make the banner read Atlas two');
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page);

    const assumed = localBudget().toolResultChars;
    const lowered = localBudget(SMALLER_WINDOW).toolResultChars;
    expect(lowered).toBeLessThan(assumed);
    const peeked = peekResult(brain.builder.slice(1));
    expect(peeked).toMatch(/continues at line \d+/);
    test.info().annotations.push({ type: 'measured', description: `a 4,000-line read after the overflow returned ${peeked.length} characters; the lowered budget's share is ${lowered}, the assumed budget's ${assumed}` });
    expect(peeked.length).toBeLessThanOrEqual(lowered);
  });

  test('FINDING — a window of 24,000 tokens (declared in Settings; no caution is shown for it): a search → read → edit change on a large app should land, as it does on a larger window', async ({ page, brain }) => {
    // THE DEFECT (TASK-20261221-proven-updates, slice 7 — journaled with the steps and what the
    // browser showed). On this window the builder's own request — its instructions and tool list,
    // about 28,000 characters before any conversation — already estimates OVER the handoff line
    // (60 % of the window less the reply's reserve: 9,484 tokens; the request estimates about
    // 10,000 at three characters a token, and a local server reports no usage to correct that).
    // So EVERY conversation is handed to a fresh one after its first round trip, before the model
    // sees the result of the one tool it called: a search result is never read by anyone (the note
    // re-cuts reads, not searches), and the act spends its six conversations one call at a time.
    // The request fits the window with room to spare; the turn still ends "not changed".
    // Remove this `test.fail` when the handoff line can no longer sit below a fresh conversation's
    // own first request.
    test.fail(true, 'the handoff line is below the builder’s own first request on windows under about 24,400 tokens (8,192 reserved for the reply): one round trip per conversation, tool results lost');
    test.setTimeout(90_000);
    const html = atlasApp();
    await chooseLocalBrain(page, brain, { window: 24_000, output: 8_192 });
    await expect(page.getByTestId('local-limits-caution')).toHaveCount(0);
    await installApp(page, 'Atlas', html);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');

    brain.script(...readThenEdit('Atlas two'));
    // What a model does when it is not answered: this one says so (and the turn's own follow-up gets the same).
    brain.fallback = (request) => ({ text: `I was not shown the result of my last step (${request.messages.length} message(s) in this conversation).` });
    await say(page, 'make the banner read Atlas two');
    await turnOver(page, 60_000);
    // Every round trip after the first should EXTEND its conversation — the model reads what its tool returned.
    expect(brain.builder[1]!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool']);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two');
    await expect(notice(page)).toHaveCount(0);
  });

  test('AC10: the demo brain never overwrites an app — asked to change one, it changes nothing and the chat says to connect a brain', async ({ page, brain }) => {
    expect(DEMO_OVERWRITE_REFUSAL, 'the refusal was found in its home').toBeTruthy();
    // No brain is chosen: the playground's default is the scripted demo, which holds no model at all.
    await page.goto('/settings');
    await expect(page.getByTestId('brain-chip')).toHaveAttribute('data-brain', 'demo');
    await installApp(page, 'Tally', tallyApp());
    await addOne(page, '1');

    await say(page, 'change the heading to Tally two');
    await expect(rail(page).locator('.chat-log')).toContainText(DEMO_OVERWRITE_REFUSAL!, { timeout: 30_000 });
    await turnOver(page);
    await expect(appFrame(page).locator('#title')).toHaveText('Tally one');
    await expect(appFrame(page).locator('#count')).toHaveText('1');
    expect(await versions(page)).toEqual(['v1 current factory']);
    // And it asked no model anything.
    expect(brain.requests).toHaveLength(0);
  });

  test('AC9: when the classifier fails, the change is still made — the turn runs on the builder instead of asking a canned question', async ({ page, brain }) => {
    await chooseLocalBrain(page, brain);
    await installApp(page, 'Tally', tallyApp());
    brain.classify = { status: 500, body: { error: { message: 'scripted classifier outage', type: 'server_error' } } };
    brain.script(editCall(edit(heading('Tally one'), heading('Tally two'))), done('The heading now reads Tally two.'));
    await say(page, 'change the heading to Tally two');
    await expect(appFrame(page).locator('#title')).toHaveText('Tally two', { timeout: 30_000 });
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
    await expect(rail(page).locator('.chat-log')).not.toContainText('Which would you like?');
    expect(brain.classifier).toHaveLength(1);
    expect(brain.classifier[0]!.answered).toBe('error');
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    await expect(composer(page)).toBeEditable();
  });
});
