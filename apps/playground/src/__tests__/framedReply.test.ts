// framedReply.test.ts — TASK-20261221-proven-updates AC7 (row 15): a tool-free reply is FRAMED,
// and the frame is a TOTAL grammar read by one small state machine over lines.
//
// The host gives each turn a random token that does not occur in the app's code. A line that
// ENDS with it is a marker line — one of six, each on a line of its own:
//
//     <<<<<<< DOCUMENT <token>  …  >>>>>>> DOCUMENT <token>            a whole document
//     <<<<<<< SEARCH <token>  …  ======= <token>  …  >>>>>>> REPLACE <token>     an edit block
//     END <token>                                                       once, last
//
// Five states (outside · document · search · replace · ended) and eight kinds of line; every
// pair has exactly ONE outcome — text, a step, or a NAMED refusal — and this file enumerates
// the table. On top of it, the rules of a reply: one kind of unit, one document, a document
// that is whole, an end line that is last. A line without the token is text, whatever it looks
// like; under a token nothing unframed is read.
//
// The first groups are the probes of slice 15's first verification, verbatim — its two
// must-fixes and its notes — then the three must-fix probes of slice 2's third verification.
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
} from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import {
  EDIT_BLOCK_MARKERS,
  FRAME_GRAMMAR,
  describeReplyFault,
  frameMarkers,
  parseEditBlocks,
  readFramedReply,
  type FrameLineKind,
  type FrameOutcome,
  type FrameState,
  type ReplyFaultReason,
} from '../agent/edits.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange, extractAppHtml, renderReplyFrame, WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';

import { seeded, tokenFor } from './frameTokens.js';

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
type UnitMarkers = Pick<typeof M, 'documentOpen' | 'documentClose'>;
const block = (old: string, next: string, markers: BlockMarkers = M): string => [markers.search, old, markers.divider, next, markers.replace].join('\n');
/** `html` as a document unit: between this turn's two DOCUMENT lines. */
const unit = (html: string, markers: UnitMarkers = M): string => [markers.documentOpen, html, markers.documentClose].join('\n');
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;
/** The parts, then this turn's END line. */
const framed = (...parts: string[]): string => [...parts, M.end].join('\n');
const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';
const document = (html: string): unknown => ({ kind: 'document', html, title: titleOf(html) });
/** The 1-based number of the first line of `text` that is exactly `line`. */
const lineOf = (text: string, line: string): number => text.split('\n').indexOf(line) + 1;
/** The named refusal a reply is given, with its line — or the kind it was read as. */
function refusal(reply: string): unknown {
  const read = readFramedReply(reply, T);
  return read.kind === 'refused' ? read.fault : read.kind;
}

const BLUE = block('  <button id="inc" style="color: red">add</button>', '  <button id="inc" style="color: blue">add</button>');
const TEN = block('    let count = 0;', '    let count = 10;');
const CUT_OFF = { kind: 'miss', reason: 'cut-off' } as const;
const UNFRAMED = { kind: 'miss', reason: 'unframed' } as const;
/** The first cut's fifth marker, the token-carrying fence the probes were written in. It is gone (ruling 1). */
const OLD_OPEN = `\`\`\`html ${T}`;

/** Every tool name a tool-free brain must never be told to call — the packages' own constants. */
const TOOL_NAMES = [
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  ARTIFACT_WRITE_TOOL_NAME,
];

/** Nothing of `reply` is installed, and the miss is written for the model's repair call. */
function expectRefused(reply: string, current: string = CURRENT): void {
  const change = extractAppChange(reply, current, T);
  expect(change, reply).toMatchObject(CUT_OFF);
  expect(extractAppHtml(reply, T), reply).toBeUndefined();
  expect(parseEditBlocks(reply, T), reply).toMatchObject({ edits: [], incomplete: true });
  if (change.kind !== 'miss') return;
  expect(change.message, reply).toMatch(/Nothing was changed\.$/);
  for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
  expect(change.message, reply).not.toContain('oldString');
}

describe('verify slice 15, must-fix 1 — two documents in one framed reply are never joined into a page nobody sent', () => {
  /** The verifier's reply and its two variants, verbatim: a framed draft, then a revision fenced as the cached suffix taught. */
  const VERBATIM = [
    [OLD_OPEN, DRAFT, '```', 'Actually, better:', '```html', REVISION, '```', M.end],
    [OLD_OPEN, DRAFT, '```', 'Actually, better:', REVISION, M.end],
    [OLD_OPEN, DRAFT, 'Actually, better:', '```html', REVISION, '```', M.end],
  ];

  it('the verbatim replies install nothing: the fence that carried the token is not a marker line of this grammar, and the refusal says so', () => {
    for (const lines of VERBATIM) {
      const reply = lines.join('\n');
      expect(refusal(reply), reply).toEqual({ reason: 'malformed-marker', line: 1 });
      expectRefused(reply);
    }
  });

  it('the same replies in the frame as it is: the framed unit is the change, byte for byte — the unframed page beside it is prose (ruling 5)', () => {
    for (const revision of [fenced(REVISION), REVISION]) {
      const reply = framed(unit(DRAFT), 'Actually, better:', revision);
      expect(extractAppChange(reply, CURRENT, T), revision).toEqual(document(DRAFT));
      expect(extractAppHtml(reply, T)?.html, revision).toBe(DRAFT);
    }
  });

  it('two FRAMED documents are refused by name — the reader never joins them and never picks one', () => {
    const reply = framed(unit(DRAFT), 'Actually, better:', unit(REVISION));
    expect(refusal(reply)).toEqual({ reason: 'two-documents', line: DRAFT.split('\n').length + 4 });
    expectRefused(reply);
    // …with no prose between them, and when both are the same page.
    expect(refusal(framed(unit(DRAFT), unit(REVISION)))).toMatchObject({ reason: 'two-documents' });
    expect(refusal(framed(unit(REVISION), unit(REVISION)))).toMatchObject({ reason: 'two-documents' });
  });

  it('a framed draft whose closing line never came, then its framed revision: refused where the second one opens — never the two as one page', () => {
    const reply = framed(M.documentOpen, DRAFT, 'Actually, better:', unit(REVISION));
    expect(refusal(reply)).toEqual({ reason: 'nested-marker', line: DRAFT.split('\n').length + 3 });
    expectRefused(reply);
  });
});

describe('verify slice 15, must-fix 2 — "blocks or a document, never both" is a rule about UNITS; text without the token is prose', () => {
  it('the verbatim probes — a bare document mid-line after the block, before it, in a markdown quote — are exactly the framed block', () => {
    const quoted = DRAFT.split('\n').map((line) => `> ${line}`).join('\n');
    const replies = [
      [BLUE, `Or the whole thing: ${DRAFT}`],
      [`Or the whole thing: ${DRAFT}`, BLUE],
      [BLUE, 'Or the whole thing:', quoted],
      [BLUE, 'The whole file, for reference:', fenced(DRAFT)],
    ];
    for (const parts of replies) {
      const reply = framed(...parts);
      expect(extractAppChange(reply, CURRENT, T), reply).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
      expect(extractAppHtml(reply, T), reply).toBeUndefined();
    }
  });

  it('a FRAMED document and framed blocks in one reply are refused where the second kind opens, whichever comes first', () => {
    const cases: [string, number][] = [
      [framed(BLUE, unit(DRAFT)), 6],
      [framed(unit(DRAFT), BLUE), DRAFT.split('\n').length + 3],
      [framed(BLUE, unit(DRAFT), TEN), 6],
      [framed('Here you go:', unit(DRAFT), 'and', TEN), DRAFT.split('\n').length + 5],
    ];
    for (const [reply, line] of cases) {
      expect(refusal(reply), reply).toEqual({ reason: 'blocks-and-document', line });
      expectRefused(reply);
      const change = extractAppChange(reply, CURRENT, T);
      if (change.kind === 'miss') expect(change.message).toMatch(/both edit blocks and a whole HTML document/);
    }
  });

  it('a block whose BODY is a whole document is a block: bodies are text', () => {
    const reply = framed(block(CURRENT, REVISION));
    expect(extractAppChange(reply, CURRENT, T)).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
    expect(extractAppHtml(reply, T)).toBeUndefined();
  });
});

