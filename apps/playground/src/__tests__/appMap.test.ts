// appMap.test.ts — TASK-20261221-proven-updates AC16 (and the map half of AC14).
//
// `buildAppMap(html)` is what a brain gets INSTEAD of a file too large to send: the sections of
// the single-file app, the named top-level declarations inside its scripts, the long embedded
// data, each with a range and a size. These rows pin what makes that safe to rely on: the same
// html gives the same bytes; the scan follows HTML's own rules on the shapes apps really have
// (and on the damaged ones a model leaves behind) and never throws; a file with nothing to name
// still gets ranges; the map is bounded whatever the file holds; and a budget is met by
// coarsening, never by cutting an entry in half. That every range is READABLE is pinned in
// `workspaceTools.test.ts`, against the reader itself.

import { describe, expect, it } from 'vitest';

import { APP_MAP_LIMITS, buildAppMap, findInMap, mapNames, renderAppMap, type AppMap, type AppMapRange } from '../agent/appMap.js';
import { BABEL_APP, DATA_URI_CHARS, base64Run, dataUriApp, largeApp, lineOfText, minifiedApp, minifiedIife, wrappedApp } from './appMapFixtures.js';

const names = (map: AppMap): string[] => map.sections.map((section) => section.name);
const entryNames = (map: AppMap, section: string): string[] => map.sections.find((s) => s.name === section)?.entries.map((entry) => entry.name) ?? [];

/** The text a range names, cut straight from the file — the test's own ruler, not the reader's. */
function textOf(html: string, range: AppMapRange): string {
  const lines = html.split('\n');
  if (range.startChar !== undefined && range.endChar !== undefined) {
    return (lines[range.startLine - 1] as string).slice(range.startChar - 1, range.endChar);
  }
  return lines.slice(range.startLine - 1, range.endLine).join('\n');
}

function allRanges(map: AppMap): Array<AppMapRange & { name: string }> {
  return [...map.sections, ...map.sections.flatMap((section) => section.entries), ...map.opaque];
}

describe('buildAppMap — deterministic and pure (AC16)', () => {
  it.each([
    ['a Babel app', BABEL_APP],
    ['a minified one-liner', minifiedApp()],
    ['an app with a 200 KB data URI', dataUriApp()],
  ])('%s: the same html gives the same map bytes, and the same rendering', (_label, html) => {
    const first = buildAppMap(html);
    const second = buildAppMap(html);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(renderAppMap(second, 100_000)).toBe(renderAppMap(first, 100_000));
    // Plain data: it survives a JSON round trip unchanged, so it can be compared, logged, sent.
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
  });

  it('counts the file: its lines and its characters', () => {
    const map = buildAppMap(BABEL_APP);
    expect(map.lines).toBe(BABEL_APP.split('\n').length);
    expect(map.chars).toBe(BABEL_APP.length);
  });

  it('every name in a map is unique', () => {
    for (const html of [BABEL_APP, minifiedApp(), dataUriApp(), wrappedApp()]) {
      const all = mapNames(buildAppMap(html));
      expect(new Set(all).size).toBe(all.length);
    }
  });
});

