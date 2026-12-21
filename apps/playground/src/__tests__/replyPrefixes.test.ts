// replyPrefixes.test.ts — TASK-20261221-proven-updates AC7: a tool-free reply that was CUT
// SHORT never answers a different change.
//
// The property, checked for EVERY prefix of every valid reply in the table below (cut at each
// character, the middle of a CRLF included):
//
//   a prefix answers a NAMED MISS, or exactly what the units it holds IN FULL mean — never
//   anything while a later unit (document or edit block) has begun and not finished, never a
//   document shorter than the one sent, never edits read out of a half-sent block.
//
// A "unit" is what carries a change: one document (`<!doctype html` … its `</html>`) or one
// edit block (its SEARCH line … its REPLACE line). So a prefix that ends INSIDE the last unit
// of a reply is always a miss, and a prefix that holds the whole reply is always the change.
//
// What no reader of text can do — a cut where the text so far IS a finished reply:
// - BETWEEN two units (after block 1 of 2, after a draft and before its revision): the pinned
//   extractor tests have documents followed by prose, and single blocks. Such a prefix answers
//   what its complete units mean, and this test pins that it answers NOTHING ELSE;
// - exactly AT an inner `</html>` that a document's own markup holds (`<pre><html></html>…`):
//   a document that ends in `</html>` is a document. One character further it is a miss.
// Only the turn's stop reason can tell such a cut from a finished reply.
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, parseEditBlocks, type EditOp } from '../agent/edits.js';
import { extractAppChange, extractAppHtml, type AppChange } from '../agent/webllm/appHtml.js';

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
/** Where the script's string ends its page: `</body></html>` in markup, before the quote that makes it text. */
const TALKS_ABOUT_WHOLE_AT = TALKS_ABOUT.indexOf("</body></html>'") + '</body></html>'.length;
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

const EDITS: EditOp[] = [
  { oldString: '  <button id="inc" style="color: red">add</button>', newString: '  <button id="inc" style="color: blue">add</button>' },
  { oldString: '    let count = 0;', newString: '    let count = 10;\n    let step = 1;' },
  { oldString: '<title>Counter</title>', newString: '<title>Tally</title>' },
];

/** Something a reply is made of: prose and fences are plain strings; a unit says what it means. */
interface Unit {
  text: string;
  /** What a reply means once this unit — and every unit before it — is complete. */
  means: AppChange;
  /** The edit this unit asks for (an edit block). */
  edit?: EditOp;
  /** Lengths at which the unit's text so far is itself a whole document (an inner `</html>`). */
  wholeAt?: number[];
}
/**
 * Text after a unit that a reply may not end INSIDE: prose that spells the opening of a
 * document (the reply may be starting one), a wrapper's closing tag (it may be the document's
 * own). A prefix that ends in it, or right after it, may answer a miss even though every unit
 * before it is complete. One character further it is plain text again.
 */
interface Mention {
  mention: string;
}
type Piece = string | Unit | Mention;

interface Row {
  name: string;
  pieces: Piece[];
}

const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';

function documentUnit(html: string, wholeAt: number[] = []): Unit {
  return { text: html, means: { kind: 'document', html, title: titleOf(html) }, wholeAt };
}

/** `edits` as the units of one reply: unit k means "edits 1..k applied" to CURRENT. */
function blockUnits(edits: readonly EditOp[]): Unit[] {
  let html = CURRENT;
  return edits.map((edit, index) => {
    // Independent of the engine under test: each oldString is unique in the file by construction.
    if (html.split(edit.oldString).length !== 2) throw new Error(`table error: ${edit.oldString} is not unique`);
    html = html.split(edit.oldString).join(edit.newString);
    const text = [EDIT_BLOCK_MARKERS.search, edit.oldString, EDIT_BLOCK_MARKERS.divider, edit.newString, EDIT_BLOCK_MARKERS.replace].join('\n');
    return { text, means: { kind: 'edits', html, title: titleOf(html), count: index + 1 }, edit };
  });
}

const [B1, B2, B3] = blockUnits(EDITS);
const [B3alone, B1after3] = blockUnits([EDITS[2]!, EDITS[0]!]);

