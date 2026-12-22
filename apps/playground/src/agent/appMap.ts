// appMap.ts — the MAP of a single-file app (TASK-20261221-proven-updates AC16): what a brain is
// given INSTEAD of a file too large to send whole. Its sections (the markup, each `<style>`,
// each `<script>`), the named top-level declarations and components inside the scripts, and the
// long embedded data — each with the lines it sits on and its size — so the brain can ask for
// the part a change needs (`workspaceTools.ts`) rather than the whole.
//
//   PURE AND DETERMINISTIC. One string in, plain data out; no clock, no randomness, no state,
//   no dependency. The same html gives the same bytes, so a map can be compared, cached and
//   kept inside a byte-stable prompt.
//
//   A SCAN, NOT A PARSE. Three passes, each a state machine that only moves forward, so the
//   cost is linear in the file whatever it holds: the HTML pass (comments, `<style>`,
//   `<script>` — a script ends at the first `</script`, as a browser reads it, string or not),
//   a JavaScript pass over each script (strings, templates, comments, regex literals and
//   bracket depth — enough to tell the TOP level from everything inside it, JSX included), and
//   a pass over long lines for embedded data. Nothing throws on a damaged file: an unclosed
//   tag, string or brace runs to the end, and the map stays total.
//
//   A MAP IS A HINT, A RANGE IS A PROMISE. Where a boundary is a judgement (a statement with
//   no semicolon, a quote in JSX text) the scan may place it a line off; what it never does is
//   name a range that is not there. Every range is lines of the file — or, inside ONE line too
//   long to be useful as a unit, characters of that line — and every one is readable.
//
//   BOUNDED. Sections, named declarations, parts per section and data spans are capped (`APP_MAP_LIMITS`); past
//   a cap the map coarsens — fixed parts, one "rest of the file" section — it never grows with
//   the file. `renderAppMap` then fits a character budget the same way: fewer, wider lines,
//   never a line cut in half.
//
// Names and labels in a map come from the app's own code. They are clamped and stripped of
// line breaks here; whoever puts a map in a prompt still fences it as data.

/** Every fixed number of the map, with its reason (AC19 folds these into the budget table). */
export const APP_MAP_LIMITS = {
  /** A fallback part's height: about two screens of code, well inside one read. */
  chunkLines: 120,
  /** A fallback part's width inside one over-long line: half of a default read. */
  chunkChars: 6_000,
  /** A line longer than this is addressed by character: one read cannot show it as a unit of meaning. */
  longLineChars: 2_000,
  /** Shorter data (an icon, a small list) stays readable in place. */
  opaqueMinChars: 512,
  /** A one-line JSON literal shorter than this is code a change may well touch. */
  jsonMinChars: 2_000,
  /** Sections past this merge into one "rest of the file". */
  maxSections: 64,
  /** Named declarations in one map; a section that would pass it is cut into fixed parts instead. */
  maxEntries: 5_000,
  /** Fixed parts in one section: past it the parts grow, their number does not. */
  maxPartsPerSection: 500,
  /** Data spans past this are read as ordinary text. */
  maxOpaque: 2_000,
  nameChars: 60,
  labelChars: 80,
} as const;

/**
 * Where something is. Lines are 1-based and inclusive. `startChar`/`endChar` (1-based,
 * inclusive) are set only when the range lies inside ONE over-long line, and then they are the
 * range; otherwise it is whole lines.
 */
export interface AppMapRange {
  startLine: number;
  endLine: number;
  startChar?: number;
  endChar?: number;
  /** The size of the thing itself, in characters. */
  chars: number;
}

export interface AppMapEntry extends AppMapRange {
  name: string;
  /** `part` is a fallback: a fixed slice of a section that has nothing to name. */
  kind: 'function' | 'component' | 'class' | 'const' | 'part';
}

export interface AppMapSection extends AppMapRange {
  name: string;
  kind: 'markup' | 'style' | 'script';
  /** What the tag says of itself — a script's `type` and `src` — clamped. */
  label: string;
  entries: AppMapEntry[];
}

/** Embedded data: listed and sized, elided from reads and searches. Always a character range. */
export interface AppMapOpaque extends AppMapRange {
  name: string;
  kind: 'data-uri' | 'base64' | 'json';
  label: string;
}

export interface AppMap {
  lines: number;
  chars: number;
  sections: AppMapSection[];
  opaque: AppMapOpaque[];
}

