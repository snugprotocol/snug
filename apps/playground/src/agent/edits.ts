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
// given (`mintFrameToken`) and the one state machine that reads a framed reply's document or
// edit blocks (`readFramedReply`), so that a damaged or cut-off reply has exactly one outcome
// — a named refusal, and nothing to apply.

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
// A tool-free brain answers a change in TEXT. Text has no channel of its own for structure,
// and an app's code can hold anything — a `=======` line, a ``` fence, a whole page in a
// string, a page that shows this very grammar — so a reply is FRAMED (AC7, row 15), and the
// frame is a TOTAL grammar:
//
//   THE TOKEN. The host mints a random token for the turn (`mintFrameToken`) that does not
//   occur in the app's code, and teaches the grammar with it in the turn's own text. A line
//   that ENDS with the token is a MARKER LINE — one of six (`frameMarkers`):
//
//       <<<<<<< DOCUMENT <token>        opens a whole document
//       >>>>>>> DOCUMENT <token>        closes it
//       <<<<<<< SEARCH <token>          opens an edit block, and its SEARCH part
//       ======= <token>                 opens its REPLACE part
//       >>>>>>> REPLACE <token>         closes it
//       END <token>                     ends the reply: once, last
//
//   A marker line is forgiven the spaces and tabs at its edges and before its token, a CR,
//   and a run of five to nine where seven is written — nothing more. Every other line is
//   TEXT: a line without the token, whatever it looks like (`=======`, a fence, a doctype,
//   the markers of the unframed grammar or of another turn), and a line that holds the token
//   anywhere but at its end.
//
//   ONE STATE MACHINE OVER LINES (`readFramedReply`). Five states — outside, in a document,
//   in a block's SEARCH part, in its REPLACE part, ended — and eight kinds of line.
//   `FRAME_GRAMMAR` gives every pair exactly ONE outcome: the line is text, it is a step of
//   the frame, or the reply is REFUSED by name and nothing in it is applied. Between a unit's
//   marker lines nothing is interpreted: no fence is read, no doctype is looked for, no HTML
//   is parsed — which is what makes a unit exact, and the reader linear.
//
//   THE RULES OF A REPLY, each a named refusal:
//   - a document unit holds ONE complete document and nothing else: white space aside, its
//     text starts with a doctype and ends with `</html>` (`incomplete-document`);
//   - one kind of unit per reply: one document (`two-documents`), or one or more blocks —
//     never both (`blocks-and-document`). The reader does not pick;
//   - inside a unit, a marker line the unit does not expect refuses the reply — an echoed
//     opener, a block marker in a document, the END line in a body. A unit is never split;
//   - the END line is last: a marker line after it refuses the reply (`marker-after-end`),
//     so a model that ends after every block never gets its first block alone;
//   - a reply that used the frame and has no END line is NOT A COMPLETE CHANGE, whatever
//     else it holds (`no-end-line`) — which is how a cut is seen from the text alone:
//     between two blocks, after a whole document, at a page's inner `</html>`.
//
//   UNDER A TOKEN NOTHING UNFRAMED IS READ. A reply with no marker line of its turn holds no
//   change (`nothing`) — a fenced page, a bare one, blocks of another grammar are prose there,
//   and prose beside a unit never changes what the unit means. `extractAppChange` names such
//   a reply for the repair call ("did not use this turn's frame").

/**
 * The stems of the six marker lines — one home, so the instruction (`renderReplyFrame`) and
 * the reader cannot drift. A stem alone is NOT a marker: a marker line is a stem, a space and
 * the turn's token (`frameMarkers`).
 */