describe('the section scan — a Babel JSX app (AC16)', () => {
  const map = buildAppMap(BABEL_APP);

  it('finds the markup, each style and each script, in file order', () => {
    expect(names(map)).toEqual(['markup-1', 'script-1', 'script-2', 'style-1', 'markup-2', 'script-3', 'markup-3']);
    expect(map.sections.map((section) => section.kind)).toEqual(['markup', 'script', 'script', 'style', 'markup', 'script', 'markup']);
  });

  it('labels a script by what its tag says: its src, or its type', () => {
    expect(map.sections[1]?.label).toContain('react.production.min.js');
    expect(map.sections[5]?.label).toContain('text/babel');
  });

  it('gives each section the lines it really sits on', () => {
    const style = map.sections[3] as AppMapRange;
    expect(style.startLine).toBe(lineOfText(BABEL_APP, '<style>'));
    expect(style.endLine).toBe(lineOfText(BABEL_APP, '</style>'));
    expect(textOf(BABEL_APP, style)).toContain('.entry { color: red; }');
    const babel = map.sections[5] as AppMapRange;
    expect(babel.startLine).toBe(lineOfText(BABEL_APP, '<script type="text/babel">'));
    expect(babel.endLine).toBe(lineOfText(BABEL_APP, '  </script>\n</body>'));
  });

  it('names the top-level declarations and components of the Babel script, in order', () => {
    expect(entryNames(map, 'script-3')).toEqual(['FORMAT', 'OPENERS', 'useLedger', 'Row', 'Store', 'load', 'App']);
    const kinds = map.sections[5]?.entries.map((entry) => entry.kind);
    expect(kinds).toEqual(['const', 'const', 'function', 'component', 'class', 'function', 'component']);
  });

  it('does not name what is not at the top level: a const inside a function, a destructuring', () => {
    const all = mapNames(map);
    for (const inner of ['rows', 'ledger', 'note', 'useState']) expect(all, inner).not.toContain(inner);
  });

  it('gives each declaration its own lines: from its first line to the end of its statement', () => {
    const app = findInMap(map, 'App') as AppMapRange;
    expect(app.startLine).toBe(lineOfText(BABEL_APP, 'function App()'));
    const text = textOf(BABEL_APP, app);
    expect(text.trimStart().startsWith('function App() {')).toBe(true);
    expect(text.trimEnd().endsWith('}')).toBe(true);
    expect(text).not.toContain('createRoot');

    const row = findInMap(map, 'Row') as AppMapRange;
    expect(textOf(BABEL_APP, row).trimEnd().endsWith(');')).toBe(true);
    // An apostrophe in JSX text, a `}` in a comment and in a template's text: none moved a boundary.
    const load = findInMap(map, 'load') as AppMapRange;
    expect(load.endLine).toBe(lineOfText(BABEL_APP, 'return note;') + 1);
    expect((findInMap(map, 'FORMAT') as AppMapRange).endLine).toBe(lineOfText(BABEL_APP, 'const FORMAT'));
  });

  it('code written without semicolons: a statement ends at a line break that nothing continues', () => {
    const html = ['<script>', 'const a = 1', 'const fn = () => {', '  return a', '}', 'let chained = fetch(a)', '  .then((r) => r)', '', 'var sum = a +', '  2', 'function tail() {}', 'tail()', '</script>'].join('\n');
    const script = buildAppMap(html).sections[0];
    expect(script?.entries.map((entry) => [entry.name, entry.startLine, entry.endLine])).toEqual([
      ['a', 2, 2],
      ['fn', 3, 5],
      ['chained', 6, 7],
      ['sum', 9, 10],
      ['tail', 11, 11],
    ]);
  });

  it('a regex literal and a template with an unbalanced bracket in them do not move the top level', () => {
    // BABEL_APP holds both: `/[{(]/g` and a template whose inner template is `{`.
    expect(findInMap(map, 'OPENERS')?.endLine).toBe(lineOfText(BABEL_APP, 'const OPENERS'));
    expect(findInMap(map, 'load')?.endLine).toBe(lineOfText(BABEL_APP, 'return note;') + 1);
    expect(mapNames(map)).toContain('App');
  });

  it('CRLF: the same sections, names and line numbers as the LF file', () => {
    const crlf = buildAppMap(BABEL_APP.replace(/\n/g, '\r\n'));
    const strip = (m: AppMap) => allRanges(m).map((range) => [range.name, range.startLine, range.endLine]);
    expect(strip(crlf)).toEqual(strip(map));
    expect(crlf.lines).toBe(map.lines);
  });
});

