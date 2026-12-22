// appContext.ts — the app-attached turn context (child 3, umbrella AC4). Every chat
// surface bound to an app feeds the LLM the app's identity, registered schema, wiki
// docs, current code, and recent thread history — so "add a fee column to trades"
// actually means something. Used identically by both paths: direct mode appends the
// block to the system prompt and sends history as real turns; subscription mode
// prepends the block to the wire message (the hub server stays unchanged).
//
// Every read-only section is byte-capped with an explicit truncation marker (review F-list:
// context bloat is bounded, never silent). The app's html is NOT read-only — the model
// rewrites it — so it is never cut. What happens to a file too large to ride whole depends on
// who is asked (TASK-20261221-proven-updates AC8, AC13):
//   - a DIRECT turn is never refused here. The context always carries the block's parts (`app`),
//     and the builder — where the model is resolved — chooses per call between the code whole
//     (`renderAppContextBlock`) and the app's map (`renderAppWorkspaceBlock`);
//   - a SUBSCRIPTION turn rides inside one wire message to the hub, which has no draft to read
//     through: over `CONTEXT_CAPS.html` it is refused by name before the hub is asked.

import type { UserDb } from '@snugprotocol/db';

import { indexLines } from './appMap.js';
import { BUDGET_TABLE } from './contextBudget.js';
import { historyNoteFor, metaToUpdateNotice } from './turnOutcome.js';
import { fillWorkspacePrompt } from './workspaceTools.js';

/**
 * The context's fixed caps — each one a row of the budget table, where its reason is
 * (`contextBudget.ts`, AC19). What follows the MODEL is not here: the whole-file share, the
 * history a direct turn replays and the tool-result cap are `contextBudgetFor`'s.
 */
export const CONTEXT_CAPS = {
  /**
   * The SUBSCRIPTION cap on the app's html, and nothing else's: over this many characters a
   * hub turn carries a named refusal instead (AC8). A direct turn is not held to it.
   */
  html: BUDGET_TABLE.subscriptionHtmlChars.value,
  /** Registered schema DDL. */
  schema: BUDGET_TABLE.schemaChars.value,
  /** All wiki docs combined. */
  docs: BUDGET_TABLE.docsChars.value,
  /**
   * The most thread history GATHERED from the file. A direct turn replays the model's history
   * share of it (the builder trims with `fitHistory`); subscription mode replays none.
   */
  history: BUDGET_TABLE.historyMaxChars.value,
} as const;

export const TRUNCATION_MARKER = '\n…[truncated to fit the context budget]';

export interface TurnHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Why a SUBSCRIPTION edit turn on this app cannot be sent (TASK-20261221-proven-updates AC8):
 * the app's html is over the hub's html cap, and a CUT file beside "write the ENTIRE updated
 * file" is how a model invents the missing tail and lands it as the next version (lessons/
 * data-loss 2026-09-06). The html rides whole or the turn is refused by name before the hub is
 * asked. (A direct turn has a third way — the map — and its own, rarer refusal: `builder.ts`.)
 */
export interface AppHtmlTooLarge {
  code: typeof APP_HTML_TOO_LARGE_CODE;
  /** The app's html length, in characters (the unit the cap counts). */
  htmlChars: number;
  maxChars: number;
  /** One plain sentence for the chat. */
  message: string;
}

export const APP_HTML_TOO_LARGE_CODE = 'APP_HTML_TOO_LARGE';

/**
 * The block's parts, for a caller that must render it again around OTHER code — a repair round's
 * context is rebuilt from the turn's draft (TASK-20261221-proven-updates AC5), never from the
 * pre-turn file. `head` is everything but the code section: identity, schema, docs.
 */
export interface AppContextSource {
  head: string;
  /** The app's code as the file holds it. */
  html: string;
  version: number;
}

export interface AppTurnContext {
  /** Markdown block describing the attached app; absent when there is nothing to attach. */
  contextBlock?: string;
  /** Present when the block carries the app's code: `renderAppContextBlock(app, app.html, …)` IS the block. */
  app?: AppContextSource;
  /** Persisted prior turns (newest retained within the cap), chronological order. */
  history: TurnHistoryMessage[];
  /**
   * The host's note on the thread's NEWEST stored reply, when that reply carries one (AC5) —
   * whatever the history cap kept. It is for a transport that replays no `history`: in
   * subscription mode the hub keeps its own, which never saw the note, so the caller puts this in
   * the turn's wire context (`LAST_REPLY_NOTE_HEADING`) until a newer reply is stored. A later turn
   * that stored only the person's message (it failed, perhaps before it reached the hub) does not
   * end it: the hub has still not been told. One whose STREAM REACHED THE HUB does
   * (`HUB_HEARD_META_KEY` on its row): the hub was told then, and its own last reply is by now one
   * this file never stored, which the note is not about. A direct-mode turn needs nothing from
   * it — the same note is already in `history`, after the reply it is about.
   */
  lastReplyNote?: string;
  /**
   * Present when the turn must not be sent (AC8) — a SUBSCRIPTION turn only. OPTIONAL so every
   * existing reader still compiles; the caller that sends the turn checks it first. The block
   * then carries no code section and no rewrite instruction.
   */
  refusal?: AppHtmlTooLarge;
}

