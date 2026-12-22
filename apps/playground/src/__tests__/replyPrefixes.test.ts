// replyPrefixes.test.ts — TASK-20261221-proven-updates AC7 (row 15): a tool-free reply that
// was CUT SHORT never answers a change — and NO carve-out.
//
// A framed reply ends with the line `END <token> <n>`, n the number of units it sent. For
// EVERY prefix of every reply in the table — both kinds of change, cut at each character, the
// middle of a CRLF, of the END line and of its NUMBER included — the answer is pinned exactly:
//
//   - a prefix that holds the whole END line answers exactly what the whole reply answers;
//   - a prefix that does not is a NAMED MISS, whatever the text so far holds — whole blocks, a
//     whole document, a page that ends in an inner `</html>`:
//       · before a marker line of the turn is whole the frame has not been used: "no change
//         found" — or "did not use this turn's frame" when the text so far visibly holds a
//         document or blocks without the token (an unframed draft; the opening marker line
//         itself, cut inside its token);
//       · from there on, "not a complete change" (`cut-off`), and the fault says how far the
//         END line got: `no-end-line` until its token is whole; `no-count` when the text
//         stops between the token and the number; and — a line ends where the text ends, so
//         `END <token> 1` of `END <token> 12` IS an END line — `count-mismatch` when it stops
//         INSIDE the number: twelve units were read and the line says one.
//
// The property is about replies that MEAN a change. One that the grammar refuses — a marker
// line after its END line, a count that is off — is refused whole; framedReply.test.ts and
// replyCount.test.ts have those.
//
// (Read WITHOUT a token there is no such property: the reader is `main`'s, which finds a
// complete document wherever one stands. A brain that can be given a token is given one.)
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, frameMarkers, parseEditBlocks, readFramedReply, type EditOp, type FrameToken } from '../agent/edits.js';
import { extractAppChange, extractAppHtml, type AppChange } from '../agent/webllm/appHtml.js';

import { endLine, tokenFor } from './frameTokens.js';

const CURRENT = [
  '<!doctype html>',
  '<html><head><title>Counter</title></head>',
  '<body>',
  '  <button id="inc" style="color: red">add</button>',
  '  <p id="out">0</p>',
  '  <script>',
  '    let count = 0;',
  "    function render() { document.getElementById('out').textContent = String(count); }",
  '  </script>',
  '</body>',
  '</html>',
].join('\n');