describe('the section scan — the edges of HTML (AC16)', () => {
  it('an escaped </script> inside a string does not end the script', () => {
    const html = '<html><body>\n<script>\nconst tag = "<\\/script>";\nfunction after() { return tag; }\n</script>\n</body></html>';
    const map = buildAppMap(html);
    expect(names(map)).toEqual(['markup-1', 'script-1', 'markup-2']);
    expect(entryNames(map, 'script-1')).toEqual(['tag', 'after']);
  });

  it('a raw </script> inside a string ends the script there — as the browser reads it — and the scan goes on', () => {
    const html = '<html><body>\n<script>\nconst tag = "</script>";\nfunction lost() {}\n</script>\n<style>\nbody { margin: 0; }\n</style>\n</body></html>';
    const map = buildAppMap(html);
    expect(map.sections[1]?.kind).toBe('script');
    expect(map.sections[1]?.endLine).toBe(3);
    // What follows is markup to a browser; the style after it is still found.
    expect(map.sections.map((section) => section.kind)).toEqual(['markup', 'script', 'markup', 'style', 'markup']);
  });

  it('a script-looking tag inside a comment is markup', () => {
    const map = buildAppMap('<html>\n<!-- <script>function ghost() {}</script> -->\n<body></body></html>');
    expect(map.sections.map((section) => section.kind)).toEqual(['markup']);
    expect(mapNames(map)).not.toContain('ghost');
  });

  it('a tag that merely starts with "script" is markup', () => {
    const map = buildAppMap('<html><body>\n<scripted>function ghost() {}</scripted>\n<stylesheet>x</stylesheet>\n</body></html>');
    expect(map.sections.map((section) => section.kind)).toEqual(['markup']);
  });

  it('tag names and closers match in any case, and a `>` inside a quoted attribute does not close the tag', () => {
    const map = buildAppMap('<HTML>\n<SCRIPT data-x="a>b" TYPE="text/babel">\nfunction Shout() {}\n</SCRIPT >\n<Style>\nb{}\n</STYLE>\n</HTML>');
    expect(map.sections.map((section) => section.kind)).toEqual(['markup', 'script', 'style', 'markup']);
    expect(entryNames(map, 'script-1')).toEqual(['Shout']);
  });

  it('a script that is not JavaScript is a section with no declarations', () => {
    const map = buildAppMap('<html>\n<script type="application/json">\n{"function": "class Fake {}"}\n</script>\n<script type="importmap">\n{}\n</script>\n</html>');
    expect(map.sections.filter((section) => section.kind === 'script').map((section) => section.entries)).toEqual([[], []]);
  });

  it.each([
    ['an unclosed script', '<html><body>\n<script>\nfunction open() {}\n'],
    ['an unclosed style', '<html><head>\n<style>\nbody { margin: 0; }\n'],
    ['an unclosed comment', '<html>\n<!-- never closed\n<script>function a() {}</script>\n'],
    ['a script tag cut before its >', '<html><body>\n<script type="text/babel'],
    ['an unclosed string, template and brace', '<script>\nfunction a() {\n  const s = `open ${ {\n'],
    ['only whitespace', ' \n\t\n'],
    ['one character', '<'],
  ])('%s: the map is still total and nothing throws', (_label, html) => {
    const map = buildAppMap(html);
    expect(map.chars).toBe(html.length);
    for (const range of allRanges(map)) {
      expect(range.startLine).toBeGreaterThanOrEqual(1);
      expect(range.endLine).toBeLessThanOrEqual(Math.max(1, map.lines));
      expect(range.endLine).toBeGreaterThanOrEqual(range.startLine);
    }
  });

  it('an unclosed script runs to the end of the file and its declarations are still named', () => {
    const map = buildAppMap('<html><body>\n<script>\nfunction open() {}\nconst late = 1;\n');
    expect(map.sections.at(-1)?.kind).toBe('script');
    expect(entryNames(map, 'script-1')).toEqual(['open', 'late']);
  });

  it('the empty file is an empty map', () => {
    expect(buildAppMap('')).toEqual({ lines: 0, chars: 0, sections: [], opaque: [] });
    expect(renderAppMap(buildAppMap(''), 1000)).toMatch(/empty/i);
  });
});

