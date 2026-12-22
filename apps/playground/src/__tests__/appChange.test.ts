// appChange.test.ts — TASK-20261221-proven-updates AC7: what a TOOL-FREE reply changes.
//
// `extractAppChange(reply, currentHtml, token?)` answers exactly one of: a whole document, the
// current code with the reply's edit blocks applied, or a NAMED miss (no change found / not a
// complete change / the edits did not apply / the edits change nothing). A whole document is
// still accepted; edit blocks spare a small brain re-emitting the whole file into its output
// cap. The extractor takes a document through its LAST `</html>` — an app whose script
// carries the string "</html>" is not cut in half.
//
// Row 15: edit blocks are read only from a FRAMED reply — marker lines that carry the turn's
// token, then the end line. The tests that send blocks pass the token; the document tests
// below read with NO token, as they did before the frame, and the `extractAppChange` wrapper
// defined under `block` checks what the frame adds on every one of them.
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  SYSTEM_BLOCK_SEPARATOR,
  buildHostSystemPrompt,
} from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, frameMarkers, parseEditBlocks, type FrameToken } from '../agent/edits.js';
import { HOST_BUILDER_SYSTEM_MAX_BYTES } from '../agent/promptBudget.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange as readAppChange, extractAppHtml, renderReplyFrame, WEBLLM_BUILD_SUFFIX, type AppChange } from '../agent/webllm/appHtml.js';

import { tokenFor } from './frameTokens.js';

const CURRENT = [
  '<!doctype html>',
  '<html><head><title>Counter</title></head>',
  '<body>',
  '  <button style="color: red">add</button>',
  '</body>',
  '</html>',
].join('\n');

/** Every tool name a tool-free brain must never be told to call — the packages' own constants. */
const TOOL_NAMES = [
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  ARTIFACT_WRITE_TOOL_NAME,
];

/** This turn's frame token and its marker lines; `framed` ends a reply with its end line. */
const T = tokenFor(CURRENT);
const M = frameMarkers(T);
const block = (search: string, replace: string): string => [M.search, search, M.divider, replace, M.replace].join('\n');
const framed = (...parts: string[]): string => [...parts, M.end].join('\n');

/**
 * `extractAppChange` — and, for EVERY reply this file reads without a token (the document
 * tests, kept as they were before the frame), what the frame adds:
 * - read WITH a token the same text has no end line, so it is never a change, whatever it parses as;
 * - a reply that answers a DOCUMENT answers the same document once its end line follows it.
 */
function extractAppChange(reply: string, currentHtml: string | undefined, token?: FrameToken): AppChange {
  const got = readAppChange(reply, currentHtml, token);
  if (token !== undefined) return got;
  expect(readAppChange(reply, currentHtml, T), 'framed, with no end line').toMatchObject({ kind: 'miss', reason: 'cut-off' });
  if (got.kind === 'document') expect(readAppChange(`${reply}\n${M.end}`, currentHtml, T), 'framed, with its end line').toEqual(got);
  return got;
}

describe('the extractor takes a document through its LAST </html> (AC7)', () => {
  const SELF_REFERENTIAL = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head><body>',
    '<script>',
    "  const shell = '<html><body></body></html>';",
    '  download(shell);',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');

  it('a fenced document whose script contains "</html>" comes back whole', () => {
    expect(extractAppHtml(`\`\`\`html\n${SELF_REFERENTIAL}\n\`\`\``)?.html).toBe(SELF_REFERENTIAL);
  });

  it('a bare document whose script contains "</html>" comes back whole', () => {
    expect(extractAppHtml(`Here you go:\n${SELF_REFERENTIAL}\nEnjoy.`)?.html).toBe(SELF_REFERENTIAL);
  });

  it('a fence is closed by a ``` line of its own, not by backticks inside the code', () => {
    const withBackticks = CURRENT.replace('<body>', "<body>\n<script>const md = '```js\\nx\\n```';</script>");
    expect(extractAppHtml(`\`\`\`html\n${withBackticks}\n\`\`\``)?.html).toBe(withBackticks);
  });
});

describe('a reply holding several documents installs the LAST one, never a merge (verify slice 2, finding 4)', () => {
  const draft = CURRENT.replace('Counter', 'Draft');
  const revision = CURRENT.replace('red', 'blue');

  it('two unfenced documents', () => {
    expect(extractAppHtml(`First try:\n${draft}\nBetter:\n${revision}\nDone.`)).toEqual({ html: revision, title: 'Counter' });
  });

  it('two fenced documents whose closing fences sit on the </html> line', () => {
    expect(extractAppHtml(`\`\`\`html\n${draft}\`\`\`\nrevised:\n\`\`\`html\n${revision}\`\`\`\n`)).toEqual({ html: revision, title: 'Counter' });
  });

  it('a draft in a well-formed fence, then a revision whose fence closes on the </html> line', () => {
    expect(extractAppHtml(`\`\`\`html\n${draft}\n\`\`\`\nrevised:\n\`\`\`html\n${revision}\`\`\``)?.html).toBe(revision);
  });

  it('two documents inside one fence', () => {
    expect(extractAppHtml(`\`\`\`html\n${draft}\n${revision}\n\`\`\``)?.html).toBe(revision);
  });

  it('a document whose script holds a whole inner document as a string is ONE document, not two', () => {
    const exporter = [
      '<!doctype html>',
      '<html><head><title>Exporter</title></head><body>',
      '<script>',
      "  const page = '<!doctype html><html><body>' + rows + '</body></html>';",
      '  save(page);',
      '</script>',
      '</body>',
      '</html>',
    ].join('\n');
    expect(extractAppHtml(`\`\`\`html\n${exporter}\n\`\`\``)).toEqual({ html: exporter, title: 'Exporter' });
    expect(extractAppHtml(`Here:\n${exporter}\nEnjoy.`)).toEqual({ html: exporter, title: 'Exporter' });
  });
});

