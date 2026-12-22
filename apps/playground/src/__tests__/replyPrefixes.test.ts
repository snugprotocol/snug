// replyPrefixes.test.ts — TASK-20261221-proven-updates AC7 (row 15): a tool-free reply that
// was CUT SHORT never answers a change.
//
// PART 1 — FRAMED replies, and NO carve-out. A framed reply ends with the line `END <token>`.
// For EVERY prefix of every reply in the table (cut at each character, the middle of a CRLF
// and the middle of the end line included):
//
//   - a prefix that does not hold the whole end line is the named miss "not a complete
//     change" — whatever the text so far parses as: whole blocks, a whole draft, a document
//     that ends in an inner `</html>`;
//   - a prefix that holds it answers exactly what the whole reply answers.
//
// PART 2 — replies read WITHOUT a token (a brain that was given none): whole documents only,
// as before the frame. There the text is all a reader has, so two kinds of cut cannot be seen
// — BETWEEN two documents (the draft is answered) and exactly AT an inner `</html>` that sits
// in the page's markup (the page so far is answered) — and the property is pinned with exactly
// those two exceptions: a prefix answers a named miss, or what its complete documents mean.
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, frameMarkers, parseEditBlocks, scanReply, type EditOp, type FrameToken } from '../agent/edits.js';
import { extractAppChange, extractAppHtml, type AppChange } from '../agent/webllm/appHtml.js';

import { tokenFor } from './frameTokens.js';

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
/** The revision as a model that starts it on the doctype's own line writes it. */
const ONE_LINE_START = REVISION.replace('<!doctype html>\n', '<!doctype html>');
/** The XHTML doctype, written over two lines as it usually is. */
const LEGACY = REVISION.replace('<!doctype html>', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n  "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">');
/** A page that TALKS about its closing tag: in a sentence, in quotes, and in a wrongly ended script. */
const TALKS_ABOUT = REVISION.replace(
  '<body>',
  '<body>\n<p>Every page ends with </html>, remember.</p>\n<p>The tag "</html>" ends it.</p>\n<script>\n  w.document.write(\'<script src="x.js"></script></body></html>\');\n</script>',
);
/** A page that shows markup in a <pre>, unescaped: its own text holds an inner `</html>`. */
const SHOWS_MARKUP = REVISION.replace('<body>', '<body>\n<pre><html><body></body></html></pre>');

/**
 * A document that carries, as TEXT, everything the extractor must not read as structure: a
 * `</html>` and a whole inner document in script strings, in a comment, in a textarea and in
 * an attribute value; a `>` inside an attribute; a ``` line and a `=======` line in a script.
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
  '```',
  '=======',
  '<!doctype html>',
  '<html></html>',
  '```',
  '`;',
  '  download(shell, prompt);',
  '</script>',
  '</body>',
  '</html>',
].join('\n');

const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';
const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;
const NAMED_MISSES = ['none', 'cut-off', 'edits-failed', 'unchanged', 'no-current'];

// ── PART 1: framed replies ──────────────────────────────────────────────────────────────────

const T = tokenFor(CURRENT);
/** A token some earlier turn was given: its marker lines are in the app below, as text. */
const STALE = frameMarkers(tokenFor(CURRENT, 7));
const { search, divider, replace } = EDIT_BLOCK_MARKERS;

/**
 * An app whose own code holds everything a reply's structure is made of: a `=======` line,
 * a whole block of the old, unframed grammar, and a whole framed block — end line included —
 * under another turn's token.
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
  STALE.end,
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
  { oldString: STALE.end, newString: [STALE.end, STALE.end].join('\n') },
];

interface FramedRow {
  name: string;
  /** The app the reply changes, and the token its turn was given. */
  current: string;
  token: FrameToken;
  /** The reply up to its end line. */
  body: string;
  /** Text after the end line: prose, whatever it looks like. */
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
  return { name, ...on, body: compose(edits.map((edit) => blockText(edit, on.token))), means: applied(on.current, edits), edits, ...(after !== undefined ? { after } : {}) };
}

/** A row whose change is the whole document `html`: `body` holds it, with whatever stands around it. */
function documentRow(name: string, html: string, body: string, on: { current: string; token: FrameToken } = { current: CURRENT, token: T }, after?: string): FramedRow {
  return { name, ...on, body, means: { kind: 'document', html, title: titleOf(html) }, edits: [], ...(after !== undefined ? { after } : {}) };
}

