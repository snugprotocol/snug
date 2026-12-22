// workspaceTools.ts — the app WORKSPACE's two read-only tools (TASK-20261221-proven-updates
// AC14, AC15): `app_read` and `app_search`, how a brain sees an app too large to send whole. The
// map (`appMap.ts`) says what is in the file and where; these return the part a change needs.
//
//   ONE SOURCE, AND IT IS HANDED IN. The tools are built from a single getter — the turn's
//   draft of the sink-pinned app — and from nothing else: no database, no sink, no app id in
//   their input, no import that could reach one (C1; a test pins the import list). Whatever a
//   model sends, the only text that can come back is this app's own code.
//
//   RAW TEXT UNDER ONE HEADER LINE. A read is the file's own characters — no line numbers, no
//   prefixes — so what the model copies into an edit's `oldString` is what the edit engine
//   will find. Every result is capped and says where it continues; a line too long for one
//   result comes back in character windows, cut on code points, never inside one.
//
//   EMBEDDED DATA IS ELIDED. A `data:` URI, a base64 run or a long JSON literal is replaced in
//   a read by a short marker in ⟦double brackets⟧ and is not shown by a search: 200 KB of image
//   must not be what a read of the header markup returns. Read by its map name, a span comes
//   back raw — nothing in the file is unreachable.
//
//   SEARCH IS LITERAL. The pattern is found with `indexOf` and nothing else: no model-supplied
//   text is ever compiled as a regular expression, which would run unbounded on the host page.
//
//   A BAD INPUT IS A NAMED REFUSAL. A negative line, a fraction, a range past the file, a name
//   the map does not hold: each is an `Error: …` sentence the model can act on, never a throw.
//
// Slice 11 wires the tools into the builder's workspace mode; the tool-free text workspace
// (slice 12) reaches the same reader and search through `readApp` / `searchApp`, and hands
// their answers back to the brain inside a store template (`fillWorkspacePrompt`, at the end).

import type { AgentTool } from '@snugprotocol/adapters';
import { getToolPrompt } from '@snugprotocol/knowledge';

import { buildAppMap, findInMap, indexLines, lineAt, lineEnd, mapNames, snapBack, snapForward, type AppMap, type LineIndex } from './appMap.js';

/** Named here like the other playground tools — they have no server twin and no prompt placeholder. */
export const APP_READ_TOOL_NAME = 'app_read';
export const APP_SEARCH_TOOL_NAME = 'app_search';

/** The read-request grammar's two literals (tool-free brains; `app-workspace-text.md` is filled from them). */
export const READ_REQUEST_FENCE = 'snug-read';
export const READ_REQUESTS_MAX = 3;

/** Every fixed number of the workspace tools, with its reason (AC19 folds these into the budget table). */
export const WORKSPACE_CAPS = {
  /** One read: about 3,000 tokens — a few hundred lines, several components. */
  readChars: 12_000,
  /** One search: about 2,000 tokens — a search locates, a read shows. */
  searchChars: 8_000,
  /** Places shown by default, and the most a call may ask for. */
  searchHits: 20,
  searchHitsMax: 50,
  /** Lines around each place by default, and the most a call may ask for. */
  contextLines: 2,
  contextLinesMax: 5,
  /** A search pattern is a name or a label, not a block of code. */
  patternChars: 200,
  /** A matched line longer than this is shown as this many characters around the match. */
  searchLineChars: 400,
  /** Counting stops here: past it the answer is "narrow the search" whatever the number. */
  matchCount: 10_000,
  /** The smallest result cap a caller may set: below it a header and a marker leave no room for code. */
  minResultChars: 600,
  /** Kept back from a result's cap for its header line and its continuation marker. */
  overheadChars: 360,
} as const;

// ── The prepared file ────────────────────────────────────────────────────────────────────────

/** Embedded data by offset, with the marker a read shows in its place. */
interface DataSpan {
  start: number;
  end: number;
  marker: string;
}

interface AppFile {
  html: string;
  index: LineIndex;
  map: AppMap;
  spans: DataSpan[];
  /** `html` lowered at the same length, and how — made on the first case-blind search. */
  lowered?: { text: string; lower: (text: string) => string };
}