describe('verify slice 15, the notes — a page fenced the old way, an echoed marker line, an END line after every block', () => {
  /** The probe's pages: read as HTML, the first answered its 42-byte example and the second was cut at its inner </html>. */
  const TWO_EXAMPLES =
    '<!doctype html>\n<html><body>\n<script>\nconst prompt = `Data first:\n```json\n{}\n```\nThen the page:\n```html\n<!doctype html>\n<html><body>Hello</body></html>\n```\n`;\n</script>\n</body></html>';
  const SAMPLE_IN_PRE = '<!doctype html>\n<html><body>\n<pre>\n```html\n<html>\n<body>Hello</body>\n</html>\n```\n</pre>\n<script>start()</script>\n</body></html>';

  it('a page fenced the old way, with its END line, is not read at all: "did not use this turn’s frame", and nothing is installed', () => {
    for (const page of [TWO_EXAMPLES, SAMPLE_IN_PRE, REVISION]) {
      for (const reply of [framed(fenced(page)), framed(page), framed(`Here you go:\n${fenced(page)}\nEnjoy.`)]) {
        expect(extractAppChange(reply, CURRENT, T), reply).toMatchObject(UNFRAMED);
        expect(extractAppHtml(reply, T), reply).toBeUndefined();
        expect(readFramedReply(reply, T), reply).toEqual({ kind: 'nothing', unframedMarkers: false });
      }
      // In the frame the same page is exact: nothing inside a unit is interpreted.
      expect(extractAppChange(framed(unit(page)), CURRENT, T), page).toEqual(document(page));
    }
  });

  it('a page that echoes this turn’s own marker lines — a help panel that copied the frame — is refused, never split', () => {
    const help = (lines: string[]): string => REVISION.replace('  </script>', `    const help = \`\n${lines.join('\n')}\n\`;\n  </script>`);

    // The whole frame copied, opener first: a unit cannot open inside a unit.
    const copied = help([M.documentOpen, '<!doctype html>', '<html><body>SAMPLE</body></html>', M.documentClose, M.end]);
    expect(refusal(framed(unit(copied)))).toEqual({ reason: 'nested-marker', line: lineOf(copied, M.documentOpen) + 1 });
    // An END line after an inner </html>: it does not end the page there.
    const ended = help(['<html><body>SAMPLE</body></html>', M.end]);
    expect(refusal(framed(unit(ended)))).toEqual({ reason: 'unclosed-document', line: 1 });
    // A block of this turn inside the page.
    const blocks = help([M.search, 'old', M.divider, 'new', M.replace]);
    expect(refusal(framed(unit(blocks)))).toEqual({ reason: 'nested-marker', line: lineOf(blocks, M.search) + 1 });
    // The closing line alone: the unit ends there, and the page's real closing line then closes nothing.
    const closed = help(['<!doctype html>', '<html><body>SAMPLE</body></html>', M.documentClose]);
    expect(refusal(framed(unit(closed)))).toEqual({ reason: 'stray-marker', line: closed.split('\n').length + 2 });
    for (const page of [copied, ended, blocks, closed]) expectRefused(framed(unit(page)));

    // The verbatim probe: the same echo in the first cut's fence — whose opening line is no marker line now.
    const echoed = help([OLD_OPEN, '<!doctype html>', '<html><body>SAMPLE</body></html>', '```', M.end]);
    expect(refusal([OLD_OPEN, echoed, '```', M.end].join('\n'))).toEqual({ reason: 'malformed-marker', line: 1 });
  });

  it('the token in the MIDDLE of a line is the page’s text — only a line that ENDS with it is a marker line', () => {
    const mentions = REVISION.replace('<body>', `<body>\n<p>Token ${T} is shown here.</p>\n<p>${M.end}</p>`);
    expect(extractAppChange(framed(unit(mentions)), CURRENT, T)).toEqual(document(mentions));
    // …and in a block's parts, and in the prose around units.
    const reply = framed(`About ${T}: one edit.`, block(`// ${T} was here`, `// ${T} is here now`), `That was ${M.end}, almost.`);
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [{ oldString: `// ${T} was here`, newString: `// ${T} is here now` }], incomplete: false });
  });

  it('an END line after every block is refused — never the first block alone', () => {
    const reply = [BLUE, M.end, TEN, M.end].join('\n');
    expect(refusal(reply)).toEqual({ reason: 'marker-after-end', line: 7 });
    expectRefused(reply);
    // …and the same for a document sent twice, and for a second END line alone.
    expect(refusal([unit(REVISION), M.end, unit(REVISION), M.end].join('\n'))).toEqual({ reason: 'marker-after-end', line: REVISION.split('\n').length + 4 });
    expect(refusal([BLUE, M.end, 'Thanks!', M.end].join('\n'))).toEqual({ reason: 'marker-after-end', line: 8 });
  });
});

