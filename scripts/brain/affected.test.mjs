// Tests for `brain affected` (node:test, dependency-free; run by `pnpm run check-brain`):
// what a change selects, the scan that keeps `brain/affected.json` true, and the runner.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { LEGS } from '../gate-local.mjs';
import { changedPaths, loadMap, runSteps, select, stepsFor } from './commands/affected.mjs';
import { withRepo } from './fixtures/repo.mjs';
import { pathsLeaving, readTree, scanChecks, scanPackages } from './lib/edges.mjs';
import { staleEdges, undeclared, undeclaredInputs } from './lib/coverage.mjs';
import { readWorkspace } from './lib/workspace.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const ROOT_SCRIPTS = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).scripts;
const packages = readWorkspace(REPO);
const map = loadMap(REPO);
const ALL = packages.map(({ dir }) => dir);
const selected = (...paths) => select({ paths, packages, map });

// ------------------------------------------------------------------ this repo's map

test('docs only: the docs checks, and no package', () => {
  const { packages: tested, checks, legs, sweeps, everything } = selected('docs/lessons/tooling.md');
  assert.deepEqual({ tested, checks, legs, sweeps, everything }, { tested: [], checks: ['check-context-budget', 'check-brain'], legs: [], sweeps: [], everything: false });
  assert.deepEqual(selected('docs/threat-model.md').checks, ['check-threat-model', 'check-context-budget', 'check-brain']);
  assert.deepEqual(selected('docs/spec-drafts/SPEC.md').checks, ['check-website-sync', 'check-context-budget', 'check-brain']);
});

test('playground source: the playground, everything built from its source, and the host process that serves the kit', () => {
  const { packages: tested, checks, legs } = selected('apps/playground/src/App.tsx');
  assert.deepEqual(tested, ['apps/desktop', 'apps/host', 'apps/host-mcp', 'apps/playground', 'apps/website']);
  for (const check of ['check-sandbox-guard', 'check-host-kit', 'check-host-mcp']) assert.ok(checks.includes(check), check);
  assert.deepEqual(legs, ['e2e', 'desktop', 'release']);
});

test('the playground\'s browser specs are not its source: nothing built from the source is selected', () => {
  assert.deepEqual(selected('apps/playground/e2e/access.spec.ts').packages, ['apps/playground']);
});

test('examples/: the playground, whose shelf they are, and what is built with it', () => {
  const { packages: tested, checks } = selected('examples/chess/app.html');
  for (const dir of ['examples', 'apps/playground', 'apps/host', 'packages/auth']) assert.ok(tested.includes(dir), dir);
  assert.ok(checks.includes('check-host-kit'));
});

test('packages/protocol: everything downstream', () => {
  assert.deepEqual(selected('packages/protocol/src/envelope.ts').packages, ALL.filter((dir) => dir !== 'apps/share-relay'));
});

test('scripts/release-desktop.mjs: its own check and the desktop tests, not the desktop gate', () => {
  const { packages: tested, checks, legs } = selected('scripts/release-desktop.mjs');
  assert.deepEqual(tested, ['apps/desktop']);
  assert.ok(checks.includes('check-release-desktop'));
  assert.ok(!checks.includes('check-host-kit'));
  assert.deepEqual(legs, []);
});

test('scripts/lib/page-blocks.mjs: the host kit, its checks, its browser suite, and the skill tests that embed a page', () => {
  const { packages: tested, checks, legs } = selected('scripts/lib/page-blocks.mjs');
  assert.deepEqual(tested, ['apps/host', 'apps/host-mcp', 'packages/knowledge']);
  assert.ok(checks.includes('check-host-kit') && checks.includes('check-host-mcp'));
  assert.deepEqual(legs, ['e2e']);
});

test('an unmapped path selects everything, also when a sweep reads it or a mapped path changed beside it', () => {
  for (const path of ['Makefile', 'scripts/new-tool.mjs', 'apps/gone/src/x.ts', 'pnpm-lock.yaml', 'package.json', 'turbo.json']) {
    const { packages: tested, checks, legs, everything } = selected('docs/INDEX.md', path);
    assert.equal(everything, true, path);
    assert.deepEqual(tested, ALL, path);
    assert.deepEqual(checks, Object.keys(map.checks), path);
    assert.deepEqual(legs, Object.keys(map.legs), path);
  }
  assert.deepEqual(selected('Makefile').unmapped, ['Makefile']);
  assert.equal(selected().everything, false);
});