function prepare(html: string, map: AppMap = buildAppMap(html)): AppFile {
  const index = indexLines(html);
  const spans = map.opaque.map((data): DataSpan => {
    const lineStart = index.starts[data.startLine - 1] ?? html.length;
    const start = lineStart + (data.startChar ?? 1) - 1;
    return { start, end: start + data.chars, marker: `⟦${data.name} · ${data.chars} characters of ${data.label} not shown⟧` };
  });
  return { html, index, map, spans };
}

/** The first span that ends after `offset`. */
function firstSpanAfter(spans: readonly DataSpan[], offset: number): number {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((spans[mid] as DataSpan).end <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** `html[from, to)` as a read shows it: each data span that STARTS inside it replaced by its marker. */
function shown(file: AppFile, from: number, to: number, rawAt?: number): string {
  let out = '';
  let at = from;
  for (let k = firstSpanAfter(file.spans, from); k < file.spans.length; k++) {
    const data = file.spans[k] as DataSpan;
    if (data.start >= to) break;
    if (data.start < from || data.start === rawAt) continue;
    out += file.html.slice(at, data.start) + data.marker;
    at = Math.min(data.end, to);
  }
  return out + file.html.slice(at, to);
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────

/**
 * What to read: a `name` from the map, or lines. `startChar` starts inside `startLine`;
 * `endChar` ends inside `endLine` (which is `startLine` when no end line is given). Lines and
 * characters are 1-based and inclusive. With no end, a read runs on to its cap.
 */
export interface ReadRequest {
  name?: string;
  startLine?: number;
  endLine?: number;
  startChar?: number;
  endChar?: number;
}

export interface ReadWindow {
  ok: true;
  /** The text as shown: the file's own characters, embedded data elided. */
  text: string;
  /** The offsets of the file this window covers, `[from, to)`. */
  from: number;
  to: number;
  /** The lines the window touches. */
  startLine: number;
  endLine: number;
  /** Set when the window starts after its first line's start: the 1-based character it starts at. */
  startChar?: number;
  /** Set when the window ends before its last line's end: the 1-based character it ends at. */
  endChar?: number;
  /** The length of the window's last line, when the window ends inside it. */
  lineChars?: number;
  totalLines: number;
  /** The map name the request was resolved from. */
  name?: string;
  /** The rest of the SAME request, when this window was cut at the cap. */
  next?: ReadRequest;
}

export interface ReadRefusal {
  ok: false;
  /** One sentence for the model, starting `Error: `. */
  message: string;
}

const refuse = (message: string): ReadRefusal => ({ ok: false, message: `Error: ${message}` });
const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Text a model sent, safe to say back: clamped, quoted, with nothing that breaks a line. */
function quote(text: string, max = 60): string {
  return JSON.stringify(text.length <= max ? text : `${text.slice(0, snapBack(text, max))}…`);
}

function unknownName(map: AppMap, name: string): ReadRefusal {
  const all = mapNames(map);
  let listed = '';
  let count = 0;
  for (const known of all) {
    if (listed.length + known.length > 600) break;
    listed += `${count === 0 ? '' : ', '}${known}`;
    count += 1;
  }
  const more = all.length > count ? ` (and ${all.length - count} more)` : '';
  return refuse(`no section or declaration named ${quote(name)} in this app's map. Names in the map: ${listed}${more}.`);
}

function readFile(file: AppFile, request: ReadRequest, maxChars: number): ReadWindow | ReadRefusal {
  const { html, index } = file;
  const total = index.lines;
  let { startLine, endLine, startChar, endChar } = request;
  let name: string | undefined;
  /** A data span asked for by name is shown, not elided. */
  let rawAt: number | undefined;

  if (request.name !== undefined && request.name !== '') {
    if (typeof request.name !== 'string') return refuse('"name" must be text: a name exactly as the app map shows it.');
    if (startLine !== undefined || endLine !== undefined || startChar !== undefined || endChar !== undefined) {
      return refuse('give either "name" or lines, not both.');
    }
    const found = findInMap(file.map, request.name);
    if (found === undefined) return unknownName(file.map, request.name);
    ({ startLine, endLine, startChar, endChar } = found);
    name = found.name;
    if (file.map.opaque.some((data) => data === found)) rawAt = (index.starts[found.startLine - 1] ?? 0) + (found.startChar ?? 1) - 1;
  }

  if (startLine === undefined) return refuse('give "name" or "startLine": a name from the app map, or the first line to read.');
  if (!isWhole(startLine)) return refuse(`"startLine" must be a whole number from 1 to ${total}.`);
  if (startLine > total) return refuse(`the file has ${plural(total, 'line')} — there is no line ${startLine}.`);
  if (endLine !== undefined && !isWhole(endLine)) return refuse('"endLine" must be a whole number of 1 or more.');
  if (startChar !== undefined && !isWhole(startChar)) return refuse('"startChar" must be a whole number of 1 or more.');
  if (endChar !== undefined && !isWhole(endChar)) return refuse('"endChar" must be a whole number of 1 or more.');
  if (endLine === undefined && endChar !== undefined) endLine = startLine;
  if (endLine !== undefined && endLine < startLine) return refuse('"endLine" must not be before "startLine".');
  const lastLine = Math.min(endLine ?? total, total);

  const lineStart = index.starts[startLine - 1] as number;
  const lineChars = lineEnd(html, index, startLine) - lineStart;
  if (startChar !== undefined && startChar > Math.max(1, lineChars)) {
    return refuse(`line ${startLine} has ${plural(lineChars, 'character')} — there is no character ${startChar}.`);
  }
  if (endChar !== undefined && lastLine === startLine && endChar < (startChar ?? 1)) return refuse('"endChar" must not be before "startChar".');

  const from = snapBack(html, lineStart + (startChar ?? 1) - 1);
  const lastEnd = lineEnd(html, index, lastLine);
  const to = Math.max(from, endChar === undefined ? lastEnd : snapForward(html, Math.min(lastEnd, (index.starts[lastLine - 1] as number) + endChar)));

  // Where the cap falls, counting a data span as its marker.
  const budget = Math.max(200, Math.floor(maxChars));
  let used = 0;
  let at = from;
  let stop = to;
  let cut = false;
  for (let k = firstSpanAfter(file.spans, from); k < file.spans.length && !cut; k++) {
    const data = file.spans[k] as DataSpan;
    if (data.start >= to) break;
    if (data.start < from || data.start === rawAt) continue;
    if (used + (data.start - at) > budget) {
      stop = at + (budget - used);
      cut = true;
    } else if (used + (data.start - at) + data.marker.length > budget && data.start > from) {
      stop = data.start;
      cut = true;
    } else {
      used += data.start - at + data.marker.length;
      at = Math.min(data.end, to);
    }
  }
  if (!cut && used + (to - at) > budget) {
    stop = at + (budget - used);
    cut = true;
  }

  let next: ReadRequest | undefined;
  let textEnd = to;
  if (cut) {
    // Whole lines when at least one fits; otherwise this line is longer than a result, and the
    // window ends inside it, on a code point.
    let line = lineAt(index, stop);
    const startOfLine = index.starts[line - 1] as number;
    if (startOfLine > from) stop = startOfLine;
    else {
      stop = Math.max(from + 1, snapBack(html, stop));
      if (stop >= lineEnd(html, index, line) && line < total) {
        line += 1;
        stop = index.starts[line - 1] as number;
      }
    }
    if (stop >= to) cut = false;
    else {
      const atLineStart = stop === index.starts[line - 1];
      textEnd = atLineStart ? lineEnd(html, index, line - 1) : stop;
      const rest = endLine === undefined ? {} : { endLine: lastLine, ...(endChar !== undefined ? { endChar } : {}) };
      next = atLineStart ? { startLine: line, ...rest } : { startLine: line, startChar: stop - (index.starts[line - 1] as number) + 1, ...rest };
    }
  }

  const shownLast = lineAt(index, textEnd);
  const shownLastStart = index.starts[shownLast - 1] as number;
  const shownLastEnd = lineEnd(html, index, shownLast);
  return {
    ok: true,
    text: shown(file, from, textEnd, rawAt),
    from,
    to: textEnd,
    startLine,
    endLine: shownLast,
    ...(from > lineStart ? { startChar: from - lineStart + 1 } : {}),
    ...(textEnd < shownLastEnd ? { endChar: textEnd - shownLastStart, lineChars: shownLastEnd - shownLastStart } : {}),
    totalLines: total,
    ...(name !== undefined ? { name } : {}),
    ...(next !== undefined ? { next } : {}),
  };
}

/**
 * One window of the file: the request's text as far as `maxChars` allows, with the rest of the
 * request in `next`. Shared by the tools and the text workspace. Pass `map` to reuse one
 * already built for this exact html.
 */
export function readWindow(html: string, request: ReadRequest, options: { maxChars?: number; map?: AppMap } = {}): ReadWindow | ReadRefusal {
  if (typeof html !== 'string' || html === '') return refuse(NO_FILE);
  return readFile(prepare(html, options.map), request, options.maxChars ?? WORKSPACE_CAPS.readChars - WORKSPACE_CAPS.overheadChars);
}

/** A window as a tool result: ONE header line, the text, and — when it was cut — where it continues. */
function formatRead(file: AppFile, window: ReadWindow): string {
  const { startLine, endLine, totalLines } = window;
  const partial = window.startChar !== undefined || window.endChar !== undefined;
  let where: string;
  if (startLine === endLine && partial) {
    const lineStart = file.index.starts[startLine - 1] as number;
    const lineChars = lineEnd(file.html, file.index, startLine) - lineStart;
    where = `line ${startLine} of ${totalLines} · characters ${window.startChar ?? 1}–${window.endChar ?? lineChars} of ${lineChars}`;
  } else if (startLine === endLine) where = `line ${startLine} of ${totalLines}`;
  else {
    where = `lines ${startLine}–${endLine} of ${totalLines}`;
    if (window.startChar !== undefined) where += ` · from character ${window.startChar} of line ${startLine}`;
    if (window.endChar !== undefined) where += ` · to character ${window.endChar} of line ${endLine}`;
  }
  const header = `[app code · ${window.name !== undefined ? `${window.name} · ` : ''}${where}]`;
  const next = window.next;
  if (next === undefined) return `${header}\n${window.text}`;
  if (next.startChar === undefined) return `${header}\n${window.text}\n⟦continues at line ${next.startLine}⟧`;
  const line = next.startLine as number;
  const lineChars = lineEnd(file.html, file.index, line) - (file.index.starts[line - 1] as number);
  const after = line < totalLines ? `; the next line is ${line + 1}` : '';
  return `${header}\n${window.text}\n⟦line ${line} is ${lineChars} characters long — continues at line ${line}, character ${next.startChar}${after}⟧`;
}

// ── Tool input ───────────────────────────────────────────────────────────────────────────────

const NO_FILE = 'this app has no file to read yet.';
const NO_READ = "Error: the app's file could not be read just now — nothing was read.";

/** A number a model sent: itself, digits as text, absent — or NaN, which every check refuses. */
function numberOf(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.length <= 15 && /^\d+$/.test(value)) return Number(value);
  return Number.NaN;
}

function readRequestOf(input: Record<string, unknown>): ReadRequest {
  const request: ReadRequest = {};
  // A non-text name is kept as it is so the reader can refuse it by name.
  if (input.name !== undefined && input.name !== null) request.name = input.name as string;
  for (const key of ['startLine', 'endLine', 'startChar', 'endChar'] as const) {
    const value = numberOf(input[key]);
    if (value !== undefined) request[key] = value;
  }
  return request;
}

const resultCap = (wanted: number | undefined, fallback: number): number =>
  wanted === undefined || !Number.isFinite(wanted) ? fallback : Math.max(WORKSPACE_CAPS.minResultChars, Math.floor(wanted));

function readResult(file: AppFile, input: Record<string, unknown>, cap: number): string {
  const window = readFile(file, readRequestOf(input), cap - WORKSPACE_CAPS.overheadChars);
  return window.ok ? formatRead(file, window) : window.message;
}

/**
 * `app_read` as text, for a caller that holds the html (the text workspace): the result a tool
 * call with this input would give, at most `maxResultChars` long.
 */
export function readApp(html: string, input: Record<string, unknown>, options: { maxResultChars?: number; map?: AppMap } = {}): string {
  if (typeof html !== 'string' || html === '') return `Error: ${NO_FILE}`;
  return readResult(prepare(html, options.map), input, resultCap(options.maxResultChars, WORKSPACE_CAPS.readChars));
}

// ── Searching ────────────────────────────────────────────────────────────────────────────────

const lowerAll = (text: string): string => text.toLowerCase();
const lowerAscii = (text: string): string => text.replace(/[A-Z]+/g, (run) => run.toLowerCase());

/**
 * The file lowered WITHOUT moving a character, and the lowering that did it — the pattern is
 * lowered the same way. Lowering can only ever lengthen a string (İ), so an equal length means
 * every offset held; a file it would lengthen is lowered in its ASCII letters alone.
 */
function lowered(file: AppFile): { text: string; lower: (text: string) => string } {
  if (file.lowered === undefined) {
    const all = lowerAll(file.html);
    file.lowered = all.length === file.html.length ? { text: all, lower: lowerAll } : { text: lowerAscii(file.html), lower: lowerAscii };
  }
  return file.lowered;
}

type Block =
  | { kind: 'lines'; first: number; last: number; matchLines: number[]; hits: number }
  | { kind: 'window'; line: number; from: number; to: number; matchChar: number; hits: number };

function renderBlock(file: AppFile, block: Block): string {
  const { html, index } = file;
  if (block.kind === 'window') {
    const lineStart = index.starts[block.line - 1] as number;
    const lineChars = lineEnd(html, index, block.line) - lineStart;
    return `— line ${block.line} · characters ${block.from - lineStart + 1}–${block.to - lineStart} of ${lineChars} · match at character ${block.matchChar} —\n${shown(file, block.from, block.to)}`;
  }
  const where = block.first === block.last ? `line ${block.first}` : `lines ${block.first}–${block.last}`;
  const listed = block.matchLines.slice(0, 8).join(', ') + (block.matchLines.length > 8 ? ', …' : '');
  const header = `— ${where} · ${block.matchLines.length === 1 ? 'match on line' : 'matches on lines'} ${listed} —`;
  // The file's own characters, line breaks included (`\n` or `\r\n`, each line its own): a
  // line too long to show is named in place, and the break after it is still the file's.
  let text = '';
  for (let line = block.first; line <= block.last; line++) {
    const start = index.starts[line - 1] as number;
    const end = lineEnd(html, index, line);
    text += end - start > WORKSPACE_CAPS.searchLineChars ? `⟦line ${line}: ${end - start} characters not shown⟧` : html.slice(start, end);
    if (line < block.last) text += html.slice(end, index.starts[line] as number);
  }
  return `${header}\n${text}`;
}

function searchResult(file: AppFile, input: Record<string, unknown>, cap: number): string {
  const { html, index, spans } = file;
  const pattern = input.pattern;
  if (typeof pattern !== 'string' || pattern === '') return 'Error: "pattern" must be the text to find — a non-empty piece of text, matched literally.';
  if (pattern.length > WORKSPACE_CAPS.patternChars) {
    return `Error: "pattern" must be at most ${WORKSPACE_CAPS.patternChars} characters — search for a shorter piece of text, such as a name or a label.`;
  }
  const context = numberOf(input.contextLines) ?? WORKSPACE_CAPS.contextLines;
  if (!Number.isSafeInteger(context) || context < 0 || context > WORKSPACE_CAPS.contextLinesMax) {
    return `Error: "contextLines" must be a whole number from 0 to ${WORKSPACE_CAPS.contextLinesMax}.`;
  }
  const maxHits = numberOf(input.maxHits) ?? WORKSPACE_CAPS.searchHits;
  if (!Number.isSafeInteger(maxHits) || maxHits < 1 || maxHits > WORKSPACE_CAPS.searchHitsMax) {
    return `Error: "maxHits" must be a whole number from 1 to ${WORKSPACE_CAPS.searchHitsMax}.`;
  }
  if (input.ignoreCase !== undefined && input.ignoreCase !== null && typeof input.ignoreCase !== 'boolean') return 'Error: "ignoreCase" must be true or false.';

  // LITERAL: `indexOf`, and nothing that compiles its argument.
  const blind = input.ignoreCase === true ? lowered(file) : undefined;
  const haystack = blind === undefined ? html : blind.text;
  const needle = blind === undefined ? pattern : blind.lower(pattern);
  const hits: number[] = [];
  let count = 0;
  let inData = 0;
  let k = 0;
  for (let at = haystack.indexOf(needle); at !== -1 && count + inData < WORKSPACE_CAPS.matchCount; at = haystack.indexOf(needle, at + needle.length)) {
    while (k < spans.length && (spans[k] as DataSpan).end <= at) k += 1;
    if (k < spans.length && (spans[k] as DataSpan).start < at + needle.length) inData += 1;
    else {
      count += 1;
      if (hits.length < maxHits) hits.push(at);
    }
  }

  const blocks: Block[] = [];
  for (const hit of hits) {
    const firstLine = lineAt(index, hit);
    const lastLine = lineAt(index, hit + needle.length - 1);
    const lineStart = index.starts[firstLine - 1] as number;
    const end = lineEnd(html, index, firstLine);
    if (firstLine === lastLine && end - lineStart > WORKSPACE_CAPS.searchLineChars) {
      // A match on a line too long to show: the characters around it, not cut inside embedded data.
      let from = snapBack(html, Math.max(lineStart, hit - Math.floor((WORKSPACE_CAPS.searchLineChars - needle.length) / 2)));
      let to = snapBack(html, Math.min(end, from + WORKSPACE_CAPS.searchLineChars));
      const before = firstSpanAfter(spans, from);
      if (before < spans.length && (spans[before] as DataSpan).start < from) from = Math.min(hit, (spans[before] as DataSpan).end);
      const after = firstSpanAfter(spans, to);
      if (after < spans.length && (spans[after] as DataSpan).start < to && (spans[after] as DataSpan).end > to) to = Math.max(hit + needle.length, (spans[after] as DataSpan).start);
      blocks.push({ kind: 'window', line: firstLine, from, to: Math.max(to, Math.min(end, hit + needle.length)), matchChar: hit - lineStart + 1, hits: 1 });
      continue;
    }
    const first = Math.max(1, firstLine - context);
    const last = Math.min(index.lines, lastLine + context);
    const previous = blocks.at(-1);
    if (previous !== undefined && previous.kind === 'lines' && first <= previous.last + 1) {
      previous.last = Math.max(previous.last, last);
      if (previous.matchLines.at(-1) !== firstLine) previous.matchLines.push(firstLine);
      previous.hits += 1;
    } else blocks.push({ kind: 'lines', first, last, matchLines: [firstLine], hits: 1 });
  }

  // Whole places only: one that does not fit is left out and counted, never cut. The header
  // repeats the pattern, so its length comes out of the same cap.
  const quoted = quote(pattern);
  const budget = cap - quoted.length - 160;
  let body = '';
  let shownHits = 0;
  for (const block of blocks) {
    const text = renderBlock(file, block);
    if (body.length + text.length + 1 > budget && shownHits > 0) break;
    if (text.length + 1 > budget) break;
    body += `\n${text}`;
    shownHits += block.hits;
  }

  const total = count + inData >= WORKSPACE_CAPS.matchCount ? `${count}+` : String(count);
  const showing = shownHits < count ? ` · showing ${shownHits}` : '';
  const data = inData > 0 ? ` · ${inData} more inside embedded data, not shown` : '';
  const header = `[app search · ${quoted} · ${total} match${count === 1 ? '' : 'es'}${showing}${data}]`;
  const left = shownHits < count ? `\n⟦${count - shownHits}${total.endsWith('+') ? '+' : ''} more matches not shown — narrow the text you search for⟧` : '';
  return `${header}${body}${left}`;
}

/**
 * `app_search` as text, for a caller that holds the html (the text workspace): the result a
 * tool call with this input would give, at most `maxResultChars` long.
 */
export function searchApp(html: string, input: Record<string, unknown>, options: { maxResultChars?: number; map?: AppMap } = {}): string {
  if (typeof html !== 'string' || html === '') return `Error: ${NO_FILE}`;
  return searchResult(prepare(html, options.map), input, resultCap(options.maxResultChars, WORKSPACE_CAPS.searchChars));
}

// ── The tools ────────────────────────────────────────────────────────────────────────────────

export interface WorkspaceToolsOptions {
  /**
   * The ONLY source: the current text of the sink-pinned app — this turn's draft, so a read
   * sees the edits already made. `undefined` when the app has no file. Takes no argument: the
   * tools cannot name a target.
   */
  getHtml: () => string | undefined | Promise<string | undefined>;
  /**
   * The most characters one result may hold (the model's tool-result budget); the table's caps
   * when absent. A function is asked at EVERY call — the cap is not part of a tool's definition,
   * so a budget that moves mid-act moves the next result and no byte of any request's prefix.
   */
  maxResultChars?: number | (() => number);
}

/** `app_read` and `app_search`, over the one file `getHtml` answers. */
export function buildWorkspaceTools(options: WorkspaceToolsOptions): AgentTool[] {
  // The file as last read: a turn reads and searches the same draft many times between edits.
  let last: AppFile | undefined;
  const open = async (): Promise<AppFile | string> => {
    let html: string | undefined;
    try {
      html = await options.getHtml();
    } catch {
      // What was thrown is not the model's to read.
      return NO_READ;
    }
    if (typeof html !== 'string' || html === '') return `Error: ${NO_FILE}`;
    if (last === undefined || last.html !== html) last = prepare(html);
    return last;
  };
  const run = (answer: (file: AppFile, input: Record<string, unknown>, cap: number) => string, fallback: number) => async (input: Record<string, unknown>): Promise<string> => {
    const file = await open();
    if (typeof file === 'string') return file;
    try {
      return answer(file, input ?? {}, resultCap(typeof options.maxResultChars === 'function' ? options.maxResultChars() : options.maxResultChars, fallback));
    } catch {
      return "Error: the app's file could not be read with that input — nothing was read.";
    }
  };

  return [
    {
      def: {
        name: APP_READ_TOOL_NAME,
        description: getToolPrompt('app-read'),
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            startLine: { type: 'integer' },
            endLine: { type: 'integer' },
            startChar: { type: 'integer' },
            endChar: { type: 'integer' },
          },
        },
      },
      run: run(readResult, WORKSPACE_CAPS.readChars),
    },
    {
      def: {
        name: APP_SEARCH_TOOL_NAME,
        description: getToolPrompt('app-search'),
        inputSchema: {
          type: 'object',
          properties: {
            pattern: { type: 'string' },
            contextLines: { type: 'integer' },
            maxHits: { type: 'integer' },
            ignoreCase: { type: 'boolean' },
          },
          required: ['pattern'],
        },
      },
      run: run(searchResult, WORKSPACE_CAPS.searchChars),
    },
  ];
}

