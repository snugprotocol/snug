// machine.mjs — how much of this machine the checks use.
//
// Left alone, turbo runs ten packages at once and vitest gives each of them a worker per core
// but one: on a many-core machine, hundreds of processes waiting on each other. `--run` sets
// both from the cores and the memory, through turbo's and vitest's own variables; a variable
// already set stays. turbo.json passes the worker count through turbo's strict mode.
//
// Measured, not reasoned: `--bench` compares the two settings on the forced full suite, and
// the root `test` scripts go through `--run` only while the derived ones win.

import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync } from 'node:fs';
import { availableParallelism, constants, loadavg, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GIB = 2 ** 30;
/** The variables `--run` sets, and the number of the profile each one takes. */
const SETTINGS = { TURBO_CONCURRENCY: 'turbo', VITEST_MAX_FORKS: 'vitest' };
const SUITE = ['exec', 'turbo', 'run', 'test', '--force', '--continue'];

export const summary = 'the cores and memory, and the concurrency derived from them (--json, --run <command>, --bench <runs>)';

const clamp = (value, low, high = Infinity) => Math.max(low, Math.min(high, value));

/** The concurrency for a machine of `cores` and `memory` bytes. */
export function profile({ cores, memory }) {
  const gib = Math.floor(memory / GIB);
  return {
    // Few packages at once, many workers each: two or three packages hold nearly all the time,
    // and they are short of workers long before the machine is short of packages to start.
    turbo: clamp(Math.floor(cores / 5), 2, 10),
    vitest: clamp(Math.min(Math.ceil(cores / 2), Math.floor(gib / 4)), 1),
    // A browser and its server per worker.
    playwright: clamp(Math.min(Math.floor(cores / 6), Math.floor(gib / 4)), 1),
    // Each building slice runs builds and tests of its own.
    slices: clamp(Math.min(Math.floor(cores / 8), Math.floor(gib / 24)), 1),
  };
}

/** `env` with the settings added; what it already names is left as it is. */
export function envFor(derived, env) {
  const added = Object.entries(SETTINGS).map(([name, key]) => [name, env[name] ?? String(derived[key])]);
  return { ...env, ...Object.fromEntries(added) };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/** Whether the derived settings are kept: a faster median, and no run of theirs failed. */
export function verdict({ today, derived }) {
  const [was, is] = [today, derived].map((runs) => ({
    median: median(runs.map(({ seconds }) => seconds)),
    failed: runs.filter(({ exit }) => exit !== 0).length,
  }));
  return { keep: is.failed === 0 && is.median < was.median, today: was, derived: is };
}

/** `runs` of the suite at each setting, in turns. `exec(env)` runs it once: { exit, seconds }. */
export function bench({ runs, derived, env, exec, print }) {
  // "Today" is what turbo and vitest do by themselves.
  const bare = Object.fromEntries(Object.entries(env).filter(([name]) => !Object.hasOwn(SETTINGS, name)));
  const envs = { today: bare, derived: envFor(derived, bare) };
  const results = { today: [], derived: [] };
  for (let at = 0; at < runs; at += 1) {
    for (const name of at % 2 ? ['derived', 'today'] : ['today', 'derived']) {
      const result = exec(envs[name]);
      results[name].push(result);
      const load = result.load ? `  load ${result.load.join(' -> ')}` : '';
      print(`run ${at + 1}/${runs}  ${name.padEnd(7)}  exit ${result.exit}  ${result.seconds.toFixed(1)}s${load}${result.log ? `  ${result.log}` : ''}`);
    }
  }
  return results;
}

/** Runs the forced full suite, once the machine has settled enough for the time to mean something. */
function suiteRunner(logs, cores) {
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const load = () => Number(loadavg()[0].toFixed(1));
  let count = 0;
  return (env) => {
    // The run before leaves its load behind; other people's work on the machine may not end.
    for (let waited = 0; waited < 600 && load() > cores / 2; waited += 10) sleep(10_000);
    const log = join(logs, `run-${(count += 1)}.log`);
    const out = openSync(log, 'w');
    const before = load();
    const started = Date.now();
    const { status } = spawnSync('pnpm', SUITE, { cwd: REPO, env, stdio: ['ignore', out, out] });
    const seconds = (Date.now() - started) / 1000;
    closeSync(out);
    return { exit: status ?? 1, seconds, load: [before, load()], log };
  };
}

function runCommand([program, ...args], derived, cores, memory) {
  if (program === undefined) throw new Error('--run needs a command');
  const env = envFor(derived, process.env);
  console.error(`machine: turbo ${env.TURBO_CONCURRENCY}, vitest ${env.VITEST_MAX_FORKS} workers (${cores} cores, ${Math.round(memory / GIB)} GiB)`);
  // On Windows the tools in node_modules are scripts, which only a shell starts.
  const { status, signal, error } = spawnSync(program, args, { env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (error) throw new Error(`cannot run ${program}: ${error.message}`);
  return status ?? 128 + constants.signals[signal];
}

export function run(args) {
  const cores = availableParallelism();
  const memory = totalmem();
  const derived = profile({ cores, memory });
  const [option, ...rest] = args;

  // Everything after --run belongs to the command.
  if (option === '--run') return runCommand(rest[0] === '--' ? rest.slice(1) : rest, derived, cores, memory);
  if (option === '--bench' && rest.length === 1 && /^[1-9]\d*$/.test(rest[0])) {
    const logs = mkdtempSync(join(tmpdir(), 'snug-bench-'));
    const results = bench({ runs: Number(rest[0]), derived, env: process.env, exec: suiteRunner(logs, cores), print: console.log });
    const { keep, today, derived: ours } = verdict(results);
    for (const [name, { median: seconds, failed }] of [['today', today], ['derived', ours]]) console.log(`${name.padEnd(7)}  median ${seconds.toFixed(1)}s  ${failed} failed`);
    console.log(keep ? 'keep the derived settings' : "keep today's settings");
    return 0;
  }
  if (args.length === 1 && option === '--json') {
    console.log(JSON.stringify({ cores, memory, ...derived }, null, 2));
    return 0;
  }
  if (args.length > 0) throw new Error(`cannot read "${args.join(' ')}"; usage: machine [--json | --run <command> | --bench <runs>]`);

  const row = (name, value, note) => console.log(`${name.padEnd(11)} ${String(value).padEnd(4)} ${note}`);
  row('cores', cores, '');
  row('memory', `${Math.round(memory / GIB)}`, 'GiB');
  row('turbo', derived.turbo, 'packages at a time (TURBO_CONCURRENCY)');
  row('vitest', derived.vitest, 'workers per package (VITEST_MAX_FORKS)');
  row('playwright', derived.playwright, 'workers; not applied: both suites pin workers: 1');
  row('slices', derived.slices, 'agents building at once');
  return 0;
}