describe('embedded data is an opaque, sized span (AC16, binding list)', () => {
  const html = dataUriApp();
  const map = buildAppMap(html);

  it('a 200 KB data URI, an inline font and a long JSON literal are each listed with their size', () => {
    expect(map.opaque.map((span) => span.kind)).toEqual(['data-uri', 'data-uri', 'json']);
    expect(map.opaque.map((span) => span.name)).toEqual(['data-1', 'data-2', 'data-3']);
    const image = map.opaque[1] as AppMapRange & { label: string };
    expect(image.label).toBe('data:image/png;base64');
    expect(image.chars).toBeGreaterThanOrEqual(DATA_URI_CHARS);
    expect(image.chars).toBeLessThan(DATA_URI_CHARS + 40);
    expect(textOf(html, image).startsWith('data:image/png;base64,')).toBe(true);
    expect(textOf(html, map.opaque[2] as AppMapRange).startsWith('[{"id":0')).toBe(true);
    expect(textOf(html, map.opaque[2] as AppMapRange).endsWith('}]')).toBe(true);
  });

  it('the map of a file that is mostly data stays small, and says the data is there', () => {
    const rendered = renderAppMap(map, 100_000);
    expect(rendered.length).toBeLessThan(2_000);
    expect(rendered).toContain('data-2');
    expect(rendered).toContain('data:image/png;base64');
    expect(rendered).not.toContain(base64Run(64));
  });

  it('a bare base64 run in a string is opaque; long minified CODE is not', () => {
    const font = buildAppMap(`<script>\nconst FONT = "${base64Run(3_000)}";\n</script>`);
    expect(font.opaque.map((span) => span.kind)).toEqual(['base64']);
    expect(buildAppMap(minifiedApp()).opaque).toEqual([]);
    expect(buildAppMap(minifiedIife()).opaque).toEqual([]);
  });

  it('short data is not opaque: a small icon stays readable in place', () => {
    const map = buildAppMap(`<img src="data:image/png;base64,${base64Run(200)}">\n<script>const xs = [1, 2, 3];</script>`);
    expect(map.opaque).toEqual([]);
  });

  it('an object that holds code is not data', () => {
    const line = `const handlers = {${Array.from({ length: 300 }, (_, i) => `h${i}:function(){return ${i}}`).join(',')}};`;
    expect(buildAppMap(`<script>\n${line}\n</script>`).opaque).toEqual([]);
    // Nor is one whose values are names: that is a table of references, not of data.
    const lookup = `const lookup = {${Array.from({ length: 400 }, (_, i) => `k${i}:handler${i}`).join(',')}};`;
    expect(lookup.length).toBeGreaterThan(APP_MAP_LIMITS.jsonMinChars);
    expect(buildAppMap(`<script>\n${lookup}\n</script>`).opaque).toEqual([]);
    // The same shape with values that ARE data is.
    const table = `const table = {${Array.from({ length: 400 }, (_, i) => `k${i}:"v${i}"`).join(',')}};`;
    expect(buildAppMap(`<script>\n${table}\n</script>`).opaque.map((data) => data.kind)).toEqual(['json']);
  });
});

