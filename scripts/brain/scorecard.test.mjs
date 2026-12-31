// Unit tests for the scorecard and the brain's entry point (node:test, dependency-free; run
// by `pnpm run check-brain`). The history under test is a fixture repository; the last group
// holds the committed baseline and its FAIL table to each other.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { classifyCommit, COMMIT_KINDS, scorecard } from './commands/scorecard.mjs';
import { withRepo } from './fixtures/repo.mjs';
import { readVerdicts } from './lib/journal.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const CLI = join(HERE, 'cli.mjs');
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

// ------------------------------------------------------------------ commit kinds

// Real subjects of the loop's branches (PRs #225 to #229), the task id replaced.
const SUBJECTS = [
  ['verify', 'TASK-1: verify slice 2, second pass'],
  ['verify', 'TASK-1: verify slice 1 (FAIL)'],
  ['verify', 'TASK-1: S2 verify (PASS)'],
  ['verify', 'TASK-1: slice 4 verification'],
  ['verify', 'TASK-1: verify slice 20 — PASS; journal entry in the side file (probes, notes)'],
  ['fold', 'TASK-1: merge slice 3'],
  ['fold', 'TASK-1: fold slice 3 journal, row done'],
  ['journal', 'TASK-1: slice 2 fix 1 journal entry (side file)'],
  ['journal', 'TASK-1: slice 1 fix 1 done (aafcf50); journal'],
  ['journal', 'TASK-1 S13: journal side file'],
  ['journal', 'TASK-1: S5 row done'],
  ['fix', 'TASK-1: S2 fix 1 — edges of a tolerant match are line edges'],
  ['fix', 'TASK-1 S13 fix 2: tests first — the caution'],
  ['fix', 'TASK-1: slice 3 fix — the demo guard lives where the demo agent is built'],
  ['conductor', 'TASK-1: slice(s) 1,2 in-progress'],
  ['conductor', 'TASK-1: slice 5 in progress'],
  ['conductor', 'TASK-1: slice 4 verified; slice 5 in-progress on fable'],
  ['conductor', 'TASK-1: slice 14 — verification FAIL on one path; rulings for fix 1'],
  ['conductor', 'TASK-1: slice 9 folded; accepted default differences recorded'],
  ['conductor', 'TASK-1: Q5.1 answered by the owner (raise only)'],
  ['journal', 'TASK-1: row 17 — an app with no tables is never rehearsed (found by slice 16)'],
  ['journal', 'TASK-1: slice 20 — side file: the entry within its word limit'],
  ['work', 'TASK-1: S10 — the search-cap row made to bite'],
  ['work', 'TASK-1: spec, plan and slices'],
  ['work', 'TASK-1: close-out review — the key is the last thing read before a key turn is built'],
  ['work', 'Desktop v0.1.5 — release bumps; TASK-1 closed'],
];

test('commit kinds: the loop\'s own subjects are read as what they were', () => {
  for (const [kind, subject] of SUBJECTS) assert.equal(classifyCommit({ subject, parents: 1 }), kind, subject);
});

test('commit kinds: the subjects the playbook prescribes are counted as what they are', () => {
  const text = readFileSync(join(REPO, 'brain/commands/run-slices.md'), 'utf8');
  const kinds = [
    ['conductor', 'slice <k> in-progress'],
    ['journal', 'row <k> done'],
    ['journal', 'journal — <what>'],
    ['work', 'S<k> — …'],
    ['journal', 'slice <k> journal'],
    ['verify', 'verify slice <k>'],
    ['fix', 'slice <k> fix <n> — …'],
  ];
  for (const [kind, subject] of kinds) {
    assert.ok(text.includes(`\`<id>: ${subject}\``), `run-slices.md prescribes no \`<id>: ${subject}\``);
    const real = `TASK-20260101-x: ${subject.replace(/<[kn]>/g, '2').replace('<what>', 'ledger')}`;
    assert.equal(classifyCommit({ subject: real, parents: 1 }), kind, real);
  }
});

test('commit kinds: a merge commit is a fold whatever its subject says', () => {
  assert.equal(classifyCommit({ subject: "Merge remote-tracking branch 'origin/main' into feat/x", parents: 2 }), 'fold');
});

// ------------------------------------------------------------------ verdicts

