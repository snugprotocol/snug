// proven-updates.spec.ts — TASK-20261221-proven-updates, slice 7: the browser proof of AC11 and AC23.
//
// THE PROMISE UNDER TEST, in the owner's words: "any user should be able to update/change their
// app which might be already in running state", and a large app is changed "with llm turns
// efficiently", the way a coding agent works on a large file. That was built from unit-tested
// pieces; this file drives the WHOLE path in a real browser, the way a person does: Settings → "local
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
// defect named, and written up in the task's journal — never patched around here. (Slice 7 kept
// three such rows, all on small context windows; slice 19 fixed the product and they are ordinary
// rows now — the SMALL WINDOWS group at the end of this file.)

import fs from 'node:fs';
import path from 'node:path';

import { type Page } from '@playwright/test';

import { BUDGET_TABLE, contextBudgetFor, refusalCharsPerToken } from '../src/agent/contextBudget';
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

/**
 * The local model's limits as the budget reads them: a declared (or provider-named) window, or
 * none — and, after a refusal, at the characters-per-token that refusal showed.
 */
const localBudget = (window?: number, output = 8_192, charsPerToken?: number): ReturnType<typeof contextBudgetFor> =>
  contextBudgetFor(
    { kind: 'local', model: 'scripted-local', limits: { ...(window !== undefined ? { inputTokens: window } : {}), outputTokens: output, source: window !== undefined ? 'known' : 'default' } },
    charsPerToken !== undefined ? { charsPerToken } : {},
  );

/** A second big read, further down: with `PEEK` it grows a conversation by two results at their cap. */
const PAGE = { startLine: 400, endLine: 4400 };
const bigRead = (input: { startLine: number; endLine: number }): ReplyStep => ({ text: 'Reading a part of the file.', toolCalls: [{ name: 'app_read', input }] });

/**
 * A refusal as llama.cpp's server words it, with NUMBERS A REAL SERVER COULD GIVE: its window is
 * `nCtx`, and its count of the request it refuses is taken from that request — the host's own
 * measure of it at `charsPerToken` characters a token (two or more: what tokenizers do).
 */
const overflowOf =
  (nCtx: number, charsPerToken: number): Step =>
  (request) =>
    llamaOverflow(nCtx, Math.ceil(request.measured / charsPerToken));
/** What a server said it counted in the request it refused. */
const countedBy = (refused: BrainRequest, charsPerToken: number): number => Math.ceil(refused.measured / charsPerToken);