describe('fallbacks — a file with nothing to name still gets ranges (AC16)', () => {
  it('no top-level names: the script is cut into fixed parts that tile it, by lines', () => {
    const html = wrappedApp(500);
    const map = buildAppMap(html);
    const script = map.sections.find((section) => section.kind === 'script');
    expect(script).toBeDefined();
    const parts = script?.entries ?? [];
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.kind === 'part')).toBe(true);
    expect(parts[0]?.startLine).toBe(script?.startLine);
    expect(parts.at(-1)?.endLine).toBe(script?.endLine);
    for (let i = 1; i < parts.length; i++) expect(parts[i]?.startLine).toBe((parts[i - 1]?.endLine ?? 0) + 1);
    for (const part of parts) expect(part.endLine - part.startLine + 1).toBeLessThanOrEqual(APP_MAP_LIMITS.chunkLines);
  });

  it('a large markup section is cut into parts too; a small one is not', () => {
    const rows = Array.from({ length: 600 }, (_, i) => `<p>row ${i}</p>`).join('\n');
    const map = buildAppMap(`<html><body>\n${rows}\n</body></html>`);
    expect(map.sections[0]?.entries.length).toBeGreaterThan(1);
    expect(buildAppMap(BABEL_APP).sections[0]?.entries).toEqual([]);
  });

  it('a one-line file: every range is a character range on line 1', () => {
    const html = minifiedApp();
    expect(html).not.toContain('\n');
    const map = buildAppMap(html);
    expect(map.lines).toBe(1);
    expect(map.sections.map((section) => section.kind)).toEqual(['markup', 'style', 'markup', 'script', 'markup']);
    for (const range of allRanges(map)) {
      expect(range.startLine).toBe(1);
      expect(range.endLine).toBe(1);
      expect(range.startChar).toBeGreaterThanOrEqual(1);
      expect(range.endChar).toBeLessThanOrEqual(html.length);
      expect(range.chars).toBe((range.endChar as number) - (range.startChar as number) + 1);
    }
    const style = map.sections[1] as AppMapRange;
    expect(textOf(html, style)).toBe('<style>body{margin:0}.a{color:red}</style>');
  });

  it('a one-line file with top-level functions names them, each with its own characters', () => {
    const html = minifiedApp(40);
    const map = buildAppMap(html);
    const script = map.sections[3];
    expect(script?.entries.map((entry) => entry.name).slice(0, 3)).toEqual(['f0', 'f1', 'f2']);
    const f1 = findInMap(map, 'f1') as AppMapRange;
    expect(textOf(html, f1)).toBe('function f1(a,b){var c=a+b*1;if(c>10){return"<p>"+c+"</p>"}return c/2}');
    expect(mapNames(map)).toContain('state');
  });

  it('a one-line file with nothing to name is cut into character parts that tile the script', () => {
    const html = minifiedIife(30_000);
    const map = buildAppMap(html);
    const script = map.sections.find((section) => section.kind === 'script');
    const parts = script?.entries ?? [];
    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0]?.startChar).toBe(script?.startChar);
    expect(parts.at(-1)?.endChar).toBe(script?.endChar);
    for (let i = 1; i < parts.length; i++) expect(parts[i]?.startChar).toBe((parts[i - 1]?.endChar ?? 0) + 1);
    for (const part of parts) expect(part.chars).toBeLessThanOrEqual(APP_MAP_LIMITS.chunkChars);
  });

  it('a character part never starts or ends inside a surrogate pair', () => {
    const html = `<script>(function(){${'log("😀😀😀😀😀😀😀");'.repeat(1500)}})()</script>`;
    const map = buildAppMap(html);
    const parts = map.sections[0]?.entries ?? [];
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(textOf(html, part))).toBe(false);
  });
});

