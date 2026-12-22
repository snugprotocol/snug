// framedReply.test.ts — TASK-20261221-proven-updates AC7 (row 15): a tool-free reply is FRAMED.
//
// The host gives each turn a random token that does not occur in the app's code. Every
// edit-block marker line carries it, and the reply ends with the line `END <token>`. So:
//
//   - a reply with no end line is not a complete change, whatever else it parses as;
//   - a line without THIS token is never a marker, whatever it looks like;
//   - all blocks well-formed, or none applied;
//   - edit blocks AND a whole document in one reply are refused — the reader never picks;
//   - without a token (a brain that was given none) only a whole document is read.
//
// The first groups are the three must-fix probes of slice 2's third verification, verbatim,
// and the three kinds of cut that verification listed as invisible to any reader of text.
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
} from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, frameMarkers, parseEditBlocks, scanReply } from '../agent/edits.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange, extractAppHtml, renderReplyFrame, WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';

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

/** This turn's token, and another turn's. */
const T = tokenFor(CURRENT);
const OTHER = tokenFor(CURRENT, 2);
const M = frameMarkers(T);
/** The marker stems: what the old, unframed grammar wrote — and what an app's own code may hold. */
const { search, divider, replace } = EDIT_BLOCK_MARKERS;

type BlockMarkers = Pick<typeof M, 'search' | 'divider' | 'replace'>;
const block = (old: string, next: string, markers: BlockMarkers = M): string => [markers.search, old, markers.divider, next, markers.replace].join('\n');
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;

const BLUE = block('  <button id="inc" style="color: red">add</button>', '  <button id="inc" style="color: blue">add</button>');
const TEN = block('    let count = 0;', '    let count = 10;');
const CUT_OFF = { kind: 'miss', reason: 'cut-off' } as const;

/** Every tool name a tool-free brain must never be told to call — the packages' own constants. */
const TOOL_NAMES = [
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  ARTIFACT_WRITE_TOOL_NAME,
];

describe('must-fix 1 — a SEARCH part that holds a `=======` line (verify slice 2, third pass)', () => {
  /** An app with a markdown heading in a template literal: its underline is a `=======` line. */
  const NOTES = [
    '<!doctype html>',
    '<html><head><title>Notes</title></head>',
    '<body>',
    '<script>',
    '  const starter = `',
    'My Notes',
    '=======',
    '',
    'Write here.',
    '`;',
    '  render(starter);',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
  /** The verifier's block, verbatim: rename the heading, copying its underline. */
  const VERBATIM = [search, 'My Notes', divider, divider, 'Journal', divider, replace].join('\n');

  it('the verbatim reply installs nothing — its markers carry no token, so they are not markers', () => {
    expect(extractAppChange(VERBATIM, NOTES)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange(VERBATIM, NOTES, T)).toMatchObject(CUT_OFF);
    expect(parseEditBlocks(`${VERBATIM}\n${M.end}`, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 1 } });
    expect(extractAppChange(`${VERBATIM}\n${M.end}`, NOTES, T)).toMatchObject(CUT_OFF);
  });

  it('the same change, framed, is the change the model sent: the heading renamed, its underline kept', () => {
    const reply = [M.search, 'My Notes', divider, M.divider, 'Journal', divider, M.replace, M.end].join('\n');
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [{ oldString: 'My Notes\n=======', newString: 'Journal\n=======' }], incomplete: false });
    const change = extractAppChange(reply, NOTES, T);
    expect(change).toEqual({ kind: 'edits', html: NOTES.replace('My Notes', 'Journal'), title: 'Notes', count: 1 });
    if (change.kind === 'edits') expect(change.html.split(divider)).toHaveLength(NOTES.split(divider).length);
  });

  it('a `=======` line without the token is text wherever it stands: a SEARCH part, a REPLACE part, the prose beside blocks', () => {
    const reply = ['Changes', divider, '', M.search, 'My Notes', divider, M.divider, divider, 'Journal', divider, divider, M.replace, divider, M.end].join('\n');
    expect(parseEditBlocks(reply, T)).toEqual({
      edits: [{ oldString: 'My Notes\n=======', newString: '=======\nJournal\n=======\n=======' }],
      incomplete: false,
    });
  });
});

describe('must-fix 2 — a complete document whose own text shows the grammar (verify slice 2, third pass)', () => {
  /** An app that shows an edit block in a <pre>: the verifier's page. */
  const tutor = (version: string, markers: BlockMarkers = EDIT_BLOCK_MARKERS): string =>
    ['<!doctype html>', '<html><head><title>Tutor</title></head>', '<body>', '<pre>', markers.search, 'old line', markers.divider, 'new line', markers.replace, '</pre>', `<p>Tutor ${version}</p>`, '</body>', '</html>'].join('\n');

  it('the verbatim reply — the whole document, fenced — is that document, with a token or without', () => {
    const reply = fenced(tutor('v2'));
    const document = { kind: 'document', html: tutor('v2'), title: 'Tutor' };
    expect(extractAppChange(reply, tutor('v1'))).toEqual(document);
    expect(extractAppHtml(reply)).toEqual({ html: tutor('v2'), title: 'Tutor' });
    expect(extractAppChange(`${reply}\n${M.end}`, tutor('v1'), T)).toEqual(document);
    expect(extractAppHtml(`${reply}\n${M.end}`, T)).toEqual({ html: tutor('v2'), title: 'Tutor' });
    // The block the page shows is never offered as an edit.
    expect(parseEditBlocks(`${reply}\n${M.end}`, T)).toEqual({ edits: [], incomplete: false });
    expect(scanReply(reply).edits).toEqual([]);
  });

  it('…bare, too, and when the page shows the FRAMED grammar under another turn’s token — end line and all', () => {
    const stale = frameMarkers(OTHER);
    const page = (version: string): string => tutor(version, stale).replace('</pre>', `${stale.end}\n</pre>`);
    for (const reply of [fenced(page('v2')), `Here you go:\n${page('v2')}\nDone.`]) {
      expect(extractAppChange(`${reply}\n${M.end}`, page('v1'), T), reply).toEqual({ kind: 'document', html: page('v2'), title: 'Tutor' });
      // Its own END line is another turn's: this reply is not complete without this turn's.
      expect(extractAppChange(reply, page('v1'), T), reply).toMatchObject(CUT_OFF);
    }
  });

  it('edit blocks against such an app copy its marker lines as text', () => {
    const reply = [M.search, search, 'old line', divider, M.divider, search, 'older line', divider, M.replace, M.end].join('\n');
    expect(extractAppChange(reply, tutor('v1'), T)).toEqual({ kind: 'edits', html: tutor('v1').replace('old line', 'older line'), title: 'Tutor', count: 1 });
    // …the whole example, closing marker included, and the page's own version line.
    const whole = [
      block([search, 'old line', divider, 'new line', replace].join('\n'), [search, 'before', divider, 'after', replace].join('\n')),
      block('<p>Tutor v1</p>', '<p>Tutor v2</p>'),
      M.end,
    ].join('\n');
    expect(extractAppChange(whole, tutor('v1'), T)).toEqual({
      kind: 'edits',
      html: tutor('v2').replace('old line', 'before').replace('new line', 'after'),
      title: 'Tutor',
      count: 2,
    });
  });
});