const ON_GRAMMAR_APP = { current: GRAMMAR_APP, token: G };
const GRAMMAR_APP_2 = GRAMMAR_APP.replace('Merge Tutor', 'Merge Tutor 2');
/** `html` in the frame's own document fence: its opening line carries the token. */
const ownFence = (html: string, token: FrameToken): string => `${frameMarkers(token).open}\n${html}\n\`\`\``;
/** An independent probe's page: the document reader that reads HTML took its second example for the app. */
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

const FRAMED_ROWS: FramedRow[] = [
  blocksRow('one edit block', [EDITS[0]!], ([a]) => a!),
  blocksRow('one edit block in a fence, prose before and after', [EDITS[0]!], ([a]) => `Made it blue.\n\n\`\`\`\n${a}\n\`\`\`\n\nDone — nothing else changed.`, undefined, '\nAnything else?\n'),
  blocksRow('several edit blocks, prose between them', EDITS, ([a, b, c]) => `Three changes:\n\n${a}\n\nthen the counter:\n\n${b}\n\n${c}\n\nAll set.`),
  blocksRow('several edit blocks back to back in one fence', EDITS, (blocks) => `\`\`\`\n${blocks.join('\n')}\n\`\`\``),
  blocksRow('several edit blocks, then prose after the end line that looks like more of them', EDITS.slice(0, 2), (blocks) => blocks.join('\n'), undefined, `\n${blockText(EDITS[2]!, T)}\n${frameMarkers(T).end}\n${search}\nx\n`),
  blocksRow('edit blocks whose bodies look like a document and hold divider lines', DOCUMENT_SHAPED, ([a, b]) => `Two edits:\n${a}\n${b}`),
  blocksRow(
    'a snippet of the file quoted in a fence — doctype and all — then the edit blocks',
    [EDITS[2]!, EDITS[0]!],
    ([a, b]) => `The title sits here:\n\`\`\`html\n<!doctype html>\n<html><head><title>Counter</title></head>\n\`\`\`\nSo:\n${a}\n\nand\n${b}`,
  ),
  blocksRow('edit blocks against an app whose code holds `=======`, the old unframed grammar and another turn’s token', GRAMMAR_EDITS, (blocks) => `Four edits:\n${blocks.join('\n\n')}`, ON_GRAMMAR_APP),
  blocksRow('the same, each block in its own fence', GRAMMAR_EDITS, (blocks) => blocks.map((text) => `\`\`\`\n${text}\n\`\`\``).join('\nand\n'), ON_GRAMMAR_APP, `\n${STALE.end}\n`),
  documentRow('a document in an ```html fence, prose before and after', REVISION, `Here is your app:\n\n${fenced(REVISION)}\n\nEnjoy — tap add.`, undefined, '\nAnything else?'),
  documentRow('a document in an ```html fence and nothing else', REVISION, fenced(REVISION)),
  documentRow('a document in a plain ``` fence', REVISION, `Updated:\n\`\`\`\n${REVISION}\n\`\`\``),
  documentRow('a document whose fence closes on its </html> line', REVISION, `\`\`\`html\n${REVISION}\`\`\`\nDone.`),
  documentRow('a document in a fence that is never closed', REVISION, `\`\`\`html\n${REVISION}\n\nEnjoy your app!`),
  documentRow('a bare document, prose before and after', REVISION, `Here you go:\n${REVISION}\nEnjoy.`, undefined, '\nBye.\n'),
  documentRow('a bare document that starts mid-line', REVISION, `Sure! ${REVISION}`),
  documentRow('a bare document and nothing else', REVISION, REVISION),
  documentRow('a document in an ```html fence inside a reply wrapped in ```markdown', REVISION, `\`\`\`markdown\n# Counter\n\n${fenced(REVISION)}\n\nEnjoy.\n\`\`\``),
  documentRow('a document full of text that looks like structure, fenced', EXPORTER, fenced(EXPORTER)),
  documentRow('a document full of text that looks like structure, bare', EXPORTER, `Here:\n${EXPORTER}\nEnjoy.`),
  documentRow('a document whose markup holds an inner </html>, fenced', SHOWS_MARKUP, fenced(SHOWS_MARKUP)),
  documentRow('a document whose markup holds an inner </html>, bare', SHOWS_MARKUP, `Here:\n${SHOWS_MARKUP}\nDone.`),
  documentRow('a document that talks about its closing tag', TALKS_ABOUT, fenced(TALKS_ABOUT)),
  documentRow('a fenced draft, then a fenced revision', REVISION, `${fenced(DRAFT)}\nActually, better:\n${fenced(REVISION)}`),
  documentRow('a fenced draft, then a bare revision', REVISION, `${fenced(DRAFT)}\nActually, better:\n${REVISION}\nDone.`),
  documentRow('a bare draft, then a fenced revision', REVISION, `${DRAFT}\n\nRevised:\n\n${fenced(REVISION)}`),
  documentRow('a bare draft, then a bare revision', REVISION, `First try:\n${DRAFT}\nBetter:\n${REVISION}\nDone.`),
  documentRow('a fenced draft, then a revision in a plain fence', REVISION, `${fenced(DRAFT)}\nActually, better:\n\`\`\`\n${REVISION}\n\`\`\``),
  documentRow('a fenced draft, then a revision glued to its fence', ONE_LINE_START, `${fenced(DRAFT)}\nBetter:\n\`\`\`html${ONE_LINE_START}\`\`\``),
  documentRow('a fenced draft, then a revision under a two-line doctype', LEGACY, `${fenced(DRAFT)}\nBetter:\n${fenced(LEGACY)}`),
  documentRow('two documents in one fence', REVISION, `\`\`\`html\n${DRAFT}\n${REVISION}\n\`\`\``),
  documentRow('a draft full of text that looks like structure, then its revision', REVISION, `${fenced(EXPORTER)}\nSmaller:\n${fenced(REVISION)}`),
  documentRow('a document, then prose after the end line that looks like a draft, a block and another end line', REVISION, fenced(REVISION), undefined, `\n${fenced(DRAFT)}\n${blockText(EDITS[0]!, T)}\n${frameMarkers(T).end}\n`),
  documentRow('the whole document of an app whose code holds `=======`, the old unframed grammar and another turn’s token, fenced', GRAMMAR_APP_2, fenced(GRAMMAR_APP_2), ON_GRAMMAR_APP),
  // In the frame's OWN fence — opened by ```html <token> — the page is not read at all.
  documentRow('a document in the frame’s own fence, prose before and after', REVISION, `Here is your app:\n\n${ownFence(REVISION, T)}`, undefined, '\nEnjoy — tap add.\n'),
  documentRow('a document in the frame’s own fence that is never closed', REVISION, `${frameMarkers(T).open}\n${REVISION}`),
  documentRow('a document full of text that looks like structure, in the frame’s own fence', EXPORTER, ownFence(EXPORTER, T)),
  documentRow('a page whose prompt template holds two fenced examples, the second a whole page, in the frame’s own fence', TWO_EXAMPLES, ownFence(TWO_EXAMPLES, T)),
  documentRow('a draft cut inside its script, then its revision, each in the frame’s own fence', REVISION, `${ownFence(DRAFT.slice(0, DRAFT.indexOf('function render')), T)}\nLet me redo that:\n${ownFence(REVISION, T)}`),
  documentRow('an unframed draft, then the revision in the frame’s own fence', REVISION, `${fenced(DRAFT)}\nBetter:\n${ownFence(REVISION, T)}`),
  documentRow('the whole document of the app that holds the grammar, in the frame’s own fence', GRAMMAR_APP_2, ownFence(GRAMMAR_APP_2, G), ON_GRAMMAR_APP, `\n${STALE.open}\n${STALE.end}\n`),
  documentRow('the same document, bare, prose before and after', GRAMMAR_APP_2, `Renamed:\n${GRAMMAR_APP_2}\nThat is all.`, ON_GRAMMAR_APP, `\n${STALE.end}\n`),
];