describe('the map is size-capped whatever the file holds (AC16)', () => {
  it('up to the cap every declaration is named', () => {
    const body = Array.from({ length: APP_MAP_LIMITS.maxEntries }, (_, i) => `function fn${i}() { return ${i}; }`).join('\n');
    const entries = buildAppMap(`<script>\n${body}\n</script>`).sections[0]?.entries ?? [];
    expect(entries.length).toBe(APP_MAP_LIMITS.maxEntries);
    expect(entries.at(-1)?.name).toBe(`fn${APP_MAP_LIMITS.maxEntries - 1}`);
  });

  it('the cap is the MAP’s: a second script that would pass it is cut into parts, the first keeps its names', () => {
    const script = (prefix: string, count: number): string => `<script>\n${Array.from({ length: count }, (_, i) => `function ${prefix}${i}() { return ${i}; }`).join('\n')}\n</script>`;
    const map = buildAppMap(`${script('a', APP_MAP_LIMITS.maxEntries - 10)}\n${script('b', 500)}`);
    expect(map.sections[0]?.entries.length).toBe(APP_MAP_LIMITS.maxEntries - 10);
    expect(map.sections[1]?.entries.every((entry) => entry.kind === 'part')).toBe(true);
    expect(map.sections[1]?.entries.length).toBeGreaterThan(1);
  });

  it('past the cap the declarations of a section become parts, and the parts are bounded too', () => {
    const body = Array.from({ length: APP_MAP_LIMITS.maxEntries + 1 }, (_, i) => `function fn${i}() {\n  return ${i};\n}${'\n'.repeat(12)}`).join('\n');
    const map = buildAppMap(`<script>\n${body}\n</script>`);
    const entries = map.sections[0]?.entries ?? [];
    expect(entries.every((entry) => entry.kind === 'part')).toBe(true);
    expect(entries.length).toBeLessThanOrEqual(APP_MAP_LIMITS.maxPartsPerSection);
    expect(entries.length).toBeGreaterThan(APP_MAP_LIMITS.maxPartsPerSection / 2);
    // Coarsened, not cut: the parts still cover the whole section.
    expect(entries[0]?.startLine).toBe(map.sections[0]?.startLine);
    expect(entries.at(-1)?.endLine).toBe(map.sections[0]?.endLine);
  });

  it('hundreds of script tags: the sections are bounded and the last one runs to the end of the file', () => {
    const html = `<html>\n${Array.from({ length: 300 }, (_, i) => `<script>var s${i} = ${i};</script>\n<p>${i}</p>`).join('\n')}\n</html>`;
    const map = buildAppMap(html);
    expect(map.sections.length).toBeLessThanOrEqual(APP_MAP_LIMITS.maxSections);
    expect(map.sections.at(-1)?.endLine).toBe(map.lines);
  });

  it('thousands of data spans: the list is bounded', () => {
    const html = Array.from({ length: APP_MAP_LIMITS.maxOpaque + 50 }, () => `<img src="data:image/png;base64,${base64Run(520)}">`).join('\n');
    expect(buildAppMap(html).opaque.length).toBe(APP_MAP_LIMITS.maxOpaque);
  });

  it('names and labels taken from the app are clamped and carry no line break', () => {
    const long = 'x'.repeat(500);
    const map = buildAppMap(`<script src="https://unpkg.com/${long}\u2028/a.js" type="text/babel"></script>\n<script>\nfunction ${long}() {}\n</script>`);
    for (const section of map.sections) {
      expect(section.label.length).toBeLessThanOrEqual(APP_MAP_LIMITS.labelChars);
      expect(section.label).not.toMatch(/[\n\r\u2028\u2029]/);
    }
    for (const name of mapNames(map)) expect(name.length).toBeLessThanOrEqual(APP_MAP_LIMITS.nameChars);
  });
});

