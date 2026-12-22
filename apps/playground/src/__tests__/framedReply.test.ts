// framedReply.test.ts — TASK-20261221-proven-updates AC7 (row 15): a tool-free reply is FRAMED,
// and the frame is a TOTAL grammar read by one small state machine over lines.
//
// The host gives each turn a random token that does not occur in the app's code. A line that
// ENDS with it is a marker line — one of five, each on a line of its own — and the reply ends
// with the END line, which carries the token and then the NUMBER of units the reply sent:
//
//     <<<<<<< DOCUMENT <token>  …  >>>>>>> DOCUMENT <token>            a whole document
//     <<<<<<< SEARCH <token>  …  ======= <token>  …  >>>>>>> REPLACE <token>     an edit block
//     END <token> <n>                                                   once, last
//
// Five states (outside · document · search · replace · ended) and eight kinds of line; every
// pair has exactly ONE outcome — text, a step, or a NAMED refusal — and this file enumerates
// the table. On top of it, the rules of a reply: a kind of unit the turn takes, one kind of
// unit, one document, a document that is whole and one page, an END line that is last and
// whose number is the number of units read. A line that is none of these is text, whatever it
// looks like; under a token nothing unframed is read.
//
// The first groups are the probes of slice 15's first verification — its two must-fixes and
// its notes — then the three must-fix probes of slice 2's third verification, each in the
// frame as it is now. The count, and the class of loss it catches: replyCount.test.ts.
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
  REPLY_FAULT_REASONS,
  describeReplyFault,
  frameMarkers,
  parseEditBlocks,
  readFramedReply,
  type FrameLineKind,
  type FrameOutcome,
  type FrameState,
  type ReplyFault,
  type ReplyFaultReason,
} from '../agent/edits.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange, extractAppHtml, renderReplyFrame, WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';

import { endLine, seeded, tokenFor, unitsClosed } from './frameTokens.js';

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
/** This turn's END line for a reply that sent `units` units. */
const END = (units: number): string => endLine(T, units);
/** An END line with no number — what the grammar wrote before the END line carried a count. */
const UNCOUNTED = `END ${T}`;
/** The marker stems: what the old, unframed grammar wrote — and what an app's own code may hold. */
const { search, divider, replace } = EDIT_BLOCK_MARKERS;

type BlockMarkers = Pick<typeof M, 'search' | 'divider' | 'replace'>;
type UnitMarkers = Pick<typeof M, 'documentOpen' | 'documentClose'>;
const block = (old: string, next: string, markers: BlockMarkers = M): string => [markers.search, old, markers.divider, next, markers.replace].join('\n');
/** `html` as a document unit: between this turn's two DOCUMENT lines. */
const unit = (html: string, markers: UnitMarkers = M): string => [markers.documentOpen, html, markers.documentClose].join('\n');
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;
/**
 * The parts, then the END line of a model that counts exactly what it framed: one unit per
 * closing line of the turn. (Where the number itself is under test, `ended` writes it out.)
 */
const framed = (...parts: string[]): string => `${parts.join('\n')}\n${END(unitsClosed(parts.join('\n'), M))}`;
/** The parts, then an END line that says `units`. */
const ended = (units: number, ...parts: string[]): string => [...parts, END(units)].join('\n');
const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';
const document = (html: string): unknown => ({ kind: 'document', html, title: titleOf(html) });
/** The 1-based number of the first line of `text` that is exactly `line`. */
const lineOf = (text: string, line: string): number => text.split('\n').indexOf(line) + 1;
/** The named refusal a reply is given, with its line — or the kind it was read as. */
function refusal(reply: string): unknown {
  const read = readFramedReply(reply, T, 'either');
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
  const change = extractAppChange(reply, current, T, 'either');
  expect(change, reply).toMatchObject(CUT_OFF);
  expect(extractAppHtml(reply, T, 'either'), reply).toBeUndefined();
  expect(parseEditBlocks(reply, T, 'either'), reply).toMatchObject({ edits: [], incomplete: true });
  if (change.kind !== 'miss') return;
  expect(change.message, reply).toMatch(/Nothing was changed\.$/);
  for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
  expect(change.message, reply).not.toContain('oldString');
}

describe('verify slice 15, must-fix 1 — two documents in one framed reply are never joined into a page nobody sent', () => {
  /** The verifier's reply and its two variants: a draft in the first cut's token-carrying fence, then a revision fenced as the cached suffix taught. */
  const VERBATIM = [
    [OLD_OPEN, DRAFT, '```', 'Actually, better:', '```html', REVISION, '```'],
    [OLD_OPEN, DRAFT, '```', 'Actually, better:', REVISION],
    [OLD_OPEN, DRAFT, 'Actually, better:', '```html', REVISION, '```'],
  ];

  it('the verbatim replies install nothing: the fence that carried the token is no marker line of this grammar, so no unit is read — whatever their END line says', () => {
    for (const lines of VERBATIM) {
      // As probed, under the END line of that cut: no number.
      const verbatim = [...lines, UNCOUNTED].join('\n');
      expect(refusal(verbatim), verbatim).toEqual({ reason: 'no-count', line: verbatim.split('\n').length });
      expectRefused(verbatim);
      // Under this grammar's END line — one page was meant, or two: none was framed.
      for (const said of [1, 2]) {
        const reply = ended(said, ...lines);
        expect(refusal(reply), reply).toEqual({ reason: 'count-mismatch', line: reply.split('\n').length, declared: said, found: 0 });
        expectRefused(reply);
      }
    }
  });

  it('the same replies in the frame as it is: the framed unit is the change, byte for byte — the unframed page beside it is prose (ruling 5), and counted as a second unit it is a mismatch', () => {
    for (const revision of [fenced(REVISION), REVISION]) {
      const reply = framed(unit(DRAFT), 'Actually, better:', revision);
      expect(extractAppChange(reply, CURRENT, T, 'either'), revision).toEqual(document(DRAFT));
      expect(extractAppHtml(reply, T, 'either')?.html, revision).toBe(DRAFT);
      const counted = ended(2, unit(DRAFT), 'Actually, better:', revision);
      expect(refusal(counted), revision).toMatchObject({ reason: 'count-mismatch', declared: 2, found: 1 });
      expectRefused(counted);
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
      expect(extractAppChange(reply, CURRENT, T, 'either'), reply).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
      expect(extractAppHtml(reply, T, 'either'), reply).toBeUndefined();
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
      const change = extractAppChange(reply, CURRENT, T, 'either');
      if (change.kind === 'miss') expect(change.message).toMatch(/both edit blocks and a whole HTML document/);
    }
  });

  it('a block whose BODY is a whole document is a block: bodies are text', () => {
    const reply = framed(block(CURRENT, REVISION));
    expect(extractAppChange(reply, CURRENT, T, 'either')).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
    expect(extractAppHtml(reply, T, 'either')).toBeUndefined();
  });
});

