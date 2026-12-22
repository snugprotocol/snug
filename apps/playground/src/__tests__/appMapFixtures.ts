// appMapFixtures.ts — the app shapes the map and the workspace tools are tested on
// (TASK-20261221-proven-updates AC14–AC16). Real shapes, not toy strings: a formatted Babel/JSX
// app as the builder writes them, the same app minified to one line, an app that carries a
// 200 KB inline image, and the damaged files a model can leave behind.

/** A formatted Babel/JSX app — the shape the knowledge base's template produces. */
export const BABEL_APP = [
  '<!DOCTYPE html>',
  '<html lang="en">',
  '<head>',
  '  <meta charset="utf-8" />',
  '  <title>Ledger</title>',
  '  <script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>',
  '  <script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>',
  '  <style>',
  '    body { margin: 0; }',
  '    .entry { color: red; }',
  '  </style>',
  '</head>',
  '<body>',
  '  <div id="root"></div>',
  '  <script type="text/babel">',
  '    const { useState } = React;',
  '    const FORMAT = /^\\d+(\\.\\d{1,2})?$/;',
  '    const OPENERS = /[{(]/g;',
  '',
  '    function useLedger(initial) {',
  '      const [rows, setRows] = useState(initial);',
  '      return { rows, add: (row) => setRows([...rows, row]) };',
  '    }',
  '',
  '    const Row = ({ row }) => (',
  '      <li className="entry">Don\'t lose {row.label} for {row.cents / 100}</li>',
  '    );',
  '',
  '    class Store {',
  '      constructor() { this.items = []; }',
  '    }',
  '',
  '    async function load() {',
  '      const note = `total: ${[1, 2].map((n) => `${n}`).join(", ")} }`;',
  '      const brace = `a ${note ? `{` : ""} b`;',
  '      return note; // not the end: }',
  '    }',
  '',
  '    function App() {',
  '      const ledger = useLedger([]);',
  '      return (',
  '        <main>',
  '          {/* the list */}',
  '          <ul>{ledger.rows.map((row) => <Row key={row.id} row={row} />)}</ul>',
  '          <button onClick={() => ledger.add({ id: 1 })}>Save changes</button>',
  '        </main>',
  '      );',
  '    }',
  '',
  '    ReactDOM.createRoot(document.getElementById("root")).render(<App />);',
  '  </script>',
  '</body>',
  '</html>',
].join('\n');

/** 1-based line of the first line of `BABEL_APP` that contains `text`. */
export function lineOfText(html: string, text: string): number {
  const at = html.indexOf(text);
  if (at === -1) throw new Error(`fixture: "${text}" is not in the file`);
  return html.slice(0, at).split('\n').length;
}

/** `count` base64 characters, deterministic and without a repeat short enough to look like text. */
export function base64Run(count: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; out.length < count; i++) out += alphabet[(i * 7 + (i >> 3)) % alphabet.length];
  return out;
}

export const DATA_URI_CHARS = 200_000;

/** An app with a 200 KB inline image in its markup and an inline font in its style. */
export function dataUriApp(): string {
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<style>',
    `@font-face { font-family: X; src: url(data:font/woff2;base64,${base64Run(4_000)}) format("woff2"); }`,
    'body { margin: 0; }',
    '</style>',
    '</head>',
    '<body>',
    `<img alt="logo" src="data:image/png;base64,${base64Run(DATA_URI_CHARS)}" />`,
    '<script>',
    'function start() {',
    '  document.title = "ready";',
    '}',
    `const SEED = [${Array.from({ length: 900 }, (_, i) => `{"id":${i},"label":"row ${i}","done":false}`).join(',')}];`,
    'start();',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
}

/** Plain-JS functions, minified: no line break anywhere. */
export function minifiedApp(functions = 120): string {
  const body = Array.from(
    { length: functions },
    (_, i) => `function f${i}(a,b){var c=a+b*${i};if(c>10){return"<p>"+c+"</p>"}return c/2}`,
  ).join('');
  return `<!doctype html><html><head><style>body{margin:0}.a{color:red}</style></head><body><div id="root"></div><script>${body}var state={n:0};f0(1,2);</script></body></html>`;
}

/** One line, and nothing at the top level to name: the whole script is one call. */
export function minifiedIife(chars = 30_000): string {
  let body = '';
  for (let i = 0; body.length < chars; i++) body += `var v${i}=${i};if(v${i}>3){log("x${i}")}`;
  return `<!doctype html><html><body><script>(function(){${body}})()</script></body></html>`;
}

/** Many lines, nothing named at the top level: everything sits inside one listener. */
export function wrappedApp(lines = 500): string {
  const inner = Array.from({ length: lines }, (_, i) => `  const value${i} = compute(${i});`);
  return ['<!DOCTYPE html>', '<html>', '<body>', '<script>', 'document.addEventListener("DOMContentLoaded", () => {', ...inner, '});', '</script>', '</body>', '</html>'].join('\n');
}

/** A formatted app of about `chars` characters: many components, each a dozen lines. */
export function largeApp(chars: number): string {
  const parts: string[] = ['<!DOCTYPE html>', '<html>', '<head>', '<style>', 'body { margin: 0; }', '</style>', '</head>', '<body>', '<div id="root"></div>', '<script type="text/babel">'];
  let size = 0;
  for (let i = 0; size < chars; i++) {
    const block = [
      `function Panel${i}({ items }) {`,
      `  const label = "panel ${i} isn't empty";`,
      '  const total = items.reduce((sum, item) => sum + item.cents, 0);',
      '  return (',
      '    <section className="panel">',
      `      <h2>{label} — {total / 100}</h2>`,
      '      {items.map((item) => <p key={item.id}>{item.label}</p>)}',
      '    </section>',
      '  );',
      '}',
      '',
    ].join('\n');
    parts.push(block);
    size += block.length + 1;
  }
  parts.push('ReactDOM.createRoot(document.getElementById("root")).render(<Panel0 items={[]} />);', '</script>', '</body>', '</html>');
  return parts.join('\n');
}