// ── Lines ────────────────────────────────────────────────────────────────────────────────────

/** A file's lines by offset: `\n` ends a line (a `\r` before it belongs to the break). */
export interface LineIndex {
  /** The offset each line starts at. */
  starts: number[];
  /** How many lines the file has: a final line break does not open another line. */
  lines: number;
}

export function indexLines(html: string): LineIndex {
  const starts = [0];
  for (let at = html.indexOf('\n'); at !== -1; at = html.indexOf('\n', at + 1)) starts.push(at + 1);
  const lines = html === '' ? 0 : html.endsWith('\n') ? starts.length - 1 : starts.length;
  return { starts, lines };
}

/** The 1-based line `offset` is on, never past the last line. */
export function lineAt(index: LineIndex, offset: number): number {
  const { starts } = index;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if ((starts[mid] as number) <= offset) low = mid;
    else high = mid - 1;
  }
  return Math.max(1, Math.min(low + 1, index.lines));
}

/** The offset just past a line's text: its line break (`\n` or `\r\n`) is not part of it. */
export function lineEnd(html: string, index: LineIndex, line: number): number {
  const next = index.starts[line];
  if (next === undefined) return html.length;
  return next >= 2 && html.charCodeAt(next - 2) === 13 ? next - 2 : next - 1;
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;
const splitsPair = (text: string, offset: number): boolean =>
  offset > 0 && offset < text.length && isLowSurrogate(text.charCodeAt(offset)) && isHighSurrogate(text.charCodeAt(offset - 1));

/** Move `offset` back off the middle of a surrogate pair. */
export function snapBack(text: string, offset: number): number {
  return splitsPair(text, offset) ? offset - 1 : offset;
}

/** Move `offset` forward off the middle of a surrogate pair. */
export function snapForward(text: string, offset: number): number {
  return splitsPair(text, offset) ? offset + 1 : offset;
}

/** The offsets a range covers: `[from, to)`. */
export function offsetsOf(html: string, index: LineIndex, range: AppMapRange): { from: number; to: number } {
  const lineStart = index.starts[range.startLine - 1] ?? html.length;
  if (range.startChar !== undefined && range.endChar !== undefined) return { from: lineStart + range.startChar - 1, to: lineStart + range.endChar };
  return { from: lineStart, to: lineEnd(html, index, range.endLine) };
}

// ── Character classes ────────────────────────────────────────────────────────────────────────

const isSpace = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
const isDigit = (code: number): boolean => code >= 48 && code <= 57;
const isLetter = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
/** A character an identifier may hold: letters, digits, `_`, `$`, and anything past ASCII. */
const isWord = (code: number): boolean => isLetter(code) || isDigit(code) || code === 95 || code === 36 || code > 127;
const isBase64 = (code: number): boolean => isLetter(code) || isDigit(code) || code === 43 || code === 47;
const codesOf = (chars: string): Set<number> => new Set([...chars].map((char) => char.charCodeAt(0)));

// ── Pass 1: HTML sections ────────────────────────────────────────────────────────────────────

interface RawSection {
  kind: AppMapSection['kind'];
  start: number;
  end: number;
  label: string;
  /** A script's own text, when it is JavaScript: where the declaration pass runs. */
  code?: { from: number; to: number };
}

/** A tag's `type` or `src` — a whole attribute name, so `data-src` is not one. */
const TAG_ATTRIBUTE = /(?:^|\s)(type|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** What a tag name must be followed by to be that tag: `<scripted>` is not a script. */
const endsTagName = (code: number): boolean => Number.isNaN(code) || isSpace(code) || code === 62 || code === 47;

/** `script` or `style` when the `<` at `lt` opens (or, with `closing`, closes) one. */
function tagAt(html: string, lt: number, closing: boolean): 'script' | 'style' | undefined {
  const at = closing ? lt + 2 : lt + 1;
  if ((html.charCodeAt(at) | 32) !== 115 /* s */) return undefined;
  const second = html.charCodeAt(at + 1) | 32;
  const name = second === 99 /* c */ ? 'script' : second === 116 /* t */ ? 'style' : undefined;
  if (name === undefined || html.slice(at, at + name.length).toLowerCase() !== name) return undefined;
  return endsTagName(html.charCodeAt(at + name.length)) ? name : undefined;
}

/** The offset just past the `>` that ends the tag opened before `from`; a quoted `>` does not. */
function tagEnd(html: string, from: number): number {
  let quote = 0;
  for (let i = from; i < html.length; i++) {
    const code = html.charCodeAt(i);
    if (quote !== 0) {
      if (code === quote) quote = 0;
    } else if (code === 34 || code === 39) quote = code;
    else if (code === 62) return i + 1;
  }
  return html.length;
}

/** Text from an app, made safe to sit on one line of a map: no control or line-break characters. */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ').trim();
}

function clampHead(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, snapBack(text, max));
}

