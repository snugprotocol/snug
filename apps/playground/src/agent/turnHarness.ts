// turnHarness.ts — the harness around one builder turn (TASK-20261221-proven-updates S14; AC17,
// AC18, AC21, AC22). `runAgentTurn` runs ONE conversation to its end; a change to a large app is
// longer than one conversation can be. This module is what lets it be: it runs a turn as a series
// of SEGMENTS, each a fresh conversation, and keeps what carries the work from one to the next.
//
//   APPEND-ONLY INSIDE A SEGMENT. A segment is one `runAgentTurn` call: its system text and tool
//   list never move and each request's messages extend the previous request's — so the provider's
//   prompt cache keeps reading, and a replayed thinking block stays valid.
//
//   A HANDOFF BETWEEN SEGMENTS. When the conversation has grown past the handoff line and past
//   its own first request by the growth margin, or its next request would not fit the window
//   (`endsSegment` in `contextBudget.ts` — prompt tokens the provider counted, else a calibrated
//   estimate), when a reply is cut by the output limit, or when the provider refuses a request
//   for its size, the segment ENDS and the next one starts from a single host-written message —
//   the handoff note — under a per-turn block rebuilt from the draft. Nothing of the old
//   transcript is replayed. The draft carries every edit. A cut reply ends its segment even when
//   the act has no segment left to hand it to: the act ends there, and the reply is not sent back.
//
//   THE LINE IS ABOUT WHAT A CONVERSATION ADDS (slice 19). A segment's first request — the
//   instructions, the tools, the map, one message — costs about 9,000 tokens whatever the window.
//   Compared whole with a line that is a share of the window, it is over the line before any
//   conversation exists on a window under about 24,000 tokens, and every round trip was then
//   handed off with its tool result unread. So a segment that has made one round trip makes a
//   second unless that request would not fit the window (or a refusal's ceiling stops it), and
//   after that ends at the line only once it has added the growth margin.
//
//   ONE ALLOWANCE PER USER ACT. Every segment of the act — the first call, a handoff, an overflow
//   retry, a repair round, the follow-up, a lane's hand-over to the builder — draws from one pool
//   (`ActAllowance`): so many segments, so many round trips, so many prompt tokens. Every way a
//   segment can end leads to another segment drawn from that pool, or to an outcome. Nothing loops.
//
// It lives in the playground, not in `runAgentTurn`: that loop also serves the hub, app frames,
// the scheduler and the classifier, and gains only opt-in, domain-free seams (yield, usage,
// truncation, limit classification, the cache split). What knows the app, its map and the edit
// ledger is here and in `builder.ts`, which owns the app's side of each segment.
//
// C1: everything this module writes into a note comes from the user's request, the model's own
// text, tool INPUTS and the draft. No tool OUTPUT, no provider error body and nothing read from a
// connection is ever copied: a limit is told as its kind and at most a number.

import {
  DEFAULT_MAX_ITERATIONS,
  runAgentTurn,
  type AdapterMessage,
  type AgentAdapter,
  type AgentTool,
  type AgentTurnEvent,
  type AgentTurnResult,
  type LimitHit,
  type ToolDef,
  type Truncation,
} from '@snugprotocol/adapters';
import { APP_DOC_WRITE_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME } from '@snugprotocol/knowledge';

import { endsSegment, estimateTokens } from './contextBudget.js';
import { applyEdits, type EditOp } from './edits.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME, fillWorkspacePrompt, readApp, searchApp, type HandoffCause } from './workspaceTools.js';

/**
 * What ONE user act may spend (AC17) — each pinned by a test (`turnHarnessBuilder.test.ts`).
 *
 * MEASURED before they were fixed (`turnHarnessLargeApp.test.ts`: a 300 KB app, a scripted model
 * that searches, reads and edits — three round trips a change; nothing reported usage, so sizes
 * are estimates at three characters a token):
 *   - 12 changes are 37 requests in ONE segment on every budget: on a window of 128K or more its
 *     largest request is about 20,000 tokens and the act about 580,000 prompt tokens in all; on a
 *     32K window (handoff line 14,745) about 18,000 and 510,000 (3 segments and 41 requests
 *     before the growth margin of `contextBudget.ts`).
 *   - 40 changes are more than one act makes: the ROUND-TRIP pin binds first on every budget —
 *     21 changes land (in one segment on a large window, two on a 32K one), the turn commits them
 *     and offers to continue (AC22). The act then stands at about 1,230,000 prompt tokens
 *     (910,000 on the 32K window).
 * So six segments are never the binding pin for an act of honest work (two at most were drawn);
 * sixty-four round trips are about twenty changes; and the token ceiling is three times the
 * largest act measured — it binds only an act that carries a very large transcript on every
 * round (a 1M window filled to its 160,000-token handoff line passes it after some 25 requests).
 */
export const ACT_PINS = {
  /** Fresh conversations: the first call and every handoff, overflow retry, repair round, follow-up and hand-over. */
  segments: 6,
  /** Builder round trips — requests to the model — across all of them. */
  roundTrips: 64,
  /** Prompt tokens sent across all of them, as the provider counted them (cached tokens included), else estimated. */
  promptTokens: 4_000_000,
} as const;