/**
 * The host's marker on a stored USER row (its meta): that turn's stream reached the hub — with the
 * note on the last reply in its wire context — and no reply of it was stored. Only `true` counts.
 */
export const HUB_HEARD_META_KEY = 'hubHeard';

const hubHeard = (meta: unknown): boolean => typeof meta === 'object' && meta !== null && (meta as Record<string, unknown>)[HUB_HEARD_META_KEY] === true;

/** The line above `lastReplyNote` where it rides outside the history: it says which reply the note is about. */
export const LAST_REPLY_NOTE_HEADING = '### About your last reply in this conversation';

const formatCount = (n: number): string => n.toLocaleString('en-US');

function htmlTooLarge(htmlChars: number, maxChars: number): AppHtmlTooLarge {
  return {
    code: APP_HTML_TOO_LARGE_CODE,
    htmlChars,
    maxChars,
    message: `This app's code is ${formatCount(htmlChars)} characters — more than the ${formatCount(maxChars)} a chat change can send whole, and it is never sent cut — so nothing was asked of the model and the app is unchanged.`,
  };
}

function capText(text: string, cap: number): string {
  return text.length <= cap ? text : `${text.slice(0, cap)}${TRUNCATION_MARKER}`;
}

/**
 * The app block around `html`: the head, the code section, and how a change is made. ONE renderer
 * for the turn's first call (the file's code) and for a repair round (`draft: true` — the turn's
 * draft, which is not installed), so the two cannot drift.
 *
 * A tool-free brain is pointed at the turn's Reply frame, which the builder places right after
 * this block with the turn's token (`renderReplyFrame`): nothing here offers an unframed reply.
 */
export function renderAppContextBlock(app: Pick<AppContextSource, 'head' | 'version'>, html: string, options: { toolFree?: boolean; draft?: boolean } = {}): string {
  return [
    app.head,
    codeHeading(app, options.draft),
    '```html\n' + html + '\n```',
    options.toolFree === true
      ? 'When changing the app, answer in this turn’s Reply frame, below — the change lands as the next version of THIS app.'
      : 'When changing the app, write the ENTIRE updated file via the artifact write tool — it lands as the next version of THIS app.',
  ].join('\n\n');
}

const codeHeading = (app: Pick<AppContextSource, 'version'>, draft: boolean | undefined): string =>
  draft === true ? '### Current app code (this turn’s draft — not installed yet)' : `### Current app code (v${app.version})`;

/**
 * The app block of a WORKSPACE call (AC13, AC14): the same head and the same heading as
 * `renderAppContextBlock`, around the app's MAP instead of its code — the file's size, then the
 * workspace prompt (`app-workspace`, prompt store) with `mapText` (`renderAppMap`) inside its
 * block. Nothing of the file's own text is here: the model reads what it needs with the read and
 * search tools, and changes it with small edits. `html` is the text the map was drawn from — the
 * turn's draft — and is used for its size alone.
 */
export function renderAppWorkspaceBlock(app: Pick<AppContextSource, 'head' | 'version'>, html: string, mapText: string, options: { draft?: boolean } = {}): string {
  return [
    app.head,
    codeHeading(app, options.draft),
    `The file is ${formatCount(indexLines(html).lines)} lines, ${formatCount(html.length)} characters. It is not shown whole; its map is below.`,
    fillWorkspacePrompt('app-workspace', { appMap: mapText }).trim(),
  ].join('\n\n');
}

/**
 * Build the turn context for a chat surface. `appId` undefined (or an app with no
 * row, schema, or docs) yields history only — a fresh builder thread has nothing to
 * attach yet.
 */
