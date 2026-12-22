// editEngine.test.ts — TASK-20261221-proven-updates AC7: ONE edit engine for every brain.
//
// `applyEdits` is unique-match-or-fail and atomic, with a matching LADDER: exact, then
// line-ending/trailing-whitespace-insensitive, then indentation-insensitive. A level applies
// only when EXACTLY ONE place matches at that level — the ladder forgives a model's
// whitespace, it never guesses between two places. A miss quotes the nearest candidate lines
// so the model can repair in the same turn.
//
// `parseEditBlocks` reads the tool-free grammar out of a FRAMED reply (row 15): SEARCH/REPLACE
// blocks whose marker lines END with the turn's token, then the END line, last — the token and
// then the NUMBER of blocks sent. Every block well-formed and as many as the END line says, or
// NO edits and a named fault — a damaged, cut-off or unreadable block never leaves the other
// blocks standing as if they were the whole change. A line without the token is never a
// marker: it is text, in a block and beside one (the whole grammar: framedReply.test.ts; the
// count: replyCount.test.ts).
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, applyEdits, describeEditFailure, frameMarkers, parseEditBlocks, type EditOp } from '../agent/edits.js';

import { endLine, tokenFor, unitsClosed } from './frameTokens.js';

/** This turn's frame token, its marker lines, and its END line for a reply of `units` units. */
const T = tokenFor('');
const M = frameMarkers(T);
const END = (units: number): string => endLine(T, units);
/** The END line a model writes when it counts exactly the blocks it framed: one per closing line of the turn. */
const counted = (lines: readonly string[]): string => END(unitsClosed(lines.join('\n'), M));

const APP = [
  '<!doctype html>',
  '<html>',
  '  <head><title>Counter</title></head>',
  '  <body>',
  '    <button id="inc" style="color: red">increment</button>',
  '    <button id="dec" style="color: green">decrement</button>',
  '    <script>',
  '      function inc() {',
  '        count += 1;',
  '        render();',
  '      }',
  '    </script>',
  '  </body>',
  '</html>',
].join('\n');

function ok(result: ReturnType<typeof applyEdits>): { html: string; levels: readonly string[] } {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason} at edit ${result.index}`);
  return result;
}

describe('applyEdits — the exact level', () => {
  it('replaces a unique string and leaves every other byte alone', () => {
    const { html, levels } = ok(applyEdits(APP, [{ oldString: 'color: red', newString: 'color: blue' }]));
    expect(html).toBe(APP.replace('color: red', 'color: blue'));
    expect(levels).toEqual(['exact']);
  });

  it('splices by index: "$&", "$\'" and "$$" in newString land literally (String.replace would expand them)', () => {
    const { html } = ok(applyEdits(APP, [{ oldString: 'increment', newString: "cost: $$5 $& $' $`" }]));
    expect(html).toContain(">cost: $$5 $& $' $`</button>");
  });

  it('refuses an ambiguous exact match and names how many places matched, with their lines', () => {
    const result = applyEdits(APP, [{ oldString: '<button', newString: '<a' }]);
    expect(result).toMatchObject({ ok: false, index: 0, reason: 'ambiguous', matches: 2, lines: [5, 6] });
  });

  it('counts OVERLAPPING occurrences — "aa" in "aaa" is two places, not one', () => {
    expect(applyEdits('aaa', [{ oldString: 'aa', newString: 'b' }])).toMatchObject({ ok: false, reason: 'ambiguous', matches: 2 });
  });

  it('refuses an empty oldString — it would match everywhere', () => {
    expect(applyEdits(APP, [{ oldString: '', newString: 'x' }])).toMatchObject({ ok: false, index: 0, reason: 'empty' });
  });

  it('is ATOMIC and re-checks uniqueness against the working copy after each earlier edit', () => {
    const edits: EditOp[] = [
      { oldString: 'color: green', newString: 'color: red' },
      { oldString: 'color: red', newString: 'color: black' }, // now two places
    ];
    expect(applyEdits(APP, edits)).toMatchObject({ ok: false, index: 1, reason: 'ambiguous', matches: 2 });
  });

  it('an empty newString deletes the match', () => {
    expect(ok(applyEdits(APP, [{ oldString: ' style="color: red"', newString: '' }])).html).toContain('<button id="inc">increment');
  });
});

describe('applyEdits — the line-ending / trailing-whitespace level', () => {
  it('matches a CRLF file with an LF oldString, replacing exactly the matched lines', () => {
    const crlf = APP.split('\n').join('\r\n');
    const { html, levels } = ok(
      applyEdits(crlf, [{ oldString: '        count += 1;\n        render();', newString: '        count += 2;\n        render();' }]),
    );
    expect(levels).toEqual(['line-endings']);
    expect(html).toContain('count += 2;');
    expect(html).not.toContain('count += 1;');
    // Everything outside the matched span is byte-identical, CRLFs included.
    expect(html.startsWith(crlf.slice(0, crlf.indexOf('        count')))).toBe(true);
    expect(html.endsWith(crlf.slice(crlf.indexOf('\r\n      }')))).toBe(true);
  });

  it('ignores trailing spaces the model added or dropped', () => {
    const withTrailing = APP.replace('count += 1;', 'count += 1;   ');
    const { html, levels } = ok(applyEdits(withTrailing, [{ oldString: 'count += 1;\n        render();', newString: 'count += 3;\n        render();' }]));
    expect(levels).toEqual(['line-endings']);
    expect(html).toContain('count += 3;\n        render();');
  });

  it('never guesses: two places that match only once whitespace is ignored are refused as ambiguous', () => {
    const text = 'a = 1;  \nb = 2;\na = 1;\t\nb = 2;\n';
    expect(applyEdits(text, [{ oldString: 'a = 1;\nb = 2;', newString: 'x' }])).toMatchObject({
      ok: false,
      reason: 'ambiguous',
      matches: 2,
      level: 'line-endings',
    });
  });
});