describe('must-fix 3 — a revision cut right after its opening fence (verify slice 2, third pass)', () => {
  const tails = ['```html\n', '```html', '```html\n\n', '```html\n  \n', '```HTML\n'];

  it('the verbatim replies never answer the earlier draft — with no token the open, empty ```html fence shows the cut', () => {
    for (const tail of tails) {
      const reply = `${fenced(DRAFT)}\nBetter:\n${tail}`;
      expect(extractAppChange(reply, CURRENT), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(reply), JSON.stringify(tail)).toBeUndefined();
    }
    // An unfenced draft, the same cut.
    expect(extractAppChange(`${DRAFT}\nBetter:\n\`\`\`html\n`, CURRENT)).toMatchObject(CUT_OFF);
  });

  it('…and under a frame there is no end line, so there is no change', () => {
    for (const tail of tails) {
      const reply = `${fenced(DRAFT)}\nBetter:\n${tail}`;
      expect(extractAppChange(reply, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(reply, T), JSON.stringify(tail)).toBeUndefined();
    }
  });

  it('a finished reply is not refused for it: a closed fence, a snippet fence, a revision that arrived', () => {
    expect(extractAppChange(`${fenced(DRAFT)}\nBetter:\n${fenced(REVISION)}`, CURRENT)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    expect(extractAppChange(`${fenced(REVISION)}\nNothing else:\n\`\`\`html\n\`\`\`\n`, CURRENT)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    expect(extractAppChange(`${fenced(REVISION)}\nThe button:\n\`\`\`html\n<button>add</button>\n`, CURRENT)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });
});

describe('the three kinds of cut no reader of text could see are named misses under a frame (third pass, residual)', () => {
  it('a cut BETWEEN two edit blocks: the first block alone is never the change', () => {
    const whole = [BLUE, '', 'then the counter:', '', TEN, M.end].join('\n');
    expect(extractAppChange(whole, CURRENT, T)).toMatchObject({ kind: 'edits', count: 2 });
    for (const tail of ['', '\n', '\n\nthen the counter:\n', '\n```', '\n```\n', '\n\nDone.']) {
      const cut = `${BLUE}${tail}`;
      expect(extractAppChange(cut, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(parseEditBlocks(cut, T), JSON.stringify(tail)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
    }
  });

  it('a cut BETWEEN a draft and its revision: the draft is never the change', () => {
    const whole = `${fenced(DRAFT)}\nActually, better:\n${fenced(REVISION)}\n${M.end}`;
    expect(extractAppChange(whole, CURRENT, T)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    for (const tail of ['', '\n', '\nActually, better:\n', '\n\n\n', '\nBetter:\n```\n', '\nBetter:\n```']) {
      const cut = `${fenced(DRAFT)}${tail}`;
      expect(extractAppChange(cut, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T), JSON.stringify(tail)).toBeUndefined();
      // Read with no token, the same text is a finished reply and answers the draft: what a
      // frame is for.
      expect(extractAppChange(cut, CURRENT), JSON.stringify(tail)).toMatchObject({ kind: 'document', html: DRAFT });
    }
  });

  it('a cut exactly AT an inner </html> in markup: the page so far is never the change', () => {
    const pages = [CURRENT.replace('<body>', '<body>\n<pre><html><body></body></html></pre>'), CURRENT.replace('<body>', '<body>\n<p>Thanks!</html>\n</p>')];
    for (const page of pages) {
      const inner = page.indexOf('</html>') + '</html>'.length;
      expect(inner).toBeLessThan(page.length);
      for (const [open, close] of [['```html\n', '\n```'], ['', '']] as const) {
        const cut = `${open}${page.slice(0, inner)}`;
        expect(extractAppChange(cut, CURRENT, T), cut.slice(-24)).toMatchObject(CUT_OFF);
        expect(extractAppHtml(cut, T), cut.slice(-24)).toBeUndefined();
        expect(extractAppChange(`${open}${page}${close}\n${M.end}`, CURRENT, T), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
      }
    }
  });

  it('a cut right after a page inside someone’s code, while it is the only document: that page is never the app', () => {
    const cut = 'The export builds its page like this:\n```python\nPAGE = """\n<!doctype html>\n<html><body>{{ rows }}</body></html>\n';
    expect(extractAppChange(cut, CURRENT, T)).toMatchObject(CUT_OFF);
    expect(extractAppHtml(cut, T)).toBeUndefined();
    const whole = `${cut}"""\n\`\`\`\nAnd the app:\n${fenced(REVISION)}\n${M.end}`;
    expect(extractAppChange(whole, CURRENT, T)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });
});

describe('a marker that lost its token refuses the reply by name — never a partial change', () => {
  const current = 'const a = 1;\nconst b = 1;\nconst c = 1;';
  const blockOf = (name: string, markers: BlockMarkers = M): string[] => [markers.search, `const ${name} = 1;`, markers.divider, `const ${name} = 2;`, markers.replace];
  const lines = [...blockOf('a'), 'and', ...blockOf('b'), '', ...blockOf('c'), M.end];
  const markerLines = lines.flatMap((line, index) => (line.includes(T) ? [index] : []));

  /** The fault a reply shows when the marker on `at` is not this turn's. */
  function expected(at: number): string {
    const marker = lines[at]!;
    if (marker === M.search) return 'unframed-marker';
    if (marker === M.divider) return 'missing-divider';
    if (marker === M.end) return 'no-end-line';
    // A closing line that is text: the next block opens inside this one, or the end line comes inside it.
    return at === lines.lastIndexOf(M.replace) ? 'unclosed-block' : 'nested-marker';
  }

  it('the reply as sent applies all three blocks', () => {
    expect(markerLines).toHaveLength(10);
    expect(extractAppChange(lines.join('\n'), current, T)).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 2;\nconst c = 2;', title: 'your app', count: 3 });
  });

  it('ONE marker without this turn’s token — dropped, another turn’s, cut short, in lower case: nothing is applied, and the miss says what is missing', () => {
    let variants = 0;
    for (const at of markerLines) {
      const marker = lines[at]!;
      const stem = marker.slice(0, -(T.length + 1));
      const damaged: [string, string][] = [
        ['dropped', stem],
        ['swapped for another turn’s', `${stem} ${OTHER}`],
        ['cut short', marker.slice(0, -1)],
        ['in lower case', `${stem} ${T.toLowerCase()}`],
      ];
      for (const [what, line] of damaged) {
        const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
        const label = `the token on line ${at + 1} ${what}`;
        const parsed = parseEditBlocks(reply, T);
        expect(parsed.edits, label).toEqual([]);
        expect(parsed.incomplete, label).toBe(true);
        expect(parsed.fault?.reason, label).toBe(expected(at));
        const change = extractAppChange(reply, current, T);
        expect(change, label).toMatchObject(CUT_OFF);
        if (change.kind !== 'miss') continue;
        expect(change.message, label).toContain(T);
        expect(change.message, label).toMatch(/Nothing was changed\.$/);
        for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
        expect(change.message, label).not.toContain('oldString');
        variants += 1;
      }
    }
    expect(variants).toBe(40);
  });

  it('a WHOLE block without the token is not skipped while the framed blocks beside it apply', () => {
    for (const markers of [EDIT_BLOCK_MARKERS, frameMarkers(OTHER)]) {
      const reply = [...blockOf('a'), ...blockOf('b', markers), ...blockOf('c'), M.end].join('\n');
      expect(parseEditBlocks(reply, T), markers.search).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 6 } });
      expect(extractAppChange(reply, current, T), markers.search).toMatchObject(CUT_OFF);
    }
    // Every block unframed, only the end line framed: the same refusal, not "no change found".
    const allBare = [...blockOf('a', EDIT_BLOCK_MARKERS), ...blockOf('b', EDIT_BLOCK_MARKERS), M.end].join('\n');
    expect(parseEditBlocks(allBare, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 1 } });
  });

  it('…however the block that lost it writes its markers: lower case, a longer run, in a markdown quote, with a file name', () => {
    const variants: BlockMarkers[] = [
      { search: '<<<<<<< search', divider: '=======', replace: '>>>>>>> replace' },
      { search: '<<<<<<<<<<<< SEARCH', divider: '============', replace: '>>>>>>>>>>>> REPLACE' },
      { search: '> <<<<<<< SEARCH', divider: '> =======', replace: '> >>>>>>> REPLACE' },
      { search: '<<<<<<< SEARCH index.html', divider: '=======', replace: '>>>>>>> REPLACE' },
      { search: '  <<<<<<<SEARCH', divider: '=======', replace: '  >>>>>>>REPLACE' },
    ];
    for (const markers of variants) {
      const reply = [...blockOf('a'), ...blockOf('b', markers), ...blockOf('c'), M.end].join('\n');
      expect(parseEditBlocks(reply, T), markers.search).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 6 } });
      // Its opening line gone too: the closing one still shows a block was there.
      const headless = [...blockOf('a'), ...blockOf('b', markers).slice(1), ...blockOf('c'), M.end].join('\n');
      expect(parseEditBlocks(headless, T), markers.replace).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 9 } });
    }
  });

  it('a line that carries the token and is not exactly a marker line refuses the reply too', () => {
    const decorated = [`${M.search} index.html`, `> ${M.search}`, `${M.search}:`, `<<<<<<< search ${T}`, `SEARCH ${T}`, `Here are the edits (${T}):`, `<<<<<<<<<< SEARCH ${T}`];
    for (const line of decorated) {
      const reply = [line, ...blockOf('a').slice(1), M.end].join('\n');
      expect(parseEditBlocks(reply, T), line).toEqual({ edits: [], incomplete: true, fault: { reason: 'malformed-marker', line: 1 } });
    }
    // In prose beside complete blocks, and inside a block's own text.
    expect(parseEditBlocks([...blockOf('a'), `I ended with ${M.end}.`, M.end].join('\n'), T).fault).toEqual({ reason: 'malformed-marker', line: 6 });
    expect(parseEditBlocks([M.search, 'const a = 1;', M.divider, `// ${T}`, M.replace, M.end].join('\n'), T).fault).toEqual({ reason: 'malformed-marker', line: 4 });
  });

  it('a second divider of this turn inside one block is not replacement text', () => {
    const reply = [M.search, 'const a = 1;', M.divider, 'const a = 2;', M.divider, 'const a = 3;', M.replace, M.end].join('\n');
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'repeated-divider', line: 5 } });
  });
});