export interface ActPins {
  segments: number;
  roundTrips: number;
  promptTokens: number;
}

/** What an act has spent so far. */
export interface ActSpent {
  segments: number;
  roundTrips: number;
  promptTokens: number;
}

/**
 * The one pool every model call of a user act draws from. A surface creates it once per user act
 * (`createActAllowance`) and hands the same one to every turn it sends for that act.
 */
export interface ActAllowance {
  readonly pins: Readonly<ActPins>;
  readonly spent: Readonly<ActSpent>;
  /** Whether another segment may start: a segment and a round trip are left, under the token ceiling. */
  canBegin(): boolean;
  /** Draw one segment. `false` — and nothing is drawn — when `canBegin()` is false. */
  beginSegment(): boolean;
  /** Whether the running segment may make another round trip. */
  canContinue(): boolean;
  /** How many more round trips the act may make. */
  roundTripsLeft(): number;
  /** Count one round trip and the prompt tokens it sent. */
  noteRoundTrip(promptTokens: number): void;
}

export function createActAllowance(pins: ActPins = ACT_PINS): ActAllowance {
  const spent: ActSpent = { segments: 0, roundTrips: 0, promptTokens: 0 };
  const canContinue = (): boolean => spent.roundTrips < pins.roundTrips && spent.promptTokens < pins.promptTokens;
  const canBegin = (): boolean => spent.segments < pins.segments && canContinue();
  return {
    pins,
    spent,
    canBegin,
    canContinue,
    beginSegment() {
      if (!canBegin()) return false;
      spent.segments += 1;
      return true;
    },
    roundTripsLeft: () => Math.max(0, pins.roundTrips - spent.roundTrips),
    noteRoundTrip(promptTokens) {
      spent.roundTrips += 1;
      if (Number.isFinite(promptTokens) && promptTokens > 0) spent.promptTokens += promptTokens;
    },
  };
}

// ────────────────────────────────────────────────────────────────────────── the harness's numbers

/** The harness's own fixed numbers, each with its reason (AC19: no number without one). */
export const HARNESS_LIMITS = {
  /** A handoff note may fill a quarter of the handoff line: the fresh context must start well under the line it just crossed, with room for its own reads. */
  noteSharePct: 25,
  /** The model's last note is a plan, not a transcript: about a thousand tokens of it. */
  planChars: 4_000,
  /** One side of one edit in the ledger: enough to recognise the place, never the code itself. */
  ledgerSideChars: 120,
  /** The ledger's share of the note, in per cent; the newest edits are kept. */
  ledgerSharePct: 30,
  /** The share of the note for what else was done (schema statements, docs, staged cards). */
  effectsSharePct: 10,
  /** The share of the note for the windows last read, re-cut from the draft. */
  readsSharePct: 40,
  /** How many recent reads and searches are remembered for re-cutting. */
  readsKept: 6,
  /**
   * A search carried into a note is run again on the draft and says WHERE: the matching lines, at
   * their current numbers, with no lines around them — eight places, which is what a model follows
   * up before it would search again anyway. (A read shows; a search locates.)
   */
  searchHits: 8,
  /** One schema statement in the note. */
  statementChars: 400,
  /**
   * The failing window of a held draft: lines before and after the line the start-up check
   * reported. The check counts lines in the frame it runs the app in, a few below the file's
   * own, so the window reaches further back than forward and never claims an exact line.
   */
  failingLinesBefore: 14,
  failingLinesAfter: 6,
  /**
   * Where halving starts when a provider refuses a reply size it does not name and the turn's
   * limits state no output cap: the smallest cap any adapter kind asks for by default (the local
   * brain's).
   */
  fallbackOutputTokens: 8_192,
} as const;

/** `current` lowered after a provider refusal: to the provider's number when it names a smaller one, else halved. Never below 1. */
export function loweredTokens(current: number, named: number | undefined): number {
  const next = named !== undefined && Number.isSafeInteger(named) && named > 0 && named < current ? named : Math.floor(current / 2);
  return Math.max(1, next);
}

/** What one request costs the context, in characters: the system text, every message with its tool calls, and the tool definitions. */
export function requestChars(request: { system: string; messages: readonly AdapterMessage[]; tools?: readonly ToolDef[] | undefined }): number {
  let chars = request.system.length;
  for (const message of request.messages) {
    chars += typeof message.content === 'string' ? message.content.length : (JSON.stringify(message.content)?.length ?? 0);
    if (message.role === 'assistant' && message.toolCalls !== undefined) {
      for (const call of message.toolCalls) chars += call.name.length + (JSON.stringify(call.input)?.length ?? 0);
    }
  }
  if (request.tools !== undefined && request.tools.length > 0) chars += JSON.stringify(request.tools).length;
  return chars;
}

// ────────────────────────────────────────────────────────────────────────── the act's ledger

/** One line of plain text, clamped: what the note shows of a value the host did not write. */
function clampLine(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return line.length > max ? `${line.slice(0, Math.max(0, max - 1))}…` : line;
}

function countLines(text: string): number {
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines += 1;
  return lines;
}

/**
 * One change to the draft, in whole LINES: lines `first`–`lastBefore` of the text before it became
 * lines `first`–`lastAfter` of the text after it. A range whose last line is `first − 1` is empty:
 * the change only inserted lines, or only deleted them.
 */