describe('must-fix 1 of slice 2’s third verification — a SEARCH part that holds a `=======` line', () => {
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

  it('the verbatim reply installs nothing — its markers carry no token, so they are not markers: no change without a token, "did not use this turn’s frame" with one', () => {
    expect(extractAppChange(VERBATIM, NOTES)).toMatchObject({ kind: 'miss', reason: 'none' });
    for (const reply of [VERBATIM, `${VERBATIM}\n${M.end}`]) {
      expect(extractAppChange(reply, NOTES, T), reply).toMatchObject(UNFRAMED);
      expect(readFramedReply(reply, T), reply).toEqual({ kind: 'nothing', unframedMarkers: true });
      expect(parseEditBlocks(reply, T), reply).toEqual({ edits: [], incomplete: false });
    }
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

describe('must-fix 2 of slice 2’s third verification — a complete document whose own text shows the grammar', () => {
  /** An app that shows an edit block in a <pre>: the verifier's page. */
  const tutor = (version: string, markers: BlockMarkers = EDIT_BLOCK_MARKERS): string =>
    ['<!doctype html>', '<html><head><title>Tutor</title></head>', '<body>', '<pre>', markers.search, 'old line', markers.divider, 'new line', markers.replace, '</pre>', `<p>Tutor ${version}</p>`, '</body>', '</html>'].join('\n');

  it('the verbatim reply — the whole document, fenced — read without a token is that document; the block it shows is never an edit', () => {
    const reply = fenced(tutor('v2'));
    expect(extractAppChange(reply, tutor('v1'))).toEqual(document(tutor('v2')));
    expect(extractAppHtml(reply)).toEqual({ html: tutor('v2'), title: 'Tutor' });
    // Under a token it is unframed text: not read, and the block it shows is still no edit.
    expect(extractAppChange(`${reply}\n${M.end}`, tutor('v1'), T)).toMatchObject(UNFRAMED);
    expect(parseEditBlocks(`${reply}\n${M.end}`, T)).toEqual({ edits: [], incomplete: false });
  });

  it('in the frame it is that document, byte for byte — and so is a page that shows the FRAMED grammar under another turn’s token, end line and all', () => {
    expect(extractAppChange(framed(unit(tutor('v2'))), tutor('v1'), T)).toEqual(document(tutor('v2')));
    const stale = frameMarkers(OTHER);
    const page = (version: string): string => tutor(version, stale).replace('</pre>', `${stale.documentOpen}\n${stale.documentClose}\n${stale.end}\n</pre>`);
    expect(extractAppChange(framed(unit(page('v2'))), page('v1'), T)).toEqual(document(page('v2')));
    // Its own END line is another turn's: this reply is not complete without this turn's.
    expect(extractAppChange(unit(page('v2')), page('v1'), T)).toMatchObject(CUT_OFF);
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

describe('must-fix 3 of slice 2’s third verification — a revision cut right after its opening fence', () => {
  const tails = ['```html\n', '```html', '```html\n\n', '```html\n  \n', '```HTML\n'];

  it('under a token the verbatim replies never answer the earlier draft: nothing unframed is read', () => {
    for (const tail of tails) {
      for (const draft of [fenced(DRAFT), DRAFT]) {
        const reply = `${draft}\nBetter:\n${tail}`;
        expect(extractAppChange(reply, CURRENT, T), JSON.stringify(tail)).toMatchObject(UNFRAMED);
        expect(extractAppHtml(reply, T), JSON.stringify(tail)).toBeUndefined();
      }
    }
  });

  it('…and in the frame the same cut is "not a complete change": a framed draft, then whatever the revision got to', () => {
    for (const tail of ['', '\n', '\nBetter:\n', '\nBetter:\n```html\n', `\nBetter:\n${M.documentOpen}`, `\nBetter:\n${M.documentOpen}\n<!doctype html>`]) {
      const reply = `${unit(DRAFT)}${tail}`;
      expect(extractAppChange(reply, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(reply, T), JSON.stringify(tail)).toBeUndefined();
    }
  });
});

describe('the cuts no reader of text could see are named misses under a frame (slice 2’s third verification, residual)', () => {
  it('a cut BETWEEN two edit blocks: the first block alone is never the change', () => {
    const whole = [BLUE, '', 'then the counter:', '', TEN, M.end].join('\n');
    expect(extractAppChange(whole, CURRENT, T)).toMatchObject({ kind: 'edits', count: 2 });
    for (const tail of ['', '\n', '\n\nthen the counter:\n', '\n```', '\n```\n', '\n\nDone.']) {
      const cut = `${BLUE}${tail}`;
      expect(extractAppChange(cut, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(parseEditBlocks(cut, T), JSON.stringify(tail)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
    }
  });

  it('a cut AFTER a whole document, before its END line: the page so far is never the change', () => {
    expect(extractAppChange(framed(unit(REVISION)), CURRENT, T)).toEqual(document(REVISION));
    for (const tail of ['', '\n', '\nEnjoy!', '\nEND', `\n${M.end.slice(0, -1)}`, `\n${frameMarkers(OTHER).end}`]) {
      const cut = `${unit(REVISION)}${tail}`;
      expect(refusal(cut), JSON.stringify(tail)).toMatchObject({ reason: 'no-end-line' });
      expect(extractAppChange(cut, CURRENT, T), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T), JSON.stringify(tail)).toBeUndefined();
    }
  });

  it('a cut exactly AT an inner </html> of a page: the page so far is never the change', () => {
    const pages = [CURRENT.replace('<body>', '<body>\n<pre><html><body></body></html></pre>'), CURRENT.replace('<body>', '<body>\n<p>Thanks!</html>\n</p>')];
    for (const page of pages) {
      const inner = page.indexOf('</html>') + '</html>'.length;
      expect(inner).toBeLessThan(page.length);
      const cut = `${M.documentOpen}\n${page.slice(0, inner)}`;
      expect(extractAppChange(cut, CURRENT, T), cut.slice(-24)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T), cut.slice(-24)).toBeUndefined();
      expect(extractAppChange(framed(unit(page)), CURRENT, T), page).toEqual(document(page));
    }
  });
});

describe('the grammar is a table: every (state, kind of line) pair has exactly one outcome', () => {
  /**
   * The whole grammar, written out. Rows are the reader's states, columns the kinds of line.
   * `prose` and `content` are text; the six steps are what the frame is made of; every other
   * cell is the NAME of a refusal — the reply is refused there and nothing in it is applied.
   */
  const TABLE: Record<FrameState, Record<FrameLineKind, FrameOutcome>> = {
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
  const STATES = Object.keys(TABLE) as FrameState[];
  const KINDS = Object.keys(TABLE.outside) as FrameLineKind[];

  /** One line of each kind. `malformed`: it ends with the token and is none of the six marker lines. */
  const LINES: Record<FrameLineKind, string> = {
    text: 'plain text',
    'document-open': M.documentOpen,
    'document-close': M.documentClose,
    search: M.search,
    divider: M.divider,
    replace: M.replace,
    end: M.end,
    malformed: `<<<<<<< search ${T}`,
  };
  /** Lines that bring a reply into each state; a unit that is open there opened on line 1. */
  const REACH: Record<FrameState, string[]> = {
    outside: ['Some prose.'],
    document: [M.documentOpen, '<!doctype html>', '<html><body></body></html>'],
    search: [M.search, 'old'],
    replace: [M.search, 'old', M.divider, 'new'],
    ended: [M.search, 'old', M.divider, 'new', M.replace, M.end],
  };
  const OLD_NEW = { oldString: 'old', newString: 'new' };
  const read = (lines: readonly string[]): unknown => readFramedReply(lines.join('\n'), T);

  it('the reader’s own table is this one — 5 states × 8 kinds, no cell missing', () => {
    expect(FRAME_GRAMMAR).toEqual(TABLE);
    expect(STATES).toEqual(['outside', 'document', 'search', 'replace', 'ended']);
    expect(STATES.length * KINDS.length).toBe(40);
  });

  for (const state of STATES) {
    for (const kind of KINDS) {
      const outcome = TABLE[state][kind];
      it(`${state} × ${kind} → ${outcome}`, () => {
        const before = REACH[state];
        const line = LINES[kind];
        /** The reply up to and including the line under test, then `after`. */
        const then = (...after: string[]): unknown => read([...before, line, ...after]);
        switch (outcome) {
          case 'prose':
            // The line changes nothing: the reply reads as it does without it.
            if (state === 'outside') expect(then(M.end)).toEqual({ kind: 'nothing', unframedMarkers: false });
            else expect(then()).toEqual(read(before));
            expect(then('more prose')).not.toMatchObject({ kind: 'refused', fault: { line: before.length + 1 } });
            break;
          case 'content':
            // The line is the open unit's text, byte for byte.
            if (state === 'document') {
              expect(then('</html>', M.documentClose, M.end)).toEqual({ kind: 'document', html: [...before.slice(1), line, '</html>'].join('\n') });
            } else if (state === 'search') {
              expect(then(M.divider, 'new', M.replace, M.end)).toEqual({ kind: 'edits', edits: [{ oldString: `old\n${line}`, newString: 'new' }] });
            } else {
              expect(then(M.replace, M.end)).toEqual({ kind: 'edits', edits: [{ oldString: 'old', newString: `new\n${line}` }] });
            }
            break;
          case 'open-document':
            expect(then('<!doctype html><html></html>', M.documentClose, M.end)).toEqual({ kind: 'document', html: '<!doctype html><html></html>' });
            break;
          case 'close-document':
            expect(then(M.end)).toEqual({ kind: 'document', html: before.slice(1).join('\n') });
            break;
          case 'open-block':
            expect(then('a', M.divider, 'b', M.replace, M.end)).toEqual({ kind: 'edits', edits: [{ oldString: 'a', newString: 'b' }] });
            break;
          case 'divide-block':
            expect(then('new', M.replace, M.end)).toEqual({ kind: 'edits', edits: [OLD_NEW] });
            break;
          case 'close-block':
            expect(then(M.end)).toEqual({ kind: 'edits', edits: [OLD_NEW] });
            break;
          case 'end-reply':
            expect(then()).toEqual({ kind: 'nothing', unframedMarkers: false });
            expect(then('more prose')).toEqual({ kind: 'nothing', unframedMarkers: false });
            break;
          default: {
            // A named refusal, on the line that shows it — the unit's opening line when the END
            // line came inside it. Whatever follows, the reply stays refused.
            const fault = { reason: outcome, line: outcome === 'unclosed-block' || outcome === 'unclosed-document' ? 1 : before.length + 1 };
            expect(then()).toEqual({ kind: 'refused', fault });
            expect(then('</html>', M.documentClose, M.divider, 'new', M.replace, M.end)).toEqual({ kind: 'refused', fault });
          }
        }
      });
    }
  }

  it('outside AFTER a unit, the same row holds — and the two rules of a reply are applied where a unit opens', () => {
    const afterDocument = [M.documentOpen, '<!doctype html><html></html>', M.documentClose];
    const afterBlocks = [M.search, 'old', M.divider, 'new', M.replace];
    const page = { kind: 'document', html: '<!doctype html><html></html>' };
    const edits = { kind: 'edits', edits: [OLD_NEW] };
    for (const [before, meant] of [[afterDocument, page], [afterBlocks, edits]] as const) {
      const at = before.length + 1;
      expect(read([...before, LINES.text, M.end])).toEqual(meant);
      expect(read([...before, M.end])).toEqual(meant);
      for (const kind of ['document-close', 'divider', 'replace'] as const) {
        expect(read([...before, LINES[kind], M.end]), kind).toEqual({ kind: 'refused', fault: { reason: 'stray-marker', line: at } });
      }
      expect(read([...before, LINES.malformed, M.end])).toEqual({ kind: 'refused', fault: { reason: 'malformed-marker', line: at } });
      // No END line after a unit: not a complete change.
      expect(read(before)).toEqual({ kind: 'refused', fault: { reason: 'no-end-line', line: before.length } });
    }
    // One document; one kind of unit; any number of blocks.
    expect(read([...afterDocument, ...afterDocument, M.end])).toEqual({ kind: 'refused', fault: { reason: 'two-documents', line: 4 } });
    expect(read([...afterDocument, ...afterBlocks, M.end])).toEqual({ kind: 'refused', fault: { reason: 'blocks-and-document', line: 4 } });
    expect(read([...afterBlocks, ...afterDocument, M.end])).toEqual({ kind: 'refused', fault: { reason: 'blocks-and-document', line: 6 } });
    expect(read([...afterBlocks, ...afterBlocks, M.end])).toEqual({ kind: 'edits', edits: [OLD_NEW, OLD_NEW] });
  });

  it('EVERY sequence of up to 5 lines — the six marker lines, a malformed one, text, a one-line page — reads as the grammar says', () => {
    // The reference knows only the grammar and nothing of the reader or its table:
    //   reply    := (text | unit)* [END text*]        — exactly one kind of unit, at most one document
    //   block    := SEARCH text* DIVIDER text* REPLACE
    //   document := OPEN text* CLOSE                  — its text: a doctype first, </html> last
    // A reply with no marker line at all holds nothing; one with a unit and no END line, a
    // marker line out of place or after END, or a malformed one is refused. 66,430 replies.
    const PAGE = '<!doctype html><html></html>';
    const SPELL = { O: M.documentOpen, C: M.documentClose, S: M.search, D: M.divider, R: M.replace, E: M.end, g: `=======${T}`, t: 'x', p: PAGE } as const;
    type Kind = keyof typeof SPELL;
    const ALL = Object.keys(SPELL) as Kind[];
    const isText = (kind: Kind | undefined): boolean => kind === 't' || kind === 'p';

    function expected(kinds: readonly Kind[]): 'refused' | 'nothing' | { html: string } | { blocks: number } {
      if (kinds.includes('g')) return 'refused';
      const end = kinds.indexOf('E');
      const body = end === -1 ? kinds : kinds.slice(0, end);
      if (end !== -1 && !kinds.slice(end + 1).every(isText)) return 'refused';
      const pages: string[] = [];
      let blocks = 0;
      let at = 0;
      while (at < body.length) {
        const kind = body[at];
        at += 1;
        if (isText(kind)) continue;
        if (kind === 'S') {
          while (isText(body[at])) at += 1;
          if (body[at] !== 'D') return 'refused';
          at += 1;
          while (isText(body[at])) at += 1;
          if (body[at] !== 'R') return 'refused';
          blocks += 1;
        } else if (kind === 'O') {
          const from = at;
          while (isText(body[at])) at += 1;
          if (body[at] !== 'C') return 'refused';
          const content = body.slice(from, at);
          if (content[0] !== 'p' || content[content.length - 1] !== 'p') return 'refused';
          pages.push(content.map((line) => SPELL[line]).join('\n'));
        } else {
          return 'refused';
        }
        at += 1;
      }
      if (pages.length > 1 || (pages.length === 1 && blocks > 0)) return 'refused';
      if (pages.length === 0 && blocks === 0) return 'nothing';
      if (end === -1) return 'refused';
      return pages.length === 1 ? { html: pages[0]! } : { blocks };
    }

    let checked = 0;
    const wrong: string[] = [];
    for (let length = 0; length <= 5; length += 1) {
      for (let code = 0; code < ALL.length ** length; code += 1) {
        const kinds = Array.from({ length }, (_, index) => ALL[Math.floor(code / ALL.length ** index) % ALL.length]!);
        const got = readFramedReply(kinds.map((kind) => SPELL[kind]).join('\n'), T);
        const want = expected(kinds);
        const sound =
          want === 'refused'
            ? got.kind === 'refused' && got.fault.line >= 1 && got.fault.line <= Math.max(1, length)
            : want === 'nothing'
              ? got.kind === 'nothing'
              : 'html' in want
                ? got.kind === 'document' && got.html === want.html
                : got.kind === 'edits' && got.edits.length === want.blocks && got.edits.every((edit) => !`${edit.oldString}\n${edit.newString}`.includes(T));
        if (!sound) wrong.push(kinds.join(''));
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBe(66_430);
  });
});

describe('the reader agrees with a second reading of the grammar, written another way', () => {
  // The reader looks at where a line ENDS, strips the token and matches a stem. This reference
  // matches each WHOLE line against one pattern per marker with the token written into it,
  // then walks the kinds with a recogniser that knows the grammar and nothing of the table.
  const tokenIn = (stem: string): RegExp => new RegExp(`^[ \\t]*${stem}[ \\t]+${T}[ \\t]*\\r?$`);
  const PATTERNS: [string, RegExp][] = [
    ['O', tokenIn('<{5,9}[ \\t]*DOCUMENT')],
    ['C', tokenIn('>{5,9}[ \\t]*DOCUMENT')],
    ['S', tokenIn('<{5,9}[ \\t]*SEARCH')],
    ['D', tokenIn('={5,9}')],
    ['R', tokenIn('>{5,9}[ \\t]*REPLACE')],
    ['E', tokenIn('END')],
  ];
  const ENDS_WITH_TOKEN = new RegExp(`${T}[ \\t]*\\r?$`);
  const kindOf = (line: string): string => PATTERNS.find(([, pattern]) => pattern.test(line))?.[0] ?? (ENDS_WITH_TOKEN.test(line) ? 'g' : 't');

  type Reading = 'refused' | 'nothing' | { html: string } | { edits: { oldString: string; newString: string }[] };
  function reference(reply: string): Reading {
    const lines = reply.split('\n');
    const kinds = lines.map(kindOf);
    const textOf = (at: number): string => lines[at]!.replace(/\r$/, '');
    if (kinds.includes('g')) return 'refused';
    const end = kinds.indexOf('E');
    const stop = end === -1 ? kinds.length : end;
    if (end !== -1 && kinds.slice(end + 1).some((kind) => kind !== 't')) return 'refused';
    const pages: string[] = [];
    const edits: { oldString: string; newString: string }[] = [];
    let at = 0;
    while (at < stop) {
      const kind = kinds[at];
      at += 1;
      if (kind === 't') continue;
      if (kind === 'S') {
        const old: string[] = [];
        const next: string[] = [];
        for (; at < stop && kinds[at] === 't'; at += 1) old.push(textOf(at));
        if (at >= stop || kinds[at] !== 'D') return 'refused';
        for (at += 1; at < stop && kinds[at] === 't'; at += 1) next.push(textOf(at));
        if (at >= stop || kinds[at] !== 'R') return 'refused';
        edits.push({ oldString: old.join('\n'), newString: next.join('\n') });
      } else if (kind === 'O') {
        const from = at;
        while (at < stop && kinds[at] === 't') at += 1;
        if (at >= stop || kinds[at] !== 'C') return 'refused';
        const content = lines.slice(from, at).join('\n').trim();
        if (!/^<!doctype\s+html[\s>]/i.test(content) || !/<\/html\s*>$/i.test(content)) return 'refused';
        pages.push(content);
      } else {
        return 'refused';
      }
      at += 1;
    }
    if (pages.length > 1 || (pages.length === 1 && edits.length > 0)) return 'refused';
    if (pages.length === 0 && edits.length === 0) return 'nothing';
    if (end === -1) return 'refused';
    return pages.length === 1 ? { html: pages[0]! } : { edits };
  }

  it('on 60,000 replies — whole ones and damaged ones, marker lines spelled right, forgiven and wrong, LF and CRLF', () => {
    const random = seeded(77);
    const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)]!;
    /** A marker line as written, or as a model gets it nearly right. */
    const spell = (marker: string): string => {
      const roll = random();
      if (roll < 0.7) return marker;
      if (roll < 0.74) return `  ${marker}`;
      if (roll < 0.78) return `${marker} \t`;
      // (In a CRLF reply this one ends in two CRs, and is no marker line.)
      if (roll < 0.82) return `${marker}\r`;
      if (roll < 0.88) return marker.replace(/^([<>=])\1+/, (run) => run[0]!.repeat(pick([4, 5, 6, 8, 9, 10])));
      if (roll < 0.91) return marker.replace(` ${T}`, `\t ${T}`);
      if (roll < 0.93) return marker.replace(` ${T}`, T);
      if (roll < 0.95) return `${marker}.`;
      if (roll < 0.98) return marker.toLowerCase();
      return `> ${marker}`;
    };
    const TEXTS = ['x', '', '   ', '<!doctype html><html></html>', '<!doctype html>', '</html>', '<html>', `about ${T} here`, divider, search, 'END', '```html', '```', '</HTML >', '<!DOCTYPE HTML >'];
    const anyLine = (): string => (random() < 0.55 ? spell(pick(Object.values(M))) : pick(TEXTS));
    const texts = (): string[] => Array.from({ length: Math.floor(random() * 3) }, () => pick(TEXTS));
    /** A reply as a model means it: a document, or blocks, with text around and inside — or lines at random. */
    const skeleton = (): string[] => {
      const roll = random();
      if (roll < 0.35) return [...texts(), M.documentOpen, '<!doctype html>', ...texts(), '</html>', M.documentClose, ...texts(), M.end, ...texts()];
      if (roll < 0.75) {
        const blocks = Array.from({ length: 1 + Math.floor(random() * 2) }, () => [M.search, 'old', ...texts(), M.divider, ...texts(), M.replace, ...texts()]);
        return [...texts(), ...blocks.flat(), M.end, ...texts()];
      }
      return Array.from({ length: Math.floor(random() * 9) }, anyLine);
    };
    /** …then damaged, a line at a time: spelled another way, swapped for another line, dropped, or doubled. */
    const damage = (line: string): string[] => {
      const marker = Object.values(M).includes(line);
      const roll = random();
      if (roll < 0.04) return [];
      if (roll < 0.08) return [line, line];
      if (roll < 0.14) return [anyLine()];
      return [marker ? spell(line) : line];
    };

    const read = new Map<string, number>();
    for (let sample = 0; sample < 60_000; sample += 1) {
      const lines = skeleton().flatMap(damage);
      const reply = `${lines.join(random() < 0.25 ? '\r\n' : '\n')}${random() < 0.3 ? '\n' : ''}`;
      const got = readFramedReply(reply, T);
      const want = reference(reply);
      const same =
        want === 'refused'
          ? got.kind === 'refused' && got.fault.line >= 1 && got.fault.line <= reply.split('\n').length
          : want === 'nothing'
            ? got.kind === 'nothing'
            : 'html' in want
              ? got.kind === 'document' && got.html === want.html
              : got.kind === 'edits' && JSON.stringify(got.edits) === JSON.stringify(want.edits);
      if (!same) expect(got, JSON.stringify(reply)).toEqual(want);
      read.set(got.kind, (read.get(got.kind) ?? 0) + 1);
    }
    // Every kind of reading came up often enough to mean something.
    for (const kind of ['document', 'edits', 'nothing', 'refused']) expect(read.get(kind) ?? 0, kind).toBeGreaterThan(1_000);
  });
});

describe('a document unit holds ONE complete document and nothing else — <!doctype html> first, </html> last, white space aside', () => {
  const LEGACY = REVISION.replace('<!doctype html>', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n  "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">');
  /** A page whose own text holds everything a reader of HTML would trip on. */
  const BUSY = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head>',
    '<body data-note="ends with </html>">',
    '<!-- </html> -->',
    '<textarea><!doctype html>',
    '<html><body>sample</body></html></textarea>',
    '<pre>',
    '```html',
    '<!doctype html>',
    '<html><body>old</body></html>',
    '```',
    search,
    divider,
    replace,
    'END',
    '</pre>',
    '<script>',
    "  const shell = '<!doctype html><html><body>' + rows + '</body></html>';",
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');

  it('is the bytes from its doctype through its </html> — nothing inside is interpreted', () => {
    const cases: [string, string][] = [
      [REVISION, REVISION],
      [`\n\n${REVISION}\n\n`, REVISION],
      [`   ${REVISION}\t `, REVISION],
      [LEGACY, LEGACY],
      [BUSY, BUSY],
      ['<!DOCTYPE HTML><html></html >', '<!DOCTYPE HTML><html></html >'],
      ['<!doctype html>\n</HTML\n>', '<!doctype html>\n</HTML\n>'],
      ['<!DOCTYPE  html\n><html></html>', '<!DOCTYPE  html\n><html></html>'],
      [`<!doctype html><html></html${' '.repeat(300)}>`, `<!doctype html><html></html${' '.repeat(300)}>`],
    ];
    for (const [content, html] of cases) {
      expect(extractAppChange(framed('Here is the app.', unit(content)), CURRENT, T), content).toEqual(document(html));
      expect(extractAppHtml(framed(unit(content)), T)?.html, content).toBe(html);
      expect(parseEditBlocks(framed(unit(content)), T), content).toEqual({ edits: [], incomplete: false });
    }
    // CRLF: the page keeps the reply's own bytes.
    const crlf = REVISION.replace(/\n/g, '\r\n');
    expect(extractAppChange(framed('Here:', unit(REVISION)).replace(/\n/g, '\r\n'), CURRENT, T)).toEqual(document(crlf));
  });

  it('anything else between the two DOCUMENT lines is refused by name, naming the line the unit opens on', () => {
    const contents = [
      '',
      '   ',
      '<button>snippet</button>',
      REVISION.slice(0, REVISION.indexOf('</body>')),
      REVISION.replace('<!doctype html>\n', ''),
      `Here it is:\n${REVISION}`,
      `${REVISION}\nEnjoy!`,
      fenced(REVISION),
      `<!-- index.html -->\n${REVISION}`,
      `${REVISION}\n<!-- done -->`,
      '<!doctypehtml><html></html>',
      '<!doctype htmlx><html></html>',
      '<!doctype html><html></html',
    ];
    for (const content of contents) {
      const reply = framed('Here:', M.documentOpen, content, M.documentClose);
      expect(refusal(reply), content).toEqual({ reason: 'incomplete-document', line: 2 });
      expectRefused(reply);
      const change = extractAppChange(reply, CURRENT, T);
      if (change.kind !== 'miss') continue;
      expect(change.message, content).toContain(M.documentOpen);
      expect(change.message, content).toContain(M.documentClose);
    }
  });

  it('what the model framed as one unit is one page: the reader checks how it starts and ends, and reads nothing between (ruling 1)', () => {
    // No doctype is looked for inside a unit — a page may show a whole sample document at a
    // line's start (BUSY above does). The price: two pages a model puts between ONE pair of
    // DOCUMENT lines are the unit it framed, as sent. Framed apart, they are refused by name.
    const together = `${DRAFT}\nWait, better:\n${REVISION}`;
    expect(extractAppHtml(framed(unit(together)), T)?.html).toBe(together);
    expect(refusal(framed(unit(DRAFT), 'Wait, better:', unit(REVISION)))).toMatchObject({ reason: 'two-documents' });
  });

  it('the unit must be closed by its own line: with the END line inside it, or no closing line at all, the reply is refused', () => {
    expect(refusal(framed(M.documentOpen, REVISION))).toEqual({ reason: 'unclosed-document', line: 1 });
    expect(refusal([M.documentOpen, REVISION].join('\n'))).toMatchObject({ reason: 'no-end-line' });
    expect(refusal(framed('Sure.', M.documentOpen, REVISION, '```'))).toEqual({ reason: 'unclosed-document', line: 2 });
  });
});

describe('no unit, no change: "no change found" — or "did not use this turn’s frame" when the reply visibly holds a document or blocks without the token', () => {
  it('prose is "no change found", with its END line or without', () => {
    const replies = [
      '',
      'Sure, I can do that.',
      framed('Sure, I can do that.'),
      '```html\n<button>snippet</button>\n```',
      framed('```html\n<button>snippet</button>\n```'),
      'It still starts with <!doctype html>, as before.',
      framed('The file must end with </html> and nothing else.'),
      '```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```',
    ];
    for (const reply of replies) {
      expect(extractAppChange(reply, CURRENT, T), reply).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(readFramedReply(reply, T), reply).toEqual({ kind: 'nothing', unframedMarkers: false });
      expect(parseEditBlocks(reply, T), reply).toEqual({ edits: [], incomplete: false });
      expect(extractAppHtml(reply, T), reply).toBeUndefined();
    }
  });

  it('an unframed document or unframed blocks are a miss of their own, written for the repair call: every marker line of the turn, no tool name', () => {
    const stale = frameMarkers(OTHER);
    const replies = [
      fenced(REVISION),
      REVISION,
      `Sure! ${REVISION}`,
      `\`\`\`\n${REVISION}\n\`\`\`\nEnjoy.`,
      block('color: red', 'color: blue', EDIT_BLOCK_MARKERS),
      block('color: red', 'color: blue', stale),
      `${block('color: red', 'color: blue', stale)}\n${stale.end}`,
      [stale.documentOpen, REVISION, stale.documentClose, stale.end].join('\n'),
      '<<<<<<< search\ncolor: red',
      'Then:\n  >>>>>>> REPLACE',
      `<<<<<<< DOCUMENT\n<button>x</button>\n>>>>>>> DOCUMENT`,
      // A doctype as a document unit may open with one: any white space between its two words.
      '```html\n<!DOCTYPE  html>\n<html><body>hi</body></html>\n```',
      '<!doctype\nhtml>\n<html><body>hi</body></html >',
    ];
    for (const text of replies) {
      for (const reply of [text, framed(text)]) {
        const change = extractAppChange(reply, CURRENT, T);
        expect(change, reply).toMatchObject(UNFRAMED);
        expect(extractAppHtml(reply, T), reply).toBeUndefined();
        expect(parseEditBlocks(reply, T), reply).toEqual({ edits: [], incomplete: false });
        if (change.kind !== 'miss') continue;
        // It sends the model back to the turn's own frame, with the token and the END line —
        // and names no form: a repair that offered one the turn did not teach would be taken up on it.
        expect(change.message, reply).toMatch(/^The reply did not use this turn’s frame/);
        expect(change.message, reply).toMatch(/Reply frame/);
        expect(change.message, reply).toContain(M.end);
        for (const word of ['DOCUMENT', 'SEARCH', 'REPLACE']) expect(change.message, word).not.toContain(word);
        expect(change.message, reply).toMatch(/Nothing was changed\.$/);
        for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      }
    }
  });

  it('lines that only look a little like markers are prose: "no change found"', () => {
    for (const line of ['<<<<<<< HEAD', '>>>>>>> feature/replace', '=======', '==========', '<<<<<<< SEARCHING for more', 'a <<<<<<< SEARCH b', '<<<< SEARCH', '> quoted', 'END', 'DOCUMENT']) {
      expect(extractAppChange(framed('Notes:', line), CURRENT, T), line).toMatchObject({ kind: 'miss', reason: 'none' });
    }
  });

  it('beside a framed unit, unframed text is never a reason to refuse or to read more: the unit is the change', () => {
    const bare = block('    let count = 0;', '    let count = 10;', EDIT_BLOCK_MARKERS);
    expect(extractAppChange(framed(BLUE, bare, fenced(DRAFT)), CURRENT, T)).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
    expect(extractAppChange(framed(bare, unit(REVISION), bare), CURRENT, T)).toEqual(document(REVISION));
  });
});

describe('a model that forgets or mistypes the token on ONE marker line gets a named refusal — never a partial change', () => {
  const current = 'const a = 1;\nconst b = 1;\nconst c = 1;';
  const blockOf = (name: string): string[] => [M.search, `const ${name} = 1;`, M.divider, `const ${name} = 2;`, M.replace];
  const BLOCKS = [...blockOf('a'), 'and', ...blockOf('b'), '', ...blockOf('c'), M.end];
  const PAGE = ['Here is the app:', M.documentOpen, ...REVISION.split('\n'), M.documentClose, M.end];

  /** Ways a model writes a marker line whose token is not this turn's: the line is TEXT. */
  const asText = (marker: string): [string, string][] => {
    const stem = marker.slice(0, -(T.length + 1));
    const other = T.endsWith('2') ? '3' : '2';
    return [
      ['dropped', stem],
      ['swapped for another turn’s', `${stem} ${OTHER}`],
      ['cut short', marker.slice(0, -1)],
      ['in lower case', `${stem} ${T.toLowerCase()}`],
      ['with one character wrong', `${marker.slice(0, -1)}${other}`],
      ['followed by a full stop', `${marker}.`],
      ['followed by a file name', `${marker} index.html`],
    ];
  };

  /** The refusal a reply of blocks shows when the marker on `at` is text. */
  function blocksFault(at: number): ReplyFaultReason {
    const marker = BLOCKS[at]!;
    if (marker === M.search) return 'stray-marker';
    if (marker === M.divider) return 'missing-divider';
    if (marker === M.end) return 'no-end-line';
    // A closing line that is text: the next block opens inside this one, or the END line comes inside it.
    return at === BLOCKS.lastIndexOf(M.replace) ? 'unclosed-block' : 'nested-marker';
  }
  /** …and the one a reply that sends a document shows. */
  function pageFault(at: number): ReplyFaultReason {
    const marker = PAGE[at]!;
    if (marker === M.documentOpen) return 'stray-marker';
    return marker === M.documentClose ? 'unclosed-document' : 'no-end-line';
  }

  it('the replies as sent are whole: three blocks; one document', () => {
    expect(extractAppChange(BLOCKS.join('\n'), current, T)).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 2;\nconst c = 2;', title: 'your app', count: 3 });
    expect(extractAppChange(PAGE.join('\n'), CURRENT, T)).toEqual(document(REVISION));
  });

  it('ONE marker line whose token is missing or wrong — on any of the 13 marker lines, 7 ways each: nothing is applied, and the miss says what is missing', () => {
    let variants = 0;
    for (const [lines, faultOf, app] of [[BLOCKS, blocksFault, current], [PAGE, pageFault, CURRENT]] as const) {
      const markerLines = lines.flatMap((line, index) => (line.endsWith(T) ? [index] : []));
      for (const at of markerLines) {
        for (const [what, line] of asText(lines[at]!)) {
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          const label = `the token on line ${at + 1} ${what}`;
          const read = readFramedReply(reply, T);
          expect(read.kind, label).toBe('refused');
          if (read.kind === 'refused') expect(read.fault.reason, label).toBe(faultOf(at));
          expectRefused(reply, app);
          const change = extractAppChange(reply, app, T);
          if (change.kind === 'miss') expect(change.message, label).toContain(T);
          variants += 1;
        }
      }
    }
    expect(variants).toBe((10 + 3) * 7);
  });

  it('…and a marker line that still ENDS with the token but is spelled wrong is refused on its own line', () => {
    const misspell = (marker: string): string[] => {
      const stem = marker.slice(0, -(T.length + 1));
      return [`${stem}${T}`, `${stem}: ${T}`, `${stem.toLowerCase()} ${T}`, `> ${marker}`, `- ${marker}`, `\`${stem} ${T}`, `${stem} index.html ${T}`, `${stem} ${OTHER} ${T}`];
    };
    let variants = 0;
    for (const [lines, app] of [[BLOCKS, current], [PAGE, CURRENT]] as const) {
      for (const [at, marker] of lines.entries()) {
        if (!marker.endsWith(T)) continue;
        for (const line of misspell(marker)) {
          // (`=======` has no word to write in lower case: that spelling is the marker itself.)
          if (line === marker) continue;
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          expect(refusal(reply), line).toEqual({ reason: 'malformed-marker', line: at + 1 });
          expectRefused(reply, app);
          variants += 1;
        }
      }
    }
    expect(variants).toBe((10 + 3) * 8 - 3);
  });

  it('a WHOLE block that is not this turn’s — no token, or another turn’s — is prose beside the framed ones (ruling 2), and markers too long to read are a refusal', () => {
    const b = ['const b = 1;', 'const b = 2;'] as const;
    for (const markers of [EDIT_BLOCK_MARKERS, frameMarkers(OTHER)]) {
      const reply = [...blockOf('a'), block(...b, markers), ...blockOf('c'), M.end].join('\n');
      expect(extractAppChange(reply, current, T), markers.search).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 1;\nconst c = 2;', title: 'your app', count: 2 });
    }
    // A block that kept the token and miscounted every run is not skipped in silence.
    const long = [`<<<<<<<<<< SEARCH ${T}`, b[0], `========== ${T}`, b[1], `>>>>>>>>>> REPLACE ${T}`];
    expect(refusal([...blockOf('a'), ...long, ...blockOf('c'), M.end].join('\n'))).toEqual({ reason: 'malformed-marker', line: 6 });
    const quoted = blockOf('b').map((line) => `> ${line}`);
    expect(refusal([...blockOf('a'), ...quoted, ...blockOf('c'), M.end].join('\n'))).toEqual({ reason: 'malformed-marker', line: 6 });
  });
});

describe('a marker line is forgiven its edge white space, a CR and a run of 5 to 9 — and nothing more', () => {
  const stemOf = (marker: string): string => marker.slice(0, -(T.length + 1));
  const BLOCK_REPLY = [M.search, 'old', M.divider, 'new', M.replace, M.end];
  const PAGE_REPLY = [M.documentOpen, REVISION, M.documentClose, M.end];
  const edits = { kind: 'edits', edits: [{ oldString: 'old', newString: 'new' }] };
  const page = { kind: 'document', html: REVISION };

  it('forgiven on every marker line: spaces and tabs at either edge and before the token, a CR, a run of 5 to 9', () => {
    const spellings = (marker: string): string[] => {
      const run = /^([<>=])\1+/.exec(marker)?.[0] ?? '';
      const rest = marker.slice(run.length);
      const runs = run === '' ? [] : [5, 6, 8, 9].map((length) => `${run[0]!.repeat(length)}${rest}`);
      return [`  ${marker}`, `${marker}  `, `\t${marker}\t`, `${marker}\r`, ` ${marker} \r`, `${stemOf(marker)}\t${T}`, `${stemOf(marker)}   ${T}`, ...runs];
    };
    let variants = 0;
    for (const [lines, meant] of [[BLOCK_REPLY, edits], [PAGE_REPLY, page]] as const) {
      for (const [at, marker] of lines.entries()) {
        if (!marker.endsWith(T)) continue;
        for (const line of spellings(marker)) {
          expect(readFramedReply([...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n'), T), JSON.stringify(line)).toEqual(meant);
          variants += 1;
        }
      }
    }
    // Five of the six marker lines open with a run; END does not.
    expect(variants).toBe(4 * 7 + 3 * 4 + 3 * 7 + 2 * 4);
    // …and a run set apart from its word, or glued to it, as before.
    expect(readFramedReply([`<<<<<<<SEARCH ${T}`, 'old', `=======\t${T}`, 'new', `>>>>>>>  REPLACE ${T}`, M.end].join('\r\n'), T)).toEqual(edits);
  });

  it('a CR is forgiven once, where a CRLF puts it: more of them, or blanks after it, are not the line’s edge', () => {
    for (const tail of ['\r\r', '\r \r', ' \r\t\r', '\r\r\r\r', '\r\t']) {
      for (const [lines, app] of [[BLOCK_REPLY, 'old'], [PAGE_REPLY, CURRENT]] as const) {
        for (const [at, marker] of lines.entries()) {
          if (!marker.endsWith(T)) continue;
          const reply = [...lines.slice(0, at), `${marker}${tail}`, ...lines.slice(at + 1)].join('\n');
          expect(readFramedReply(reply, T).kind, JSON.stringify(`${marker}${tail}`)).toBe('refused');
          expectRefused(reply, app);
        }
      }
    }
  });

  it('nothing more: a run of 4 or 10, a lower-case word, a quote, a list dash, a fence, a colon, bold — each is refused, never read as the marker', () => {
    const spellings = (marker: string): string[] => {
      const run = /^([<>=])\1+/.exec(marker)?.[0] ?? '';
      const rest = marker.slice(run.length);
      const runs = run === '' ? [] : [4, 10, 12].map((length) => `${run[0]!.repeat(length)}${rest}`);
      const stem = stemOf(marker);
      return [...runs, `${stem.toLowerCase()} ${T}`, `> ${marker}`, `- ${marker}`, `\`\`\`${marker}`, `${stem}: ${T}`, `**${marker}**`, `\`${marker}\``, `${stem}${T}`, `${T} ${stem}`, `${stem} (${T})`];
    };
    for (const [lines, app] of [[BLOCK_REPLY, 'old'], [PAGE_REPLY, CURRENT]] as const) {
      for (const [at, marker] of lines.entries()) {
        if (!marker.endsWith(T)) continue;
        for (const line of spellings(marker)) {
          // (Only `=======` in lower case is itself: it has no word.)
          if (line === marker) continue;
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          expect(readFramedReply(reply, T).kind, JSON.stringify(line)).toBe('refused');
          expectRefused(reply, app);
        }
      }
    }
  });
});

describe('the END line', () => {
  it('is the whole line END <token> — edge white space and a CRLF aside — after the last block or the document’s closing line', () => {
    for (const end of [M.end, `${M.end}\n`, `  ${M.end}`, `${M.end}  \n`, `${M.end}\r\n`, `END\t${T}`]) {
      expect(extractAppChange(`${BLUE}\n${end}`, CURRENT, T), JSON.stringify(end)).toMatchObject({ kind: 'edits', html: REVISION });
      expect(extractAppChange(`${unit(REVISION)}\n${end}`, CURRENT, T), JSON.stringify(end)).toEqual(document(REVISION));
    }
  });

  it('anything else is not the END line: the reply is not a complete change, and the miss names the line it wants', () => {
    const notEnds = ['', 'END', `END ${OTHER}`, `END ${T.slice(0, -1)}`, `END ${T}.`, `**END ${T}**`, `END: ${T}`, `END${T}`, `end ${T}`, `Done. END ${T}`, `END ${T} — all set`, `\`\`\`END ${T}`];
    for (const end of notEnds) {
      for (const body of [BLUE, unit(REVISION)]) {
        const reply = `${body}\n${end}`;
        const change = extractAppChange(reply, CURRENT, T);
        expect(change, JSON.stringify(end)).toMatchObject(CUT_OFF);
        if (change.kind === 'miss') expect(change.message, JSON.stringify(end)).toContain(M.end);
        expect(extractAppHtml(reply, T), JSON.stringify(end)).toBeUndefined();
        // A line that ends with the token and is not the END line is named itself; any other leaves the reply without one.
        const reason = end.endsWith(T) ? 'malformed-marker' : 'no-end-line';
        expect(parseEditBlocks(reply, T), JSON.stringify(end)).toMatchObject({ edits: [], incomplete: true, fault: { reason } });
      }
    }
  });

  it('inside an edit block it does not close the block: the reply is refused, naming the open block', () => {
    const reply = [BLUE, M.search, '    let count = 0;', M.divider, '    let count = 10;', M.end].join('\n');
    expect(parseEditBlocks(reply, T)).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-block', line: 6 } });
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject(CUT_OFF);
  });

  it('inside a document it does not finish the document, whole or not', () => {
    for (const content of [REVISION, REVISION.slice(0, REVISION.indexOf('</body>'))]) {
      const reply = ['Here:', M.documentOpen, content, M.end].join('\n');
      expect(parseEditBlocks(reply, T), content).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-document', line: 2 } });
      expectRefused(reply);
    }
  });

  it('after it only text follows: whatever that text looks like, it changes nothing', () => {
    const blocks = framed(BLUE);
    const page = framed(unit(REVISION));
    const stale = frameMarkers(OTHER);
    const prose = [
      '\nThanks!',
      `\n${block('    let count = 0;', '    let count = 10;', EDIT_BLOCK_MARKERS)}`,
      `\n${block('    let count = 0;', '    let count = 10;', stale)}\n${stale.end}`,
      `\n${fenced(DRAFT)}`,
      '\n```html\n<!doctype html>\n<html><body>',
      `\nI wrote ${M.end} above.`,
      `\n${search}\nx`,
      '\nEND',
    ];
    for (const tail of prose) {
      expect(extractAppChange(`${blocks}${tail}`, CURRENT, T), tail).toEqual(extractAppChange(blocks, CURRENT, T));
      expect(extractAppChange(`${page}${tail}`, CURRENT, T), tail).toEqual(extractAppChange(page, CURRENT, T));
      expect(parseEditBlocks(`${blocks}${tail}`, T), tail).toEqual(parseEditBlocks(blocks, T));
    }
    expect(extractAppChange(blocks, CURRENT, T)).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
    expect(extractAppChange(page, CURRENT, T)).toMatchObject({ kind: 'document', html: REVISION });
  });

  it('…and a marker line of this turn after it refuses the reply: the END line is last (ruling 3)', () => {
    const markers = [`\n${TEN}`, `\n${TEN}\n${M.end}`, `\n${M.search}\nhalf a block`, `\n${M.replace}`, `\n${M.divider}`, `\n${M.end}`, `\n${unit(DRAFT)}`, `\n\nP.S.\n${M.documentClose}`];
    for (const tail of markers) {
      for (const body of [BLUE, unit(REVISION), 'Only prose.']) {
        const reply = `${framed(body)}${tail}`;
        expect(refusal(reply), tail).toMatchObject({ reason: 'marker-after-end' });
        expectRefused(reply);
      }
    }
  });

  it('a reply cut anywhere before its END line is whole is a miss — in the END line itself, too', () => {
    for (const body of [BLUE, unit(REVISION)]) {
      const reply = framed(body);
      for (let cut = body.length; cut < reply.length; cut += 1) {
        expect(extractAppChange(reply.slice(0, cut), CURRENT, T), `cut at ${cut}`).toMatchObject(CUT_OFF);
        expect(refusal(reply.slice(0, cut)), `cut at ${cut}`).toMatchObject({ reason: 'no-end-line' });
      }
      expect(extractAppChange(reply, CURRENT, T).kind).not.toBe('miss');
    }
  });

  it('markers indented with their block are read; the block’s lines then go through the same ladder as any edit', () => {
    const indented = framed(BLUE).split('\n').map((line) => `    ${line}`).join('\n');
    expect(parseEditBlocks(indented, T)).toMatchObject({ incomplete: false, edits: [{ oldString: '      <button id="inc" style="color: red">add</button>' }] });
    expect(extractAppChange(indented, CURRENT, T)).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
  });
});

describe('every refusal has words for the model that made it', () => {
  const REASONS: Record<ReplyFaultReason, true> = {
    'no-end-line': true,
    'unclosed-block': true,
    'unclosed-document': true,
    'missing-divider': true,
    'repeated-divider': true,
    'nested-marker': true,
    'stray-marker': true,
    'malformed-marker': true,
    'marker-after-end': true,
    'incomplete-document': true,
    'two-documents': true,
    'blocks-and-document': true,
  };

  it('names the line, spells this turn’s marker lines, names no tool, and says nothing was changed', () => {
    const messages = new Set<string>();
    for (const reason of Object.keys(REASONS) as ReplyFaultReason[]) {
      const message = describeReplyFault({ reason, line: 7 }, T);
      expect(message, reason).toMatch(/\bline 7\b/i);
      expect(message, reason).toContain(T);
      expect(message, reason).toMatch(/Nothing was changed\.$/);
      expect(message, reason).not.toContain(OTHER);
      for (const name of TOOL_NAMES) expect(message, name).not.toContain(name);
      expect(message, reason).not.toContain('oldString');
      messages.add(message);
    }
    expect(messages.size).toBe(12);
  });

  it('every refusal the table names is one of them', () => {
    const steps = ['prose', 'content', 'open-document', 'close-document', 'open-block', 'divide-block', 'close-block', 'end-reply'];
    const named = new Set(Object.values(FRAME_GRAMMAR).flatMap((row) => Object.values(row)).filter((outcome) => !steps.includes(outcome)));
    for (const reason of named) expect(Object.keys(REASONS), reason).toContain(reason);
    // The four that are rules of a reply, not cells: its end, its document's content, its units.
    expect(Object.keys(REASONS).filter((reason) => !named.has(reason as FrameOutcome)).sort()).toEqual(['blocks-and-document', 'incomplete-document', 'no-end-line', 'two-documents']);
  });
});

describe('without a token nothing of the frame is read — a brain that was given none', () => {
  it('edit blocks are never read: framed, unframed, complete or cut', () => {
    const replies = [BLUE, framed(BLUE), block('color: red', 'color: blue', EDIT_BLOCK_MARKERS), `${block('color: red', 'color: blue', EDIT_BLOCK_MARKERS)}\n${search}\nadd`];
    for (const reply of replies) {
      expect(extractAppChange(reply, CURRENT), reply).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppHtml(reply), reply).toBeUndefined();
    }
  });

  it('a whole document is found as before the frame, and lines that look like markers are its text', () => {
    const page = CURRENT.replace('<body>', `<body>\n<pre>\n${M.search}\n${search}\n${divider}\n${replace}\n${M.end}\n</pre>`);
    expect(extractAppChange(fenced(page), CURRENT)).toEqual(document(page));
    expect(extractAppChange(`Sure!\n${page}\nEnjoy.`, CURRENT)).toEqual(document(page));
  });

  it('a document sent in the frame reads the same with the token and without', () => {
    const reply = `${framed(unit(REVISION))}\n`;
    expect(extractAppChange(reply, CURRENT, T)).toEqual(document(REVISION));
    expect(extractAppChange(reply, CURRENT)).toEqual(document(REVISION));
  });
});

describe('renderReplyFrame — the grammar as one turn is taught it (per-turn text, never a cached layer)', () => {
  const forms = ['document', 'blocks', 'either'] as const;
  /** The worked examples a frame shows: each from its opening marker line through the END line after it. */
  function examples(text: string): string[] {
    const lines = text.split('\n');
    const found: string[] = [];
    let from = -1;
    for (const [index, line] of lines.entries()) {
      if (from === -1 && (line === M.search || line === M.documentOpen)) from = index;
      if (from !== -1 && line === M.end) {
        found.push(lines.slice(from, index + 1).join('\n'));
        from = -1;
      }
    }
    return found;
  }

  it('writes this turn’s token on marker lines only, each exactly as the reader reads it', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      const carrying = text.split('\n').filter((line) => line.includes(T));
      for (const line of carrying) expect(Object.values(M), `${form}: ${line}`).toContain(line);
      expect(text, form).not.toContain(OTHER);
      expect(renderReplyFrame(OTHER, form), form).toBe(text.split(T).join(OTHER));
    }
  });

  /** `example` with real code where its placeholder lines stand. */
  const filled = (example: string, ...code: string[]): string => {
    const lines = example.split('\n');
    const markerLines = lines.flatMap((line, index) => (line.endsWith(T) ? [index] : []));
    const out: string[] = [];
    let next = 0;
    for (const [index, line] of lines.entries()) {
      if (markerLines.includes(index)) out.push(line);
      else if (!markerLines.includes(index - 1)) throw new Error(`an example with two lines in one part: ${line}`);
      else out.push(code[next++]!);
    }
    return out.join('\n');
  };

  it('shows one short example per form — and with real code in its placeholder lines, each reads as the unit it shows', () => {
    const blocks = examples(renderReplyFrame(T, 'blocks'));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.split('\n')).toEqual([M.search, expect.any(String), M.divider, expect.any(String), M.replace, M.end]);
    expect(extractAppChange(filled(blocks[0]!, '    let count = 0;', '    let count = 10;'), CURRENT, T)).toMatchObject({ kind: 'edits', html: CURRENT.replace('count = 0', 'count = 10'), count: 1 });

    const page = examples(renderReplyFrame(T, 'document'));
    expect(page).toHaveLength(1);
    expect(page[0]!.split('\n')).toEqual([M.documentOpen, expect.any(String), M.documentClose, M.end]);
    expect(extractAppChange(filled(page[0]!, REVISION), CURRENT, T)).toEqual(document(REVISION));

    // A frame that offers both shows both, each whole.
    const either = examples(renderReplyFrame(T, 'either'));
    expect(either).toEqual([blocks[0], page[0]]);
  });

  it('a model that PARROTS the frame changes nothing: no example, copied as it stands, is a change — the placeholder is never installed', () => {
    // (An independent probe of this slice: with `<!doctype html> … </html>` as its example
    // page, the document example WAS a whole document, and a small model that echoed it before
    // its real answer got the placeholder installed.)
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const current of [CURRENT, undefined]) {
        // The whole frame, each example alone, and an example followed by the real page unframed.
        for (const reply of [text, ...examples(text), ...examples(text).map((example) => `I will answer in the frame:\n\n${example}\n\n${fenced(REVISION)}\n`)]) {
          expect(extractAppChange(reply, current, T).kind, `${form}: ${reply}`).toBe('miss');
          expect(extractAppHtml(reply, T), `${form}: ${reply}`).toBeUndefined();
        }
      }
    }
    // The document example names its own fault: what stands between its DOCUMENT lines is no page.
    const [page] = examples(renderReplyFrame(T, 'document'));
    expect(refusal(page!)).toEqual({ reason: 'incomplete-document', line: 1 });
    expect(refusal(renderReplyFrame(T, 'document'))).toMatchObject({ reason: 'incomplete-document' });
    // The block example reads as one edit whose SEARCH part is in no app: "did not match", by name.
    expect(extractAppChange(renderReplyFrame(T, 'blocks'), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'edits-failed' });
  });

  it('every example ends with the END line, and the text names it "the END line" — never "that last line"', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const example of examples(text)) expect(example.split('\n').at(-1), form).toBe(M.end);
      expect(text.split('\n').filter((line) => line === M.end), form).toHaveLength(form === 'either' ? 2 : 1);
      expect(text, form).toMatch(/the END line/);
      expect(text, form).not.toMatch(/that last line|the last line shown/i);
      // No fence carries the token, and none is asked for around a document.
      expect(text, form).not.toMatch(/```html/);
    }
  });

  it('teaches blocks only where blocks may be sent, and a whole document only where one may', () => {
    expect(renderReplyFrame(T, 'document')).not.toContain(M.search);
    expect(renderReplyFrame(T, 'document')).toContain(M.documentOpen);
    expect(renderReplyFrame(T, 'blocks')).toContain(M.search);
    expect(renderReplyFrame(T, 'blocks')).not.toMatch(/complete (HTML )?document/i);
    expect(renderReplyFrame(T, 'blocks')).not.toContain(M.documentOpen);
    expect(renderReplyFrame(T, 'either')).toContain(M.search);
    expect(renderReplyFrame(T, 'either')).toContain(M.documentOpen);
    expect(renderReplyFrame(T, 'either')).toMatch(/complete (HTML )?document/i);
    expect(renderReplyFrame(T, 'either')).toMatch(/never both/i);
  });

  it('names no tool (ADR-0066) and stays small enough for a per-turn block', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const name of TOOL_NAMES) expect(text, name).not.toContain(name);
      expect(text).not.toContain('oldString');
      expect(new TextEncoder().encode(text).byteLength, form).toBeLessThanOrEqual(1_024);
      expect(text, form).toMatch(/^## Reply frame\n/);
    }
  });
});

describe('WEBLLM_BUILD_SUFFIX — the cached text defers to the frame (ruling 7)', () => {
  it('holds no marker and no token-shaped line: it is the same text on every turn', () => {
    for (const stem of [search, replace, EDIT_BLOCK_MARKERS.documentOpen, EDIT_BLOCK_MARKERS.documentClose, `\n${divider}`, '\nEND ']) expect(WEBLLM_BUILD_SUFFIX, stem).not.toContain(stem);
    expect(readFramedReply(framed(WEBLLM_BUILD_SUFFIX), T)).toEqual({ kind: 'nothing', unframedMarkers: false });
  });

  it('says to answer in the frame the turn’s instructions give, and offers the plain ```html fence only when no frame is given', () => {
    expect(WEBLLM_BUILD_SUFFIX).toMatch(/Reply frame/);
    const sentences = WEBLLM_BUILD_SUFFIX.replace(/\s+/g, ' ').split(/(?<=[.:]) /);
    const fence = sentences.filter((sentence) => sentence.includes('```html'));
    expect(fence).toHaveLength(1);
    expect(fence[0]).toMatch(/no (reply )?frame/i);
    // The frame comes first: the fence is the exception, not the rule.
    expect(WEBLLM_BUILD_SUFFIX.indexOf('Reply frame')).toBeLessThan(WEBLLM_BUILD_SUFFIX.indexOf('```html'));
    expect(WEBLLM_BUILD_SUFFIX).toContain('<!doctype html>');
    expect(WEBLLM_BUILD_SUFFIX).toContain('</html>');
    for (const name of TOOL_NAMES) expect(WEBLLM_BUILD_SUFFIX, name).not.toContain(name);
  });
});

describe('both readers are linear', () => {
  it('1 MB replies — whole, cut, damaged, hostile — are read in tens of milliseconds, with a token and without', () => {
    const line = `  const row${'x'.repeat(80)} = 1;\n`;
    const filler = line.repeat(Math.ceil(1_000_000 / line.length));
    const bigPage = CURRENT.replace('    let count = 0;', `    let count = 0;\n${filler}`);
    const tenThousandBlocks = Array.from({ length: 10_000 }, (_, index) => block(`${line}// ${index}`, `${line}// ${index}!`)).join('\n');
    const tiny = '<!doctype html>\n<html><body></body></html>';
    const rows: [string, string][] = [
      ['a megabyte page in its unit', framed(unit(bigPage))],
      ['…cut before its END line', unit(bigPage)],
      ['…sent the old way, in a fence', framed(fenced(bigPage))],
      ['10,000 blocks', framed(tenThousandBlocks)],
      ['…cut before the END line', tenThousandBlocks],
      ['one 2 MB block', framed(block(filler, filler))],
      // Hostile lines the verifier timed on the first cut's frame path.
      ['a line of a million <', `${'<'.repeat(1_000_000)}\n${M.end}`],
      ['a line of a million >', `${'>'.repeat(1_000_000)}\n${M.end}`],
      ['the token 110,000 times on one line', `${`${T} `.repeat(110_000)}x\n${M.end}`],
      ['the token in the middle of 90,000 lines', `${`${T} x\n`.repeat(90_000)}${M.end}`],
      ['70,000 lines that are almost the END line', `${`${M.end}.\n`.repeat(70_000)}`],
      ['50,000 SEARCH lines', `${`${M.search}\n`.repeat(50_000)}${M.end}`],
      ['50,000 lines that end with the token', `${`x ${T}\n`.repeat(90_000)}${M.end}`],
      ['unframed markers in a REPLACE part', `${M.search}\nx\n${M.divider}\n${`${search}\n${divider}\n${replace}\n`.repeat(25_000)}${M.replace}\n${M.end}`],
      ['unframed markers in prose', `${`${search}\n${divider}\n${replace}\n`.repeat(25_000)}${M.end}`],
      ['doctype lines in prose', `${'<!doctype html>\n'.repeat(62_000)}${M.end}`],
      ['doctype and </html> lines in prose', `${`${tiny}\n`.repeat(24_000)}${M.end}`],
      ['a megabyte of spaces inside a marker', `<<<<<<<${' '.repeat(1_000_000)}SEARCH ${T}\nx\n${M.divider}\ny\n${M.replace}\n${M.end}`],
      ['a megabyte of spaces before the token', `<<<<<<< SEARCH${' '.repeat(1_000_000)}${T}\nx\n${M.divider}\ny\n${M.replace}\n${M.end}`],
      ['a megabyte of spaces after the token', `${M.search}${' '.repeat(1_000_000)}\nx\n${M.divider}\ny\n${M.replace}\n${M.end}`],
      ['a megabyte of spaces, then the token', `${' '.repeat(1_000_000)}${T}\n${M.end}`],
      ['a megabyte line that ends with the token', `${'<<<<<<< SEARCH x'.repeat(62_500)} ${T}\n${M.end}`],
      ['a megabyte of angle-bracket lookalikes', `${'<<<<<<<<<<<< SEARCHING\n'.repeat(44_000)}${'> >>>>>>> '.repeat(10_000)}\n${M.end}`],
      ['a unit that is a megabyte of white space', framed(unit(' \n'.repeat(500_000)))],
      ['a unit whose page ends in a megabyte of white space', framed(unit(`${tiny}${'\n '.repeat(500_000)}`))],
      // The reader that is gone took 15–29 s for 100 KB of this (verify slice 15: `holdsOwnTag`):
      // a fenced page followed ON ITS </html> LINE by phrasing tags.
      ['a fenced page followed on its </html> line by phrasing tags', `\`\`\`html\n${tiny}${'<b>x</b>'.repeat(125_000)}\n\`\`\`\n`],
      // Inputs `main`'s two patterns backtrack on; the reader without a token is their linear equal.
      ['an opening fence and a megabyte of line breaks', `\`\`\`html${'\n'.repeat(1_000_000)}`],
      ['an opening fence and a megabyte of spaces', `\`\`\`html${' '.repeat(1_000_000)}${tiny}\n\`\`\``],
      ['a megabyte of backticks', '`'.repeat(1_000_000)],
      ['a fence that opens 250,000 times', '```\n'.repeat(250_000)],
      ['fences that never open', '``` '.repeat(250_000)],
      ['70,000 doctypes and no closing tag', '<!doctype html '.repeat(70_000)],
      ['a doctype and 140,000 closing tags that never close', `<!doctype html>${'</html '.repeat(140_000)}`],
      ['a doctype and a closing tag that is a megabyte of white space', `<!doctype html></html${' '.repeat(1_000_000)}`],
      ['36,000 whole documents', `${tiny}\n`.repeat(24_000)],
      ['a doctype and 140,000 closing tags', `<!doctype html>${'</html>'.repeat(140_000)}`],
      ['a page that is a flood of <title', fenced(`<!doctype html>\n<html><body>${'<title'.repeat(160_000)}></body></html>`)],
      // 1.8 s a reading before `titleOf` stopped rescanning to the same far `>` (an independent probe of this slice).
      ['a page of 150,000 <title tags that share one >', `<!doctype html>${'<title '.repeat(150_000)}><b></html>`],
      ['…sent in its unit', framed(unit(`<!doctype html>${'<title '.repeat(150_000)}><b></html>`))],
      ['a page of <title lines that share one >, then a long text', `<!doctype html>${'<title\n'.repeat(70_000)}>${'x'.repeat(500_000)}<b></html>`],
      ['a page of <title> with no text', fenced(`<!doctype html>\n<html>${'<title></title>'.repeat(66_000)}</html>`)],
      ['code spans around doctypes', `${'`a` <!doctype html> '.repeat(50_000)}\n`],
      ['a quote 480,000 deep', `> ${'> '.repeat(480_000)}x\n${M.end}`],
    ];
    const slow: string[] = [];
    for (const [name, reply] of rows) {
      expect(reply.length, name).toBeGreaterThan(900_000);
      const started = performance.now();
      readFramedReply(reply, T);
      extractAppChange(reply, CURRENT, T);
      extractAppHtml(reply, T);
      extractAppChange(reply, CURRENT);
      extractAppHtml(reply);
      const took = performance.now() - started;
      // Five readings of a megabyte. A reader that re-scans takes many seconds for one.
      if (took > 1_500) slow.push(`${name}: ${Math.round(took)} ms`);
    }
    expect(slow).toEqual([]);
  });
});