describe('edit blocks AND a whole document in one framed reply are refused — the reader never picks one', () => {
  it('whichever comes first, nothing is applied and the miss names both', () => {
    const replies = [
      [BLUE, fenced(REVISION)],
      [fenced(REVISION), BLUE],
      [BLUE, 'The whole file, for reference:', REVISION, TEN],
      ['Here you go:', REVISION, 'and', TEN],
    ];
    for (const parts of replies) {
      const reply = [...parts, M.end].join('\n');
      expect(parseEditBlocks(reply, T), reply).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'blocks-and-document' } });
      expect(extractAppHtml(reply, T), reply).toBeUndefined();
      const change = extractAppChange(reply, CURRENT, T);
      expect(change, reply).toMatchObject(CUT_OFF);
      if (change.kind === 'miss') expect(change.message).toMatch(/both edit blocks and a whole HTML document/);
    }
  });

  it('a snippet quoted before the blocks — doctype and all, never finished — is not a document: the blocks are the change', () => {
    const quoted = '```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```';
    const reply = ['The title sits in the head:', quoted, 'So:', block('<title>Counter</title>', '<title>Tally</title>'), M.end].join('\n');
    expect(extractAppChange(reply, CURRENT, T)).toEqual({ kind: 'edits', html: CURRENT.replace('Counter', 'Tally'), title: 'Tally', count: 1 });
  });

  it('a block whose BODY is a whole document is a block: bodies are text', () => {
    const reply = [block(CURRENT, REVISION), M.end].join('\n');
    expect(extractAppChange(reply, CURRENT, T)).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
    expect(extractAppHtml(reply, T)).toBeUndefined();
  });
});

