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
//   A TOLERANT MATCH WRITES LIKE THE FILE. Where a tolerant level matched, the model's copy of
//   the whitespace was wrong, so its replacement's whitespace is not trusted either: the line
//   breaks become the file's at that place (a CRLF file stays CRLF), and at the indentation
//   level each line is re-indented to the file. Text outside the matched lines is never touched.
//
//   A MISS QUOTES THE NEAREST LINES, so the model can repair in the same turn instead of
//   guessing again blind.
//
// The second half of this file is the tool-free REPLY GRAMMAR (`scanReply`): the one pass that
// reads a reply's edit blocks and documents, so that a damaged or cut-off reply has exactly
// one outcome — a named fault, and nothing to apply.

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
    let replacement = { span: found.span, text: edit.newString };
    if (found.level === 'indentation') replacement = reindent(text, found.span, edit);
    if (found.level !== 'exact') replacement.text = inFileLineBreaks(text, replacement.span, replacement.text);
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
 * match always starts a line (`locate`), so widen it to the line's start and re-indent the
 * replacement: EACH LINE SWAPS THE LONGEST oldString INDENTATION IT STARTS WITH FOR THE
 * FILE'S INDENTATION OF THAT oldString LINE — a line the model indented like `oldString`'s
 * second line sits where the file's second line sat (tabs for the model's spaces, four for
 * its two), and a deeper line keeps what it has beyond that. A line that starts with none of
 * them (shallower than every `oldString` line) takes the first line's file indentation.
 *
 * Blank lines carry no indentation and are skipped on both sides — a copy may open with one.
 */
function reindent(text: string, span: Span, edit: EditOp): { span: Span; text: string } {
  const lineStart = text.lastIndexOf('\n', span.start - 1) + 1;
  // Line k of the oldString is line k of the match: the rung compares line by line.
  const fileLines = text.slice(lineStart, span.end).split('\n');
  const indents: { model: string; file: string }[] = [];
  for (const [index, line] of edit.oldString.split('\n').entries()) {
    if (line.trim() === '') continue;
    const model = indentOf(line);
    if (!indents.some((known) => known.model === model)) indents.push({ model, file: indentOf(fileLines[index] ?? '') });
  }
  const shifted = edit.newString
    .split('\n')
    .map((line) => {
      if (line.trim() === '') return line;
      const indent = indentOf(line);
      let best: { model: string; file: string } | undefined;
      for (const known of indents) {
        if (indent.startsWith(known.model) && (best === undefined || known.model.length > best.model.length)) best = known;
      }
      return best === undefined ? (indents[0]?.file ?? '') + line.trimStart() : best.file + line.slice(best.model.length);
    })
    .join('\n');
  return { span: { start: lineStart, end: span.end }, text: shifted };
}

function indentOf(line: string): string {
  return /^[ \t]*/.exec(line)![0];
}

/**
 * `replacement` with the line breaks the file uses where `span` sits: the break that ends the
 * span's first line, or — for a span on the file's last line — the one before it. A file with
 * no line break at all has no style to take.
 */