// ── What an edit did to the lines ────────────────────────────────────────────────────────────

/**
 * Where a change sits in the draft and how far the lines after it moved — the sentence an
 * edit's result carries in workspace mode, so the model's next read uses current line numbers.
 * The range is the smallest one that covers every character that differs.
 */
export function describeEditEffect(before: string, after: string): string {
  if (before === after) return 'Nothing changed in the draft.';
  const shorter = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shorter && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (suffix < shorter - prefix && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix += 1;
  const index = indexLines(after);
  const changedTo = after.length - suffix;
  const first = lineAt(index, prefix);
  const last = lineAt(index, Math.max(prefix, changedTo - 1));
  const where = first === last ? `line ${first}` : `lines ${first}–${last}`;
  const shift = index.lines - indexLines(before).lines;
  const moved = shift === 0 ? `no line moved (the file still has ${plural(index.lines, 'line')})` : `the lines after it moved by ${shift > 0 ? '+' : ''}${shift} (the file now has ${plural(index.lines, 'line')})`;
  return `The change is at ${where} of the draft; ${moved}.`;
}

// ── Filling the workspace prompts ────────────────────────────────────────────────────────────

/**
 * Why a change is carried into a fresh context. The turn harness names one; the handoff note
 * states that one, in the sentence `builder-handoff.md` keeps for it (the paragraph that opens
 * with the key — the wording lives in the store, never here).
 *
 *   budget    the conversation reached its prompt-token budget (AC17)
 *   overflow  the provider refused the request as too large for its context; the budget was lowered (AC18)
 *   cut       the last reply was cut off by the output limit — `lastError` names what was cut (AC18)
 *   held      the draft failed its start-up check: a repair round — `lastError` carries the held reasons (AC5)
 */
export const HANDOFF_CAUSES = ['budget', 'overflow', 'cut', 'held'] as const;
export type HandoffCause = (typeof HANDOFF_CAUSES)[number];

/** What the harness supplies for each workspace prompt: exactly the prompt's runtime placeholders. */
export interface WorkspacePromptSlots {
  /** The per-turn workspace instruction for a tooled brain. */
  'app-workspace': { appMap: string };
  /**
   * Its sibling for a tool-free brain, rebuilt for each call of the turn. `reads` is what the
   * brain has asked to see so far — the `readApp` / `searchApp` answers, in order; `''` on the
   * first call — and `roundsLeft` how many more rounds of requests the host will answer. The
   * grammar's fence and limit are filled from this module.
   */
  'app-workspace-text': { appMap: string; reads: string; roundsLeft: number };
  /**
   * The note a fresh context is seeded with: its cause, and every item AC17 lists. `history`
   * is the bounded thread history as text; `plan` the model's last note — its plan, in its
   * own words; `changes` the edit ledger; `effects` this act's non-file effects; `appMap` a
   * fresh map of the draft, where the per-turn block does not already carry one (it always does
   * today, so the harness passes it empty and the block is left out); `reads` the
   * windows last read, re-cut at current lines; `lastError` the last error, what was cut, or
   * the held reasons.
   */
  'builder-handoff': {
    cause: HandoffCause;
    history: string;
    request: string;
    plan: string;
    changes: string;
    effects: string;
    appMap: string;
    reads: string;
    lastError: string;
  };
  /**
   * The one extra message of a turn whose change did not land (AC5). `lastError` is what the host
   * found — a refused reply frame, in words; `''` leaves the block and its lead-in out.
   */
  'builder-follow-up': { lastError: string };
}

/** A `<` that would open or close ANY of the prompts' data blocks: the primitive, not one spelling. */
const BLOCK_TAG = /<(\/?(?:app_map|earlier_messages|user_request|your_plan|changes_made|effects_made|code_read|last_error)\b)/gi;
/** A paragraph that is one data block: its slot, alone on a line inside its tag pair. */
const DATA_BLOCK = /^<(\w+)>\n\{\{(\w+)\}\}\n<\/\1>$/;
/** A paragraph the template keeps for ONE key: `[cut] Why: …`. */
const KEYED = /^\[(\w+)\] /;

/** A slot's value as text: a count is a whole number of 0 or more; anything that is neither is empty. */
function slotText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value !== 'number') return '';
  return Number.isFinite(value) && value > 0 ? String(Math.floor(value)) : '0';
}