describe('a document that starts inside one that never closed is refused, not merged — framed or not', () => {
  // Found while probing row 15: a page that shows an unescaped document in its own markup was
  // answered as a merge of the two (the inner doctype through the outer </html>), or as the
  // inner sample alone. Whether the second document replaces an abandoned draft or is the
  // first one's own text is not the reader's to pick, unless the reply's structure shows it.
  const sample = '<!doctype html>\n<html><body>sample</body></html>';
  const pages = [
    CURRENT.replace('<body>', `<body>\n<pre>\n${sample}\n</pre>\n<p>after</p>`),
    CURRENT.replace('<body>', `<body>\n<pre>\n${sample}</pre>\n<p>after</p>`),
    CURRENT.replace('<body>', `<body>\n<pre>${sample}</pre>\n<p>after</p>`),
    CURRENT.replace('<body>', `<body>\n<div>\n${sample}\n</div>`),
    CURRENT.replace('<body>', '<body>\n<ul><li><!doctype html><html></li></ul>'),
  ];

  it('a page whose markup shows an unescaped inner document: nothing is installed, and the miss says why', () => {
    for (const page of pages) {
      for (const reply of [fenced(page), `Here:\n${page}\nDone.`]) {
        expect(extractAppChange(reply, CURRENT), page).toMatchObject(CUT_OFF);
        expect(extractAppHtml(reply), page).toBeUndefined();
        const framedReply = `${reply}\n${M.end}`;
        expect(parseEditBlocks(framedReply, T), page).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'nested-document' } });
        expect(extractAppHtml(framedReply, T), page).toBeUndefined();
        const change = extractAppChange(framedReply, CURRENT, T);
        expect(change, page).toMatchObject(CUT_OFF);
        if (change.kind === 'miss') expect(change.message, page).toMatch(/inside another document/);
      }
    }
  });

  it('such an app is still changed by edit blocks: their bodies are text', () => {
    const page = pages[0]!;
    const reply = [block(`<pre>\n${sample}\n</pre>`, `<pre>\n${sample.replace('sample', 'example')}\n</pre>`), M.end].join('\n');
    expect(extractAppChange(reply, page, T)).toEqual({ kind: 'edits', html: page.replace('sample', 'example'), title: 'Counter', count: 1 });
  });

  it('a draft the reply plainly abandoned is still dropped for its revision: its fence closed, or a new fence opened under it', () => {
    const cutInMarkup = REVISION.slice(0, REVISION.indexOf('  <p id="out">'));
    const replies = [
      // The draft's fence closed before its </html>; the revision in a fence, bare, mid-line.
      `\`\`\`html\n${cutInMarkup}\`\`\`\nLet me redo that:\n${fenced(REVISION)}`,
      `\`\`\`html\n${cutInMarkup}\`\`\`\nLet me redo that:\n${REVISION}`,
      `\`\`\`html\n${cutInMarkup}\`\`\`\nBetter: ${REVISION}`,
      // A bare snippet of the head, then the whole file under a newly opened fence.
      `Start the file like this:\n<!doctype html>\n<html><head><title>Counter</title></head>\nand here is all of it:\n${fenced(REVISION)}`,
      // A complete draft, then its revision: two documents, the later one.
      `${DRAFT}\n${REVISION}`,
    ];
    for (const reply of replies) {
      expect(extractAppChange(reply, CURRENT), reply).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
      expect(extractAppChange(`${reply}\n${M.end}`, CURRENT, T), reply).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
  });

  it('…and one that shows no such sign is not: a bare draft cut in its markup, then a bare revision', () => {
    const cutInMarkup = REVISION.slice(0, REVISION.indexOf('  <p id="out">'));
    const reply = `${cutInMarkup}\nSorry, the whole file:\n${REVISION}`;
    expect(extractAppChange(reply, CURRENT)).toMatchObject(CUT_OFF);
    expect(extractAppChange(`${reply}\n${M.end}`, CURRENT, T)).toMatchObject(CUT_OFF);
  });
});