describe('applyEdits — a tolerant match writes in the FILE’s line endings (verify slice 2 second pass, note)', () => {
  const crlf = APP.split('\n').join('\r\n');

  it('a CRLF file stays CRLF: the replacement’s line breaks become the file’s, and nothing outside the span moves', () => {
    const { html, levels } = ok(
      applyEdits(crlf, [{ oldString: '        count += 1;\n        render();', newString: '        count += 2;\n        log();\n        render();' }]),
    );
    expect(levels).toEqual(['line-endings']);
    expect(html).toBe(crlf.replace('count += 1;', 'count += 2;\r\n        log();'));
    expect(html).not.toMatch(/(^|[^\r])\n/);
  });

  it('the verifier’s example: `a\\r\\n  b  \\r\\nc` edited with LF text keeps its CRLFs', () => {
    const { html, levels } = ok(applyEdits('a\r\n  b  \r\nc\r\n', [{ oldString: '  b\nc', newString: '  B\nC' }]));
    expect(levels).toEqual(['line-endings']);
    expect(html).toBe('a\r\n  B\r\nC\r\n');
  });

  it('the indentation level too', () => {
    const { html, levels } = ok(
      applyEdits(crlf, [{ oldString: 'function inc() {\n  count += 1;\n  render();\n}', newString: 'function inc() {\n  count += 10;\n  render();\n}' }]),
    );
    expect(levels).toEqual(['indentation']);
    expect(html).toBe(crlf.replace('count += 1;', 'count += 10;'));
  });

  it('an LF file stays LF when the model sends CRLF', () => {
    const { html, levels } = ok(
      applyEdits(APP, [{ oldString: '        count += 1;\r\n        render();', newString: '        count += 2;\r\n        log();\r\n        render();' }]),
    );
    expect(levels).toEqual(['line-endings']);
    expect(html).toBe(APP.replace('count += 1;', 'count += 2;\n        log();'));
  });

  it('a one-line match takes the line break of the line it sits on; a file with both kinds keeps each where it was', () => {
    const mixed = 'a = 1;\nb = 2;\t\r\nc = 3;\r\nd = 4;\n';
    const { html, levels } = ok(applyEdits(mixed, [{ oldString: 'b = 2; ', newString: 'b = 20;\nb2 = 21;' }]));
    expect(levels).toEqual(['line-endings']);
    expect(html).toBe('a = 1;\nb = 20;\r\nb2 = 21;\t\r\nc = 3;\r\nd = 4;\n');
  });

  it('a match that begins at a line break begins at the whole break — no stray CR is left before it', () => {
    const { html, levels } = ok(applyEdits('a\r\n\r\nb\r\nc\r\n', [{ oldString: '\nb\nc', newString: '\nB\nc' }]));
    expect(levels).toEqual(['line-endings']);
    expect(html).toBe('a\r\n\r\nB\r\nc\r\n');
  });

  it('an EXACT match is spliced literally, as before — the model’s bytes are the replacement', () => {
    const { html, levels } = ok(applyEdits(crlf, [{ oldString: 'count += 1;', newString: 'count += 2;\nlog();' }]));
    expect(levels).toEqual(['exact']);
    expect(html).toBe(crlf.replace('count += 1;', 'count += 2;\nlog();'));
  });
});

describe('applyEdits — the indentation level', () => {
  it('matches a block the model re-indented and re-indents the replacement to the file', () => {
    const { html, levels } = ok(
      applyEdits(APP, [
        {
          oldString: 'function inc() {\n  count += 1;\n  render();\n}',
          newString: 'function inc() {\n  count += 10;\n  render();\n}',
        },
      ]),
    );
    expect(levels).toEqual(['indentation']);
    expect(html).toBe(APP.replace('count += 1;', 'count += 10;'));
  });

  it('each replacement line takes the file’s indentation of the oldString line indented like it — tabs in the file, spaces from the model', () => {
    const file = 'start();\n\tif (ready) {\n\t\tgo();\n\t}\nend();\n';
    const { html, levels } = ok(
      applyEdits(file, [{ oldString: 'if (ready) {\n  go();\n}', newString: 'if (ready) {\n  go();\n  if (fast) {\n    run();\n  }\n}' }]),
    );
    expect(levels).toEqual(['indentation']);
    // "  " is how the model wrote the file's "\t\t"; a deeper line keeps what it has beyond that.
    expect(html).toBe('start();\n\tif (ready) {\n\t\tgo();\n\t\tif (fast) {\n\t\t  run();\n\t\t}\n\t}\nend();\n');
  });

  it('…and a 4-space file edited in 2-space steps keeps its own steps (the verifier’s example)', () => {
    const file = '    x();\n        a();\n';
    const { html, levels } = ok(applyEdits(file, [{ oldString: 'x();\n  a();', newString: 'x();\n  b();\n  a();' }]));
    expect(levels).toEqual(['indentation']);
    expect(html).toBe('    x();\n        b();\n        a();\n');
  });

  it('a replacement line indented like no oldString line falls back to the first line’s shift', () => {
    const { html } = ok(applyEdits('\t\tgo();\n', [{ oldString: '    go();', newString: '    go();\n  stop();' }]));
    expect(html).toBe('\t\tgo();\n\t\tstop();\n');
  });

  it('never guesses: the same lines at two indentations are refused', () => {
    const text = 'if (a) {\n  go();\n}\n    if (a) {\n      go();\n    }\n';
    expect(applyEdits(text, [{ oldString: '  if (a) {\n    go();\n  }', newString: 'x' }])).toMatchObject({
      ok: false,
      reason: 'ambiguous',
      matches: 2,
      level: 'indentation',
    });
  });

  it('an exact match wins over the tolerant levels: a unique exact match is applied even when the indentation level would see two', () => {
    const text = 'go();\n  go();\n';
    const { html, levels } = ok(applyEdits(text, [{ oldString: '  go();', newString: '  stop();' }]));
    expect(levels).toEqual(['exact']);
    expect(html).toBe('go();\n  stop();\n');
  });
});

