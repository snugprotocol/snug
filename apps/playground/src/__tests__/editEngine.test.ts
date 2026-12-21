// editEngine.test.ts — TASK-20261221-proven-updates AC7: ONE edit engine for every brain.
//
// `applyEdits` is unique-match-or-fail and atomic, with a matching LADDER: exact, then
// line-ending/trailing-whitespace-insensitive, then indentation-insensitive. A level applies
// only when EXACTLY ONE place matches at that level — the ladder forgives a model's
// whitespace, it never guesses between two places. A miss quotes the nearest candidate lines
// so the model can repair in the same turn.
//
// `parseEditBlocks` reads the tool-free grammar (SEARCH/REPLACE blocks) out of a reply; an
// opened block that never closes is a cut-off reply, never a partial edit.
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, applyEdits, describeEditFailure, parseEditBlocks, type EditOp } from '../agent/edits.js';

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
    expect(lineEndings.html).toContain('count += 2;\n        draw();\r\n');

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

describe('parseEditBlocks — the tool-free grammar', () => {
  const block = (search: string, replace: string): string =>
    [EDIT_BLOCK_MARKERS.search, search, EDIT_BLOCK_MARKERS.divider, replace, EDIT_BLOCK_MARKERS.replace].join('\n');

  it('reads blocks in order, with prose and fences around them', () => {
    const reply = `Sure — two changes:\n\n\`\`\`html\n${block('color: red', 'color: blue')}\n\`\`\`\n\nand\n\n${block('a\nb', '')}\n`;
    expect(parseEditBlocks(reply)).toEqual({
      edits: [
        { oldString: 'color: red', newString: 'color: blue' },
        { oldString: 'a\nb', newString: '' },
      ],
      incomplete: false,
    });
  });

  it('tolerates CRLF replies and marker runs of a different length', () => {
    const reply = ['<<<<<<<< SEARCH', 'old', '=========', 'new', '>>>>>>>> REPLACE'].join('\r\n');
    expect(parseEditBlocks(reply)).toEqual({ edits: [{ oldString: 'old', newString: 'new' }], incomplete: false });
  });

  it('a block cut off before its REPLACE marker makes the reply incomplete — and no partial edit list is offered', () => {
    const reply = `${block('one', 'uno')}\n${EDIT_BLOCK_MARKERS.search}\ntwo\n${EDIT_BLOCK_MARKERS.divider}\ndo`;
    expect(parseEditBlocks(reply)).toEqual({ edits: [], incomplete: true });
  });

  it('prose with no blocks yields nothing', () => {
    expect(parseEditBlocks('just chatting')).toEqual({ edits: [], incomplete: false });
  });

  it('a divider line inside the REPLACE part is content, not a marker', () => {
    expect(parseEditBlocks(block('x', 'a\n=======\nb')).edits).toEqual([{ oldString: 'x', newString: 'a\n=======\nb' }]);
  });

  it('a block that lost its REPLACE line is never closed by the NEXT block’s marker (verify slice 2, finding 1)', () => {
    const { search, divider, replace } = EDIT_BLOCK_MARKERS;
    const reply = [search, 'const a = 1;', divider, 'const a = 2;', search, 'const b = 1;', divider, 'const b = 2;', replace].join('\n');
    expect(parseEditBlocks(reply)).toEqual({ edits: [], incomplete: true });
  });

  it('a block with no divider is not completed by a later block’s divider either', () => {
    const { search, divider, replace } = EDIT_BLOCK_MARKERS;
    const reply = [search, 'const a = 1;', replace, search, 'const b = 1;', divider, 'const b = 2;', replace].join('\n');
    expect(parseEditBlocks(reply)).toEqual({ edits: [], incomplete: true });
  });

  it('a reply cut inside the next block’s opening marker is incomplete (verify slice 2, finding 5)', () => {
    for (const cut of ['<<<<<<< SEAR', '<<<<<<< ', '<<<<<<<', '<<<', '<<<<<<< SEAR\n', '<']) {
      expect(parseEditBlocks(`${block('one', 'uno')}\n\n${cut}`), JSON.stringify(cut)).toEqual({ edits: [], incomplete: true });
    }
  });

  it('prose after the last block does not read as a cut marker', () => {
    for (const end of ['Done.', 'a < b', '<<<<<<< SEARCHING for more', '<p>']) {
      expect(parseEditBlocks(`${block('one', 'uno')}\n${end}`), end).toEqual({ edits: [{ oldString: 'one', newString: 'uno' }], incomplete: false });
    }
  });
});