describe('verify slice 15, the notes — a page fenced the old way, an echoed marker line, an END line after every block', () => {
  /** The probe's pages: read as HTML, the first answered its 42-byte example and the second was cut at its inner </html>. */
  const TWO_EXAMPLES =
    '<!doctype html>\n<html><body>\n<script>\nconst prompt = `Data first:\n```json\n{}\n```\nThen the page:\n```html\n<!doctype html>\n<html><body>Hello</body></html>\n```\n`;\n</script>\n</body></html>';
  const SAMPLE_IN_PRE = '<!doctype html>\n<html><body>\n<pre>\n```html\n<html>\n<body>Hello</body>\n</html>\n```\n</pre>\n<script>start()</script>\n</body></html>';
  /** The first page with its second example's doctype in the MIDDLE of a line: the page a unit can carry (ruling 10). */
  const TWO_EXAMPLES_INLINE = TWO_EXAMPLES.replace('```html\n<!doctype html>', '```html\n<!-- a page --><!doctype html>');

  it('a page fenced the old way is not read at all — "did not use this turn’s frame", or a count that nothing answers — and nothing is installed', () => {
    for (const page of [TWO_EXAMPLES, SAMPLE_IN_PRE, REVISION]) {
      for (const text of [fenced(page), page, `Here you go:\n${fenced(page)}\nEnjoy.`]) {
        // With no END line, or one that says what was framed — nothing…
        for (const reply of [text, ended(0, text)]) {
          expect(extractAppChange(reply, CURRENT, T, 'either'), reply).toMatchObject(UNFRAMED);
          expect(extractAppHtml(reply, T, 'either'), reply).toBeUndefined();
          expect(readFramedReply(reply, T, 'either'), reply).toEqual({ kind: 'nothing', unframedMarkers: false });
        }
        // …and with one that says a page was sent: one was counted, none could be read.
        expect(refusal(ended(1, text)), text).toMatchObject({ reason: 'count-mismatch', declared: 1, found: 0 });
        expectRefused(ended(1, text));
      }
    }
    // In the frame a page is exact: nothing inside a unit is interpreted…
    for (const page of [TWO_EXAMPLES_INLINE, SAMPLE_IN_PRE, REVISION]) expect(extractAppChange(framed(unit(page)), CURRENT, T, 'either'), page).toEqual(document(page));
    // …and it is ONE page: the template's second example starts a line with its doctype, and
    // the unit is refused there by name (ruling 10) — never the 42-byte example, never the page cut.
    const reply = framed(unit(TWO_EXAMPLES));
    expect(refusal(reply)).toEqual({ reason: 'second-document', line: TWO_EXAMPLES.split('\n').lastIndexOf('<!doctype html>') + 2 });
    expectRefused(reply);
  });

  it('a page that echoes this turn’s own marker lines — a help panel that copied the frame — is refused, never split', () => {
    const help = (lines: string[]): string => REVISION.replace('  </script>', `    const help = \`\n${lines.join('\n')}\n\`;\n  </script>`);

    // The whole frame copied, opener first: a unit cannot open inside a unit.
    const copied = help([M.documentOpen, '<!doctype html>', '<html><body>SAMPLE</body></html>', M.documentClose, END(1)]);
    expect(refusal(ended(1, unit(copied)))).toEqual({ reason: 'nested-marker', line: lineOf(copied, M.documentOpen) + 1 });
    // An END line after an inner </html>: it does not end the page there — with its number or without.
    const endedInside = help(['<html><body>SAMPLE</body></html>', END(1)]);
    expect(refusal(ended(1, unit(endedInside)))).toEqual({ reason: 'unclosed-document', line: 1 });
    const uncounted = help(['<html><body>SAMPLE</body></html>', UNCOUNTED]);
    expect(refusal(ended(1, unit(uncounted)))).toEqual({ reason: 'no-count', line: lineOf(uncounted, UNCOUNTED) + 1 });
    // A block of this turn inside the page.
    const blocks = help([M.search, 'old', M.divider, 'new', M.replace]);
    expect(refusal(ended(1, unit(blocks)))).toEqual({ reason: 'nested-marker', line: lineOf(blocks, M.search) + 1 });
    // The closing line alone: the unit ends there, and the page's real closing line then closes nothing.
    const closed = help(['<html><body>SAMPLE</body></html>', M.documentClose]);
    expect(refusal(ended(1, unit(closed)))).toEqual({ reason: 'stray-marker', line: closed.split('\n').length + 2 });
    // …and when the echoed sample opens with a doctype line of its own, that line is refused first: one page per unit.
    const sampled = help(['<!doctype html>', '<html><body>SAMPLE</body></html>', M.documentClose]);
    expect(refusal(ended(1, unit(sampled)))).toEqual({ reason: 'second-document', line: sampled.split('\n').lastIndexOf('<!doctype html>') + 2 });
    for (const page of [copied, endedInside, uncounted, blocks, closed, sampled]) expectRefused(ended(1, unit(page)));

    // The verbatim probe: the same echo in the first cut's fence — whose opening line is no
    // marker line now, so the echoed END line stands outside any unit and counts one that was never read.
    const echoed = help([OLD_OPEN, '<!doctype html>', '<html><body>SAMPLE</body></html>', '```', END(1)]);
    const probe = [OLD_OPEN, echoed, '```', END(1)].join('\n');
    expect(refusal(probe)).toEqual({ reason: 'count-mismatch', line: lineOf(echoed, END(1)) + 1, declared: 1, found: 0 });
    expectRefused(probe);
  });

  it('the token in the MIDDLE of a line is the page’s text, and so is a line that merely ends with it — only the marker lines and the END line are structure', () => {
    const mentions = REVISION.replace('<body>', `<body>\n<p>Token ${T} is shown here.</p>\n<p>${END(1)}</p>\n<!-- sent under\n${T}\n-->`);
    expect(extractAppChange(framed(unit(mentions)), CURRENT, T, 'either')).toEqual(document(mentions));
    // …and in a block's parts, and in the prose around units.
    const reply = framed(`About ${T}: one edit.`, block(`// ${T} was here`, `// ${T} is here now\n// see ${T}`), `That was ${END(1)}, almost.`, `The token was ${T}`);
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [{ oldString: `// ${T} was here`, newString: `// ${T} is here now\n// see ${T}` }], incomplete: false });
  });

  it('an END line after every block is refused — never the first block alone', () => {
    const reply = [BLUE, END(1), TEN, END(1)].join('\n');
    expect(refusal(reply)).toEqual({ reason: 'marker-after-end', line: 7 });
    expectRefused(reply);
    // …with a running count, and with the total written each time.
    expect(refusal([BLUE, END(1), TEN, END(2)].join('\n'))).toEqual({ reason: 'marker-after-end', line: 7 });
    expect(refusal([BLUE, END(2), TEN, END(2)].join('\n'))).toEqual({ reason: 'count-mismatch', line: 6, declared: 2, found: 1 });
    expectRefused([BLUE, END(2), TEN, END(2)].join('\n'));
    // …and the same for a document sent twice, and for a second END line alone.
    expect(refusal([unit(REVISION), END(1), unit(REVISION), END(1)].join('\n'))).toEqual({ reason: 'marker-after-end', line: REVISION.split('\n').length + 4 });
    expect(refusal([BLUE, END(1), 'Thanks!', END(1)].join('\n'))).toEqual({ reason: 'marker-after-end', line: 8 });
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

  it('the verbatim reply installs nothing — its markers carry no token, so they are not markers: no change without a token, "did not use this turn’s frame" with one, a mismatch when an END line counts it', () => {
    expect(extractAppChange(VERBATIM, NOTES)).toMatchObject({ kind: 'miss', reason: 'none' });
    for (const reply of [VERBATIM, ended(0, VERBATIM)]) {
      expect(extractAppChange(reply, NOTES, T, 'either'), reply).toMatchObject(UNFRAMED);
      expect(readFramedReply(reply, T, 'either'), reply).toEqual({ kind: 'nothing', unframedMarkers: true });
      expect(parseEditBlocks(reply, T, 'either'), reply).toEqual({ edits: [], incomplete: false });
    }
    expect(refusal(ended(1, VERBATIM))).toEqual({ reason: 'count-mismatch', line: 8, declared: 1, found: 0 });
    expectRefused(ended(1, VERBATIM), NOTES);
  });

  it('the same change, framed, is the change the model sent: the heading renamed, its underline kept', () => {
    const reply = [M.search, 'My Notes', divider, M.divider, 'Journal', divider, M.replace, END(1)].join('\n');
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [{ oldString: 'My Notes\n=======', newString: 'Journal\n=======' }], incomplete: false });
    const change = extractAppChange(reply, NOTES, T, 'either');
    expect(change).toEqual({ kind: 'edits', html: NOTES.replace('My Notes', 'Journal'), title: 'Notes', count: 1 });
    if (change.kind === 'edits') expect(change.html.split(divider)).toHaveLength(NOTES.split(divider).length);
  });

  it('a `=======` line without the token is text wherever it stands: a SEARCH part, a REPLACE part, the prose beside blocks', () => {
    const reply = ['Changes', divider, '', M.search, 'My Notes', divider, M.divider, divider, 'Journal', divider, divider, M.replace, divider, END(1)].join('\n');
    expect(parseEditBlocks(reply, T, 'either')).toEqual({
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
    // Under a token it is unframed text: not read, and the block it shows is still no edit —
    // with no END line, with one that counts nothing, and with one that counts the page.
    for (const text of [reply, ended(0, reply)]) {
      expect(extractAppChange(text, tutor('v1'), T, 'either'), text).toMatchObject(UNFRAMED);
      expect(parseEditBlocks(text, T, 'either'), text).toEqual({ edits: [], incomplete: false });
    }
    expect(extractAppChange(ended(1, reply), tutor('v1'), T, 'either')).toMatchObject({ ...CUT_OFF, fault: { reason: 'count-mismatch', declared: 1, found: 0 } });
    expect(parseEditBlocks(ended(1, reply), T, 'either')).toMatchObject({ edits: [], incomplete: true });
  });

  it('in the frame it is that document, byte for byte — and so is a page that shows the FRAMED grammar under another turn’s token, end line and all', () => {
    expect(extractAppChange(framed(unit(tutor('v2'))), tutor('v1'), T, 'either')).toEqual(document(tutor('v2')));
    const stale = frameMarkers(OTHER);
    const page = (version: string): string => tutor(version, stale).replace('</pre>', `${stale.documentOpen}\n${stale.documentClose}\n${endLine(OTHER, 1)}\n</pre>`);
    expect(extractAppChange(framed(unit(page('v2'))), page('v1'), T, 'either')).toEqual(document(page('v2')));
    // Its own END line is another turn's: this reply is not complete without this turn's.
    expect(extractAppChange(unit(page('v2')), page('v1'), T, 'either')).toMatchObject(CUT_OFF);
  });

  it('edit blocks against such an app copy its marker lines as text', () => {
    const reply = [M.search, search, 'old line', divider, M.divider, search, 'older line', divider, M.replace, END(1)].join('\n');
    expect(extractAppChange(reply, tutor('v1'), T, 'either')).toEqual({ kind: 'edits', html: tutor('v1').replace('old line', 'older line'), title: 'Tutor', count: 1 });
    // …the whole example, closing marker included, and the page's own version line.
    const whole = [
      block([search, 'old line', divider, 'new line', replace].join('\n'), [search, 'before', divider, 'after', replace].join('\n')),
      block('<p>Tutor v1</p>', '<p>Tutor v2</p>'),
      END(2),
    ].join('\n');
    expect(extractAppChange(whole, tutor('v1'), T, 'either')).toEqual({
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
        expect(extractAppChange(reply, CURRENT, T, 'either'), JSON.stringify(tail)).toMatchObject(UNFRAMED);
        expect(extractAppHtml(reply, T, 'either'), JSON.stringify(tail)).toBeUndefined();
      }
    }
  });

  it('…and in the frame the same cut is "not a complete change": a framed draft, then whatever the revision got to', () => {
    for (const tail of ['', '\n', '\nBetter:\n', '\nBetter:\n```html\n', `\nBetter:\n${M.documentOpen}`, `\nBetter:\n${M.documentOpen}\n<!doctype html>`]) {
      const reply = `${unit(DRAFT)}${tail}`;
      expect(extractAppChange(reply, CURRENT, T, 'either'), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(reply, T, 'either'), JSON.stringify(tail)).toBeUndefined();
    }
  });
});