function inFileLineBreaks(text: string, span: Span, replacement: string): string {
  let at = text.indexOf('\n', span.start);
  if (at === -1) at = text.lastIndexOf('\n', span.start);
  if (at === -1) return replacement;
  const lf = replacement.replace(/\r\n/g, '\n');
  return text[at - 1] === '\r' ? lf.replace(/\n/g, '\r\n') : lf;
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

// ── The tool-free reply grammar ─────────────────────────────────────────────────────────────
//
// A tool-free brain answers a change in TEXT: one whole document, or SEARCH/REPLACE edit
// blocks, with prose and ``` fences around either. `scanReply` reads that text ONCE, line by
// line, with one state: in prose, in a block's SEARCH part, in its REPLACE part, or in a
// document. What counts as structure is decided there, once, for every reader:
//
//   - A MARKER LINE — a line that holds a SEARCH or REPLACE marker, well-formed or not — is
//     structure everywhere. It is never prose, never a block's text and never a document's
//     text, so a block that lost a line, gained one, or has them out of order cannot be read as
//     a smaller change: the reply is a fault. `=======` alone divides a block only in its
//     SEARCH part; in a REPLACE part and in a document it is text, in prose a markdown underline
//     — except beside edit blocks, where it is what a block that lost both its markers leaves.
//     A marker run with no word (`<<<<<<<`) is a fault wherever a marker is due.
//   - A DOCUMENT starts at a doctype that markup follows (in a sentence, in quotes or in a
//     `code span` it is a mention) and ends at its `</html>`. Between the two, the text is read
//     as HTML reads it: inside a `<script>`, a `<style>`, a `<textarea>`, a comment or a quoted
//     attribute value NOTHING is markup — a `</html>` or a whole inner document there is text.
//     A document is one unit: fences and prose inside it are its text. One that never reaches
//     its `</html>` is dropped when another unit begins after it — a later document (a draft,
//     then its revision) or a SEARCH marker (a quoted snippet, then the edit) — and is the
//     reply's fault when nothing does.
//   - FENCES are wrapping, not structure: a document is found fenced, plain-fenced or bare.
//     Their labels say one thing: a fence that names another language (```js) holds that
//     language's code, and a document only when the document is what it starts with.
//   - THE END OF THE REPLY is a token too. A reply that ends inside a block or a document —
//     or on the opening of one (`<<<<<<< SEAR`, `<!doctype html>`, a `<` on its own line; in
//     the middle of a sentence, once a complete unit came before it) — was cut there.
//
// So "looks like the start of a change but is not a complete one" has ONE outcome: `fault`,
// with no edits and no documents. A draft followed by a revision that never finishes is a
// fault, not the draft; complete blocks followed by a damaged one are a fault, not the
// complete ones. The one thing no reader of text can see is a cut BETWEEN two units (after a
// whole block, after a whole draft): that text is a finished reply. Only the turn's stop
// reason tells it apart.

/**
 * The tool-free edit grammar's markers (taught by `WEBLLM_BUILD_SUFFIX`, read by
 * `scanReply`) — one home, so the instruction and the parser cannot drift.
 */
export const EDIT_BLOCK_MARKERS = {
  search: '<<<<<<< SEARCH',
  divider: '=======',
  replace: '>>>>>>> REPLACE',
} as const;

/** Why a reply is not a complete change. */
export type ReplyFaultReason =
  /** The reply ended inside an edit block (`line`: its SEARCH marker). */
  | 'unclosed-block'
  /** The reply ended inside a marker line: `<<<<<<< SEAR`, `<<<`. */
  | 'cut-marker'
  /** A REPLACE marker with no `=======` before it in its block. */
  | 'missing-divider'
  /** A SEARCH marker inside a block: the block before it lost its `=======` or its REPLACE marker. */
  | 'nested-marker'
  /** A REPLACE marker, or a `=======` beside edit blocks, outside any block: its block lost its SEARCH marker. */
  | 'stray-marker'
  /** A marker line that is not exactly a marker: `<<<<<<< SEARCH index.html`, `>>>>>>> replace`, `<<<<<<<`. */
  | 'malformed-marker'
  /** The reply ended inside a document, or on its doctype (`line`: where the document starts). */
  | 'unclosed-document';

export interface ReplyFault {
  reason: ReplyFaultReason;
  /** 1-based line of the reply where the fault shows. */
  line: number;
}

export interface ReplyScan {
  /** The complete edit blocks, in order. EMPTY when `fault` is set. */
  edits: EditOp[];
  /** The complete documents, in order, each in the reply's own bytes. EMPTY when `fault` is set. */
  documents: string[];
  /** The reply is not a complete change: nothing in it may be applied. */
  fault?: ReplyFault;
  /** The reply ends inside a ``` fence with this info string (lower case; `''` for a plain fence). */
  openFence?: string;
}

const SEARCH_LINE = /^[ \t]*<{5,9}[ \t]*SEARCH[ \t]*$/;
const DIVIDER_LINE = /^[ \t]*={5,9}[ \t]*$/;
const REPLACE_LINE = /^[ \t]*>{5,9}[ \t]*REPLACE[ \t]*$/;
/**
 * A marker run followed by the word SEARCH or REPLACE, in any case, whatever comes after. What
 * matches this and is not exactly a marker is a garbled one (`<<<<<<< SEARCH index.html`,
 * `>>>>>>> replace`). `<<<<<<< SEARCHING for more`, `<<<<<<< HEAD`, `>>>>>>> feature/x`: prose.
 */
const GARBLED_MARKER_LINE = /^[ \t]*(?:<{5,9}|>{5,9})[ \t]*(?:SEARCH|REPLACE)(?![A-Za-z0-9_])/i;
/** A marker run with nothing else on its line: a marker that lost its word, or was cut before it. */
const MARKER_RUN_LINE = /^[ \t]*(?:<{5,9}|>{5,9})[ \t]*$/;
/** `<`, `<<<<<<<`, `<<<<<<< SEAR` — a SEARCH marker the reply ended in the middle of. */
const CUT_SEARCH_LINE = /^[ \t]*(?:<{1,9}|<{5,9}[ \t]*(?:S(?:E(?:A(?:RC?)?)?)?)?)$/;
/**
 * Three or more backticks and an info string that holds none (CommonMark's fence) — and no
 * `<`: "```html<!doctype html>" is a document whose line break went missing, not a label.
 */
const FENCE_LINE = /^[ \t]*(`{3,})[ \t]*([^`<]*?)[ \t]*$/;
const FENCE_TAIL = /^[ \t]*`{3,}[ \t]*$/;
const MAY_BE_STRUCTURE = /^[ \t]*[<>=`]/;

