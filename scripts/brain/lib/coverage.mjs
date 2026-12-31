// coverage.mjs — holds `brain/affected.json` to what the scan reads in the source: nothing
// undeclared, nothing declared that is gone.

import { isUnder } from './workspace.mjs';

const list = (value) => [value].flat();
const at = ({ file, line }) => `${file}:${line}`;

/** Whether patterns of an edge take in a path that the scan found (a directory needs its own, or one above). */
const takesIn = (patterns, path) =>
  patterns.some((pattern) => pattern === '.' || isUnder(path, pattern)) && !patterns.some((pattern) => pattern.startsWith('!') && isUnder(path, pattern.slice(1)));

const isNotEdge = (map, { from, to }) => map.notEdges.some((entry) => list(entry.from).includes(from) && list(entry.to).includes(to));

/** An edge as strong as the reference: what ships covers what tests, and what its package's legs run. */
function isStrongEnough(map, edge, { kind, file, from }) {
  if (edge.only) return kind === 'test' && file === `${from}/${edge.only}`;
  if (edge.kind === kind) return true;
  return edge.kind === 'source' && (kind === 'test' || (map.legs[kind]?.packages ?? []).includes(from));
}

/** References out of a package, and files that walk the root, that the map says nothing about. */
export function undeclared({ references, dynamic }, map) {
  const paths = references
    .filter((reference) => !takesIn(map.everything, reference.to) && !isNotEdge(map, reference))
    .filter((reference) => !map.edges.some((edge) => edge.from === reference.from && takesIn(edge.to, reference.to) && isStrongEnough(map, edge, reference)))
    .map((reference) => `${reference.from} -> ${reference.to} (${reference.kind}) at ${at(reference)}`);
  const walkers = dynamic
    .filter((file) => !(file in map.dynamic) && !map.edges.some((edge) => edge.only && file === `${edge.from}/${edge.only}`))
    .map((file) => `${file} joins the repo root to something the scan cannot read: say what in \`dynamic\`, and declare the edge`);
  return [...new Set([...paths, ...walkers])];
}

/** What a root check reads that would not make it run. */
export function undeclaredInputs(references, map) {
  return references
    .filter(({ from, to }) => {
      const { paths = [], sweeps = [], packages = [] } = map.checks[from];
      return !takesIn([...map.everything, ...paths, ...sweeps, ...packages], to);
    })
    .filter((reference) => !isNotEdge(map, reference))
    .map((reference) => `${reference.from} reads ${reference.to} at ${at(reference)}`);
}

/** Declarations with nothing behind them. */
export function staleEdges({ references, dynamic }, map, tree, packages) {
  const stale = [];
  const exists = (path) => path === '.' || tree.find(path) !== undefined || packages.some(({ dir }) => path === `${dir}/dist`);
  for (const { from, to, only, byHand } of map.edges) {
    if (only && !exists(`${from}/${only}`)) stale.push(`${from}/${only} is gone`);
    for (const path of to.map((entry) => entry.replace(/^!/, ''))) {
      if (!exists(path)) stale.push(`${from} -> ${path}: the path is gone`);
      else if (!byHand && !only && !references.some((reference) => reference.from === from && isUnder(reference.to, path))) stale.push(`${from} -> ${path}: nothing found reads it`);
    }
  }
  for (const entry of map.notEdges) {
    for (const from of list(entry.from)) {
      for (const to of list(entry.to)) if (!references.some((reference) => reference.from === from && reference.to === to)) stale.push(`notEdges ${from} -> ${to}: nothing names it`);
    }
  }
  for (const file of Object.keys(map.dynamic)) if (!dynamic.includes(file)) stale.push(`dynamic ${file}: it does not walk the root`);
  for (const [name, reads] of [...Object.entries(map.checks), ...Object.entries(map.legs)]) {
    for (const dir of reads.packages ?? []) if (!packages.some((pkg) => pkg.dir === dir)) stale.push(`${name}: ${dir} is not a package`);
  }
  return stale;
}
