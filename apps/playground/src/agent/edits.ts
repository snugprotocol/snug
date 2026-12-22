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
// The second half of this file is the tool-free REPLY GRAMMAR: the frame token a turn is
// given (`mintFrameToken`) and the one pass that reads a framed reply's edit blocks and
// documents (`scanReply`), so that a damaged or cut-off reply has exactly one outcome — a
// named fault, and nothing to apply.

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
    if (found.level !== 'exact') {
      // A match that begins at a line break begins at the WHOLE break: in a CRLF file the CR
      // goes with it, or the file's break would be written after a CR that stayed behind.
      const { start, end } = replacement.span;
      if (text[start] === '\n' && text[start - 1] === '\r') replacement.span = { start: start - 1, end };
      replacement.text = inFileLineBreaks(text, replacement.span, replacement.text);
    }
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
 * - START, the line-endings rung: a needle whose FIRST line is only spaces or tabs says that
 *   line is blank — the match must begin where a file line begins (` \nfoo();` is not the end
 *   of `// keep this` followed by `foo();`). A needle that starts with the line break itself
 *   makes no such claim, exactly as at the exact rung.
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
  const startsBlank = /^[ \t]+\r?\n/.test(needle);
  for (const level of ['line-endings', 'indentation'] as const) {
    const stripIndent = level === 'indentation';
    const startsLine = stripIndent || startsBlank;
    const normalNeedle = normalize(needle, stripIndent).text;
    // A needle that is only whitespace has no tolerant reading: it would match everywhere.
    if (normalNeedle.trim() === '') return { kind: 'none' };
    const haystack = normalize(text, stripIndent);
    const spans: Span[] = [];
    for (const start of occurrences(haystack.text, normalNeedle)) {
      const end = start + normalNeedle.length;
      if (startsLine && start > 0 && haystack.text[start - 1] !== '\n') continue;
      if (endsLine && end < haystack.text.length && haystack.text[end] !== '\n') continue;
      // A blank first line is the file's WHOLE blank line, its own spaces included — they are
      // not left standing in front of the replacement.
      const from = startsBlank ? (start === 0 ? 0 : haystack.map[start - 1]! + 1) : haystack.map[start]!;
      spans.push({ start: from, end: haystack.map[end - 1]! + 1 });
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
  // (`lastIndexOf` reads a negative start as 0 and would find a line break AT offset 0.)
  const lineStart = span.start === 0 ? 0 : text.lastIndexOf('\n', span.start - 1) + 1;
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
// blocks, with prose and ``` fences around either. Text has no channel of its own for
// structure, and an app's code can hold anything — a `=======` line, a page that shows this
// very grammar — so a reply is FRAMED (AC7, row 15):
//
//   - THE TOKEN. The host mints a random token for the turn (`mintFrameToken`) that does not
//     occur in the app's code, and teaches the grammar with it in the turn's own text. A
//     marker is a WHOLE LINE that carries it (`frameMarkers`):
//
//         <<<<<<< SEARCH <token>
//         ======= <token>
//         >>>>>>> REPLACE <token>
//         ```html <token>          (opens the fence of a whole document)
//         END <token>
//
//     A line without THIS token is never a marker, whatever it looks like: `=======`, the
//     markers of the unframed grammar and the markers of another turn are TEXT — in a block's
//     SEARCH part, in its REPLACE part, in a document. And a line that carries the token is
//     STRUCTURE wherever it stands: it is exactly one of the five lines, or the reply is refused.
//   - THE END LINE. `END <token>` comes once, after the last block or after a whole
//     document's closing fence. A reply without it is NOT A COMPLETE CHANGE, whatever else it
//     parses as — which is how a cut is seen from the text alone: between two blocks, after a
//     draft, at a page's inner `</html>`. Everything after the end line is prose and is not read.
//   - BLOCKS: ALL WELL-FORMED, OR NONE. Before the end line the block markers spell
//     (SEARCH DIVIDER REPLACE)*; any other order is a named fault and nothing is applied.
//   - A DOCUMENT IN THE FRAME'S OWN FENCE IS EXACT. From the line ```html <token> to the end
//     line (or the next line that carries the token) NOTHING is read: a doctype, a `</html>`,
//     a fence, a block of any grammar is the page's text. What stands there must be ONE
//     complete document — a doctype first, `</html>` last, then at most its closing fence —
//     or the reply is refused (`incomplete-document`). The LAST such fence is the document: a
//     draft before it, however it ended, is not.
//   - BLOCKS OR A DOCUMENT, NEVER BOTH. A reply that holds a complete edit block AND a
//     complete document before its end line is refused by name: the reader does not pick one.
//   - A MARKER THAT LOST ITS TOKEN is not skipped as prose while the blocks that kept theirs
//     apply: in the prose around blocks, a line that begins like a SEARCH or REPLACE marker
//     refuses the reply (`unframed-marker`), and so does a block whose REPLACE part would ADD
//     such lines to the app (two blocks merged by three lost tokens). It opens and closes
//     nothing — a block's text and a document's may hold the same line.
//
// So a reply that uses the frame for anything — a block, a document fence — is read by
// `scanFramed`, where prose is prose and nothing is found by reading HTML.
//
// A framed reply that holds NO line with the token but its end line sent a document the old
// way (a plain ```html fence, or bare — small models forget). It is still accepted, and is
// found the way an unframed reply's document is: by `scanLines`, the reader below, which reads
// the text as HTML reads it. That reading is a set of judgements, not a grammar — its known
// limits are listed where it is defined — which is why the frame has a fence of its own.
//
// WITHOUT A TOKEN — a brain that was given none — only a whole document is read, by the same
// `scanLines`: no line is a marker, and no edit is ever offered.
//
// `scanLines` reads the text ONCE, line by line, with one state: in prose or in a document
// (and, for a text that holds the token, in a block). What a document is there:
//
//   - A DOCUMENT starts at a doctype that markup follows — one the reply SENDS, not one it
//     talks about: in a sentence, in quotes, in a `code span` or in a string of someone's code
//     it is a mention (`doctypeAt`, `isQuoted`). Up to its `</html>` the text is read as HTML
//     reads it: inside a `<script>`, a `<style>`, a `<textarea>`, a comment or a quoted
//     attribute value NOTHING is markup — a `</html>` or a whole inner document there is text.
//     Its `</html>` is one that sits where a closing tag goes (`reachHtmlClose`), and the LAST
//     such one (AC7): markup that goes on after it shows it was not (`afterHtmlClose`). A
//     document is one unit: fences and prose inside it are its text. One that never reaches its
//     `</html>` is dropped when another unit begins after it — a SEARCH marker (a quoted
//     snippet, then the edit), or a later document where the reply's structure shows the first
//     was abandoned (its fence closed; a new fence opened above the later one) — and is the
//     reply's fault when nothing does. A later document with NO such sign may be the first
//     one's own text (a page showing an unescaped sample): `nested-document`, never a merge.
//   - FENCES are wrapping, not structure: a document is found fenced under any label, glued to
//     its fence, or bare. A fence says where the document inside it stops — its last `</html>`
//     before the fence closes — and two things more: a draft cut short inside a script is
//     followed by its revision under a newly opened fence (`scanText`), and a page that sits
//     right under a line that opens a string, in a fence labelled as some language's code, is
//     that code's string — the app only when the reply sends no other document
//     (`STRING_OPENER`).
//   - A complete document after another is its revision — fenced or bare, an illustration
//     included: the later one is the reply's last word.
//   - A BARE document followed at once by a block-level tag (prose that begins `<details>`)
//     is not known to have ended, with a frame or without: a fault.
//
// A FRAMED reply's text is known to be whole — its end line says so — so the end of that text
// settles what was open: a block or a document that never closed is the fault, and a document
// whose `</html>` came ends there, whatever trailed it.
//
// An UNFRAMED reply has no such line, and the end of its text is read as a token instead: a
// reply that ends inside a document — or on the opening of one (`<!doctype html>`, a `<` on
// its own line; in the middle of a sentence, once a complete document came before it; under
// an ```html fence it had just opened after one), or on closing tags that trail a bare
// document's `</html>` — was cut there, and is a fault, never the earlier draft. What no
// reader can see there, because the text IS a finished reply: a cut BETWEEN two documents
// (the draft is answered), and a cut exactly at an inner `</html>` in a page's own markup.
// Those are the cuts the frame exists for: a brain that can be given a token is given one.

/**
 * The stems of the tool-free grammar's marker lines — one home, so the instruction
 * (`renderReplyFrame`) and the parser (`scanReply`) cannot drift. A stem alone is NOT a
 * marker: a marker line is a stem, a space and the turn's token (`frameMarkers`).
 */
export const EDIT_BLOCK_MARKERS = {
  search: '<<<<<<< SEARCH',
  divider: '=======',
  replace: '>>>>>>> REPLACE',
  open: '```html',
  end: 'END',
} as const;

declare const frameTokenBrand: unique symbol;
/**
 * A turn's frame token. Only `mintFrameToken` makes one, so a reply cannot be read against a
 * string nobody checked against the app's code.
 */
export type FrameToken = string & { readonly [frameTokenBrand]: true };

/** No vowels and no `Y`: a run of these spells no word. */
const TOKEN_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
/** No `0` and no `1`, which read as letters. */
const TOKEN_DIGITS = '23456789';
const TOKEN_ALPHABET = `${TOKEN_LETTERS}${TOKEN_DIGITS}`;
const TOKEN_LENGTH = 8;
/** Tokens tried at one length before the next ones are `TOKEN_GROWTH` characters longer. */
const TOKEN_TRIES_PER_LENGTH = 4;
const TOKEN_GROWTH = 4;

/** Unpredictable to the app whose code the token must not occur in. */
const secureRandom = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

/**
 * A frame token for one turn on an app whose current code is `html` (`''` for a first build).
 *
 * At least 8 characters of a fixed alphabet — a consonant, then consonants and digits, then a
 * digit — so it is not a word, a number or an identifier a model would write on its own; and
 * regenerated until it does not occur ANYWHERE in `html`, so no line of the app, copied into
 * a reply, is a marker of this turn. The token is volatile: it belongs in the turn's own
 * text, never in a cached system layer.
 *
 * `random` answers numbers in [0, 1) (tests pass a seeded one). The loop always ends: every
 * few refusals the token grows, and one longer than the html cannot occur in it.
 */
export function mintFrameToken(html: string, random: () => number = secureRandom): FrameToken {
  const pick = (alphabet: string): string => {
    const at = Math.floor(random() * alphabet.length);
    return alphabet.charAt(at >= 0 && at < alphabet.length ? at : 0);
  };
  for (let attempt = 0; ; attempt += 1) {
    const length = TOKEN_LENGTH + TOKEN_GROWTH * Math.floor(attempt / TOKEN_TRIES_PER_LENGTH);
    let token = pick(TOKEN_LETTERS);
    while (token.length < length - 1) token += pick(TOKEN_ALPHABET);
    token += pick(TOKEN_DIGITS);
    if (!html.includes(token)) return token as FrameToken;
  }
}

/** The five marker lines of a turn, each exactly as a reply writes it. */
export interface FrameMarkers {
  search: string;
  divider: string;
  replace: string;
  /** Opens the fence of a whole document. */
  open: string;
  end: string;
}

export function frameMarkers(token: FrameToken): FrameMarkers {
  return {
    search: `${EDIT_BLOCK_MARKERS.search} ${token}`,
    divider: `${EDIT_BLOCK_MARKERS.divider} ${token}`,
    replace: `${EDIT_BLOCK_MARKERS.replace} ${token}`,
    open: `${EDIT_BLOCK_MARKERS.open} ${token}`,
    end: `${EDIT_BLOCK_MARKERS.end} ${token}`,
  };
}

/** Why a reply is not a complete change. */
export type ReplyFaultReason =
  /** A framed reply with no end line: it was cut short, or the line was left out (`line`: where the text stops). */
  | 'no-end-line'
  /** The end line came inside an edit block (`line`: its SEARCH marker). */
  | 'unclosed-block'
  /** A REPLACE marker with no divider before it in its block. */
  | 'missing-divider'
  /** A second divider in one block: under a frame it carries the token, so it is not replacement text. */
  | 'repeated-divider'
  /** A SEARCH marker inside a block: the block before it lost its divider or its REPLACE marker. */
  | 'nested-marker'
  /** A divider or a REPLACE marker outside any block: its block lost its SEARCH marker. */
  | 'stray-marker'
  /** A line that carries the token and is not exactly a marker line: `<<<<<<< SEARCH index.html <token>`, the token in a sentence. */
  | 'malformed-marker'
  /**
   * A line that begins like a SEARCH or REPLACE marker without the token: in the prose around
   * blocks, or in a REPLACE part that holds more of them than its SEARCH part.
   */
  | 'unframed-marker'
  /** A ```html <token> fence that does not hold one complete document closed right before the end line (`line`: its opening line). */
  | 'incomplete-document'
  /** A complete edit block and a complete document in one reply (`line`: where the second of them begins). */
  | 'blocks-and-document'
  /** The reply ended inside a document, or on the opening of one (`line`: where the document starts). */
  | 'unclosed-document'
  /** A document starts inside one that has not reached its `</html>` and was not plainly abandoned (`line`: the inner doctype). */
  | 'nested-document';

export interface ReplyFault {
  reason: ReplyFaultReason;
  /** 1-based line of the reply where the fault shows. */
  line: number;
}

export interface ReplyScan {
  /** The complete edit blocks, in order. EMPTY when `fault` is set, and whenever no token was given. */
  edits: EditOp[];
  /**
   * The complete documents the reply sends, in order, each in the reply's own bytes — a page
   * inside someone's code only when it sends no other. EMPTY when `fault` is set.
   */
  documents: string[];
  /** The reply is not a complete change: nothing in it may be applied. */
  fault?: ReplyFault;
  /** The text ends inside a ``` fence with this info string (lower case; `''` for a plain fence). */
  openFence?: string;
}

/**
 * The four marker lines, the word after each stem captured: a marker of THIS turn when that
 * word is its token (`lineKind`). A run of five to nine is forgiven — models miscount seven.
 */
const SEARCH_LINE = /^[ \t]*<{5,9}[ \t]*SEARCH[ \t]+(\S+)[ \t]*$/;
const DIVIDER_LINE = /^[ \t]*={5,9}[ \t]+(\S+)[ \t]*$/;
const REPLACE_LINE = /^[ \t]*>{5,9}[ \t]*REPLACE[ \t]+(\S+)[ \t]*$/;
const END_LINE = /^[ \t]*END[ \t]+(\S+)[ \t]*$/;
const OPEN_LINE = /^[ \t]*`{3,}[ \t]*html[ \t]+(\S+)[ \t]*$/i;
/** A fence line with no info string: what closes a fence. */
const BARE_FENCE_LINE = /^[ \t]*`{3,}[ \t]*$/;
/** A line that begins a document — glued to a fence opener or not. Used only to REFUSE (blocks beside an unframed page). */
const DOCTYPE_LINE = /^[ \t]*(?:`{3,}[^`<\s]*[ \t]*)?<!doctype\s+html/i;
const HTML_CLOSE_IN_LINE = /<\/html[ \t]*>/i;
/** `</html>` as the last thing in a text. */
const HTML_CLOSE_LAST = /<\/html[ \t]*>$/i;
/**
 * A line that begins like a SEARCH or REPLACE marker: a run of five or more angle brackets,
 * then the word, in any case, whatever comes after — in a markdown quote too. Read only where
 * the line does NOT carry the token: a marker of the unframed grammar or of another turn, or
 * one whose token was dropped or cut short. `<<<<<<< SEARCHING for more`, `<<<<<<< HEAD`,
 * `>>>>>>> feature/x`, a bare `=======` or `<<<<<<<`: prose.
 */
const UNFRAMED_MARKER_LINE = /^[ \t]*(?:>[ \t]+)*(?:<{5,}[ \t]*SEARCH|>{5,}[ \t]*REPLACE)(?![A-Za-z0-9_])/i;
/**
 * Three or more backticks and an info string that holds none (CommonMark's fence) — and no
 * `<`: "```html<!doctype html>" is a document whose line break went missing (`GLUED_FENCE`).
 */
const FENCE_LINE = /^[ \t]*(`{3,})([^`<]*)$/;
/** A fence opener with markup glued to it: the fence opens, and the line's text starts after it. */
const GLUED_FENCE = /^[ \t]*(`{3,})([^`<\s]*)[ \t]*(?=<)/;
/** A fence run right after a `</html>` on its line: the fence closes there. */
const FENCE_TAIL = /[ \t]*`{3,}/y;
const MAY_BE_STRUCTURE = /^[ \t]*[<>=`]/;
const ONE_LINE_COMMENT = /^[ \t]*<!--.*-->[ \t]*$/;