/** The provider's own words for an overflow — none of which may reach the model, the chat or a stored row (C1). */
const PROVIDER_OVERFLOW_WORDS = /exceeds the available context size|exceed_context_size_error|n_prompt_tokens|n_ctx/;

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
    // Its data is as it was: one table, one row. (This candidate throws before it makes any
    // database call, so the row cannot tell a copy from the live database: that the rehearsal's
    // database is a throwaway is pinned in the unit suite, `src/__tests__/rehearse.test.tsx`.)
    expect(await tablesInFile(page)).toBe('notes');
    // The reload below clears the page's record of its frames: the C2 standing check is asked
    // here as well, while this row's two rehearsal frames are still on record.
    expect((await watch.frames()).filter((frame) => frame.sandbox !== 'allow-scripts')).toEqual([]);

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

  test('AC23: a context overflow recovers in the same turn — the conversation has grown past what the server can take, the server names its window, the next request is the handoff note under the LOWERED budget, and the change lands', async ({ page, brain, watch }) => {
    test.setTimeout(90_000);
    const html = atlasApp();
    // A person declared 65,536 / 4,096 in Settings; the server was started with a smaller window than that.
    const DECLARED = { window: 65_536, output: 4_096 };
    const SERVER_WINDOW = 24_000;
    const SERVER_CHARS_PER_TOKEN = 2.1;
    await chooseLocalBrain(page, brain, DECLARED);
    await installApp(page, 'Atlas', html);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');

    const fresh = createGate();
    const [search, ...rest] = readThenEdit('Atlas two');
    // Two reads at the declared window's cap; the request that carries both no longer fits the server.
    brain.script(bigRead(PEEK), bigRead(PAGE), overflowOf(SERVER_WINDOW, SERVER_CHARS_PER_TOKEN), { ...(search as ReplyStep), before: fresh.wait }, ...rest);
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
    await expect(rail(page).locator('.chat-log')).not.toContainText(PROVIDER_OVERFLOW_WORDS);
    // (The two big reads show ONE label: the status line says "reading the app…" through both.)
    expect(await watch.labels()).toEqual([READING_APP_ACTIVITY, FRESH_CONTEXT_ACTIVITY, SEARCHING_APP_ACTIVITY, READING_APP_ACTIVITY, CHECKING_UPDATE_ACTIVITY]);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);

    const [first, , refused, handoff] = brain.builder;
    expect(refused!.answered).toBe('error');
    expect(refused!.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool']);
    // NUMBERS A REAL SERVER COULD GIVE: it counted more than its window, at two characters a token or more.
    expect(countedBy(refused!, SERVER_CHARS_PER_TOKEN)).toBeGreaterThan(SERVER_WINDOW);
    expect(refused!.measured / countedBy(refused!, SERVER_CHARS_PER_TOKEN)).toBeGreaterThanOrEqual(BUDGET_TABLE.charsPerTokenMin.value);
    // The next request is a FRESH conversation: one message, the host's note — why, and what was asked.
    expect(handoff!.messages).toHaveLength(1);
    expect(handoff!.messages[0]!.role).toBe('user');
    const note = handoff!.messages[0]!.content ?? '';
    expect(note).toContain('Continuing a change in a fresh context');
    expect(note).toContain(`too large for the model’s context (the limit it named: ${SERVER_WINDOW.toLocaleString('en-US')} tokens)`);
    expect(note).toContain('make the banner read Atlas two');
    // Nothing of the provider's own error text reaches the model.
    expect(sentText(handoff!)).not.toMatch(PROVIDER_OVERFLOW_WORDS);
    expect(note).toMatch(/so the\s+host lowered its budget/);

    // WHAT ONLY A LOWERED BUDGET PRODUCES. The refusal shows the window (the server's number) and
    // the estimate (this many characters did not fit that many tokens); the fresh request is
    // rebuilt under both. The read the model had made is cut again to the LOWERED one-result cap —
    // under the budget the act began with it would ride at three times that — the map is within
    // the lowered share and coarser than the first request's, and the request FITS the server's
    // window less the reply's reserve at the refusal's own ratio.
    const shown = refusalCharsPerToken(refused!.measured, SERVER_WINDOW, 3);
    expect(shown).toBeLessThan(3);
    expect(shown).toBeGreaterThan(2);
    const declared = localBudget(DECLARED.window, DECLARED.output);
    const lowered = localBudget(SERVER_WINDOW, DECLARED.output, shown);
    expect(lowered.toolResultChars).toBeLessThan(declared.toolResultChars / 3);
    const carried = /<code_read>\n([\s\S]*?)\n<\/code_read>/.exec(note)?.[1] ?? '';
    expect(carried).toMatch(/^\[app code · lines /);
    expect(lastToolResult(refused!).length).toBeGreaterThan(declared.toolResultChars * 0.9);
    expect(carried.length).toBeLessThanOrEqual(lowered.toolResultChars);
    expect(carried.length).toBeGreaterThan(lowered.toolResultChars / 2);
    expect(mapOf(handoff!)).toContain('App file:');
    expect(mapOf(handoff!).length).toBeLessThanOrEqual(lowered.mapChars);
    expect(mapOf(handoff!).length).toBeLessThan(mapOf(first!).length);
    expect(handoff!.measured).toBeLessThanOrEqual(Math.floor(lowered.inputTokens! * shown));
    // NO REQUEST AFTER AN OVERFLOW IS AS LARGE AS THE ONE REFUSED — on the host's ruler and on the wire.
    for (const request of brain.builder.slice(3)) {
      expect(request.measured).toBeLessThan(refused!.measured);
      expect(request.chars).toBeLessThan(refused!.chars);
      // Still the workspace, still no whole-file write — and every later request extends the fresh conversation.
      expect(request.toolNames).toEqual(expect.arrayContaining(WORKSPACE_TOOLS));
      expect(request.toolNames).not.toContain('artifact_write');
      expect(request.messages[0]!.content).toBe(note);
    }
    expect(brain.builder).toHaveLength(7);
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
    // The edit that ran is named as made, from the tool's own input — in the note's ledger, not
    // only in the request it quotes.
    expect(/<changes_made>\n([\s\S]*?)\n<\/changes_made>/.exec(note)?.[1]).toContain('Tally two');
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

  // -------------------------------------------------------------------------------------------
  // SMALL WINDOWS (slice 19). Slice 7 drove this file and found the harness defeating itself on
  // the windows local models commonly have; the three rows it kept as expected failures are the
  // first three below, passing, and three more pin what the fix measured.

  test('AC17, a small window — declared 24,000 / 8,192 (no caution is shown for it): a search → read → edit change on a large app lands, in ONE conversation, as it does on a larger window', async ({ page, brain }) => {
    // THE DEFECT THIS ROW FOUND (slice 7): on this window the builder's own first request — its
    // instructions and tool list, about 28,000 characters before any conversation — estimates
    // within a round trip of the handoff line (60 % of the window less the reply's reserve: 9,484
    // tokens). Every conversation was handed to a fresh one after its first round trip, before the
    // model saw the result of the one tool it had called, and the turn ended "not changed" on a
    // request that fitted the window with a third of it to spare. The line is now measured from
    // what a conversation ADDS to its own first request.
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
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page, 60_000);
    await expect(notice(page)).toHaveCount(0);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    // The condition of the finding still holds — the second request is over the line — and it is SENT:
    // every round trip after the first EXTENDS its conversation, so the model reads what its tool returned.
    const line = localBudget(24_000, 8_192).handoffTokens!;
    expect(Math.ceil(brain.builder[1]!.measured / 3)).toBeGreaterThan(line);
    expect(brain.builder).toHaveLength(4);
    expect(brain.builder.map((request) => request.messages.map((message) => message.role))).toEqual([
      ['user'],
      ['user', 'assistant', 'tool'],
      ['user', 'assistant', 'tool', 'assistant', 'tool'],
      ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool'],
    ]);
    expect(lastToolResult(brain.builder[1]!)).toContain('function renderBanner');
    await expect(rail(page).locator('.chat-log')).not.toContainText('I was not shown the result');
  });

  test('AC18, the read cap follows the budget — after a provider names a smaller window, a read is cut to the LOWERED budget’s share, not to the share of the window the act started with', async ({ page, brain }) => {
    // THE DEFECT THIS ROW FOUND (slice 7). The act's workspace tool list is built once, and
    // `app_read` / `app_search` captured the one-result cap of the budget AS IT WAS THEN. When a
    // provider refused a request and named its real window, the budget was lowered and the
    // conversation restarted under it — but every read of the act was still cut to the OLD cap.
    // The cap is now asked of the budget at every call. (The overflow here comes after the
    // conversation has grown: a FIRST request the server refuses ends by name — the row after
    // this one — so there is no read after it to measure.)
    test.setTimeout(90_000);
    const DECLARED = { window: 65_536, output: 4_096 };
    const SERVER_WINDOW = 24_000;
    await chooseLocalBrain(page, brain, DECLARED);
    await installApp(page, 'Atlas', atlasApp());
    brain.script(bigRead(PEEK), bigRead(PAGE), overflowOf(SERVER_WINDOW, 2.1), ...readThenEdit('Atlas two', { peek: true }));
    await say(page, 'make the banner read Atlas two');
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page);

    const refused = brain.builder[2]!;
    expect(refused.answered).toBe('error');
    const assumed = localBudget(DECLARED.window, DECLARED.output).toolResultChars;
    const lowered = localBudget(SERVER_WINDOW, DECLARED.output, refusalCharsPerToken(refused.measured, SERVER_WINDOW, 3)).toolResultChars;
    expect(lowered).toBeLessThan(assumed / 3);
    // Before the refusal: the same 4,000-line read, cut to the share of the window the act began with.
    const before = peekResult(brain.builder);
    expect(before.length).toBeLessThanOrEqual(assumed);
    expect(before.length).toBeGreaterThan(assumed * 0.9);
    // After it: cut to the lowered budget's share — and it still says where to go on.
    const peeked = peekResult(brain.builder.slice(3));
    expect(peeked).toMatch(/continues at line \d+/);
    test.info().annotations.push({ type: 'measured', description: `a 4,000-line read returned ${before.length} characters before the overflow and ${peeked.length} after it; the lowered budget's share is ${lowered}, the declared budget's ${assumed}` });
    expect(peeked.length).toBeLessThanOrEqual(lowered);
    expect(peeked.length).toBeGreaterThan(lowered * 0.8);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
  });

  test('AC18, a FIRST request the server refuses for its size — nothing larger, and nothing at all, is sent after it: the turn ends in the host’s words, naming the window the server gave and what the builder needs', async ({ page, brain }) => {
    // THE DEFECT THIS ROW FOUND (slice 7), as its verification corrected it. A provider that
    // refuses the act's FIRST request has refused the builder's instructions, the tool list, the
    // app's map and one message; the host then sent a request LARGER than the one refused (the
    // same instructions, tools and map, and a note in place of the message). That was staged with
    // numbers no server gives (under one character a token). With numbers a server does give —
    // here llama.cpp started with a window of 8,192, counting 2.9 characters a token — no retry
    // can fit, and the person was shown the provider's raw JSON. Now: the refusal is evidence
    // about the estimate, a retry is sent only if it fits what the refusal shows, and a turn that
    // cannot fit says so by name.
    await chooseLocalBrain(page, brain); // undeclared: Snug assumes 32,768 tokens; this server was started with 8,192
    const SERVER_WINDOW = 8_192;
    await installApp(page, 'Atlas', atlasApp());
    brain.script(overflowOf(SERVER_WINDOW, 2.9));
    await say(page, 'make the banner read Atlas two');
    await turnOver(page);

    // ONE builder request reached the model's server, and it was the one refused.
    expect(brain.builder).toHaveLength(1);
    const [refused] = brain.builder;
    expect(refused!.answered).toBe('error');
    expect(countedBy(refused!, 2.9)).toBeGreaterThan(SERVER_WINDOW);
    // The chat says, in the host's words: the window the server named, what the builder needs, and what to do.
    const log = rail(page).locator('.chat-log');
    await expect(log).toContainText('the model’s server refused the request as too large for its context window, which it gave as 8,192 tokens');
    await expect(log).toContainText(`its own instructions and tools take about ${BUDGET_TABLE.builderOwnTokens.value.toLocaleString('en-US')} tokens before the app’s outline, the conversation and the reply`);
    await expect(log).toContainText('Nothing was changed.');
    await expect(log).toContainText(`Load the model with a context window that leaves about ${BUDGET_TABLE.workingRoomTokens.value.toLocaleString('en-US')} tokens beside its reply, and declare that window in Settings`);
    // C1: the provider's body is in none of it.
    await expect(log).not.toContainText(PROVIDER_OVERFLOW_WORDS);
    await expect(log).not.toContainText('HTTP 400');
    // The app on screen and in the file is untouched.
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');
    expect(await versions(page)).toEqual(['v1 current factory']);
  });

  test('AC17, the smallest common window that works — declared 16,384 / 4,096 (no caution): the large app is changed by a read at its cap, then search → read → edit, in ONE conversation', async ({ page, brain }) => {
    // MEASURED in slice 19: this window leaves 12,288 tokens for a request, and the builder's own
    // first request takes about 9,400 of them — over the handoff line (7,372) before any
    // conversation exists. Before the fix it was one round trip a conversation and no change.
    test.setTimeout(90_000);
    await chooseLocalBrain(page, brain, { window: 16_384, output: 4_096 });
    await expect(page.getByTestId('local-limits-caution')).toHaveCount(0);
    await installApp(page, 'Atlas', atlasApp());
    brain.script(...readThenEdit('Atlas two', { peek: true }));
    await say(page, 'make the banner read Atlas two');
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas two', { timeout: 45_000 });
    await turnOver(page);
    await expect(notice(page)).toHaveCount(0);
    expect(await versions(page)).toEqual(['v2 current', 'v1 factory']);
    const budget = localBudget(16_384, 4_096);
    // The first request is over the line, every request fits the window, and each extends the one before it.
    expect(Math.ceil(brain.builder[0]!.measured / 3)).toBeGreaterThan(budget.handoffTokens!);
    expect(brain.builder).toHaveLength(5);
    for (const [i, request] of brain.builder.entries()) {
      expect(Math.ceil(request.measured / 3)).toBeLessThanOrEqual(budget.inputTokens!);
      expect(request.messages).toHaveLength(1 + 2 * i);
      expect(request.body.max_completion_tokens).toBe(4_096);
    }
    // The big read was cut to THIS window's one-read share (2,949 characters), with where to go on.
    const peeked = peekResult(brain.builder);
    expect(peeked).toMatch(/continues at line \d+/);
    expect(peeked.length).toBeLessThanOrEqual(budget.toolResultChars);
  });

  test('AC12, Settings tells the truth about a window that cannot work — declared 16,384 / 8,192: the caution names the room, why, and the smallest window that works; and the turn is refused by name before any builder request', async ({ page, brain }) => {
    test.setTimeout(90_000);
    await chooseLocalBrain(page, brain, { window: 16_384, output: 8_192 });
    const room = BUDGET_TABLE.workingRoomTokens.value.toLocaleString('en-US');
    const own = BUDGET_TABLE.builderOwnTokens.value.toLocaleString('en-US');
    const caution = page.getByTestId('local-limits-caution');
    await expect(caution).toBeVisible();
    await expect(caution).toContainText('Snug has too little room to change an existing app');
    await expect(caution).toContainText(`that leaves under about ${room} tokens`);
    await expect(caution).toContainText(`its own instructions and tools take about ${own} of them`);
    await expect(caution).toContainText('with this max output the smallest window that gives it room is 19,192 tokens');
    // The hint beside the fields says the same numbers plainly, whatever is typed.
    const hint = page.locator('#local-context-window-hint');
    await expect(hint).toContainText(`what is left should be at least about ${room} tokens`);
    await expect(hint).toContainText('the smallest window Snug can change an existing app in is 19,192 tokens with a max output of 8,192, or 15,096 with a max output of 4,096');

    // It is a caution, not a wall: the pair is in use — and the builder refuses the turn it cannot fit, by name.
    await installApp(page, 'Atlas', atlasApp());
    await say(page, 'make the banner read Atlas two');
    await turnOver(page);
    const log = rail(page).locator('.chat-log');
    await expect(log).toContainText('the context window declared for the local model in Settings (8,192 tokens for a request, once the reply’s share is set aside) has no room for this app’s outline and one part of its code beside the builder’s own instructions');
    await expect(log).toContainText('nothing was asked of the model and the app is unchanged');
    expect(brain.builder).toHaveLength(0);
    await expect(appFrame(page).locator('#title')).toHaveText('Atlas one');

    // The smallest window the caution named for this max output is exactly where it stops.
    await page.getByRole('link', { name: 'settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await declareLimits(page, { window: 19_192, output: 8_192 });
    await expect(page.getByTestId('local-limits-caution')).toHaveCount(0);
    await declareLimits(page, { window: 19_191, output: 8_192 });
    await expect(page.getByTestId('local-limits-caution')).toBeVisible();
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
