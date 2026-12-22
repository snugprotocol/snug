// workspaceText.ts — the app workspace IN TEXT, for a brain that cannot call tools
// (TASK-20261221-proven-updates AC20; ADR-0066: the in-browser model, a host's own brain).
//
// A tooled brain works on a large app through its map with `app_read` / `app_search`
// (`workspaceTools.ts`). A tool-free brain gets the same reach in words: its per-turn block
// carries the app's MAP and a small read-request grammar (the `app-workspace-text` prompt); it
// answers with ONE fenced block of requests; the host answers each with a bounded window of the
// turn's DRAFT and REBUILDS the call — the request, the map, the windows so far; and when the
// model has what it needs it answers in the turn's Reply frame with edit blocks, which the
// builder applies to the full draft. This module is the pure half of that:
//
//   parseReadRequests     the reply's read block → at most three requests, strictly
//   isPromptExample       whether those requests are the prompt's own example, sent back
//   withoutReadRequests   the reply with what its read block ASKS set aside — a request is never
//                         a change — and `holdsPage`, asked of what is left beside the block
//   answerReadRequests    each request → the read tool's own text, inside the room it is given
//   renderTextWorkspaceBlock / textWorkspaceRungs
//                         the block, and the rungs the seat's ladder gains below "whole"
//                         (`fitHostTurn`): the map, then the map with docs shed, then schema too
//
// C1 / C5. The read block is UNTRUSTED MODEL OUTPUT. It is read as three line forms and nothing
// else; at most `READ_REQUESTS_MAX` lines are taken; a name, a line range or a literal search text
// is all a line can carry; and each reaches `readApp` / `searchApp` over the html this module was
// handed — the turn's draft — and nothing else: no app id, no path, no pattern language, no
// connection, no app data. Every answer is bounded (`readWindow`'s caps, and the room). Nothing
// here makes a request, reads a store or writes a log.

import type { AppContextSource } from './appContext.js';
import { buildAppMap, indexLines, renderAppMap, type AppMap } from './appMap.js';
import type { HostTurnRung } from './promptBudget.js';
import { READ_REQUESTS_MAX, READ_REQUEST_FENCE, WORKSPACE_CAPS, fillWorkspacePrompt, readApp, searchApp } from './workspaceTools.js';

/** The text workspace's own fixed numbers, each with its reason (AC19: no number without one). */
export const TEXT_WORKSPACE = {
  /**
   * AC20: the most model calls ONE user act may make on a brain without tools, the repair call
   * included. A cap INSIDE the act's one pool (`ACT_PINS`): every call draws a segment from it.
   */
  actCalls: 4,
  /**
   * Rounds of read requests the host answers in one act. With the call that makes the change and
   * the act's one extra call (`ACT_ALLOWANCE.toolFreeExtraCalls` — a refused frame OR a held
   * draft) that is the four: read, read, change, repair.
   */
  readRounds: 2,
  /** The map's share of the room a call has for its map and its windows, in per cent: the map locates, the windows show. */
  mapSharePct: 40,
  /** The smallest window worth a round (`WORKSPACE_CAPS.minResultChars`): a call is sent only with room for one. */
  windowChars: WORKSPACE_CAPS.minResultChars,
  /**
   * Kept back when a round's answers are sized, in the seat's unit: the next call's frame carries
   * a new token (a few characters longer when one had to be minted again) and its block gains the
   * lead-in and tags around the first windows.
   */
  slackUnits: 256,
  /**
   * A repair note's share of what the seat has left beside the system layers, in per cent: the
   * note carries the request, the plan, the ledger and the windows read, and the block beside it
   * still needs its map and a window.
   */
  noteSharePct: 40,
  /** The longest request line kept: a name or a search text, never a block of code (`WORKSPACE_CAPS.patternChars`). */
  requestChars: WORKSPACE_CAPS.patternChars,
} as const;

/**
 * How many more rounds of read requests the host will answer AFTER call number `call` of the act
 * (1-based), given the rounds already answered — the number the prompt states. A round needs a
 * call to carry its answers, so the last call of the act is told 0.
 */
