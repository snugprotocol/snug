// fixtures/kitGraph.ts — the kit PAGE's module graph, for a test that must run on what the page
// carries rather than on the playground's own modules (TASK-20261221-proven-updates slice 16).
//
// The kit's unit tests resolve `@playground/…` to the playground's source: the swaps are a BUILD
// rule (`vite.config.ts`, `swapResolved`), so a test that imports a playground module gets the real
// one even where the page gets a stub. That is right for most files and wrong for a test whose
// question is "what does the kit do here?" — slice 5 swapped the start-up check out of the page and
// every kit test went on passing against the real one.
//
// `readKitSwaps` reads the ONE table out of the ONE config; `mockKitGraph` applies every entry of
// it to the calling test file's module registry, by resolved path, exactly as the build does. So a
// module the table swaps is the stub here too, and a module it does not swap is the real one. Call
// it BEFORE the first import of a playground module, and import those modules dynamically.

import { readFileSync } from 'node:fs';
import path from 'node:path';

const HOST = path.resolve(__dirname, '../../..');
const PLAYGROUND_SRC = path.resolve(HOST, '../playground/src');

export interface KitSwap {
  /** The module as the table names it: `playground:run/wasm.ts`, or a path from the host package. */
  key: string;
  /** The stub, from the host package: `src/stubs/wasm-locator.ts`. */
  target: string;
  /** Both as absolute paths — what the build swaps on. */
  real: string;
  stub: string;
}

/** Source with comments blanked — a swap is a line of the table, never a line of prose about one. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

/** Every entry of `swapResolved({ … })` in `apps/host/vite.config.ts`, in the table's order. */
export function readKitSwaps(): KitSwap[] {
  const config = stripComments(readFileSync(path.join(HOST, 'vite.config.ts'), 'utf8'));
  const start = config.indexOf('swapResolved({');
  if (start === -1) throw new Error('vite.config.ts has no swapResolved table');
  const table = config.slice(start, config.indexOf('}),', start));
  const swaps: KitSwap[] = [];
  for (const line of table.split('\n')) {
    if (!/^\s*\[/.test(line)) continue;
    const playground = /^\s*\[`\$\{playgroundSrc\}\/([^`]+)`\]\s*:\s*here\('\.\/([^']+)'\),?\s*$/.exec(line);
    const elsewhere = /^\s*\[here\('([^']+)'\)\]\s*:\s*here\('\.\/([^']+)'\),?\s*$/.exec(line);
    if (playground !== null) {
      swaps.push({ key: `playground:${playground[1]!}`, target: playground[2]!, real: path.join(PLAYGROUND_SRC, playground[1]!), stub: path.join(HOST, playground[2]!) });
    } else if (elsewhere !== null) {
      swaps.push({ key: elsewhere[1]!, target: elsewhere[2]!, real: path.resolve(HOST, elsewhere[1]!), stub: path.join(HOST, elsewhere[2]!) });
    } else {
      // A new way of spelling an entry must be taught here, never skipped: a skipped swap would
      // leave the real module in a graph this file calls the kit's.
      throw new Error(`kitGraph: an entry of the swap table is not in a form this reader knows: ${line.trim()}`);
    }
  }
  return swaps;
}

type DoMock = (path: string, factory: () => Promise<Record<string, unknown>>) => void;

/**
 * Make the calling file's module graph the kit page's: every swapped module resolves to its stub.
 * Pass the file's own `vi.doMock`. Answers the table, so a test can say what it ran on.
 */
export function mockKitGraph(doMock: DoMock): KitSwap[] {
  const swaps = readKitSwaps();
  for (const swap of swaps) doMock(swap.real, () => import(/* @vite-ignore */ swap.stub) as Promise<Record<string, unknown>>);
  return swaps;
}