const DOCTYPE = /<!doctype\s+html/iy;
/** The whole declaration — it may run over a line break (the XHTML doctypes do) and holds no `<`. */
const DOCTYPE_DECLARATION = /<!doctype\s+html[^<>]*>/iy;
/** A declaration the reply ends inside: nothing after `html`, or (the start of) a legacy identifier. */
const DOCTYPE_UNFINISHED =
  /<!doctype\s+html\s*(?:P(?:U(?:B(?:L(?:I(?:C(?![a-z])[^<>]*)?)?)?)?)?|S(?:Y(?:S(?:T(?:E(?:M(?![a-z])[^<>]*)?)?)?)?)?)?$/iy;
/** `<`, `<!doc`, `<!doctype ht` — a doctype the reply ended in the middle of. */
const CUT_DOCTYPE = /^<(?:!(?:d(?:o(?:c(?:t(?:y(?:p(?:e(?:\s+(?:h(?:t(?:ml?)?)?)?)?)?)?)?)?)?)?)?)?$/i;
/**
 * What a document's markup begins with when its doctype stands in the middle of a sentence:
 * the root element's tag — or, when a model leaves the optional `<html>` out, the first tag
 * of its head or its body tag. Not any tag: "I kept <!doctype html>⏎<details>…" is prose.
 * (Under a doctype that begins its line, any element's tag will do.)
 */