export function roundsLeftFor(call: number, roundsUsed: number): number {
  return Math.max(0, Math.min(TEXT_WORKSPACE.readRounds - roundsUsed, TEXT_WORKSPACE.actCalls - call));
}

// ── The read-request grammar ─────────────────────────────────────────────────────────────────

/** One line of a read block. `refused` is a line that is none of the three forms: answered by name, never run. */
export type ReadRequestLine =
  | { kind: 'read'; name: string }
  | { kind: 'lines'; startLine: number; endLine: number }
  | { kind: 'search'; text: string }
  | { kind: 'refused'; line: string; why: string };

export interface ReadRequests {
  /** The first `READ_REQUESTS_MAX` lines of the block, in order. */
  lines: ReadRequestLine[];
  /** Lines past the limit: counted, never read. */
  dropped: number;
}

const FENCE_OPEN = new RegExp(`^[ \\t]*(\`{3,})[ \\t]*${READ_REQUEST_FENCE}[ \\t]*$`, 'i');
const LINE_RANGE = /^L?(\d{1,9})\s*[-–—]\s*L?(\d{1,9})$/i;
const NOT_A_REQUEST = 'each line is `read <name>`, `read <first>-<last>` or `search <text>`';

const clamp = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max)}…`);

function requestOf(line: string): ReadRequestLine {
  const refused = (why: string): ReadRequestLine => ({ kind: 'refused', line: clamp(line, TEXT_WORKSPACE.requestChars), why });
  // The verb, white space, then the rest of the line — whose own edges are not part of it.
  const parts = /^(read|search)[ \t]+(\S.*)$/i.exec(line);
  if (parts === null) return refused(NOT_A_REQUEST);
  const rest = parts[2]!.trim();
  if (rest.length > TEXT_WORKSPACE.requestChars) return refused(`a request is at most ${TEXT_WORKSPACE.requestChars} characters — a name, a line range or a short text to find`);
  if (parts[1]!.toLowerCase() === 'search') return { kind: 'search', text: rest };
  const range = LINE_RANGE.exec(rest);
  return range !== null ? { kind: 'lines', startLine: Number(range[1]), endLine: Number(range[2]) } : { kind: 'read', name: rest };
}

/**
 * The read requests of a reply: the lines of its FIRST fenced block labelled `snug-read`, or
 * `undefined` when it has none (or an empty one) — the reply is then read as an answer or a change.
 *
 * Strict where it decides what runs: a line is one of three forms or it is refused by name, and
 * no more than `READ_REQUESTS_MAX` lines are taken. Forgiving only in spelling a model plausibly
 * varies and that can name nothing else: the case of the label and the two verbs, CRLF, white
 * space at a line's edges and around a range's dash, the map's own `L40–L310`, and a block the
 * reply ended without closing (a reply the output limit cut is never answered at all — the
 * builder's rule, not this parser's). A search text is ONE line, its edges trimmed and its inside
 * kept; text spread over two lines is two lines, and the second is refused. Only a line that is
 * nothing but a fence closes the block, so a search text may hold one.
 */
export function parseReadRequests(reply: string): ReadRequests | undefined {
  const block = readBlockOf(reply);
  if (block === undefined) return undefined;
  return { lines: block.asked.slice(0, READ_REQUESTS_MAX).map(({ line }) => requestOf(line)), dropped: Math.max(0, block.asked.length - READ_REQUESTS_MAX) };
}

/** A reply's read block, where it stands in the reply. */
interface ReadBlock {
  /** Every line of the reply. */
  text: string[];
  /** The line its fence opens on, and the line that closes it — the number of lines, when the reply ended first. */
  open: number;
  close: number;
  /** The lines between the two that hold anything, edges trimmed, each with its place. */
  asked: { at: number; line: string }[];
}

/** The ONE reading of where a reply's read block is — its FIRST fenced block labelled for reads — or `undefined` when it has none, or an empty one. */
function readBlockOf(reply: string): ReadBlock | undefined {
  const text = reply.split(/\r?\n/);
  const open = text.findIndex((line) => FENCE_OPEN.test(line));
  if (open === -1) return undefined;
  const ticks = FENCE_OPEN.exec(text[open]!)![1]!.length;
  const closes = new RegExp(`^[ \\t]*\`{${ticks},}[ \\t]*$`);
  const asked: ReadBlock['asked'] = [];
  let close = open + 1;
  for (; close < text.length && !closes.test(text[close]!); close++) {
    const line = text[close]!.trim();
    if (line !== '') asked.push({ at: close, line });
  }
  return asked.length === 0 ? undefined : { text, open, close, asked };
}