describe('applyEdits — a tolerant level never lands inside a token (verify slice 2, finding 2)', () => {
  // The tolerant levels strip whitespace at LINE EDGES. Where the oldString itself has that
  // whitespace at its own first or last edge, the edge it names is a line edge — the match
  // must sit at the file line's first (last) non-blank character, or it is no match at all.
  it('indentation: an indented oldString does not match the tail of a longer line (color ≠ background-color)', () => {
    const text = '    background-color: red;\n    margin: 0;\n';
    const result = applyEdits(text, [{ oldString: '  color: red;\n  margin: 0;', newString: '  color: blue;\n  margin: 0;' }]);
    expect(result).toMatchObject({ ok: false, index: 0, reason: 'no-match', matches: 0 });
    if (result.ok) return;
    expect(result.nearest?.line).toBe(1);
    expect(result.nearest?.text).toContain('background-color: red;');
  });

  it('indentation: a one-line oldString with more indentation than the file does not match inside an identifier', () => {
    const result = applyEdits('  const subtotal = 1;\n', [{ oldString: '    total = 1;', newString: '    total = 2;' }]);
    expect(result).toMatchObject({ ok: false, reason: 'no-match' });
  });

  it('indentation: an oldString with its indentation dropped is whole lines too — its first line must start the file line', () => {
    // A model that drops indentation drops it on the first line as well: "total = 1;" is its
    // copy of a whole line, and the file has no such line. Reading it as "the tail of
    // `const subtotal = 1;`" would be the guess AC7 forbids.
    const text = '    const subtotal = 1;\n    render();\n';
    const result = applyEdits(text, [{ oldString: 'total = 1;\nrender();', newString: 'total = 2;\nrender();' }]);
    expect(result).toMatchObject({ ok: false, reason: 'no-match' });
  });

  it('line endings: an oldString ending in a space does not match where the file line goes on (1 ≠ 10)', () => {
    expect(applyEdits('const total = 10;\n', [{ oldString: 'const total = 1 ', newString: 'const total = 2 ' }])).toMatchObject({
      ok: false,
      reason: 'no-match',
    });
    expect(applyEdits('foo\tbar\n', [{ oldString: 'foo ', newString: 'baz ' }])).toMatchObject({ ok: false, reason: 'no-match' });
  });

  it('line endings: an oldString whose first line is only a space names a BLANK line — not the end of the line above', () => {
    const result = applyEdits('// keep this\nfoo();\nbar();  \n', [{ oldString: ' \nfoo();\nbar();', newString: 'init();\nbar();' }]);
    expect(result).toMatchObject({ ok: false, reason: 'no-match' });
    // …and where the file has that blank line, it lands.
    const blank = ok(applyEdits('// keep this\n\t\nfoo();\nbar();  \n', [{ oldString: ' \nfoo();\nbar();', newString: '\ninit();\nbar();' }]));
    expect(blank.levels).toEqual(['line-endings']);
    // The blank line it names is replaced whole, its tab with it.
    expect(blank.html).toBe('// keep this\n\ninit();\nbar();  \n');
    expect(ok(applyEdits('x\n   \nfoo  \nbar\n', [{ oldString: ' \nfoo\nbar', newString: 'FOO\nbar' }])).html).toBe('x\nFOO\nbar\n');
  });

  it('indentation: a match on the file’s very first line re-indents from that line', () => {
    const { html, levels } = ok(applyEdits('\n  a {\n      b;\n  }\n', [{ oldString: '\na {\n  b;\n}', newString: '\na {\n  c;\n}' }]));
    expect(levels).toEqual(['indentation']);
    expect(html).toBe('\n  a {\n      c;\n  }\n');
  });

  it('a stripped edge that IS the line edge still lands (the forgiveness is kept)', () => {
    const indented = ok(
      applyEdits('    color: red;\n    margin: 0;\n', [{ oldString: '\tcolor: red;\n\tmargin: 0;', newString: '\tcolor: blue;\n\tmargin: 0;' }]),
    );
    expect(indented.levels).toEqual(['indentation']);
    expect(indented.html).toBe('    color: blue;\n    margin: 0;\n');

    const trailing = ok(applyEdits('const total = 1;\t\nnext();\n', [{ oldString: 'const total = 1;  ', newString: 'const total = 2;' }]));
    expect(trailing.levels).toEqual(['line-endings']);
    expect(trailing.html).toBe('const total = 2;\t\nnext();\n');
  });

  it('the replacement is re-indented to the file even when the oldString opens with a blank line', () => {
    const { html, levels } = ok(applyEdits('x\n\n    a\n    b\n', [{ oldString: '\na\nb', newString: '\nq\nb' }]));
    expect(levels).toEqual(['indentation']);
    expect(html).toBe('x\n\n    q\n    b\n');
  });

  it('an end the oldString has no whitespace at is as free as at the exact level (it may stop mid-line)', () => {
    const crlf = APP.split('\n').join('\r\n');
    const lineEndings = ok(applyEdits(crlf, [{ oldString: 'count += 1;\n        render()', newString: 'count += 2;\n        draw()' }]));
    expect(lineEndings.levels).toEqual(['line-endings']);
    expect(lineEndings.html).toContain('count += 2;\r\n        draw();\r\n');

    const indentation = ok(applyEdits(APP, [{ oldString: 'function inc() {\n  count += 1', newString: 'function inc() {\n  count += 2' }]));
    expect(indentation.levels).toEqual(['indentation']);
    expect(indentation.html).toBe(APP.replace('count += 1', 'count += 2'));
  });
});

