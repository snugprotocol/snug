// The rule for `pnpm.overrides` (docs/lessons/process.md, ADR-0056): an override lifts a
// package out of a vulnerable range and moves it nowhere else. `">=3.3.18"` once installed
// nanoid 6. Offline by design, so it runs in root `pnpm test`; `audit:deps` asks the registry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const CARET = /^\^(\d+\.\d+\.\d+)$/;
// `name@<1.2.3` or `name@>=1.0.0 <1.2.3`: the vulnerable range the override is for.
const KEY = /^((?:@[^/@\s]+\/)?[^/@\s>]+)@(?:>=(\d+\.\d+\.\d+) )?<(\d+\.\d+\.\d+)$/;

const parse = (version) => version.split('.').map(Number);
/** What a caret stays inside: the major, and below 1.0 the minor too. */
const line = (version) => {
  const [major, minor] = parse(version);
  return major === 0 ? `0.${minor}` : `${major}`;
};
const below = (a, b) => {
  const [left, right] = [parse(a), parse(b)];
  const at = left.findIndex((part, i) => part !== right[i]);
  return at !== -1 && left[at] < right[at];
};

/** Every version of every package in a pnpm v9 lockfile's `packages:` section. */
function lockedVersions(lockfile) {
  const section = lockfile.split(/^packages:$/m)[1]?.split(/^snapshots:$/m)[0] ?? '';
  const versions = new Map();
  for (const [, name, version] of section.matchAll(/^ {2}'?((?:@[^/@\s]+\/)?[^/@\s']+)@(\d+\.\d+\.\d+)[^':\s]*'?:$/gm)) {
    versions.set(name, [...(versions.get(name) ?? []), version]);
  }
  return versions;
}

function overrideProblems(overrides, versions) {
  return Object.entries(overrides).flatMap(([key, target]) => {
    const floor = CARET.exec(target)?.[1];
    if (!floor) return [`${key}: the target "${target}" must be ^x.y.z`];
    const [, name, from, to] = KEY.exec(key) ?? [];
    if (!name) return [`${key}: the key must name the vulnerable range, as "name@>=1.0.0 <1.2.3"`];
    const problems = [];
    if ([from, to].some((edge) => edge && line(edge) !== line(floor))) {
      problems.push(`${key}: the target "${target}" is another major than the range it replaces`);
    }
    for (const version of versions.get(name) ?? []) {
      if (below(version, to) && !(from && below(version, from))) problems.push(`${key}: ${version} is still in the lockfile`);
    }
    return problems;
  });
}

const problems = (overrides, versions = {}) => overrideProblems(overrides, new Map(Object.entries(versions)));

test('an override target that is not ^x.y.z is refused', () => {
  for (const target of ['>=3.3.18', '3.3.18', '~3.3.18', '*', 'latest', '^3', '^3.3.18 || ^6.0.0']) {
    assert.match(problems({ 'nanoid@<3.3.18': target }).join(), /must be \^x\.y\.z/, target);
  }
  assert.deepEqual(problems({ 'nanoid@<3.3.18': '^3.3.18' }), []);
});

test('a key without its vulnerable range is refused: it would pin every copy forever', () => {
  for (const key of ['ws', 'ws@8', '@scope/ws', 'baileys>ws']) {
    assert.match(problems({ [key]: '^8.23.4' }).join(), /must name the vulnerable range/, key);
  }
  assert.deepEqual(problems({ '@scope/ws@>=8.0.0 <8.23.4': '^8.23.4' }), []);
});

test('a target in another major than the range it replaces is refused', () => {
  assert.match(problems({ 'parse5@>=7.0.0 <8.1.1': '^8.1.1' }).join(), /another major/);
  assert.match(problems({ 'nanoid@<3.3.18': '^6.0.1' }).join(), /another major/);
  // Below 1.0 the minor is the breaking step.
  assert.match(problems({ 'sharp@<0.35.5': '^0.36.0' }).join(), /another major/);
  assert.deepEqual(problems({ 'sharp@<0.35.5': '^0.35.5' }), []);
});

test('a version still inside the vulnerable range is refused: the lockfile did not follow', () => {
  const ws = { 'ws@>=8.0.0 <8.23.4': '^8.23.4' };
  assert.match(problems(ws, { ws: ['8.21.3', '8.23.4'] }).join(), /8\.21\.3 is still in the lockfile/);
  assert.deepEqual(problems(ws, { ws: ['7.5.10', '8.23.4'] }), []);
});

test('the lockfile reader sees plain, scoped, quoted and prerelease entries, and no snapshot', () => {
  const lockfile = [
    'overrides:', '  ws@<8.23.4: ^8.23.4', '', 'packages:', '', '  ws@8.21.0:', '    resolution: {}', '',
    "  '@scope/a@1.2.3':", '  rc@7.0.0-rc14:', '', 'snapshots:', '', '  ws@9.9.9: {}', '',
  ].join('\n');
  assert.deepEqual(Object.fromEntries(lockedVersions(lockfile)), { ws: ['8.21.0'], '@scope/a': ['1.2.3'], rc: ['7.0.0'] });
});

test('this repo: every override is pinned with ^ inside its major, and the lockfile follows', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const { overrides } = JSON.parse(read('package.json')).pnpm;
  const versions = lockedVersions(read('pnpm-lock.yaml'));
  assert.ok(versions.size > 100, 'the lockfile was not read');
  assert.deepEqual(overrideProblems(overrides, versions), []);
});