test('verdicts: both entry formats are read; conductor and plan-review entries are not verdicts', () => {
  const text = [
    '### 2026-12-07 — slice 1 verifier (sonnet/medium)', 'PASS', '',
    '### 2026-12-07 — slice 5 verifier (opus/medium)', '**PASS**', '- Nits (no FAIL)', '',
    '### 2026-12-21 — plan review (opus/high)', '- **Verdict**: APPROVE WITH CHANGES', '',
    '### 2026-12-21 — verify slice 2 (fable/high)', '- **Verdict**: FAIL — one must-fix. A second PASS is needed.', '',
    '### 2026-12-21 — conductor (fable) — slice 2: first verification FAIL; a fix starts', 'FAIL', '',
    '### 2026-12-21 — verify slice 2, second pass (opus/high)', '- **Verdict**: PASS. Closed.', '',
  ].join('\n');
  assert.deepEqual(readVerdicts(text), [
    { slice: 1, verdict: 'PASS' },
    { slice: 5, verdict: 'PASS' },
    { slice: 2, verdict: 'FAIL' },
    { slice: 2, verdict: 'PASS' },
  ]);
});

test('verdicts: a verifier entry with no verdict is reported as unread, never dropped', () => {
  assert.deepEqual(readVerdicts('### 2026-12-21 — verify slice 7 (opus/high)\n- looks fine\n'), [{ slice: 7, verdict: 'UNREAD' }]);
});

// ------------------------------------------------------------------ the fixture history

const ADR = 'docs/decisions/0080-slice-loop.md';
const taskPath = (id) => `docs/tasks/active/${id}.md`;
const SLICES = '## Slices\n\n| # | Goal |\n|---|---|\n| 1 | one |\n';
const taskText = (id, { regressionOf = 'none', journal = '' } = {}) =>
  `# ${id}: a task\n\n- **Status**: planned\n- **Regression of**: ${regressionOf}\n\n## Spec\n\nText.\n\n${SLICES}\n## Session journal\n${journal}`;

/** main with the slice loop adopted in PR #2, and one PR (#1) from before it. */
function adoptLoop({ git, commit, squash }) {
  commit('start', { 'AGENTS.md': 'a'.repeat(100), 'docs/INDEX.md': 'i'.repeat(50) }, '2026-01-01T00:00:00Z');
  git(['checkout', '-q', '-b', 'old']);
  commit('TASK-20260101-old: work', { [taskPath('TASK-20260101-old')]: taskText('TASK-20260101-old') }, '2026-01-01T01:00:00Z');
  commit('TASK-20260101-old: retire', { [taskPath('TASK-20260101-old')]: null }, '2026-01-01T02:00:00Z');
  squash('old', 1, 'TASK-20260101-old: before the loop', '2026-01-01T03:00:00Z');
  git(['checkout', '-q', '-b', 'adopt']);
  commit('add the decision', { [ADR]: '# ADR-0080\n' }, '2026-01-02T00:00:00Z');
  squash('adopt', 2, 'Adopt the loop', '2026-01-02T01:00:00Z');
}

/** A task run by the loop: 1 FAIL, 1 fix round, 1 PASS, a parallel slice folded, main merged in. */
function loopTask({ git, commit, squash }, id = 'TASK-20260103-alpha', number = 3) {
  const path = taskPath(id);
  const j1 = '\n### 2026-01-03 — slice 1 (opus/high)\n- **Changed**: x\n';
  const j2 = `${j1}\n### 2026-01-03 — verify slice 1 (fable/high)\n- **Verdict**: FAIL\n`;
  const j3 = `${j2}\n### 2026-01-03 — slice 1 fix 1 (opus/xhigh)\n- **Changed**: y\n`;
  const j4 = `${j3}\n### 2026-01-03 — verify slice 1, second pass (fable/high)\n- **Verdict**: PASS\n`;
  git(['checkout', '-q', '-b', id, 'main']);
  commit(`${id}: spec, plan and slices`, { [path]: taskText(id) }, '2026-01-03T10:00:00Z');
  commit(`${id}: slice 1 in-progress`, {}, '2026-01-03T10:10:00Z');
  commit(`${id}: S1 — the thing`, { 'src/a.js': '1' }, '2026-01-03T11:00:00Z');
  commit(`${id}: slice 1 done (abc1234); journal`, { [path]: taskText(id, { journal: j1 }) }, '2026-01-03T11:05:00Z');
  commit(`${id}: verify slice 1`, { [path]: taskText(id, { journal: j2 }) }, '2026-01-03T11:30:00Z');
  commit(`${id}: S1 fix 1 — the other thing`, { 'src/a.js': '2' }, '2026-01-03T12:00:00Z');
  git(['checkout', '-q', '-b', `${id}-s2`]);
  commit(`${id}: slice 2 — beside it`, { 'src/b.js': '1' }, '2026-01-03T12:10:00Z');
  git(['checkout', '-q', 'main']);
  commit('someone else on main', { 'src/c.js': '1' }, '2026-01-03T12:15:00Z');
  git(['checkout', '-q', id]);
  git(['merge', '-q', '--no-ff', `${id}-s2`, '-m', `${id}: merge slice 2`], '2026-01-03T12:20:00Z');
  git(['merge', '-q', '--no-ff', 'main', '-m', "Merge branch 'main'"], '2026-01-03T12:25:00Z');
  const peak = taskText(id, { journal: j4 });
  commit(`${id}: verify slice 1, second pass`, { [path]: peak }, '2026-01-03T13:00:00Z');
  commit(`${id}: retire the task file`, { [path]: null }, '2026-01-03T13:30:00Z');
  squash(id, number, `${id}: a change`, '2026-01-03T16:30:00Z');
  return { id, peakBytes: Buffer.byteLength(peak) };
}

