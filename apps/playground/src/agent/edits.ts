// edits.ts — the ONE edit engine (TASK-20261221-proven-updates AC7). `artifact_edit` (tooled
// brains) and the tool-free reply path (host, webllm — `extractAppChange` in webllm/appHtml.ts)
// both apply edits here, so every brain gets the same rules:
//
//   UNIQUE-MATCH-OR-FAIL. Each edit's `oldString` must name exactly one place in the text as it
//   stands after the earlier edits. A model that meant one of two places would silently get
//   the other, so an ambiguous match refuses the whole batch.
//
//   ATOMIC. Edits apply to a working copy; nothing is returned as applied unless all of them
//   applied. A half-applied batch is worse than a refused one.
//
//   A LADDER THAT FORGIVES WHITESPACE, NEVER A GUESS. Level by level — exact, then line
//   endings and trailing whitespace ignored, then indentation ignored too — the first level
//   with ANY match decides: exactly one place applies, two or more refuse as ambiguous (a
//   coarser level only sees more places, never fewer). Small models re-indent what they copy;
//   that should not cost the user a turn. What a tolerant level forgives is whitespace AT A
//   LINE'S EDGE, so the edges of the match must be line edges wherever that forgiveness was
//   used (see `locate`) — `color: red` re-indented is not the tail of `background-color: red`.
//
//   SPLICE BY INDEX. `String.replace` expands `$&`, `$'` and `$$` in the replacement — app code
//   is full of `$` — so the replacement is spliced in by position.
//
//   A MISS QUOTES THE NEAREST LINES, so the model can repair in the same turn instead of
//   guessing again blind.

export interface EditOp {
  /** Text copied from the current file; must name exactly one place. */
  oldString: string;
  /** Its replacement; empty deletes the match. */
  newString: string;
}

/** The ladder's rungs, in order. */
export type MatchLevel = 'exact' | 'line-endings' | 'indentation';

export interface EditFailure {
  ok: false;
  /** 0-based index of the edit that failed; none of the batch is applied. */
  index: number;
  reason: 'empty' | 'no-match' | 'ambiguous';
  /** Places matched at the deciding level (0 for `no-match` and `empty`). */
  matches: number;
  /** The level that found the places (`ambiguous` only). */
  level?: MatchLevel;
  /** 1-based line of each matched place (`ambiguous` only; at most five). */
  lines?: number[];
  /** The lines most like the `oldString` (`no-match` only), when anything resembles it. */
  nearest?: { line: number; text: string };
}

export type ApplyEditsResult = { ok: true; html: string; levels: MatchLevel[] } | EditFailure;

/** One place at one level, in ORIGINAL-text offsets. */
interface Span {
  start: number;
  end: number;
}

const MAX_REPORTED_LINES = 5;
const MAX_QUOTED_LINES = 8;
const MAX_QUOTED_CHARS = 600;
/** A line repeated more often than this (`}`, `</div>`) is no evidence of where a block sits. */
const MAX_VOTES_PER_LINE = 20;
const MIN_LINE_SIMILARITY = 0.5;

/**
 * Apply `edits` in order to `current`. Answers the new text and the level each edit matched
 * at, or the first failure (nothing applied).
 */
export function applyEdits(current: string, edits: readonly EditOp[]): ApplyEditsResult {
  let text = current;
  const levels: MatchLevel[] = [];
  for (const [index, edit] of edits.entries()) {
    if (edit.oldString === '') return { ok: false, index, reason: 'empty', matches: 0 };
    const found = locate(text, edit.oldString);
    if (found.kind === 'ambiguous') {
      return {
        ok: false,
        index,
        reason: 'ambiguous',
        matches: found.spans.length,
        level: found.level,
        lines: found.spans.slice(0, MAX_REPORTED_LINES).map((span) => lineOf(text, span.start)),
      };
    }
    if (found.kind === 'none') {
      const nearest = nearestLines(text, edit.oldString);
      return { ok: false, index, reason: 'no-match', matches: 0, ...(nearest !== undefined ? { nearest } : {}) };
    }
    const replacement = found.level === 'indentation' ? reindent(text, found.span, edit) : { span: found.span, text: edit.newString };
    text = text.slice(0, replacement.span.start) + replacement.text + text.slice(replacement.span.end);
    levels.push(found.level);
  }
  return { ok: true, html: text, levels };
}