const DRAFT = CURRENT.replace('Counter', 'Draft');
const REVISION = CURRENT.replace('color: red', 'color: blue');
/** The XHTML doctype, written over two lines as it usually is. */
const LEGACY = REVISION.replace('<!doctype html>', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n  "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">');
/** A page that TALKS about its closing tag: in a sentence, in quotes, and in a wrongly ended script. */
const TALKS_ABOUT = REVISION.replace(
  '<body>',
  '<body>\n<p>Every page ends with </html>, remember.</p>\n<p>The tag "</html>" ends it.</p>\n<script>\n  w.document.write(\'<script src="x.js"></script></body></html>\');\n</script>',
);
/** A page that shows markup in a <pre>, unescaped: its own text holds an inner `</html>` at a line's end. */
const SHOWS_MARKUP = REVISION.replace('<body>', '<body>\n<pre><html><body></body></html>\n</pre>');

/**
 * A document that carries, as TEXT, everything a reader of HTML would take for structure: a
 * `</html>` and a whole inner document in script strings, in a comment, in a textarea and in
 * an attribute value; a ``` line, a fenced page and a `=======` line in a script. (Its inner
 * documents' doctypes stand in the middle of their lines: a line that BEGINS with one would be
 * a second page in the unit — ruling 10.)
 */
const EXPORTER = [
  '<!doctype html>',
  '<html><head><title>Exporter</title>',
  '<style>',
  '  /* </html> */',
  '  body { margin: 0; }',
  '</style>',
  '</head>',
  '<body data-note="a > b </html>">',
  '<!-- the page ends with </html> -->',
  '<textarea id="src"><!doctype html>',
  '<html><body>sample</body></html></textarea>',
  '<iframe srcdoc="<!doctype html><html><body>hi</body></html>"></iframe>',
  '<script>',
  "  const shell = '<!doctype html><html><body>' + rows + '</body></html>';",
  '  const prompt = `',
  '```html',
  '=======',
  'page: <!doctype html>',
  '<html></html>',
  '```',
  '`;',
  '  download(shell, prompt);',
  '</script>',
  '</body>',
  '</html>',
].join('\n');
/** A page whose prompt template holds two fenced examples, the second a whole page (slice 15's probe). */
const TWO_EXAMPLES = [
  '<!doctype html>',
  '<html><head><title>Prompter</title></head><body>',
  '<script>',
  'const prompt = `Data first:',
  '```json',
  '{}',
  '```',
  'Then the page:',
  '```html',
  '<!doctype html>',
  '<html><body>Hello</body></html>',
  '```',
  '`;',
  '</script>',
  '</body></html>',
].join('\n');
/** The same page with the example's doctype in the middle of its line: the page a DOCUMENT unit can carry. */
const TWO_EXAMPLES_INLINE = TWO_EXAMPLES.replace('```html\n<!doctype html>', '```html\n<!-- a page --><!doctype html>');

const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';
const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;

const T = tokenFor(CURRENT);
/** A token some earlier turn was given: its marker lines and its END line are in the app below, as text. */
const STALE_TOKEN = tokenFor(CURRENT, 7);
const STALE = frameMarkers(STALE_TOKEN);
const STALE_END = endLine(STALE_TOKEN, 2);
const { search, divider, replace } = EDIT_BLOCK_MARKERS;

/**
 * An app whose own code holds everything a reply's structure is made of: a `=======` line,
 * a whole block of the old, unframed grammar, and a whole framed block and a whole framed
 * document — END line included — under another turn's token.
 */
const GRAMMAR_APP = [
  '<!doctype html>',
  '<html><head><title>Merge Tutor</title></head>',
  '<body>',
  '<pre id="old">',
  search,
  'before',
  divider,
  'after',
  replace,
  '</pre>',
  '<pre id="framed">',
  STALE.search,
  'before',
  STALE.divider,
  'after',
  STALE.replace,
  STALE.documentOpen,
  STALE.documentClose,
  STALE_END,
  '</pre>',
  '<script>',
  '  const heading = `',
  'Changes',
  divider,
  '`;',
  '</script>',
  '</body>',
  '</html>',
].join('\n');
const G = tokenFor(GRAMMAR_APP);

/** An app of twelve one-line constants: twelve edits make the END line's number two digits long. */
const TWELVE = Array.from({ length: 12 }, (_, index) => `v${index}`);
const TWELVE_APP = ['<!doctype html>', '<html><head><title>Twelve</title></head><body>', '<script>', ...TWELVE.map((name) => `  const ${name} = 1;`), '</script>', '</body></html>'].join('\n');
const TWELVE_EDITS: EditOp[] = TWELVE.map((name) => ({ oldString: `  const ${name} = 1;`, newString: `  const ${name} = 2;` }));

const EDITS: EditOp[] = [
  { oldString: '  <button id="inc" style="color: red">add</button>', newString: '  <button id="inc" style="color: blue">add</button>' },
  { oldString: '    let count = 0;', newString: '    let count = 10;\n    let step = 1;' },
  { oldString: '<title>Counter</title>', newString: '<title>Tally</title>' },
];
/** Block bodies that look like a whole document, and hold divider lines of the old grammar. */
const DOCUMENT_SHAPED: EditOp[] = [
  { oldString: '<!doctype html>', newString: '<!doctype html>\n<!-- v2 -->' },
  { oldString: '</body>\n</html>', newString: '<footer>=======</footer>\n=======\n</body>\n</html>' },
];
/** Edits whose SEARCH and REPLACE parts copy the app's own marker lines. */
const GRAMMAR_EDITS: EditOp[] = [
  { oldString: [search, 'before', divider, 'after', replace].join('\n'), newString: [search, 'old', divider, 'new', replace].join('\n') },
  { oldString: [STALE.search, 'before', STALE.divider].join('\n'), newString: [STALE.search, 'earlier', STALE.divider].join('\n') },
  { oldString: ['Changes', divider].join('\n'), newString: ['What changed', divider, divider].join('\n') },
  { oldString: STALE_END, newString: [STALE_END, STALE_END].join('\n') },
];
/** Edits to the page a DOCUMENT unit cannot carry: its sample document, doctype line and all, in both parts of a block. */
const SAMPLE_EDITS: EditOp[] = [
  { oldString: '<!doctype html>\n<html><body>Hello</body></html>', newString: '<!doctype html>\n<html><body>Goodbye</body></html>\n<!doctype html>' },
  { oldString: 'Then the page:', newString: 'Then a page:' },
];

interface FramedRow {
  name: string;
  /** The app the reply changes, and the token its turn was given. */
  current: string;
  token: FrameToken;
  /** The reply up to its END line. */
  body: string;
  /** The number of units the reply sends: what its END line says. */
  units: number;
  /** Text after the END line: prose, whatever it looks like — it holds no line of this turn. */
  after?: string;
  /** What the whole reply means. */
  means: AppChange;
  /** The edits the whole reply holds. */
  edits: EditOp[];
}

const blockText = (edit: EditOp, token: FrameToken): string => {
  const markers = frameMarkers(token);
  return [markers.search, edit.oldString, markers.divider, edit.newString, markers.replace].join('\n');
};
/** `html` as a document unit of the turn `token` was given. */
const unit = (html: string, token: FrameToken): string => [frameMarkers(token).documentOpen, html, frameMarkers(token).documentClose].join('\n');

/** What `edits` mean for `current` — independent of the engine under test: each oldString is unique by construction. */
function applied(current: string, edits: readonly EditOp[]): AppChange {
  let html = current;
  for (const edit of edits) {
    if (html.split(edit.oldString).length !== 2) throw new Error(`table error: ${edit.oldString} is not unique`);
    html = html.split(edit.oldString).join(edit.newString);
  }
  return { kind: 'edits', html, title: titleOf(html), count: edits.length };
}

/** A row of edit blocks: `compose` lays the blocks' texts out with whatever stands around them. */
function blocksRow(name: string, edits: EditOp[], compose: (blocks: string[]) => string, on: { current: string; token: FrameToken } = { current: CURRENT, token: T }, after?: string): FramedRow {
  return { name, ...on, body: compose(edits.map((edit) => blockText(edit, on.token))), units: edits.length, means: applied(on.current, edits), edits, ...(after !== undefined ? { after } : {}) };
}

/** A row whose change is the whole document `html`: `compose` lays its unit out with whatever stands around it. */
function documentRow(name: string, html: string, compose: (unit: string) => string = (text) => text, on: { current: string; token: FrameToken } = { current: CURRENT, token: T }, after?: string): FramedRow {
  return { name, ...on, body: compose(unit(html, on.token)), units: 1, means: { kind: 'document', html, title: titleOf(html) }, edits: [], ...(after !== undefined ? { after } : {}) };
}

const ON_GRAMMAR_APP = { current: GRAMMAR_APP, token: G };
const GRAMMAR_APP_2 = GRAMMAR_APP.replace('Merge Tutor', 'Merge Tutor 2');
/** Text after an END line that looks like more of the reply — and carries no token of this turn. */
const LOOKS_LIKE_MORE = `\n${[search, 'x', divider, 'y', replace].join('\n')}\n${fenced(DRAFT)}\n${STALE.search}\n${STALE.documentOpen}\n${STALE_END}\nEND\nEND 3\n`;

const FRAMED_ROWS: FramedRow[] = [
  blocksRow('one edit block', [EDITS[0]!], ([a]) => a!),
  blocksRow('one edit block in a fence, prose before and after', [EDITS[0]!], ([a]) => `Made it blue.\n\n\`\`\`\n${a}\n\`\`\`\n\nDone — nothing else changed.`, undefined, '\nAnything else?\n'),
  blocksRow('several edit blocks, prose between them', EDITS, ([a, b, c]) => `Three changes:\n\n${a}\n\nthen the counter:\n\n${b}\n\n${c}\n\nAll set.`),
  blocksRow('several edit blocks back to back in one fence', EDITS, (blocks) => `\`\`\`\n${blocks.join('\n')}\n\`\`\``),
  blocksRow('several edit blocks, then prose after the END line that looks like more of them', EDITS.slice(0, 2), (blocks) => blocks.join('\n'), undefined, LOOKS_LIKE_MORE),
  blocksRow('edit blocks whose bodies look like a document and hold divider lines', DOCUMENT_SHAPED, ([a, b]) => `Two edits:\n${a}\n${b}`),
  blocksRow(
    'a snippet of the file quoted in a fence — doctype and all — then the edit blocks',
    [EDITS[2]!, EDITS[0]!],
    ([a, b]) => `The title sits here:\n\`\`\`html\n<!doctype html>\n<html><head><title>Counter</title></head>\n\`\`\`\nSo:\n${a}\n\nand\n${b}`,
  ),
  blocksRow('edit blocks beside an unframed whole document: the document is prose', [EDITS[0]!, EDITS[1]!], ([a, b]) => `${a}\nThe whole file, for reference:\n${fenced(DRAFT)}\n${b}\nOr bare: ${DRAFT}`),
  blocksRow('edit blocks against an app whose code holds `=======`, the old unframed grammar and another turn’s token', GRAMMAR_EDITS, (blocks) => `Four edits:\n${blocks.join('\n\n')}`, ON_GRAMMAR_APP),
  blocksRow('the same, each block in its own fence', GRAMMAR_EDITS, (blocks) => blocks.map((text) => `\`\`\`\n${text}\n\`\`\``).join('\nand\n'), ON_GRAMMAR_APP, `\n${STALE_END}\n`),
  blocksRow('twelve edit blocks: the number on the END line has two digits', TWELVE_EDITS, (blocks) => `Twelve changes:\n${blocks.join('\n')}`, { current: TWELVE_APP, token: tokenFor(TWELVE_APP) }, '\nAll twelve.'),
  blocksRow('edit blocks against an app whose template shows a whole page, its doctype at the start of a line — the page a DOCUMENT unit cannot carry', SAMPLE_EDITS, ([a, b]) => `${a}\nand\n${b}`, { current: TWO_EXAMPLES, token: tokenFor(TWO_EXAMPLES) }),
  documentRow('a document, prose before and after', REVISION, (text) => `Here is your app:\n\n${text}\n\nEnjoy — tap add.`, undefined, '\nAnything else?'),
  documentRow('a document and nothing else', REVISION),
  documentRow('a document whose unit the model wrapped in a ``` fence', REVISION, (text) => `Updated:\n\`\`\`\n${text}\n\`\`\``),
  documentRow('a document with blank lines inside its unit', REVISION, (text) => text.replace(REVISION, `\n${REVISION}\n\n`)),
  documentRow('a document under a two-line doctype', LEGACY),
  documentRow('a document full of text that looks like structure', EXPORTER, (text) => `Here:\n${text}\nEnjoy.`),
  documentRow('a document whose markup holds an inner </html>', SHOWS_MARKUP),
  documentRow('a document that talks about its closing tag', TALKS_ABOUT),
  documentRow('a document whose prompt template holds two fenced examples, the second a whole page', TWO_EXAMPLES_INLINE),
  documentRow('an unframed draft, then the document', REVISION, (text) => `${fenced(DRAFT)}\nActually, better:\n${text}`),
  documentRow('a bare unframed draft, then the document', REVISION, (text) => `First try:\n${DRAFT}\nBetter:\n${text}\nDone.`),
  documentRow('the document, then an unframed page: the framed one is the change', REVISION, (text) => `${text}\nIt was:\n${fenced(DRAFT)}`),
  documentRow('a document, then prose after the END line that looks like a draft, a block and another end line', REVISION, undefined, undefined, LOOKS_LIKE_MORE),
  documentRow('the whole document of an app whose code holds `=======`, the old unframed grammar and another turn’s token', GRAMMAR_APP_2, undefined, ON_GRAMMAR_APP),
  documentRow('the same document, prose before and after', GRAMMAR_APP_2, (text) => `Renamed:\n${text}\nThat is all.`, ON_GRAMMAR_APP, `\n${STALE_END}\n`),
];

/** The same reply as a model on Windows line endings sends it. */
function framedWithCrlf(row: FramedRow): FramedRow {
  // A document is taken from the reply byte for byte; a block's lines are read line by line,
  // so its edits — and what they mean for the LF file — are the same.
  const means = row.means.kind === 'document' ? { ...row.means, html: crlf(row.means.html) } : row.means;
  return { ...row, name: `${row.name} — CRLF`, body: crlf(row.body), means, ...(row.after !== undefined ? { after: crlf(row.after) } : {}) };
}

/**
 * Whether `text` visibly holds a document or edit blocks that are not framed — written here
 * from the rule, not from the reader: a doctype with a `</html>` somewhere after it, or a line
 * that begins like a SEARCH, REPLACE or DOCUMENT marker — or is a divider or an END line with
 * some other token on it.
 */
function holdsUnframed(text: string): boolean {
  const doctype = text.search(/<!doctype html/i);
  if (doctype !== -1 && /<\/html\s*>/i.test(text.slice(doctype))) return true;
  return text.split(/\r?\n/).some((line) => /^[ \t]*(?:<{5,}|>{5,})[ \t]*(?:SEARCH|REPLACE|DOCUMENT)(?![A-Za-z0-9_])/i.test(line) || /^[ \t]*(?:={5,}|END)[ \t]+[BCDFGHJKLMNPQRSTVWXZ2-9]{6,}(?:[ \t]+[0-9]+)?[ \t]*$/.test(line));
}

/** Where a reply's END line stands, and how far a cut has to go for each part of it to be whole. */
function endOf(row: FramedRow, newline: string): { line: string; tokenWhole: number; whole: number } {
  const line = endLine(row.token, row.units);
  /** The length at which the END line's token is whole: only its number is to come. */
  const tokenWhole = row.body.length + newline.length + `END ${row.token}`.length;
  /** The length at which the END line is whole: through the last digit of its number. */
  return { line, tokenWhole, whole: row.body.length + newline.length + line.length };
}

describe('every prefix of a framed reply is a named miss until its END line is whole — then it is the reply’s change (AC7, no carve-out)', () => {
  for (const row of [...FRAMED_ROWS, ...FRAMED_ROWS.map(framedWithCrlf)]) {
    it(row.name, () => {
      const newline = row.name.endsWith('CRLF') ? '\r\n' : '\n';
      const end = endOf(row, newline);
      const reply = `${row.body}${newline}${end.line}${row.after ?? ''}`;
      /** The length at which the first marker line of the turn is whole: from there the frame is in use. */
      const inUse = reply.indexOf(row.token) + row.token.length;
      // The table's own soundness: the app holds no token of its turn; the token stands on the
      // lines of the frame only, the END line once, and nothing after it carries the token.
      expect(row.current).not.toContain(row.token);
      const carrying = reply.split(/\r?\n/).filter((line) => line.includes(row.token));
      for (const line of carrying) expect([...Object.values(frameMarkers(row.token)), end.line], line).toContain(line);
      expect(carrying.filter((line) => line === end.line)).toHaveLength(1);
      expect(row.after ?? '').not.toContain(row.token);
      expect(inUse).toBeLessThan(end.tokenWhole);

      for (let cut = 0; cut <= reply.length; cut += 1) {
        const prefix = reply.slice(0, cut);
        const where = `cut at ${cut} of ${reply.length}, after ${JSON.stringify(reply.slice(Math.max(0, cut - 30), cut))}`;
        const got = extractAppChange(prefix, row.current, row.token, 'either');
        const html = extractAppHtml(prefix, row.token, 'either')?.html;
        const parsed = parseEditBlocks(prefix, row.token, 'either');

        if (cut >= end.whole) {
          expect(got, where).toEqual(row.means);
          expect(html, `extractAppHtml — ${where}`).toBe(row.means.kind === 'document' ? row.means.html : undefined);
          expect(parsed, `parseEditBlocks — ${where}`).toEqual({ edits: row.edits, incomplete: false });
          continue;
        }
        // No whole END line yet: a named miss, and nothing to install — whatever the text so far holds.
        expect(html, `extractAppHtml — ${where}`).toBeUndefined();
        expect(got.kind, where).toBe('miss');
        if (got.kind !== 'miss') continue;
        expect(got.message, where).not.toBe('');
        if (cut >= end.tokenWhole + 2) {
          // Cut INSIDE the number: the digits so far are a number, and it is not the number of units read.
          const declared = Number(reply.slice(end.tokenWhole + 1, cut));
          expect(declared, where).not.toBe(row.units);
          const fault = { reason: 'count-mismatch', declared, found: row.units };
          expect(got, where).toMatchObject({ reason: 'cut-off', fault });
          expect(parsed, `parseEditBlocks — ${where}`).toMatchObject({ edits: [], incomplete: true, fault });
        } else if (cut >= end.tokenWhole) {
          // Cut between the token and the number: an END line without one.
          expect(got, where).toMatchObject({ reason: 'cut-off', fault: { reason: 'no-count' } });
          expect(parsed, `parseEditBlocks — ${where}`).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-count' } });
        } else if (cut >= inUse) {
          expect(got, where).toMatchObject({ reason: 'cut-off', fault: { reason: 'no-end-line' } });
          expect(got.message, where).toContain(`END ${row.token}`);
          expect(parsed, `parseEditBlocks — ${where}`).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
        } else {
          expect(got.reason, where).toBe(holdsUnframed(prefix) ? 'unframed' : 'none');
          expect(parsed, `parseEditBlocks — ${where}`).toEqual({ edits: [], incomplete: false });
        }
      }
    });
  }

  it('a prefix that ends INSIDE the END line is a miss — at every character of it, its number included', () => {
    const faults = new Set<string>();
    for (const row of FRAMED_ROWS) {
      const end = endOf(row, '\n');
      const stem = `END ${row.token}`;
      for (let kept = 0; kept < end.line.length; kept += 1) {
        const prefix = `${row.body}\n${end.line.slice(0, kept)}`;
        const reason = kept < stem.length ? 'no-end-line' : kept <= stem.length + 1 ? 'no-count' : 'count-mismatch';
        expect(extractAppChange(prefix, row.current, row.token, 'either'), `${row.name}: ${end.line.slice(0, kept)}`).toMatchObject({ kind: 'miss', reason: 'cut-off' });
        expect(readFramedReply(prefix, row.token, 'either'), `${row.name}: ${end.line.slice(0, kept)}`).toMatchObject({ kind: 'refused', fault: { reason } });
        faults.add(reason);
      }
      expect(extractAppChange(`${row.body}\n${end.line}`, row.current, row.token, 'either'), row.name).toEqual(row.means);
    }
    // All three ways an END line can be short of whole came up: before its token, before its number, inside its number.
    expect([...faults].sort()).toEqual(['count-mismatch', 'no-count', 'no-end-line']);
  });

  it('a number cut short is a count mismatch, never an accept: END <token> 1 of END <token> 12, with all twelve units read', () => {
    const row = FRAMED_ROWS.find((candidate) => candidate.units === 12)!;
    const cut = `${row.body}\nEND ${row.token} 1`;
    expect(readFramedReply(cut, row.token, 'either')).toEqual({ kind: 'refused', fault: { reason: 'count-mismatch', line: cut.split('\n').length, declared: 1, found: 12 } });
    expect(extractAppChange(cut, row.current, row.token, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppChange(`${cut}2`, row.current, row.token, 'either')).toEqual(row.means);
    // …and a line break after the digits changes nothing: the line was whole where the text ended.
    expect(readFramedReply(`${cut}\n`, row.token, 'either')).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch', declared: 1, found: 12 } });
    expect(extractAppChange(`${cut}2\n`, row.current, row.token, 'either')).toEqual(row.means);
  });

  it('the table covers every shape the property is claimed for — and every kind of miss is answered in it', () => {
    const names = FRAMED_ROWS.map((row) => row.name).join('\n');
    const shapes = [
      'one edit block',
      'several edit blocks',
      'in a fence',
      'a document and nothing else',
      'prose before and after',
      'prose after the END line',
      'an unframed draft, then the document',
      'beside an unframed whole document',
      'inner </html>',
      'two fenced examples',
      'holds `=======`, the old unframed grammar and another turn’s token',
      'two digits',
      'its doctype at the start of a line',
    ];
    for (const shape of shapes) expect(names, shape).toContain(shape);
    // Both kinds of change are in the table, and both against the app that holds the grammar.
    expect(new Set(FRAMED_ROWS.map((row) => row.means.kind))).toEqual(new Set(['edits', 'document']));
    const onGrammarApp = FRAMED_ROWS.filter((row) => row.current === GRAMMAR_APP).map((row) => row.means.kind);
    expect(new Set(onGrammarApp)).toEqual(new Set(['edits', 'document']));
    for (const line of [search, divider, replace, ...Object.values(STALE), STALE_END]) expect(GRAMMAR_APP.split('\n'), line).toContain(line);
    // The page a DOCUMENT unit cannot carry IS refused as one — which is why its row sends edit blocks.
    const refusedWhole = readFramedReply(`${unit(TWO_EXAMPLES, T)}\n${endLine(T, 1)}`, T, 'either');
    expect(refusedWhole).toMatchObject({ kind: 'refused', fault: { reason: 'second-document' } });
    // The three misses a prefix can be: before the frame is used (with and without unframed
    // code in sight), and after.
    const misses = new Set<string>();
    for (const row of FRAMED_ROWS) {
      const reply = `${row.body}\n${endOf(row, '\n').line}`;
      const inUse = reply.indexOf(row.token) + row.token.length;
      for (const cut of [0, inUse - 1, inUse, reply.length - 1]) {
        const got = extractAppChange(reply.slice(0, cut), row.current, row.token, 'either');
        expect(got.kind, `${row.name}, cut at ${cut}`).toBe('miss');
        if (got.kind === 'miss') misses.add(got.reason);
      }
    }
    expect([...misses].sort()).toEqual(['cut-off', 'none', 'unframed']);
  });
});