test('scorecard: one loop task is measured from its branch', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const { id, peakBytes } = loopTask(repo);
    const { tasks } = scorecard({ repo: repo.root });
    assert.deepEqual(tasks, [
      {
        id,
        pullRequests: [3],
        firstCommitAt: '2026-01-03T10:00:00.000Z',
        mergedAt: '2026-01-03T16:30:00.000Z',
        leadTimeHours: 6.5,
        // The commit someone else put on main and this branch merged in is not the task's.
        commits: { total: 11, work: 4, fix: 1, verify: 2, journal: 1, fold: 2, conductor: 1 },
        verifier: { pass: 1, fail: 1, unread: 0 },
        fixRounds: 1,
        taskFilePeakBytes: peakBytes,
        regressions: [],
      },
    ]);
    assert.deepEqual(Object.keys(tasks[0].commits), ['total', ...COMMIT_KINDS]);
  });
});

test('scorecard: tasks from before the loop, and pull requests it did not run, are left out by name', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    repo.git(['checkout', '-q', '-b', 'typo']);
    repo.commit('fix a typo', { 'README.md': 'x' }, '2026-01-04T00:00:00Z');
    repo.squash('typo', 4, 'Fix a typo', '2026-01-04T01:00:00Z');
    const card = scorecard({ repo: repo.root });
    assert.deepEqual(card.tasks, []);
    assert.deepEqual(card.skipped, [
      { pullRequest: 2, reason: 'no task file on the branch' },
      { pullRequest: 4, reason: 'no task file on the branch' },
    ]);
  });
});

test('scorecard: a task merged in two pull requests is one row, from the first commit to the last merge', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const id = 'TASK-20260105-two-parts-v0.1.5';
    repo.git(['checkout', '-q', '-b', 'part-1']);
    repo.commit(`${id}: plan`, { [taskPath(id)]: taskText(id) }, '2026-01-05T00:00:00Z');
    repo.squash('part-1', 5, `${id}: part 1`, '2026-01-05T01:00:00Z');
    repo.git(['checkout', '-q', '-b', 'part-2']);
    repo.commit(`${id}: closed`, { [taskPath(id)]: null }, '2026-01-05T09:00:00Z');
    // No id in this title: the task file its branch touched says whose it is.
    repo.squash('part-2', 6, 'Part 2', '2026-01-05T10:00:00Z');
    const [task, ...rest] = scorecard({ repo: repo.root }).tasks;
    assert.deepEqual(rest, []);
    assert.deepEqual(task.pullRequests, [5, 6]);
    assert.equal(task.leadTimeHours, 10);
    assert.equal(task.commits.total, 2);
  });
});

test('scorecard: a second pull request that goes on from the first one\'s branch counts no commit twice', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const id = 'TASK-20260105-same-branch';
    repo.git(['checkout', '-q', '-b', 'same']);
    repo.commit(`${id}: plan`, { [taskPath(id)]: taskText(id) }, '2026-01-05T00:00:00Z');
    repo.commit(`${id}: verify slice 1`, { a: '1' }, '2026-01-05T00:10:00Z');
    repo.squash('same', 5, `${id}: part 1`, '2026-01-05T01:00:00Z');
    repo.git(['checkout', '-q', 'same']);
    repo.commit(`${id}: more`, { b: '1' }, '2026-01-05T09:00:00Z');
    repo.squash('same', 6, `${id}: part 2`, '2026-01-05T10:00:00Z');
    const [task] = scorecard({ repo: repo.root }).tasks;
    assert.equal(task.commits.total, 3);
    assert.equal(task.commits.verify, 1);
  });
});