describe('a whole document in the frame’s own fence — opened by ```html <token> — is read exactly: its content is never interpreted', () => {
  // An independent probe of the first cut of this slice found that a COMPLETE framed reply
  // could still install the wrong document, because a document was found by reading its text:
  // a sample page in a prompt template, a fence line in a <pre>, a draft cut inside a script.
  // The document's start is in-band too — so the frame marks it. Between the opening line
  // and the end line nothing is structure: doctypes, </html>, fences, blocks of any grammar.
  const framedDoc = (html: string): string => [M.open, html, '```', M.end].join('\n');
  const document = (html: string): unknown => ({ kind: 'document', html, title: /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app' });

  /** The probe's pages (findings 2–4) and others whose own text holds what a reply is made of. */
  const pages = [
    // Two fenced examples in ONE template literal: the second is a whole page.
    '<!doctype html>\n<html><body>\n<script>\nconst prompt = `Data first:\n```json\n{}\n```\nThen the page:\n```html\n<!doctype html>\n<html><body>Hello</body></html>\n```\n`;\n</script>\n</body></html>',
    // A fenced sample in a <pre>, in markup: an inner </html>, then a fence line.
    '<!doctype html>\n<html><body>\n<pre>\n```html\n<html>\n<body>Hello</body>\n</html>\n```\n</pre>\n<script>start()</script>\n</body></html>',
    // A sentence that ends in </html> on a line of its own.
    '<!doctype html>\n<html><body>\n<p>Every page ends with\n</html>\nand nothing more.</p>\n<script>start()</script>\n</body></html>',
    // An inner </html>, then an unescaped inner document.
    '<!doctype html>\n<html><body>\n<pre>\n<html><body>old</body>\n</html>\n<!doctype html>\n<html><body>new</body></html>\n</pre>\n<script>start()</script>\n</body></html>',
    // Blocks of the old grammar, another turn's framed block with its fence and end line.
    CURRENT.replace('<body>', `<body>\n<pre>\n${search}\nx\n${divider}\ny\n${replace}\n${frameMarkers(OTHER).open}\n${frameMarkers(OTHER).search}\n${frameMarkers(OTHER).end}\n</pre>`),
  ];

  it('the page is the change, byte for byte — whatever its own text looks like', () => {
    for (const page of pages) {
      expect(extractAppChange(framedDoc(page), CURRENT, T), page).toEqual(document(page));
      expect(extractAppHtml(framedDoc(page), T)?.html, page).toBe(page);
      expect(parseEditBlocks(framedDoc(page), T), page).toEqual({ edits: [], incomplete: false });
      // CRLF, prose before the fence, prose after the end line, no closing fence, the end line inside the fence.
      const crlf = page.replace(/\n/g, '\r\n');
      expect(extractAppChange(framedDoc(crlf).replace(/(?<!\r)\n/g, '\r\n'), CURRENT, T), page).toEqual(document(crlf));
      expect(extractAppChange(`Here is the app.\n\n${framedDoc(page)}\nEnjoy — \`\`\`html and </html> and all.`, CURRENT, T), page).toEqual(document(page));
      expect(extractAppChange([M.open, page, M.end].join('\n'), CURRENT, T), page).toEqual(document(page));
      expect(extractAppChange([M.open, page, M.end, '```'].join('\n'), CURRENT, T), page).toEqual(document(page));
    }
  });

  it('a draft and its revision: the LAST framed fence is the document — however the draft ended (the probe’s findings 5 and 6)', () => {
    const cutInScript = '<!doctype html>\n<html><body>\n<script>\n  let count = 0;';
    const drafts = [DRAFT, cutInScript, REVISION.slice(0, 40), ''];
    for (const draft of drafts) {
      const reply = [M.open, draft, '```', 'Let me redo that:', M.open, REVISION, '```', M.end].join('\n');
      expect(extractAppChange(reply, CURRENT, T), draft).toEqual(document(REVISION));
    }
    // A revision with no doctype is not a document: refused, and the draft is not installed in its place.
    const headless = [M.open, DRAFT, '```', 'Fixed:', M.open, REVISION.replace('<!doctype html>\n', ''), '```', M.end].join('\n');
    expect(parseEditBlocks(headless, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'incomplete-document', line: 15 } });
    expect(extractAppHtml(headless, T)).toBeUndefined();
  });

  it('the fence must hold ONE complete document and close right before the end line: anything else is refused by name', () => {
    const refusedUnits: string[][] = [
      [M.open, REVISION, '```', 'Enjoy!'],
      [M.open, REVISION, 'Enjoy!'],
      [M.open, REVISION.slice(0, REVISION.indexOf('</body>')), '```'],
      [M.open, '<button>snippet</button>', '```'],
      [M.open, '```'],
      [M.open],
      [M.open, `Here it is:\n${REVISION}`, '```'],
    ];
    for (const lines of refusedUnits) {
      const reply = [...lines, M.end].join('\n');
      expect(parseEditBlocks(reply, T), reply).toEqual({ edits: [], incomplete: true, fault: { reason: 'incomplete-document', line: 1 } });
      const change = extractAppChange(reply, CURRENT, T);
      expect(change, reply).toMatchObject(CUT_OFF);
      if (change.kind === 'miss') expect(change.message, reply).toContain(M.open);
    }
    // A comment above the doctype and blank lines around the page are not the page.
    expect(extractAppChange([M.open, '', '<!-- index.html -->', REVISION, '', '```', '', M.end].join('\n'), CURRENT, T)).toEqual(document(REVISION));
  });

  it('the opening line is a marker like the others: with the token it is exact, and a line that carries the token inside the fence refuses the reply', () => {
    for (const open of [M.open, `  ${M.open}  `, `\`\`\`\`html ${T}`, `\`\`\`HTML\t${T}`]) {
      expect(extractAppChange([open, REVISION, '```', M.end].join('\n'), CURRENT, T), open).toEqual(document(REVISION));
    }
    for (const open of [`${M.open} index.html`, `\`\`\`html${T}`, `${M.open}${REVISION.split('\n')[0]}`, `\`\`\`js ${T}`]) {
      expect(parseEditBlocks([open, REVISION, '```', M.end].join('\n'), T), open).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'malformed-marker', line: 1 } });
    }
    const inside = [M.open, REVISION.replace('<body>', `<body>\n<p>${T}</p>`), '```', M.end].join('\n');
    expect(parseEditBlocks(inside, T).fault).toEqual({ reason: 'malformed-marker', line: 5 });
    expect(parseEditBlocks([M.open, REVISION, M.divider, '```', M.end].join('\n'), T).fault).toEqual({ reason: 'stray-marker', line: 13 });
  });

  it('a framed document AND edit blocks are refused, whichever comes first; an unframed page beside the framed one is prose', () => {
    for (const parts of [[BLUE, framedDoc(REVISION)], [[M.open, REVISION, '```'].join('\n'), BLUE, M.end]]) {
      const reply = parts.join('\n');
      expect(parseEditBlocks(reply, T), reply).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'blocks-and-document' } });
      expect(extractAppHtml(reply, T), reply).toBeUndefined();
    }
    expect(extractAppChange(`First try:\n${fenced(DRAFT)}\nBetter:\n${framedDoc(REVISION)}`, CURRENT, T)).toEqual(document(REVISION));
  });

  it('KNOWN LIMIT — the fence closes at the end line, so what a model writes after its ``` is in the document: refused, unless that text ends in </html> too', () => {
    // The closing ``` carries no token (a page's own text may hold the same line), so it
    // cannot say where the page stops; the end line does. A remark after the closing fence is
    // refused by name — the frame says "anything you want to say goes before the fence".
    for (const remark of ['Enjoy!', 'It ends with </html>, as it should.', '```js\nstart()\n```']) {
      expect(parseEditBlocks([M.open, REVISION, '```', remark, M.end].join('\n'), T), remark).toMatchObject({ fault: { reason: 'incomplete-document', line: 1 } });
    }
    // Only a remark that itself ends in </html> passes the check, and rides into the page.
    const stretch = [REVISION, '```', 'It was:', fenced(DRAFT)].join('\n');
    const change = extractAppChange([M.open, stretch, M.end].join('\n'), CURRENT, T);
    expect(change).toMatchObject({ kind: 'document', html: stretch.slice(0, stretch.lastIndexOf('\n```')) });
  });

  it('every prefix of such a reply is a miss until its end line is whole', () => {
    const reply = `Here:\n${framedDoc(pages[0]!)}\nDone.`;
    const whole = reply.indexOf(M.end) + M.end.length;
    for (let cut = 0; cut <= reply.length; cut += 1) {
      const got = extractAppChange(reply.slice(0, cut), CURRENT, T);
      if (cut < whole) expect(got, `cut at ${cut}`).toMatchObject(CUT_OFF);
      else expect(got, `cut at ${cut}`).toEqual(document(pages[0]!));
    }
  });
});