test('a test that reads the whole tree runs alone, unless its package is tested anyway', () => {
  const only = (...paths) => selected(...paths).sweeps.map(({ only: file }) => file);
  assert.deepEqual(only('scripts/dev.mjs'), ['src/__tests__/oneKit.test.ts']);
  assert.deepEqual(only('apps/share-relay/handler.mjs'), ['src/__tests__/oneKit.test.ts', 'src/__tests__/routerPackage.test.ts', 'src/__tests__/centralization-lint.test.ts']);
  assert.deepEqual(only('docs/INDEX.md'), []);
  assert.deepEqual(only('packages/protocol/src/envelope.ts'), []);
});

// ------------------------------------------------------------------ the selection's rules

const pkg = (dir, ...dependsOn) => ({ name: dir.split('/').pop(), dir, scripts: { test: 'x' }, dependsOn });

test('rules: a source edge carries on to dependents, a test edge stops, a leg edge runs only the leg', () => {
  const graph = [pkg('packages/a'), pkg('packages/b', 'packages/a'), pkg('packages/c', 'packages/b'), pkg('packages/d')];
  const edges = [
    { from: 'packages/b', to: ['tools/s.mjs'], kind: 'source' },
    { from: 'packages/b', to: ['tools/t.mjs'], kind: 'test' },
    { from: 'packages/b', to: ['tools/l.mjs'], kind: 'e2e' },
    { from: 'packages/d', to: ['packages/b/src'], kind: 'source' },
    { from: 'packages/a', to: ['packages/d/x.ts'], kind: 'test' },
  ];
  const small = { everything: [], nothing: {}, edges, checks: { chk: { packages: ['packages/c'] } }, legs: { e2e: { packages: ['packages/c'] } } };
  const pick = (path) => {
    const { packages: tested, checks, legs, everything } = select({ paths: [path], packages: graph, map: small });
    assert.equal(everything, false, path);
    return [tested.map((dir) => dir.slice(-1)).join(''), checks.length, legs.length];
  };
  assert.deepEqual(pick('tools/s.mjs'), ['bcd', 1, 1]);
  assert.deepEqual(pick('tools/t.mjs'), ['b', 0, 0]);
  assert.deepEqual(pick('tools/l.mjs'), ['', 0, 1]);
  // A dependency's change reaches b as a whole, so d, which builds from b's source, follows.
  assert.deepEqual(pick('packages/a/index.ts'), ['abcd', 1, 1]);
  // Only b's source is d's concern.
  assert.deepEqual(pick('packages/b/README.md'), ['bc', 1, 1]);
  assert.deepEqual(pick('packages/b/src/x.ts'), ['bcd', 1, 1]);
  assert.deepEqual(pick('packages/d/x.ts'), ['ad', 0, 0]);
});

test('rules: an edge into a build follows every change of that package', () => {
  const graph = [pkg('apps/a'), pkg('apps/b')];
  const small = { everything: [], nothing: {}, edges: [{ from: 'apps/b', to: ['apps/a/dist'], kind: 'test' }], checks: {}, legs: {} };
  assert.deepEqual(select({ paths: ['apps/a/src/x.ts'], packages: graph, map: small }).packages, ['apps/a', 'apps/b']);
});

// ------------------------------------------------------------------ the workspace graph

const TURBO = join(REPO, 'node_modules', '.bin', 'turbo');