test('scorecard: a later task that names an earlier one under "Regression of" counts against it', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const { id } = loopTask(repo);
    const repair = 'TASK-20260106-repair';
    repo.git(['checkout', '-q', '-b', 'repair']);
    repo.commit(`${repair}: plan`, { [taskPath(repair)]: taskText(repair, { regressionOf: id }) }, '2026-01-06T00:00:00Z');
    repo.commit(`${repair}: retire`, { [taskPath(repair)]: null }, '2026-01-06T01:00:00Z');
    repo.squash('repair', 7, `${repair}: repaired`, '2026-01-06T02:00:00Z');
    // Still active on main: planned, not merged by the loop yet, and already a regression.
    const second = 'TASK-20260107-second';
    repo.commit(`${second}: plan`, { [taskPath(second)]: taskText(second, { regressionOf: id }) }, '2026-01-07T00:00:00Z');
    const { tasks } = scorecard({ repo: repo.root });
    assert.deepEqual(tasks.map((t) => [t.id, t.regressions]), [[id, [repair, second]], [repair, []]]);
  });
});

test('scorecard: a task kept as a folder is measured whole, its verdicts read from the slice records', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const id = 'TASK-20260108-folder';
    const dir = `docs/tasks/active/${id}`;
    const files = {
      [`${dir}/task.md`]: `# ${id}: a task\n\n- **Regression of**: none\n`,
      [`${dir}/slices.json`]: '[]\n',
      [`${dir}/s1.md`]: '### 2026-01-08 — verify slice 1 (opus/high)\n- **Verdict**: PASS\n',
      [`${dir}/s2.md`]: '### 2026-01-08 — verify slice 2 (opus/high)\n- **Verdict**: FAIL\n\n### 2026-01-08 — slice 2 fix 1 (opus/high)\n',
    };
    repo.git(['checkout', '-q', '-b', 'folder']);
    repo.commit(`${id}: everything`, files, '2026-01-08T00:00:00Z');
    repo.commit(`${id}: retire`, Object.fromEntries(Object.keys(files).map((path) => [path, null])), '2026-01-08T01:00:00Z');
    repo.squash('folder', 8, `${id}: done`, '2026-01-08T02:00:00Z');
    const [task] = scorecard({ repo: repo.root }).tasks;
    assert.deepEqual(task.verifier, { pass: 1, fail: 1, unread: 0 });
    assert.equal(task.fixRounds, 1);
    assert.equal(task.taskFilePeakBytes, Object.values(files).reduce((sum, text) => sum + Buffer.byteLength(text), 0));
  });
});

test('scorecard: a pull request whose commits are not here is an error that says how to get them', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    loopTask(repo);
    repo.git(['update-ref', '-d', 'refs/remotes/pr/3']);
    assert.throws(() => scorecard({ repo: repo.root }), /pull request.*3.*brain scorecard --fetch/s);
  });
});

test('scorecard: --fetch gets exactly the missing pull requests, and a clone gives the same tasks', () => {
  withRepo((origin) => {
    adoptLoop(origin);
    loopTask(origin);
    for (const number of [1, 2, 3]) origin.git(['update-ref', `refs/pull/${number}/head`, `refs/remotes/pr/${number}`]);
    const parent = mkdtempSync(join(tmpdir(), 'brain-clone-'));
    try {
      const clone = join(parent, 'clone');
      origin.git(['clone', '-q', origin.root, clone]);
      assert.deepEqual(scorecard({ repo: clone, fetch: true }).tasks, scorecard({ repo: origin.root }).tasks);
      const fetched = origin.git(['-C', clone, 'for-each-ref', '--format=%(refname)', 'refs/remotes/pr']);
      assert.deepEqual(fetched.split('\n'), ['refs/remotes/pr/2', 'refs/remotes/pr/3']);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

test('scorecard: a history without ADR-0080 is an error, not an empty card', () => {
  withRepo((repo) => {
    repo.commit('start', { 'a.txt': 'a' });
    assert.throws(() => scorecard({ repo: repo.root }), /0080-slice-loop\.md/);
  });
});

test('scorecard: context weights are the committed files, paged or not', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    repo.commit('docs', {
      'docs/lessons.md': 'l'.repeat(10),
      'docs/lessons/one.md': 'p'.repeat(30),
      'docs/lessons/two.md': 'p'.repeat(20),
      [taskPath('TASK-20260109-small')]: 's',
      [taskPath('TASK-20260110-large')]: 'x'.repeat(500),
    });
    writeFileSync(join(repo.root, 'AGENTS.md'), 'not committed');
    const { weights } = scorecard({ repo: repo.root });
    assert.deepEqual(weights.rootAgentFiles, [{ path: 'AGENTS.md', bytes: 100 }]);
    assert.deepEqual(weights.planTimeDocs, [
      { path: 'docs/INDEX.md', bytes: 50, pages: 0, pagesBytes: 0, largestPageBytes: 0 },
      { path: 'docs/lessons.md', bytes: 10, pages: 2, pagesBytes: 50, largestPageBytes: 30 },
    ]);
    assert.deepEqual(weights.largestActiveTask, { path: taskPath('TASK-20260110-large'), bytes: 500 });
  });
});

// ------------------------------------------------------------------ the entry point

test('cli: with no command it lists every command it discovered', () => {
  const result = cli();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ {2}scorecard +\S/m);
});

test('cli: an unknown command fails and names the known ones', () => {
  for (const name of ['nonsense', '../lib/git', 'constructor']) {
    const result = cli(name);
    assert.equal(result.status, 2, name);
    assert.match(result.stderr, /unknown command.*scorecard/s);
  }
});

test('cli: a command that throws prints one line and exits 1', () => {
  withRepo((repo) => {
    repo.commit('start', { 'a.txt': 'a' });
    const result = cli('scorecard', '--repo', repo.root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^brain scorecard: .*0080-slice-loop\.md.*\n$/);
  });
});

test('cli: scorecard rejects a flag it does not know', () => {
  const result = cli('scorecard', '--jsn');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--jsn/);
});