/** Clamp to `max` characters, keeping the END — of a url, the file name is the telling part. */
function clampTail(text: string, max: number): string {
  return text.length <= max ? text : `…${text.slice(snapForward(text, text.length - max + 1))}`;
}

const JS_TYPE = /^$|javascript|ecmascript|babel|jsx|^module$/i;

function scriptLabel(tag: string): { label: string; js: boolean } {
  let type: string | undefined;
  let src: string | undefined;
  for (const match of tag.matchAll(TAG_ATTRIBUTE)) {
    const value = oneLine(match[2] ?? match[3] ?? match[4] ?? '');
    if ((match[1] as string).toLowerCase() === 'type') type ??= value;
    else src ??= value;
  }
  const typed = type !== undefined && type !== '' ? ` type="${clampHead(type, 24)}"` : '';
  const room = APP_MAP_LIMITS.labelChars - 'script'.length - typed.length - ' src=""'.length;
  const sourced = src !== undefined && src !== '' ? ` src="${clampTail(src, Math.max(8, room))}"` : '';
  return { label: clampHead(`script${typed}${sourced}`, APP_MAP_LIMITS.labelChars), js: src === undefined && JS_TYPE.test(type ?? '') };
}

function scanSections(html: string): RawSection[] {
  const out: RawSection[] = [];
  let markupFrom = 0;
  const markup = (to: number): void => {
    let start = markupFrom;
    let end = to;
    while (start < end && isSpace(html.charCodeAt(start))) start += 1;
    while (end > start && isSpace(html.charCodeAt(end - 1))) end -= 1;
    if (end > start) out.push({ kind: 'markup', start, end, label: 'markup' });
  };

  let at = 0;
  while (at < html.length) {
    const lt = html.indexOf('<', at);
    if (lt === -1) break;
    if (html.startsWith('!--', lt + 1)) {
      const close = html.indexOf('-->', lt + 4);
      at = close === -1 ? html.length : close + 3;
      continue;
    }
    const kind = tagAt(html, lt, false);
    if (kind === undefined) {
      at = lt + 1;
      continue;
    }
    const contentFrom = tagEnd(html, lt + 1 + kind.length);
    // The element ends at the first closer, wherever it sits — a string, a comment — as HTML has it.
    let close = html.indexOf('</', contentFrom);
    while (close !== -1 && tagAt(html, close, true) !== kind) close = html.indexOf('</', close + 2);
    const contentTo = close === -1 ? html.length : close;
    const end = close === -1 ? html.length : tagEnd(html, close + 2);
    markup(lt);
    if (kind === 'style') out.push({ kind, start: lt, end, label: 'style' });
    else {
      // Only the head of the tag is read for its label, so a pathological tag costs nothing.
      const { label, js } = scriptLabel(html.slice(lt, Math.min(contentFrom, lt + 2_000)));
      out.push({ kind, start: lt, end, label, ...(js && contentTo > contentFrom ? { code: { from: contentFrom, to: contentTo } } : {}) });
    }
    markupFrom = end;
    at = end;
  }
  markup(html.length);

  if (out.length <= APP_MAP_LIMITS.maxSections) return out;
  const kept = out.slice(0, APP_MAP_LIMITS.maxSections - 1);
  const rest = out.slice(APP_MAP_LIMITS.maxSections - 1);
  kept.push({ kind: 'markup', start: (rest[0] as RawSection).start, end: (rest.at(-1) as RawSection).end, label: `rest of the file (${rest.length} more sections)` });
  return kept;
}

// ── Pass 2: top-level declarations of a script ───────────────────────────────────────────────

interface RawEntry {
  name: string;
  kind: AppMapEntry['kind'];
  start: number;
  end: number;
}

/**
 * A declaration at the start of a statement: 1 `function`, 2 `class`, 3 the name. The white space
 * around a generator's `*` is ONE run unless the `*` is there (`\s*(?:\*\s*)?`): two adjacent
 * `\s*` around an optional `*` try every split of a long run, which is quadratic.
 */
