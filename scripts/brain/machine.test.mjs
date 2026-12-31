// Unit tests for `pnpm brain machine` (node:test, dependency-free; run by `pnpm run check-brain`).
// The derivation and the benchmark's rules are tested on machines and runs made up here; the
// command is run for real on this one, and turbo on a throwaway workspace.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { bench, envFor, profile, verdict } from './commands/machine.mjs';
import { withRepo } from './fixtures/repo.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const CLI = join(HERE, 'cli.mjs');
const TURBO = join(REPO, 'node_modules', '.bin', 'turbo');
const json = (path) => JSON.parse(readFileSync(join(REPO, path), 'utf8'));

const GIB = 2 ** 30;
const of = (cores, gib) => profile({ cores, memory: gib * GIB });

// The developer's own settings must not decide what the command does under test.
const { TURBO_CONCURRENCY, VITEST_MAX_FORKS, ...CLEAN } = process.env;
const cli = (args, env = CLEAN) => spawnSync(process.execPath, [CLI, 'machine', ...args], { encoding: 'utf8', env });

// ------------------------------------------------------------------ the derivation

test('concurrency is derived from cores and memory', () => {
  assert.deepEqual(of(30, 96), { turbo: 6, vitest: 15, playwright: 5, slices: 3 });
  assert.deepEqual(of(8, 16), { turbo: 2, vitest: 4, playwright: 1, slices: 1 });
  assert.deepEqual(of(128, 512), { turbo: 10, vitest: 64, playwright: 21, slices: 16 });
});

test('memory holds the workers down where cores would not', () => {
  assert.deepEqual(of(30, 16), { turbo: 6, vitest: 4, playwright: 4, slices: 1 });
});

test('on any machine every number is a whole one of at least 1, and more machine never means less', () => {
  const cores = [1, 2, 4, 8, 12, 16, 30, 64, 192];
  const memory = [1, 3.8, 8, 16, 32, 96, 1024];
  for (const [c, at] of cores.entries()) {
    for (const [m, gib] of memory.entries()) {
      for (const [name, value] of Object.entries(of(at, gib))) {
        assert.ok(Number.isInteger(value) && value >= 1, `${name} on ${at} cores, ${gib} GiB: ${value}`);
        if (c > 0) assert.ok(value >= of(cores[c - 1], gib)[name], `${name} falls at ${at} cores`);
        if (m > 0) assert.ok(value >= of(at, memory[m - 1])[name], `${name} falls at ${gib} GiB`);
      }
    }
  }
});

// ------------------------------------------------------------------ applying it

test('the settings reach a command through the environment, and one already set stays', () => {
  const derived = of(30, 96);
  assert.deepEqual(envFor(derived, { PATH: 'p' }), { PATH: 'p', TURBO_CONCURRENCY: '6', VITEST_MAX_FORKS: '15' });
  assert.deepEqual(envFor(derived, { VITEST_MAX_FORKS: '2' }), { TURBO_CONCURRENCY: '6', VITEST_MAX_FORKS: '2' });
});

test('the command prints this machine and what it derives', () => {
  const { status, stdout, stderr } = cli(['--json']);
  assert.equal(status, 0, stderr);
  const cores = availableParallelism();
  const memory = totalmem();
  assert.deepEqual(JSON.parse(stdout), { cores, memory, ...profile({ cores, memory }) });
  const text = cli([]).stdout;
  assert.match(text, new RegExp(`cores +${cores}\\b`));
  // Both Playwright suites pin `workers: 1`; printing a number without saying so would mislead.
  assert.match(text, /playwright +\d+ .*not applied/);
});

test('--run runs the command with the settings and ends with its exit code', () => {
  const expected = profile({ cores: availableParallelism(), memory: totalmem() });
  const show = 'console.log(process.env.TURBO_CONCURRENCY, process.env.VITEST_MAX_FORKS, process.argv[1]); process.exit(3)';
  const { status, stdout, stderr } = cli(['--run', process.execPath, '-e', show, '--', '--json']);
  assert.equal(status, 3, stderr);
  // What follows the command is the command's own, `--json` included.
  assert.equal(stdout, `${expected.turbo} ${expected.vitest} --json\n`);
  const kept = cli(['--run', '--', process.execPath, '-e', show, 'x'], { ...CLEAN, TURBO_CONCURRENCY: '1', VITEST_MAX_FORKS: '2' });
  assert.equal(kept.stdout, '1 2 x\n');
});