describe('a block that lost its token is never hidden by what stands around it (the probe’s finding 1 and its judgment call)', () => {
  const current = 'const a = 1;\nconst b = 1;';
  const A = [M.search, 'const a = 1;', M.divider, 'const a = 2;', M.replace];
  const bareB = [search, 'const b = 1;', divider, 'const b = 2;', replace];

  it('behind a quoted doctype snippet — fenced or bare, never finished — it still refuses the reply', () => {
    for (const snippet of ['```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```', '<!doctype html>\n<html><head><title>Counter</title></head>']) {
      for (const order of [[snippet, ...bareB, ...A], [...A, snippet, ...bareB], [snippet, ...bareB.slice(1), ...A]]) {
        const reply = ['The title sits in the head:', ...order, M.end].join('\n');
        expect(parseEditBlocks(reply, T), reply).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'unframed-marker' } });
        expect(extractAppChange(reply, current, T), reply).toMatchObject(CUT_OFF);
      }
    }
  });

  it('three markers in a row without the token do not merge two blocks into one: marker lines the edit would ADD refuse it', () => {
    const merged = [M.search, 'const a = 1;', M.divider, 'const a = 2;', replace, search, 'const b = 1;', divider, 'const b = 2;', M.replace, M.end].join('\n');
    expect(parseEditBlocks(merged, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unframed-marker', line: 5 } });
    expect(extractAppChange(merged, current, T)).toMatchObject(CUT_OFF);
    // …while an edit that keeps as many of them as it found — an app that shows the grammar — applies.
    const shows = `<pre>\n${search}\nold\n${divider}\nnew\n${replace}\n</pre>`;
    const kept = [M.search, search, 'old', M.divider, search, 'older', M.replace, M.end].join('\n');
    expect(extractAppChange(kept, shows, T)).toMatchObject({ kind: 'edits', html: shows.replace('old', 'older'), count: 1 });
    const removed = [M.search, `${search}\nold\n${divider}\nnew\n${replace}`, M.divider, 'nothing to see', M.replace, M.end].join('\n');
    expect(extractAppChange(removed, shows, T)).toMatchObject({ kind: 'edits', html: '<pre>\nnothing to see\n</pre>', count: 1 });
  });
});