describe('renderAppMap — a budget is met by coarsening, never by cutting (AC16)', () => {
  const map = buildAppMap(largeApp(120_000));
  const full = renderAppMap(map, 1_000_000);

  it('with room, every section and every declaration is a line of its own', () => {
    for (const name of mapNames(map)) expect(full).toContain(name);
    expect(full.split('\n')[0]).toMatch(/^App file: \d+ lines, \d+ characters/);
  });

  it('never exceeds the budget, at any budget', () => {
    for (let budget = 0; budget <= full.length + 200; budget += 97) {
      expect(renderAppMap(map, budget).length, `budget ${budget}`).toBeLessThanOrEqual(budget);
    }
  });

  it('a smaller budget gives a coarser map, never a cut one: every line is whole', () => {
    const complete = /^(App file: .*|Ranges: .*|Embedded data.*|\S.* · L\d+.*|\s+\S.* · \S.*|\s+L\d+.*)$/;
    const seen = new Set<string>();
    for (const budget of [full.length, 4_000, 1_500, 600, 300, 150]) {
      const rendered = renderAppMap(map, budget);
      seen.add(rendered);
      if (rendered === '') continue;
      for (const line of rendered.split('\n')) expect(line, `budget ${budget}`).toMatch(complete);
      // A range that is cut would end in a dash or a bare "L": none does.
      expect(rendered).not.toMatch(/[–L]$/m);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it('coarser never means longer', () => {
    let last = Infinity;
    for (const budget of [full.length, 4_000, 1_500, 600, 300, 150, 40, 0]) {
      const length = renderAppMap(map, budget).length;
      expect(length).toBeLessThanOrEqual(last);
      last = length;
    }
  });

  it('a budget too small for even the one-line summary answers the empty string', () => {
    expect(renderAppMap(map, 10)).toBe('');
    expect(renderAppMap(map, -5)).toBe('');
    expect(renderAppMap(map, Number.NaN)).toBe('');
  });

  it('a coarsened map still says how much it left out', () => {
    const coarse = renderAppMap(map, 600);
    expect(coarse).toMatch(/\d+ declarations/);
  });

  it('a budget is used, not merely met: the rendering fills most of what it is given', () => {
    for (const budget of [8_000, 4_000, 2_000, 1_000]) {
      expect(renderAppMap(map, budget).length, `budget ${budget}`).toBeGreaterThan(budget / 2);
    }
  });

  it('a group of entries names what it covers: all of a few, the first and last of many', () => {
    const grouped = renderAppMap(map, 4_000);
    expect(grouped).toMatch(/^ {2}L\d+–L\d+ · \d+ declarations: Panel\d+ … Panel\d+$/m);
    const pairs = renderAppMap(buildAppMap(largeApp(8_000)), 900);
    expect(pairs).toMatch(/^ {2}L\d+–L\d+ · [234] declarations: Panel\d+(, Panel\d+)+$/m);
  });
});

describe('performance — linear, tens of milliseconds for 1 MB (AC16)', () => {
  const best = (run: () => void): number => {
    let fastest = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      run();
      fastest = Math.min(fastest, performance.now() - start);
    }
    return fastest;
  };

  it('maps a 1 MB app well inside a second, and 4 MB in about four times as long', () => {
    const one = largeApp(1_000_000);
    const four = largeApp(4_000_000);
    const tOne = best(() => buildAppMap(one));
    const tFour = best(() => buildAppMap(four));
    expect(tOne).toBeLessThan(1_000);
    // Quadratic would be 16×; the floor keeps a 2 ms run from making the ratio noise.
    expect(tFour).toBeLessThan(8 * Math.max(tOne, 10));
  });

  it.each([
    ['open brackets', '['.repeat(1_000_000)],
    ['open braces', `<script>${'{'.repeat(1_000_000)}`],
    ['quotes', `<script>${"'".repeat(1_000_000)}`],
    ['backticks and ${', `<script>${'`${'.repeat(330_000)}`],
    ['angle brackets', '<'.repeat(1_000_000)],
    ['script openers', '<script>'.repeat(125_000)],
    ['data: prefixes', 'data:image/png;base64,'.repeat(45_000)],
    ['json that fails late, nested', `<script>x=${'[1,'.repeat(300_000)}f()`],
    ['one base64 run', base64Run(1_000_000)],
    ['regex-looking slashes', `<script>${'=/[/'.repeat(250_000)}`],
    ['white space after `function`', `<script>export default function${' '.repeat(1_000_000)}(){}</script>`],
    ['line breaks after `function*`', `<script>function*${'\n'.repeat(1_000_000)}(){}</script>`],
  ])('hostile to the scanner — 1 MB of %s — still returns promptly', (_label, html) => {
    const start = performance.now();
    const map = buildAppMap(html);
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(map.chars).toBe(html.length);
    expect(renderAppMap(map, 2_000).length).toBeLessThanOrEqual(2_000);
  });
});