/**
 * A READ BLOCK'S OWN REQUESTS ARE NEVER A CHANGE (slice 12 fix 2, ruling 2). A request names text
 * of the app, and that text can look like a change sent outside the turn's frame: `search
 * <!DOCTYPE html>` and `search </html>` are two requests, not a page. So before a reply is asked
 * whether it sent code outside the frame, what its read block ASKS is set aside: the two fence
 * lines and every line between them that is a request — the lines past the limit too, which are
 * counted and never read. The reply's other lines come back, in order (joined by `\n`).
 *
 * A line between the fences that is NO request — one the parser refuses by name — is not the
 * block's to ask, and stays: a change a model wrote inside the read fence is read, and counted,
 * like the same lines beside it. A reply with no read block is returned as it is.
 *
 * The block is found by the parser's own reading (`readBlockOf`), and a line is a request by the
 * parser's own rule (`requestOf`): the two cannot disagree about what was asked. This only ever
 * REMOVES lines from what is asked a question; nothing is run and nothing is applied from it.
 */
export function withoutReadRequests(reply: string): string {
  const block = readBlockOf(reply);
  if (block === undefined) return reply;
  const requests = new Set(block.asked.filter(({ line }) => requestOf(line).kind !== 'refused').map(({ at }) => at));
  return block.text.filter((_line, at) => at !== block.open && at !== block.close && !requests.has(at)).join('\n');
}

// A doctype, what follows the `>` that ends it, a closing `</html>` — each found by a pattern that
// reads forward once (the reply is model output of any size: nothing here can be made to backtrack
// over it, and no stretch of it is read twice).
const DOCTYPE = /<!doctype\s+html/gi;
const HTML_CLOSE = /<\/html\s*>/gi;
/** Straight after a doctype: white space, then the opening of a tag or of a comment. */
const MARKUP_NEXT = /\s*<(?:[a-z]|!--)/iy;

/**
 * Whether `text` holds a PAGE, and not only the words that name one: a doctype with MARKUP
 * STRAIGHT AFTER IT — white space aside, the opening of a tag or of a comment — and a `</html>`
 * further on. "The file opens with <!DOCTYPE html> and closes with </html>", and "…a <head>, a
 * <body> and </html>", name the parts of a page: after their doctype come the writer's own words.
 * A page a model sends puts its first tag there.
 *
 * Asked of what stands BESIDE a read block (slice 12 fix 2, ruling 2): a model that asks to read
 * and says a word about the file has not sent a change. Every doctype of the text is looked at, so
 * a mention before or after a real page does not hide it. A reply WITHOUT a read block is not
 * asked this: it is counted as it always was (`extractAppChange`'s `unframed`).
 */
export function holdsPage(text: string): boolean {
  // Where the text's last `</html>` opens: a page stands before it.
  let closes = -1;
  HTML_CLOSE.lastIndex = 0;
  for (let close = HTML_CLOSE.exec(text); close !== null; close = HTML_CLOSE.exec(text)) closes = close.index;
  if (closes === -1) return false;
  // Each doctype before it, in turn: the `>` that ends the doctype, then what follows. (`ends` is
  // kept from one doctype to the next: with no `>` between two of them they end at the same one.)
  let ends = -1;
  DOCTYPE.lastIndex = 0;
  for (let doctype = DOCTYPE.exec(text); doctype !== null && doctype.index < closes; doctype = DOCTYPE.exec(text)) {
    const named = doctype.index + doctype[0].length;
    if (ends >= named) continue; // ended where the one before it was — and no markup followed that
    ends = text.indexOf('>', named); // (there is one: the close's own, at the latest)
    if (ends > closes) return false; // no doctype from here on is ended before the close
    // (Markup found here stands before the close: only white space was passed to reach it, and the close's own `</` is none.)
    MARKUP_NEXT.lastIndex = ends + 1;
    if (MARKUP_NEXT.test(text)) return true;
  }
  return false;
}