describe('the cuts no reader of text could see are named misses under a frame (slice 2’s third verification, residual)', () => {
  it('a cut BETWEEN two edit blocks: the first block alone is never the change', () => {
    const whole = [BLUE, '', 'then the counter:', '', TEN, END(2)].join('\n');
    expect(extractAppChange(whole, CURRENT, T, 'either')).toMatchObject({ kind: 'edits', count: 2 });
    for (const tail of ['', '\n', '\n\nthen the counter:\n', '\n```', '\n```\n', '\n\nDone.']) {
      const cut = `${BLUE}${tail}`;
      expect(extractAppChange(cut, CURRENT, T, 'either'), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(parseEditBlocks(cut, T, 'either'), JSON.stringify(tail)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
    }
  });

  it('a cut AFTER a whole document, before its END line: the page so far is never the change', () => {
    expect(extractAppChange(framed(unit(REVISION)), CURRENT, T, 'either')).toEqual(document(REVISION));
    for (const tail of ['', '\n', '\nEnjoy!', '\nEND', `\nEND ${T.slice(0, -1)}`, `\n${endLine(OTHER, 1)}`, `\nEND ${OTHER}`]) {
      const cut = `${unit(REVISION)}${tail}`;
      expect(refusal(cut), JSON.stringify(tail)).toMatchObject({ reason: 'no-end-line' });
      expect(extractAppChange(cut, CURRENT, T, 'either'), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T, 'either'), JSON.stringify(tail)).toBeUndefined();
    }
    // Cut right after the END line's token, before its number: an END line without one.
    for (const tail of [`\n${UNCOUNTED}`, `\n${UNCOUNTED} `]) {
      const cut = `${unit(REVISION)}${tail}`;
      expect(refusal(cut), JSON.stringify(tail)).toMatchObject({ reason: 'no-count' });
      expect(extractAppChange(cut, CURRENT, T, 'either'), JSON.stringify(tail)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T, 'either'), JSON.stringify(tail)).toBeUndefined();
    }
  });

  it('a cut exactly AT an inner </html> of a page: the page so far is never the change', () => {
    const pages = [CURRENT.replace('<body>', '<body>\n<pre><html><body></body></html></pre>'), CURRENT.replace('<body>', '<body>\n<p>Thanks!</html>\n</p>')];
    for (const page of pages) {
      const inner = page.indexOf('</html>') + '</html>'.length;
      expect(inner).toBeLessThan(page.length);
      const cut = `${M.documentOpen}\n${page.slice(0, inner)}`;
      expect(extractAppChange(cut, CURRENT, T, 'either'), cut.slice(-24)).toMatchObject(CUT_OFF);
      expect(extractAppHtml(cut, T, 'either'), cut.slice(-24)).toBeUndefined();
      expect(extractAppChange(framed(unit(page)), CURRENT, T, 'either'), page).toEqual(document(page));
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
      'uncounted-end': 'no-count',
    },
    document: {
      text: 'content',
      'document-open': 'nested-marker',
      'document-close': 'close-document',
      search: 'nested-marker',
      divider: 'stray-marker',
      replace: 'stray-marker',
      end: 'unclosed-document',
      'uncounted-end': 'no-count',
    },
    search: {
      text: 'content',
      'document-open': 'nested-marker',
      'document-close': 'stray-marker',
      search: 'nested-marker',
      divider: 'divide-block',
      replace: 'missing-divider',
      end: 'unclosed-block',
      'uncounted-end': 'no-count',
    },
    replace: {
      text: 'content',
      'document-open': 'nested-marker',
      'document-close': 'stray-marker',
      search: 'nested-marker',
      divider: 'repeated-divider',
      replace: 'close-block',
      end: 'unclosed-block',
      'uncounted-end': 'no-count',
    },
    ended: {
      text: 'prose',
      'document-open': 'marker-after-end',
      'document-close': 'marker-after-end',
      search: 'marker-after-end',
      divider: 'marker-after-end',
      replace: 'marker-after-end',
      end: 'marker-after-end',
      'uncounted-end': 'no-count',
    },
  };
  const STATES = Object.keys(TABLE) as FrameState[];
  const KINDS = Object.keys(TABLE.outside) as FrameLineKind[];

  /** One line of each kind. The END line says 1: one unit is what a reply of these cells sends. */
  const LINES: Record<FrameLineKind, string> = {
    text: 'plain text',
    'document-open': M.documentOpen,
    'document-close': M.documentClose,
    search: M.search,
    divider: M.divider,
    replace: M.replace,
    end: END(1),
    'uncounted-end': UNCOUNTED,
  };
  /** Lines that bring a reply into each state; a unit that is open there opened on line 1. */
  const REACH: Record<FrameState, string[]> = {
    outside: ['Some prose.'],
    document: [M.documentOpen, '<!doctype html>', '<html><body></body></html>'],
    search: [M.search, 'old'],
    replace: [M.search, 'old', M.divider, 'new'],
    ended: [M.search, 'old', M.divider, 'new', M.replace, END(1)],
  };
  const OLD_NEW = { oldString: 'old', newString: 'new' };
  const read = (lines: readonly string[]): unknown => readFramedReply(lines.join('\n'), T, 'either');

  it('the reader’s own table is this one — 5 states × 8 kinds, no cell missing', () => {
    expect(FRAME_GRAMMAR).toEqual(TABLE);
    expect(STATES).toEqual(['outside', 'document', 'search', 'replace', 'ended']);
    expect(KINDS).toEqual(['text', 'document-open', 'document-close', 'search', 'divider', 'replace', 'end', 'uncounted-end']);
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
            if (state === 'outside') expect(then(END(0))).toEqual({ kind: 'nothing', unframedMarkers: false });
            else expect(then()).toEqual(read(before));
            expect(then('more prose')).not.toMatchObject({ kind: 'refused', fault: { line: before.length + 1 } });
            break;
          case 'content':
            // The line is the open unit's text, byte for byte.
            if (state === 'document') {
              expect(then('</html>', M.documentClose, END(1))).toEqual({ kind: 'document', html: [...before.slice(1), line, '</html>'].join('\n') });
            } else if (state === 'search') {
              expect(then(M.divider, 'new', M.replace, END(1))).toEqual({ kind: 'edits', edits: [{ oldString: `old\n${line}`, newString: 'new' }] });
            } else {
              expect(then(M.replace, END(1))).toEqual({ kind: 'edits', edits: [{ oldString: 'old', newString: `new\n${line}` }] });
            }
            break;
          case 'open-document':
            expect(then('<!doctype html><html></html>', M.documentClose, END(1))).toEqual({ kind: 'document', html: '<!doctype html><html></html>' });
            break;
          case 'close-document':
            expect(then(END(1))).toEqual({ kind: 'document', html: before.slice(1).join('\n') });
            break;
          case 'open-block':
            expect(then('a', M.divider, 'b', M.replace, END(1))).toEqual({ kind: 'edits', edits: [{ oldString: 'a', newString: 'b' }] });
            break;
          case 'divide-block':
            expect(then('new', M.replace, END(1))).toEqual({ kind: 'edits', edits: [OLD_NEW] });
            break;
          case 'close-block':
            expect(then(END(1))).toEqual({ kind: 'edits', edits: [OLD_NEW] });
            break;
          case 'end-reply':
            // The line ends the reply — and its number is read against the units before it:
            // none here, so the line that says 1 is a mismatch and the one that says 0 ends a reply that holds no change.
            expect(then()).toEqual({ kind: 'refused', fault: { reason: 'count-mismatch', line: before.length + 1, declared: 1, found: 0 } });
            expect(read([...before, END(0)])).toEqual({ kind: 'nothing', unframedMarkers: false });
            expect(read([...before, END(0), 'more prose'])).toEqual({ kind: 'nothing', unframedMarkers: false });
            expect(read([...before, END(0), M.search])).toEqual({ kind: 'refused', fault: { reason: 'marker-after-end', line: before.length + 2 } });
            break;
          default: {
            // A named refusal, on the line that shows it — the unit's opening line when the END
            // line came inside it. Whatever follows, the reply stays refused.
            const fault = { reason: outcome, line: outcome === 'unclosed-block' || outcome === 'unclosed-document' ? 1 : before.length + 1 };
            expect(then()).toEqual({ kind: 'refused', fault });
            expect(then('</html>', M.documentClose, M.divider, 'new', M.replace, END(1))).toEqual({ kind: 'refused', fault });
          }
        }
      });
    }
  }

  it('outside AFTER a unit, the same row holds — and the rules of a reply are applied where a unit opens and where the reply ends', () => {
    const afterDocument = [M.documentOpen, '<!doctype html><html></html>', M.documentClose];
    const afterBlocks = [M.search, 'old', M.divider, 'new', M.replace];
    const page = { kind: 'document', html: '<!doctype html><html></html>' };
    const edits = { kind: 'edits', edits: [OLD_NEW] };
    for (const [before, meant] of [[afterDocument, page], [afterBlocks, edits]] as const) {
      const at = before.length + 1;
      expect(read([...before, LINES.text, END(1)])).toEqual(meant);
      expect(read([...before, END(1)])).toEqual(meant);
      for (const kind of ['document-close', 'divider', 'replace'] as const) {
        expect(read([...before, LINES[kind], END(1)]), kind).toEqual({ kind: 'refused', fault: { reason: 'stray-marker', line: at } });
      }
      expect(read([...before, UNCOUNTED])).toEqual({ kind: 'refused', fault: { reason: 'no-count', line: at } });
      // A line that ends with the token and is no marker line is text here as everywhere: no kind of line refuses for what it looks like.
      expect(read([...before, `<<<<<<< search ${T}`, END(1)])).toEqual(meant);
      // The END line's number is the number of units before it: one.
      for (const said of [0, 2, 11]) expect(read([...before, END(said)]), `${said}`).toEqual({ kind: 'refused', fault: { reason: 'count-mismatch', line: at, declared: said, found: 1 } });
      // No END line after a unit: not a complete change.
      expect(read(before)).toEqual({ kind: 'refused', fault: { reason: 'no-end-line', line: before.length } });
    }
    // One document; one kind of unit; any number of blocks.
    expect(read([...afterDocument, ...afterDocument, END(2)])).toEqual({ kind: 'refused', fault: { reason: 'two-documents', line: 4 } });
    expect(read([...afterDocument, ...afterBlocks, END(2)])).toEqual({ kind: 'refused', fault: { reason: 'blocks-and-document', line: 4 } });
    expect(read([...afterBlocks, ...afterDocument, END(2)])).toEqual({ kind: 'refused', fault: { reason: 'blocks-and-document', line: 6 } });
    expect(read([...afterBlocks, ...afterBlocks, END(2)])).toEqual({ kind: 'edits', edits: [OLD_NEW, OLD_NEW] });
  });

  it('EVERY sequence of up to 5 lines — the five marker lines, END lines that say 0 and 1, one with no number, a line that merely ends with the token, text, a one-line page — reads as the grammar says', () => {
    // The reference knows only the grammar and nothing of the reader or its table:
    //   reply    := (text | unit)* [END text*]        — exactly one kind of unit, at most one document,
    //                                                    and END's number = the number of units
    //   block    := SEARCH text* DIVIDER text* REPLACE
    //   document := OPEN text* CLOSE                  — its text: a doctype first, </html> last, ONE doctype line
    // An END line without its number refuses the reply wherever it stands. A reply with no unit
    // and no END line (or one that says 0) holds nothing; one with a unit and no END line, a
    // marker line out of place or after END, or a count that is off is refused. 177,156 replies.
    const PAGE = '<!doctype html><html></html>';
    const SPELL = { O: M.documentOpen, C: M.documentClose, S: M.search, D: M.divider, R: M.replace, e: END(0), E: END(1), U: UNCOUNTED, g: `=======${T}`, t: 'x', p: PAGE } as const;
    type Kind = keyof typeof SPELL;
    const ALL = Object.keys(SPELL) as Kind[];
    const isText = (kind: Kind | undefined): boolean => kind === 't' || kind === 'p' || kind === 'g';
    const isEnd = (kind: Kind): boolean => kind === 'e' || kind === 'E';
    type Reading = 'refused' | 'nothing' | { html: string } | { edits: { oldString: string; newString: string }[] };

    function expected(kinds: readonly Kind[]): Reading {
      if (kinds.includes('U')) return 'refused';
      const end = kinds.findIndex(isEnd);
      const body = end === -1 ? kinds : kinds.slice(0, end);
      if (end !== -1 && !kinds.slice(end + 1).every(isText)) return 'refused';
      const pages: string[] = [];
      const edits: { oldString: string; newString: string }[] = [];
      const textOf = (from: number, to: number): string => body.slice(from, to).map((line) => SPELL[line]).join('\n');
      let at = 0;
      while (at < body.length) {
        const kind = body[at];
        at += 1;
        if (isText(kind)) continue;
        if (kind === 'S') {
          const old = at;
          while (isText(body[at])) at += 1;
          if (body[at] !== 'D') return 'refused';
          const divide = at;
          at += 1;
          while (isText(body[at])) at += 1;
          if (body[at] !== 'R') return 'refused';
          edits.push({ oldString: textOf(old, divide), newString: textOf(divide + 1, at) });
        } else if (kind === 'O') {
          const from = at;
          while (isText(body[at])) at += 1;
          if (body[at] !== 'C') return 'refused';
          const content = body.slice(from, at);
          // A doctype first, </html> last, and one line that begins with a doctype: the page, alone.
          if (content.length !== 1 || content[0] !== 'p') return 'refused';
          pages.push(textOf(from, at));
        } else {
          return 'refused';
        }
        at += 1;
      }
      if (pages.length > 1 || (pages.length === 1 && edits.length > 0)) return 'refused';
      const units = pages.length + edits.length;
      if (end === -1) return units === 0 ? 'nothing' : 'refused';
      if ((kinds[end] === 'e' ? 0 : 1) !== units) return 'refused';
      if (units === 0) return 'nothing';
      return pages.length === 1 ? { html: pages[0]! } : { edits };
    }

    let checked = 0;
    const wrong: string[] = [];
    for (let length = 0; length <= 5; length += 1) {
      for (let code = 0; code < ALL.length ** length; code += 1) {
        const kinds = Array.from({ length }, (_, index) => ALL[Math.floor(code / ALL.length ** index) % ALL.length]!);
        const got = readFramedReply(kinds.map((kind) => SPELL[kind]).join('\n'), T, 'either');
        const want = expected(kinds);
        const sound =
          want === 'refused'
            ? got.kind === 'refused' && got.fault.line >= 1 && got.fault.line <= Math.max(1, length)
            : want === 'nothing'
              ? got.kind === 'nothing'
              : 'html' in want
                ? got.kind === 'document' && got.html === want.html
                : got.kind === 'edits' && JSON.stringify(got.edits) === JSON.stringify(want.edits);
        if (!sound) wrong.push(kinds.join(''));
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBe(177_156);
  });
});