/** The same reply as a model on Windows line endings sends it. */
function framedWithCrlf(row: FramedRow): FramedRow {
  // A document is taken from the reply byte for byte; a block's lines are read line by line,
  // so its edits — and what they mean for the LF file — are the same.
  const means = row.means.kind === 'document' ? { ...row.means, html: crlf(row.means.html) } : row.means;
  return { ...row, name: `${row.name} — CRLF`, body: crlf(row.body), means, ...(row.after !== undefined ? { after: crlf(row.after) } : {}) };
}

describe('every prefix of a framed reply is "not a complete change" until its end line is whole — then it is the reply’s change (AC7, no carve-out)', () => {
  for (const row of [...FRAMED_ROWS, ...FRAMED_ROWS.map(framedWithCrlf)]) {
    it(row.name, () => {
      const endLine = frameMarkers(row.token).end;
      const newline = row.name.endsWith('CRLF') ? '\r\n' : '\n';
      const reply = `${row.body}${newline}${endLine}${row.after ?? ''}`;
      /** The length at which the end line is whole: through the last character of its token. */
      const whole = row.body.length + newline.length + endLine.length;
      // The table's own soundness: the app holds no token of its turn, and the body no end line.
      expect(row.current).not.toContain(row.token);
      expect(row.body).not.toContain(endLine);

      for (let cut = 0; cut <= reply.length; cut += 1) {
        const prefix = reply.slice(0, cut);
        const where = `cut at ${cut} of ${reply.length}, after ${JSON.stringify(reply.slice(Math.max(0, cut - 30), cut))}`;
        const got = extractAppChange(prefix, row.current, row.token);
        const html = extractAppHtml(prefix, row.token)?.html;
        const parsed = parseEditBlocks(prefix, row.token);

        if (cut < whole) {
          expect(got, where).toMatchObject({ kind: 'miss', reason: 'cut-off' });
          if (got.kind === 'miss') expect(got.message, where).toContain(endLine);
          expect(html, `extractAppHtml — ${where}`).toBeUndefined();
          expect(parsed, `parseEditBlocks — ${where}`).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
        } else {
          expect(got, where).toEqual(row.means);
          expect(html, `extractAppHtml — ${where}`).toBe(row.means.kind === 'document' ? row.means.html : undefined);
          expect(parsed, `parseEditBlocks — ${where}`).toEqual({ edits: row.edits, incomplete: false });
        }
      }
    });
  }

  it('the table covers every shape the property is claimed for', () => {
    const names = FRAMED_ROWS.map((row) => row.name).join('\n');
    const shapes = [
      'one edit block',
      'several edit blocks',
      '```html fence',
      'plain ``` fence',
      'bare document',
      'fenced draft, then a fenced revision',
      'bare draft, then a bare revision',
      'prose before and after',
      'prose after the end line',
      'holds `=======`, the old unframed grammar and another turn’s token',
      'in the frame’s own fence',
    ];
    for (const shape of shapes) expect(names, shape).toContain(shape);
    // Both kinds of change are in the table against the app that holds the grammar.
    const onGrammarApp = FRAMED_ROWS.filter((row) => row.current === GRAMMAR_APP).map((row) => row.means.kind);
    expect(new Set(onGrammarApp)).toEqual(new Set(['edits', 'document']));
    for (const line of [search, divider, replace, STALE.search, STALE.divider, STALE.replace, STALE.end]) expect(GRAMMAR_APP.split('\n'), line).toContain(line);
  });
});