/**
 * A workspace prompt with its placeholders filled.
 *
 * The template is read a paragraph at a time. A data block is a paragraph of its own, and the
 * paragraph above it is its lead-in: an EMPTY slot renders nothing — both are left out, so no
 * heading is left over nothing. A paragraph that opens with `[key] ` is kept only for the
 * cause of that name, without the key; a cause the template has no paragraph for is an error.
 *
 * Each value sits in a block the prompt calls data, and is defanged so it can neither end that
 * block nor forge another; what is left is walked once, so placeholder-looking or key-looking
 * text inside a value stays text. A placeholder this filler does not know is a build error,
 * pinned by a test.
 */
export function fillWorkspacePrompt<K extends keyof WorkspacePromptSlots>(name: K, slots: WorkspacePromptSlots[K]): string {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(slots)) values.set(key, slotText(value));
  // The grammar's two literals are this module's, whatever a caller passed.
  values.set('readFence', READ_REQUEST_FENCE).set('maxRequests', String(READ_REQUESTS_MAX));
  const cause = values.get('cause');

  const kept: string[] = [];
  let keyed = false;
  let stated = false;
  for (const paragraph of getToolPrompt(name).split('\n\n')) {
    const key = KEYED.exec(paragraph);
    if (key !== null) {
      keyed = true;
      if (key[1] !== cause) continue;
      stated = true;
      kept.push(paragraph.slice(key[0].length));
      continue;
    }
    const slot = DATA_BLOCK.exec(paragraph)?.[2];
    // Nothing to carry: the block goes, and the lead-in paragraph above it.
    if (slot !== undefined && values.get(slot)?.trim() === '') kept.pop();
    else kept.push(paragraph);
  }
  if (keyed && !stated) throw new Error(`fillWorkspacePrompt: "${name}" has no paragraph for the cause "${cause ?? ''}"`);

  return kept.join('\n\n').replace(/\{\{(\w+)\}\}/g, (_whole, key: string) => {
    const value = values.get(key);
    if (value === undefined) throw new Error(`fillWorkspacePrompt: "${name}" has a placeholder {{${key}}} this filler does not fill`);
    return value.replace(BLOCK_TAG, '‹$1');
  });
}