interface LineSpan {
  first: number;
  lastBefore: number;
  lastAfter: number;
}

/**
 * Where one change sits: the lines between those the two texts share at the top and those they
 * share at the bottom. Measured in lines, not characters — a deleted line and the line after it
 * often begin alike, and a span measured in characters then ends one line late.
 */
function editSpan(before: string, after: string): LineSpan {
  const was = before.split('\n');
  const now = after.split('\n');
  const shortest = Math.min(was.length, now.length);
  let head = 0;
  while (head < shortest && was[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < shortest - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  return { first: head + 1, lastBefore: was.length - tail, lastAfter: now.length - tail };
}

/**
 * The texts the draft passed through as ONE call's edits were applied, in order: `before`, one
 * more per edit, `after` last — so each edit is a change of its own, and a read that lies between
 * two edits of a call is moved by the one above it. The edit engine applies a call's edits one
 * after another, so applying them one at a time retraces it; where that does not arrive at
 * `after`, the call is taken as one change from its first changed line to its last.
 */
function editSteps(before: string, after: string, edits: readonly EditOp[]): string[] {
  if (edits.length < 2) return [before, after];
  const texts = [before];
  let text = before;
  for (const edit of edits) {
    const applied = applyEdits(text, [edit]);
    if (!applied.ok) return [before, after];
    text = applied.html;
    texts.push(text);
  }
  return text === after ? texts : [before, after];
}

interface LineWindow {
  startLine: number;
  endLine: number;
}

/**
 * Where a window that was read is after one change — the lines of it that are still in the file,
 * at the numbers they have now; `undefined` when none of them is left.
 *   - A change below the window leaves it; a change above it moves it.
 *   - A change INSIDE it stays part of it: the window grows or shrinks around what was written.
 *   - A change that reaches past one end of the window leaves the lines on its other side. What
 *     replaced the rest began or ended outside what was read, and is not shown as if it had been.
 *   - A window whose every line was changed or deleted is forgotten: the lines that now carry its
 *     numbers are other code.
 */
function movedWindow(window: LineWindow, span: LineSpan): LineWindow | undefined {
  const { startLine, endLine } = window;
  const { first, lastBefore, lastAfter } = span;
  const delta = lastAfter - lastBefore;
  if (endLine < first) return window;
  if (first < startLine && lastBefore < startLine) return { startLine: startLine + delta, endLine: endLine + delta };
  const moved: LineWindow =
    startLine <= first && lastBefore <= endLine
      ? { startLine, endLine: endLine + delta }
      : first < startLine
        ? { startLine: lastAfter + 1, endLine: endLine + delta }
        : { startLine, endLine: first - 1 };
  return moved.endLine >= moved.startLine ? moved : undefined;
}

/** What the model looked at, kept as its INPUT: a read by name or by lines, or a search by its literal text. */
interface RememberedRead {
  name?: string;
  startLine?: number;
  endLine?: number;
  /** A search: the literal text it looked for. */
  pattern?: string;
  ignoreCase?: true;
}

/**
 * What the act has done so far, kept as it happens — the material of every handoff note (AC17).
 * Built from tool INPUTS, the model's own text and the draft; never from a tool's output.
 */
export interface ActLedger {
  /** A change reached the draft: `step` is the tool's own input (`edits`), or a whole-file write. */
  noteChange(before: string, after: string, step: { edits?: readonly EditOp[]; title?: string } | undefined): void;
  /** A tool was called: reads and searches are remembered — by their input — so they can be cut, or run, again later. */
  noteToolCall(name: string, input: Record<string, unknown>): void;
  /** A tool answered: a schema statement, a doc or a contract that was accepted is an effect. */
  noteToolResult(name: string, input: Record<string, unknown>, output: string): void;
  /** Something else the act did that a fresh context must not repeat (a staged card). */
  noteEffect(text: string): void;
  /** The model said something: its newest text is its last note. */
  noteReply(text: string): void;
  /** How many changes reached the draft. */
  readonly changeCount: number;
  /** The model's newest non-empty text. */
  readonly lastNote: string;
  /** The edit ledger, oldest first; when it does not fit `maxChars` the oldest are counted, not listed. */
  changes(maxChars: number): string;
  effects(maxChars: number): string;
  /**
   * The windows last read, cut again from `html` as it is now — names where a read was by name; by
   * lines, the lines of the read that are still there, moved by every later edit (one whose lines
   * are all gone is not shown) — and the searches last made, RUN again on `html`, so the places
   * they name are at current line numbers (slice 19: a fresh context does not have to search
   * again). In the order they were made, the newest kept while they fit.
   */
  reads(html: string, room: { maxChars: number; maxResultChars: number }): string;
}

export function createActLedger(): ActLedger {
  const changes: string[] = [];
  const effects: string[] = [];
  let reads: RememberedRead[] = [];
  let lastNote = '';
  const side = (text: string): string => `“${clampLine(text, HARNESS_LIMITS.ledgerSideChars)}”`;

  const fit = (lines: readonly string[], maxChars: number, numbered: boolean): string => {
    const rendered = numbered ? lines.map((line, index) => `${index + 1}. ${line}`) : [...lines];
    let from = rendered.length;
    let used = 0;
    while (from > 0 && used + rendered[from - 1]!.length + 1 <= maxChars) {
      used += rendered[from - 1]!.length + 1;
      from -= 1;
    }
    if (from === 0) return rendered.join('\n');
    const kept = rendered.slice(from);
    const lead = `(${from} earlier ${from === 1 ? 'entry is' : 'entries are'} not listed — ${numbered ? 'they are in the draft all the same' : 'they were done all the same'})`;
    return kept.length === 0 ? lead : `${lead}\n${kept.join('\n')}`;
  };

  return {
    noteChange(before, after, step) {
      if (step?.edits !== undefined) {
        const parts = step.edits.map((edit) => (edit.newString === '' ? `removed ${side(edit.oldString)}` : `replaced ${side(edit.oldString)} with ${side(edit.newString)}`));
        changes.push(`edit — ${parts.join('; ')}`);
        // Reads by line numbers follow the file: each edit of the call moves them in its turn.
        const texts = reads.some((read) => read.startLine !== undefined) ? editSteps(before, after, step.edits) : [];
        for (let i = 1; i < texts.length; i++) {
          const span = editSpan(texts[i - 1]!, texts[i]!);
          reads = reads.flatMap((read) => {
            if (read.startLine === undefined || read.endLine === undefined) return [read];
            const moved = movedWindow({ startLine: read.startLine, endLine: read.endLine }, span);
            return moved === undefined ? [] : [{ ...read, ...moved }];
          });
        }
      } else {
        changes.push(`whole-file write — ${after.length.toLocaleString('en-US')} characters${step?.title !== undefined ? `, titled ${side(step.title)}` : ''}`);
        // Line numbers from before a rewrite name nothing now; a name still does, and so may a search's text.
        reads = reads.filter((read) => read.name !== undefined || read.pattern !== undefined);
      }
    },
    noteToolCall(name, input) {
      if (name !== APP_READ_TOOL_NAME && name !== APP_SEARCH_TOOL_NAME) return;
      const read: RememberedRead =
        name === APP_SEARCH_TOOL_NAME
          ? typeof input.pattern === 'string' && input.pattern !== ''
            ? { pattern: input.pattern, ...(input.ignoreCase === true ? { ignoreCase: true as const } : {}) }
            : {}
          : typeof input.name === 'string' && input.name !== ''
            ? { name: input.name }
            : typeof input.startLine === 'number' && Number.isSafeInteger(input.startLine) && input.startLine > 0
              ? { startLine: input.startLine, endLine: typeof input.endLine === 'number' && Number.isSafeInteger(input.endLine) && input.endLine >= input.startLine ? input.endLine : input.startLine + 120 }
              : {};
      if (read.name === undefined && read.startLine === undefined && read.pattern === undefined) return;
      const same = (other: RememberedRead): boolean =>
        other.name === read.name && other.startLine === read.startLine && other.endLine === read.endLine && other.pattern === read.pattern && other.ignoreCase === read.ignoreCase;
      reads = [...reads.filter((other) => !same(other)), read].slice(-HARNESS_LIMITS.readsKept);
    },
    noteToolResult(name, input, output) {
      if (/^Error\b/.test(output)) return;
      if (name === SCHEMA_APPLY_TOOL_NAME) {
        const statements = Array.isArray(input.statements) ? input.statements.filter((s): s is string => typeof s === 'string' && s.trim() !== '') : [];
        for (const statement of statements) effects.push(`applied to the app’s database schema (in effect now, whatever becomes of the code): ${clampLine(statement, HARNESS_LIMITS.statementChars)}`);
      } else if (name === APP_DOC_WRITE_TOOL_NAME) {
        effects.push(`wrote the app doc ${side(typeof input.slug === 'string' ? input.slug : '')}`);
      } else if (name === RUNTIME_CONTRACT_WRITE_TOOL_NAME) {
        effects.push('staged the app’s runtime contract — it is saved with the new version when the turn finishes');
      }
    },
    noteEffect(text) {
      effects.push(clampLine(text, HARNESS_LIMITS.statementChars));
    },
    noteReply(text) {
      if (text.trim() !== '') lastNote = text;
    },
    get changeCount() {
      return changes.length;
    },
    get lastNote() {
      return lastNote;
    },
    changes: (maxChars) => (changes.length === 0 ? '' : fit(changes, maxChars, true)),
    effects: (maxChars) => (effects.length === 0 ? '' : fit(effects, maxChars, false)),
    reads(html, room) {
      const shown: string[] = [];
      let left = room.maxChars;
      // Newest first while they fit; shown oldest first, as they were read.
      for (let i = reads.length - 1; i >= 0; i--) {
        const read = reads[i]!;
        if (left < 600) break; // `readApp` never answers in less (`WORKSPACE_CAPS.minResultChars`)
        const cap = { maxResultChars: Math.min(room.maxResultChars, left) };
        const text =
          read.pattern !== undefined
            ? // A search is asked again of the draft, for the places alone: no lines around them, a few hits.
              searchApp(html, { pattern: read.pattern, contextLines: 0, maxHits: HARNESS_LIMITS.searchHits, ...(read.ignoreCase === true ? { ignoreCase: true } : {}) }, cap)
            : readApp(html, read.name !== undefined ? { name: read.name } : { startLine: read.startLine, endLine: read.endLine }, cap);
        if (/^Error\b/.test(text)) continue; // a name the draft no longer has, a line past its end, a pattern the tool refuses
        if (text.length > left) continue;
        shown.unshift(text);
        left -= text.length + 2;
      }
      return shown.join('\n\n');
    },
  };
}

// ────────────────────────────────────────────────────────────────────────── the handoff note

export interface HandoffNoteInput {
  cause: HandoffCause;
  /** The user's request, in their words. */
  request: string;
  /** The bounded thread history, oldest first — the newest that fit the note's room are kept. */
  history: readonly { role: string; content: unknown }[];
  ledger: ActLedger;
  /** The draft as it is now; reads are cut from it. Absent → no reads. */
  draftHtml?: string | undefined;
  /** Whether the windows last read ride in the note (a workspace segment; a whole-file block already holds the code). */
  includeReads: boolean;
  /** Read windows the caller adds after the remembered ones — a held draft's failing window. */
  extraReads?: string | undefined;
  /** Host words for the last block: what was cut, the limit that was met, the held reasons. */
  lastError: string;
  /** The note's size cap in characters; absent → no cap (a brain with no handoff line). */
  maxChars?: number | undefined;
  /** One read's cap (`budget.toolResultChars`). */
  maxResultChars: number;
}

const historyText = (messages: readonly { role: string; content: unknown }[]): string =>
  messages.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${typeof m.content === 'string' ? m.content : ''}`).join('\n\n');

/**
 * The ONE message a fresh context is seeded with (AC17): the request, the model's last note, the
 * edit ledger, what else the act did, the windows last read re-cut from the draft, the last error,
 * and the thread's history — inside `maxChars`. The request and the last error always ride whole;
 * the rest takes its share and the history what is left, newest first.
 */
export function renderHandoffNote(input: HandoffNoteInput): string {
  const fill = (slots: { history: string; plan: string; changes: string; effects: string; reads: string }): string =>
    fillWorkspacePrompt('builder-handoff', { cause: input.cause, request: input.request, appMap: '', lastError: input.lastError, ...slots }).trim();
  const cap = input.maxChars;
  const share = (pct: number): number => (cap === undefined ? Number.POSITIVE_INFINITY : Math.floor((cap * pct) / 100));
  const plan = cap === undefined ? input.ledger.lastNote : clampNote(input.ledger.lastNote, HARNESS_LIMITS.planChars);
  const changes = input.ledger.changes(share(HARNESS_LIMITS.ledgerSharePct));
  const effects = input.ledger.effects(share(HARNESS_LIMITS.effectsSharePct));
  const remembered = input.includeReads && input.draftHtml !== undefined ? input.ledger.reads(input.draftHtml, { maxChars: share(HARNESS_LIMITS.readsSharePct), maxResultChars: input.maxResultChars }) : '';
  const reads = [remembered, input.extraReads ?? ''].filter((part) => part !== '').join('\n\n');
  const without = fill({ history: '', plan, changes, effects, reads });
  if (input.history.length === 0) return without;
  // The history takes what is left: the newest messages that fit, whole.
  let kept = input.history;
  if (cap !== undefined) {
    // What the history block itself adds around its text: its lead-in, its tags, two blank lines.
    const frame = fill({ history: 'x', plan, changes, effects, reads }).length - without.length - 1;
    let room = cap - without.length - frame;
    let from = input.history.length;
    while (from > 0) {
      const size = historyText([input.history[from - 1]!]).length + 2;
      if (size > room) break;
      room -= size;
      from -= 1;
    }
    kept = input.history.slice(from);
  }
  return kept.length === 0 ? without : fill({ history: historyText(kept), plan, changes, effects, reads });
}

function clampNote(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[the rest of this note is not shown]`;
}

/**
 * The part of a held draft around the line its start-up check reported, for the repair note's
 * read block (AC5: "the failing window plus the map") — cut from the DRAFT, under the tool's own
 * header, so every line number in it is the file's. The check's own number is the frame
 * document's and is never shown.
 */
export function failingWindow(html: string, reasons: readonly string[] | undefined, maxResultChars: number): string {
  for (const reason of reasons ?? []) {
    const reported = /\(line (\d{1,7})\b/.exec(reason);
    if (reported === null) continue;
    const line = Number(reported[1]);
    const total = countLines(html);
    // A line far past the end of the file is not a line of this file at all: no window is better than a wrong one.
    if (line - HARNESS_LIMITS.failingLinesBefore > total) return '';
    const endLine = Math.min(total, line + HARNESS_LIMITS.failingLinesAfter);
    const startLine = Math.max(1, Math.min(endLine, line - HARNESS_LIMITS.failingLinesBefore));
    const text = readApp(html, { startLine, endLine }, { maxResultChars });
    if (/^Error\b/.test(text)) return '';
    return `The part of the draft the start-up check’s error points into (the check counts lines a few below the file’s own, so the place is inside this window, not at one exact line):\n${text}`;
  }
  return '';
}

// ────────────────────────────────────────────────────────────────────────── the segment runner

/** One fresh conversation: what its first request holds. Fixed for the whole segment. */
export interface TurnSegment {
  system: string;
  messages: AdapterMessage[];
  tools: AgentTool[];
}

/** The numbers the runner reads before each segment and at each yield check — a provider's refusal may lower them mid-act. */
export interface HarnessNumbers {
  /** The handoff line, in prompt tokens (`SegmentLimits.handoffTokens`); absent → no line. */
  handoffTokens: number | undefined;
  /** What a conversation may add to its own first request before the line ends it (`SegmentLimits.growthTokens`); absent → nothing: the line alone. */
  growthTokens?: number | undefined;
  /** The most a request may measure and still be sent (`SegmentLimits.fitTokens`); absent → no window is known. */
  fitTokens?: number | undefined;
  /**
   * The most characters a request may hold once a provider has REFUSED one for its size in this
   * act — what the refusal showed would fit, and always less than the request it refused (slice
   * 19, rule 4). Absent → none was refused.
   */
  ceilingChars?: number | undefined;
  /** Characters a token, for sizes no provider has counted. */
  charsPerToken: number;
  /** A lowered output cap for every further request of the act; absent → the adapter's own. */
  maxOutputTokens: number | undefined;
}

/** Why the next segment starts, as the builder is told it. */
export interface Handoff {
  /** `held` is never the runner's: a repair round is the builder's own segment. */
  cause: Exclude<HandoffCause, 'held'>;
  /** Host words for the note's last block — what was cut, which limit was met. `''` for a budget handoff. */
  lastError: string;
  /** Everything this run's segments have said so far. */
  said: string;
}

export interface RunBuilderTurnOptions {
  adapter: AgentAdapter;
  signal: AbortSignal;
  /** The act's pool: the caller has checked `canBegin()`; the runner draws from it for every segment. */
  allowance: ActAllowance;
  first: TurnSegment;
  /** The length of the stable part of every segment's `system` — the cached prefix (AC21). */
  cachePrefixChars: number;
  numbers: () => HarnessNumbers;
  /**
   * Build the segment that follows a handoff, from the draft as it stands. `undefined` → the work
   * cannot go on in a fresh context (no room for it), and the run ends where it is. ABSENT → the
   * turn is one segment: it never hands off, and a limit ends it as it always did — a reply the
   * output cap cut after calls that all ran is sent back with their results there, as the tool
   * loop does for every caller with no harness. With a `next`, no cut reply is ever sent back.
   */
  next?: (handoff: Handoff) => TurnSegment | undefined | Promise<TurnSegment | undefined>;
  /**
   * A provider refused a request, or stopped a reply, for a limit: lower the budget before `next`
   * is asked. `filledTokens` is what the refused request measured (with the reply, when it was the
   * reply that stopped) — the window is no larger than that, whatever was assumed of it — and
   * `sentChars` the same in characters, as sent: with the limit the provider named, what the
   * refusal shows about characters per token.
   */
  onLimit?: (limit: LimitHit, filledTokens: number, sentChars: number) => void;
  /** A provider counted a request: what was sent, in characters, and its count — the calibration. */
  onCounted?: (sentChars: number, promptTokens: number) => void;
  /** The most round trips ONE segment may make; default: whatever the act has left. */
  maxSegmentRoundTrips?: number;
  onDelta?: (delta: string) => void;
  /** Every event of every segment, with the index offset that makes round trips unique through the act. */
  onEvent?: (event: AgentTurnEvent, offset: number) => void;
}

export interface BuilderTurnRun {
  /** The LAST segment's result, its text every segment's text in order. */
  result: AgentTurnResult;
  /**
   * `final` — the last segment ended by itself (a reply, a cut it could not go on from, an error).
   * `allowance` — the HOST ended the run: the act had no round trip, token or segment left for
   * what came next (a budget handoff, or a cut reply's fresh segment), or the next segment of a
   * budget handoff could not be built.
   */
  ended: 'final' | 'allowance';
  /** How many segments this run drew. */
  segments: number;
}

const toolWord = (name: string, tools: readonly AgentTool[]): string => (tools.some((tool) => tool.def.name === name) ? `the ${name} tool` : 'a tool');
const calls = (n: number): string => `${n} call${n === 1 ? '' : 's'}`;

/** What a cut reply cost, in the host's words — the cut call is named only when it is a tool this segment offered. */
function cutWords(truncated: Truncation, tools: readonly AgentTool[]): string {
  const ran = truncated.completeCalls;
  if (truncated.cutCall !== undefined) {
    return `Your last reply was cut off by the output limit inside a call to ${toolWord(truncated.cutCall.name, tools)}. That call was NOT applied${ran > 0 ? ` — the ${calls(ran)} before it in the same reply ${ran === 1 ? 'was' : 'were'}` : ''}. Make that change again, as smaller edits.`;
  }
  return ran > 0
    ? `Your last reply was cut off by the output limit after its ${calls(ran)}, which all ran. Anything you were writing after ${ran === 1 ? 'it' : 'them'} was not received.`
    : 'Your last reply was cut off by the output limit. None of its calls was applied. Make the change again, as smaller edits.';
}

function limitWords(limit: LimitHit, where: 'request' | 'reply'): string {
  const named = limit.max !== undefined ? ` (the limit it named: ${limit.max.toLocaleString('en-US')} tokens)` : '';
  if (limit.kind === 'output') return `The provider refused the last request because the reply size asked for was over the model’s output limit${named}. The host lowered it; nothing of that request was answered.`;
  return where === 'reply'
    ? 'The model’s context window filled up while you were replying, and the reply stopped there. Anything it had not finished was not applied.'
    : `The provider refused the last request as too large for the model’s context${named}. Nothing of that request was answered: if you were waiting for a tool’s result, ask for it again.`;
}

/**
 * Run one builder call as segments (AC17, AC18). Each segment is one `runAgentTurn`; between two
 * rounds of it the runner may end the segment — at the handoff line, after a cut reply, at the
 * act's allowance — and after it, a limit the provider met is answered by lowering the budget and
 * starting again. Every continuation draws a segment from the allowance, so the loop below runs
 * at most `allowance.pins.segments` times, and every exit is a result.
 */
export async function runBuilderTurn(options: RunBuilderTurnOptions): Promise<BuilderTurnRun> {
  const { adapter, signal, allowance } = options;
  const said: string[] = [];
  const join = (): string => said.filter((part) => part !== '').join('\n\n');
  let segment: TurnSegment = options.first;
  let segments = 0;
  // The first segment is the caller's to have checked; a run that cannot draw even that one makes no call.
  for (;;) {
    if (!allowance.beginSegment()) {
      return { result: { ok: true, text: join(), stopReason: 'end' }, ended: 'allowance', segments };
    }
    segments += 1;
    const offset = allowance.spent.roundTrips;
    const current = segment;
    let lastRequestChars = 0;
    let lastReplyChars = 0;
    let roundTripsOk = 0;
    /** The segment's own FIRST request: what it measured as sent, and the provider's count of it when it gave one. */
    let first: { chars: number; counted: number | undefined } | undefined;
    /**
     * What each round trip of this segment SAID, in order. A turn's message is these a paragraph
     * apart (slice 19, rule 6): the tool loop joins them with nothing between, so "Making the
     * change." ran into "The heading now reads Tally two.".
     */
    const rounds: string[] = [];
    /** A later round trip of the segment has begun and has not streamed yet: its first delta opens a new paragraph. */
    let breakBefore = false;
    let yielded: { why: 'allowance' } | { why: 'budget' } | { why: 'cut'; truncated: Truncation } | undefined;

    const result = await runAgentTurn({
      adapter,
      system: current.system,
      messages: current.messages,
      tools: current.tools,
      cache: true,
      cachePrefixChars: options.cachePrefixChars,
      // One more than the act has left, so the allowance's own check (below, at the top of a
      // round) is what ends the segment — as the host's stop, never as the loop's error. A
      // caller's smaller cap (a lane's turn) keeps the loop's own ending.
      maxIterations: options.maxSegmentRoundTrips !== undefined && options.maxSegmentRoundTrips <= allowance.roundTripsLeft() ? options.maxSegmentRoundTrips : allowance.roundTripsLeft() + 1,
      ...(options.numbers().maxOutputTokens !== undefined ? { maxOutputTokens: options.numbers().maxOutputTokens } : {}),
      signal,
      ...(options.onDelta !== undefined
        ? {
            onDelta: (delta: string) => {
              if (delta === '') return;
              options.onDelta?.(breakBefore ? `\n\n${delta}` : delta);
              breakBefore = false;
            },
          }
        : {}),
      onEvent: (event) => {
        if (event.type === 'round_trip_start') {
          breakBefore = rounds.some((text) => text !== '');
        } else if (event.type === 'round_trip') {
          lastRequestChars = requestChars(event.request);
          const counted = event.response.ok ? event.response.usage?.promptTokens : undefined;
          const told = counted !== undefined && counted > 0 ? counted : undefined;
          if (told !== undefined) options.onCounted?.(lastRequestChars, told);
          first ??= { chars: lastRequestChars, counted: told };
          allowance.noteRoundTrip(told ?? estimateTokens(lastRequestChars, options.numbers().charsPerToken));
          if (event.response.ok) {
            roundTripsOk += 1;
            rounds.push(event.response.text);
            lastReplyChars = event.response.text.length;
            for (const call of event.response.toolCalls) lastReplyChars += call.name.length + (JSON.stringify(call.input)?.length ?? 0);
          }
        }
        options.onEvent?.(event, offset);
      },
      // Asked at the top of every round but the first — after ALL tool results of the round
      // before — so a segment always makes at least one call, and never ends between a tool
      // call and its result.
      shouldYield: (state) => {
        if (!allowance.canContinue()) {
          yielded = { why: 'allowance' };
          return true;
        }
        if (options.next === undefined) return false;
        // A reply the output cap cut after calls that all ran: the loop could replay it and go
        // on — and for a turn with no `next`, above, it does. A turn that runs as segments never
        // replays a cut reply (AC18): the reply ENDS its segment, whatever the act has left. It
        // is handed to a fresh segment while there is one to draw; with none, this is where the
        // act ends — the host's stop, so the draft is committed with the calls that ran and the
        // turn says it stopped early (AC22).
        if (state.truncated !== undefined) {
          yielded = allowance.canBegin() ? { why: 'cut', truncated: state.truncated } : { why: 'allowance' };
          return true;
        }
        const { handoffTokens, growthTokens, fitTokens, ceilingChars, charsPerToken } = options.numbers();
        // NOTHING AS LARGE AS A REQUEST THE PROVIDER REFUSED IS SENT AGAIN (slice 19, rule 4): the
        // one thing a refusal makes certain, whatever the estimate says of the window.
        if (ceilingChars !== undefined && lastRequestChars + lastReplyChars + state.pendingResultChars > ceilingChars) {
          yielded = { why: 'budget' };
          return true;
        }
        if (handoffTokens === undefined && fitTokens === undefined) return false;
        // The next request: what the last one held, the reply to it, and the tool results since —
        // the provider's own counts where it gave them, the estimate where it did not.
        // A count of zero is not a count: it is not believed here, as it is not where a count
        // calibrates the estimate above (`told`).
        const countedPrompt = state.usage.last?.promptTokens;
        const prompt = countedPrompt !== undefined && countedPrompt > 0 ? countedPrompt : estimateTokens(lastRequestChars, charsPerToken);
        const reply = state.usage.last?.outputTokens ?? estimateTokens(lastReplyChars, charsPerToken);
        const nextTokens = prompt + reply + estimateTokens(state.pendingResultChars, charsPerToken);
        // What this segment started from — the measure of what the conversation itself has added.
        const firstTokens = first === undefined ? prompt : (first.counted ?? estimateTokens(first.chars, charsPerToken));
        if (!endsSegment({ handoffTokens, growthTokens, fitTokens }, { firstTokens, nextTokens, roundTrips: roundTripsOk })) return false;
        yielded = { why: 'budget' };
        return true;
      },
    });

    // What the segment said: each round trip's text, a paragraph apart. A failed segment's partial
    // text is the loop's own join of them, with whatever streamed of the round that failed after it.
    const spoken = rounds.filter((text) => text !== '');
    if (!result.ok && result.partialText !== undefined) {
      const whole = rounds.join('');
      spoken.push(result.partialText.startsWith(whole) ? result.partialText.slice(whole.length) : spoken.length === 0 ? result.partialText : '');
    }
    said.push(spoken.filter((text) => text !== '').join('\n\n'));
    const whole = (r: AgentTurnResult): AgentTurnResult => (r.ok ? { ...r, text: join() } : r);
    if (signal.aborted) {
      return { result: result.ok && result.stopReason === 'yielded' ? { ok: true, text: join(), stopReason: 'end' } : whole(result), ended: 'final', segments };
    }

    // ── how the segment ended, and what follows
    let handoff: Handoff | undefined;
    /** What the run answers when the work cannot go on from here. */
    let stay: BuilderTurnRun;
    if (result.ok && result.stopReason === 'yielded') {
      const why = yielded ?? { why: 'allowance' as const };
      if (why.why === 'allowance') return { result: { ok: true, text: join(), stopReason: 'end' }, ended: 'allowance', segments };
      if (why.why === 'cut') {
        handoff = { cause: 'cut', lastError: cutWords(why.truncated, current.tools), said: join() };
        stay = { result: { ok: true, text: join(), stopReason: 'max_tokens' }, ended: 'final', segments };
      } else {
        handoff = { cause: 'budget', lastError: '', said: join() };
        stay = { result: { ok: true, text: join(), stopReason: 'end' }, ended: 'allowance', segments };
      }
    } else if (result.ok && result.truncated !== undefined) {
      // The loop ended on the cut: a call was cut, or the reply stopped at the context window.
      stay = { result: whole(result), ended: 'final', segments };
      if (result.truncated.kind === 'context') {
        const limit: LimitHit = { kind: 'context' };
        options.onLimit?.(limit, estimateTokens(lastRequestChars + lastReplyChars, options.numbers().charsPerToken), lastRequestChars + lastReplyChars);
        handoff = { cause: 'overflow', lastError: limitWords(limit, 'reply'), said: join() };
      } else {
        handoff = { cause: 'cut', lastError: cutWords(result.truncated, current.tools), said: join() };
      }
    } else if (!result.ok && result.limit !== undefined) {
      stay = { result, ended: 'final', segments };
      options.onLimit?.(result.limit, estimateTokens(lastRequestChars, options.numbers().charsPerToken), lastRequestChars);
      if (result.limit.kind === 'output' && roundTripsOk === 0) {
        // The reply size asked for was refused before anything was answered: the SAME request,
        // under the lowered cap — nothing happened that a note would have to carry.
        if (!allowance.canBegin()) return stay;
        continue;
      }
      handoff = { cause: 'overflow', lastError: limitWords(result.limit, 'request'), said: join() };
    } else {
      return { result: whole(result as AgentTurnResult), ended: 'final', segments };
    }

    // Nothing to go on with: a cut or a refusal stays what it was, and a budget handoff that
    // cannot be made is the host's stop.
    if (options.next === undefined || !allowance.canBegin()) return stay;
    const following = await options.next(handoff);
    if (following === undefined || signal.aborted) return stay;
    segment = following;
  }
}

/**
 * The most round trips ONE segment of a turn that is not the builder's own (a lane's tool set) may
 * make: the tool loop's own backstop, so such a turn ends as it always did.
 */
export const LANE_SEGMENT_ROUND_TRIPS = DEFAULT_MAX_ITERATIONS;