describe('the reader agrees with a second reading of the grammar, written another way', () => {
  // The reader looks at where a line ENDS, strips the token and matches a stem. This reference
  // matches each WHOLE line against one pattern per marker with the token written into it,
  // then walks the kinds with a recogniser that knows the grammar and nothing of the table —
  // and nothing of the reader's diagnostics, which must change no reading.
  const tokenIn = (stem: string, tail = ''): RegExp => new RegExp(`^[ \\t]*${stem}[ \\t]+${T}${tail}[ \\t]*\\r?$`);
  const PATTERNS: [string, RegExp][] = [
    ['O', tokenIn('<{5,9}[ \\t]*DOCUMENT')],
    ['C', tokenIn('>{5,9}[ \\t]*DOCUMENT')],
    ['S', tokenIn('<{5,9}[ \\t]*SEARCH')],
    ['D', tokenIn('={5,9}')],
    ['R', tokenIn('>{5,9}[ \\t]*REPLACE')],
    ['U', tokenIn('END')],
    ['E', tokenIn('END', '[ \\t]+[0-9]+')],
  ];
  const END_NUMBER = /([0-9]+)[ \t]*\r?$/;
  const kindOf = (line: string): string => PATTERNS.find(([, pattern]) => pattern.test(line))?.[0] ?? 't';

  type Reading = 'refused' | 'nothing' | { html: string } | { edits: { oldString: string; newString: string }[] };
  function reference(reply: string): Reading {
    const lines = reply.split('\n');
    const kinds = lines.map(kindOf);
    const textOf = (at: number): string => lines[at]!.replace(/\r$/, '');
    if (kinds.includes('U')) return 'refused';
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
        // One page per unit: one line that begins with a doctype.
        if (lines.slice(from, at).filter((line) => /^\s*<!doctype/i.test(line)).length > 1) return 'refused';
        pages.push(content);
      } else {
        return 'refused';
      }
      at += 1;
    }
    if (pages.length > 1 || (pages.length === 1 && edits.length > 0)) return 'refused';
    const units = pages.length + edits.length;
    if (end === -1) return units === 0 ? 'nothing' : 'refused';
    if (Number(END_NUMBER.exec(lines[end]!)![1]) !== units) return 'refused';
    if (units === 0) return 'nothing';
    return pages.length === 1 ? { html: pages[0]! } : { edits };
  }

  it('on 60,000 replies — whole ones and damaged ones, marker lines spelled right, forgiven and wrong, counts right and wrong, LF and CRLF', () => {
    const random = seeded(77);
    const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)]!;
    /** The END line of a reply of `units` units: right more often than not, else off, or with no number. */
    const endOf = (units: number): string => {
      const roll = random();
      if (roll < 0.8) return END(units);
      return roll < 0.96 ? END(Math.floor(random() * 4)) : UNCOUNTED;
    };
    const isFramed = (line: string): boolean => Object.values(M).includes(line) || line.startsWith(`END ${T}`);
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
    const TEXTS = ['x', '', '   ', '<!doctype html><html></html>', '<!doctype html>', '</html>', '<html>', `about ${T} here`, `ends with ${T}`, divider, search, 'END', `END ${T} x`, '```html', '```', '</HTML >', '  <!DOCTYPE HTML >'];
    const anyLine = (): string => (random() < 0.55 ? spell(pick([...Object.values(M), END(0), END(1), END(2), UNCOUNTED])) : pick(TEXTS));
    const texts = (): string[] => Array.from({ length: Math.floor(random() * 3) }, () => pick(TEXTS));
    /** A reply as a model means it: a document, or blocks, with text around and inside — or lines at random. */
    const skeleton = (): string[] => {
      const roll = random();
      if (roll < 0.35) return [...texts(), M.documentOpen, '<!doctype html>', ...texts(), '</html>', M.documentClose, ...texts(), endOf(1), ...texts()];
      if (roll < 0.75) {
        const blocks = Array.from({ length: 1 + Math.floor(random() * 2) }, () => [M.search, 'old', ...texts(), M.divider, ...texts(), M.replace, ...texts()]);
        return [...texts(), ...blocks.flat(), endOf(blocks.length), ...texts()];
      }
      return Array.from({ length: Math.floor(random() * 9) }, anyLine);
    };
    /** …then damaged, a line at a time: spelled another way, swapped for another line, dropped, or doubled. */
    const damage = (line: string): string[] => {
      const roll = random();
      if (roll < 0.04) return [];
      if (roll < 0.08) return [line, line];
      if (roll < 0.14) return [anyLine()];
      return [isFramed(line) ? spell(line) : line];
    };

    const read = new Map<string, number>();
    for (let sample = 0; sample < 60_000; sample += 1) {
      const lines = skeleton().flatMap(damage);
      const reply = `${lines.join(random() < 0.25 ? '\r\n' : '\n')}${random() < 0.3 ? '\n' : ''}`;
      const got = readFramedReply(reply, T, 'either');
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
  /** A page whose own text holds everything a reader of HTML would trip on — its sample documents' doctypes in the middle of their lines. */
  const BUSY = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head>',
    '<body data-note="ends with </html>">',
    '<!-- </html> -->',
    '<textarea><!doctype html>',
    '<html><body>sample</body></html></textarea>',
    '<pre>',
    '```html',
    '<code><!doctype html>',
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
  /** The same page with its <pre> sample's doctype at the START of its line. */
  const SHOWS_A_PAGE = BUSY.replace('<code><!doctype html>', '<!doctype html>');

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
      expect(extractAppChange(framed('Here is the app.', unit(content)), CURRENT, T, 'either'), content).toEqual(document(html));
      expect(extractAppHtml(framed(unit(content)), T, 'either')?.html, content).toBe(html);
      expect(parseEditBlocks(framed(unit(content)), T, 'either'), content).toEqual({ edits: [], incomplete: false });
    }
    // CRLF: the page keeps the reply's own bytes.
    const crlf = REVISION.replace(/\n/g, '\r\n');
    expect(extractAppChange(framed('Here:', unit(REVISION)).replace(/\n/g, '\r\n'), CURRENT, T, 'either')).toEqual(document(crlf));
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
      const change = extractAppChange(reply, CURRENT, T, 'either');
      if (change.kind !== 'miss') continue;
      expect(change.message, content).toContain(M.documentOpen);
      expect(change.message, content).toContain(M.documentClose);
    }
  });

  it('what the model framed as one unit is ONE page: a second line that begins with a doctype refuses the reply (ruling 10) — two pages between one pair of DOCUMENT lines are never installed as one', () => {
    // No doctype is looked for anywhere else in a unit — BUSY above shows whole sample
    // documents in the middle of its lines. A line that BEGINS with one is where a second
    // page starts: a draft and its revision, framed as one, were installed as one 187-byte page.
    const together = `${DRAFT}\nWait, better:\n${REVISION}`;
    const reply = framed(unit(together));
    expect(refusal(reply)).toEqual({ reason: 'second-document', line: DRAFT.split('\n').length + 3 });
    expectRefused(reply);
    expect(refusal(framed(unit(DRAFT), 'Wait, better:', unit(REVISION)))).toMatchObject({ reason: 'two-documents' });
    // KNOWN LIMIT, and its cost: a page whose own text shows a document with its doctype at
    // the start of a line cannot be sent whole. It is refused by name — and edit blocks carry it.
    const shown = framed('Here:', unit(SHOWS_A_PAGE));
    expect(refusal(shown)).toEqual({ reason: 'second-document', line: lineOf(SHOWS_A_PAGE, '```html') + 3 });
    expectRefused(shown);
    expect(extractAppChange(framed(block('<code><!doctype html>', '<!doctype html>')), BUSY, T, 'either')).toEqual({ kind: 'edits', html: SHOWS_A_PAGE, title: 'Exporter', count: 1 });
  });

  it('the unit must be closed by its own line: with the END line inside it, or no closing line at all, the reply is refused', () => {
    expect(refusal(ended(1, M.documentOpen, REVISION))).toEqual({ reason: 'unclosed-document', line: 1 });
    expect(refusal([M.documentOpen, REVISION].join('\n'))).toMatchObject({ reason: 'no-end-line' });
    expect(refusal(ended(1, 'Sure.', M.documentOpen, REVISION, '```'))).toEqual({ reason: 'unclosed-document', line: 2 });
  });
});