type Located =
  | { kind: 'unique'; level: MatchLevel; span: Span }
  | { kind: 'ambiguous'; level: MatchLevel; spans: Span[] }
  | { kind: 'none' };

/**
 * Where `needle` sits in `text`, at the first rung that finds it anywhere.
 *
 * A tolerant rung compares the two with each line's edge whitespace removed, which leaves the
 * needle's own first and last edge unguarded: stripped of its indentation, `  color: red;` is
 * a plain substring of `background-color: red;`. So a candidate counts only when the match
 * edge is the file line's edge wherever the rung's forgiveness reached the needle's edge:
 *
 * - END, both tolerant rungs: a needle whose last line ends in whitespace says the line ends
 *   there — the match must end at the file line's last non-blank character (`total = 1 ` is
 *   not the start of `total = 10;`). A needle that ends on a character makes no such claim and
 *   may stop mid-line, exactly as at the exact rung.
 * - START, the indentation rung: ALWAYS the file line's first non-blank character. The rung's
 *   premise is "the same lines, indented differently", and a model that drops indentation
 *   drops it on the first line too — whether a needle starting `total = 1;` meant a whole line
 *   or the tail of `subtotal = 1;` cannot be told, and choosing would be a guess. (It is also
 *   what lets `reindent` shift the replacement: the match always starts a line.)
 *
 * A candidate that fails this is not a place at all: with none left the edit is a miss that
 * quotes the nearest lines, and the model repairs it in the same turn.
 */
function locate(text: string, needle: string): Located {
  const exact = occurrences(text, needle).map((start) => ({ start, end: start + needle.length }));
  const decided = decide('exact', exact);
  if (decided !== undefined) return decided;
  const endsLine = isBlank(needle[needle.length - 1]!, true);
  for (const level of ['line-endings', 'indentation'] as const) {
    const startsLine = level === 'indentation';
    const normalNeedle = normalize(needle, startsLine).text;
    // A needle that is only whitespace has no tolerant reading: it would match everywhere.
    if (normalNeedle.trim() === '') return { kind: 'none' };
    const haystack = normalize(text, startsLine);
    const spans: Span[] = [];
    for (const start of occurrences(haystack.text, normalNeedle)) {
      const end = start + normalNeedle.length;
      if (startsLine && start > 0 && haystack.text[start - 1] !== '\n') continue;
      if (endsLine && end < haystack.text.length && haystack.text[end] !== '\n') continue;
      spans.push({ start: haystack.map[start]!, end: haystack.map[end - 1]! + 1 });
    }
    const found = decide(level, spans);
    if (found !== undefined) return found;
  }
  return { kind: 'none' };
}

function decide(level: MatchLevel, spans: Span[]): Located | undefined {
  if (spans.length === 1) return { kind: 'unique', level, span: spans[0]! };
  if (spans.length > 1) return { kind: 'ambiguous', level, spans };
  return undefined;
}

/** Every start of `needle` in `text`, OVERLAPPING ones included ("aa" is twice in "aaa"). */
function occurrences(text: string, needle: string): number[] {
  const starts: number[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) starts.push(at);
  return starts;
}

/**
 * The text with each line's trailing spaces, tabs and `\r` removed (and its leading spaces and
 * tabs, for the indentation rung); `map[i]` is the original offset of output character `i`.
 * Newlines are kept, so line `k` of the output is line `k` of the input.
 */
function normalize(source: string, stripIndent: boolean): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  let lineStart = 0;
  while (lineStart <= source.length) {
    const newline = source.indexOf('\n', lineStart);
    const lineEnd = newline === -1 ? source.length : newline;
    let start = lineStart;
    let end = lineEnd;
    while (end > start && isBlank(source[end - 1]!, true)) end -= 1;
    if (stripIndent) while (start < end && isBlank(source[start]!, false)) start += 1;
    for (let i = start; i < end; i += 1) {
      text += source[i];
      map.push(i);
    }
    if (newline === -1) break;
    text += '\n';
    map.push(newline);
    lineStart = newline + 1;
  }
  return { text, map };
}

function isBlank(char: string, orReturn: boolean): boolean {
  return char === ' ' || char === '\t' || (orReturn && char === '\r');
}

/**
 * The indentation rung matched lines whose indentation differs from the model's copy. Its
 * match always starts a line (`locate`), so widen it to the line's start and shift the
 * replacement's indentation by the same difference: the new lines sit where the old ones did.
 * Both indentations are read from the first line that has text — a copy may open with a
 * blank line, which has no indentation to compare.
 */