// ── PART 2: replies read without a token — whole documents only ─────────────────────────────

/** Something a reply is made of: prose and fences are plain strings; a unit is one document. */
interface Unit {
  text: string;
  /** What a reply means once this document — and every document before it — is complete. */
  means: AppChange;
  /**
   * Lengths at which the document's text so far ends in an inner `</html>` that sits in its
   * MARKUP: there — and only there — the page so far may be answered as it stands. An inner
   * `</html>` in a script, a comment, a textarea, an attribute or quotes is never one.
   */
  wholeAt: number[];
}
/**
 * Text after a document that a reply may not end INSIDE: prose that spells the opening of a
 * document (the reply may be starting one), a wrapper's closing tag (it may be the document's
 * own). A prefix that ends in it, or right after it, may answer a miss even though every
 * document before it is complete. One character further it is plain text again.
 */
interface Mention {
  mention: string;
}
type Piece = string | Unit | Mention;

interface Row {
  name: string;
  pieces: Piece[];
}

/** `markupCloses`: each a snippet of `html` that ends in an inner `</html>` standing in markup. */
function documentUnit(html: string, markupCloses: readonly string[] = []): Unit {
  const wholeAt = markupCloses.map((snippet) => {
    const at = html.indexOf(snippet);
    if (at === -1 || !snippet.endsWith('</html>') || html.indexOf(snippet, at + 1) !== -1) throw new Error(`table error: ${snippet}`);
    return at + snippet.length;
  });
  return { text: html, means: { kind: 'document', html, title: titleOf(html) }, wholeAt };
}

const SHOWS_MARKUP_UNIT = (): Unit => documentUnit(SHOWS_MARKUP, ['<pre><html><body></body></html>']);
/**
 * Two of its three inner `</html>`s stand in markup as HTML reads the page: the one a sentence
 * ends in, while the line stops there — and the one in the string its script writes, because
 * that string's `</script>` has already ended the script. The one in quotes never does.
 */
