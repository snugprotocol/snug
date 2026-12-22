// smallWindowsFixture.ts — TASK-20261221-proven-updates slice 19: what the small-window tests
// share. The apps are the BROWSER PROOF's own (`e2e/fixtures/proven-apps.ts`: Atlas, about 180,000
// characters; Tally, 61 lines), so what a unit row measures is what the browser rows drive. The
// model is a script that works the way the workspace instructions ask — search, read, edit — and
// decides each step from what its conversation SHOWS it, as a real model does: after a handoff it
// has only the note, and carries on from what the note holds.

import type { AdapterMessage, AdapterRequest, MockScriptEntry, MockTurn } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';

import { atlasApp, heading, largeBannerLine, tallyApp } from '../../e2e/fixtures/proven-apps.js';
import { buildAppTurnContext } from '../agent/appContext.js';
import { createAppTargetSink } from '../agent/artifactSink.js';
import { createDirectBuilder, type BuildResult } from '../agent/builder.js';
import type { TurnLimits } from '../agent/contextBudget.js';
import { createActAllowance, requestChars, type ActAllowance } from '../agent/turnHarness.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME } from '../agent/workspaceTools.js';
import { installTestUserDb } from './userdbTestHelper.js';

export const ATLAS = atlasApp();
export const TALLY = tallyApp();

/** What one scripted change looks for, and what it makes of it. */
export interface Change {
  /** The literal text the model searches for. */
  pattern: string;
  /** The line it must have READ before it edits, and what the edit makes of it. */
  from: string;
  to: string;
}

export const ATLAS_CHANGE: Change = { pattern: 'function renderBanner', from: largeBannerLine('Atlas one'), to: largeBannerLine('Atlas two') };
export const TALLY_CHANGE: Change = { pattern: 'id="title"', from: heading('Tally one'), to: heading('Tally two') };

const textOf = (message: AdapterMessage): string => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content));
export const isHandoffNote = (request: AdapterRequest): boolean => request.messages.length === 1 && textOf(request.messages[0]!).includes('## Continuing a change in a fresh context');
/** The newest tool result of a request — what a model reads next. */
export const lastToolResult = (request: AdapterRequest): string => {
  const results = request.messages.filter((message) => message.role === 'tool');
  return results.length === 0 ? '' : textOf(results[results.length - 1]!);
};

export const DONE_TEXT = 'The change is made.';
export const LOST_TEXT = 'I was not shown the result of my last step.';

/**
 * A model that makes ONE change the way the workspace prompt teaches. Each reply is decided from
 * the conversation as sent:
 *   - the code rides whole in its instructions            → edit;
 *   - an edit of its own is in the conversation, or the note lists one as made → the closing sentence;
 *   - it has READ the line (a read result, or the note's re-cut code) → edit, copying that line;
 *   - a search result names the line (in a tool result, or in the note)        → read those lines;
 *   - otherwise                                           → search.
 * `peek`: before anything else it asks for the top 4,000 lines — far more than one read returns.
 * A model that is shown nothing new after a fresh start searches again; `maxSearches` is how
 * often before it gives up and says so (a real model's patience).
 */