const DOCUMENT_OPEN = /<(?:html|head|body|meta|title|link|style|script|base)[\s>/]/iy;
/** `<`, `<ht`, `<!-` — the reply ends on what may be that tag, or a comment before it. */
const CUT_DOCUMENT_OPEN = /<(?:[a-z]{0,6}|!-?)$/iy;
const HTML_CLOSE = /<\/html[ \t]*>/iy;
const TAG = /<\/?[a-z][^\s/>]*/iy;
/** A `</html>` that is not the end of a quoted string. */
const UNQUOTED_HTML_CLOSE = /<\/html[ \t]*>(?!['"`])/gi;
/** An end tag, up to the end of its name. */
const CLOSING_TAG_NAME = /<\/[a-z][^\s/>]*/iy;
const OPENING_TAG = /<[a-z]/iy;
/** Elements that mark up a phrase — what a sentence after the document may hold (`<b>Note:</b> done`). */
const PHRASING = new Set(['a', 'abbr', 'b', 'br', 'code', 'em', 'i', 'kbd', 'mark', 's', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
const ANY_TAG = /<\/?([a-z][^\s/>]*)/gi;
/** A fence closed at the end of its last code line (`x = 1;```), not on a line of its own. */
const GLUED_FENCE_CLOSE = /`{3,}[ \t]*$/;
/**
 * Fence labels under which a page is a page: none, HTML and its kin, markdown. Under any
 * other label the fence holds some language's code.
 */
const MARKUP_LABEL = /^$|html|htm|xml|svg|markdown|^md$/;
/**
 * A line of code that ends by OPENING a string that runs over the next lines: triple quotes
 * (Python, Java, C#), a heredoc (`<<'EOF'`, `<<~HTML`, `<<<HTML`), a YAML block scalar
 * (`page: |`). A page right under such a line, in a code fence, is that code's string —
 * `embedded`: the app only when the reply sends no other document (a Flask template explained
 * after the app never replaces it; a heredoc that writes index.html, alone, is the app).
 * Believed only inside a code fence: in prose "1 << n" and "the page: |" are sentences.
 */
const STRING_OPENER = /(?:"""|'''|<<[<~-]?[ \t]*['"]?[A-Za-z_]\w*['"]?(?:[ \t]*>[ \t]*\S+)?;?|:[ \t]*[|>][+-]?)[ \t]*$/;

const NON_SPACE = /\S/g;
/** What makes the text after it a quotation: a quote, or the bracket of a call or a list. */
const QUOTES_BEFORE = '\'"`([{';
/**
 * Elements whose content is text up to their own end tag — the HTML parser's rule, not a guess.
 * Only the ones an app's text can sit in; the list errs short, because an element wrongly
 * read as text would hide the document's real end.
 */
const RAW_TEXT_END: ReadonlyMap<string, RegExp> = new Map(
  ['script', 'style', 'textarea', 'title'].map((name) => [name, new RegExp(`</${name}(?=[\\s/>]|$)`, 'gi')]),
);

/**
 * `search`, `divider`, `replace`: a marker line of this turn. `garbled`: a line that carries
 * the token and is not exactly a marker line. `unframed`: a line that begins like a SEARCH or
 * REPLACE marker and does not carry it. Without a token every line is a `fence` or `text`.
 */
type LineKind = 'search' | 'divider' | 'replace' | 'garbled' | 'unframed' | 'fence' | 'text';

function lineKind(text: string, token: FrameToken | undefined): LineKind {
  if (token !== undefined && text.includes(token)) {
    if (SEARCH_LINE.exec(text)?.[1] === token) return 'search';
    if (DIVIDER_LINE.exec(text)?.[1] === token) return 'divider';
    if (REPLACE_LINE.exec(text)?.[1] === token) return 'replace';
    return 'garbled';
  }
  if (!MAY_BE_STRUCTURE.test(text)) return 'text';
  if (token !== undefined && UNFRAMED_MARKER_LINE.test(text)) return 'unframed';
  return FENCE_LINE.test(text) ? 'fence' : 'text';
}

/**
 * Where a framed reply's end line starts: the FIRST whole line `END <token>` (edge white space
 * and a CR aside), or -1. Only lines that hold the token are looked at, each once.
 */
function endLineStart(reply: string, token: FrameToken): number {
  for (let at = reply.indexOf(token); at !== -1; ) {
    const start = reply.lastIndexOf('\n', at) + 1;
    const newline = reply.indexOf('\n', at);
    const end = newline === -1 ? reply.length : newline;
    const line = reply.slice(start, end > start && reply[end - 1] === '\r' ? end - 1 : end);
    if (END_LINE.exec(line)?.[1] === token) return start;
    if (newline === -1) break;
    at = reply.indexOf(token, newline + 1);
  }
  return -1;
}

/** The 1-based number of the last line of `text` that holds anything (1 for an empty text). */
function lastLineOf(text: string): number {
  const held = text.trimEnd();
  let lines = 1;
  for (let at = held.indexOf('\n'); at !== -1; at = held.indexOf('\n', at + 1)) lines += 1;
  return lines;
}

/** One line of the reply, as the scan reads it. */
interface Line {
  text: string;
  /** 1-based. */
  number: number;
  /** Its offset in the reply. */
  start: number;
  /** A line break follows it. */
  terminated: boolean;
  /** Where its own text begins: past its indentation, and past a fence opener glued to it. */
  lead: number;
  /** The line right above ends inside an open template literal. */
  quotedAbove: boolean;
  /** Its `code spans`, found on first use. */
  spans?: Span[];
  /** The last search for an unquoted `</html>` on it: from where, and where it ended (-1: none). */
  closeSearch?: { from: number; found: number; end: number };
}

/** Where the scan is inside a document's HTML. Only `markup` reads tags. */
type HtmlState =
  | { at: 'markup' }
  /**
   * Inside a tag (the doctype declaration is read as one). `raw`: the raw-text element it
   * opens. `value`: an `=` was just read, so a quote now opens a quoted value. `slash`: the
   * last character was `/` (`<script src="x"/>`).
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
  /**
   * `fenced`: it began inside a fence; `left`: a line in its text has closed that fence, as far
   * as the text goes; `inner`: a fence a later line in its text opened. (Fence lines INSIDE a
   * document are its text — a prompt template in a script — unless the document turns out to
   * have been abandoned there: only then do they count for the reply. See `leaveDocument`.)
   * `embedded`: it began right under a string opener in a code fence (`STRING_OPENER`).
   * `opened`: the names of the elements its markup has opened. `ticks`: the backticks in the
   * script being read (odd: inside a template literal). `closedAt`: where its `</html>` ended,
   * while it is not yet known to be the last one; `trailing`: text of its own, or a closing
   * tag, has followed that `</html>`.
   */
  | {
      in: 'document';
      line: number;
      start: number;
      html: HtmlState;
      fenced: boolean;
      left: boolean;
      inner?: { ticks: number; info: string };
      embedded: boolean;
      opened: Set<string>;
      ticks: number;
      closedAt?: number;
      trailing: boolean;
    };

/**
 * One pass over a tool-free reply: its complete edit blocks and documents, or the fault.
 *
 * With the turn's `token` the reply is read as FRAMED: no end line, no change — decided
 * before anything else is read — and only what stands before the end line is read at all.
 * Without one, only whole documents are read.
 */
export function scanReply(reply: string, token?: FrameToken): ReplyScan {
  if (token === undefined) return scanLines(reply, undefined);
  const end = endLineStart(reply, token);
  if (end === -1) return { edits: [], documents: [], fault: { reason: 'no-end-line', line: lastLineOf(reply) } };
  const body = reply.slice(0, end);
  // The frame is used for something: read by the frame alone. Else the reply sent a document
  // the old way, and it is found as an unframed reply's is — in a text known to be whole.
  return body.includes(token) ? scanFramed(body, token) : scanLines(body, token);
}

type FramedLineKind = 'search' | 'divider' | 'replace' | 'open' | 'garbled' | 'unframed' | 'text';

function framedLineKind(text: string, token: FrameToken): FramedLineKind {
  if (text.includes(token)) {
    if (SEARCH_LINE.exec(text)?.[1] === token) return 'search';
    if (DIVIDER_LINE.exec(text)?.[1] === token) return 'divider';
    if (REPLACE_LINE.exec(text)?.[1] === token) return 'replace';
    if (OPEN_LINE.exec(text)?.[1] === token) return 'open';
    return 'garbled';
  }
  return MAY_BE_STRUCTURE.test(text) && UNFRAMED_MARKER_LINE.test(text) ? 'unframed' : 'text';
}

/**
 * `unframed`: the lines in the part so far that begin like a SEARCH or REPLACE marker without
 * the token — text, counted (`addsAt`: the first one in the REPLACE part).
 */
type FramedState =
  | { in: 'prose' }
  | { in: 'search'; line: number; search: string[]; unframed: number }
  | { in: 'replace'; line: number; search: string[]; replace: string[]; unframed: number; added: number; addsAt?: number }
  /** In a document's fence: `from` is where its content starts in the body. */
  | { in: 'fence'; line: number; from: number };

/**
 * A framed reply's body — the text before its end line, which holds at least one line with
 * the token — read by the frame alone. The lines that carry the token are the whole
 * structure: block markers and document fences. Everything else is a block's text, a
 * document's text, or prose, and none of it is interpreted — with two exceptions that can
 * only REFUSE: a marker that lost its token (see the grammar), and, beside edit blocks, prose
 * that holds an unframed page from its doctype to a `</html>` (blocks or a document, never both).
 */
function scanFramed(body: string, token: FrameToken): ReplyScan {
  const edits: EditOp[] = [];
  /** The last document fence: where it opened, and its content's span in the body. */
  let fenced: { line: number; from: number; to: number } | undefined;
  let firstBlock: number | undefined;
  /** In the prose since the last block: the line a doctype begins on, and the one of a page that also reached a `</html>`. */
  let doctypeAt: number | undefined;
  let unframedPage: number | undefined;
  let state = { in: 'prose' } as FramedState;
  let fault = undefined as ReplyFault | undefined;
  const fail = (reason: ReplyFaultReason, line: number): void => {
    fault ??= { reason, line };
  };

  let number = 0;
  for (let start = 0; fault === undefined; ) {
    const newline = body.indexOf('\n', start);
    const terminated = newline !== -1;
    let end = terminated ? newline : body.length;
    if (end > start && body[end - 1] === '\r') end -= 1;
    const text = body.slice(start, end);
    const kind = framedLineKind(text, token);
    const marker = kind !== 'text' && kind !== 'unframed';
    number += 1;

    // Any line that carries the token ends a document's fence: its content stops above it.
    if (state.in === 'fence' && marker) {
      fenced = { line: state.line, from: state.from, to: start };
      state = { in: 'prose' };
    }

    if (state.in === 'fence') {
      // The document's text: not read.
    } else if (state.in === 'search') {
      if (kind === 'divider') state = { in: 'replace', line: state.line, search: state.search, replace: [], unframed: state.unframed, added: 0 };
      else if (kind === 'search' || kind === 'open') fail('nested-marker', number);
      else if (kind === 'replace') fail('missing-divider', number);
      else if (kind === 'garbled') fail('malformed-marker', number);
      else {
        if (kind === 'unframed') state.unframed += 1;
        state.search.push(text);
      }
    } else if (state.in === 'replace') {
      if (kind === 'replace') {
        // Marker lines the edit would ADD to the app: two blocks merged by lost tokens.
        if (state.added > state.unframed) fail('unframed-marker', state.addsAt ?? number);
        edits.push({ oldString: state.search.join('\n'), newString: state.replace.join('\n') });
        state = { in: 'prose' };
      } else if (kind === 'search' || kind === 'open') fail('nested-marker', number);
      else if (kind === 'divider') fail('repeated-divider', number);
      else if (kind === 'garbled') fail('malformed-marker', number);
      else {
        if (kind === 'unframed') {
          state.added += 1;
          state.addsAt ??= number;
        }
        state.replace.push(text);
      }
    } else if (kind === 'search') {
      state = { in: 'search', line: number, search: [], unframed: 0 };
      firstBlock ??= number;
      // A doctype quoted above the block and never finished is a snippet, not a page.
      doctypeAt = undefined;
    } else if (kind === 'open') {
      state = { in: 'fence', line: number, from: terminated ? newline + 1 : body.length };
    } else if (kind === 'divider' || kind === 'replace') {
      fail('stray-marker', number);
    } else if (kind === 'garbled') {
      fail('malformed-marker', number);
    } else if (kind === 'unframed') {
      fail('unframed-marker', number);
    } else {
      if (doctypeAt === undefined && DOCTYPE_LINE.test(text)) doctypeAt = number;
      if (doctypeAt !== undefined && HTML_CLOSE_IN_LINE.test(text)) unframedPage ??= doctypeAt;
    }

    if (!terminated) break;
    start = newline + 1;
  }

  if (state.in === 'search' || state.in === 'replace') fail('unclosed-block', state.line);
  if (state.in === 'fence') fenced = { line: state.line, from: state.from, to: body.length };
  if (fault !== undefined) return { edits: [], documents: [], fault };

  const page = fenced ?? (unframedPage !== undefined ? { line: unframedPage } : undefined);
  if (firstBlock !== undefined && edits.length > 0 && page !== undefined) {
    return { edits: [], documents: [], fault: { reason: 'blocks-and-document', line: Math.max(firstBlock, page.line) } };
  }
  if (fenced === undefined) return { edits, documents: [] };
  const html = fencedDocument(body.slice(fenced.from, fenced.to));
  if (html === undefined) return { edits: [], documents: [], fault: { reason: 'incomplete-document', line: fenced.line } };
  return { edits, documents: [html] };
}

/**
 * The document a ```html <token> fence holds, or `undefined` when what stands there is not
 * one complete document: blank lines and comments, a doctype, the page, `</html>`, blank
 * lines, and at most the closing fence. The page comes back in the reply's own bytes.
 */
function fencedDocument(content: string): string | undefined {
  let end = content.trimEnd().length;
  const lastLine = content.lastIndexOf('\n', end - 1) + 1;
  if (BARE_FENCE_LINE.test(content.slice(lastLine, end))) end = content.slice(0, lastLine).trimEnd().length;
  let start = 0;
  for (;;) {
    NON_SPACE.lastIndex = start;
    const next = NON_SPACE.exec(content)?.index ?? end;
    if (next >= end) return undefined;
    start = next;
    if (!content.startsWith('<!--', start)) break;
    const close = content.indexOf('-->', start + 4);
    if (close === -1 || close >= end) return undefined;
    start = close + 3;
  }
  if (matchAt(DOCTYPE, content, start) === undefined) return undefined;
  // (`</html>` is 7 characters; white space inside the tag is forgiven up to a short tail.)
  return HTML_CLOSE_LAST.test(content.slice(Math.max(start, end - 32), end)) ? content.slice(start, end) : undefined;
}

/**
 * The pass that reads a document out of text AS HTML READS IT. `reply` is the whole text to
 * read: an unframed reply (`token` undefined), or the body of a framed reply that used the
 * frame for nothing but its end line — a text known to be whole. (A body that holds the token
 * is `scanFramed`'s, so under `scanReply` the marker branches below are never reached; they
 * stay correct for a direct caller.)
 *
 * KNOWN LIMITS — where this reading installs a page the model did not send, on a complete
 * reply (an independent probe, 2026-12-21; each is exact in the frame's own fence, which is
 * why that fence exists):
 * - a page whose ONE template literal holds two fenced examples, the second a whole page:
 *   the example is answered (a bare fence line in the page's text reads as its fence closing);
 * - a page that shows a fenced sample in its markup (`<pre>`), or ends a sentence on a
 *   `</html>` line: the page is cut at that inner `</html>`;
 * - an inner `</html>` followed by an unescaped inner doctype: the two are merged
 *   (`nested-document` refuses only while the outer page has reached no `</html>`);
 * - a draft cut inside a script, a title or a tag, then a BARE revision: merged;
 * - a revision sent without its doctype: the draft before it is answered.
 * And three shapes of hostile input are read in more than linear time (`holdsOwnTag` per tag
 * after a `</html>`; the comment loop in `doctypeAt`; `codeSpans` on backtick runs of rising
 * length): seconds at 100 KB.
 */
function scanLines(reply: string, token: FrameToken | undefined): ReplyScan {
  const framed = token !== undefined;
  const edits: EditOp[] = [];
  const documents: (Span & { embedded: boolean; line: number })[] = [];
  /** The line the first edit block opens on. */
  let firstBlock: number | undefined;
  // `state`, `fence` and `fault` change inside the helpers below, which control-flow analysis
  // cannot see: declared wide, so a check after a helper ran is not narrowed away.
  let state = { in: 'prose' } as ScanState;
  let fence = undefined as { ticks: number; info: string } | undefined;
  /** The line above (blank lines and one-line comments aside) OPENED a fence. */
  let freshFence = false;
  /** The line above ended inside an open template literal. */
  let quotedAbove = false;
  /** The line above ended by opening a string that runs on (`STRING_OPENER`). */
  let stringAbove = false;
  /** The last search for `-->`: from where, and what it found — one scan answers the ones after it. */
  let commentSearch = { from: -1, found: -1 };
  let fault = undefined as ReplyFault | undefined;

  const fail = (reason: ReplyFaultReason, line: number): void => {
    fault ??= { reason, line };
  };

  /** The first character at or after `offset` that is not white space, or -1 at the reply's end. */
  const nextText = (offset: number): number => {
    NON_SPACE.lastIndex = offset;
    return NON_SPACE.exec(reply)?.index ?? -1;
  };

  /**
   * A ``` line in prose. A bare one at least as long closes the open fence; any other opens
   * one — a labelled line under an open fence too: a reply wrapped in ```markdown still holds
   * its ```html block.
   */
  const readFence = (ticks: number, label: string): void => {
    const info = label.trim();
    const closes = fence !== undefined && info === '' && ticks >= fence.ticks;
    fence = closes ? undefined : { ticks, info: (info.split(/\s+/)[0] ?? '').toLowerCase() };
    freshFence = !closes;
    quotedAbove = false;
  };

  /**
   * A ``` line inside a document: the document's text, read for what it WOULD mean if the
   * document was abandoned above it — it closes the fence the document began in, or opens (or
   * closes) one of its own. The reply's fence is not touched: a page whose script holds a
   * fenced example is still inside its fence when its `</html>` comes. A labelled line under
   * an open fence is markdown's "text inside the fence".
   */
  const readDocumentFence = (document: Extract<ScanState, { in: 'document' }>, ticks: number, label: string): void => {
    const info = label.trim();
    const open = document.inner ?? (document.fenced && !document.left ? fence : undefined);
    freshFence = false;
    if (open === undefined) {
      document.inner = { ticks, info: (info.split(/\s+/)[0] ?? '').toLowerCase() };
      freshFence = true;
    } else if (info === '' && ticks >= open.ticks) {
      if (document.inner === undefined) document.left = true;
      delete document.inner;
      // A fence that opens right under an open template literal is part of that string; one
      // that CLOSES ends whatever was above it.
      quotedAbove = false;
    }
  };

  /**
   * The open document was abandoned (another unit begins while it never reached its end): the
   * fence lines in its text were the reply's after all.
   */
  const leaveDocument = (document: Extract<ScanState, { in: 'document' }>): void => {
    if (document.inner !== undefined) fence = document.inner;
    else if (document.left) fence = undefined;
  };

  /** Where the first `-->` at or after `from` is, or -1. */
  const commentEnd = (from: number): number => {
    const known = commentSearch.from !== -1 && from >= commentSearch.from && (commentSearch.found === -1 || from <= commentSearch.found);
    if (!known) commentSearch = { from, found: reply.indexOf('-->', from) };
    return commentSearch.found;
  };

  /**
   * Whether a text that ENDS on the opening of a document — a doctype with nothing after it,
   * a partial one, a lone `<` — stopped inside that document. On a line of its own it is a
   * document starting. In the middle of a sentence it is what a mention looks like too ("start
   * the file with <!doctype html>"): in an unframed reply it counts when a complete document
   * came before it — the reply may have been starting its revision, and the earlier one must
   * not be answered instead; a framed reply's text is whole, so there it is the mention.
   */
  const endsOnOpening = (line: Line, at: number): boolean =>
    at === line.lead || (!framed && (documents.length > 0 || (state.in === 'document' && state.closedAt !== undefined)));

  /**
   * What a doctype at column `at` is: the START of a document, the place the reply ENDED, or
   * text. It starts a document when
   * - it is not quoted (`isQuoted`: a string in someone's code, a `code span`, a bracket);
   * - markup follows its declaration (comments aside) — followed by prose it is a mention;
   * - it begins its line — or, in the middle of a sentence, a document's FIRST tag follows it
   *   (`DOCUMENT_OPEN`: "I kept <!doctype html>⏎<details>…" is prose) and its line goes on as
   *   the document and nothing else (`inSentence`).
   */
  const doctypeAt = (line: Line, at: number): 'start' | 'ended' | 'text' => {
    if (matchAt(DOCTYPE, line.text, at) === undefined || isQuoted(line, at)) return 'text';
    const offset = line.start + at;
    const ended = endsOnOpening(line, at) ? 'ended' : 'text';
    DOCTYPE_DECLARATION.lastIndex = offset;
    const declaration = DOCTYPE_DECLARATION.exec(reply);
    if (declaration === null) {
      DOCTYPE_UNFINISHED.lastIndex = offset;
      return DOCTYPE_UNFINISHED.test(reply) ? ended : 'text';
    }
    const end = offset + declaration[0].length;
    let next = nextText(end);
    while (next !== -1 && reply.startsWith('<!--', next)) {
      const close = commentEnd(next + 4);
      next = close === -1 ? -1 : nextText(close + 3);
    }
    if (next === -1) return ended;
    const opens = at === line.lead ? OPENING_TAG : DOCUMENT_OPEN;
    opens.lastIndex = next;
    if (!opens.test(reply)) {
      CUT_DOCUMENT_OPEN.lastIndex = next;
      return CUT_DOCUMENT_OPEN.test(reply) ? ended : 'text';
    }
    return at === line.lead || !inSentence(line, end - line.start) ? 'start' : 'text';
  };

  /** The declaration is read as the tag it is, up to its `>` — on this line or a later one. */
  const beginDocument = (line: Line, at: number): number => {
    // A document that closed and is only waiting to learn that its `</html>` was the last ends
    // there; one that never closed was abandoned.
    if (state.in === 'document' && state.closedAt !== undefined) documents.push({ start: state.start, end: state.closedAt, embedded: state.embedded, line: state.line });
    else if (state.in === 'document') leaveDocument(state);
    const html: HtmlState = { at: 'tag', raw: undefined, value: false, slash: false };
    const embedded = fence !== undefined && !MARKUP_LABEL.test(fence.info) && stringAbove && at === line.lead;
    state = {
      in: 'document',
      line: line.number,
      start: line.start + at,
      html,
      fenced: fence !== undefined,
      left: false,
      embedded,
      opened: new Set(),
      ticks: 0,
      trailing: false,
    };
    return at + 2;
  };

  /** The document ended where its `</html>` did. */
  const endDocument = (document: Extract<ScanState, { in: 'document' }>, end: number): void => {
    documents.push({ start: document.start, end, embedded: document.embedded, line: document.line });
    state = { in: 'prose' };
  };

  /**
   * A `</html>` in markup, from column `lt` to `at`. It is the document's closing tag when it
   * sits where a closing tag goes: not in quotes (`'…</body></html>'` is a string a script
   * writes), and either markup leads up to it or it ends its line ("Thanks for
   * playing!</html>"). With text on both sides — "Every page ends with </html>, remember." —
   * the page is talking about it. Whether it is the LAST one (AC7) shows in what follows:
   * `afterHtmlClose`.
   */
  const reachHtmlClose = (document: Extract<ScanState, { in: 'document' }>, line: Line, lt: number, at: number): number => {
    const { text } = line;
    let before = lt - 1;
    while (before >= 0 && isBlank(text[before]!, true)) before -= 1;
    const ticks = runOf(text, at);
    // In quotes, before it or after: a string. (One or two backticks that end the REPLY are a
    // closing fence cut short, not a quote.)
    if (lt > 0 && '\'"`'.includes(text[lt - 1]!)) return at;
    if (text[at] === "'" || text[at] === '"' || (ticks > 0 && ticks < 3 && line.start + at + ticks < reply.length)) return at;
    // A ``` right after it on its line closes the fence there (models often do).
    FENCE_TAIL.lastIndex = at;
    const closesFence = FENCE_TAIL.test(text);
    if (before >= 0 && text[before] !== '>' && !closesFence && firstTextAt(text, at) !== '') return at;
    if (closesFence) {
      endDocument(document, line.start + at);
      fence = undefined;
      freshFence = false;
      return text.length;
    }
    document.closedAt = line.start + at;
    document.trailing = false;
    return at;
  };

  /**
   * What comes after a document's `</html>`, at column `at` (white space aside) — is that
   * `</html>` its last (AC7)?
   * - An element's OPENING tag: no. The markup goes on (`<pre><html></html></pre><p>…`).
   * - The CLOSING tag of an element the document opened (`</pre>`, a `</body>` written the
   *   wrong way round): not known yet — the document is `trailing` until structure settles it.
   *   A fence line, a new document or an edit block ends it at its `</html>`; the end of the
   *   reply does not.
   * - Text — and what prose holds: phrasing tags (`<b>Note:</b>`), the closing tag of something
   *   the document never opened (a wrapper's `</answer>`).
   *   · On the `</html>`'s own line it is the document's when the line goes on to a tag of its
   *     own (`<li></html> closes the page</li>`), and unsettled while the reply ends before
   *     the line does: `trailing`.
   *   · Otherwise a document still inside its fence waits for the fence to close, so its last
   *     `</html>` before that is the one; a bare document, with no fence to say where it
   *     stops, ends here — prose follows it.
   * Answers false when the document has ended.
   */
  const afterHtmlClose = (document: Extract<ScanState, { in: 'document' }>, line: Line, at: number): boolean => {
    const { text } = line;
    let next = at;
    while (next < text.length && isBlank(text[next]!, true)) next += 1;
    if (next >= text.length || document.closedAt === undefined) return true;
    if (matchAt(HTML_CLOSE, text, next) !== undefined) return true;
    const tag = matchAt(TAG, text, next);
    const name = tag === undefined ? '' : tag.replace(/^<\/?/, '').toLowerCase();
    // (A closing tag's name the reply ends in may be the start of a longer one.)
    const cutName = !line.terminated && tag !== undefined && next + tag.length === text.length;
    if (tag?.startsWith('</') === true && (document.opened.has(name) || cutName)) {
      document.trailing = true;
      return true;
    }
    // A `<` or `</` the reply ends on may be either kind of tag.
    const cut = !line.terminated && (text.slice(next) === '<' || text.slice(next) === '</');
    if (cut || (tag !== undefined && !tag.startsWith('</') && !PHRASING.has(name))) {
      delete document.closedAt;
      return true;
    }
    // (One or two backticks the reply ends on are its closing fence, cut short.)
    if (document.trailing || (!line.terminated && /^`{1,2}$/.test(text.slice(next)))) return true;
    // Text on the `</html>`'s own line is the document's when the line goes on to a tag of its
    // own — and not known to be prose while the reply ends before the line does.
    if (document.closedAt >= line.start && (!line.terminated || holdsOwnTag(text, next))) {
      document.trailing = true;
      return true;
    }
    if (document.fenced && !document.left) return true;
    endDocument(document, document.closedAt);
    return false;
  };

  /** Prose from `at`: the next thing that may be structure. Answers where to read on. */
  const scanProse = (line: Line, at: number): number => {
    const lt = line.text.indexOf('<', at);
    if (lt === -1) return line.text.length;
    const doctype = doctypeAt(line, lt);
    if (doctype === 'ended') fail('unclosed-document', line.number);
    return doctype === 'start' ? beginDocument(line, lt) : lt + 1;
  };

  /** A document's HTML from `at`. Answers where to read on; closes the document at its `</html>`. */
  const scanDocument = (document: Extract<ScanState, { in: 'document' }>, line: Line, at: number): number => {
    const { text } = line;
    const html = document.html;
    switch (html.at) {
      case 'markup': {
        if (!afterHtmlClose(document, line, at)) return at;
        const lt = text.indexOf('<', at);
        if (lt === -1) return text.length;
        if (text.startsWith('<!--', lt)) {
          document.html = { at: 'comment' };
          return lt + 4;
        }
        const close = matchAt(HTML_CLOSE, text, lt);
        if (close !== undefined) return reachHtmlClose(document, line, lt, lt + close.length);
        // Another document starts while this one is open: this one ended at its `</html>`, or
        // was abandoned before it — where the reply's structure SHOWS it was: the fence it
        // began in has closed, or (a bare one) a fence was opened right above the new doctype.
        // With no such sign the new doctype may as well be this document's own text (a page
        // that shows an unescaped sample in a <pre>): which of the two is not the reader's to
        // pick, and reading on either way installs a merge of them.
        const doctype = doctypeAt(line, lt);
        if (doctype === 'ended') fail('unclosed-document', line.number);
        if (doctype === 'start') {
          const abandoned = document.fenced ? document.left : freshFence;
          if (document.closedAt === undefined && !abandoned) fail('nested-document', line.number);
          return beginDocument(line, lt);
        }
        const tag = matchAt(TAG, text, lt);
        if (tag === undefined) return lt + 1;
        const name = tag.slice(1).toLowerCase();
        if (!name.startsWith('/')) document.opened.add(name);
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
            document.ticks = 0;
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
        const closed = end !== null && !(end.index + end[0].length === text.length && !line.terminated);
        if (html.name === 'script') document.ticks += backticksIn(text, at, closed ? end.index : text.length);
        if (!closed) return text.length;
        document.html = { at: 'tag', raw: undefined, value: false, slash: false };
        return end.index + end[0].length;
      }
    }
  };

  /** The line's text, whatever the state: prose and documents hand over to each other mid-line. */
  const scanText = (line: Line): void => {
    let at = line.lead;
    // Inside a script (or any other text of an open document) nothing is markup — with one
    // exception: a doctype right under a line that OPENED a fence, when the document above was
    // plainly cut short there. A fenced one: it has left the fence it began in (a fenced
    // example in a prompt template never closes the document's own fence). A bare one: it was
    // cut inside a script, and not in the middle of a template literal — there a fenced
    // example is the script's own text. (In markup a new document needs no fence to be seen.)
    if (state.in === 'document' && state.html.at !== 'markup' && freshFence) {
      const inScript = state.html.at === 'raw' && state.html.name === 'script';
      const cutShort = state.fenced ? state.left : inScript && state.ticks % 2 === 0;
      if (cutShort && doctypeAt(line, at) === 'start') at = beginDocument(line, at);
    }
    while (at < line.text.length && fault === undefined) {
      at = state.in === 'document' ? scanDocument(state, line, at) : scanProse(line, at);
    }
  };

  const tail = reply.trimEnd();
  /** Where the reply's last line with text starts. */
  const tailStart = tail === '' ? -1 : tail.lastIndexOf('\n') + 1;
  let tailLine: Line | undefined;

  let number = 0;
  for (let start = 0; fault === undefined; ) {
    const newline = reply.indexOf('\n', start);
    const terminated = newline !== -1;
    let end = terminated ? newline : reply.length;
    if (end > start && reply[end - 1] === '\r') end -= 1;
    const text = reply.slice(start, end);
    const kind = lineKind(text, token);
    const blank = kind === 'text' && text.trim() === '';
    number += 1;

    // A fence line, or a line that carries the token, after a document's `</html>` (and
    // whatever of its own trails it): the document ended there. (A `=======` and a marker of
    // the unframed grammar are a document's text.)
    const marker = kind === 'search' || kind === 'divider' || kind === 'replace' || kind === 'garbled';
    if (state.in === 'document' && state.closedAt !== undefined && state.html.at === 'markup' && (marker || kind === 'fence')) endDocument(state, state.closedAt);

    /** The line leaves `freshFence` as it is: it opens the fence, or is blank or a comment under it. */
    let keepsFresh = false;

    if (state.in === 'search') {
      // A block's text is whatever does not carry the token: fences, `=======`, the unframed grammar.
      if (kind === 'divider') state = { in: 'replace', line: state.line, search: state.search, replace: [] };
      else if (kind === 'search') fail('nested-marker', number);
      else if (kind === 'replace') fail('missing-divider', number);
      else if (kind === 'garbled') fail('malformed-marker', number);
      else state.search.push(text);
    } else if (state.in === 'replace') {
      if (kind === 'replace') {
        edits.push({ oldString: state.search.join('\n'), newString: state.replace.join('\n') });
        state = { in: 'prose' };
      } else if (kind === 'search') fail('nested-marker', number);
      else if (kind === 'divider') fail('repeated-divider', number);
      else if (kind === 'garbled') fail('malformed-marker', number);
      else state.replace.push(text);
    } else if (kind === 'search') {
      // In prose — or in a document that never closed: the document is dropped (a snippet
      // quoted before the edit), and the block is not read as part of it.
      if (state.in === 'document') leaveDocument(state);
      state = { in: 'search', line: number, search: [] };
      firstBlock ??= number;
    } else if (marker) {
      fail(kind === 'garbled' ? 'malformed-marker' : 'stray-marker', number);
    } else if (kind === 'unframed' && state.in === 'prose') {
      // A marker that lost its token, in the prose around blocks: the reply is refused, or the
      // blocks that kept theirs would be applied as the whole change. (In a document — the
      // branch below — the same line is the page's text.)
      fail('unframed-marker', number);
    } else {
      const glued = kind === 'text' ? GLUED_FENCE.exec(text) : null;
      const opener = glued ?? (kind === 'fence' ? FENCE_LINE.exec(text) : null);
      if (opener !== null && state.in === 'document') readDocumentFence(state, opener[1]!.length, opener[2]!);
      else if (opener !== null) readFence(opener[1]!.length, opener[2]!);
      else if (state.in === 'prose' && fence !== undefined && GLUED_FENCE_CLOSE.test(lineTail(text))) fence = undefined;
      const lead = glued !== null ? glued[0].length : text.length - text.trimStart().length;
      const line: Line = { text, number, start, terminated, lead, quotedAbove };
      if (start === tailStart) tailLine = line;
      scanText(line);
      // (A fence glued to its document is fresh for that line only.)
      keepsFresh = glued === null && (kind === 'fence' || blank || ONE_LINE_COMMENT.test(text));
    }
    if (!keepsFresh) freshFence = false;
    if (kind !== 'fence') quotedAbove = !blank && endsInOpenTemplate(text);
    stringAbove = !blank && STRING_OPENER.test(lineTail(text));

    if (!terminated) break;
    start = newline + 1;
  }

  // The end of the text. After a document's `</html>` it ends the document — in an unframed
  // reply unless closing tags came after it: then more of the document may have been on its
  // way. (A framed reply's text is whole: its end line settles it, as a fence line would.)
  if (state.in === 'document' && state.closedAt !== undefined && (framed || !state.trailing)) endDocument(state, state.closedAt);
  if (state.in === 'search' || state.in === 'replace') fail('unclosed-block', state.line);
  else if (state.in === 'document') fail('unclosed-document', state.line);
  else if (!framed) {
    // An unframed reply has only its last characters to show a cut. On the opening of a document:
    const lt = tail.lastIndexOf('<');
    if (tailLine !== undefined && lt >= tailLine.start && CUT_DOCTYPE.test(tail.slice(lt))) {
      const at = lt - tailLine.start;
      if (!isQuoted(tailLine, at) && endsOnOpening(tailLine, at)) fail('unclosed-document', tailLine.number);
    }
    // …or under an ```html fence it had only just opened, after a complete document: the
    // revision was on its way, and no finished reply ends there (third verification, must-fix 3).
    if (freshFence && fence?.info === 'html' && documents.length > 0) fail('unclosed-document', number);
  }
  // Blocks or a document, never both: which of them the model meant is not the reader's to pick.
  if (firstBlock !== undefined && edits.length > 0 && documents.length > 0) fail('blocks-and-document', Math.max(firstBlock, documents[0]!.line));

  const openFence = fence === undefined ? {} : { openFence: fence.info };
  if (fault !== undefined) return { edits: [], documents: [], fault, ...openFence };
  // A page inside someone's code is the app only when the reply sends no other document.
  const sent = documents.some((document) => !document.embedded) ? documents.filter((document) => !document.embedded) : documents;
  return { edits, documents: sent.map((span) => reply.slice(span.start, span.end)), ...openFence };
}

/**
 * The end of a line, for the patterns that only ask how the line ENDS: run on a whole
 * megabyte line they re-scan it from every candidate start.
 */
function lineTail(text: string): string {
  return text.length > 256 ? text.slice(-256) : text;
}

/** Whether `text` holds, from `from` on, a tag that is not a phrase's: the line is still the document's. */
function holdsOwnTag(text: string, from: number): boolean {
  ANY_TAG.lastIndex = from;
  for (let tag = ANY_TAG.exec(text); tag !== null; tag = ANY_TAG.exec(text)) {
    if (!PHRASING.has(tag[1]!.toLowerCase())) return true;
  }
  return false;
}

/**
 * The backticks in `text[from, to)` that delimit template literals: not escaped ones, and not
 * the runs of three or more that are a fence inside the text.
 */
function backticksIn(text: string, from: number, to: number): number {
  let count = 0;
  for (let at = text.indexOf('`', from); at !== -1 && at < to; ) {
    const run = runOf(text, at);
    if (run < 3 && text[at - 1] !== '\\') count += run;
    at = text.indexOf('`', at + run);
  }
  return count;
}

/**
 * Whether a doctype in the middle of a sentence is part of the sentence, going by what its
 * line holds from `from` on — after the declaration. A document that starts there ("Sure!
 * <!doctype html>⏎<html>…", "Here it is: <!doctype html><html><head>…") leaves nothing on
 * the line but itself. A sentence shows: the root tag set apart by a space ("the <!DOCTYPE
 * html> <html> and <body> tags"), prose right after it ("<!doctype html><html> — I
 * cannot…"), or the whole page opened and closed before the sentence goes on
 * ("…<body>Hello</body></html> and nothing more.").
 */
function inSentence(line: Line, from: number): boolean {
  const { text } = line;
  if (firstTextAt(text, from) === '') return false;
  if (matchAt(DOCUMENT_OPEN, text, from) === undefined) return true;
  const rootEnd = text.indexOf('>', from);
  const afterRoot = rootEnd === -1 ? '' : firstTextAt(text, rootEnd + 1);
  if (afterRoot !== '' && afterRoot !== '<') return true;
  // One search of the line serves every doctype on it before the `</html>` it finds.
  const known = line.closeSearch !== undefined && from >= line.closeSearch.from && (line.closeSearch.found === -1 || from <= line.closeSearch.found);
  if (!known) {
    UNQUOTED_HTML_CLOSE.lastIndex = from;
    const close = UNQUOTED_HTML_CLOSE.exec(text);
    line.closeSearch = close === null ? { from, found: -1, end: -1 } : { from, found: close.index, end: close.index + close[0].length };
  }
  const afterClose = line.closeSearch!.end === -1 ? '' : firstTextAt(text, line.closeSearch!.end);
  return afterClose !== '' && afterClose !== '<' && afterClose !== '`';
}

/** The first character of `text` at or after `from` that is not a space, a tab or a CR; `''` at its end. */
function firstTextAt(text: string, from: number): string {
  let at = from;
  while (at < text.length && isBlank(text[at]!, true)) at += 1;
  return text[at] ?? '';
}

/** `pattern` (sticky) at exactly `at`: the matched text, or `undefined`. */
function matchAt(pattern: RegExp, text: string, at: number): string | undefined {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
}

/**
 * Text at column `at` that is QUOTED rather than sent — a string in someone's code, never a
 * document: right after a quote or an opening bracket, inside a `code span`, or at the start
 * of a line right under one that ends inside an open template literal (`quotedAbove`).
 */
function isQuoted(line: Line, at: number): boolean {
  const { text } = line;
  // (Three backticks right before it are a fence glued to it mid-line, not a quote.)
  const glued = text[at - 1] === '`' && text[at - 2] === '`' && text[at - 3] === '`';
  if (at > line.lead && !glued && QUOTES_BEFORE.includes(text[at - 1]!)) return true;
  if (at === line.lead && line.quotedAbove) return true;
  line.spans ??= codeSpans(line.text, line.lead);
  // The spans are in order: find the last one that starts before `at`.
  let low = 0;
  let high = line.spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (line.spans[middle]!.start < at) low = middle + 1;
    else high = middle;
  }
  return low > 0 && at < line.spans[low - 1]!.end;
}

/** The `code spans` of a line from column `from`: each a backtick run closed by one as long. */
function codeSpans(text: string, from: number): Span[] {
  const spans: Span[] = [];
  let open = text.indexOf('`', from);
  while (open !== -1) {
    const run = runOf(text, open);
    let close = text.indexOf('`', open + run);
    while (close !== -1 && runOf(text, close) !== run) close = text.indexOf('`', close + runOf(text, close));
    if (close !== -1) spans.push({ start: open, end: close + run });
    open = text.indexOf('`', close === -1 ? open + run : close + run);
  }
  return spans;
}

function runOf(text: string, at: number): number {
  let length = 0;
  while (text[at + length] === '`') length += 1;
  return length;
}

/** The line ends with ONE backtick that opens a template literal: its backticks do not pair up. */
function endsInOpenTemplate(text: string): boolean {
  const trimmed = text.trimEnd();
  if (!trimmed.endsWith('`') || trimmed.endsWith('``')) return false;
  let count = 0;
  for (let at = trimmed.indexOf('`'); at !== -1; at = trimmed.indexOf('`', at + 1)) count += 1;
  return count % 2 === 1;
}

const FAULT_WORDS: Record<ReplyFaultReason, (line: number, markers: FrameMarkers) => string> = {
  'no-end-line': (line, markers) =>
    `The reply stops on line ${line} without its end line, so it is not a complete change: the last line of a reply is ${markers.end}, on its own.`,
  'unclosed-block': (line, markers) =>
    `The end line comes inside the edit block that starts on line ${line}: its ${markers.divider} or ${markers.replace} line never came.`,
  'missing-divider': (line, markers) =>
    `The edit block that closes on line ${line} has no ${markers.divider} line between its SEARCH part and its REPLACE part.`,
  'repeated-divider': (line, markers) => `Line ${line} is a second ${markers.divider} line in one edit block: a block has exactly one.`,
  'nested-marker': (line, markers) =>
    `Line ${line} opens an edit block inside another one: the block before it is missing its ${markers.divider} or ${markers.replace} line.`,
  'stray-marker': (line, markers) => `Line ${line} is an edit-block marker outside any block: its block is missing its ${markers.search} line.`,
  'malformed-marker': (line, markers) =>
    `Line ${line} is not a clean edit-block marker: the token stands on the lines ${markers.search}, ${markers.divider}, ${markers.replace}, ${markers.open} and ${markers.end}, each on its own, and nowhere else.`,
  'unframed-marker': (line, markers) =>
    `Line ${line} looks like an edit-block marker but does not carry this turn's token: the marker lines are ${markers.search}, ${markers.divider} and ${markers.replace}. (To add such a line to the app itself, send the whole document.)`,
  'blocks-and-document': (line) =>
    `The reply holds both edit blocks and a whole HTML document (line ${line}): send edit blocks or one complete document, not both.`,
  'incomplete-document': (line, markers) =>
    `The ${markers.open} fence that opens on line ${line} must hold one complete HTML document and nothing else — <!doctype html> first, </html> last — and close with \`\`\` right before the ${markers.end} line.`,
  'unclosed-document': (line) => `The HTML document that starts on line ${line} has no closing </html> before the reply ends.`,
  'nested-document': (line) =>
    `Line ${line} starts an HTML document inside another document that has not reached its </html>: whether it replaces that one or is part of it cannot be told. Send ONE complete document, with any markup it shows as text escaped.`,
};

/**
 * The fault in words for the model that made it — which line, what is missing, the marker
 * lines of its turn spelled out. Names no tool (ADR-0066).
 */
export function describeReplyFault(fault: ReplyFault, token?: FrameToken): string {
  const markers = token === undefined ? EDIT_BLOCK_MARKERS : frameMarkers(token);
  return `${FAULT_WORDS[fault.reason](fault.line, markers)} Nothing was changed.`;
}

export interface ParsedEditBlocks {
  /** The reply's edit blocks, in order — EMPTY when the reply is `incomplete`. */
  edits: EditOp[];
  /**
   * The reply is not a complete change: it has no end line, a block is damaged (a marker line
   * missing, repeated, out of order, garbled or without its token), the end line came inside
   * a block or a document, or it holds a whole document beside its blocks. `fault` names
   * which, and where. The well-formed blocks around it are NOT offered — they are not the
   * change the model asked for.
   */
  incomplete: boolean;
  fault?: ReplyFault;
}

/**
 * The SEARCH/REPLACE blocks of a reply framed by `token`, in order: all of them well-formed
 * and the end line after them, or none and the fault. (Without a token there are no blocks to
 * read: `scanReply`.)
 */
export function parseEditBlocks(reply: string, token: FrameToken): ParsedEditBlocks {
  const { edits, fault } = scanReply(reply, token);
  return fault === undefined ? { edits, incomplete: false } : { edits: [], incomplete: true, fault };
}