describe('applyEdits — a miss quotes the nearest candidate lines', () => {
  it('quotes the region whose lines best match the oldString, with its 1-based line number', () => {
    const result = applyEdits(APP, [{ oldString: 'function inc() {\n  count += 5;\n  render();\n}', newString: 'x' }]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no-match');
    expect(result.nearest?.line).toBe(8);
    expect(result.nearest?.text).toContain('function inc() {');
    expect(result.nearest?.text).toContain('count += 1;');
  });

  it('falls back to the most similar single line when no line matches outright', () => {
    const result = applyEdits(APP, [{ oldString: '<button id="incr" style="color:red">', newString: 'x' }]);
    if (result.ok) throw new Error('expected a miss');
    expect(result.nearest?.line).toBe(5);
    expect(result.nearest?.text).toContain('<button id="inc" style="color: red">');
  });

  it('quotes nothing when nothing in the file resembles the oldString', () => {
    const result = applyEdits(APP, [{ oldString: 'zzzz qqqq', newString: 'x' }]);
    if (result.ok) throw new Error('expected a miss');
    expect(result.nearest).toBeUndefined();
  });

  it('describeEditFailure names the edit, the reason and the quoted lines, and says nothing changed', () => {
    const edits: EditOp[] = [
      { oldString: 'color: red', newString: 'color: blue' },
      { oldString: 'function inc() {\n  count += 5;\n}', newString: 'x' },
    ];
    const result = applyEdits(APP, edits);
    if (result.ok) throw new Error('expected a miss');
    const tool = describeEditFailure(result, edits, 'tool');
    expect(tool).toMatch(/^Error: edit 2 did not match/);
    expect(tool).toContain('line 8');
    expect(tool).toContain('function inc() {');
    expect(tool).toContain('Nothing was changed.');
    const blocks = describeEditFailure(result, edits, 'blocks');
    expect(blocks).toMatch(/^Edit block 2 did not match/);
    expect(blocks).not.toContain('oldString');
  });
});

describe('parseEditBlocks — the framed tool-free grammar', () => {
  const block = (search: string, replace: string): string => [M.search, search, M.divider, replace, M.replace].join('\n');
  const framed = (...parts: string[]): string => [...parts, counted(parts)].join('\n');

  it('reads blocks in order, with prose and fences around them', () => {
    const reply = framed(`Sure — two changes:\n\n\`\`\`html\n${block('color: red', 'color: blue')}\n\`\`\`\n\nand\n\n${block('a\nb', '')}\n`);
    expect(parseEditBlocks(reply, T, 'either')).toEqual({
      edits: [
        { oldString: 'color: red', newString: 'color: blue' },
        { oldString: 'a\nb', newString: '' },
      ],
      incomplete: false,
    });
  });

  it('tolerates CRLF replies and marker runs of a different length', () => {
    const reply = [`<<<<<<<< SEARCH ${T}`, 'old', `========= ${T}`, 'new', `>>>>>>>> REPLACE ${T}`, END(1)].join('\r\n');
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [{ oldString: 'old', newString: 'new' }], incomplete: false });
  });

  it('a block cut off before its REPLACE marker makes the reply incomplete — and no partial edit list is offered', () => {
    const reply = `${block('one', 'uno')}\n${M.search}\ntwo\n${M.divider}\ndo`;
    // Cut there, the reply has no END line; with the END line written inside the block, it names the block.
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'no-end-line', line: 9 } });
    expect(parseEditBlocks([reply, END(2)].join('\n'), T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-block', line: 6 } });
  });

  it('prose with no blocks yields nothing — with no END line, or with one that counts none: a reply that never used the frame is not a change that went wrong', () => {
    expect(parseEditBlocks(framed('just chatting'), T, 'either')).toEqual({ edits: [], incomplete: false });
    expect(parseEditBlocks('just chatting', T, 'either')).toEqual({ edits: [], incomplete: false });
    expect(parseEditBlocks('', T, 'either')).toEqual({ edits: [], incomplete: false });
  });

  it('a divider line without the token is content, not a marker — in the REPLACE part and in the SEARCH part', () => {
    expect(parseEditBlocks(framed(block('x', 'a\n=======\nb')), T, 'either').edits).toEqual([{ oldString: 'x', newString: 'a\n=======\nb' }]);
    expect(parseEditBlocks(framed(block('Title\n=======', 'Heading\n=======')), T, 'either').edits).toEqual([{ oldString: 'Title\n=======', newString: 'Heading\n=======' }]);
  });

  it('a block that lost its REPLACE line is never closed by the NEXT block’s marker (verify slice 2, finding 1)', () => {
    const reply = framed(M.search, 'const a = 1;', M.divider, 'const a = 2;', M.search, 'const b = 1;', M.divider, 'const b = 2;', M.replace);
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'nested-marker', line: 5 } });
  });

  it('a block with no divider is not completed by a later block’s divider either', () => {
    const reply = framed(M.search, 'const a = 1;', M.replace, M.search, 'const b = 1;', M.divider, 'const b = 2;', M.replace);
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'missing-divider', line: 3 } });
  });

  it('a reply cut inside the next block’s opening marker is incomplete (verify slice 2, finding 5)', () => {
    for (const cut of ['<<<<<<< SEAR', '<<<<<<< ', '<<<<<<<', '<<<', '<<<<<<< SEAR\n', '<', M.search.slice(0, -3), M.search, `${M.search}\n`]) {
      expect(parseEditBlocks(`${block('one', 'uno')}\n\n${cut}`, T, 'either'), JSON.stringify(cut)).toEqual({
        edits: [],
        incomplete: true,
        fault: { reason: 'no-end-line', line: 7 },
      });
    }
  });

  it('prose after the last block does not read as a cut marker', () => {
    for (const end of ['Done.', 'a < b', '<<<<<<< SEARCHING for more', '<p>', '<', '<<<<<<<']) {
      expect(parseEditBlocks(framed(block('one', 'uno'), end), T, 'either'), end).toEqual({ edits: [{ oldString: 'one', newString: 'uno' }], incomplete: false });
    }
  });

  it('a reply that sends a whole document holds no edits, and is not incomplete', () => {
    const reply = framed(M.documentOpen, '<!doctype html>', '<html><body></body></html>', M.documentClose);
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: false });
  });
});