/** Block bodies that look like a whole document: the bodies are text, the edits still win. */
const DOCUMENT_SHAPED = blockUnits([
  { oldString: '<!doctype html>', newString: '<!doctype html>\n<!-- v2 -->' },
  { oldString: '</body>\n</html>', newString: '<footer>=======</footer>\n=======\n</body>\n</html>' },
]);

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
  { name: 'one edit block', pieces: [B1!] },
  { name: 'one edit block in a fence, prose before and after', pieces: ['Made it blue.\n\n```\n', B1!, '\n```\n\nDone — nothing else changed.\n'] },
  { name: 'several edit blocks, prose between them', pieces: ['Three changes:\n\n', B1!, '\n\nthen the counter:\n\n', B2!, '\n\n', B3!, '\n\nAll set.'] },
  { name: 'several edit blocks back to back in one fence', pieces: ['```\n', B1!, '\n', B2!, '\n', B3!, '\n```'] },
  { name: 'edit blocks whose bodies look like a document and hold divider lines', pieces: ['Two edits:\n', DOCUMENT_SHAPED[0]!, '\n', DOCUMENT_SHAPED[1]!, '\n'] },
  {
    name: 'a snippet of the file quoted in a fence — doctype and all — then the edit blocks',
    pieces: ['The title sits here:\n```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```\nSo:\n', B3alone!, '\n\nand\n', B1after3!],
  },
  { name: 'a fenced draft, then a fenced revision', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n```html\n', documentUnit(REVISION), '\n```\n'] },
  { name: 'a fenced draft, then an UNFENCED revision', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n', documentUnit(REVISION), '\nDone.'] },
  { name: 'a fenced draft, then a revision that starts mid-line', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter: ', documentUnit(REVISION), '\n'] },
  { name: 'a fenced draft, then a revision glued to the prose before it', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nHere it is: ', documentUnit(ONE_LINE_START), '\n'] },
  { name: 'a fenced draft, then a revision glued to its fence', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html', documentUnit(ONE_LINE_START), '```'] },
  { name: 'a fenced draft, then a revision under a two-line doctype', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', documentUnit(LEGACY), '\n```\n'] },
  {
    name: 'a fenced draft, then a revision whose markup holds an inner </html>',
    pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', documentUnit(SHOWS_MARKUP, [SHOWS_MARKUP.indexOf('</html>') + 7]), '\n```\n'],
  },
  { name: 'a fenced draft, then a revision that talks about its closing tag', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nBetter:\n```html\n', documentUnit(TALKS_ABOUT, [TALKS_ABOUT_WHOLE_AT]), '\n```\n'] },
  { name: 'an unfenced draft, then an unfenced revision that talks about its closing tag', pieces: [documentUnit(DRAFT), '\nBetter:\n', documentUnit(TALKS_ABOUT, [TALKS_ABOUT_WHOLE_AT]), '\nDone.'] },
  { name: 'a document in a wrapper’s tags', pieces: ['<answer>\n', documentUnit(REVISION), '\n', { mention: '</answer>' }, '\n'] },
  { name: 'a fenced draft, then a revision in a PLAIN fence', pieces: ['```html\n', documentUnit(DRAFT), '\n```\nActually, better:\n```\n', documentUnit(REVISION), '\n```\n'] },
  { name: 'an unfenced draft, then an unfenced revision', pieces: ['First try:\n', documentUnit(DRAFT), '\nBetter:\n', documentUnit(REVISION), '\nDone.'] },
  { name: 'an unfenced draft, then a fenced revision', pieces: [documentUnit(DRAFT), '\n\nRevised:\n\n```html\n', documentUnit(REVISION), '\n```'] },
  { name: 'two documents in one fence', pieces: ['```html\n', documentUnit(DRAFT), '\n', documentUnit(REVISION), '\n```'] },
  { name: 'a draft full of text that looks like structure, then its revision', pieces: ['```html\n', documentUnit(EXPORTER), '\n```\nSmaller:\n```html\n', documentUnit(REVISION), '\n```'] },
];

/** The same reply as a model on Windows line endings sends it. */
function withCrlf(row: Row): Row {
  const crlf = (text: string): string => text.replace(/\n/g, '\r\n');
  return {
    name: `${row.name} — CRLF`,
    pieces: row.pieces.map((piece) => {
      if (typeof piece === 'string') return crlf(piece);
      if ('mention' in piece) return piece;
      // A document is taken from the reply byte for byte; a block's lines are read line by
      // line, so its edit — and what it means for the LF file — is the same.
      const means = piece.means.kind === 'document' ? documentUnit(crlf(piece.text)).means : piece.means;
      const wholeAt = piece.wholeAt?.map((length) => crlf(piece.text.slice(0, length)).length);
      return { ...piece, text: crlf(piece.text), means, ...(wholeAt !== undefined ? { wholeAt } : {}) };
    }),
  };
}

const NAMED_MISSES = ['none', 'cut-off', 'edits-failed', 'unchanged', 'no-current'];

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

describe('every prefix of a valid reply answers its complete units or a named miss (AC7)', () => {
  for (const row of [...ROWS, ...ROWS.map(withCrlf)]) {
    it(row.name, () => {
      const { reply, units, mentions } = layOut(row);
      const last = units[units.length - 1]!;
      const edits = units.flatMap((unit) => (unit.edit !== undefined ? [unit.edit] : []));
      expect(extractAppChange(reply, CURRENT), 'the whole reply').toEqual(last.means);

      for (let cut = 0; cut <= reply.length; cut += 1) {
        const prefix = reply.slice(0, cut);
        const complete = units.filter((unit) => unit.end <= cut).length;
        const next = units[complete];
        /** At least one character of a unit that has not finished is in the prefix. */
        const insideNext = next !== undefined && cut > next.start;
        const where = `cut at ${cut} of ${reply.length}, after ${JSON.stringify(reply.slice(Math.max(0, cut - 30), cut))}`;
        /** The cut is exactly at an inner `</html>` of the open unit: the text so far is a whole document. */
        const whole = next?.wholeAt?.includes(cut - next.start) === true ? documentUnit(next.text.slice(0, cut - next.start)).means : undefined;
        const meant = whole ?? (complete > 0 && !insideNext ? units[complete - 1]!.means : undefined);
        /** The prefix ends inside, or right after, prose that spells a document's opening. */
        const onMention = mentions.some((mention) => cut > mention.start && cut <= mention.end);

        const got = extractAppChange(prefix, CURRENT);
        if (got.kind === 'miss') {
          expect(NAMED_MISSES, where).toContain(got.reason);
          expect(got.message, where).not.toBe('');
          if (!onMention) expect(complete, `a finished reply answered a miss (${got.reason}) — ${where}`).toBeLessThan(units.length);
        } else {
          expect(insideNext && whole === undefined, `a change (${got.kind}) while a later unit was open — ${where}`).toBe(false);
          expect(got, where).toEqual(meant);
        }

        // The same holds for the two readers the change is built from.
        const html = extractAppHtml(prefix)?.html;
        if (html !== undefined) expect(html, `extractAppHtml — ${where}`).toBe(meant?.kind === 'document' ? meant.html : null);

        const parsed = parseEditBlocks(prefix);
        if (parsed.incomplete) {
          expect(parsed.edits, `parseEditBlocks offered edits from an incomplete reply — ${where}`).toEqual([]);
        } else if (parsed.edits.length > 0) {
          expect(insideNext, `parseEditBlocks offered edits while a later block was open — ${where}`).toBe(false);
          expect(parsed.edits, `parseEditBlocks — ${where}`).toEqual(edits.slice(0, complete));
        }
      }
    });
  }

  it('the table covers every shape the property is claimed for', () => {
    const names = ROWS.map((row) => row.name).join('\n');
    for (const shape of ['```html fence', 'plain ``` fence', 'unfenced document', 'one edit block', 'several edit blocks', 'then a fenced revision', 'UNFENCED revision', 'PLAIN fence']) {
      expect(names).toContain(shape);
    }
  });
});