test('cli: scorecard prints a table; --json and --out carry the same card', () => {
  withRepo((repo) => {
    adoptLoop(repo);
    const { id } = loopTask(repo);
    const table = cli('scorecard', '--repo', repo.root);
    assert.equal(table.status, 0, table.stderr);
    assert.match(table.stdout, new RegExp(`${id}.*6\\.5`));

    const json = cli('scorecard', '--repo', repo.root, '--json');
    assert.deepEqual(JSON.parse(json.stdout), scorecard({ repo: repo.root }));

    const dir = mkdtempSync(join(tmpdir(), 'brain-out-'));
    try {
      const out = join(dir, 'card.json');
      assert.equal(cli('scorecard', '--repo', repo.root, '--out', out).status, 0);
      assert.equal(readFileSync(out, 'utf8'), json.stdout);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ------------------------------------------------------------------ the committed baseline

const CLASSES = ['behaviour defect', 'test defect', 'record wording'];
const BUCKETS = ['High-tier code', 'other code', 'records'];

/** Rows of the first table under `heading`, as arrays of trimmed cells. */
function tableUnder(markdown, heading) {
  const section = markdown.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? '';
  return section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

test('baseline: every FAIL it counts is classified, and the verdict table adds up to it', () => {
  const { tasks } = JSON.parse(readFileSync(join(REPO, 'brain/scorecard/baseline.json'), 'utf8'));
  const markdown = readFileSync(join(REPO, 'brain/scorecard/verifier-fails.md'), 'utf8');
  const fails = tableUnder(markdown, 'Every FAIL').map(([task, slice, bucket, cls]) => ({ task, slice, bucket, cls }));
  const verdicts = tableUnder(markdown, 'Every verified slice').map(([task, slice, bucket, pass, fail]) => ({
    task, slice, bucket, pass: Number(pass), fail: Number(fail),
  }));
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

  assert.ok(tasks.length > 0 && fails.length > 0, 'the baseline is not empty');
  for (const { bucket, cls } of fails) assert.ok(BUCKETS.includes(bucket) && CLASSES.includes(cls), `${bucket} / ${cls}`);
  for (const { id, verifier } of tasks) {
    const own = verdicts.filter(({ task }) => task === id);
    assert.deepEqual({ pass: sum(own, 'pass'), fail: sum(own, 'fail'), unread: 0 }, verifier, id);
  }
  for (const { task, slice, bucket, fail } of verdicts) {
    const own = fails.filter((row) => row.task === task && row.slice === slice);
    assert.equal(own.length, fail, `${task} slice ${slice}`);
    for (const row of own) assert.equal(row.bucket, bucket, `${task} slice ${slice}`);
  }
  assert.equal(fails.length, sum(verdicts, 'fail'), 'no FAIL row names a slice the verdict table lacks');

  for (const [bucket, total, pass, fail, ...classes] of tableUnder(markdown, 'Per bucket')) {
    const own = verdicts.filter((row) => row.bucket === bucket);
    const expected = [sum(own, 'pass') + sum(own, 'fail'), sum(own, 'pass'), sum(own, 'fail')];
    for (const cls of CLASSES) expected.push(fails.filter((row) => row.bucket === bucket && row.cls === cls).length);
    assert.deepEqual([total, pass, fail, ...classes].map(Number), expected, bucket);
  }
});