test('--run fails loudly without a command, or with one that cannot start', () => {
  assert.equal(cli(['--run']).status, 1);
  assert.equal(cli(['--run', 'no-such-program-here']).status, 1);
  assert.equal(cli(['--nope']).status, 1);
  assert.equal(cli(['--bench', 'soon']).status, 1);
});

test('the root test and test:affected scripts apply the settings', () => {
  const { scripts } = json('package.json');
  assert.match(scripts.test, /^node scripts\/brain\/cli\.mjs machine --run turbo run test && /);
  assert.equal(scripts['test:affected'], 'node scripts/brain/cli.mjs machine --run node scripts/brain/cli.mjs affected --run');
});

test('turbo lets the worker count through to the tests, which its strict mode would drop', { skip: existsSync(TURBO) ? false : 'turbo is not installed (pnpm install)' }, () => {
  const { globalPassThroughEnv } = json('turbo.json');
  withRepo(({ root, commit }) => {
    commit('init', {
      'package.json': JSON.stringify({ name: 'root', private: true, packageManager: 'pnpm@9.0.0' }),
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters:\n  .: {}\n",
      'turbo.json': JSON.stringify({ globalPassThroughEnv, tasks: { test: {} } }),
      'packages/a/package.json': JSON.stringify({ name: 'a', version: '1.0.0', scripts: { test: 'echo "forks=$VITEST_MAX_FORKS"' } }),
    });
    const { status, stdout, stderr } = spawnSync(TURBO, ['run', 'test', '--force'], { cwd: root, encoding: 'utf8', env: { ...CLEAN, VITEST_MAX_FORKS: '7' } });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /forks=7/);
  });
});

// ------------------------------------------------------------------ the benchmark

test('the benchmark takes turns, and today runs without the settings even if the shell has them', () => {
  const seen = [];
  const results = bench({
    runs: 3,
    derived: of(30, 96),
    env: { PATH: 'p', VITEST_MAX_FORKS: '2', TURBO_CONCURRENCY: '1' },
    exec: (env) => {
      seen.push(env);
      return { exit: 0, seconds: seen.length };
    },
    print: () => {},
  });
  const today = { PATH: 'p' };
  const derived = { PATH: 'p', TURBO_CONCURRENCY: '6', VITEST_MAX_FORKS: '15' };
  // Each pair swaps who goes first, so a machine that slows over the run slows both alike.
  assert.deepEqual(seen, [today, derived, derived, today, today, derived]);
  assert.deepEqual(results.today.map(({ seconds }) => seconds), [1, 4, 5]);
  assert.deepEqual(results.derived.map(({ seconds }) => seconds), [2, 3, 6]);
});

test('the derived settings are kept only if the median is faster and none of their runs failed', () => {
  const runs = (...seconds) => seconds.map((value) => ({ exit: 0, seconds: value }));
  const failed = (value) => ({ exit: 1, seconds: value });
  const today = runs(90, 100, 80, 95, 85);
  assert.deepEqual(verdict({ today, derived: runs(60, 300, 70, 65, 200) }), {
    keep: true,
    today: { median: 90, failed: 0 },
    derived: { median: 70, failed: 0 },
  });
  assert.equal(verdict({ today, derived: runs(90, 90, 90, 90, 90) }).keep, false);
  assert.equal(verdict({ today, derived: runs(99, 99, 99, 50, 50) }).keep, false);
  assert.equal(verdict({ today, derived: [...runs(1, 1, 1, 1), failed(1)] }).keep, false);
  // A failure at today's settings is reported, and does not by itself keep them.
  assert.deepEqual(verdict({ today: [...runs(90, 90, 90, 90), failed(90)], derived: runs(1, 1, 1, 1, 1) }), {
    keep: true,
    today: { median: 90, failed: 1 },
    derived: { median: 1, failed: 0 },
  });
  assert.equal(verdict({ today: runs(10, 20), derived: runs(14, 14) }).keep, true);
});