/** Two lines of a read block ask for the same thing. (A refused line asks for nothing: it is never the same request as another.) */
function sameRequest(a: ReadRequestLine, b: ReadRequestLine): boolean {
  switch (a.kind) {
    case 'read':
      return b.kind === 'read' && b.name === a.name;
    case 'lines':
      return b.kind === 'lines' && b.startLine === a.startLine && b.endLine === a.endLine;
    case 'search':
      return b.kind === 'search' && b.text === a.text;
    case 'refused':
      return false;
  }
}

/**
 * A PARROTED EXAMPLE IS NOT A REQUEST (slice 12 fix 1, ruling 3). The prompt that teaches the
 * grammar shows ONE example block, and a small model sends it back as readily as a request of its
 * own. Whether a parsed block is that example is asked here, of the REQUESTS: they are compared
 * with what this module's own parser reads in the rendered prompt — so the example and this check
 * cannot drift — and never by their bytes: the same three in a spelling the parser forgives are
 * the same three. A block that differs in any line — another name, a request fewer, a fourth
 * line — is a request like any other.
 *
 * `parseReadRequests` does not ask: to the GRAMMAR the example is three well-formed requests, and
 * its test reads it from the prompt. The BUILDER asks, of the block it is about to answer: a block
 * that is the example is not answered — it shows no window and spends no round, as a parroted
 * frame is never installed. It is not the turn's answer either (slice 12 fix 2, ruling 1): the
 * model is still asking, and is told what the block was in the act's one extra call.
 */
export function isPromptExample(requests: ReadRequests): boolean {
  // With nothing in its slots the prompt holds one block labelled for reads: its example.
  const example = parseReadRequests(fillWorkspacePrompt('app-workspace-text', { appMap: '', reads: '', roundsLeft: 0 }));
  return (
    example !== undefined &&
    requests.dropped === example.dropped &&
    requests.lines.length === example.lines.length &&
    requests.lines.every((line, index) => sameRequest(line, example.lines[index]!))
  );
}

// ── Answering ────────────────────────────────────────────────────────────────────────────────

export interface ReadRoom {
  /** What this round's answers may measure together, in the seat's unit. */
  units: number;
  /** The seat's measure of a text. */
  unitsOf: (text: string) => number;
  /** The map of `html`, when the caller has one: without it each read maps the file again. */
  map?: AppMap;
}

export interface ReadAnswers {
  /** One answer per line taken, in order — a window, a list of places, or a refusal (`Error: …`) — and one sentence for lines past the limit. */
  answers: string[];
  /** The READS that showed code, as the read tool's input: what a later note cuts again from the draft. */
  reads: ({ name: string } | { startLine: number; endLine: number })[];
  /** A search was among them (for the activity label). */
  searched: boolean;
}

const NO_ROOM = 'Error: there is no room left in this turn to show this — make the change with what you were shown.';

/**
 * The answers to one round of read requests, cut from `html` — the turn's draft. Each is the text
 * the read or search TOOL would give for the same input (`readApp`, `searchApp`), so a window
 * reads the same to every brain. The round's room is shared equally between the requests that
 * show code; an answer is never larger than its share on the seat's own measure, and a share too
 * small for the smallest window is answered with a sentence instead of a sliver.
 */