const DECLARATION = /(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:(function)(?![\w$])\s*(?:\*\s*)?|(class)\s+|(?:const|let|var)\s+)([A-Za-z_$][\w$]*)/y;
/** On a declaration's first line: its value is a function. */
const FUNCTION_VALUED = /=>|\bfunction\b|\b(?:memo|forwardRef|useCallback)\s*\(/;
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*[a-z]/;
/** A word a regex literal may follow (after any other word, `/` divides). */
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'do', 'else', 'void', 'delete', 'throw', 'yield', 'await']);
/** After these a `/` starts a regex literal. `<`, `>` and `}` are left out: in JSX they precede `/` in a closing tag. */
const REGEX_AFTER = codesOf('(,=:[!&|?{;+-*~^');
/** After these a statement goes on over a line break. */
const CONTINUES_AFTER = codesOf('=,+-*/%&|^<>?:.([{!~');
/** A line that begins with one of these continues the statement before it. */
const CONTINUES_WITH = codesOf('.,?:=+-*%&|^<>([)]}`');

/**
 * The named top-level declarations in `html[from, to)`, read as JavaScript (JSX included).
 *
 * One forward pass. It tracks only what decides "is this the top level": bracket depth, and
 * the places brackets do not count — strings, template text, comments, regex literals. A
 * quoted string ends at its quote or at the end of its line (JavaScript's own rule), so an
 * apostrophe in JSX text costs at most the rest of that line. A statement ends at a `;`, at the
 * `}` that closes a function or class declaration, or at a line break that nothing continues.
 */
function scanDeclarations(html: string, from: number, to: number, limit: number): RawEntry[] {
  const out: RawEntry[] = [];
  let depth = 0;
  /** The depth each open `${` was entered at. */
  const templates: number[] = [];
  let statementOpen = false;
  /** The statement is a function or class declaration: it ends at its closing brace. */
  let block = false;
  let open: { name: string; kind: AppMapEntry['kind']; start: number } | undefined;
  let lastCode = 0;
  let lastEnd = from;
  let wordFrom = -1;
  /** The next significant character a line-break check has already looked ahead to. */
  let peeked = -1;

  const atTop = (): boolean => depth === 0 && templates.length === 0;
  const endStatement = (end: number): void => {
    if (open !== undefined) out.push({ ...open, end });
    open = undefined;
    statementOpen = false;
    block = false;
  };
  /** Template text from `start`: to its closing backtick, or into a `${`. */
  const templateText = (start: number): number => {
    for (let i = start; i < to; i++) {
      const code = html.charCodeAt(i);
      if (code === 92) i += 1;
      else if (code === 96) return i + 1;
      else if (code === 36 && html.charCodeAt(i + 1) === 123) {
        templates.push(depth);
        return i + 2;
      }
    }
    return to;
  };

  let i = from;
  while (i < to && out.length <= limit) {
    const code = html.charCodeAt(i);
    if (code === 10) {
      if (statementOpen && atTop() && i >= peeked && !CONTINUES_AFTER.has(lastCode)) {
        let next = i + 1;
        while (next < to && isSpace(html.charCodeAt(next))) next += 1;
        peeked = next;
        if (next >= to || !CONTINUES_WITH.has(html.charCodeAt(next))) endStatement(lastEnd);
      }
      i += 1;
      continue;
    }
    if (isSpace(code)) {
      i += 1;
      continue;
    }
    if (code === 47 /* / */) {
      const next = html.charCodeAt(i + 1);
      if (next === 47) {
        const end = html.indexOf('\n', i);
        i = end === -1 || end > to ? to : end;
        continue;
      }
      if (next === 42) {
        const end = html.indexOf('*/', i + 2);
        i = end === -1 || end + 2 > to ? to : end + 2;
        continue;
      }
    }

    // A significant character. At the top level, with no statement open, it starts one.
    if (!statementOpen && atTop()) {
      statementOpen = true;
      DECLARATION.lastIndex = i;
      const found = DECLARATION.exec(html);
      if (found !== null && DECLARATION.lastIndex <= to) {
        const name = found[3] as string;
        block = found[1] !== undefined || found[2] !== undefined;
        const nameEnd = DECLARATION.lastIndex;
        const firstLine = html.slice(nameEnd, Math.min(to, nameEnd + 200)).split('\n', 1)[0] as string;
        const callable = found[1] !== undefined || (found[2] === undefined && FUNCTION_VALUED.test(firstLine));
        open = { name, start: i, kind: found[2] !== undefined ? 'class' : callable ? (PASCAL_CASE.test(name) ? 'component' : 'function') : 'const' };
      }
    }

    if (code === 34 || code === 39) {
      // A quoted string: to its quote, or to the end of its line.
      let j = i + 1;
      for (; j < to; j++) {
        const inner = html.charCodeAt(j);
        if (inner === 92) j += 1;
        else if (inner === code || inner === 10) break;
      }
      i = j < to && html.charCodeAt(j) === code ? j + 1 : Math.min(j, to);
    } else if (code === 96) {
      i = templateText(i + 1);
    } else if (code === 123 || code === 40 || code === 91) {
      depth += 1;
      i += 1;
    } else if (code === 125 && templates.length > 0 && depth === templates[templates.length - 1]) {
      templates.pop();
      i = templateText(i + 1);
    } else if (code === 125 || code === 41 || code === 93) {
      depth = Math.max(0, depth - 1);
      i += 1;
      if (code === 125 && block && atTop()) endStatement(i);
    } else if (code === 59) {
      i += 1;
      if (atTop()) endStatement(i);
    } else if (code === 47) {
      // Not a comment: a regex literal where an expression may start, else a division.
      const regex = isWord(lastCode)
        ? wordFrom !== -1 && lastEnd - wordFrom <= 6 && REGEX_AFTER_WORD.has(html.slice(wordFrom, lastEnd))
        : lastCode === 0 || REGEX_AFTER.has(lastCode);
      i += 1;
      if (regex) {
        let inClass = false;
        for (; i < to; i++) {
          const inner = html.charCodeAt(i);
          if (inner === 92) i += 1;
          else if (inner === 10) break;
          else if (inner === 91) inClass = true;
          else if (inner === 93) inClass = false;
          else if (inner === 47 && !inClass) {
            i += 1;
            break;
          }
        }
        i = Math.min(i, to);
      }
    } else if (isWord(code)) {
      wordFrom = i;
      while (i < to && isWord(html.charCodeAt(i))) i += 1;
    } else {
      i += 1;
    }
    lastCode = html.charCodeAt(i - 1);
    lastEnd = i;
  }
  if (open !== undefined) endStatement(lastEnd);
  return out;
}

