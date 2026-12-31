// affected.mjs — which checks a change needs, and running them.
//
// The workspace graph says which packages depend on a changed one. `brain/affected.json`
// says the rest: what a package reads outside itself, what each root check reads, which gate
// leg covers what. Tests hold that file to the source (`lib/edges.mjs`, `lib/coverage.mjs`).
// A path that nothing there names selects everything.
//
// brain/affected.json:
//   everything  root files whose change reaches every package
//   nothing     paths no check reads, each with the reason
//   edges       { from, to, kind, why }: package `from` reads the paths `to`. `kind` is what
//               reads them: `source` (what it ships or builds from), `test`, or a gate leg.
//               `only` names the one test file that reads this widely: it runs alone, after
//               the `builds` it needs, and does not count as a reader that maps a path.
//               `byHand` marks an edge the scan cannot find.
//   notEdges    a path the scan finds and nothing depends on, with the reason
//   dynamic     files that join the repo root to something the scan cannot read: what it is
//   checks      root checks: `paths` and `sweeps` (as `only`: read widely, mapping nothing)
//               make it run, and so does a change to one of `packages`, whose build it reads
//   legs        the gate's legs (scripts/gate-local.mjs), the same way

import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { git, resolveCommit } from '../lib/git.mjs';
import { isUnder, ownerOf, readWorkspace } from '../lib/workspace.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const summary = 'the packages, root checks and gate legs a change needs (--base <ref>, --run, --no-legs, --json)';

export const loadMap = (root) => JSON.parse(readFileSync(join(root, 'brain', 'affected.json'), 'utf8'));

/** Whether a path is under one of `patterns`; '.' is the whole repo, `!x` leaves x out. */
export function matches(path, patterns = []) {
  const out = patterns.filter((pattern) => pattern.startsWith('!')).map((pattern) => pattern.slice(1));
  return patterns.some((pattern) => pattern === '.' || isUnder(path, pattern)) && !out.some((pattern) => isUnder(path, pattern));
}

/** What changed since the branch left `base`: its commits and the working tree, renames as both names. */
export function changedPaths(root, base) {
  const from = base ?? (resolveCommit(root, 'origin/main') ? 'origin/main' : 'main');
  if (!resolveCommit(root, from)) throw new Error(`no commit "${from}"; name the branch's base with --base <ref>`);
  const start = git(root, ['merge-base', from, 'HEAD']).trim();
  const list = (args) => git(root, args).split('\0').filter(Boolean);
  const paths = [
    ...list(['diff', '--name-only', '--no-renames', '-z', start]),
    ...list(['ls-files', '--others', '--exclude-standard', '-z']),
  ];
  return { base: from, from: start, paths: [...new Set(paths)].sort() };
}

/**
 * The checks that `paths` need. A package is *changed* when what it ships may differ: its own
 * files, a dependency, or a `source` edge. That carries on to its dependents, to the packages
 * with a source edge into it, and to the checks and legs that read it. A `test` edge only has
 * the package's tests run; an edge of a leg's name only has the leg run.
 */
export function select({ paths, packages, map }) {
  const changed = new Set();
  const tested = new Set();
  const checks = new Set();
  const legs = new Set();
  const sweeps = new Set();

  const follow = (edge) => {
    if (edge.kind === 'source') change(edge.from, false);
    else if (edge.only) sweeps.add(edge);
    else if (edge.kind === 'test') tested.add(edge.from);
    else legs.add(edge.kind);
  };
  // `direct`: files of the package itself changed, so an edge into it is followed by path.
  const seen = new Set();
  const change = (dir, direct) => {
    const key = `${dir} ${direct}`;
    if (seen.has(key)) return;
    seen.add(key);
    changed.add(dir);
    for (const pkg of packages) if (pkg.dependsOn.includes(dir)) change(pkg.dir, false);
    for (const edge of map.edges) {
      const into = edge.to.filter((to) => isUnder(to, dir));
      if (into.includes(`${dir}/dist`) || (!direct && edge.kind === 'source' && into.length > 0)) follow(edge);
    }
  };

  const unmapped = [];
  let everything = false;
  for (const path of paths) {
    if (matches(path, map.everything)) everything = true;
    let mapped = matches(path, Object.keys(map.nothing));
    const owner = ownerOf(packages, path);
    if (owner) {
      mapped = true;
      change(owner.dir, true);
    }
    for (const edge of map.edges) {
      if (!matches(path, edge.to)) continue;
      follow(edge);
      // A test that reads the whole tree says nothing about who else reads the path.
      if (!edge.only) mapped = true;
    }
    for (const [names, chosen] of [[map.checks, checks], [map.legs, legs]]) {
      for (const [name, reads] of Object.entries(names)) {
        if (matches(path, reads.paths)) mapped = true;
        if (matches(path, reads.paths) || matches(path, reads.sweeps)) chosen.add(name);
      }
    }
    if (!mapped && !matches(path, map.everything)) unmapped.push(path);
  }
  everything ||= unmapped.length > 0;

  for (const [names, chosen] of [[map.checks, checks], [map.legs, legs]]) {
    for (const [name, reads] of Object.entries(names)) {
      if (everything || (reads.packages ?? []).some((dir) => changed.has(dir))) chosen.add(name);
    }
  }
  const run = packages.filter(({ dir, scripts }) => scripts.test && (everything || changed.has(dir) || tested.has(dir))).map(({ dir }) => dir);
  return {
    everything,
    unmapped,
    packages: run,
    sweeps: map.edges.filter((edge) => sweeps.has(edge) && !run.includes(edge.from)).map(({ from, only, builds = [] }) => ({ from, only, builds })),
    checks: Object.keys(map.checks).filter((name) => checks.has(name)),
    legs: Object.keys(map.legs).filter((name) => legs.has(name)),
  };
}