export function answerReadRequests(html: string, requests: ReadRequests, room: ReadRoom): ReadAnswers {
  const reads: ReadAnswers['reads'] = [];
  const told = requests.lines.map((line) => (line.kind === 'refused' ? `Error: “${line.line}” is not a request this turn can answer — ${line.why}.` : undefined));
  const over = requests.dropped > 0 ? `Error: only the first ${READ_REQUESTS_MAX} requests of a round are answered — ${requests.dropped} more ${requests.dropped === 1 ? 'was' : 'were'} not read.` : undefined;
  let left = room.units - [...told, over].reduce((sum, text) => sum + (text !== undefined ? room.unitsOf(text) + 2 : 0), 0);
  let waiting = requests.lines.filter((line) => line.kind !== 'refused').length;
  const options = room.map !== undefined ? { map: room.map } : {};

  // The room is in the seat's unit and the tools' caps are in characters: how many characters one
  // unit holds is read off the seat itself (one for a byte ruler over plain text, about three for
  // a token count).
  const PROBE = 300;
  const charsPerUnit = PROBE / Math.max(1, room.unitsOf('x'.repeat(PROBE)));

  const answers = requests.lines.map((line, index) => {
    if (line.kind === 'refused') return told[index]!;
    // An equal share of what is left; when that is too small for the smallest window, all of it —
    // the requests are answered in order, as many as there is room for.
    const equal = Math.floor(left / waiting);
    waiting -= 1;
    const share = Math.floor(equal * charsPerUnit) >= TEXT_WORKSPACE.windowChars ? equal : left;
    let cap = Math.floor(share * charsPerUnit);
    if (cap < TEXT_WORKSPACE.windowChars) return NO_ROOM;
    const ask = (maxResultChars: number): string =>
      line.kind === 'search'
        ? searchApp(html, { pattern: line.text }, { ...options, maxResultChars: Math.min(maxResultChars, WORKSPACE_CAPS.searchChars) })
        : readApp(html, line.kind === 'read' ? { name: line.name } : { startLine: line.startLine, endLine: line.endLine }, { ...options, maxResultChars: Math.min(maxResultChars, WORKSPACE_CAPS.readChars) });
    // Text that weighs more than plain text on the seat (three bytes a character, say) is asked
    // for again, smaller in proportion.
    let answer = ask(cap);
    for (let tries = 0; tries < 4 && room.unitsOf(answer) > share && cap > TEXT_WORKSPACE.windowChars; tries++) {
      cap = Math.max(TEXT_WORKSPACE.windowChars, Math.floor((cap * share) / room.unitsOf(answer)) - 8);
      answer = ask(cap);
    }
    if (room.unitsOf(answer) > share) return NO_ROOM;
    left -= room.unitsOf(answer) + 2;
    if (line.kind === 'search') return answer;
    if (!/^Error\b/.test(answer)) reads.push(line.kind === 'read' ? { name: line.name } : { startLine: line.startLine, endLine: line.endLine });
    return answer;
  });
  return { answers: over !== undefined ? [...answers, over] : answers, reads, searched: requests.lines.some((line) => line.kind === 'search') };
}

// ── The block, and the ladder's rungs ────────────────────────────────────────────────────────

const formatCount = (n: number): string => n.toLocaleString('en-US');
const codeHeading = (app: Pick<AppContextSource, 'version'>, draft: boolean | undefined): string =>
  draft === true ? '### Current app code (this turn’s draft — not installed yet)' : `### Current app code (v${app.version})`;

/**
 * The app block of a TEXT-workspace call: the same head, heading and size line as the tooled
 * workspace block (`renderAppWorkspaceBlock`), around the `app-workspace-text` prompt — the map,
 * the read-request grammar, the windows asked for so far (`reads`; `''` shows no block) and the
 * rounds left. Nothing of the file's own text is here but what the model asked to see.
 */
export function renderTextWorkspaceBlock(
  app: Pick<AppContextSource, 'head' | 'version'>,
  html: string,
  mapText: string,
  reads: string,
  roundsLeft: number,
  options: { draft?: boolean } = {},
): string {
  return [
    app.head,
    codeHeading(app, options.draft),
    `The file is ${formatCount(indexLines(html).lines)} lines, ${formatCount(html.length)} characters. It is not shown whole; its map is below.`,
    fillWorkspacePrompt('app-workspace-text', { appMap: mapText, reads, roundsLeft }).trim(),
  ].join('\n\n');
}

// The two read-only sections of the head, as `buildAppTurnContext` writes them (pinned through the
// real context in `workspaceText.test.ts`, so a heading that moves there fails here).
const SCHEMA_HEADING = '### Registered data schema';
const DOCS_HEADING = '### App knowledge docs';
const NOT_SHOWN = '(not shown in this turn — there is no room for it beside the app’s map)';