// ── Pass 3: embedded data on long lines ──────────────────────────────────────────────────────

interface RawOpaque {
  kind: AppMapOpaque['kind'];
  start: number;
  end: number;
  label: string;
}

const MIME = /[a-z]+\/[a-z0-9.+-]+/iy;

/** The first `code` in `html[from, to)`, or `to`. A bounded walk: never past the line. */
function findInLine(html: string, code: number, from: number, to: number): number {
  for (let i = from; i < to; i++) if (html.charCodeAt(i) === code) return i;
  return to;
}

/** A `data:` URI starting at `at`: to the quote or parenthesis that opened it, else to a delimiter. */
function dataUriAt(html: string, at: number, lineTo: number): RawOpaque | undefined {
  MIME.lastIndex = at + 5;
  const mime = MIME.exec(html);
  if (mime === null || MIME.lastIndex > lineTo) return undefined;
  const base64 = html.startsWith(';base64', MIME.lastIndex) ? ';base64' : '';
  const before = at > 0 ? html.charCodeAt(at - 1) : 0;
  let end: number;
  if (before === 34 || before === 39 || before === 96) end = findInLine(html, before, at, lineTo);
  else if (before === 40) end = findInLine(html, 41, at, lineTo);
  else {
    end = at;
    while (end < lineTo) {
      const code = html.charCodeAt(end);
      if (isSpace(code) || code === 34 || code === 39 || code === 96 || code === 41 || code === 60 || code === 62) break;
      end += 1;
    }
  }
  return { kind: 'data-uri', start: at, end, label: clampHead(oneLine(`data:${mime[0].toLowerCase()}${base64}`), APP_MAP_LIMITS.labelChars) };
}

const isNumberStart = (code: number): boolean => isDigit(code) || code === 45 || code === 43 || code === 46;