const DOCTYPE = /<!doctype\s+html/iy;
const DOCTYPE_DECLARATION = /<!doctype\s+html[^>]*>/iy;
const DOCTYPE_LINE = /^[ \t]*<!doctype\s+html[^>]*>/i;
/** `<`, `<!doc`, `<!doctype html` — a doctype the reply ended in the middle of. */
const CUT_DOCTYPE = /^<(?:!(?:d(?:o(?:c(?:t(?:y(?:p(?:e(?:\s+(?:h(?:t(?:m(?:l[^>\n]*)?)?)?)?)?)?)?)?)?)?)?)?)?\s*$/i;
const HTML_CLOSE = /<\/html[ \t]*>/iy;
const TAG = /<\/?[a-z][^\s/>]*/iy;
const NON_SPACE = /\S/g;
/**
 * Elements whose content is text up to their own end tag — the HTML parser's rule, not a guess.
 * Only the ones an app's text can sit in; the list errs short, because an element wrongly
 * read as text would hide the document's real end.
 */
const RAW_TEXT_END: ReadonlyMap<string, RegExp> = new Map(
  ['script', 'style', 'textarea', 'title'].map((name) => [name, new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi')]),
);

/** `garbled`: a marker line that is not exactly a marker. `run`: a marker run and nothing else. */
type LineKind = 'search' | 'divider' | 'replace' | 'garbled' | 'run' | 'fence' | 'text';

function lineKind(text: string): LineKind {
  if (!MAY_BE_STRUCTURE.test(text)) return 'text';
  if (SEARCH_LINE.test(text)) return 'search';
  if (REPLACE_LINE.test(text)) return 'replace';
  if (DIVIDER_LINE.test(text)) return 'divider';
  if (GARBLED_MARKER_LINE.test(text)) return 'garbled';
  if (MARKER_RUN_LINE.test(text)) return 'run';
  return FENCE_LINE.test(text) ? 'fence' : 'text';
}

/** Where the scan is inside a document's HTML. Only `markup` reads tags. */
type HtmlState =
  | { at: 'markup' }
  /**
   * Inside a tag. `raw`: the raw-text element it opens. `value`: an `=` was just read, so a
   * quote now opens a quoted value. `slash`: the last character was `/` (`<script src="x"/>`).
   */
  | { at: 'tag'; raw: string | undefined; value: boolean; slash: boolean }
  | { at: 'quoted'; quote: string; raw: string | undefined }
  | { at: 'comment' }
  /** Inside a raw-text element, up to `</name`. */
  | { at: 'raw'; name: string };

type ScanState =
  | { in: 'prose' }
  | { in: 'search'; line: number; search: string[] }
  | { in: 'replace'; line: number; search: string[]; replace: string[] }
  | { in: 'document'; line: number; start: number; html: HtmlState };

/** One pass over a tool-free reply: its complete edit blocks and documents, or the fault. */
export function scanReply(reply: string): ReplyScan {
  const edits: EditOp[] = [];
  const documents: Span[] = [];
  // `state`, `fence` and `fault` change inside the helpers below, which control-flow analysis
  // cannot see: declared wide, so a check after a helper ran is not narrowed away.
  let state = { in: 'prose' } as ScanState;
  let fence = undefined as { ticks: number; info: string } | undefined;
  /** The line above (blank lines aside) OPENED a fence. */
  let freshFence = false;
  /** `freshFence` as the reply's last line with text began — for the end-of-reply check. */
  let tailFresh = false;
  /** The last document may still grow: a later `</html>` in the same run of markup is its end (AC7). */
  let growing = false;
  let strayDivider: number | undefined;
  let fault = undefined as ReplyFault | undefined;

  const fail = (reason: ReplyFaultReason, line: number): void => {
    fault ??= { reason, line };
  };

  /** What follows `offset`, white space aside: markup, other text, or the end of the reply. */
  const after = (offset: number): 'markup' | 'text' | 'end' => {
    NON_SPACE.lastIndex = offset;
    const next = NON_SPACE.exec(reply);
    return next === null ? 'end' : next[0] === '<' ? 'markup' : 'text';
  };

  /**
   * A ``` line. A bare one at least as long closes the open fence; with none open, any opens
   * one. A LABELLED line under an open fence is markdown's "text inside the fence" — which is
   * what it is inside a document (a prompt template in a script). In prose it starts a block
   * of that language all the same: a reply wrapped in ```markdown still holds its ```html block.
   */
  const readFence = (text: string, inDocument: boolean): void => {
    const [, ticks = '', info = ''] = FENCE_LINE.exec(text) ?? [];
    const closes = fence !== undefined && info === '' && ticks.length >= fence.ticks;
    const opens = !closes && (fence === undefined || (info !== '' && !inDocument));
    if (closes) fence = undefined;
    if (opens) fence = { ticks: ticks.length, info: (info.split(/\s+/)[0] ?? '').toLowerCase() };
    freshFence = opens;
    growing = false;
  };

  /**
   * Whether a doctype at `at` may be a document's start: not quoted — and, inside a fence
   * labelled as ANOTHER language (```js, ```xml), only as the first thing in it. Such a fence
   * holds that language's code, where a doctype is a string in the code (an export template
   * explained after the app); a document that is what the fence starts with is the app under
   * a wrong label.
   */
  const mayStartDocument = (text: string, at: number, fresh: boolean): boolean => {
    if (isQuoted(text, at)) return false;
    if (fence === undefined || fence.info === '' || fence.info === 'html') return true;
    return fresh && text.slice(0, at).trim() === '';
  };

  /**
   * Whether a reply that ENDS on the opening of a document at `at` — a doctype with nothing
   * after it, a partial one, a lone `<` — was cut there. On a line of its own it is a document
   * starting. In the middle of a sentence it is what a mention looks like too ("start the file
   * with <!doctype html>"), so it counts only when a complete unit came before it: the reply
   * may have been starting its revision, and the earlier unit must not be answered instead.
   */
  const endsOnOpening = (text: string, at: number): boolean => text.slice(0, at).trim() === '' || edits.length > 0 || documents.length > 0;

  /** A ``` right after `</html>` on its line closes the fence there (models often do). */
  const afterHtmlClose = (text: string, at: number): number => {
    if (!FENCE_TAIL.test(text.slice(at))) return at;
    fence = undefined;
    growing = false;
    return text.length;
  };

  /** Prose from `at`: the next thing that may be structure. Answers where to read on. */
  const scanProse = (text: string, at: number, lineStart: number, line: number, terminated: boolean): number => {
    const lt = text.indexOf('<', at);
    if (lt === -1) return text.length;
    // The last document's later `</html>` (AC7: a document runs through its LAST one): markup
    // leads up to it and it ends its line — `</pre></body></html>`, never one in a sentence.
    const close = growing ? matchAt(HTML_CLOSE, text, lt) : undefined;
    if (close !== undefined && closesDocument(text, lt, lt + close.length)) {
      documents[documents.length - 1]!.end = lineStart + lt + close.length;
      return afterHtmlClose(text, lt + close.length);
    }
    // A doctype is a document's start when markup follows its declaration and it is not quoted
    // (`'<!doctype…'`, "(<!doctype html> …)", a `code span`). Followed by prose it is a mention;
    // followed by nothing, the reply ended on it (`endsOnOpening`).
    if (matchAt(DOCTYPE, text, lt) !== undefined && mayStartDocument(text, lt, freshFence)) {
      const declaration = matchAt(DOCTYPE_DECLARATION, text, lt);
      const next = declaration === undefined ? (terminated ? 'text' : 'end') : after(lineStart + lt + declaration.length);
      if (next === 'end' && endsOnOpening(text, lt)) fail('unclosed-document', line);
      if (next === 'markup' && declaration !== undefined) {
        state = { in: 'document', line, start: lineStart + lt, html: { at: 'markup' } };
        growing = false;
        return lt + declaration.length;
      }
    }
    return lt + 1;
  };

  /** A document's HTML from `at`. Answers where to read on; closes the document at its `</html>`. */
  const scanDocument = (document: Extract<ScanState, { in: 'document' }>, text: string, at: number, lineStart: number, terminated: boolean): number => {
    const html = document.html;
    switch (html.at) {
      case 'markup': {
        const lt = text.indexOf('<', at);
        if (lt === -1) return text.length;
        if (text.startsWith('<!--', lt)) {
          document.html = { at: 'comment' };
          return lt + 4;
        }
        const close = matchAt(HTML_CLOSE, text, lt);
        if (close !== undefined) {
          documents.push({ start: document.start, end: lineStart + lt + close.length });
          state = { in: 'prose' };
          growing = true;
          return afterHtmlClose(text, lt + close.length);
        }
        const tag = matchAt(TAG, text, lt);
        if (tag === undefined) return lt + 1;
        const name = tag.slice(1).toLowerCase();
        document.html = { at: 'tag', raw: RAW_TEXT_END.has(name) ? name : undefined, value: false, slash: false };
        return lt + tag.length;
      }
      case 'tag': {
        for (let i = at; i < text.length; i += 1) {
          const char = text[i]!;
          if (html.value) {
            if (char === ' ' || char === '\t') continue;
            html.value = false;
            if (char === '"' || char === "'") {
              document.html = { at: 'quoted', quote: char, raw: html.raw };
              return i + 1;
            }
          }
          if (char === '>') {
            // `<script src="x"/>` is read as closed, the way its author meant it: a browser reads
            // on to the next `</script>`, but an app whose LAST script is written so still runs,
            // and reading its tail as text would hide the document's end.
            document.html = html.raw === undefined || html.slash ? { at: 'markup' } : { at: 'raw', name: html.raw };
            return i + 1;
          }
          if (char === '=') html.value = true;
          if (char !== ' ' && char !== '\t') html.slash = char === '/';
        }
        return text.length;
      }
      case 'quoted': {
        const end = text.indexOf(html.quote, at);
        if (end === -1) return text.length;
        document.html = { at: 'tag', raw: html.raw, value: false, slash: false };
        return end + 1;
      }
      case 'comment': {
        const end = text.indexOf('-->', at);
        if (end === -1) return text.length;
        document.html = { at: 'markup' };
        return end + 3;
      }
      case 'raw': {
        const closer = RAW_TEXT_END.get(html.name)!;
        closer.lastIndex = at;
        const end = closer.exec(text);
        // `</script` as the reply's very last characters is not yet an end tag.
        if (end === null || (end.index + end[0].length === text.length && !terminated)) return text.length;
        document.html = { at: 'tag', raw: undefined, value: false, slash: false };
        return end.index + end[0].length;
      }
    }
  };

  /** The line's text, whatever the state: prose and documents hand over to each other mid-line. */
  const scanText = (text: string, lineStart: number, line: number, terminated: boolean): void => {
    let at = 0;
    // A doctype that begins a line while a document is still open begins a NEW document — the
    // one above it was abandoned. In markup that is plain. Inside a script (or any other text)
    // nothing is markup, with one exception: a doctype right under a line that opened a fence.
    // A fence does not open in the middle of a script; the draft was cut short, its fence
    // closed, and this is the revision.
    if (state.in === 'document' && (state.html.at === 'markup' || freshFence)) {
      const declaration = DOCTYPE_LINE.exec(text);
      if (declaration !== null && after(lineStart + declaration[0].length) === 'markup') {
        state = { in: 'document', line, start: lineStart + declaration[0].length - declaration[0].trimStart().length, html: { at: 'markup' } };
        at = declaration[0].length;
      }
    }
    while (at < text.length && fault === undefined) {
      at = state.in === 'document' ? scanDocument(state, text, at, lineStart, terminated) : scanProse(text, at, lineStart, line, terminated);
    }
  };

  const tail = reply.trimEnd();
  /** Where the reply's last line with text starts. */
  const tailStart = tail === '' ? -1 : tail.lastIndexOf('\n') + 1;

  let line = 0;
  for (let start = 0; fault === undefined; ) {
    const newline = reply.indexOf('\n', start);
    const terminated = newline !== -1;
    let end = terminated ? newline : reply.length;
    if (end > start && reply[end - 1] === '\r') end -= 1;
    const text = reply.slice(start, end);
    const kind = lineKind(text);
    const isTail = start === tailStart;
    if (isTail) tailFresh = freshFence;
    line += 1;

    // A marker run with no word: where a marker may come — in prose, in a block — it is one that
    // lost its word (or, as the reply's last line, was cut before it). In a document it is text.
    const garbled = kind === 'garbled' || (kind === 'run' && state.in !== 'document');
    const garbledAs: ReplyFaultReason = kind === 'run' && isTail ? 'cut-marker' : 'malformed-marker';

    if (state.in === 'search') {
      if (kind === 'divider') state = { in: 'replace', line: state.line, search: state.search, replace: [] };
      else if (kind === 'search') fail('nested-marker', line);
      else if (kind === 'replace') fail('missing-divider', line);
      else if (garbled) fail(garbledAs, line);
      else state.search.push(text);
    } else if (state.in === 'replace') {
      if (kind === 'replace') {
        edits.push({ oldString: state.search.join('\n'), newString: state.replace.join('\n') });
        state = { in: 'prose' };
      } else if (kind === 'search') fail('nested-marker', line);
      else if (garbled) fail(garbledAs, line);
      else state.replace.push(text);
    } else if (kind === 'search') {
      // In prose — or in a document that never closed: the document is dropped (a snippet
      // quoted before the edit), and the block is not read as part of it.
      state = { in: 'search', line, search: [] };
      growing = false;
    } else if (kind === 'replace' || garbled) {
      fail(kind === 'replace' ? 'stray-marker' : garbledAs, line);
    } else {
      if (kind === 'fence') readFence(text, state.in === 'document');
      else if (state.in === 'prose' && kind === 'divider') strayDivider ??= line;
      else if (state.in === 'prose' && isTail && CUT_SEARCH_LINE.test(text)) fail('cut-marker', line);
      scanText(text, start, line, terminated);
    }
    if (kind !== 'fence' && text.trim() !== '') freshFence = false;

    if (!terminated) break;
    start = newline + 1;
  }

  // The end of the reply, read as a token.
  if (state.in === 'search' || state.in === 'replace') fail('unclosed-block', state.line);
  else if (state.in === 'document') fail('unclosed-document', state.line);
  else {
    const lt = reply.lastIndexOf('<');
    if (lt !== -1 && CUT_DOCTYPE.test(reply.slice(lt))) {
      const lineStart = reply.lastIndexOf('\n', lt) + 1;
      const lineEnd = reply.indexOf('\n', lt);
      const text = reply.slice(lineStart, lineEnd === -1 ? reply.length : lineEnd);
      const at = lt - lineStart;
      if (mayStartDocument(text, at, tailFresh) && endsOnOpening(text, at)) fail('unclosed-document', lineOf(reply, lt));
    }
    if (edits.length > 0 && strayDivider !== undefined) fail('stray-marker', strayDivider);
  }

  const openFence = fence === undefined ? {} : { openFence: fence.info };
  if (fault !== undefined) return { edits: [], documents: [], fault, ...openFence };
  return { edits, documents: documents.map((span) => reply.slice(span.start, span.end)), ...openFence };
}

/** `pattern` (sticky) at exactly `at`: the matched text, or `undefined`. */
function matchAt(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

/** `at` is quoted rather than sent: right after a quote or an opening bracket, or inside a `code span`. */
function isQuoted(text: string, at: number): boolean {
  return (at > 0 && '\'"`([{'.includes(text[at - 1]!)) || inCodeSpan(text, at);
}

/**
 * A `</html>` at [`at`, `end`) that closes markup rather than being talked about: a tag or
 * nothing before it on its line, and after it nothing but the fence that closes there.
 */
function closesDocument(text: string, at: number, end: number): boolean {
  const before = text.slice(0, at).trimEnd();
  return (before === '' || before.endsWith('>')) && /^[ \t]*(?:`{3,}[ \t]*)?$/.test(text.slice(end));
}

/** Whether `at` sits inside a `code span` of its line: a backtick run closed by one as long. */
function inCodeSpan(text: string, at: number): boolean {
  let open = text.indexOf('`');
  while (open !== -1 && open < at) {
    const run = runOf(text, open);
    let close = text.indexOf('`', open + run);
    while (close !== -1 && runOf(text, close) !== run) close = text.indexOf('`', close + runOf(text, close));
    if (close === -1) return false;
    if (at < close) return true;
    open = text.indexOf('`', close + run);
  }
  return false;
}

function runOf(text: string, at: number): number {
  let length = 0;
  while (text[at + length] === '`') length += 1;
  return length;
}

const FAULT_WORDS: Record<ReplyFaultReason, (line: number) => string> = {
  'unclosed-block': (line) =>
    `The reply ended inside the edit block that starts on line ${line}: its ${EDIT_BLOCK_MARKERS.divider} or ${EDIT_BLOCK_MARKERS.replace} line never came.`,
  'cut-marker': (line) => `The reply ended inside an edit-block marker (line ${line}).`,
  'missing-divider': (line) =>
    `The edit block that closes on line ${line} has no ${EDIT_BLOCK_MARKERS.divider} line between its SEARCH part and its REPLACE part.`,
  'nested-marker': (line) =>
    `Line ${line} opens an edit block inside another one: the block before it is missing its ${EDIT_BLOCK_MARKERS.divider} or ${EDIT_BLOCK_MARKERS.replace} line.`,
  'stray-marker': (line) => `Line ${line} is an edit-block marker outside any block: its block is missing its ${EDIT_BLOCK_MARKERS.search} line.`,
  'malformed-marker': (line) =>
    `Line ${line} is not a clean edit-block marker: a marker line holds ${EDIT_BLOCK_MARKERS.search} or ${EDIT_BLOCK_MARKERS.replace} and nothing else.`,
  'unclosed-document': (line) => `The HTML document that starts on line ${line} has no closing </html> before the reply ends.`,
};

/** The fault in words for the model that made it — which line, what is missing. Names no tool (ADR-0066). */
export function describeReplyFault(fault: ReplyFault): string {
  return `${FAULT_WORDS[fault.reason](fault.line)} Nothing was changed.`;
}

export interface ParsedEditBlocks {
  /** The reply's edit blocks, in order — EMPTY when the reply is `incomplete`. */
  edits: EditOp[];
  /**
   * The reply is not a complete change: a block is damaged (a marker line missing, repeated,
   * out of order or garbled), or the reply ended inside a block, a marker or a document.
   * `fault` names which, and where. The well-formed blocks around it are NOT offered — they
   * are not the change the model asked for.
   *
   * A cut BETWEEN two blocks leaves no trace in the text; only the turn's stop reason shows it.
   */
  incomplete: boolean;
  fault?: ReplyFault;
}

/** The SEARCH/REPLACE blocks in a reply, in order: all of them well-formed, or none and the fault. */
export function parseEditBlocks(reply: string): ParsedEditBlocks {
  const { edits, fault } = scanReply(reply);
  return fault === undefined ? { edits, incomplete: false } : { edits: [], incomplete: true, fault };
}