export const EDIT_BLOCK_MARKERS = {
  documentOpen: '<<<<<<< DOCUMENT',
  documentClose: '>>>>>>> DOCUMENT',
  search: '<<<<<<< SEARCH',
  divider: '=======',
  replace: '>>>>>>> REPLACE',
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

/** The six marker lines of a turn, each exactly as a reply writes it. */
export interface FrameMarkers {
  documentOpen: string;
  documentClose: string;
  search: string;
  divider: string;
  replace: string;
  end: string;
}

export function frameMarkers(token: FrameToken): FrameMarkers {
  return {
    documentOpen: `${EDIT_BLOCK_MARKERS.documentOpen} ${token}`,
    documentClose: `${EDIT_BLOCK_MARKERS.documentClose} ${token}`,
    search: `${EDIT_BLOCK_MARKERS.search} ${token}`,
    divider: `${EDIT_BLOCK_MARKERS.divider} ${token}`,
    replace: `${EDIT_BLOCK_MARKERS.replace} ${token}`,
    end: `${EDIT_BLOCK_MARKERS.end} ${token}`,
  };
}

/** Where the reader stands: outside any unit, in a unit, or past the END line. */
export type FrameState = 'outside' | 'document' | 'search' | 'replace' | 'ended';

/**
 * What a line is. `text`: it does not end with the token. The six marker lines. `malformed`:
 * it ends with the token and is none of the six — a marker line the reader cannot read.
 */
export type FrameLineKind = 'text' | 'document-open' | 'document-close' | 'search' | 'divider' | 'replace' | 'end' | 'malformed';

/** Why a reply is refused: nothing in it is applied. */
export type ReplyFaultReason =
  /** The reply used the frame and has no END line: it was cut short, or the line was left out (`line`: where the text stops). */
  | 'no-end-line'
  /** The END line came inside an edit block (`line`: the block's SEARCH line). */
  | 'unclosed-block'
  /** The END line came inside a document (`line`: the document's opening line). */
  | 'unclosed-document'
  /** A REPLACE line with no divider before it in its block. */
  | 'missing-divider'
  /** A second divider in one block. */
  | 'repeated-divider'
  /** A line that opens a unit inside a unit: the one before it never closed. */
  | 'nested-marker'
  /** A divider, a REPLACE line or a document's closing line with nothing open for it to continue or close. */
  | 'stray-marker'
  /** A line that ends with the token and is not one of the six marker lines. */
  | 'malformed-marker'
  /** A marker line after the END line. */
  | 'marker-after-end'
  /** A document unit whose text is not one complete document (`line`: its opening line). */
  | 'incomplete-document'
  /** A second document unit (`line`: its opening line). */
  | 'two-documents'
  /** A document unit and edit blocks in one reply (`line`: where the second kind opens). */
  | 'blocks-and-document';

/** What a line does where it stands: it is text, it is a step of the frame, or it refuses the reply. */
export type FrameOutcome =
  /** Text outside any unit, or after the END line: not read. */
  | 'prose'
  /** Text of the open unit: taken as it stands. */
  | 'content'
  | 'open-document'
  | 'close-document'
  | 'open-block'
  | 'divide-block'
  | 'close-block'
  | 'end-reply'
  | ReplyFaultReason;

/**
 * THE GRAMMAR: for every state and every kind of line, the one thing that happens. (Two rules
 * sit on top, where a unit opens: one document, one kind of unit — `readFramedReply`.)
 */
export const FRAME_GRAMMAR: Readonly<Record<FrameState, Readonly<Record<FrameLineKind, FrameOutcome>>>> = {
  outside: {
    text: 'prose',
    'document-open': 'open-document',
    'document-close': 'stray-marker',
    search: 'open-block',
    divider: 'stray-marker',
    replace: 'stray-marker',
    end: 'end-reply',
    malformed: 'malformed-marker',
  },
  document: {
    text: 'content',
    'document-open': 'nested-marker',
    'document-close': 'close-document',
    search: 'nested-marker',
    divider: 'stray-marker',
    replace: 'stray-marker',
    end: 'unclosed-document',
    malformed: 'malformed-marker',
  },
  search: {
    text: 'content',
    'document-open': 'nested-marker',
    'document-close': 'stray-marker',
    search: 'nested-marker',
    divider: 'divide-block',
    replace: 'missing-divider',
    end: 'unclosed-block',
    malformed: 'malformed-marker',
  },
  replace: {
    text: 'content',
    'document-open': 'nested-marker',
    'document-close': 'stray-marker',
    search: 'nested-marker',
    divider: 'repeated-divider',
    replace: 'close-block',
    end: 'unclosed-block',
    malformed: 'malformed-marker',
  },
  ended: {
    text: 'prose',
    'document-open': 'marker-after-end',
    'document-close': 'marker-after-end',
    search: 'marker-after-end',
    divider: 'marker-after-end',
    replace: 'marker-after-end',
    end: 'marker-after-end',
    malformed: 'malformed-marker',
  },
};

export interface ReplyFault {
  reason: ReplyFaultReason;
  /** 1-based line of the reply where the fault shows. */
  line: number;
}

/** What a framed reply holds. */
export type FramedReply =
  /** One document unit: the page, in the reply's own bytes. */
  | { kind: 'document'; html: string }
  /** One or more edit blocks, in order. */
  | { kind: 'edits'; edits: EditOp[] }
  /**
   * No marker line of this turn: the frame was not used, with an END line or without.
   * `unframedMarkers`: the text holds lines that begin like SEARCH, REPLACE or DOCUMENT
   * markers all the same — written without the token, or with another turn's.
   */
  | { kind: 'nothing'; unframedMarkers: boolean }
  | { kind: 'refused'; fault: ReplyFault };

/**
 * What stands before the token on each marker line. A run of five to nine is forgiven —
 * models miscount seven — and so are spaces and tabs at the line's start, between a run and
 * its word, and before the token.
 */
const MARKER_STEMS: readonly (readonly [FrameLineKind, RegExp])[] = [
  ['document-open', /^[ \t]*<{5,9}[ \t]*DOCUMENT[ \t]+$/],
  ['document-close', /^[ \t]*>{5,9}[ \t]*DOCUMENT[ \t]+$/],
  ['search', /^[ \t]*<{5,9}[ \t]*SEARCH[ \t]+$/],
  ['divider', /^[ \t]*={5,9}[ \t]+$/],
  ['replace', /^[ \t]*>{5,9}[ \t]*REPLACE[ \t]+$/],
  ['end', /^[ \t]*END[ \t]+$/],
];
/**
 * A line that begins like a SEARCH, REPLACE or DOCUMENT marker: five or more angle brackets,
 * then the word, in any case. Asked only of a reply that holds no marker line of its turn —
 * `<<<<<<< SEARCHING for more`, `<<<<<<< HEAD`, a bare `=======` or `<<<<<<<` are prose.
 * (The run is matched whole, through a lookahead, so a megabyte of `>` is walked once.)
 */
const UNFRAMED_MARKER = /^[ \t]*(?=(<{5,}|>{5,}))\1[ \t]*(?:SEARCH|REPLACE|DOCUMENT)(?![A-Za-z0-9_])/im;
const NON_SPACE = /\S/g;
const WHITE_SPACE = /\s/;
/** A doctype, as a whole word. */
const DOCTYPE_FIRST = /<!doctype\s+html[\s>]/iy;
const HTML_CLOSE_NAME = '</html';
const GREATER_THAN = 62;

/** A space or a tab: what a marker line is forgiven at its end, before the CR of a CRLF. */
const isEdgeBlank = (code: number): boolean => code === 32 || code === 9;

/** White space, as `\s` reads it. */
function isSpaceAt(text: string, at: number): boolean {
  const code = text.charCodeAt(at);
  return code <= 32 ? code === 32 || (code >= 9 && code <= 13) : code >= 128 && WHITE_SPACE.test(text[at]!);
}

/** The kind of the line `reply[start, end)`, `end` standing before its CR and its trailing spaces and tabs. */
function lineKindOf(reply: string, start: number, end: number, token: FrameToken): FrameLineKind {
  const stemEnd = end - token.length;
  if (stemEnd < start || !reply.startsWith(token, stemEnd)) return 'text';
  const stem = reply.slice(start, stemEnd);
  for (const [kind, pattern] of MARKER_STEMS) if (pattern.test(stem)) return kind;
  return 'malformed';
}

/**
 * The document a unit holds — the text `reply[from, to)` between its two marker lines — or
 * `undefined` when that text is not ONE complete document: white space aside, it starts with
 * a doctype and ends with `</html>`. Nothing in between is read. The page comes back in the
 * reply's own bytes.
 */
function wholeDocument(reply: string, from: number, to: number): string | undefined {
  NON_SPACE.lastIndex = from;
  const start = NON_SPACE.exec(reply)?.index ?? to;
  let end = to;
  while (end > start && isSpaceAt(reply, end - 1)) end -= 1;
  DOCTYPE_FIRST.lastIndex = start;
  if (start >= end || !DOCTYPE_FIRST.test(reply)) return undefined;
  // Its last thing is `</html>` — read backwards: the `>`, any white space inside the tag, the name.
  let name = end - 1;
  if (reply.charCodeAt(name) !== GREATER_THAN) return undefined;
  while (name > start && isSpaceAt(reply, name - 1)) name -= 1;
  const closes = name - HTML_CLOSE_NAME.length >= start && reply.slice(name - HTML_CLOSE_NAME.length, name).toLowerCase() === HTML_CLOSE_NAME;
  return closes ? reply.slice(start, end) : undefined;
}

/** The 1-based number of the last line of `text` that holds anything (1 for an empty text). */
function lastLineOf(text: string): number {
  const held = text.trimEnd();
  let lines = 1;
  for (let at = held.indexOf('\n'); at !== -1; at = held.indexOf('\n', at + 1)) lines += 1;
  return lines;
}

/**
 * A tool-free reply, read by the frame of the turn `token` was minted for: ONE pass over its
 * lines, each line looked up in `FRAME_GRAMMAR`. Answers the reply's one document, its edit
 * blocks, nothing, or the first refusal — and then nothing in the reply may be applied.
 */
export function readFramedReply(reply: string, token: FrameToken): FramedReply {
  const refused = (reason: ReplyFaultReason, line: number): FramedReply => ({ kind: 'refused', fault: { reason, line } });
  const edits: EditOp[] = [];
  let html: string | undefined;
  let state: FrameState = 'outside';
  /** The open unit: the line it opened on; where a document's text starts; a block's two parts. */
  let opened = 0;
  let contentStart = 0;
  let search: string[] = [];
  let replace: string[] = [];

  let number = 0;
  for (let start = 0; ; ) {
    const newline = reply.indexOf('\n', start);
    let end = newline === -1 ? reply.length : newline;
    if (end > start && reply.charCodeAt(end - 1) === 13) end -= 1;
    let edge = end;
    while (edge > start && isEdgeBlank(reply.charCodeAt(edge - 1))) edge -= 1;
    number += 1;

    const outcome = FRAME_GRAMMAR[state][lineKindOf(reply, start, edge, token)];
    switch (outcome) {
      case 'prose':
        break;
      case 'content':
        // A block's part is its lines; a document's text is cut out whole when the unit closes.
        if (state === 'search') search.push(reply.slice(start, end));
        else if (state === 'replace') replace.push(reply.slice(start, end));
        break;
      case 'open-document':
        if (html !== undefined) return refused('two-documents', number);
        if (edits.length > 0) return refused('blocks-and-document', number);
        state = 'document';
        opened = number;
        contentStart = newline === -1 ? reply.length : newline + 1;
        break;
      case 'close-document':
        html = wholeDocument(reply, contentStart, start);
        if (html === undefined) return refused('incomplete-document', opened);
        state = 'outside';
        break;
      case 'open-block':
        if (html !== undefined) return refused('blocks-and-document', number);
        state = 'search';
        opened = number;
        search = [];
        replace = [];
        break;
      case 'divide-block':
        state = 'replace';
        break;
      case 'close-block':
        edits.push({ oldString: search.join('\n'), newString: replace.join('\n') });
        state = 'outside';
        break;
      case 'end-reply':
        state = 'ended';
        break;
      case 'unclosed-block':
      case 'unclosed-document':
        return refused(outcome, opened);
      default:
        return refused(outcome, number);
    }

    if (newline === -1) break;
    start = newline + 1;
  }

  // No unit was ever opened: the frame was not used — with an END line or without.
  const sent = html !== undefined || edits.length > 0;
  if (!sent && (state === 'outside' || state === 'ended')) return { kind: 'nothing', unframedMarkers: UNFRAMED_MARKER.test(reply) };
  // A unit, and no END line after it: the reply was cut short, or the line was left out.
  if (state !== 'ended') return refused('no-end-line', lastLineOf(reply));
  return html !== undefined ? { kind: 'document', html } : { kind: 'edits', edits };
}

const FAULT_WORDS: Record<ReplyFaultReason, (line: number, markers: FrameMarkers) => string> = {
  'no-end-line': (line, markers) =>
    `The reply stops on line ${line} without its END line, so it is not a complete change: the last line of a reply is ${markers.end}, on its own.`,
  'unclosed-block': (line, markers) =>
    `The END line comes inside the edit block that opens on line ${line}: its ${markers.divider} or ${markers.replace} line never came.`,
  'unclosed-document': (line, markers) =>
    `The END line comes inside the document that opens on line ${line}: its closing line ${markers.documentClose} never came.`,
  'missing-divider': (line, markers) =>
    `The edit block that closes on line ${line} has no ${markers.divider} line between its SEARCH part and its REPLACE part.`,
  'repeated-divider': (line, markers) => `Line ${line} is a second ${markers.divider} line in one edit block: a block has exactly one.`,
  'nested-marker': (line, markers) =>
    `Line ${line} opens an edit block or a document inside one that is still open: an edit block closes with ${markers.replace}, a document with ${markers.documentClose}. (The token goes on marker lines only, never in the code itself.)`,
  'stray-marker': (line, markers) =>
    `Line ${line} is a marker line with nothing open for it to continue or close: ${markers.divider} and ${markers.replace} belong to an edit block opened by ${markers.search}, and ${markers.documentClose} closes a document opened by ${markers.documentOpen}.`,
  'malformed-marker': (line, markers) =>
    `Line ${line} ends with this turn’s token but is not one of its marker lines. They are, each exactly so and on a line of its own: ${markers.search}, ${markers.divider}, ${markers.replace}, ${markers.documentOpen}, ${markers.documentClose} and ${markers.end}.`,
  'marker-after-end': (line, markers) =>
    `Line ${line} is a marker line after the END line: ${markers.end} is written once, after the last edit block or the document, and nothing but plain words may follow it.`,
  'incomplete-document': (line, markers) =>
    `Between the ${markers.documentOpen} line on line ${line} and its ${markers.documentClose} line there must be one complete HTML document and nothing else: <!doctype html> first, </html> last, no \`\`\` fence and no words around it.`,
  'two-documents': (line, markers) =>
    `Line ${line} opens a second document: a reply sends ONE complete document between ${markers.documentOpen} and ${markers.documentClose}.`,
  'blocks-and-document': (line, markers) =>
    `The reply holds both edit blocks and a whole HTML document (the second of them opens on line ${line}): send edit blocks or one complete document, not both, then ${markers.end}.`,
};

/**
 * The fault in words for the model that made it — which line, what is missing, the marker
 * lines of its turn spelled out. Names no tool (ADR-0066).
 */
export function describeReplyFault(fault: ReplyFault, token: FrameToken): string {
  return `${FAULT_WORDS[fault.reason](fault.line, frameMarkers(token))} Nothing was changed.`;
}

export interface ParsedEditBlocks {
  /** The reply's edit blocks, in order — EMPTY when the reply is `incomplete`, and when it sends a document or nothing. */
  edits: EditOp[];
  /**
   * The reply is refused: it used the frame and has no END line, a unit is damaged (a marker
   * line missing, repeated, out of place or misspelled), or it breaks a rule of a reply.
   * `fault` names which, and where. The well-formed blocks around the fault are NOT offered —
   * they are not the change the model asked for.
   */
  incomplete: boolean;
  fault?: ReplyFault;
}

/**
 * The SEARCH/REPLACE blocks of a reply framed by `token`, in order: all of them well-formed
 * and the END line after them, or none and the fault. A reply that sends a whole document, or
 * holds no marker line of its turn, has no blocks and no fault. (Without a token there is
 * nothing to read: no line is a marker.)
 */
export function parseEditBlocks(reply: string, token: FrameToken): ParsedEditBlocks {
  const read = readFramedReply(reply, token);
  if (read.kind === 'refused') return { edits: [], incomplete: true, fault: read.fault };
  return { edits: read.kind === 'edits' ? read.edits : [], incomplete: false };
}