/**
 * A JSON-like literal starting at the bracket at `at`: strings, numbers, `true`/`false`/`null`,
 * bare keys, brackets, commas and colons — and nothing else, so an object that holds code is
 * not data. Answers the offset past its closing bracket, or MINUS the offset the scan stopped
 * at: the caller resumes there, so a failed attempt never has its characters scanned again.
 */
function jsonEnd(html: string, at: number, lineTo: number): number {
  let depth = 0;
  let i = at;
  while (i < lineTo) {
    const code = html.charCodeAt(i);
    if (code === 91 || code === 123) depth += 1;
    else if (code === 93 || code === 125) {
      depth -= 1;
      if (depth === 0) return i + 1;
    } else if (code === 34 || code === 39) {
      let j = i + 1;
      for (; j < lineTo; j++) {
        const inner = html.charCodeAt(j);
        if (inner === 92) j += 1;
        else if (inner === code) break;
      }
      if (j >= lineTo) return -lineTo;
      i = j;
    } else if (isWord(code) || isNumberStart(code)) {
      const wordStart = i;
      while (i < lineTo && (isWord(html.charCodeAt(i)) || isNumberStart(html.charCodeAt(i)))) i += 1;
      if (!isNumberStart(code)) {
        const word = i - wordStart <= 5 ? html.slice(wordStart, i) : '';
        if (word !== 'true' && word !== 'false' && word !== 'null') {
          // A bare word is a key — a colon follows it — or this is not data.
          let next = i;
          while (next < lineTo && isSpace(html.charCodeAt(next))) next += 1;
          if (html.charCodeAt(next) !== 58) return -Math.max(i, at + 1);
        }
      }
      continue;
    } else if (!isSpace(code) && code !== 44 && code !== 58) return -Math.max(i, at + 1);
    i += 1;
  }
  return -lineTo;
}

function scanOpaque(html: string, index: LineIndex): RawOpaque[] {
  const out: RawOpaque[] = [];
  const { opaqueMinChars, jsonMinChars, maxOpaque } = APP_MAP_LIMITS;
  for (let line = 1; line <= index.lines && out.length < maxOpaque; line++) {
    const lineFrom = index.starts[line - 1] as number;
    const lineTo = lineEnd(html, index, line);
    // A span has no line break, so a short line holds none: formatted code costs nothing here.
    if (lineTo - lineFrom < opaqueMinChars) continue;
    let runFrom = -1;
    const endRun = (at: number): void => {
      if (runFrom !== -1 && at - runFrom >= opaqueMinChars && out.length < maxOpaque) {
        let end = at;
        while (end < lineTo && end - at < 2 && html.charCodeAt(end) === 61) end += 1;
        out.push({ kind: 'base64', start: runFrom, end, label: 'base64 data' });
      }
      runFrom = -1;
    };
    let i = lineFrom;
    while (i < lineTo && out.length < maxOpaque) {
      const code = html.charCodeAt(i);
      if (code === 100 /* d */ && html.startsWith('data:', i)) {
        const uri = dataUriAt(html, i, lineTo);
        if (uri !== undefined && uri.end - uri.start >= opaqueMinChars) {
          endRun(i);
          out.push(uri);
          i = uri.end;
          continue;
        }
      }
      if (code === 91 || code === 123) {
        endRun(i);
        const end = jsonEnd(html, i, lineTo);
        if (end > 0 && end - i >= jsonMinChars) out.push({ kind: 'json', start: i, end, label: 'JSON data' });
        i = Math.abs(end);
        continue;
      }
      if (isBase64(code)) {
        if (runFrom === -1) runFrom = i;
      } else endRun(i);
      i += 1;
    }
    endRun(Math.min(i, lineTo));
  }
  return out;
}

// ── Assembly ─────────────────────────────────────────────────────────────────────────────────

/** `[start, end)` as a range: whole lines, or characters when it lies inside one over-long line. */
function toRange(html: string, index: LineIndex, start: number, end: number, alwaysChars = false): AppMapRange {
  const startLine = lineAt(index, start);
  const endLine = lineAt(index, Math.max(start, end - 1));
  const lineStart = index.starts[startLine - 1] as number;
  const byChars = startLine === endLine && (alwaysChars || lineEnd(html, index, startLine) - lineStart > APP_MAP_LIMITS.longLineChars);
  return byChars ? { startLine, endLine, startChar: start - lineStart + 1, endChar: end - lineStart, chars: end - start } : { startLine, endLine, chars: end - start };
}