describe('a truncated document is never answered as a document (verify slice 2, finding 3)', () => {
  const EXPORTER = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head><body>',
    '<script>',
    "  function page(x) { return '<html><body>'+x+'</body></html>'; }",
    '  download(page(rows));',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
  const INNER_CLOSE = "'</body></html>";
  /** The exporter cut exactly after the `</html>` inside its script string, and a few bytes later. */
  const cuts = [
    EXPORTER.slice(0, EXPORTER.indexOf(INNER_CLOSE) + INNER_CLOSE.length),
    EXPORTER.slice(0, EXPORTER.indexOf('download(page') + 8),
  ];

  it('a reply cut off inside an open ```html fence, after a "</html>" in the script, is cut-off', () => {
    for (const cut of cuts) {
      expect(extractAppChange(`Here is the app:\n\`\`\`html\n${cut}`, CURRENT), cut.slice(-20)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(`\`\`\`html\n${cut}`), cut.slice(-20)).toBeUndefined();
    }
  });

  it('the same cut with no fence at all is cut-off too', () => {
    for (const cut of cuts) {
      expect(extractAppChange(`Here is the app:\n${cut}`, CURRENT), cut.slice(-20)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(cut), cut.slice(-20)).toBeUndefined();
    }
  });

  it('a complete fenced draft followed by a cut-off fenced revision is cut-off — the draft is not what the model meant', () => {
    const revision = CURRENT.replace('red', 'blue');
    const reply = `\`\`\`html\n${CURRENT.replace('Counter', 'Draft')}\n\`\`\`\nActually, better:\n\`\`\`html\n${revision.slice(0, revision.indexOf('</body>'))}`;
    expect(extractAppChange(reply, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(reply)).toBeUndefined();
  });

  it('a complete unfenced draft followed by a cut-off unfenced revision is cut-off', () => {
    const revision = CURRENT.replace('red', 'blue');
    const reply = `${CURRENT.replace('Counter', 'Draft')}\nActually, better:\n${revision.slice(0, revision.indexOf('</body>'))}`;
    expect(extractAppChange(reply, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a complete document followed by an unfinished SNIPPET fence is still a document — nothing of the app was cut', () => {
    const next = EXPORTER.replace('Exporter', 'Exporter 2');
    const tailNote = 'The export button is this part:\n```html\n<button onclick="download(page(rows))">Exp';
    expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\`\n${tailNote}`, EXPORTER)).toMatchObject({ kind: 'document', html: next });
    expect(extractAppChange(`${next}\n${tailNote}`, EXPORTER)).toMatchObject({ kind: 'document', html: next });
    // …while an unfinished snippet fence with no document anywhere is a cut-off reply, as before.
    expect(extractAppChange(tailNote, EXPORTER)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a fence closed on the </html> line is still a document', () => {
    const next = EXPORTER.replace('Exporter', 'Exporter 2');
    expect(extractAppChange(`\`\`\`html\n${next}\`\`\`\nEnjoy.`, EXPORTER)).toEqual({ kind: 'document', html: next, title: 'Exporter 2' });
  });

  it('a complete document in a fence that never closes is still a document (a small model forgot the fence, nothing was lost)', () => {
    const next = EXPORTER.replace('Exporter', 'Exporter 2');
    expect(extractAppChange(`\`\`\`html\n${next}`, EXPORTER)).toEqual({ kind: 'document', html: next, title: 'Exporter 2' });
    expect(extractAppChange(`\`\`\`html\n${next}\n\nEnjoy your app!`, EXPORTER)).toEqual({ kind: 'document', html: next, title: 'Exporter 2' });
  });
});

describe('extractAppChange (AC7)', () => {
  it('a whole document is still accepted, with its title', () => {
    const next = CURRENT.replace('red', 'blue');
    expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('edit blocks are applied to the current code', () => {
    const reply = framed(`Made it blue.\n\n${block('  <button style="color: red">add</button>', '  <button style="color: blue">add</button>')}`);
    expect(extractAppChange(reply, CURRENT, T)).toEqual({
      kind: 'edits',
      html: CURRENT.replace('red', 'blue'),
      title: 'Counter',
      count: 1,
    });
  });

  it('edit blocks go through the same tolerant ladder as the tool (a re-indented SEARCH still lands)', () => {
    const reply = framed(block('<button style="color: red">add</button>', '<button style="color: blue">add</button>'));
    const change = extractAppChange(reply, CURRENT, T);
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') expect(change.html).toBe(CURRENT.replace('red', 'blue'));
  });

  it('edit blocks win over a document-looking span they contain (the markers would otherwise ride into the app)', () => {
    const reply = framed(block('<!doctype html>', '<!doctype html>\n<!-- v2 -->'), block('</body>\n</html>', '<footer>x</footer>\n</body>\n</html>'));
    const change = extractAppChange(reply, CURRENT, T);
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') {
      expect(change.html).not.toContain(EDIT_BLOCK_MARKERS.divider);
      expect(change.html).not.toContain(T);
      expect(change.html).toContain('<!-- v2 -->');
      expect(change.html).toContain('<footer>x</footer>');
    }
  });

  it('a block that does not apply is a named miss that quotes the nearest lines — and nothing is half-applied', () => {
    const reply = framed(block('color: red', 'color: blue'), block('<button style="colour: red">add', 'x'));
    const change = extractAppChange(reply, CURRENT, T);
    expect(change).toMatchObject({ kind: 'miss', reason: 'edits-failed' });
    if (change.kind === 'miss') {
      expect(change.message).toMatch(/^Edit block 2 did not match/);
      expect(change.message).toContain('line 4');
    }
  });

  it('a reply cut off mid-document is a named miss, not "no change"', () => {
    const cut = CURRENT.slice(0, CURRENT.indexOf('</body>'));
    expect(extractAppChange(`\`\`\`html\n${cut}`, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a reply cut off mid-block is a named miss, and the complete blocks before it are NOT applied', () => {
    const reply = `${block('color: red', 'color: blue')}\n${M.search}\nadd\n${M.divider}\nplu`;
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    // …nor when the end line comes inside the open block.
    expect(extractAppChange(framed(reply), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a block that lost its closing marker refuses the reply — the next block’s markers never ride into the app (verify slice 2, finding 1)', () => {
    const { search, divider, replace } = M;
    const current = 'const a = 1;\nconst b = 1;';
    const reply = framed(search, 'const a = 1;', divider, 'const a = 2;', search, 'const b = 1;', divider, 'const b = 2;', replace);
    expect(extractAppChange(reply, current, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a reply cut inside the next block’s opening marker is cut-off, and the complete blocks before it are NOT applied (finding 5)', () => {
    const reply = `${block('color: red', 'color: blue')}\n\n${M.search.slice(0, 12)}`;
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('prose and snippets are "no change found"', () => {
    expect(extractAppChange('Sure, I can do that.', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange('```html\n<button>snippet</button>\n```', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
    // Framed and finished, the same: the end line makes a reply complete, not a change.
    expect(extractAppChange(framed('Sure, I can do that.'), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange(framed('```html\n<button>snippet</button>\n```'), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'none' });
  });

  it('a change that leaves the code byte-identical is named, not saved as a new version', () => {
    expect(extractAppChange(framed(block('color: red', 'color: red')), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
    expect(extractAppChange(`\`\`\`html\n${CURRENT}\n\`\`\``, CURRENT)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
    expect(extractAppChange(framed(`\`\`\`html\n${CURRENT}\n\`\`\``), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
  });

  it('edit blocks on a first build (no current code) are a named miss asking for the whole document', () => {
    expect(extractAppChange(framed(block('a', 'b')), undefined, T)).toMatchObject({ kind: 'miss', reason: 'no-current' });
  });

  it('a first build with a whole document is accepted', () => {
    expect(extractAppChange(`\`\`\`html\n${CURRENT}\n\`\`\``, undefined)).toMatchObject({ kind: 'document', html: CURRENT });
    expect(extractAppChange(framed(`\`\`\`html\n${CURRENT}\n\`\`\``), undefined, T)).toMatchObject({ kind: 'document', html: CURRENT });
  });

  it('every miss message is one plain sentence or quote that names no tool (ADR-0066: tool-free brains)', () => {
    const replies: [string, FrameToken?][] = [
      ['hi'],
      [`\`\`\`html\n<!doctype html><html>`],
      ['hi', T],
      [framed('hi'), T],
      [framed(block('nope', 'x')), T],
      [framed(block('color: red', 'color: red')), T],
      [framed(block('a', 'b'), `\`\`\`html\n${CURRENT}\n\`\`\``), T],
    ];
    const reasons = new Set<string>();
    for (const [reply, token] of replies) {
      const change = extractAppChange(reply, CURRENT, token);
      if (change.kind !== 'miss') throw new Error(`expected a miss for ${reply}`);
      reasons.add(change.reason);
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      expect(change.message).not.toContain('oldString');
    }
    expect([...reasons].sort()).toEqual(['cut-off', 'edits-failed', 'none', 'unchanged']);
  });
});

describe('a damaged edit block never yields a partial change (verify slice 2 second pass, finding 1)', () => {
  const { search, divider, replace } = M;
  const current = 'const a = 1;\nconst b = 1;';
  const A = [search, 'const a = 1;', divider, 'const a = 2;', replace];
  const B = [search, 'const b = 1;', divider, 'const b = 2;', replace];

  it('a block that lost its opening line: nothing is applied, and the miss names the line (the verifier’s two probes)', () => {
    const first = extractAppChange(framed(...A.slice(1), ...B), current, T);
    expect(first).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    // Under a frame the fault shows two lines sooner: a divider that carries the token cannot be prose.
    if (first.kind === 'miss') expect(first.message).toMatch(/^Line 2 is an edit-block marker outside any block/);

    const second = extractAppChange(framed(...A, `${search} index.html`, ...B.slice(1)), current, T);
    expect(second).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    if (second.kind === 'miss') expect(second.message).toMatch(/^Line 6 is not a clean edit-block marker/);
  });

  it('complete blocks, then a document that is cut off: the reply is cut off, the blocks are not applied', () => {
    const reply = [...A, ...B, '', '```html', '<!doctype html>', '<html><body>', '<p>cut'].join('\n');
    expect(extractAppChange(reply, current, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(reply, T)).toBeUndefined();
    // With its end line the reply is WHOLE: the unfinished page under the blocks is a quoted
    // snippet, as one above them is — prose. (A whole unframed page beside blocks refuses the
    // reply: framedReply.test.ts, "edit blocks AND a whole document".)
    expect(extractAppChange(framed(reply), current, T)).toMatchObject({ kind: 'edits', html: 'const a = 2;\nconst b = 2;', count: 2 });
    expect(extractAppHtml(framed(reply), T)).toBeUndefined();
  });

  it('a complete document, then a damaged block: nothing is installed', () => {
    const next = CURRENT.replace('red', 'blue');
    const reply = [`\`\`\`html\n${next}\n\`\`\``, ...A.slice(0, 4)].join('\n');
    for (const text of [reply, framed(reply)]) {
      expect(extractAppChange(text, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(text, T)).toBeUndefined();
    }
  });

  it('a document with an edit block inside it is never installed — the block is the change, and no marker rides into the app', () => {
    const lines = CURRENT.replace('Counter', 'Tally').split('\n');
    const inner = block('  <button style="color: red">add</button>', '  <button style="color: blue">add</button>').split('\n');
    const reply = [...lines.slice(0, 3), ...inner, ...lines.slice(3)].join('\n');
    for (const text of [framed(reply), framed(`\`\`\`html\n${reply}\n\`\`\``)]) {
      expect(extractAppChange(text, CURRENT, T)).toEqual({ kind: 'edits', html: CURRENT.replace('red', 'blue'), title: 'Counter', count: 1 });
      expect(extractAppHtml(text, T)).toBeUndefined();
    }
    // …and with the block damaged, nothing at all is.
    const damaged = framed(...lines.slice(0, 3), ...inner.slice(1), ...lines.slice(3));
    expect(extractAppChange(damaged, CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(damaged, T)).toBeUndefined();
  });

  it('a snippet of the file quoted before the edit — doctype and all — does not swallow the edit', () => {
    const quoted = '```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```';
    const edit = block('<title>Counter</title>', '<title>Tally</title>');
    expect(extractAppChange(framed(`The title sits in the head:\n${quoted}\nSo:\n${edit}\n`), CURRENT, T)).toEqual({
      kind: 'edits',
      html: CURRENT.replace('Counter', 'Tally'),
      title: 'Tally',
      count: 1,
    });
    // Quoted and then nothing: the reply opened a document and never finished one.
    expect(extractAppChange(`The title sits in the head:\n${quoted}\n`, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppChange(framed(`The title sits in the head:\n${quoted}`), CURRENT, T)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a document is never read out of edit-block bodies (the reader builder.ts calls today)', () => {
    const reply = framed(block('<!doctype html>', '<!doctype html>\n<!-- v2 -->'), block('</body>\n</html>', '<footer>x</footer>\n</body>\n</html>'));
    expect(extractAppHtml(reply, T)).toBeUndefined();
  });

  it('every such miss is plain words for the model’s repair turn: no tool name, nothing applied', () => {
    const replies = [
      [...A.slice(1), ...B, M.end],
      [...A.slice(0, 4), ...B, M.end],
      [search, 'const a = 1;', 'const a = 2;', replace, M.end],
      [...A, ...B.slice(0, 3), M.end],
      // Cut inside the next block's opening marker, and cut right after a whole block: no end line.
      [...A, '<<<<<<< SEAR'],
      [...A],
      [...A, `${search} index.html`, ...B.slice(1), M.end],
      ['<!doctype html>', '<html>', ...A.slice(1), '</html>', M.end],
      ['<!doctype html>', '<html><body>', M.end],
      // A block that lost its token on every line, beside one that kept it.
      [...A, EDIT_BLOCK_MARKERS.search, 'const b = 1;', EDIT_BLOCK_MARKERS.divider, 'const b = 2;', EDIT_BLOCK_MARKERS.replace, M.end],
    ];
    for (const lines of replies) {
      const change = extractAppChange(lines.join('\n'), current, T);
      expect(change, lines.join(' / ')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      if (change.kind !== 'miss') continue;
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      expect(change.message).not.toContain('oldString');
      expect(change.message).toMatch(/Nothing was changed\.$/);
    }
  });
});

describe('a mention of the doctype is not a document (verify slice 2 second pass, findings 2 and 4)', () => {
  const next = CURRENT.replace('red', 'blue');
  const MENTIONS = [
    'I kept the <!doctype html> line',
    'I kept the <!doctype html> line.',
    'The `<!doctype html>` line is unchanged.',
    'It still starts with "<!doctype html>".',
    '(<!doctype html> stays first.)',
    'It runs from <!doctype html> to </html>, as before.',
    'Use `<!doctype html><html>` to start a page.',
    'The <!DOCTYPE html> <html> and <body> tags are unchanged.',
    'A minimal page is <!doctype html><html><body>Hello</body></html> and nothing more.',
    'HTML files begin with <!DOCTYPE html><html> — I cannot change that.',
    'The page now closes properly with </body></html>',
  ];

  it('a complete UNFENCED document followed by prose that mentions <!doctype html> is still found', () => {
    for (const mention of MENTIONS) {
      expect(extractAppChange(`${next}\n${mention}`, CURRENT), mention).toEqual({ kind: 'document', html: next, title: 'Counter' });
      expect(extractAppHtml(`${next}\n\n${mention}\n`), mention).toEqual({ html: next, title: 'Counter' });
    }
  });

  it('…and so is a fenced one', () => {
    for (const mention of MENTIONS) {
      expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\`\n${mention}`, CURRENT), mention).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('a prose-only reply that mentions <!doctype html> is "no change found", not "cut off"', () => {
    for (const mention of [...MENTIONS, 'A page needs <!doctype html>, then <html>.', 'Your file should start with <!doctype html> and end with </html>.', '<!doctype html is the first line; I left it alone.']) {
      expect(extractAppChange(mention, CURRENT), mention).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppHtml(mention), mention).toBeUndefined();
    }
  });

  it('a reply that ENDS on a doctype: on a line of its own it is a document starting — cut off', () => {
    for (const reply of ['Sure:\n<!doctype html>', 'Sure:\n<!doctype html>\n', 'Sure:\n  <!doctype ht', '```html\n<!doctype html>\n\n']) {
      expect(extractAppChange(reply, CURRENT), reply).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    }
  });

  it('…at the end of a sentence it is a mention — "no change found" — unless a complete change came before it', () => {
    for (const reply of ['Your file should start with <!doctype html>', 'Add this as line one: <!doctype html>\n', 'Compare with a <']) {
      expect(extractAppChange(reply, CURRENT), reply).toMatchObject({ kind: 'miss', reason: 'none' });
    }
    // After a complete document the same ending may be its revision starting: the earlier
    // document is not answered in its place.
    for (const ending of ['Better: <!doctype html>', 'Better: <!doctype html>\n', 'Better: <!doct', 'Better: <']) {
      expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\`\n${ending}`, CURRENT), ending).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(`${next}\n${ending}`), ending).toBeUndefined();
    }
  });

  it('the closing tag in trailing prose is not the document’s end', () => {
    for (const tail of ['Remember: the file must end with </html> and nothing else.', 'I closed it with `</html>`.', 'Or, simpler:\n\n<html><body><p>hi</p></body>\n</html>']) {
      expect(extractAppChange(`${next}\n\n${tail}`, CURRENT), tail).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('a mention does not refuse the edit blocks before it either', () => {
    const reply = framed(`${block('color: red', 'color: blue')}\n\nThe <!DOCTYPE html> <html> and <body> tags are unchanged.`);
    expect(extractAppChange(reply, CURRENT, T)).toMatchObject({ kind: 'edits', html: next, count: 1 });
  });
});

describe('a later revision that is cut off means the reply is cut off (verify slice 2 second pass, finding 3)', () => {
  const draft = CURRENT.replace('Counter', 'Draft');
  const revision = CURRENT.replace('red', 'blue');
  const cut = revision.slice(0, revision.indexOf('</body>'));
  const fenced = `\`\`\`html\n${draft}\n\`\`\``;

  it('a complete fenced draft, then a cut-off revision that is UNFENCED, plain-fenced or fenced under another name', () => {
    for (const opening of ['', '```\n', '```xml\n', '```HTML\n', '   ```\n']) {
      const reply = `${fenced}\nActually, better:\n${opening}${cut}`;
      expect(extractAppChange(reply, CURRENT), JSON.stringify(opening)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(reply), JSON.stringify(opening)).toBeUndefined();
    }
  });

  it('cut anywhere in the revision — after its first character, in its doctype, in a tag — it is cut-off', () => {
    for (const length of [1, 2, 9, 15, 16, 20, 40]) {
      const reply = `${fenced}\nActually, better:\n${revision.slice(0, length)}`;
      expect(extractAppChange(reply, CURRENT), revision.slice(0, length)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(reply), revision.slice(0, length)).toBeUndefined();
    }
  });

  it('a revision that starts mid-line', () => {
    expect(extractAppChange(`${fenced}\nBetter: ${cut}`, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a revision that lost its </html> inside a CLOSED fence is not a document either — the draft is not installed in its place', () => {
    const reply = `${fenced}\nActually, better:\n\`\`\`html\n${cut}\n\`\`\`\nDone.`;
    expect(extractAppChange(reply, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(reply)).toBeUndefined();
  });

  it('a COMPLETE revision wins whatever it is wrapped in', () => {
    for (const [open, close] of [['', ''], ['```\n', '\n```'], ['```html\n', '\n```'], ['```html\n', '```']]) {
      const reply = `${fenced}\nActually, better:\n${open}${revision}${close}\nDone.`;
      expect(extractAppChange(reply, CURRENT), JSON.stringify(open)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
      expect(extractAppHtml(reply), JSON.stringify(open)).toEqual({ html: revision, title: 'Counter' });
    }
  });

  it('a draft in a fence that never closed, then a revision mid-sentence: cut on its doctype, the draft is not answered', () => {
    const reply = `\`\`\`html\n${draft}\nBetter: ${revision}`;
    expect(extractAppChange(reply, CURRENT)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
    for (const cut of ['Better: <', 'Better: <!doctype html>', 'Better: <!doctype html>\n', 'Better: <!doctype html>\n<ht']) {
      expect(extractAppChange(reply.slice(0, reply.indexOf('Better: ')) + cut, CURRENT), cut).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    }
  });

  it('a fenced draft cut off inside a template literal, its fence closed, then a fenced revision: the revision', () => {
    const cutInTemplate = '```html\n<!doctype html>\n<html><body>\n<script>\n  out.innerHTML = `<p>${n}\n```';
    expect(extractAppChange(`${cutInTemplate}\nSorry, that got cut. Full file:\n\`\`\`html\n${revision}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
  });

  it('a BARE draft cut off inside its script, then a fenced revision: the revision, never a merge', () => {
    const cutInScript = '<!doctype html>\n<html><body>\n<script>\n  let a = 1;\n';
    expect(extractAppChange(`${cutInScript}\nSorry, here is the full file:\n\`\`\`html\n${revision}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
  });

  it('an abandoned draft is dropped however the revision begins: mid-line, or under a comment in its fence', () => {
    const draft = '```html\n<!doctype html>\n<html><body>\n<p>draft\n```';
    expect(extractAppChange(`${draft}\nBetter: ${revision}`, CURRENT)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
    const cutInScript = '```html\n<!doctype html>\n<html><body>\n<script>\n  let a = 1;\n```';
    expect(extractAppChange(`${cutInScript}\nAgain:\n\`\`\`html\n<!-- v2 -->\n${revision}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: revision, title: 'Counter' });
  });

  it('a draft ABANDONED before its </html> is dropped when a complete revision follows — even one cut off inside its script', () => {
    const scripted = (title: string): string => CURRENT.replace('Counter', title).replace('</body>', '<script>\n  let n = 0;\n  render(n);\n</script>\n</body>');
    const abandoned = scripted('Draft');
    for (const stop of ['</body>', 'render(n)', '<script>', 'style=']) {
      const reply = `\`\`\`html\n${abandoned.slice(0, abandoned.indexOf(stop))}\n\`\`\`\nLet me redo that:\n\`\`\`html\n${scripted('Counter')}\n\`\`\`\n`;
      expect(extractAppChange(reply, CURRENT), stop).toEqual({ kind: 'document', html: scripted('Counter'), title: 'Counter' });
    }
  });
});

describe('a page inside someone’s code is not the app the reply sends', () => {
  const next = CURRENT.replace('red', 'blue');
  /** In quotes: a string, whatever fence it sits in. */
  const QUOTED = [
    "```js\nconst page = '<!doctype html><html><body>' + rows + '</body></html>';\n```",
    '```js\nconst page = `\n<!doctype html>\n<html><body>${rows}</body></html>`;\n```',
    '```\nreturn html`\n  <!doctype html>\n  <html><body>${rows}</body></html>\n`;\n```',
    "const page = ['<!doctype html>', '<html><body></body></html>'].join('');",
  ];
  /** Right under a line that opens a string, in a fence labelled as some language's code. */
  const EMBEDDED = [
    '```python\nPAGE = """\n<!doctype html>\n<html><body>{{ rows }}</body></html>\n"""\n```',
    "```bash\ncat > index.html <<'EOF'\n<!doctype html>\n<html><body>hi</body></html>\nEOF\n```",
    '```yaml\npage: |\n  <!doctype html>\n  <html><body>hi</body></html>\n```',
    '```java\nString page = """\n    <!doctype html>\n    <html><body>hi</body></html>\n    """;\n```',
  ];

  it('explained AFTER the app, it never replaces the app', () => {
    for (const snippet of [...QUOTED, ...EMBEDDED]) {
      const reply = `\`\`\`html\n${next}\n\`\`\`\nThe export button builds its page like this:\n${snippet}\n`;
      expect(extractAppChange(reply, CURRENT), snippet).toEqual({ kind: 'document', html: next, title: 'Counter' });
      expect(extractAppHtml(reply), snippet).toEqual({ html: next, title: 'Counter' });
    }
  });

  it('a page under a string opener in a code fence is that code’s string, whatever the fence is called', () => {
    const page = 'PAGE = """\n<!doctype html>\n<html><body>{{ rows }}</body></html>\n"""';
    for (const label of ['python', 'python3', 'py', 'text', 'console', 'c#', 'docker', 'conf']) {
      const reply = `\`\`\`html\n${next}\n\`\`\`\n\nServe it:\n\`\`\`${label}\n${page}\n\`\`\``;
      expect(extractAppChange(reply, CURRENT), label).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('a quoted page alone is "no change found", cut short or not', () => {
    for (const snippet of QUOTED) {
      expect(extractAppChange(`Like this:\n${snippet}`, CURRENT), snippet).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppChange(`Like this:\n${snippet.slice(0, snippet.indexOf('</body>'))}`, CURRENT), snippet).toMatchObject({ kind: 'miss', reason: 'none' });
    }
  });

  it('a page that is the reply’s ONLY document is the app, wherever it sits — a heredoc that writes index.html', () => {
    const reply = `Run this:\n\`\`\`bash\ncat > index.html <<'EOF'\n${next}\nEOF\n\`\`\``;
    expect(extractAppChange(reply, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    // …and prose that happens to end like a heredoc or a block scalar hides nothing.
    for (const intro of ['Shift left with 1 << n', 'The page: |', 'Result:>']) {
      expect(extractAppChange(`${intro}\n${next}`, CURRENT), intro).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('prose that ends in `inline code` just above the document does not quote it', () => {
    for (const intro of ['Here is the new `index.html`', 'Updated `render()` and the `count` label:', 'Saved as "index.html"']) {
      expect(extractAppChange(`${intro}\n${next}\n`, CURRENT), intro).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
    // A stray backtick at the end of a sentence does not hide the fenced document under it.
    expect(extractAppChange(`I replaced the quotes with a backtick: \`\n\n\`\`\`html\n${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });
});

describe('a document that starts in the middle of a sentence', () => {
  const next = CURRENT.replace('red', 'blue');
  const oneLine = '<!doctype html><html><head><title>Hi</title></head><body>hi</body></html>';

  it('is found when the rest of its line is the document: the doctype alone, or the markup going on', () => {
    expect(extractAppChange(`Sure! ${next}`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(`Sure! ${oneLine}`, CURRENT)).toEqual({ kind: 'document', html: oneLine, title: 'Hi' });
    expect(extractAppChange(`Here it is: ${next.replace('html>\n', 'html>')}\nDone.`, CURRENT)).toMatchObject({ kind: 'document', title: 'Counter' });
    const attribute = next.replace('<!doctype html>\n<html>', '<!doctype html><html data-note="\nx">');
    expect(extractAppChange(`Here it is: ${attribute}\n`, CURRENT)).toEqual({ kind: 'document', html: attribute, title: 'Counter' });
  });

  it('cut inside that first line after a complete document, the reply is cut-off — the earlier one is not answered', () => {
    for (const cut of [16, 22, 30, 60]) {
      const reply = `\`\`\`html\n${next}\n\`\`\`\nHere it is: ${oneLine.slice(0, cut)}`;
      expect(extractAppChange(reply, CURRENT), oneLine.slice(0, cut)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    }
  });
});

describe('fences are wrapping: whatever they are labelled, however they are glued', () => {
  const next = CURRENT.replace('red', 'blue');

  it('a reply wrapped in a ```markdown fence still holds its ```html block — or its bare document', () => {
    const reply = `\`\`\`markdown\n# Counter\n\n\`\`\`html\n${next}\n\`\`\`\n\nEnjoy.\n\`\`\``;
    expect(extractAppChange(reply, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(reply.slice(0, reply.indexOf('</body>')), CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppChange(`\`\`\`markdown\nHere is your app:\n\n${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('a fence under another label, with or without a line before the document', () => {
    for (const label of ['xml', 'htm', 'html5', 'text', 'js', 'html:index.html']) {
      expect(extractAppChange(`\`\`\`${label}\n${next}\n\`\`\``, CURRENT), label).toEqual({ kind: 'document', html: next, title: 'Counter' });
      expect(extractAppChange(`\`\`\`${label}\n<!-- index.html -->\n${next}\n\`\`\``, CURRENT), label).toEqual({ kind: 'document', html: next, title: 'Counter' });
      expect(extractAppChange(`\`\`\`${label}\n\n${next.slice(0, 60)}`, CURRENT), label).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    }
  });

  it('an earlier fence that was never properly closed does not hide the document after it', () => {
    expect(extractAppChange(`Step 1:\n\`\`\`js\nx = 1;\`\`\`\nStep 2:\n${next}`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('a fence glued to the document: no line break after the label, the whole document on one line', () => {
    expect(extractAppChange(`\`\`\`html${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    const tiny = '<!doctype html><html><head><title>Hi</title></head><body>hi</body></html>';
    expect(extractAppChange(`\`\`\`html${tiny}\`\`\``, CURRENT)).toEqual({ kind: 'document', html: tiny, title: 'Hi' });
    expect(extractAppChange(`\`\`\`${tiny}\`\`\``, CURRENT)).toEqual({ kind: 'document', html: tiny, title: 'Hi' });
  });

  it('a doctype written over two lines (the XHTML ones are) starts a document like any other', () => {
    const legacy = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n  "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">\n<html><head><title>Old</title></head><body>x</body>\n</html>`;
    expect(extractAppChange(`\`\`\`html\n${legacy}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: legacy, title: 'Old' });
    // …and as a revision it is the reply's last word: the draft before it is not answered.
    expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\`\nBetter:\n\`\`\`html\n${legacy}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: legacy, title: 'Old' });
    for (const cut of [40, 70, 130, 160]) {
      expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\`\nBetter:\n\`\`\`html\n${legacy.slice(0, cut)}`, CURRENT), legacy.slice(0, cut)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    }
  });
});

describe('text inside a document is not structure', () => {
  const page = [
    '<!doctype html>',
    '<html><head><title>Editor</title></head>',
    '<body data-hint="ends with </html>">',
    '<!-- </html> -->',
    '<textarea><!doctype html>',
    '<html><body></body></html></textarea>',
    '<iframe srcdoc="<!doctype html><html></html>"></iframe>',
    '<script>',
    '  const prompt = `',
    '```',
    '=======',
    '<!doctype html>',
    '<html></html>',
    '```',
    '`;',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');

  it('a </html> or a whole document in an attribute, a comment, a textarea or a script is text: ONE document, through its real end', () => {
    expect(extractAppChange(`\`\`\`html\n${page}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: page, title: 'Editor' });
    expect(extractAppChange(`Here:\n${page}\nEnjoy.`, CURRENT)).toEqual({ kind: 'document', html: page, title: 'Editor' });
  });

  it('a script whose template literals hold a fenced snippet and then a fenced inner document is still ONE document', () => {
    const scripted = CURRENT.replace('</body>', '<script>\n  const a = `\n```js\nx\n```\n`;\n  const b = `\n```html\n<!doctype html>\n<html><body>hi</body></html>\n```\n`;\n</script>\n</body>');
    expect(extractAppChange(`\`\`\`html\n${scripted}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: scripted, title: 'Counter' });
    expect(extractAppChange(`Here:\n${scripted}\n`, CURRENT)).toEqual({ kind: 'document', html: scripted, title: 'Counter' });
  });

  it('a </html> the page talks about — in a sentence, in quotes, in a string its script writes — is not its end', () => {
    const pages = [
      CURRENT.replace('<body>', '<body>\n<p>Every page ends with </html>, remember.</p>'),
      CURRENT.replace('<body>', '<body>\n<p>The closing tag "</html>" ends the page.</p>'),
      CURRENT.replace('<body>', '<body>\n<ul>\n<li></html> closes the page, always last</li>\n</ul>'),
      CURRENT.replace('<body>', '<body>\n<pre><html></html></pre>\nTitle\n=======\n<p>x</p>'),
      CURRENT.replace('</body>\n</html>', 'Thanks for playing!</html>'),
      CURRENT.replace('</body>', "<script>\n  w.document.write('<html><head><script src=\"x.js\"></script></head><body>' + n + '</body></html>');\n</script>\n</body>"),
      CURRENT.replace('</body>', '<pre><html><body></body></html></pre>\n</body>'),
    ];
    for (const page of pages) {
      expect(extractAppChange(`\`\`\`html\n${page}\n\`\`\``, CURRENT), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
      expect(extractAppChange(`Here:\n${page}\nDone.`, CURRENT), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
      // …and as a revision it is the reply's last word, whole.
      const reply = `\`\`\`html\n${CURRENT.replace('Counter', 'Draft')}\n\`\`\`\nBetter:\n\`\`\`html\n${page}\n\`\`\``;
      expect(extractAppChange(reply, CURRENT), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
    }
  });

  it('closing tags that trail the </html> — written the wrong way round, or a wrapper’s — do not refuse the page', () => {
    const next = CURRENT.replace('red', 'blue');
    const swapped = next.replace('</body>\n</html>', '</html>\n</body>');
    const ended = next.replace('</body>\n</html>', '</html>');
    expect(extractAppChange(`\`\`\`html\n${swapped}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: ended, title: 'Counter' });
    expect(extractAppChange(`<answer>\n${next}\n</answer>`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(`<answer>\n${next}\n</answer>\n\nEnjoy.`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(`${next}\n\n<b>Note:</b> press <kbd>Enter</kbd> to add.`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('a page without the optional <html> start tag is a page', () => {
    const next = CURRENT.replace('red', 'blue').replace('<html>', '');
    expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    const bodyOnly = '<!DOCTYPE html>\n<div id="app"><button>add</button></div>\n<script>let n = 0;</script>\n</html>';
    expect(extractAppChange(`\`\`\`html\n${bodyOnly}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: bodyOnly, title: 'your app' });
  });

  it('cut in the text that follows an inner </html> on its line, a reply is cut-off — not the page so far', () => {
    const page = CURRENT.replace('<body>', '<body>\n<ul>\n<li></html> closes the page, always last</li>\n</ul>');
    for (const reply of [`\`\`\`html\n${page}\n\`\`\``, `Here:\n${page}\n`]) {
      for (let cut = reply.indexOf('closes') + 1; cut < reply.lastIndexOf('</html>') + 7; cut += 1) {
        expect(extractAppChange(reply.slice(0, cut), CURRENT), reply.slice(cut - 20, cut)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      }
    }
  });

  it('prose on the closing tag’s own line: after the document once the line has ended, not known before', () => {
    const next = CURRENT.replace('red', 'blue');
    expect(extractAppChange(`${next} Done.\n`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(`\`\`\`html\n${next} Enjoy!\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(`\`\`\`html\n${next} Enjoy!\n`, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
    // The reply ends before that line does: the text may be the page's own, with a tag still to come.
    expect(extractAppChange(`${next} Done.`, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a fenced example in a script’s prompt template, a textarea or a comment never becomes the document — fenced page or bare', () => {
    const example = 'Reply like this:\n```html\n<!doctype html>\n<html><body>hi</body></html>\n```';
    const pages = [
      CURRENT.replace('</body>', `<script>\n  const prompt = \`\n${example}\n\`;\n</script>\n</body>`),
      CURRENT.replace('</body>', `<textarea>\n${example}\n</textarea>\n</body>`),
      CURRENT.replace('</body>', `<!--\n${example}\n-->\n</body>`),
    ];
    for (const page of pages) {
      expect(extractAppChange(page, CURRENT), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
      expect(extractAppChange(`\`\`\`html\n${page}\n\`\`\``, CURRENT), page).toEqual({ kind: 'document', html: page, title: 'Counter' });
    }
    const glued = '<!doctype html><html><body><textarea>\n<!doctype html>\n<html><body>inner</body></html>\n</textarea></body></html>';
    expect(extractAppChange(`\`\`\`html${glued}\n\`\`\``, CURRENT)).toMatchObject({ kind: 'document', html: glued });
  });

  it('cut right after any of them, the reply is cut-off — never a shorter "document"', () => {
    for (const end of ['ends with </html>', '<!-- </html>', '<html><body></body></html>', 'srcdoc="<!doctype html><html></html>', '<html></html>\n```']) {
      const cut = page.slice(0, page.indexOf(end) + end.length);
      expect(extractAppChange(`\`\`\`html\n${cut}`, CURRENT), end).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(cut), end).toBeUndefined();
    }
  });

  it('the document runs through its LAST </html> (AC7) when markup leads up to it — never one talked about after it', () => {
    const sample = CURRENT.replace('<body>', '<body>\n<pre><html><body></body></html></pre>');
    expect(extractAppChange(`\`\`\`html\n${sample}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: sample, title: 'Counter' });
    expect(extractAppChange(`Here:\n${sample}\nDone.`, CURRENT)).toEqual({ kind: 'document', html: sample, title: 'Counter' });
    for (const tail of ['It ends with <b></html></b>.', 'The last line is </html>', '<b>Note:</b> the sample above is not escaped.']) {
      expect(extractAppChange(`${sample}\n${tail}\n`, CURRENT), tail).toEqual({ kind: 'document', html: sample, title: 'Counter' });
    }
  });

  it('cut after an inner </html>, a reply is cut-off from the next character on — the inner one is not the end while a tag follows it', () => {
    const sample = CURRENT.replace('<body>', '<body>\n<pre><html><body></body></html></pre>\n<script>let count = 0;</script>');
    const reply = `\`\`\`html\n${sample}\n\`\`\``;
    const inner = reply.indexOf('</html>') + '</html>'.length;
    for (let cut = inner + 1; cut < reply.lastIndexOf('</html>') + '</html>'.length; cut += 1) {
      expect(extractAppChange(reply.slice(0, cut), CURRENT), reply.slice(cut - 20, cut)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      expect(extractAppHtml(reply.slice(0, cut)), reply.slice(cut - 20, cut)).toBeUndefined();
    }
    // Cut EXACTLY at the inner one, the text is a whole document ending in </html>: the one
    // cut inside a document that no reader of text can tell from a finished reply.
    expect(extractAppChange(reply.slice(0, inner), CURRENT)).toMatchObject({ kind: 'document' });
  });

  it('a row of angle brackets is text in a document — only a line with a marker’s word is refused there', () => {
    const art = CURRENT.replace('<body>', '<body>\n<pre>\n>>>>>>>\n<<<<<<<\n=======\n</pre>');
    expect(extractAppChange(`\`\`\`html\n${art}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: art, title: 'Counter' });
  });

  it('a script or frame written self-closed does not hide the document’s end', () => {
    for (const tag of ['<script src="https://cdn.jsdelivr.net/npm/chart.js"/>', '<iframe src="about:blank" />', '<script src="app.js" />\n']) {
      const next = CURRENT.replace('</body>', `${tag}</body>`);
      expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\``, CURRENT), tag).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('lines built to make a scanner crawl are read in linear time', () => {
    const page = '<!doctype html>\n<html></html>';
    const replies = [
      `Here:\n\`\`\`${' '.repeat(40_000)}\`x\nmore text\n`,
      `see <!doctype html${' '.repeat(300_000)}\nok`,
      `\`\`\`html${' '.repeat(300_000)}${page}\n\`\`\``,
      '<!doctype html '.repeat(20_000),
      '<!doctype html><html></html>'.repeat(10_000),
      `${'`a` <!doctype html> '.repeat(15_000)}\n`,
      `> ${'> '.repeat(100_000)}x`,
      `x ${'<!doctype html><!-- '.repeat(16_000)}`,
      `x ${'<!doctype html><html><'.repeat(14_000)}`,
      `<!doctype html><html></html>${'</p>'.repeat(70_000)}`,
    ];
    const started = performance.now();
    for (const reply of replies) extractAppChange(reply, CURRENT);
    // Milliseconds each; several took 3 to 56 SECONDS before their patterns were fixed.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('a document keeps the reply’s own bytes — CRLF line endings included', () => {
    const crlf = CURRENT.replace('red', 'blue').split('\n').join('\r\n');
    expect(extractAppChange(`Here:\r\n\`\`\`html\r\n${crlf}\r\n\`\`\`\r\n`, CURRENT)).toEqual({ kind: 'document', html: crlf, title: 'Counter' });
  });
});

describe('the block grammar is taught per turn; WEBLLM_BUILD_SUFFIX points at it (AC7, row 15)', () => {
  it('the worked example a turn is given parses to exactly one edit — the instruction and the parser cannot drift', () => {
    // The example moved out of the cached suffix with the token it now carries: it is
    // `renderReplyFrame`'s, rendered for one turn (more on it in framedReply.test.ts).
    const parsed = parseEditBlocks(renderReplyFrame(T, 'either'), T);
    expect(parsed.incomplete).toBe(false);
    expect(parsed.edits).toHaveLength(1);
    // The suffix itself holds no block and no end line — it is the same text on every turn.
    expect(parseEditBlocks(framed(WEBLLM_BUILD_SUFFIX), T)).toEqual({ edits: [], incomplete: false });
    expect(WEBLLM_BUILD_SUFFIX).not.toContain(EDIT_BLOCK_MARKERS.search);
  });

  it('still asks for a COMPLETE document when the whole file is sent, and names no tool', () => {
    expect(WEBLLM_BUILD_SUFFIX).toContain('<!doctype html>');
    expect(WEBLLM_BUILD_SUFFIX).toContain('</html>');
    for (const name of TOOL_NAMES) expect(WEBLLM_BUILD_SUFFIX, name).not.toContain(name);
  });

  it('the inline host builder system text stays within the pinned HOST_BUILDER_SYSTEM_MAX_BYTES (measured, never raised)', () => {
    const system = `${buildHostSystemPrompt({ appBuilder: true, artifacts: false, platform: 'host', knowledge: 'inline' })}${SYSTEM_BLOCK_SEPARATOR}${WEBLLM_BUILD_SUFFIX}`;
    const measured = new TextEncoder().encode(system).byteLength;
    expect(measured, `inline builder system text measures ${measured} B`).toBeLessThanOrEqual(HOST_BUILDER_SYSTEM_MAX_BYTES);
    expect(HOST_BUILDER_SYSTEM_MAX_BYTES).toBe(45_056);
  });
});