export function changeModel(change: Change, options: { peek?: boolean; maxSearches?: number } = {}): MockScriptEntry {
  let searches = 0;
  let peeked = false;
  return (request: AdapterRequest): MockTurn => {
    const shown = request.messages.map(textOf);
    const results = request.messages.filter((message) => message.role === 'tool').map(textOf);
    const note = isHandoffNote(request) ? shown[0]! : '';
    const edited = results.some((result) => /\bdraft\b/.test(result) && !result.startsWith('[app ')) || /<changes_made>[\s\S]*\bedit — /.test(note);
    if (edited) return { text: DONE_TEXT };
    if (request.system.includes(change.from)) return { text: 'Making the change.', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: change.from, newString: change.to }] } }] };
    if (options.peek === true && !peeked) {
      peeked = true;
      return { text: 'Reading the top of the file.', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: 1, endLine: 4000 } }] };
    }
    const read = [...results, note].filter((text) => text.includes('[app code · ') && text.includes(change.from));
    if (read.length > 0) return { text: 'Making the change.', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: change.from, newString: change.to }] } }] };
    // Its OWN search's answer — the tool's header quotes the text that was looked for.
    const header = `[app search · ${JSON.stringify(change.pattern)} · `;
    const found = [...results, note].map((text) => (text.includes(header) ? /match(?:es)? on lines? (\d+)/.exec(text.slice(text.indexOf(header))) : null)).find((match) => match !== null && match !== undefined);
    if (found !== null && found !== undefined) {
      const at = Number(found[1]);
      return { text: 'Reading it.', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { startLine: at, endLine: at + 2 } }] };
    }
    if (searches >= (options.maxSearches ?? 3)) return { text: LOST_TEXT };
    searches += 1;
    return { text: 'Looking for the place.', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: change.pattern } }] };
  };
}

export const localLimits = (window: number | undefined, output: number): TurnLimits => ({
  kind: 'local',
  model: 'm',
  limits: { ...(window !== undefined ? { inputTokens: window } : {}), outputTokens: output, source: window !== undefined ? 'known' : 'default' },
});

export interface Driven {
  result: BuildResult;
  requests: AdapterRequest[];
  /** Each request's size in characters, as `requestChars` measures it. */
  chars: number[];
  allowance: ActAllowance;
  db: UserDb;
  appId: string;
  /** How many requests each conversation of the act made, in order. */
  perSegment: number[];
}

/** The seam the test file's `vi.mock` of `../agent/adapter.js` reads its script from and records into. */
export interface Harness {
  script: unknown[];
  requests: unknown[];
}

/**
 * One change request on `html` through the real builder, the real system prompt and tool list,
 * and the real draft and commit — the model and the start-up check are the only stubs.
 */
export async function driveChange(
  h: Harness,
  input: { html: string; name: string; script: MockScriptEntry[]; limits: TurnLimits | undefined; message?: string; history?: Array<{ role: 'user' | 'assistant'; content: string }>; changeRequested?: boolean },
): Promise<Driven> {
  const db = await installTestUserDb();
  const app = db.installApp({ displayName: input.name, html: input.html });
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify: async () => ({ verdict: 'boots', warnings: [] }) });
  h.script = input.script;
  h.requests = [];
  const allowance = createActAllowance();
  const builder = createDirectBuilder({ mode: 'local', provider: 'mock', sink, getKey: () => Promise.resolve(undefined), needsConfirm: () => false, model: 'm', limits: () => input.limits });
  const gather = (): ReturnType<typeof buildAppTurnContext> => buildAppTurnContext(db, app.appId, 'thr-small');
  const context = await gather();
  const result = await builder.send(
    {
      message: input.message ?? 'make the change',
      contextBlock: context.contextBlock!,
      app: context.app!,
      history: input.history ?? [],
      allowance,
      refreshApp: async () => (await gather()).app,
      ...(input.changeRequested === true ? { changeRequested: true } : {}),
    },
    // The surface's own handlers for the two cards a builder may stage: with them the tool list is
    // the one the app's chat sends (nine tools in workspace mode), so sizes here are the browser's.
    { onScheduleProposal: () => false, onAccessProposal: () => false },
    new AbortController().signal,
  );
  const requests = h.requests as AdapterRequest[];
  const perSegment: number[] = [];
  for (const request of requests) {
    // A conversation's first request holds no assistant turn; every later one extends it.
    if (!request.messages.some((message) => message.role === 'assistant')) perSegment.push(1);
    else perSegment[perSegment.length - 1]! += 1;
  }
  return { result, requests, chars: requests.map((request) => requestChars(request)), allowance, db, appId: app.appId, perSegment };
}

/** A script of `n` copies of one reactive entry: the mock consumes one per request. */
export const repeat = (entry: MockScriptEntry, n = 80): MockScriptEntry[] => Array.from({ length: n }, () => entry);