test('the graph is the one turbo builds by', { skip: existsSync(TURBO) ? false : 'turbo is not installed (pnpm install)' }, () => {
  const { status, stdout, stderr } = spawnSync(TURBO, ['run', 'build', '--dry=json'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  // `build` waits for the build of every direct dependency (turbo.json: `^build`).
  const turbo = JSON.parse(stdout).tasks.map(({ package: name, dependencies }) => [name, dependencies.map((task) => task.replace(/#build$/, '')).sort()]);
  const dirOf = new Map(packages.map(({ name, dir }) => [name, dir]));
  assert.deepEqual(
    turbo.map(([name, needs]) => [dirOf.get(name), needs.map((need) => dirOf.get(need)).sort()]).sort(),
    packages.map(({ dir, dependsOn }) => [dir, [...dependsOn].sort()]).sort(),
  );
});

test('on a fixture, turbo\'s own changed-package filter selects a package and its dependents, and no package for a root file', { skip: existsSync(TURBO) ? false : 'turbo is not installed (pnpm install)' }, () => {
  withRepo(({ root, commit }) => {
    const manifest = (name, dependencies) => JSON.stringify({ name, version: '1.0.0', scripts: { test: 'true' }, dependencies });
    commit('init', {
      'package.json': JSON.stringify({ name: 'root', private: true, packageManager: 'pnpm@9.0.0' }),
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters:\n  .: {}\n",
      'turbo.json': JSON.stringify({ tasks: { test: {} } }),
      'README.md': 'x',
      'packages/a/package.json': manifest('a'),
      'packages/b/package.json': manifest('b', { a: 'workspace:*' }),
      'packages/c/package.json': manifest('c'),
    });
    const changed = (path) => {
      writeFileSync(join(root, path), `${readFileSync(join(root, path), 'utf8')}\n`);
      const { stdout, stderr } = spawnSync(TURBO, ['run', 'test', '--filter=...[HEAD]', '--dry=json'], { cwd: root, encoding: 'utf8' });
      assert.ok(stdout.startsWith('{'), stderr);
      return JSON.parse(stdout).packages.filter((name) => name !== '//').sort();
    };
    // Why the map exists: a script at the root that a package reads would select nothing.
    assert.deepEqual(changed('README.md'), []);
    assert.deepEqual(changed('packages/a/package.json'), ['a', 'b']);
    assert.deepEqual(readWorkspace(root).map(({ dir, dependsOn }) => [dir, dependsOn]), [['packages/a', []], ['packages/b', ['packages/a']], ['packages/c', []]]);
  });
});

// ------------------------------------------------------------------ the scan

const TREE_FILES = {
  'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\n  - "apps/*"\n',
  'docs/guide.md': '', 'docs/img/a.png': '', 'scripts/tool.mjs': "import './lib/util.mjs';\n", 'scripts/lib/util.mjs': '', 'LICENSE': '',
  'packages/lib/package.json': '{"name":"lib"}', 'packages/lib/src/a.ts': '',
  'apps/other/package.json': '{"name":"other"}', 'apps/other/src/x.tsx': '',
  'apps/app/package.json': '{"name":"app","dependencies":{"lib":"workspace:*"}}', 'apps/app/src/own.ts': '',
};

/** Run `use` on the fixture tree with `files` added. */
const withTree = (files, use) =>
  withRepo(({ root, commit }) => {
    commit('tree', { ...TREE_FILES, ...files });
    return use({ root, packages: readWorkspace(root), tree: readTree(root) });
  });

const FROM = 'apps/app/src/deep/file.test.ts';
const HERE_LINE = 'const here = dirname(fileURLToPath(import.meta.url));';

// [what it is, the source, the paths it must be read as leaving for]
const SHAPES = [
  ['an import', "import { x } from '../../../../scripts/tool.mjs';", ['scripts/tool.mjs']],
  ['an import of TypeScript source by its .js name', "import x from '../../../other/src/x.js';", ['apps/other/src/x.tsx']],
  ['a glob: the directory before the pattern', "import.meta.glob('../../../../docs/*/a.md', { query: '?raw' })", ['docs']],
  ['segments joined to the file', "join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'LICENSE')", ['LICENSE']],
  ['a working-directory path', "path.resolve(process.cwd(), '../../docs', name)", ['docs']],
  ['a root taken step by step', `${HERE_LINE}\nconst APP = resolve(here, '../..');\nconst REPO = join(APP, '..', '..');\nread(join(REPO, 'docs', 'img'))`, ['docs/img']],
  ['one word joined to the root', "const REPO = resolve(__dirname, '../../../..');\nread(path.join(REPO, 'LICENSE'))", ['LICENSE']],
  ['a template on the root', "const REPO = resolve(__dirname, '../../../..');\nread(`${REPO}/docs/guide.md`)", ['docs/guide.md']],
  ['a repo path in a list, in a file that takes the root', "const REPO = resolve(__dirname, '../../../..');\nconst A = ['docs/guide.md'];", ['docs/guide.md']],
  ['another package\'s build', "new URL('../../../other/dist/page.html', import.meta.url)", ['apps/other/dist']],
  ['its own files', "import './x.js'; join(__dirname, '..', 'own.ts'); const APP = resolve(__dirname, '../..'); join(APP, 'src')", []],
  ['a comment', "// see '../../../../docs/guide.md'\n * '../../../../LICENSE'", []],
  ['a path to nothing', "expect(resolve('../../../../nothing/here')).toBe(x)", []],
];

test('the scan reads each way this repo spells a path', () => {
  withTree({}, ({ packages: found, tree }) => {
    for (const [name, text, expected] of SHAPES) {
      const { paths } = pathsLeaving({ path: FROM, text, home: 'apps/app', packages: found, tree });
      assert.deepEqual([...new Set(paths.map(({ to }) => to))], expected, name);
    }
  });
});

test('the scan reports a file that joins the root to something it cannot read', () => {
  withTree({}, ({ packages: found, tree }) => {
    const dynamic = (use) => pathsLeaving({ path: FROM, text: `const REPO = resolve(__dirname, '../../../..');\n${use}`, home: 'apps/app', packages: found, tree }).dynamic;
    for (const use of ['read(join(REPO, name))', "exec('git', args, { cwd: REPO })", 'read(`${REPO}/${name}`)', 'join(REPO, ...parts)']) assert.deepEqual(dynamic(use), [2], use);
    for (const use of ["join(REPO, 'docs')", 'relative(REPO, file)']) assert.deepEqual(dynamic(use), [], use);
  });
});

test('the scan follows a root imported from a helper, a script\'s own imports, and a manifest\'s command line', () => {
  const files = {
    'apps/app/test/helpers.ts': "export const repoRoot = path.resolve(__dirname, '..', '..', '..');",
    'apps/app/test/uses.test.ts': "import { repoRoot } from './helpers.js';\nread(path.join(repoRoot, 'docs', 'guide.md'))",
    'apps/app/package.json': '{"name":"app","scripts":{"build":"node ../../scripts/tool.mjs --x"},"dependencies":{"lib":"workspace:*"}}',
    'apps/app/src/lib.ts': "read('../../../packages/lib/src/a.ts')",
  };
  withTree(files, ({ root, packages: found, tree }) => {
    const { references } = scanPackages(root, found, tree);
    // The read of `lib`, a declared dependency, is the workspace graph's own edge.
    assert.deepEqual(references.map(({ from, to, kind }) => `${from} ${to} ${kind}`).sort(), [
      'apps/app docs/guide.md test',
      'apps/app scripts/lib/util.mjs source',
      'apps/app scripts/tool.mjs source',
    ]);
  });
});

test('an edge the map does not declare is reported; so is one declared weaker than it is', () => {
  const reference = { from: 'apps/app', to: 'docs/img/a.png', kind: 'source', file: 'apps/app/src/a.ts', line: 3 };
  const left = (edges, extra = {}) => undeclared({ references: [reference], dynamic: [] }, { everything: [], edges, notEdges: [], dynamic: {}, legs: {}, ...extra }).length;
  const edge = { from: 'apps/app', to: ['docs/img'], kind: 'source' };
  assert.equal(left([]), 1);
  assert.equal(left([edge]), 0);
  assert.equal(left([{ ...edge, to: ['docs/im'] }]), 1);
  assert.equal(left([{ ...edge, from: 'apps/other' }]), 1);
  assert.equal(left([{ ...edge, kind: 'test' }]), 1);
  assert.equal(left([{ ...edge, only: 'src/b.test.ts' }]), 1);
  assert.equal(left([], { notEdges: [{ from: 'apps/app', to: 'docs/img/a.png' }] }), 0);
  assert.equal(left([], { notEdges: [{ from: 'apps/app', to: 'docs/img' }] }), 1);
  const inBrowser = { references: [{ ...reference, kind: 'e2e' }], dynamic: [] };
  const legs = { e2e: { packages: ['apps/app'] } };
  const leftInBrowser = (kind, declared) => undeclared(inBrowser, { everything: [], edges: [{ ...edge, kind }], notEdges: [], dynamic: {}, legs: declared }).length;
  assert.deepEqual([leftInBrowser('e2e', {}), leftInBrowser('source', legs), leftInBrowser('source', {}), leftInBrowser('test', legs)], [0, 0, 1, 1]);
  const walker = { references: [], dynamic: ['apps/app/src/walk.test.ts'] };
  const empty = { everything: [], edges: [], notEdges: [], dynamic: {}, legs: {} };
  assert.equal(undeclared(walker, empty).length, 1);
  assert.equal(undeclared(walker, { ...empty, dynamic: { 'apps/app/src/walk.test.ts': 'why' } }).length, 0);
  assert.equal(undeclared(walker, { ...empty, edges: [{ from: 'apps/app', to: ['docs'], kind: 'test', only: 'src/walk.test.ts' }] }).length, 0);
});

const scan = scanPackages(REPO, packages);

test('every path that leaves a package is declared in brain/affected.json', () => {
  assert.ok(scan.references.length > 100, `the scan found only ${scan.references.length} references`);
  assert.deepEqual(undeclared(scan, map), [], 'declare each in `edges`, or in `notEdges` with the reason nothing depends on it');
});

test('brain/affected.json declares nothing the scan no longer finds, and no path that is gone', () => {
  const checkRefs = scanChecks(REPO, ROOT_SCRIPTS, Object.keys(map.checks), packages);
  assert.deepEqual(staleEdges({ ...scan, references: [...scan.references, ...checkRefs] }, map, readTree(REPO), packages), []);
});

test('the map holds every root check of `pnpm test`, and every gate leg but the one made of them', () => {
  const inTest = [...ROOT_SCRIPTS.test.matchAll(/pnpm run ([\w-]+)/g)].map((match) => match[1]);
  assert.deepEqual(Object.keys(map.checks), inTest);
  assert.deepEqual(Object.keys(map.legs), LEGS.map(({ name }) => name).filter((name) => name !== 'workspace'));
});

test('the brain\'s own tests sit where check-brain runs them, since a change here selects no other check', () => {
  const nested = readdirSync(join(REPO, 'scripts/brain'), { recursive: true }).filter((path) => /[\\/].*\.(?:test|node-test)\.mjs$/.test(path));
  assert.deepEqual(nested, [], 'move it to scripts/brain/');
});

test('every root check runs when a file it reads changes', () => {
  assert.deepEqual(undeclaredInputs(scanChecks(REPO, ROOT_SCRIPTS, Object.keys(map.checks), packages), map), []);
  const record = JSON.parse(readFileSync(join(REPO, 'apps/website/docs-sync.json'), 'utf8'));
  for (const { path } of record.entries.flatMap(({ sources }) => sources)) assert.ok(selected(path).checks.includes('check-website-sync'), path);
});

// ------------------------------------------------------------------ what changed

test('changed paths: commits since the branch left its base, and the working tree', () => {
  withRepo(({ root, git, commit }) => {
    const write = (path, text) => writeFileSync(join(root, path), text);
    commit('base', { 'kept.txt': 'a', 'moved.txt': 'a longer text, so git would call it a rename', 'edited.txt': 'a', 'staged.txt': 'a', 'dropped.txt': 'a', '.gitignore': '*.log\n' });
    git(['checkout', '-q', '-b', 'feat/x']);
    commit('work', { 'sub dir/né.txt': 'b', 'moved.txt': null, 'new-name.txt': 'a longer text, so git would call it a rename' });
    git(['checkout', '-q', 'main']);
    commit('main moves on', { 'theirs.txt': 'c' });
    git(['checkout', '-q', 'feat/x']);
    write('edited.txt', 'b');
    write('staged.txt', 'b');
    git(['add', 'staged.txt']);
    rmSync(join(root, 'dropped.txt'));
    write('untracked.txt', 'b');
    write('noise.log', 'b');
    const expected = ['dropped.txt', 'edited.txt', 'moved.txt', 'new-name.txt', 'staged.txt', 'sub dir/né.txt', 'untracked.txt'];
    assert.deepEqual(changedPaths(root, 'main').paths, expected);
    // With no base named: origin/main where there is one, else main.
    assert.deepEqual(changedPaths(root).paths, expected);
    git(['update-ref', 'refs/remotes/origin/main', 'feat/x']);
    assert.equal(changedPaths(root).base, 'origin/main');
    assert.ok(!changedPaths(root).paths.includes('new-name.txt'));
    assert.throws(() => changedPaths(root, 'no-such-ref'), /no-such-ref/);
  });
});

// ------------------------------------------------------------------ the run

test('the steps are exactly what was selected, with the builds the checks read', () => {
  const steps = (...paths) => stepsFor(selected(...paths), { packages, map }).map(({ name, command }) => [name, command.join(' ')]);
  assert.deepEqual(steps('docs/INDEX.md'), [['check-context-budget', 'pnpm run check-context-budget'], ['check-brain', 'pnpm run check-brain']]);
  const release = Object.fromEntries(steps('scripts/release-desktop.mjs'));
  // `--force`: turbo's cache does not know the edges the map declares, and would replay a pass.
  assert.equal(release.packages, 'pnpm exec turbo run desktop#test whatsapp-sidecar#build @snugprotocol/protocol#build --force');
  assert.equal(release['host oneKit.test.ts'], 'pnpm --filter host exec vitest run src/__tests__/oneKit.test.ts');
  const blocks = Object.fromEntries(steps('scripts/lib/page-blocks.mjs'));
  assert.equal(blocks.e2e, 'node scripts/gate-local.mjs --only=e2e');
  // The browser suite opens builds of packages whose tests were not selected.
  for (const build of ['playground#build', 'server#build']) assert.ok(blocks.packages.split(' ').includes(build), build);
  // A lone test file brings the builds it imports.
  assert.equal(Object.fromEntries(steps('apps/share-relay/handler.mjs')).packages, 'pnpm exec turbo run share-relay#test @snugprotocol/protocol#build --force');
  assert.deepEqual(steps(), []);
});

const node = (code) => [process.execPath, '-e', code];

test('the run prints one line per check with its exit code, time and log, and fails if any failed', () => {
  const logs = mkdtempSync(join(tmpdir(), 'brain-affected-test-'));
  try {
    const printed = [];
    const run = (steps) => runSteps(steps, { root: REPO, logs, print: (line) => printed.push(line) });
    const good = { name: 'good', command: node('console.log("detail"); console.error("more")') };
    assert.equal(run([good]), 0);
    assert.equal(printed.length, 1);
    assert.match(printed[0], /^exit 0 +\d+\.\ds +good +(\S+)$/);
    assert.equal(readFileSync(printed[0].split(/\s+/).at(-1), 'utf8'), 'detail\nmore\n');

    printed.length = 0;
    const bad = { name: 'a bad/one', command: node('process.exit(3)') };
    const killed = { name: 'killed', command: node('process.kill(process.pid, "SIGKILL")') };
    const missing = { name: 'missing', command: ['no-such-program-here'] };
    assert.equal(run([bad, killed, missing, good]), 1);
    // One failure does not hide the rest.
    assert.deepEqual(printed.map((line) => line.split(/\s+/).slice(0, 2).join(' ')), ['exit 3', 'exit SIGKILL', 'exit ENOENT', 'exit 0']);
    for (const step of [bad, killed, missing]) assert.equal(run([step]), 1, step.name);
  } finally {
    rmSync(logs, { recursive: true, force: true });
  }
});

test('the command prints the selection, and refuses what it does not know', () => {
  const cli = (...args) => spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'affected', ...args], { cwd: REPO, encoding: 'utf8' });
  const shown = cli('--base', 'HEAD', '--json');
  assert.equal(shown.status, 0, shown.stderr);
  assert.deepEqual(Object.keys(JSON.parse(shown.stdout)), ['base', 'from', 'paths', 'everything', 'unmapped', 'packages', 'sweeps', 'checks', 'legs']);
  assert.match(cli('--base', 'HEAD').stdout, /^base {6}HEAD/);
  for (const args of [['--bogus'], ['--base'], ['--base', 'no-such-ref']]) assert.equal(cli(...args).status, 1, args.join(' '));
});