function reindent(text: string, span: Span, edit: EditOp): { span: Span; text: string } {
  const lineStart = text.lastIndexOf('\n', span.start - 1) + 1;
  const blankLines = /^(?:[ \t\r]*\n)*/.exec(edit.oldString)![0];
  let fileLine = lineStart;
  for (let skip = blankLines.split('\n').length - 1; skip > 0; skip -= 1) fileLine = text.indexOf('\n', fileLine) + 1;
  const fileIndent = /^[ \t]*/.exec(text.slice(fileLine, span.end))![0];
  const modelIndent = /^[ \t]*/.exec(edit.oldString.slice(blankLines.length))![0];
  const shifted = edit.newString
    .split('\n')
    .map((line) => {
      if (line.trim() === '') return line;
      return line.startsWith(modelIndent) ? fileIndent + line.slice(modelIndent.length) : fileIndent + line.trimStart();
    })
    .join('\n');
  return { span: { start: lineStart, end: span.end }, text: shifted };
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let at = text.indexOf('\n'); at !== -1 && at < offset; at = text.indexOf('\n', at + 1)) line += 1;
  return line;
}

/**
 * The lines of `text` most like `needle`: the window where the most of the needle's lines
 * appear verbatim (indentation aside), else the single line most similar to the needle's first
 * line. `undefined` when nothing resembles it — a quote of unrelated lines would mislead.
 */
function nearestLines(text: string, needle: string): { line: number; text: string } | undefined {
  const lines = text.split('\n');
  const trimmed = lines.map((line) => line.trim());
  const wanted = needle.split('\n').map((line) => line.trim());
  const span = Math.min(Math.max(wanted.length, 1), MAX_QUOTED_LINES);

  const where = new Map<string, number[]>();
  for (const [index, line] of trimmed.entries()) {
    if (line === '') continue;
    const seen = where.get(line);
    if (seen === undefined) where.set(line, [index]);
    else seen.push(index);
  }
  const votes = new Map<number, number>();
  for (const [offset, line] of wanted.entries()) {
    const seen = where.get(line);
    if (line === '' || seen === undefined || seen.length > MAX_VOTES_PER_LINE) continue;
    for (const index of seen) {
      const start = Math.max(0, index - offset);
      votes.set(start, (votes.get(start) ?? 0) + 1);
    }
  }
  let best: number | undefined;
  for (const [start, count] of votes) {
    const bestCount = best === undefined ? 0 : votes.get(best)!;
    if (count > bestCount || (count === bestCount && best !== undefined && start < best)) best = start;
  }

  if (best === undefined) {
    const first = wanted.find((line) => line !== '');
    if (first === undefined) return undefined;
    let bestScore = MIN_LINE_SIMILARITY;
    for (const [index, line] of trimmed.entries()) {
      const score = similarity(first, line);
      if (score > bestScore) {
        bestScore = score;
        best = index;
      }
    }
    if (best === undefined) return undefined;
    best = Math.max(0, best - wanted.indexOf(first));
  }

  const quoted = lines.slice(best, best + span).join('\n');
  return { line: best + 1, text: quoted.length > MAX_QUOTED_CHARS ? `${quoted.slice(0, MAX_QUOTED_CHARS)}…` : quoted };
}