/** The head from `heading` to the next section (or its end) replaced by the heading and one line saying it is not shown. */
function shedSection(head: string, heading: string, until?: string): string {
  const at = head.indexOf(`\n\n${heading}\n\n`);
  if (at === -1) return head;
  const next = until !== undefined ? head.indexOf(`\n\n${until}\n\n`, at + heading.length) : -1;
  return `${head.slice(0, at)}\n\n${heading}\n\n${NOT_SHOWN}${next === -1 ? '' : head.slice(next)}`;
}

/**
 * The block's head with its read-only sections shed — the docs, or the docs and the schema —
 * each replaced by one line that says it is not shown (addendum review, *S12*: under a small seat
 * docs and schema go before the turn is refused). The app's identity always stays. Shedding only
 * ever removes context a model reads; the code is not in the head.
 */
export function shedHead(head: string, what: 'docs' | 'docs-and-schema'): string {
  const withoutDocs = shedSection(head, DOCS_HEADING);
  return what === 'docs' ? withoutDocs : shedSection(withoutDocs, SCHEMA_HEADING, DOCS_HEADING);
}

/** A map one character long: what a block weighs without its map is its measure less this. */
const MAP_SLOT = '·';

export interface TextWorkspaceView {
  app: Pick<AppContextSource, 'head' | 'version'>;
  /** The turn's draft: the map is drawn from it, and its size is stated. */
  html: string;
  draft: boolean;
  /** Every answer so far, joined; `''` on a call that carries none. */
  reads: string;
  roundsLeft: number;
  /** The most characters the map may take, whatever the room (`budget.mapChars`). */
  mapChars: number;
  /** The whole system text around a block: the layers, the block, the turn's Reply frame. */
  frame: (context: string) => string;
}

/**
 * The rungs the seat's ladder gains below "the app whole" (AC20), in order: the map in text under
 * the full head; under the head with its docs shed; under the head with docs and schema shed.
 * (A head with nothing to shed adds no rung.) Each builds its system text for the room `left`
 * reports: everything the block holds but its map must fit — with, while a round is left and no
 * window has been shown yet, room for ONE window set aside — and the map then takes its share of
 * what remains, the smallest rendering when its share is too small for more. `undefined` when
 * even that cannot fit: the next rung, and after the last, the named refusal with no call.
 */
export function textWorkspaceRungs(view: TextWorkspaceView): HostTurnRung['system'][] {
  let map: AppMap | undefined;
  const heads = [view.app.head, shedHead(view.app.head, 'docs'), shedHead(view.app.head, 'docs-and-schema')].filter((head, index, all) => all.indexOf(head) === index);
  return heads.map((head) => (left) => {
    const app = { head, version: view.app.version };
    const system = (mapText: string, reads: string): string => view.frame(renderTextWorkspaceBlock(app, view.html, mapText, reads, view.roundsLeft, { draft: view.draft }));
    // What the windows need: the ones already shown; else, while a round is left, room for one.
    const windows = view.reads !== '' ? view.reads : view.roundsLeft > 0 ? 'x'.repeat(TEXT_WORKSPACE.windowChars) : '';
    const free = left(system(MAP_SLOT, windows));
    if (free < 0) return undefined;
    map ??= buildAppMap(view.html);
    const drawn = map;
    /** The largest rendering that weighs at most `units` more than the one-character map. */
    const mapWithin = (units: number): string => {
      let chars = Math.min(view.mapChars, Math.floor(units) + MAP_SLOT.length);
      for (let tries = 0; tries < 6 && chars > 0; tries++) {
        const text = renderAppMap(drawn, chars);
        if (text === '') return '';
        const used = free - left(system(text, windows));
        if (used <= units) return text;
        chars = Math.min(chars - 1, Math.floor((chars * units) / used));
      }
      return '';
    };
    const share = Math.floor((free * TEXT_WORKSPACE.mapSharePct) / 100);
    const mapText = mapWithin(share) || mapWithin(free);
    return mapText === '' ? undefined : system(mapText, view.reads);
  });
}