/** Fixed parts that tile `[start, end)`: by lines, or by characters when it is one line. */
function partsOf(html: string, index: LineIndex, sectionName: string, start: number, end: number, forced: boolean): AppMapEntry[] {
  const { chunkLines, chunkChars, maxPartsPerSection } = APP_MAP_LIMITS;
  const startLine = lineAt(index, start);
  const endLine = lineAt(index, Math.max(start, end - 1));
  const parts: AppMapEntry[] = [];
  const name = (): string => `${sectionName}.part-${parts.length + 1}`;
  if (startLine === endLine) {
    if (end - start <= chunkChars) return [];
    const size = Math.max(chunkChars, Math.ceil((end - start) / maxPartsPerSection));
    for (let from = start; from < end; ) {
      const to = from + size >= end ? end : Math.max(from + 1, snapBack(html, from + size));
      parts.push({ name: name(), kind: 'part', ...toRange(html, index, from, to, true) });
      from = to;
    }
    return parts;
  }
  const lines = endLine - startLine + 1;
  if (lines <= chunkLines && !forced) return [];
  const size = Math.max(chunkLines, Math.ceil(lines / maxPartsPerSection));
  for (let first = startLine; first <= endLine; first += size) {
    const last = Math.min(endLine, first + size - 1);
    const from = Math.max(start, index.starts[first - 1] as number);
    const to = Math.min(end, lineEnd(html, index, last));
    parts.push({ name: name(), kind: 'part', startLine: first, endLine: last, chars: Math.max(0, to - from) });
  }
  return parts;
}

/** The map of `html`. Pure, deterministic, linear in the file, bounded in size; never throws. */
export function buildAppMap(html: string): AppMap {
  if (html === '') return { lines: 0, chars: 0, sections: [], opaque: [] };
  const index = indexLines(html);

  const taken = new Set<string>();
  /** A name from the app, clamped, and unique in this map. */
  const unique = (wanted: string): string => {
    const base = clampHead(wanted, APP_MAP_LIMITS.nameChars - 6);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}#${n}`;
    taken.add(name);
    return name;
  };

  // The map's own names are taken first: a declaration called `script-1` or `data-1` gives way.
  const counts = { markup: 0, style: 0, script: 0 };
  const raw = scanSections(html);
  const sectionNames = raw.map((section) => unique(`${section.kind}-${(counts[section.kind] += 1)}`));
  const opaque = scanOpaque(html, index).map((data, at): AppMapOpaque => ({ name: unique(`data-${at + 1}`), kind: data.kind, label: data.label, ...toRange(html, index, data.start, data.end, true) }));

  /** How many more declarations this map may name. */
  let room: number = APP_MAP_LIMITS.maxEntries;
  const sections = raw.map((section, at): AppMapSection => {
    const name = sectionNames[at] as string;
    let entries: AppMapEntry[] = [];
    if (section.code !== undefined) {
      // The scan stops one past the room that is left: enough to know the section does not fit.
      const found = scanDeclarations(html, section.code.from, section.code.to, room);
      if (found.length > room) entries = partsOf(html, index, name, section.start, section.end, true);
      else {
        room -= found.length;
        entries = found.map((entry) => ({ name: unique(entry.name), kind: entry.kind, ...toRange(html, index, entry.start, Math.max(entry.start + 1, entry.end)) }));
      }
    }
    if (entries.length === 0) entries = partsOf(html, index, name, section.start, section.end, false);
    return { name, kind: section.kind, label: section.label, ...toRange(html, index, section.start, section.end), entries };
  });

  return { lines: index.lines, chars: html.length, sections, opaque };
}

type Named = AppMapSection | AppMapEntry | AppMapOpaque;

/** Every name in the map: each section, then its entries, then the data spans. */
export function mapNames(map: AppMap): string[] {
  return [...map.sections.flatMap((section) => [section.name, ...section.entries.map((entry) => entry.name)]), ...map.opaque.map((data) => data.name)];
}

/** The thing called `name`: exactly, else in any case when only one thing is called that. */
export function findInMap(map: AppMap, name: string): Named | undefined {
  const all: Named[] = [...map.sections, ...map.sections.flatMap((section) => section.entries), ...map.opaque];
  const exact = all.find((item) => item.name === name);
  if (exact !== undefined) return exact;
  const lowered = name.toLowerCase();
  const loose = all.filter((item) => item.name.toLowerCase() === lowered);
  return loose.length === 1 ? loose[0] : undefined;
}