export async function buildAppTurnContext(
  db: UserDb,
  appId: string | undefined,
  threadId: string,
  /**
   * Per-call caps (TASK-20260905-binding-a-artifacts AC3): the host kit passes
   * `HOST_CONTEXT_CAPS` (html unbounded — it rides whole or the builder refuses; the rest
   * shrunk under 64 KiB). Absent or partial → the defaults, byte for byte.
   */
  capsOverride?: Partial<Record<keyof typeof CONTEXT_CAPS, number>>,
  /**
   * TASK-20260906 (ADR-0066, Gate-5 fold): the block's two "use the tool" sentences have a
   * tool-free wording for a brain that has none (the pinned host brain, webllm) — an edit
   * turn under such a brain was still told to "write the file via the artifact write tool".
   */
  options: {
    toolFree?: boolean;
    /**
     * The turn goes to the hub (subscription mode): the html over `caps.html` is REFUSED by name
     * (AC8). Absent — every direct turn — the html is never refused here, whatever its size: the
     * builder chooses whole or workspace from the resolved model's limits (AC13).
     */
    subscription?: boolean;
  } = {},
): Promise<AppTurnContext> {
  const caps: Record<keyof typeof CONTEXT_CAPS, number> = { ...CONTEXT_CAPS, ...capsOverride };
  const history: TurnHistoryMessage[] = [];
  const persisted = db.listChatMessages(threadId).filter((m) => m.role === 'user' || m.role === 'assistant');
  let used = 0;
  for (let i = persisted.length - 1; i >= 0; i--) {
    const message = persisted[i]!;
    // A stored reply whose change did not land may still claim it did (AC5): the host says so
    // after it, in its own words for the reason — never the stored free text.
    const notice = message.role === 'assistant' ? metaToUpdateNotice(message.meta) : undefined;
    const content = notice !== undefined ? `${message.content}\n\n${historyNoteFor(notice)}` : message.content;
    if (used + content.length > caps.history) break;
    used += content.length;
    history.unshift({ role: message.role === 'user' ? 'user' : 'assistant', content });
  }
  // The newest stored REPLY, if it carries a notice: its note, for a transport that sends no history
  // — unless a turn AFTER that reply already reached the hub, which was told then.
  let newestReply: (typeof persisted)[number] | undefined;
  let heardSince = false;
  for (let i = persisted.length - 1; i >= 0 && newestReply === undefined; i--) {
    if (persisted[i]!.role === 'assistant') newestReply = persisted[i];
    else if (hubHeard(persisted[i]!.meta)) heardSince = true;
  }
  const newestNotice = newestReply !== undefined && !heardSince ? metaToUpdateNotice(newestReply.meta) : undefined;
  const told: Pick<AppTurnContext, 'lastReplyNote'> = newestNotice !== undefined ? { lastReplyNote: historyNoteFor(newestNotice) } : {};

  if (appId === undefined) return { history, ...told };
  const app = db.getApp(appId);
  const schema = db.getAppSchema(appId);
  const docs = db.listAppDocs(appId);
  if (app === undefined && schema === undefined && docs.length === 0) return { history, ...told };

  const parts: string[] = ['## The app you are working on'];
  if (app !== undefined) {
    const line = [
      `Name: ${app.displayName}`,
      ...(app.description !== undefined ? [`Description: ${app.description}`] : []),
      `Current version: v${app.currentVersion}`,
    ].join('\n');
    parts.push(line);
  }

  parts.push(
    '### Registered data schema',
    schema !== undefined && schema.objects.length > 0
      ? capText(schema.objects.map((o) => o.ddl).join(';\n'), caps.schema)
      : options.toolFree === true
        ? "(none registered — create the app's tables in its own startup DDL, as the persistence rules describe)"
        : '(none registered yet — design one with the schema tool before writing data-backed code)',
  );

  if (docs.length > 0) {
    const rendered = docs.map((doc) => `#### ${doc.title ?? doc.slug}\n${doc.content}`).join('\n\n');
    parts.push('### App knowledge docs', capText(rendered, caps.docs));
  }

  const html = app !== undefined ? db.getAppHtml(appId) : undefined;
  // AC8: the html is the one section that is never cut. Over the HUB's cap, the block carries
  // no code and no rewrite instruction, and the context names the refusal.
  if (options.subscription === true && html !== undefined && html.length > caps.html) {
    return { contextBlock: parts.join('\n\n'), history, ...told, refusal: htmlTooLarge(html.length, caps.html) };
  }
  if (html !== undefined) {
    const source: AppContextSource = { head: parts.join('\n\n'), html, version: app!.currentVersion };
    return { contextBlock: renderAppContextBlock(source, html, { ...(options.toolFree === true ? { toolFree: true } : {}) }), history, ...told, app: source };
  }

  return { contextBlock: parts.join('\n\n'), history, ...told };
}