describe('no unit, no change: "no change found" — or "did not use this turn’s frame" when the reply visibly holds a document or blocks without the token', () => {
  it('prose is "no change found", with no END line or with one that counts nothing', () => {
    const replies = [
      '',
      'Sure, I can do that.',
      ended(0, 'Sure, I can do that.'),
      '```html\n<button>snippet</button>\n```',
      ended(0, '```html\n<button>snippet</button>\n```'),
      'It still starts with <!doctype html>, as before.',
      ended(0, 'The file must end with </html> and nothing else.'),
      '```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```',
    ];
    for (const reply of replies) {
      expect(extractAppChange(reply, CURRENT, T, 'either'), reply).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(readFramedReply(reply, T, 'either'), reply).toEqual({ kind: 'nothing', unframedMarkers: false });
      expect(parseEditBlocks(reply, T, 'either'), reply).toEqual({ edits: [], incomplete: false });
      expect(extractAppHtml(reply, T, 'either'), reply).toBeUndefined();
    }
    // An END line that counts a unit, or has no number, over prose alone refuses the reply by name.
    expect(refusal(ended(1, 'Sure, I can do that.'))).toEqual({ reason: 'count-mismatch', line: 2, declared: 1, found: 0 });
    expect(refusal(['Sure, I can do that.', UNCOUNTED].join('\n'))).toEqual({ reason: 'no-count', line: 2 });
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
      `${block('color: red', 'color: blue', stale)}\n${endLine(OTHER, 1)}`,
      [stale.documentOpen, REVISION, stale.documentClose, endLine(OTHER, 1)].join('\n'),
      '<<<<<<< search\ncolor: red',
      'Then:\n  >>>>>>> REPLACE',
      `<<<<<<< DOCUMENT\n<button>x</button>\n>>>>>>> DOCUMENT`,
      // A doctype as a document unit may open with one: any white space between its two words.
      '```html\n<!DOCTYPE  html>\n<html><body>hi</body></html>\n```',
      '<!doctype\nhtml>\n<html><body>hi</body></html >',
    ];
    for (const text of replies) {
      for (const reply of [text, ended(0, text)]) {
        const change = extractAppChange(reply, CURRENT, T, 'either');
        expect(change, reply).toMatchObject(UNFRAMED);
        expect(extractAppHtml(reply, T, 'either'), reply).toBeUndefined();
        expect(parseEditBlocks(reply, T, 'either'), reply).toEqual({ edits: [], incomplete: false });
        if (change.kind !== 'miss') continue;
        // It sends the model back to the turn's own frame, with the token and the END line —
        // and names no form: a repair that offered one the turn did not teach would be taken up on it.
        expect(change.message, reply).toMatch(/^The reply did not use this turn’s frame/);
        expect(change.message, reply).toMatch(/Reply frame/);
        expect(change.message, reply).toContain(`END ${T}`);
        for (const word of ['DOCUMENT', 'SEARCH', 'REPLACE']) expect(change.message, word).not.toContain(word);
        expect(change.message, reply).toMatch(/Nothing was changed\.$/);
        for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      }
      // …and when the reply's END line counts what it sent, one was counted and none could be read.
      expect(refusal(ended(1, text)), text).toMatchObject({ reason: 'count-mismatch', declared: 1, found: 0 });
      expectRefused(ended(1, text));
    }
  });

  it('lines that only look a little like markers are prose: "no change found"', () => {
    for (const line of ['<<<<<<< HEAD', '>>>>>>> feature/replace', '=======', '==========', '<<<<<<< SEARCHING for more', 'a <<<<<<< SEARCH b', '<<<< SEARCH', '> quoted', 'END', 'DOCUMENT']) {
      expect(extractAppChange(ended(0, 'Notes:', line), CURRENT, T, 'either'), line).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppChange(['Notes:', line].join('\n'), CURRENT, T, 'either'), line).toMatchObject({ kind: 'miss', reason: 'none' });
    }
  });

  it('beside a framed unit, unframed text is never a reason to refuse or to read more: the unit is the change', () => {
    const bare = block('    let count = 0;', '    let count = 10;', EDIT_BLOCK_MARKERS);
    expect(extractAppChange(framed(BLUE, bare, fenced(DRAFT)), CURRENT, T, 'either')).toEqual({ kind: 'edits', html: REVISION, title: 'Counter', count: 1 });
    expect(extractAppChange(framed(bare, unit(REVISION), bare), CURRENT, T, 'either')).toEqual(document(REVISION));
    // (An END line that counts the unframed text as units is a mismatch: replyCount.test.ts.)
    expect(refusal(ended(3, BLUE, bare, fenced(DRAFT)))).toMatchObject({ reason: 'count-mismatch', declared: 3, found: 1 });
  });
});

describe('a model that forgets or mistypes the token on ONE marker line gets a named refusal — never a partial change', () => {
  const current = 'const a = 1;\nconst b = 1;\nconst c = 1;';
  const blockOf = (name: string): string[] => [M.search, `const ${name} = 1;`, M.divider, `const ${name} = 2;`, M.replace];
  const BLOCKS = [...blockOf('a'), 'and', ...blockOf('b'), '', ...blockOf('c'), END(3)];
  const PAGE = ['Here is the app:', M.documentOpen, ...REVISION.split('\n'), M.documentClose, END(1)];
  /** The lines of a reply that are this turn's: its marker lines, and its END line. */
  const framedLines = (lines: readonly string[]): number[] => lines.flatMap((line, index) => (line.includes(T) ? [index] : []));

  /** Ways a model writes a line of the frame whose token is not this turn's, or not where it belongs: the line is TEXT. */
  const asText = (marker: string): [string, string][] => {
    const other = T.endsWith('2') ? '3' : '2';
    return [
      ['dropped', marker.replace(` ${T}`, '')],
      ['swapped for another turn’s', marker.replace(T, OTHER)],
      ['cut short', marker.replace(T, T.slice(0, -1))],
      ['in lower case', marker.replace(T, T.toLowerCase())],
      ['with one character wrong', marker.replace(T, `${T.slice(0, -1)}${other}`)],
      ['followed by a full stop', `${marker}.`],
      ['followed by a file name', `${marker} index.html`],
    ];
  };

  /** The refusal a reply of blocks shows when the line of the frame on `at` is text. */
  function blocksFault(at: number): ReplyFaultReason {
    const marker = BLOCKS[at]!;
    if (marker === M.search) return 'stray-marker';
    if (marker === M.divider) return 'missing-divider';
    if (marker === END(3)) return 'no-end-line';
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
    expect(extractAppChange(BLOCKS.join('\n'), current, T, 'either')).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 2;\nconst c = 2;', title: 'your app', count: 3 });
    expect(extractAppChange(PAGE.join('\n'), CURRENT, T, 'either')).toEqual(document(REVISION));
  });

  it('ONE line of the frame whose token is missing or wrong — on any of its 13 lines, 7 ways each: nothing is applied, and the miss says what is missing', () => {
    let variants = 0;
    for (const [lines, faultOf, app] of [[BLOCKS, blocksFault, current], [PAGE, pageFault, CURRENT]] as const) {
      for (const at of framedLines(lines)) {
        for (const [what, line] of asText(lines[at]!)) {
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          const label = `the token on line ${at + 1} ${what}`;
          const read = readFramedReply(reply, T, 'either');
          expect(read.kind, label).toBe('refused');
          if (read.kind === 'refused') expect(read.fault.reason, label).toBe(faultOf(at));
          expectRefused(reply, app);
          const change = extractAppChange(reply, app, T, 'either');
          if (change.kind === 'miss') expect(change.message, label).toContain(T);
          variants += 1;
        }
      }
    }
    expect(variants).toBe((10 + 3) * 7);
  });

  it('…and a line that still carries the token but is spelled another way is text too: the same named refusal — and the miss quotes that line for the repair call', () => {
    const misspell = (marker: string): string[] => {
      // (`tail` is the END line's number; a marker line has none.)
      const [stem, tail] = marker.split(` ${T}`) as [string, string];
      return [`${stem}${T}${tail}`, `${stem}: ${T}${tail}`, `${stem.toLowerCase()} ${T}${tail}`, `> ${marker}`, `- ${marker}`, `\`${marker}`, `${stem} index.html ${T}${tail}`, `${stem} ${OTHER} ${T}${tail}`];
    };
    let variants = 0;
    for (const [lines, faultOf, app] of [[BLOCKS, blocksFault, current], [PAGE, pageFault, CURRENT]] as const) {
      for (const at of framedLines(lines)) {
        const marker = lines[at]!;
        for (const line of misspell(marker)) {
          // (`=======` has no word to write in lower case: that spelling is the marker itself.)
          if (line === marker) continue;
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          const read = readFramedReply(reply, T, 'either');
          expect(read, line).toMatchObject({ kind: 'refused', fault: { reason: faultOf(at) } });
          if (read.kind === 'refused') expect(read.nearMarkers, line).toEqual([{ line: at + 1, why: 'inexact', text: line }]);
          expectRefused(reply, app);
          const change = extractAppChange(reply, app, T, 'either');
          if (change.kind === 'miss') expect(change.message, line).toContain(line);
          variants += 1;
        }
      }
    }
    expect(variants).toBe((10 + 3) * 8 - 3);
  });

  it('a WHOLE block that is not this turn’s — no token, or another turn’s — is prose beside the framed ones (ruling 2): it is the count that tells, and then nothing is applied (ruling 8)', () => {
    const b = ['const b = 1;', 'const b = 2;'] as const;
    for (const markers of [EDIT_BLOCK_MARKERS, frameMarkers(OTHER)]) {
      const lines = [...blockOf('a'), block(...b, markers), ...blockOf('c')];
      // Three blocks were sent and counted, two could be read: a partial change was installed here before the count.
      expect(refusal(ended(3, ...lines)), markers.search).toMatchObject({ reason: 'count-mismatch', declared: 3, found: 2 });
      expectRefused(ended(3, ...lines), current);
      // A reply that itself says TWO were sent gets its two: the third is prose by the reply's own count.
      expect(extractAppChange(ended(2, ...lines), current, T, 'either'), markers.search).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 1;\nconst c = 2;', title: 'your app', count: 2 });
    }
    // A block that kept the token and miscounted every run, or sits in a markdown quote, is not skipped in silence either.
    const long = [`<<<<<<<<<< SEARCH ${T}`, b[0], `========== ${T}`, b[1], `>>>>>>>>>> REPLACE ${T}`];
    const quoted = blockOf('b').map((line) => `> ${line}`);
    for (const lines of [long, quoted]) {
      const reply = ended(3, ...blockOf('a'), ...lines, ...blockOf('c'));
      expect(refusal(reply), lines[0]).toEqual({ reason: 'count-mismatch', line: 16, declared: 3, found: 2 });
      expectRefused(reply, current);
    }
  });
});