/** The commands that run a selection: [{ name, command }], builds first. */
export function stepsFor({ packages: tested, sweeps, checks, legs }, { packages, map }) {
  const byDir = new Map(packages.map((pkg) => [pkg.dir, pkg]));
  // A package's tests build it first (turbo.json); what else the rest reads is built with them.
  const read = [
    ...sweeps.flatMap(({ builds }) => builds),
    ...checks.flatMap((name) => map.checks[name].packages ?? []),
    ...legs.flatMap((name) => map.legs[name].packages ?? []),
  ];
  const builds = [...new Set(read)].filter((dir) => !tested.includes(dir) && byDir.get(dir).scripts.build);
  const tasks = [...tested.map((dir) => `${byDir.get(dir).name}#test`), ...builds.map((dir) => `${byDir.get(dir).name}#build`)];
  return [
    // turbo's cache does not know the edges the map declares: without --force it would replay a pass.
    ...(tasks.length > 0 ? [{ name: 'packages', command: ['pnpm', 'exec', 'turbo', 'run', ...tasks, '--force'] }] : []),
    ...sweeps.map(({ from, only }) => ({
      name: `${byDir.get(from).name} ${only.split('/').pop()}`,
      command: ['pnpm', '--filter', byDir.get(from).name, 'exec', 'vitest', 'run', only],
    })),
    ...checks.map((name) => ({ name, command: ['pnpm', 'run', name] })),
    ...legs.map((name) => ({ name, command: ['node', 'scripts/gate-local.mjs', `--only=${name}`] })),
  ];
}

/** Run each step in turn, all of them, one line for each; 1 if any did not exit 0. */
export function runSteps(steps, { root, logs, print }) {
  let failed = false;
  for (const { name, command: [program, ...args] } of steps) {
    const log = join(logs, `${name.replace(/[^\w.-]+/g, '-')}.log`);
    const out = openSync(log, 'w');
    const started = Date.now();
    const { status, signal, error } = spawnSync(program, args, { cwd: root, stdio: ['ignore', out, out] });
    closeSync(out);
    const exit = status ?? signal ?? error?.code ?? 'unknown';
    if (exit !== 0) failed = true;
    print(`exit ${String(exit).padEnd(3)} ${`${((Date.now() - started) / 1000).toFixed(1)}s`.padStart(8)}  ${name}  ${log}`);
  }
  return failed ? 1 : 0;
}

function parse(args) {
  const options = { base: undefined, run: false, noLegs: false, json: false };
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === '--run') options.run = true;
    else if (args[at] === '--no-legs') options.noLegs = true;
    else if (args[at] === '--json') options.json = true;
    else if (args[at] === '--base' && args[at + 1]) options.base = args[(at += 1)];
    else throw new Error(`cannot read "${args[at]}"; usage: affected [--base <ref>] [--run] [--no-legs] [--json]`);
  }
  return options;
}

export function run(args) {
  const options = parse(args);
  const packages = readWorkspace(REPO);
  const map = loadMap(REPO);
  const change = changedPaths(REPO, options.base);
  const selection = select({ paths: change.paths, packages, map });
  if (options.json) {
    console.log(JSON.stringify({ ...change, ...selection }, null, 2));
    return 0;
  }

  const row = (label, items) => console.log(`${label.padEnd(9)} ${items.length > 0 ? items.join(' ') : '-'}`);
  console.log(`base      ${change.base} (${change.from.slice(0, 8)}), ${change.paths.length} changed path(s)`);
  if (selection.everything) console.log(`everything ${selection.unmapped.length > 0 ? `unmapped: ${selection.unmapped.join(' ')}` : 'a root file every package depends on changed'}`);
  row('packages', selection.packages);
  row('tests', selection.sweeps.map(({ from, only }) => `${from}/${only}`));
  row('checks', selection.checks);
  row('legs', selection.legs);
  if (!options.run) return 0;

  const legs = options.noLegs ? [] : selection.legs;
  const steps = stepsFor({ ...selection, legs }, { packages, map });
  console.log('');
  if (steps.length === 0) console.log('nothing to run');
  const code = runSteps(steps, { root: REPO, logs: mkdtempSync(join(tmpdir(), 'snug-affected-')), print: console.log });
  if (options.noLegs && selection.legs.length > 0) console.log(`NOT RUN (--no-legs): ${selection.legs.join(' ')}`);
  return code;
}