// ── Rendering ────────────────────────────────────────────────────────────────────────────────

/** A range as the map prints it — and as the reader accepts it: `L12`, `L12–L40`, `L1 c5001–c9200`. */
function rangeText(range: AppMapRange): string {
  if (range.startChar !== undefined && range.endChar !== undefined) return `L${range.startLine} c${range.startChar}–c${range.endChar}`;
  return range.startLine === range.endLine ? `L${range.startLine}` : `L${range.startLine}–L${range.endLine}`;
}

/** The range from the start of `first` to the end of `last`. */
function spanText(first: AppMapRange, last: AppMapRange): string {
  if (first.startChar !== undefined && last.endChar !== undefined && first.startLine === last.endLine) return `L${first.startLine} c${first.startChar}–c${last.endChar}`;
  return first.startLine === last.endLine ? `L${first.startLine}` : `L${first.startLine}–L${last.endLine}`;
}

function countOf(entries: readonly AppMapEntry[]): string {
  const noun = entries[0]?.kind === 'part' ? 'part' : 'declaration';
  return `${entries.length} ${noun}${entries.length === 1 ? '' : 's'}`;
}

const RANGES_LINE = 'Ranges: "L12–L40" is lines 12 to 40; "L1 c5001–c9200" is characters 5001 to 9200 of line 1.';

/**
 * One rendering. `group` is how many of a section's entries share a line: 1 gives each its
 * own, more gives a range with the names it covers, 0 gives the sections alone with a count.
 */
function renderLevel(map: AppMap, group: number): string {
  const lines = [`App file: ${map.lines} lines, ${map.chars} characters.`, RANGES_LINE];
  for (const section of map.sections) {
    const counted = group === 0 && section.entries.length > 0 ? ` · ${countOf(section.entries)}` : '';
    lines.push(`${section.name} · ${rangeText(section)} · ${section.chars} chars · ${section.label}${counted}`);
    if (group === 1) for (const entry of section.entries) lines.push(`  ${entry.name} · ${rangeText(entry)} · ${entry.kind}`);
    for (let at = 0; group > 1 && at < section.entries.length; at += group) {
      const run = section.entries.slice(at, at + group);
      const first = run[0] as AppMapEntry;
      const last = run.at(-1) as AppMapEntry;
      const named = first.kind === 'part' ? '' : `: ${run.length <= 4 ? run.map((entry) => entry.name).join(', ') : `${first.name} … ${last.name}`}`;
      lines.push(`  ${spanText(first, last)} · ${countOf(run)}${named}`);
    }
  }
  if (map.opaque.length > 0 && group === 1) {
    lines.push('Embedded data (listed, never shown in a read — read one by its name to see it):');
    for (const data of map.opaque) lines.push(`  ${data.name} · ${rangeText(data)} · ${data.chars} chars · ${data.label}`);
  } else if (map.opaque.length > 0) {
    const total = map.opaque.reduce((sum, data) => sum + data.chars, 0);
    lines.push(`Embedded data: ${map.opaque.length} spans, ${total} chars (${(map.opaque[0] as AppMapOpaque).name} … ${(map.opaque.at(-1) as AppMapOpaque).name}), never shown in a read.`);
  }
  return lines.join('\n');
}

/**
 * How many entries share a line at each level of coarsening, finest first; 0 is sections alone.
 * The steps are small so a budget is used, not merely met: the first level that fits is taken.
 */
const GROUPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 256, 512, 1024, 0] as const;

/**
 * The map as text, within `maxChars`. A budget is met by COARSENING — entries share a line,
 * then sections stand alone, then one summary line — never by cutting a line: every line of
 * every rendering is whole, and every range it shows is one the reader accepts. The empty
 * string means even the summary does not fit.
 */
export function renderAppMap(map: AppMap, maxChars: number): string {
  if (!(maxChars > 0)) return '';
  if (map.sections.length === 0 && map.opaque.length === 0) {
    const empty = 'App file: empty.';
    return empty.length <= maxChars ? empty : '';
  }
  for (const group of GROUPS) {
    const text = renderLevel(map, group);
    if (text.length <= maxChars) return text;
  }
  const summary = `App file: ${map.lines} lines, ${map.chars} characters, ${map.sections.length} sections — read it by line range.`;
  return summary.length <= maxChars ? summary : '';
}