/** Dice coefficient over character bigrams — cheap, and good enough to point at a line. */
function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const pair = a.slice(i, i + 2);
    bigrams.set(pair, (bigrams.get(pair) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const pair = b.slice(i, i + 2);
    const left = bigrams.get(pair) ?? 0;
    if (left > 0) {
      bigrams.set(pair, left - 1);
      shared += 1;
    }
  }
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

/**
 * The failure in words for the model that made it. `tool` names the tool's fields
 * (`oldString`); `blocks` speaks the tool-free grammar and names no tool (ADR-0066).
 */
export function describeEditFailure(failure: EditFailure, edits: readonly EditOp[], wording: 'tool' | 'blocks'): string {
  const which = wording === 'tool' ? `Error: edit ${failure.index + 1}` : `Edit block ${failure.index + 1}`;
  const field = wording === 'tool' ? '"oldString"' : 'SEARCH part';
  const excerpt = `"${(edits[failure.index]?.oldString ?? '').slice(0, 60)}"`;
  const unchanged = 'Nothing was changed.';
  switch (failure.reason) {
    case 'empty':
      return `${which} needs a non-empty ${field} copied verbatim from the file. ${unchanged}`;
    case 'ambiguous': {
      const where = failure.lines !== undefined && failure.lines.length > 0 ? ` (lines ${failure.lines.join(', ')})` : '';
      const tolerant = failure.level === 'exact' ? '' : ` once ${failure.level === 'indentation' ? 'indentation is' : 'line endings and trailing spaces are'} ignored`;
      return `${which} is ambiguous — ${excerpt} matches ${failure.matches} places${tolerant}${where}. Include more surrounding text in the ${field} so it matches exactly once. ${unchanged}`;
    }
    case 'no-match': {
      const head = `${which} did not match — ${excerpt} is not in the file, even ignoring line endings, trailing spaces and indentation.`;
      if (failure.nearest === undefined) return `${head} ${unchanged}`;
      return `${head} The nearest lines in the file (from line ${failure.nearest.line}):\n${failure.nearest.text}\nCopy the ${field} from the file exactly. ${unchanged}`;
    }
  }
}

/**
 * The tool-free edit grammar's markers (taught by `WEBLLM_BUILD_SUFFIX`, read by
 * `parseEditBlocks`) — one home, so the instruction and the parser cannot drift.
 */
export const EDIT_BLOCK_MARKERS = {
  search: '<<<<<<< SEARCH',
  divider: '=======',
  replace: '>>>>>>> REPLACE',
} as const;

const SEARCH_LINE = /^[ \t]*<{5,9}[ \t]*SEARCH[ \t]*$/;
const DIVIDER_LINE = /^[ \t]*={5,9}[ \t]*$/;
const REPLACE_LINE = /^[ \t]*>{5,9}[ \t]*REPLACE[ \t]*$/;

/** `<`, `<<<<<<<`, `<<<<<<< SEAR` — a SEARCH marker the reply ended in the middle of. */
const CUT_SEARCH_LINE = /^[ \t]*(?:<{1,9}|<{5,9}[ \t]*(?:S(?:E(?:A(?:RC?)?)?)?)?)$/;

export interface ParsedEditBlocks {
  edits: EditOp[];
  /**
   * A block was opened and not closed: the reply was cut off (inside a block, or inside the
   * marker that opens the next one), or a block lost its divider or its REPLACE line. `edits`
   * is then EMPTY — the complete blocks around it are not a change the model finished asking
   * for, and a block is never completed with another block's markers.
   *
   * A cut BETWEEN two blocks leaves no trace in the text; only the turn's stop reason shows it.
   */
  incomplete: boolean;
}

/** The SEARCH/REPLACE blocks in a reply, in order. Text outside blocks (prose, fences) is ignored. */
export function parseEditBlocks(reply: string): ParsedEditBlocks {
  const lines = reply.split(/\r?\n/);
  const edits: EditOp[] = [];
  let at = 0;
  while (at < lines.length) {
    if (!SEARCH_LINE.test(lines[at]!)) {
      at += 1;
      continue;
    }
    const block = readBlock(lines, at);
    if (block === undefined) return { edits: [], incomplete: true };
    edits.push(block.edit);
    at = block.next;
  }
  let last = lines.length - 1;
  while (last >= 0 && lines[last]!.trim() === '') last -= 1;
  if (last >= 0 && CUT_SEARCH_LINE.test(lines[last]!)) return { edits: [], incomplete: true };
  return { edits, incomplete: false };
}

/**
 * The block whose SEARCH marker is line `open`: SEARCH part, divider, REPLACE part, REPLACE
 * marker — in that order, with no other block's marker in between. A SEARCH marker inside an
 * open block, or a REPLACE marker before the divider, means this block lost a line of its
 * own; reading on to the next block's markers would put them in the app. A divider line in
 * the REPLACE part is content (`=======` is ordinary text).
 */
function readBlock(lines: readonly string[], open: number): { edit: EditOp; next: number } | undefined {
  let divider = -1;
  for (let at = open + 1; at < lines.length; at += 1) {
    const line = lines[at]!;
    if (SEARCH_LINE.test(line)) return undefined;
    if (divider === -1) {
      if (REPLACE_LINE.test(line)) return undefined;
      if (DIVIDER_LINE.test(line)) divider = at;
    } else if (REPLACE_LINE.test(line)) {
      return {
        edit: { oldString: lines.slice(open + 1, divider).join('\n'), newString: lines.slice(divider + 1, at).join('\n') },
        next: at + 1,
      };
    }
  }
  return undefined;
}