describe('parseEditBlocks — every block well-formed, or no edits and a named fault (verify slice 2 second pass, finding 1)', () => {
  const { search, divider, replace } = M;
  /** The marker stems: what a marker looks like without this turn's token. */
  const BARE = EDIT_BLOCK_MARKERS;
  const A = [search, 'const a = 1;', divider, 'const a = 2;', replace];
  const B = [search, 'const b = 1;', divider, 'const b = 2;', replace];
  const C = [search, 'const c = 1;', divider, 'const c = 2;', replace];
  const EDIT_A = { oldString: 'const a = 1;', newString: 'const a = 2;' };
  const EDIT_B = { oldString: 'const b = 1;', newString: 'const b = 2;' };
  const EDIT_C = { oldString: 'const c = 1;', newString: 'const c = 2;' };

  /** `lines`, then the END line of a model that counts what it framed: refused, naming `reason` on `line`. */
  function refused(lines: readonly string[], reason: string, line: number): void {
    expect(parseEditBlocks([...lines, counted(lines)].join('\n'), T, 'either'), lines.join(' / ')).toEqual({ edits: [], incomplete: true, fault: { reason, line } });
  }
  /** `lines`, then that END line: read as exactly `edits`. */
  function reads(lines: readonly string[], edits: readonly EditOp[]): void {
    expect(parseEditBlocks([...lines, counted(lines)].join('\n'), T, 'either'), lines.join(' / ')).toEqual({ edits, incomplete: false });
  }
  /** `lines`, then an END line that says `declared` blocks were sent: refused on that line — only `found` could be read. */
  function mismatch(lines: readonly string[], declared: number, found: number): void {
    expect(parseEditBlocks([...lines, END(declared)].join('\n'), T, 'either'), lines.join(' / ')).toEqual({
      edits: [],
      incomplete: true,
      fault: { reason: 'count-mismatch', line: lines.join('\n').split('\n').length + 1, declared, found },
    });
  }

  it('a block that lost its OWN opening line refuses the reply — the other blocks are not the whole change (the verifier’s first probe)', () => {
    refused([...A.slice(1), ...B], 'stray-marker', 2);
    refused([...A, ...B.slice(1)], 'stray-marker', 7);
    refused([...A, 'and', ...B.slice(1), '', ...C], 'stray-marker', 8);
  });

  it('an opener with anything else on its line is not an opener, and refuses the reply (the second probe)', () => {
    // Text after the token: the token stands in the middle of the line, so the line is text
    // and opens nothing — the divider under it has no block, the block above it no closing line.
    refused([...A, `${search} index.html`, ...B.slice(1)], 'stray-marker', 8);
    refused([`${search} index.html`, ...A.slice(1)], 'stray-marker', 3);
    refused([...A.slice(0, 4), `${replace} // done`], 'unclosed-block', 1);
    // Text before the token: the line still ends with the token, and is text all the same — no
    // line refuses for what it looks like. The block it was meant to open or close is damaged.
    refused([...A, `${BARE.search} index.html ${T}`, ...B.slice(1)], 'stray-marker', 8);
    refused([`${BARE.search} index.html ${T}`, ...A.slice(1)], 'stray-marker', 3);
    refused([...A.slice(0, 4), `${BARE.replace} done ${T}`], 'unclosed-block', 1);
    // Beside a complete block, a marker line with text after its token is prose like any other.
    reads([...A, `${replace} index.html`], [EDIT_A]);
  });

  it('a lost divider', () => {
    refused([search, 'const a = 1;', 'const a = 2;', replace], 'missing-divider', 4);
    refused([...A, search, 'const b = 1;', 'const b = 2;', replace, ...C], 'missing-divider', 9);
  });

  it('a lost closing line: before another block, before prose, at the end of the reply', () => {
    refused([...A.slice(0, 4), ...B], 'nested-marker', 5);
    refused([...A.slice(0, 4), 'That is the whole change.'], 'unclosed-block', 1);
    refused([...A, ...B.slice(0, 4)], 'unclosed-block', 6);
    refused([...A, ...B.slice(0, 2)], 'unclosed-block', 6);
  });

  it('markers out of order', () => {
    refused([replace, 'const a = 1;', divider, 'const a = 2;', search], 'stray-marker', 1);
    refused([search, 'const a = 1;', replace, 'const a = 2;', divider], 'missing-divider', 3);
    refused([divider, 'const a = 1;', search, 'const a = 2;', replace], 'stray-marker', 1);
    refused([...A, divider, replace, search], 'stray-marker', 6);
  });

  it('a nested or repeated marker', () => {
    refused([search, search, 'const a = 1;', divider, 'const a = 2;', replace], 'nested-marker', 2);
    refused([search, 'const a = 1;', divider, search, 'const a = 2;', replace], 'nested-marker', 4);
    refused([search, 'const a = 1;', divider, divider, 'const a = 2;', replace], 'repeated-divider', 4);
    refused([...A, replace], 'stray-marker', 6);
    refused([...A, replace, ...B], 'stray-marker', 6);
  });

  it('a marker line of THIS turn inside a SEARCH or REPLACE part is never content', () => {
    // A marker line of the turn is structure wherever it stands: a block's text cannot hold one.
    refused([search, 'keep', replace, divider, 'x', replace], 'missing-divider', 3);
    refused([search, 'x', divider, 'keep', search, replace], 'nested-marker', 5);
    // …the END line too, with its number or without.
    refused([search, END(1), divider, 'x', replace], 'unclosed-block', 1);
    refused([search, `END ${T}`, divider, 'x', replace], 'no-count', 2);
    // …the two DOCUMENT lines included: a block is never split by one, and never holds one.
    refused([search, 'x', M.documentOpen, divider, 'y', replace], 'nested-marker', 3);
    refused([search, 'x', divider, 'y', M.documentClose, replace], 'stray-marker', 5);
  });

  it('…and a marker WITHOUT the token inside a part is content: an app whose code holds the old grammar can be edited', () => {
    const body = [BARE.search, 'x', BARE.divider, 'y', BARE.replace, BARE.documentOpen, BARE.documentClose, '<<<<<<<', '>>>>>>>', 'END'];
    reads([search, ...body, divider, ...body.slice().reverse(), replace], [{ oldString: body.join('\n'), newString: body.slice().reverse().join('\n') }]);
    // So is a line that merely ENDS with the token and is none of the turn's lines: text, in a part as beside one.
    reads([search, 'x', divider, `<<<<<<< ${T}`, replace], [{ oldString: 'x', newString: `<<<<<<< ${T}` }]);
    reads([search, 'x', `// under ${T}`, divider, 'y', replace], [{ oldString: `x\n// under ${T}`, newString: 'y' }]);
  });

  it('stray marker lines outside any block', () => {
    refused(['Here:', replace], 'stray-marker', 2);
    // A line that ends with the token and is none of the turn's lines is prose beside a block, like any text…
    reads([...A, `<<<<<<< ${T}`, 'more prose'], [EDIT_A]);
    reads([...A, `>>>>>>> ${T}`, 'more prose'], [EDIT_A]);
    // …so a block whose opening line is spelled that way is damaged where its first true marker line stands.
    refused([...A, `<<<<<<< search ${T}`, 'x', divider, 'y', `>>>>>>> replace ${T}`], 'stray-marker', 8);
    refused([`>>>>>>> SEARCH ${T}`, 'x', divider, 'y', replace], 'stray-marker', 3);
    // A block whose markers are all too long, or all inside a markdown quote, is not dropped
    // in silence while the block beside it applies: two were sent and counted, one could be read.
    mismatch([...A, `<<<<<<<<<< SEARCH ${T}`, 'const b = 1;', `========== ${T}`, 'const b = 2;', `>>>>>>>>>> REPLACE ${T}`], 2, 1);
    mismatch([...A, ...B.map((line) => `> ${line}`)], 2, 1);
    // A divider outside any block: a block that lost both its marker lines leaves exactly this behind.
    refused([...A, 'const b = 1;', divider, 'const b = 2;'], 'stray-marker', 7);
    refused(['const b = 1;', divider, 'const b = 2;', ...A], 'stray-marker', 2);
    refused([...A, M.documentClose], 'stray-marker', 6);
  });

  it('text without the token is prose, whatever it looks like (ruling 2): a whole block that is not this turn’s stands beside the framed ones as text — and the END line’s number is what keeps that safe (ruling 8)', () => {
    // A reply whose END line counts the blocks it framed gets those blocks…
    reads([...A, BARE.search, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace], [EDIT_A]);
    reads([...A, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace], [EDIT_A]);
    reads([BARE.search, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace, ...A, ...C], [EDIT_A, EDIT_C]);
    // …and one whose END line counts the block that is not this turn’s gets nothing: it was sent, and could not be read.
    mismatch([...A, BARE.search, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace], 2, 1);
    mismatch([BARE.search, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace, ...A, ...C], 3, 2);
    mismatch([BARE.search, 'const b = 1;', BARE.divider, 'const b = 2;', BARE.replace], 1, 0);
  });

  it('a `=======` line without the token is a markdown underline — beside blocks too — and lookalike lines are prose', () => {
    expect(parseEditBlocks(`Summary\n=======\nAll good.\n${END(0)}`, T, 'either')).toEqual({ edits: [], incomplete: false });
    for (const line of ['<<<<<<< SEARCHING for more', '<<<<<<< HEAD', '>>>>>>> feature/replace', '==========', '=======', '> quoted', '<<<< four', 'a >>>>>>> REPLACE b', '<<<<<<<', '>>>>>>>', 'END', BARE.search, BARE.replace]) {
      reads([...A, line, ...B], [EDIT_A, EDIT_B]);
    }
  });

  it('cut after ANY line, a reply offers nothing: its END line never came', () => {
    const reply = [...A, ...B, ...C];
    // (With no line at all there is no reply: nothing, and nothing wrong.)
    expect(parseEditBlocks('', T, 'either')).toEqual({ edits: [], incomplete: false });
    for (let lines = 1; lines <= reply.length; lines += 1) {
      const parsed = parseEditBlocks(reply.slice(0, lines).join('\n'), T, 'either');
      expect(parsed, `${lines} lines`).toEqual({ edits: [], incomplete: true, fault: { reason: 'no-end-line', line: lines } });
    }
  });

  it('cut after ANY line and then ended, a reply offers exactly its whole blocks so far — or nothing, naming the open block', () => {
    const reply = [...A, ...B, ...C];
    const edits = [EDIT_A, EDIT_B, EDIT_C];
    for (let lines = 0; lines <= reply.length; lines += 1) {
      // (The END line says how many blocks stand whole above it.)
      const parsed = parseEditBlocks([...reply.slice(0, lines), END(Math.floor(lines / 5))].join('\n'), T, 'either');
      if (lines % 5 === 0) expect(parsed, `${lines} lines`).toEqual({ edits: edits.slice(0, lines / 5), incomplete: false });
      else expect(parsed, `${lines} lines`).toEqual({ edits: [], incomplete: true, fault: { reason: 'unclosed-block', line: lines - (lines % 5) + 1 } });
    }
  });

  it('with its END line written EARLY — after any line but the last — a reply is refused: the END line is last (ruling 3)', () => {
    const reply = [...A, ...B, ...C];
    for (let lines = 0; lines < reply.length; lines += 1) {
      // An END line that counts the blocks above it, written early…
      const parsed = parseEditBlocks([...reply.slice(0, lines), END(Math.floor(lines / 5)), ...reply.slice(lines)].join('\n'), T, 'either');
      // Inside a block the open block is named; between blocks, the marker line that follows the END line.
      const fault = lines % 5 === 0 ? { reason: 'marker-after-end', line: lines + 2 } : { reason: 'unclosed-block', line: lines - (lines % 5) + 1 };
      expect(parsed, `${lines} lines`).toEqual({ edits: [], incomplete: true, fault });
      // …and one that already says three: between blocks it is the count that is off, on the END line itself.
      const total = parseEditBlocks([...reply.slice(0, lines), END(3), ...reply.slice(lines)].join('\n'), T, 'either');
      const off = lines % 5 === 0 ? { reason: 'count-mismatch', line: lines + 1, declared: 3, found: lines / 5 } : fault;
      expect(total, `${lines} lines, END says 3`).toEqual({ edits: [], incomplete: true, fault: off });
    }
  });

  it('ONE marker line deleted, repeated, swapped for another, decorated or stripped of its token, anywhere in a three-block reply: never a partial edit list', () => {
    const reply = [...A, 'and', ...B, '', ...C];
    const markers = reply.flatMap((line, index) => (line === search || line === divider || line === replace ? [index] : []));
    expect(markers).toHaveLength(9);
    expect(parseEditBlocks([...reply, END(3)].join('\n'), T, 'either')).toEqual({ edits: [EDIT_A, EDIT_B, EDIT_C], incomplete: false });
    let variants = 0;
    for (const at of markers) {
      const marker = reply[at]!;
      const withLine = (...lines: string[]): string[] => [...reply.slice(0, at), ...lines, ...reply.slice(at + 1)];
      const damaged: [string, string[]][] = [
        ['deleted', withLine()],
        ['given a file name', withLine(`${marker} index.html`)],
        ...[search, divider, replace].filter((other) => other !== marker).map((other): [string, string[]] => [`swapped for ${other}`, withLine(other)]),
        // Under a frame a second divider of this turn is damage too: it carries the token, so it is not text.
        ['repeated', withLine(marker, marker)],
        ['in lower case', withLine(marker.toLowerCase())],
        ['stripped of its token', withLine(marker.slice(0, -(T.length + 1)))],
      ];
      for (const [what, lines] of damaged) {
        // (Three blocks were meant, and the END line says so.)
        const parsed = parseEditBlocks([...lines, END(3)].join('\n'), T, 'either');
        const label = `the marker on line ${at + 1} ${what}`;
        expect(parsed.edits, label).toEqual([]);
        expect(parsed.incomplete, label).toBe(true);
        expect(parsed.fault?.reason, label).toMatch(/^[a-z]+(-[a-z]+)+$/);
        expect(parsed.fault?.reason, label).not.toBe('no-end-line');
        expect(parsed.fault?.line, label).toBeGreaterThan(0);
        variants += 1;
      }
    }
    expect(variants).toBe(9 * 7);
  });

  it('EVERY sequence of up to 7 lines of markers, an END line and text parses as the grammar says: whole blocks, or a fault and nothing', () => {
    // The reference knows only the grammar — reply := (text | block)* [END text*], block :=
    // SEARCH text* DIVIDER text* REPLACE, every marker carrying the token — and nothing of the
    // parser: 97,656 replies, every way a marker line can be missing, extra or out of place.
    // A reply with no marker line at all holds no blocks and nothing wrong; one with blocks
    // needs its END line, and no marker line may follow that. (E is the END line of a model
    // that counts right: it says how many blocks stand whole above the first one. What a
    // number that is OFF does is replyCount.test.ts's.)
    const LINES = { S: search, D: divider, R: replace, t: 'x' } as const;
    type Kind = keyof typeof LINES | 'E';
    const KINDS: Kind[] = ['S', 'D', 'R', 'E', 't'];
    /** How many blocks `body` holds — lines with no END line among them — or -1 when the grammar refuses them. */
    function blocksOf(body: readonly Kind[]): number {
      let at = 0;
      let blocks = 0;
      while (at < body.length) {
        const kind = body[at];
        at += 1;
        if (kind === 't') continue;
        if (kind !== 'S') return -1;
        while (at < body.length && body[at] === 't') at += 1;
        if (at >= body.length || body[at] !== 'D') return -1;
        at += 1;
        while (at < body.length && body[at] === 't') at += 1;
        if (at >= body.length || body[at] !== 'R') return -1;
        at += 1;
        blocks += 1;
      }
      return blocks;
    }
    /** The lines before the first END line. */
    const bodyOf = (kinds: readonly Kind[]): readonly Kind[] => (kinds.includes('E') ? kinds.slice(0, kinds.indexOf('E')) : kinds);
    /** How many blocks the sequence holds, or -1 when the grammar refuses it. */
    function blocksIn(kinds: readonly Kind[]): number {
      const end = kinds.indexOf('E');
      if (end !== -1 && kinds.slice(end + 1).some((kind) => kind !== 't')) return -1;
      const blocks = blocksOf(bodyOf(kinds));
      return end === -1 && blocks > 0 ? -1 : blocks;
    }
    const spell = (kinds: readonly Kind[]): string => {
      const said = END(Math.max(0, blocksOf(bodyOf(kinds))));
      return kinds.map((kind) => (kind === 'E' ? said : LINES[kind])).join('\n');
    };

    let checked = 0;
    const wrong: string[] = [];
    for (let length = 0; length <= 7; length += 1) {
      for (let code = 0; code < 5 ** length; code += 1) {
        const kinds = Array.from({ length }, (_, index) => KINDS[Math.floor(code / 5 ** index) % 5]!);
        const parsed = parseEditBlocks(spell(kinds), T, 'either');
        const expected = blocksIn(kinds);
        const sound =
          expected === -1
            ? parsed.incomplete && parsed.edits.length === 0 && parsed.fault !== undefined && parsed.fault.line >= 1 && parsed.fault.line <= Math.max(1, length)
            : !parsed.incomplete && parsed.fault === undefined && parsed.edits.length === expected;
        const clean = parsed.edits.every((edit) => !`${edit.oldString}\n${edit.newString}`.includes(T));
        if (!sound || !clean) wrong.push(kinds.join(''));
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBe(97_656);
  });

  it('EVERY sequence of up to 6 lines of framed markers and UNFRAMED ones, then the END line: the unframed are text — in a block and beside one', () => {
    // u, d, r: the old grammar's SEARCH, divider and REPLACE lines — no token. They are text
    // wherever they stand: a block's part holds them, and beside blocks they are prose
    // (ruling 2: text without the token is prose, whatever it looks like). 55,987 replies.
    const LINES = { S: search, D: divider, R: replace, u: BARE.search, d: BARE.divider, r: BARE.replace } as const;
    type Kind = keyof typeof LINES;
    const KINDS: Kind[] = ['S', 'D', 'R', 'u', 'd', 'r'];
    const isText = (kind: Kind | undefined): boolean => kind === 'u' || kind === 'd' || kind === 'r';
    function blocksIn(kinds: readonly Kind[]): number {
      let at = 0;
      let blocks = 0;
      while (at < kinds.length) {
        const kind = kinds[at];
        at += 1;
        if (isText(kind)) continue;
        if (kind !== 'S') return -1;
        while (isText(kinds[at])) at += 1;
        if (kinds[at] !== 'D') return -1;
        at += 1;
        while (isText(kinds[at])) at += 1;
        if (kinds[at] !== 'R') return -1;
        at += 1;
        blocks += 1;
      }
      return blocks;
    }

    let checked = 0;
    const wrong: string[] = [];
    for (let length = 0; length <= 6; length += 1) {
      for (let code = 0; code < 6 ** length; code += 1) {
        const kinds = Array.from({ length }, (_, index) => KINDS[Math.floor(code / 6 ** index) % 6]!);
        const expected = blocksIn(kinds);
        // (The END line says how many framed blocks stand above it.)
        const parsed = parseEditBlocks([...kinds.map((kind) => LINES[kind]), END(Math.max(0, expected))].join('\n'), T, 'either');
        const sound =
          expected === -1
            ? parsed.incomplete && parsed.edits.length === 0 && parsed.fault !== undefined && parsed.fault.reason !== 'no-end-line'
            : !parsed.incomplete && parsed.fault === undefined && parsed.edits.length === expected;
        if (!sound) wrong.push(kinds.join(''));
        checked += 1;
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(checked).toBe(55_987);
  });

  it('an unframed document beside a block is prose, cut short or whole; a FRAMED one beside a block refuses the reply', () => {
    const reply = [...A, '', '<!doctype html>', '<html><body>', '<p>cut'].join('\n');
    expect(parseEditBlocks(reply, T, 'either')).toEqual({ edits: [], incomplete: true, fault: { reason: 'no-end-line', line: 9 } });
    // With its END line the reply is whole, and the page under the block is text — unfinished or finished.
    expect(parseEditBlocks([reply, END(1)].join('\n'), T, 'either')).toEqual({ edits: [EDIT_A], incomplete: false });
    expect(parseEditBlocks([reply, '</body></html>', END(1)].join('\n'), T, 'either')).toEqual({ edits: [EDIT_A], incomplete: false });
    // (Counted as a second unit, the unframed page is one more than could be read.)
    mismatch([reply, '</body></html>'], 2, 1);
    // One kind of unit per reply: blocks, or one document.
    refused([...A, M.documentOpen, '<!doctype html>', '<html><body></body></html>', M.documentClose], 'blocks-and-document', 6);
    refused([M.documentOpen, '<!doctype html>', '<html><body></body></html>', M.documentClose, ...A], 'blocks-and-document', 5);
  });

  it('a page’s own `=======` line is its text; a marker line of this turn is structure there too', () => {
    const page = ['<!doctype html>', '<html><body>', '<pre>', BARE.divider, '</pre>', '</body>', '</html>'];
    reads(page, []);
    // A block beside a quoted snippet, and a block in the middle of an unframed page: the
    // block is read, never the text around it.
    reads(['```html', ...page.slice(0, 2), '```', 'The change:', ...A], [EDIT_A]);
    reads([...page.slice(0, 3), ...A, ...page.slice(4)], [EDIT_A]);
    refused([...page.slice(0, 3), ...A.slice(1), ...page.slice(4)], 'stray-marker', 5);
    // (A line that ends with the token and is none of the turn's lines is the page's text too.)
    reads([...page.slice(0, 3), `${BARE.search} index.html ${T}`, ...page.slice(4)], []);
    refused([...page.slice(0, 3), ...A.slice(0, 4), ...page.slice(4)], 'unclosed-block', 4);
    // …while the old grammar's lines, with no token, are a page's text like any other.
    const shows = [...page.slice(0, 3), BARE.search, 'x', BARE.divider, 'y', BARE.replace, ...page.slice(4)];
    reads(shows, []);
    // In a DOCUMENT unit the same holds: the stems are the page's text, a marker line of this turn refuses.
    reads([M.documentOpen, ...shows, M.documentClose], []);
    refused([M.documentOpen, ...page.slice(0, 3), divider, ...page.slice(4), M.documentClose], 'stray-marker', 5);
    refused([M.documentOpen, ...page.slice(0, 3), ...A, ...page.slice(4), M.documentClose], 'nested-marker', 5);
  });
});