const TALKS_ABOUT_UNIT = (): Unit => documentUnit(TALKS_ABOUT, ['Every page ends with </html>', '<script src="x.js"></script></body></html>']);

const ROWS: Row[] = [
  { name: 'a document in an ```html fence, prose before and after', pieces: ['Here is your app:\n\n```html\n', documentUnit(REVISION), '\n```\n\nEnjoy — tap add.\n'] },
  { name: 'a document in an ```html fence and nothing else', pieces: ['```html\n', documentUnit(REVISION), '\n```'] },
  { name: 'a document in a plain ``` fence', pieces: ['Updated:\n```\n', documentUnit(REVISION), '\n```\n'] },
  { name: 'a document whose fence closes on its </html> line', pieces: ['```html\n', documentUnit(REVISION), '```\nDone.'] },
  { name: 'a document in a fence that is never closed', pieces: ['```html\n', documentUnit(REVISION), '\n\nEnjoy your app!'] },
  { name: 'an unfenced document, prose before and after', pieces: ['Here you go:\n', documentUnit(REVISION), '\nEnjoy.\n'] },
  { name: 'an unfenced document that starts mid-line', pieces: ['Sure! ', documentUnit(REVISION)] },
  {
    name: 'an unfenced document, then prose that names the doctype and the closing tag',
    pieces: [documentUnit(REVISION), '\nI kept the ', { mention: '<!doctype html> ' }, 'line and the `</html>` at the end.\n'],
  },
  { name: 'a document in an ```html fence inside a reply wrapped in ```markdown', pieces: ['```markdown\n# Counter\n\n```html\n', documentUnit(REVISION), '\n```\n\nEnjoy.\n```'] },
  { name: 'a document full of text that looks like structure, fenced', pieces: ['```html\n', documentUnit(EXPORTER), '\n```\n'] },
  { name: 'a document full of text that looks like structure, unfenced', pieces: ['Here:\n', documentUnit(EXPORTER), '\nEnjoy.'] },
  { name: 'a document whose own text holds blocks of the edit grammar, framed and unframed', pieces: ['```html\n', documentUnit(GRAMMAR_APP_2), '\n```\nDone.'] },
  { name: 'a fenced draft, then a fenced revision', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n```html\n', documentUnit(REVISION), '\n```\n'] },
  { name: 'a fenced draft, then an UNFENCED revision', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n', documentUnit(REVISION), '\nDone.'] },
  { name: 'a fenced draft, then a revision that starts mid-line', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter: ', documentUnit(REVISION), '\n'] },
  { name: 'a fenced draft, then a revision glued to the prose before it', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nHere it is: ', documentUnit(ONE_LINE_START), '\n'] },
  { name: 'a fenced draft, then a revision glued to its fence', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html', documentUnit(ONE_LINE_START), '```'] },
  { name: 'a fenced draft, then a revision under a two-line doctype', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', documentUnit(LEGACY), '\n```\n'] },
  {
    name: 'a fenced draft, then a revision whose markup holds an inner </html>',
    pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', SHOWS_MARKUP_UNIT(), '\n```\n'],
  },
  { name: 'a fenced draft, then a revision that talks about its closing tag', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', TALKS_ABOUT_UNIT(), '\n```\n'] },
  { name: 'an unfenced draft, then an unfenced revision that talks about its closing tag', pieces: [documentUnit(DRAFT), '\nBetter:\n', TALKS_ABOUT_UNIT(), '\nDone.'] },
  { name: 'a document in a wrapper’s tags', pieces: ['<answer>\n', documentUnit(REVISION), '\n', { mention: '</answer>' }, '\n'] },
  { name: 'a fenced draft, then a revision in a PLAIN fence', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n```\n', documentUnit(REVISION), '\n```\n'] },
  { name: 'an unfenced draft, then an unfenced revision', pieces: ['First try:\n', documentUnit(DRAFT), '\nBetter:\n', documentUnit(REVISION), '\nDone.'] },
  { name: 'an unfenced draft, then a fenced revision', pieces: [documentUnit(DRAFT), '\n\nRevised:\n\n```html\n', documentUnit(REVISION), '\n```'] },
  { name: 'two documents in one fence', pieces: ['```html\n', documentUnit(DRAFT), '\n', documentUnit(REVISION), '\n```'] },
  { name: 'a draft full of text that looks like structure, then its revision', pieces: ['```html\n', documentUnit(EXPORTER), '\n```\nSmaller:\n```html\n', documentUnit(REVISION), '\n```'] },
];

/** The same reply as a model on Windows line endings sends it. */
function withCrlf(row: Row): Row {
  return {
    name: `${row.name} — CRLF`,
    pieces: row.pieces.map((piece) => {
      if (typeof piece === 'string') return crlf(piece);
      if ('mention' in piece) return piece;
      // A document is taken from the reply byte for byte.
      const text = crlf(piece.text);
      return { text, means: { kind: 'document', html: text, title: titleOf(text) }, wholeAt: piece.wholeAt.map((length) => crlf(piece.text.slice(0, length)).length) };
    }),
  };
}

interface Placed extends Unit {
  start: number;
  end: number;
}

interface Span {
  start: number;
  end: number;
}

function layOut(row: Row): { reply: string; units: Placed[]; mentions: Span[] } {
  let reply = '';
  const units: Placed[] = [];
  const mentions: Span[] = [];
  for (const piece of row.pieces) {
    if (typeof piece === 'string') {
      reply += piece;
    } else if ('mention' in piece) {
      mentions.push({ start: reply.length, end: reply.length + piece.mention.length });
      reply += piece.mention;
    } else {
      units.push({ ...piece, start: reply.length, end: reply.length + piece.text.length });
      reply += piece.text;
    }
  }
  return { reply, units, mentions };
}

/** The prefix ends on an ```html fence that was just opened and holds nothing yet. */
const ENDS_IN_EMPTY_HTML_FENCE = /(?:^|\n)[ \t]*```html[ \t\r\n]*$/;

describe('without a token, every prefix of a reply answers its complete documents or a named miss (AC7, whole documents only)', () => {
  for (const row of [...ROWS, ...ROWS.map(withCrlf)]) {
    it(row.name, () => {
      const { reply, units, mentions } = layOut(row);
      const last = units[units.length - 1]!;
      expect(extractAppChange(reply, CURRENT), 'the whole reply').toEqual(last.means);

      for (let cut = 0; cut <= reply.length; cut += 1) {
        const prefix = reply.slice(0, cut);
        const complete = units.filter((unit) => unit.end <= cut).length;
        const next = units[complete];
        /** At least one character of a document that has not finished is in the prefix. */
        const insideNext = next !== undefined && cut > next.start;
        const where = `cut at ${cut} of ${reply.length}, after ${JSON.stringify(reply.slice(Math.max(0, cut - 30), cut))}`;
        /** The cut is exactly at an inner `</html>` in the open document's markup: the text so far may be answered as a document. */
        const whole = next?.wholeAt.includes(cut - next.start) === true ? documentUnit(next.text.slice(0, cut - next.start)).means : undefined;
        const meant = complete > 0 && !insideNext ? units[complete - 1]!.means : undefined;
        /** The prefix ends inside, or right after, prose that spells a document's opening. */
        const onMention = mentions.some((mention) => cut > mention.start && cut <= mention.end);

        const got = extractAppChange(prefix, CURRENT);
        // Without a token no edit block is ever read, whatever the document's own text holds.
        expect(got.kind, where).not.toBe('edits');
        expect(scanReply(prefix).edits, where).toEqual([]);
        if (got.kind === 'miss') {
          expect(NAMED_MISSES, where).toContain(got.reason);
          expect(got.message, where).not.toBe('');
          if (!onMention) expect(complete, `a finished reply answered a miss (${got.reason}) — ${where}`).toBeLessThan(units.length);
        } else {
          expect(insideNext && whole === undefined, `a change (${got.kind}) while a later document was open — ${where}`).toBe(false);
          expect(got, where).toEqual(whole ?? meant);
          // A revision cut right after its opening ```html fence never answers the draft (third verification, must-fix 3).
          expect(complete > 0 && ENDS_IN_EMPTY_HTML_FENCE.test(prefix), `the draft was answered under an open, empty \`\`\`html fence — ${where}`).toBe(false);
        }

        // The same holds for the reader the builder calls today.
        const html = extractAppHtml(prefix)?.html;
        const document = whole ?? meant;
        if (html !== undefined) expect(html, `extractAppHtml — ${where}`).toBe(document?.kind === 'document' ? document.html : null);
      }
    });
  }

  it('the table covers every shape the property is claimed for', () => {
    const names = ROWS.map((row) => row.name).join('\n');
    for (const shape of ['```html fence', 'plain ``` fence', 'unfenced document', 'then a fenced revision', 'UNFENCED revision', 'PLAIN fence', 'blocks of the edit grammar']) {
      expect(names).toContain(shape);
    }
  });
});