describe('without a token only a whole document is read — a brain that was given no frame', () => {
  it('edit blocks are not read at all: framed, unframed, complete or cut', () => {
    const replies = [BLUE, `${BLUE}\n${M.end}`, block('color: red', 'color: blue', EDIT_BLOCK_MARKERS), `${block('color: red', 'color: blue', EDIT_BLOCK_MARKERS)}\n${search}\nadd`];
    for (const reply of replies) {
      expect(extractAppChange(reply, CURRENT), reply).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppHtml(reply), reply).toBeUndefined();
      expect(scanReply(reply), reply).toEqual({ edits: [], documents: [] });
    }
  });

  it('a whole document is accepted as before, and lines that look like markers are its text', () => {
    const page = CURRENT.replace('<body>', `<body>\n<pre>\n${M.search}\n${search}\n${divider}\n${replace}\n${M.end}\n</pre>`);
    expect(extractAppChange(fenced(page), CURRENT)).toEqual({ kind: 'document', html: page, title: 'Counter' });
    expect(extractAppChange(`Sure!\n${page}\nEnjoy.`, CURRENT)).toEqual({ kind: 'document', html: page, title: 'Counter' });
  });

  it('a document that comes with an end line reads the same with the token and without', () => {
    const reply = `${fenced(REVISION)}\n${M.end}\n`;
    expect(extractAppChange(reply, CURRENT, T)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    expect(extractAppChange(reply, CURRENT)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });
});

describe('the end line', () => {
  it('is the whole line END <token> — edge white space and a CRLF aside — after the last block or the document’s closing fence', () => {
    for (const end of [M.end, `${M.end}\n`, `  ${M.end}`, `${M.end}  \n`, `${M.end}\r\n`, `END\t${T}`]) {
      expect(extractAppChange(`${BLUE}\n${end}`, CURRENT, T), JSON.stringify(end)).toMatchObject({ kind: 'edits', html: REVISION });
      expect(extractAppChange(`${fenced(REVISION)}\n${end}`, CURRENT, T), JSON.stringify(end)).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
  });

  it('anything else is not the end line: the reply is not a complete change, and the miss names the line it wants', () => {
    const notEnds = ['', 'END', `END ${OTHER}`, `END ${T.slice(0, -1)}`, `END ${T}.`, `**END ${T}**`, `END: ${T}`, `END${T}`, `end ${T}`, `Done. END ${T}`, `END ${T} — all set`, `\`\`\`END ${T}`];
    for (const end of notEnds) {
      for (const body of [BLUE, fenced(REVISION)]) {
        const change = extractAppChange(`${body}\n${end}`, CURRENT, T);
        expect(change, JSON.stringify(end)).toMatchObject(CUT_OFF);
        if (change.kind === 'miss') expect(change.message, JSON.stringify(end)).toContain(M.end);
        expect(extractAppHtml(`${body}\n${end}`, T), JSON.stringify(end)).toBeUndefined();
        expect(parseEditBlocks(`${body}\n${end}`, T), JSON.stringify(end)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
      }
    }
  });

  it('inside an edit block it does not close the block: the reply is refused, naming the open block', () => {
    const reply = [BLUE, M.search, '    let count = 0;', M.divider, '    let count = 10;', M.end].join('\n');
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-block', line: 6 } });
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject(CUT_OFF);
  });

  it('inside a document that never reached its </html> it does not finish the document', () => {
    const reply = `\`\`\`html\n${REVISION.slice(0, REVISION.indexOf('</body>'))}\n\`\`\`\n${M.end}`;
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-document', line: 2 } });
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject(CUT_OFF);
    expect(extractAppHtml(reply, T)).toBeUndefined();
  });

  it('everything after it is prose — more blocks, a document, markers, another end line change nothing', () => {
    const blocks = `${BLUE}\n${M.end}`;
    const document = `${fenced(REVISION)}\n${M.end}`;
    const junk = ['\nThanks!', `\n${TEN}`, `\n${TEN}\n${M.end}`, `\n${M.search}\nhalf a block`, `\n${M.replace}`, `\n${M.end}`, `\n${fenced(DRAFT)}`, '\n```html\n<!doctype html>\n<html><body>', `\nI wrote ${M.end} above.`, `\n${search}\nx`];
    for (const tail of junk) {
      expect(extractAppChange(`${blocks}${tail}`, CURRENT, T), tail).toEqual(extractAppChange(blocks, CURRENT, T));
      expect(extractAppChange(`${document}${tail}`, CURRENT, T), tail).toEqual(extractAppChange(document, CURRENT, T));
      expect(parseEditBlocks(`${blocks}${tail}`, T), tail).toEqual(parseEditBlocks(blocks, T));
    }
    expect(extractAppChange(blocks, CURRENT, T)).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
    expect(extractAppChange(document, CURRENT, T)).toMatchObject({ kind: 'document', html: REVISION });
  });

  it('a reply that is only prose and its end line is "no change found", not "cut off"', () => {
    expect(extractAppChange(`Sure, I can do that.\n${M.end}`, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange(`\`\`\`html\n<button>snippet</button>\n\`\`\`\n${M.end}`, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
    // A snippet fence the reply never closed: with its end line the reply is whole all the
    // same (unframed, the same text is "cut off" — an ```html fence was going to hold the app).
    expect(extractAppChange(`\`\`\`html\n<button>snippet</button>\n${M.end}`, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange('```html\n<button>snippet</button>\n', CURRENT)).toMatchObject(CUT_OFF);
    expect(extractAppChange('Sure, I can do that.', CURRENT, T)).toMatchObject(CUT_OFF);
  });
});

describe('a framed reply’s text is whole — its end line settles what the end of an unframed reply leaves open', () => {
  it('closing tags written after the </html> do not leave a bare document open', () => {
    const swapped = REVISION.replace('</body>\n</html>', '</html>\n</body>');
    const ended = REVISION.replace('</body>\n</html>', '</html>');
    expect(extractAppChange(`${swapped}\n${M.end}`, CURRENT, T)).toEqual({ kind: 'document', html: ended, title: 'Counter' });
    // With no end line to say the text is whole, more of the document may have been on its way.
    expect(extractAppChange(swapped, CURRENT)).toMatchObject(CUT_OFF);
  });

  it('a doctype named in the reply’s last sentence is a mention, not a revision that was starting', () => {
    for (const last of ['I kept the <!doctype html>', 'Better: <!doctype html>', 'It still opens with a <']) {
      const reply = `${fenced(REVISION)}\n${last}`;
      expect(extractAppChange(`${reply}\n${M.end}`, CURRENT, T), last).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
    expect(extractAppChange(`${fenced(REVISION)}\nBetter: <!doctype html>`, CURRENT)).toMatchObject(CUT_OFF);
  });

  it('…while one on a line of its own is a document that never finished: refused, the earlier one is not answered', () => {
    for (const last of ['<!doctype html>', '```html\n<!doctype html>\n<html><body>']) {
      const reply = `${fenced(REVISION)}\nAgain:\n${last}\n${M.end}`;
      expect(parseEditBlocks(reply, T), last).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'unclosed-document' } });
      expect(extractAppHtml(reply, T), last).toBeUndefined();
    }
  });

  it('the end line may stand inside the document’s fence, or with the fence never closed', () => {
    for (const reply of [`\`\`\`html\n${REVISION}\n${M.end}\n\`\`\``, `\`\`\`html\n${REVISION}\n${M.end}`, `\`\`\`html\n${REVISION}\n\nEnjoy!\n${M.end}`]) {
      expect(extractAppChange(reply, CURRENT, T), reply).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
  });

  it('an end line the reply only talks about first ends it there: what follows is prose, so nothing is half-read', () => {
    expect(extractAppChange(`I will finish with\n${M.end}\n${BLUE}\n${M.end}`, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
  });

  it('markers indented with their block are read; the block’s lines then go through the same ladder as any edit', () => {
    const indented = [BLUE, M.end].join('\n').split('\n').map((line) => `    ${line}`).join('\n');
    expect(parseEditBlocks(indented, T)).toMatchObject({ incomplete: false, edits: [{ oldString: '      <button id="inc" style="color: red">add</button>' }] });
    expect(extractAppChange(indented, CURRENT, T)).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
  });
});

describe('renderReplyFrame — the grammar as one turn is taught it (per-turn text, never a cached layer)', () => {
  const forms = ['document', 'blocks', 'either'] as const;

  it('writes this turn’s token on marker lines only, and the end line once', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      const carrying = text.split('\n').filter((line) => line.includes(T));
      for (const line of carrying) expect(Object.values(M), `${form}: ${line}`).toContain(line);
      expect(carrying.filter((line) => line === M.end), form).toHaveLength(1);
      expect(text, form).not.toContain(OTHER);
      expect(renderReplyFrame(OTHER, form), form).toBe(text.split(T).join(OTHER));
    }
  });

  it('its own worked example parses under the reader — the instruction and the parser cannot drift', () => {
    for (const form of ['blocks', 'either'] as const) {
      const parsed = parseEditBlocks(renderReplyFrame(T, form), T);
      expect(parsed.incomplete, form).toBe(false);
      expect(parsed.edits, form).toHaveLength(1);
    }
    // The document forms show the fence: with a real page in the place of the example's, the
    // text reads as that page.
    for (const form of ['document', 'either'] as const) {
      const lines = renderReplyFrame(T, form).split('\n');
      expect(lines.filter((line) => line === M.open), form).toHaveLength(1);
      const reply = form === 'document' ? lines.map((line) => (line.startsWith('<!doctype') ? REVISION : line)).join('\n') : [M.open, REVISION, '```', M.end].join('\n');
      expect(extractAppChange(reply, CURRENT, T), form).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
    expect(scanReply(renderReplyFrame(T, 'document'), T).fault).toBeUndefined();
  });

  it('teaches blocks only where blocks may be sent, and a whole document only where one may', () => {
    expect(renderReplyFrame(T, 'document')).not.toContain(M.search);
    expect(renderReplyFrame(T, 'blocks')).toContain(M.search);
    expect(renderReplyFrame(T, 'blocks')).not.toMatch(/complete document/i);
    expect(renderReplyFrame(T, 'blocks')).not.toContain(M.open);
    expect(renderReplyFrame(T, 'either')).toContain(M.search);
    expect(renderReplyFrame(T, 'either')).toMatch(/complete document/i);
  });

  it('names no tool (ADR-0066) and stays small enough for a per-turn block', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const name of TOOL_NAMES) expect(text, name).not.toContain(name);
      expect(text).not.toContain('oldString');
      expect(new TextEncoder().encode(text).byteLength, form).toBeLessThanOrEqual(1_024);
    }
  });

  it('the cached suffix holds no marker and no token-shaped line: it only points at the frame', () => {
    for (const stem of [search, replace, `\n${divider}`, '\nEND ']) expect(WEBLLM_BUILD_SUFFIX, stem).not.toContain(stem);
    expect(WEBLLM_BUILD_SUFFIX).toMatch(/Reply frame/);
    expect(renderReplyFrame(T, 'either')).toMatch(/^## Reply frame\n/);
  });
});

describe('the framed reader is linear', () => {
  it('reads 1 MB replies — whole, cut, damaged, hostile — in milliseconds', () => {
    const line = `  const row${'x'.repeat(80)} = 1;\n`;
    const filler = line.repeat(Math.ceil(1_000_000 / line.length));
    const bigPage = CURRENT.replace('    let count = 0;', `    let count = 0;\n${filler}`);
    const bigBlocks = Array.from({ length: 200 }, (_, index) => block(`${filler.slice(0, 2_500)}// ${index}`, `${filler.slice(0, 2_500)}// ${index}!`)).join('\n');
    const replies = [
      `${fenced(bigPage)}\n${M.end}`,
      fenced(bigPage),
      `${bigBlocks}\n${M.end}`,
      bigBlocks,
      // Hostile: the token over and over on one line; on 100,000 lines; near-miss end lines;
      // unframed markers, dividers and angle brackets by the megabyte.
      `${`${T} `.repeat(110_000)}\n${M.end}`,
      `${`x ${T}\n`.repeat(90_000)}${M.end}`,
      `${`${M.end}.\n`.repeat(70_000)}`,
      `${M.search}\n${`${search}\n${divider}\n${replace}\n`.repeat(25_000)}${M.divider}\nx\n${M.replace}\n${M.end}`,
      `${`${divider}\n`.repeat(120_000)}${M.end}`,
      `${'<'.repeat(1_000_000)}\n${M.end}`,
      `${'>'.repeat(1_000_000)}\n${M.end}`,
      `> ${'> '.repeat(480_000)}x\n${M.end}`,
      `${'> >>>>>>> '.repeat(95_000)}\n${'<<<<<<< SEARCH'.repeat(68_000)}\n${M.end}`,
      `${`${M.search}\n`.repeat(50_000)}${M.end}`,
      `${`<!doctype html>\n<html></html>\n`.repeat(30_000)}${M.end}`,
      // The frame's own fence around a megabyte page, and around a megabyte of fences and doctypes.
      `${M.open}\n${bigPage}\n\`\`\`\n${M.end}`,
      `${M.open}\n<!doctype html>\n${'```html\n<!doctype html>\n</html>\n```\n'.repeat(26_000)}</html>\n\`\`\`\n${M.end}`,
      // Lines an independent probe found the HTML reader crawling on (seconds at 40 KB): a run
      // of backticks inside a fence, heredoc-shaped text, a flood of <title.
      `\`\`\`\nx${'`'.repeat(950_000)}y\n\`\`\`\n${M.end}`,
      `${'<<A>x'.repeat(190_000)} !\n${M.end}`,
      `${fenced(`<!doctype html>\n<html><body>${'<title'.repeat(160_000)}></body></html>`)}\n${M.end}`,
    ];
    for (const reply of replies) expect(reply.length).toBeGreaterThan(900_000);
    const started = performance.now();
    for (const reply of replies) {
      extractAppChange(reply, CURRENT, T);
      extractAppChange(reply, CURRENT);
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