describe('a line of the frame is forgiven its edge white space, a CR and a run of 5 to 9 — and nothing more', () => {
  /** A line of the frame around its token: `<stem> <token><tail>` — the tail is the END line's number. */
  const around = (marker: string): [string, string] => marker.split(` ${T}`) as [string, string];
  const BLOCK_REPLY = [M.search, 'old', M.divider, 'new', M.replace, END(1)];
  const PAGE_REPLY = [M.documentOpen, REVISION, M.documentClose, END(1)];
  const framedLines = (lines: readonly string[]): number[] => lines.flatMap((line, index) => (line.includes(T) ? [index] : []));
  const edits = { kind: 'edits', edits: [{ oldString: 'old', newString: 'new' }] };
  const page = { kind: 'document', html: REVISION };

  it('forgiven on every line of the frame: spaces and tabs at either edge, before the token and before the number, a CR, a run of 5 to 9', () => {
    const spellings = (marker: string): string[] => {
      const [stem, tail] = around(marker);
      const run = /^([<>=])\1+/.exec(marker)?.[0] ?? '';
      const rest = marker.slice(run.length);
      const runs = run === '' ? [] : [5, 6, 8, 9].map((length) => `${run[0]!.repeat(length)}${rest}`);
      const numbers = tail === '' ? [] : [`${stem} ${T}\t${tail.trim()}`, `${stem} ${T}    ${tail.trim()}`];
      return [`  ${marker}`, `${marker}  `, `\t${marker}\t`, `${marker}\r`, ` ${marker} \r`, `${stem}\t${T}${tail}`, `${stem}   ${T}${tail}`, ...runs, ...numbers];
    };
    let variants = 0;
    for (const [lines, meant] of [[BLOCK_REPLY, edits], [PAGE_REPLY, page]] as const) {
      for (const at of framedLines(lines)) {
        for (const line of spellings(lines[at]!)) {
          expect(readFramedReply([...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n'), T, 'either'), JSON.stringify(line)).toEqual(meant);
          variants += 1;
        }
      }
    }
    // Five of the six lines open with a run; END does not — and only END has a number.
    expect(variants).toBe(4 * 7 + 3 * 4 + 2 + (3 * 7 + 2 * 4 + 2));
    // …and a run set apart from its word, or glued to it, as before.
    expect(readFramedReply([`<<<<<<<SEARCH ${T}`, 'old', `=======\t${T}`, 'new', `>>>>>>>  REPLACE ${T}`, END(1)].join('\r\n'), T, 'either')).toEqual(edits);
  });

  it('a CR is forgiven once, where a CRLF puts it: more of them, or blanks after it, are not the line’s edge', () => {
    for (const tail of ['\r\r', '\r \r', ' \r\t\r', '\r\r\r\r', '\r\t']) {
      for (const [lines, app] of [[BLOCK_REPLY, 'old'], [PAGE_REPLY, CURRENT]] as const) {
        for (const at of framedLines(lines)) {
          const reply = [...lines.slice(0, at), `${lines[at]}${tail}`, ...lines.slice(at + 1)].join('\n');
          expect(readFramedReply(reply, T, 'either').kind, JSON.stringify(`${lines[at]}${tail}`)).toBe('refused');
          expectRefused(reply, app);
        }
      }
    }
  });

  it('nothing more: a run of 4 or 10, a lower-case word, a quote, a list dash, a fence, a colon, bold, a number that is not plain digits — each is refused, never read as the line it resembles', () => {
    const spellings = (marker: string): string[] => {
      const [stem, tail] = around(marker);
      const run = /^([<>=])\1+/.exec(marker)?.[0] ?? '';
      const rest = marker.slice(run.length);
      const runs = run === '' ? [] : [4, 10, 12].map((length) => `${run[0]!.repeat(length)}${rest}`);
      const numbers = tail === '' ? [] : [`${stem} ${T} one`, `${marker}.`, `${stem} ${T} (1)`, `${stem} ${T} #1`, `${stem} ${T}1`, `${stem} ${T} +1`, `${marker} block`, `${stem} ${T} 1/1`, `${stem} 1 ${T}`, `${stem} ${T}`];
      return [...runs, `${stem.toLowerCase()} ${T}${tail}`, `> ${marker}`, `- ${marker}`, `\`\`\`${marker}`, `${stem}: ${T}${tail}`, `**${marker}**`, `\`${marker}\``, `${stem}${T}${tail}`, `${T} ${stem}${tail}`, `${stem} (${T})${tail}`, ...numbers];
    };
    for (const [lines, app] of [[BLOCK_REPLY, 'old'], [PAGE_REPLY, CURRENT]] as const) {
      for (const at of framedLines(lines)) {
        const marker = lines[at]!;
        for (const line of spellings(marker)) {
          // (Only `=======` in lower case is itself: it has no word.)
          if (line === marker) continue;
          const reply = [...lines.slice(0, at), line, ...lines.slice(at + 1)].join('\n');
          expect(readFramedReply(reply, T, 'either').kind, JSON.stringify(line)).toBe('refused');
          expectRefused(reply, app);
        }
      }
    }
  });
});

describe('the END line', () => {
  it('is the whole line END <token> <n> — edge white space and a CRLF aside — after the last block or the document’s closing line', () => {
    for (const end of [END(1), `${END(1)}\n`, `  ${END(1)}`, `${END(1)}  \n`, `${END(1)}\r\n`, `END\t${T} 1`, `END ${T}\t1`, `END ${T} 01`]) {
      expect(extractAppChange(`${BLUE}\n${end}`, CURRENT, T, 'either'), JSON.stringify(end)).toMatchObject({ kind: 'edits', html: REVISION });
      expect(extractAppChange(`${unit(REVISION)}\n${end}`, CURRENT, T, 'either'), JSON.stringify(end)).toEqual(document(REVISION));
    }
  });

  it('anything else is not the END line: the reply is not a complete change, and the miss names the line it wants', () => {
    const notEnds = [
      '',
      'END',
      endLine(OTHER, 1),
      `END ${T.slice(0, -1)} 1`,
      `${END(1)}.`,
      `**${END(1)}**`,
      `END: ${T} 1`,
      `END${T} 1`,
      `end ${T} 1`,
      `Done. ${END(1)}`,
      `${END(1)} — all set`,
      `\`\`\`${END(1)}`,
      `END ${T} one`,
      `END ${T}1`,
      `END 1 ${T}`,
      `END ${T} 1 block`,
      // The END line of the cut before this one, spelled wrong: it ends with the token and is no line of the frame.
      `END: ${T}`,
      `end ${T}`,
      `Done. END ${T}`,
    ];
    for (const end of notEnds) {
      for (const body of [BLUE, unit(REVISION)]) {
        const reply = `${body}\n${end}`;
        const change = extractAppChange(reply, CURRENT, T, 'either');
        expect(change, JSON.stringify(end)).toMatchObject(CUT_OFF);
        if (change.kind === 'miss') expect(change.message, JSON.stringify(end)).toContain(`END ${T} `);
        expect(extractAppHtml(reply, T, 'either'), JSON.stringify(end)).toBeUndefined();
        // No line of the frame refuses for what it looks like: each of these is text, and the reply has no END line.
        expect(parseEditBlocks(reply, T, 'either'), JSON.stringify(end)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-end-line' } });
      }
    }
    // The END line without its number IS named: `no-count`.
    for (const body of [BLUE, unit(REVISION)]) {
      for (const end of [UNCOUNTED, `  ${UNCOUNTED}\t`, `END\t${T}`]) {
        expect(parseEditBlocks(`${body}\n${end}`, T, 'either'), JSON.stringify(end)).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'no-count' } });
        expect(extractAppChange(`${body}\n${end}`, CURRENT, T, 'either'), JSON.stringify(end)).toMatchObject(CUT_OFF);
      }
    }
  });

  it('inside an edit block it does not close the block: the reply is refused, naming the open block', () => {
    const reply = [BLUE, M.search, '    let count = 0;', M.divider, '    let count = 10;', END(2)].join('\n');
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-block', line: 6 } });
    expect(extractAppChange(reply, CURRENT, T, 'either')).toMatchObject(CUT_OFF);
  });

  it('inside a document it does not finish the document, whole or not', () => {
    for (const content of [REVISION, REVISION.slice(0, REVISION.indexOf('</body>'))]) {
      const reply = ['Here:', M.documentOpen, content, END(1)].join('\n');
      expect(parseEditBlocks(reply, T, 'either'), content).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-document', line: 2 } });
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
      `\n${block('    let count = 0;', '    let count = 10;', stale)}\n${endLine(OTHER, 1)}`,
      `\n${fenced(DRAFT)}`,
      '\n```html\n<!doctype html>\n<html><body>',
      `\nI wrote ${END(1)} above.`,
      `\n${search}\nx`,
      '\nEND',
      `\n${END(1)}.`,
      `\nThe token was ${T}`,
    ];
    for (const tail of prose) {
      expect(extractAppChange(`${blocks}${tail}`, CURRENT, T, 'either'), tail).toEqual(extractAppChange(blocks, CURRENT, T, 'either'));
      expect(extractAppChange(`${page}${tail}`, CURRENT, T, 'either'), tail).toEqual(extractAppChange(page, CURRENT, T, 'either'));
      expect(parseEditBlocks(`${blocks}${tail}`, T, 'either'), tail).toEqual(parseEditBlocks(blocks, T, 'either'));
    }
    expect(extractAppChange(blocks, CURRENT, T, 'either')).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
    expect(extractAppChange(page, CURRENT, T, 'either')).toMatchObject({ kind: 'document', html: REVISION });
  });

  it('…and a marker line of this turn after it refuses the reply: the END line is last (ruling 3)', () => {
    const markers = [`\n${TEN}`, `\n${TEN}\n${END(1)}`, `\n${TEN}\n${END(2)}`, `\n${M.search}\nhalf a block`, `\n${M.replace}`, `\n${M.divider}`, `\n${END(1)}`, `\n${END(0)}`, `\n${unit(DRAFT)}`, `\n\nP.S.\n${M.documentClose}`];
    for (const tail of markers) {
      for (const body of [BLUE, unit(REVISION), 'Only prose.']) {
        const reply = `${framed(body)}${tail}`;
        expect(refusal(reply), tail).toMatchObject({ reason: 'marker-after-end' });
        expectRefused(reply);
      }
    }
    // An END line without its number is named for that, there too.
    expect(refusal(`${framed(BLUE)}\n${UNCOUNTED}`)).toEqual({ reason: 'no-count', line: 7 });
  });

  it('a reply cut anywhere before its END line is whole is a miss — in the END line itself, too', () => {
    for (const body of [BLUE, unit(REVISION)]) {
      const reply = framed(body);
      /** From here the END line's token is whole and only its number is to come. */
      const tokenWhole = body.length + 1 + UNCOUNTED.length;
      for (let cut = body.length; cut < reply.length; cut += 1) {
        expect(extractAppChange(reply.slice(0, cut), CURRENT, T, 'either'), `cut at ${cut}`).toMatchObject(CUT_OFF);
        expect(refusal(reply.slice(0, cut)), `cut at ${cut}`).toMatchObject({ reason: cut < tokenWhole ? 'no-end-line' : 'no-count' });
      }
      expect(reply.length - tokenWhole).toBe(2);
      expect(extractAppChange(reply, CURRENT, T, 'either').kind).not.toBe('miss');
    }
  });

  it('markers indented with their block are read; the block’s lines then go through the same ladder as any edit', () => {
    const indented = framed(BLUE).split('\n').map((line) => `    ${line}`).join('\n');
    expect(parseEditBlocks(indented, T, 'either')).toMatchObject({ incomplete: false, edits: [{ oldString: '      <button id="inc" style="color: red">add</button>' }] });
    expect(extractAppChange(indented, CURRENT, T, 'either')).toMatchObject({ kind: 'edits', html: REVISION, count: 1 });
  });
});

describe('every refusal has words for the model that made it', () => {
  /** One fault of every name. (Each is EARNED by a reply in replyCount.test.ts.) */
  const FAULTS: Record<ReplyFaultReason, ReplyFault> = {
    'no-end-line': { reason: 'no-end-line', line: 7 },
    'no-count': { reason: 'no-count', line: 7 },
    'count-mismatch': { reason: 'count-mismatch', line: 7, declared: 3, found: 2 },
    'unclosed-block': { reason: 'unclosed-block', line: 7 },
    'unclosed-document': { reason: 'unclosed-document', line: 7 },
    'missing-divider': { reason: 'missing-divider', line: 7 },
    'repeated-divider': { reason: 'repeated-divider', line: 7 },
    'nested-marker': { reason: 'nested-marker', line: 7 },
    'stray-marker': { reason: 'stray-marker', line: 7 },
    'marker-after-end': { reason: 'marker-after-end', line: 7 },
    'incomplete-document': { reason: 'incomplete-document', line: 7 },
    'second-document': { reason: 'second-document', line: 7 },
    'two-documents': { reason: 'two-documents', line: 7 },
    'blocks-and-document': { reason: 'blocks-and-document', line: 7 },
    'wrong-form': { reason: 'wrong-form', line: 7 },
  };

  it('names the line, spells this turn’s marker lines, names no tool, and says nothing was changed — under every form', () => {
    expect(Object.keys(FAULTS).sort()).toEqual([...REPLY_FAULT_REASONS].sort());
    for (const form of ['either', 'blocks', 'document'] as const) {
      const messages = new Set<string>();
      for (const fault of Object.values(FAULTS)) {
        const message = describeReplyFault(fault, T, form);
        expect(message, fault.reason).toMatch(/\bline 7\b/i);
        expect(message, fault.reason).toContain(T);
        expect(message, fault.reason).toMatch(/Nothing was changed\.$/);
        expect(message, fault.reason).not.toContain(OTHER);
        for (const name of TOOL_NAMES) expect(message, name).not.toContain(name);
        expect(message, fault.reason).not.toContain('oldString');
        messages.add(message);
      }
      expect(messages.size, form).toBe(15);
    }
  });

  it('every refusal the table names is one of them', () => {
    const steps = ['prose', 'content', 'open-document', 'close-document', 'open-block', 'divide-block', 'close-block', 'end-reply'];
    const named = new Set(Object.values(FRAME_GRAMMAR).flatMap((row) => Object.values(row)).filter((outcome) => !steps.includes(outcome)));
    for (const reason of named) expect(Object.keys(FAULTS), reason).toContain(reason);
    // The seven that are rules of a reply, not cells: its end and its count, its document's content, its units and their form.
    expect(Object.keys(FAULTS).filter((reason) => !named.has(reason as FrameOutcome)).sort()).toEqual([
      'blocks-and-document',
      'count-mismatch',
      'incomplete-document',
      'no-end-line',
      'second-document',
      'two-documents',
      'wrong-form',
    ]);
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
    const page = CURRENT.replace('<body>', `<body>\n<pre>\n${M.search}\n${search}\n${divider}\n${replace}\n${END(1)}\n</pre>`);
    expect(extractAppChange(fenced(page), CURRENT)).toEqual(document(page));
    expect(extractAppChange(`Sure!\n${page}\nEnjoy.`, CURRENT)).toEqual(document(page));
  });

  it('a document sent in the frame reads the same with the token and without', () => {
    const reply = `${framed(unit(REVISION))}\n`;
    expect(extractAppChange(reply, CURRENT, T, 'either')).toEqual(document(REVISION));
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
      if (from !== -1 && line.startsWith(`END ${T}`)) {
        found.push(lines.slice(from, index + 1).join('\n'));
        from = -1;
      }
    }
    return found;
  }

  it('writes this turn’s token on the lines of the frame only, each exactly as the reader reads it', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      const carrying = text.split('\n').filter((line) => line.includes(T));
      for (const line of carrying) expect([...Object.values(M), END(1), END(2)], `${form}: ${line}`).toContain(line);
      expect(text, form).not.toContain(OTHER);
      expect(renderReplyFrame(OTHER, form), form).toBe(text.split(T).join(OTHER));
    }
  });

  /** `example` with real code where its placeholder lines stand. */
  const filled = (example: string, ...code: string[]): string => {
    const lines = example.split('\n');
    const markerLines = lines.flatMap((line, index) => (line.includes(T) ? [index] : []));
    const out: string[] = [];
    let next = 0;
    for (const [index, line] of lines.entries()) {
      if (markerLines.includes(index)) out.push(line);
      else if (!markerLines.includes(index - 1)) throw new Error(`an example with two lines in one part: ${line}`);
      else out.push(code[next++]!);
    }
    return out.join('\n');
  };

  it('shows one short example each for a single block, several blocks and a document, as the form admits — and with real code in its placeholder lines, each reads as the units it shows', () => {
    const any = expect.any(String);
    const blocks = examples(renderReplyFrame(T, 'blocks'));
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.split('\n')).toEqual([M.search, any, M.divider, any, M.replace, END(1)]);
    expect(blocks[1]!.split('\n')).toEqual([M.search, any, M.divider, any, M.replace, M.search, any, M.divider, any, M.replace, END(2)]);
    const page = examples(renderReplyFrame(T, 'document'));
    expect(page).toHaveLength(1);
    expect(page[0]!.split('\n')).toEqual([M.documentOpen, any, M.documentClose, END(1)]);
    // A frame that offers both forms shows all three, each whole.
    expect(examples(renderReplyFrame(T, 'either'))).toEqual([...blocks, page[0]]);

    // Under the form that teaches it, and under `either`.
    const ten = CURRENT.replace('count = 0', 'count = 10');
    for (const form of ['blocks', 'either'] as const) {
      expect(extractAppChange(filled(blocks[0]!, '    let count = 0;', '    let count = 10;'), CURRENT, T, form), form).toMatchObject({ kind: 'edits', html: ten, count: 1 });
      expect(extractAppChange(filled(blocks[1]!, '    let count = 0;', '    let count = 10;', '<title>Counter</title>', '<title>Tally</title>'), CURRENT, T, form), form).toMatchObject({
        kind: 'edits',
        html: ten.replace('Counter', 'Tally'),
        count: 2,
      });
    }
    for (const form of ['document', 'either'] as const) expect(extractAppChange(filled(page[0]!, REVISION), CURRENT, T, form), form).toEqual(document(REVISION));
  });

  it('teaches the count: every example’s END line carries the number of units the example shows, and one plain sentence says the number must equal what was sent', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const example of examples(text)) expect(example.split('\n').at(-1), form).toBe(END(unitsClosed(example, M)));
      expect(text.split('\n').filter((line) => line.startsWith(`END ${T}`)), form).toEqual(form === 'document' ? [END(1)] : form === 'blocks' ? [END(1), END(2)] : [END(1), END(2), END(1)]);
      const sentences = text.replace(/\s+/g, ' ').split(/(?<=\.) /);
      const rule = sentences.filter((sentence) => /number/.test(sentence));
      expect(rule, form).toHaveLength(1);
      expect(rule[0], form).toMatch(form === 'document' ? /number is 1\b/ : /number must equal the blocks you sent/);
      expect(rule[0], form).toMatch(/nothing is installed/);
      if (form === 'either') expect(rule[0]).toMatch(/1 for a document/);
      // No END line without its number, and no placeholder where the number goes.
      expect(text, form).not.toMatch(new RegExp(`END ${T}(?! [0-9])`));
      expect(text, form).not.toMatch(/<n>|\bEND \S+ n\b/);
    }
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
          for (const read of [form, 'either'] as const) {
            expect(extractAppChange(reply, current, T, read).kind, `${form}: ${reply}`).toBe('miss');
            expect(extractAppHtml(reply, T, read), `${form}: ${reply}`).toBeUndefined();
          }
        }
      }
    }
    // The document example names its own fault: what stands between its DOCUMENT lines is no page.
    const [page] = examples(renderReplyFrame(T, 'document'));
    expect(refusal(page!)).toEqual({ reason: 'incomplete-document', line: 1 });
    expect(refusal(renderReplyFrame(T, 'document'))).toMatchObject({ reason: 'incomplete-document' });
    // Each block example reads as edits whose SEARCH parts are in no app: "did not match", by
    // name. The whole frame, copied, holds a marker line after its first END line.
    for (const example of examples(renderReplyFrame(T, 'blocks'))) expect(extractAppChange(example, CURRENT, T, 'blocks')).toMatchObject({ kind: 'miss', reason: 'edits-failed' });
    expect(refusal(renderReplyFrame(T, 'blocks'))).toMatchObject({ reason: 'marker-after-end' });
    expect(refusal(renderReplyFrame(T, 'either'))).toMatchObject({ reason: 'marker-after-end' });
    // An example echoed WITHOUT its END line before the real answer is one unit more than the real END line counts.
    const [single] = examples(renderReplyFrame(T, 'blocks'));
    const echoed = [single!.split('\n').slice(0, -1).join('\n'), BLUE, END(1)].join('\n');
    expect(refusal(echoed)).toMatchObject({ reason: 'count-mismatch', declared: 1, found: 2 });
    expectRefused(echoed);
  });

  it('every example ends with the END line, and the text names it "the END line" — never "that last line"', () => {
    for (const form of forms) {
      const text = renderReplyFrame(T, form);
      for (const example of examples(text)) expect(example.split('\n').at(-1), form).toMatch(new RegExp(`^END ${T} [12]$`));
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
    expect(renderReplyFrame(T, 'blocks')).not.toMatch(/document/i);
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

describe('WEBLLM_BUILD_SUFFIX — the cached text defers to the frame (rulings 7 and 11)', () => {
  it('holds no marker and no token-shaped line: it is the same text on every turn', () => {
    for (const stem of [search, replace, EDIT_BLOCK_MARKERS.documentOpen, EDIT_BLOCK_MARKERS.documentClose, `\n${divider}`, '\nEND ']) expect(WEBLLM_BUILD_SUFFIX, stem).not.toContain(stem);
    expect(readFramedReply(ended(0, WEBLLM_BUILD_SUFFIX), T, 'either')).toEqual({ kind: 'nothing', unframedMarkers: false });
    expect(readFramedReply(WEBLLM_BUILD_SUFFIX, T, 'either')).toEqual({ kind: 'nothing', unframedMarkers: false });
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

  it('its sentence about sending the COMPLETE document yields to the turn’s frame — a frame that takes edit blocks only is not contradicted (ruling 11)', () => {
    const sentences = WEBLLM_BUILD_SUFFIX.replace(/\s+/g, ' ').split(/(?<=[.:]) /);
    const complete = sentences.filter((sentence) => sentence.includes('COMPLETE'));
    expect(complete).toHaveLength(1);
    expect(complete[0]).toMatch(/unless .*\bframe says otherwise/i);
  });
});

describe('both readers are linear', () => {
  // (The timeout is the runner's, for a loaded machine: 55 replies of a megabyte each are
  // read five times over. The assertion is the gate below, row by row.)
  it('1 MB replies — whole, cut, damaged, hostile — are read in tens of milliseconds, with a token and without', { timeout: 60_000 }, () => {
    const line = `  const row${'x'.repeat(80)} = 1;\n`;
    const filler = line.repeat(Math.ceil(1_000_000 / line.length));
    const bigPage = CURRENT.replace('    let count = 0;', `    let count = 0;\n${filler}`);
    const tenThousandBlocks = Array.from({ length: 10_000 }, (_, index) => block(`${line}// ${index}`, `${line}// ${index}!`)).join('\n');
    const tiny = '<!doctype html>\n<html><body></body></html>';
    const rows: [string, string][] = [
      ['a megabyte page in its unit', framed(unit(bigPage))],
      ['…cut before its END line', unit(bigPage)],
      ['…sent the old way, in a fence', ended(1, fenced(bigPage))],
      ['10,000 blocks', framed(tenThousandBlocks)],
      ['…cut before the END line', tenThousandBlocks],
      ['…with an END line that counts one too many', ended(10_001, tenThousandBlocks)],
      ['one 2 MB block', framed(block(filler, filler))],
      // Hostile lines the verifier timed on the first cut's frame path.
      ['a line of a million <', `${'<'.repeat(1_000_000)}\n${END(1)}`],
      ['a line of a million >', `${'>'.repeat(1_000_000)}\n${END(1)}`],
      ['the token 110,000 times on one line', `${`${T} `.repeat(110_000)}x\n${END(1)}`],
      ['the token in the middle of 90,000 lines', `${`${T} x\n`.repeat(90_000)}${END(1)}`],
      ['70,000 lines that are almost the END line', `${`${END(1)}.\n`.repeat(70_000)}`],
      ['70,000 END lines without a number', `${`${UNCOUNTED}\n`.repeat(70_000)}`],
      ['50,000 SEARCH lines', `${`${M.search}\n`.repeat(50_000)}${END(1)}`],
      ['90,000 lines that end with the token', `${`x ${T}\n`.repeat(90_000)}${END(1)}`],
      ['unframed markers in a REPLACE part', `${M.search}\nx\n${M.divider}\n${`${search}\n${divider}\n${replace}\n`.repeat(25_000)}${M.replace}\n${END(1)}`],
      ['unframed markers in prose', `${`${search}\n${divider}\n${replace}\n`.repeat(25_000)}${END(1)}`],
      ['doctype lines in prose', `${'<!doctype html>\n'.repeat(62_000)}${END(1)}`],
      ['doctype and </html> lines in prose', `${`${tiny}\n`.repeat(24_000)}${END(1)}`],
      ['a megabyte of spaces inside a marker', `<<<<<<<${' '.repeat(1_000_000)}SEARCH ${T}\nx\n${M.divider}\ny\n${M.replace}\n${END(1)}`],
      ['a megabyte of spaces before the token', `<<<<<<< SEARCH${' '.repeat(1_000_000)}${T}\nx\n${M.divider}\ny\n${M.replace}\n${END(1)}`],
      ['a megabyte of spaces after the token', `${M.search}${' '.repeat(1_000_000)}\nx\n${M.divider}\ny\n${M.replace}\n${END(1)}`],
      ['a megabyte of spaces, then the token', `${' '.repeat(1_000_000)}${T}\n${END(1)}`],
      ['a megabyte line that ends with the token', `${'<<<<<<< SEARCH x'.repeat(62_500)} ${T}\n${END(1)}`],
      ['a megabyte of angle-bracket lookalikes', `${'<<<<<<<<<<<< SEARCHING\n'.repeat(44_000)}${'> >>>>>>> '.repeat(10_000)}\n${END(1)}`],
      ['a unit that is a megabyte of white space', framed(unit(' \n'.repeat(500_000)))],
      ['a unit whose page ends in a megabyte of white space', framed(unit(`${tiny}${'\n '.repeat(500_000)}`))],
      // The END line's number, and what the count's diagnostics walk (rulings 8–10).
      ['an END line whose number is a megabyte of digits', `${BLUE}\nEND ${T} ${'9'.repeat(1_000_000)}`],
      ['an END line with a megabyte of spaces before its number', `${BLUE}\nEND ${T}${' '.repeat(1_000_000)}1`],
      ['a megabyte line that begins like the END line', `${BLUE}\nEND ${T} ${'1 '.repeat(500_000)}`],
      ['a megabyte of digits and no END line', `${BLUE}\n${'7'.repeat(1_000_000)}`],
      ['36,000 marker lines wrapped in backticks, and a count nothing answers', `${`\`${M.search}\`\n`.repeat(36_000)}${END(36_000)}`],
      ['60,000 marker lines without the token', `${`${search} x\n`.repeat(60_000)}${END(3)}`],
      ['60,000 prose lines that hold the token', `${`about ${T} here\n`.repeat(60_000)}${END(3)}`],
      ['a megabyte line that holds the token and a marker word', `${'x'.repeat(1_000_000)} SEARCH ${T} y\n${END(1)}`],
      ['a unit of 90,000 lines that almost begin with a doctype', framed(unit(`<!doctype html>\n${'  <!doctyp\n'.repeat(90_000)}</html>`))],
      ['a unit with a megabyte of white space before a second doctype', framed(unit(`<!doctype html>\n${' '.repeat(1_000_000)}<!doctype html>\n</html>`))],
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
      ['a quote 480,000 deep', `> ${'> '.repeat(480_000)}x\n${END(1)}`],
    ];
    const slow: string[] = [];
    for (const [name, reply] of rows) {
      expect(reply.length, name).toBeGreaterThan(900_000);
      const started = performance.now();
      readFramedReply(reply, T, 'either');
      extractAppChange(reply, CURRENT, T, 'either');
      extractAppHtml(reply, T, 'either');
      extractAppChange(reply, CURRENT);
      extractAppHtml(reply);
      const took = performance.now() - started;
      // Five readings of a megabyte. A reader that re-scans takes many seconds for one.
      if (took > 1_500) slow.push(`${name}: ${Math.round(took)} ms`);
    }
    expect(slow).toEqual([]);
  });
});
