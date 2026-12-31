// Unit tests for `brain task` (node:test, dependency-free; run by `pnpm run check-brain`).
// Every operation runs through the command itself, on a throwaway git repository that has
// this repo's own template and an empty index of done tasks.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkTaskFolders, TASK_BUDGETS } from '../check-context-budget.mjs';
import { withRepo } from './fixtures/repo.mjs';
import { countFixRounds, hasSliceEntry, readTestCommands, readVerdicts } from './lib/journal.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const CLI = join(HERE, 'cli.mjs');
const TEMPLATE = 'docs/tasks/TEMPLATE';
const INDEX = 'docs/tasks/done/INDEX.md';
const ID = 'TASK-20260301-sample';
const DIR = `docs/tasks/active/${ID}`;

const TEMPLATE_FILES = Object.fromEntries(
  (existsSync(join(REPO, TEMPLATE)) ? readdirSync(join(REPO, TEMPLATE)) : []).map((name) => [
    `${TEMPLATE}/${name}`,
    readFileSync(join(REPO, TEMPLATE, name), 'utf8'),
  ]),
);

/** A repository with the template, on a task branch, and the few moves the tests repeat. */
function withTasks(run) {
  withRepo((repo) => {
    repo.commit('start', { ...TEMPLATE_FILES, [INDEX]: '# Done tasks\n\n- **TASK-20260101-old** — An old one\n' });
    repo.git(['checkout', '-q', '-b', `feat/${ID}`]);
    const cli = (sub, ...args) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, 'task', sub, ...args, '--repo', repo.root], { encoding: 'utf8' });
      return { status, stdout, stderr };
    };
    const ok = (...args) => {
      const result = cli(...args);
      assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}${result.stdout}`);
      return result.stdout;
    };
    const fails = (pattern, ...args) => {
      const result = cli(...args);
      assert.equal(result.status, 1, `${args.join(' ')} did not fail: ${result.stdout}`);
      assert.match(result.stderr + result.stdout, pattern);
    };
    const read = (path) => readFileSync(join(repo.root, path), 'utf8');
    const save = (subject = 'save') => {
      repo.git(['add', '-A']);
      repo.git(['commit', '-q', '--allow-empty', '-m', subject]);
      return repo.git(['rev-parse', 'HEAD']);
    };
    run({
      ...repo,
      ok,
      fails,
      read,
      save,
      write: (path, text) => writeFileSync(join(repo.root, path), text),
      rows: () => JSON.parse(ok('rows', ID, '--json')).slices,
      row: (k) => JSON.parse(ok('rows', ID, '--json')).slices.find((row) => row.k === k),
      ready: () => JSON.parse(ok('ready', ID, '--json')),
      ledger: () => read(`${DIR}/ledger.jsonl`).trim().split('\n').map((line) => JSON.parse(line)),
    });
  });
}

/** The same, with a planned task of three slices (2 and 3 after 1) and its close-out, row 4. */
const withPlan = (run) =>
  withTasks((t) => {
    t.ok('new', ID, '--title', 'A sample task');
    t.ok('set', ID, '1', '--goal', 'First', '--tier', 'deep', '--paths', 'a/');
    t.ok('set', ID, '2', '--goal', 'Second', '--tier', 'routine', '--after', '1', '--paths', 'b/one.mjs,c');
    t.ok('set', ID, '3', '--goal', 'Third', '--tier', 'routine', '--after', '1', '--paths', 'd');
    t.save('plan');
    run(t);
  });

const record = (k, commands = ['true'], more = '') =>
  [`### 2026-03-01 — slice ${k} (model/high)`, '- **Changed**: it', ...commands.map((c) => `- **Tests**: \`${c}\` · tree abc · exit 0`), '- **Deviations**: none', more, ''].join('\n');

const verdict = (k, said = 'PASS') => `\n### 2026-03-01 — verify slice ${k} (other/high)\n- **Verdict**: ${said}\n`;

/** Take row k from open to done the way the conductor does; its record is `text`. */
function deliver(t, k, text = record(k) + verdict(k)) {
  t.ok('set', ID, String(k), '--status', 'in-progress');
  t.write(`${DIR}/s${k}.md`, text);
  const sha = t.save(`slice ${k}`);
  t.ok('check', ID, String(k), '--commit', sha);
  t.ok('set', ID, String(k), '--status', 'done', '--commit', sha);
  t.save(`slice ${k} done`);
  return sha;
}

// ------------------------------------------------------------------ new

test('new: a folder with the header filled, the close-out row, and nothing over budget', () => {
  withTasks((t) => {
    t.ok('new', ID, '--title', 'A sample task', '--risk', 'high');
    assert.deepEqual(readdirSync(join(t.root, DIR)).sort(), ['slices.json', 'task.md']);
    const text = t.read(`${DIR}/task.md`);
    assert.match(text, new RegExp(`^# ${ID}: A sample task\n`));
    assert.match(text, /^- \*\*Risk tier\*\*: high\b/m);
    assert.match(text, /^- \*\*Regression of\*\*: none/m);
    assert.match(text, new RegExp(`^- \\*\\*Branch\\*\\*: \`feat/${ID}\``, 'm'));
    assert.doesNotMatch(text, /YYYYMMDD|<title>/);
    const rows = t.rows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].closeOut, true);
    assert.equal(rows[0].status, 'open');
    assert.equal(rows[0].tier, 'deep');
    assert.deepEqual(checkTaskFolders(t.root).violations, []);
  });
});

test('new: refuses a bad id, an unknown risk, and an id that is active or done', () => {
  withTasks((t) => {
    t.fails(/not a task id/, 'new', '../../evil', '--title', 'x');
    t.fails(/not a task id/, 'new', 'TASK-2026-short', '--title', 'x');
    t.fails(/--title/, 'new', ID);
    t.fails(/risk/, 'new', ID, '--title', 'x', '--risk', 'extreme');
    t.fails(/done/, 'new', 'TASK-20260101-old', '--title', 'x');
    t.ok('new', ID, '--title', 'x');
    t.fails(/already/, 'new', ID, '--title', 'x');
    t.write('docs/tasks/active/TASK-20260302-single.md', '# old kind\n');
    t.fails(/already/, 'new', 'TASK-20260302-single', '--title', 'x');
  });
});

test('new: a title is taken as written, whatever it holds', () => {
  withTasks((t) => {
    t.ok('new', ID, '--title', "Costs $& and $1, `code`");
    assert.ok(t.read(`${DIR}/task.md`).startsWith(`# ${ID}: Costs $& and $1, \`code\`\n`));
  });
});

// ------------------------------------------------------------------ the table

test('set: adding a row keeps the close-out last, numbered after it', () => {
  withPlan((t) => {
    assert.deepEqual(t.rows().map(({ k, closeOut = false }) => [k, closeOut]), [[1, false], [2, false], [3, false], [4, true]]);
    assert.deepEqual(t.row(2), { k: 2, goal: 'Second', after: [1], tier: 'routine', paths: ['b/one.mjs', 'c'], status: 'open' });
  });
});

test('set: a new row needs a goal and a tier; what cannot be a row is refused and nothing is written', () => {
  withPlan((t) => {
    const before = t.read(`${DIR}/slices.json`);
    t.fails(/--goal and --tier/, 'set', ID, '7', '--goal', 'x');
    t.fails(/tier/, 'set', ID, '7', '--goal', 'x', '--tier', 'huge');
    t.fails(/no slice 9/, 'set', ID, '2', '--after', '9');
    t.fails(/wait for each other/, 'set', ID, '1', '--after', '2');
    t.fails(/wait for each other/, 'set', ID, '1', '--after', '1');
    t.fails(/close-out/, 'set', ID, '4', '--after', '1');
    t.fails(/close-out/, 'set', ID, '3', '--after', '4');
    t.fails(/path/, 'set', ID, '3', '--paths', '../outside');
    t.fails(/path/, 'set', ID, '3', '--paths', 'src/*.mjs');
    t.fails(/status/, 'set', ID, '1', '--status', 'finished');
    t.fails(/nothing to set/, 'set', ID, '1');
    t.fails(/slice number/, 'set', ID, '0', '--goal', 'x', '--tier', 'deep');
    assert.equal(t.read(`${DIR}/slices.json`), before);
  });
});

test('a table edited into nonsense by hand is refused by every command that reads it', () => {
  withPlan((t) => {
    t.write(`${DIR}/slices.json`, '[{"k":1,"goal":"x","after":[],"tier":"deep","paths":[],"status":"open"}]\n');
    t.fails(/close-out/, 'ready', ID);
    t.write(`${DIR}/slices.json`, '{');
    t.fails(/slices\.json/, 'rows', ID);
  });
});

test('rows: header, one line per slice and the open questions, found by part of the id', () => {
  withPlan((t) => {
    t.write(`${DIR}/s1.md`, `${record(1)}\n### 2026-03-01 — verify slice 1 (other/high)\n- **Verdict**: FAIL\n`);
    const text = t.ok('rows', 'sample');
    assert.match(text, new RegExp(`^${ID}: A sample task`));
    assert.match(text, /^- \*\*Status\*\*: /m);
    assert.match(text, /^- \*\*Risk tier\*\*: medium/m);
    assert.match(text, /^ *1 +open +deep .*FAIL.* First$/m);
    assert.match(text, /^ *2 +open +routine .* Second$/m);
    assert.equal(text.split('\n').filter((line) => /^ *\d+ /.test(line)).length, 4);
  });
});

test('a task that is not here is an error that says where it is, or what it is', () => {
  withPlan((t) => {
    t.git(['checkout', '-q', 'main']);
    t.fails(new RegExp(`feat/${ID}`), 'rows', 'sample');
    t.fails(/no task/, 'rows', 'nowhere');
    mkdirSync(join(t.root, 'docs/tasks/active'), { recursive: true });
    t.write('docs/tasks/active/TASK-20260302-single.md', '# old kind\n');
    t.fails(/single file/, 'rows', 'single');
  });
});

test('a name that fits two tasks is refused, an exact id is not', () => {
  withPlan((t) => {
    t.ok('new', `${ID}-two`, '--title', 'x');
    t.fails(/2 tasks/, 'rows', 'sample');
    t.ok('rows', ID);
  });
});

// ------------------------------------------------------------------ ready

test('ready: only slices whose After rows are done, together only where paths are disjoint', () => {
  withPlan((t) => {
    assert.deepEqual(t.ready().start, [1]);
    deliver(t, 1);
    assert.deepEqual(t.ready().start, [2, 3]);
    // `b` holds slice 2's `b/one.mjs`; `cc` only starts like its `c`.
    t.ok('set', ID, '3', '--paths', 'b');
    assert.deepEqual(t.ready().start, [2]);
    assert.match(t.ready().waiting.find(({ k }) => k === 3).why, /shares b with slice 2/);
    t.ok('set', ID, '3', '--paths', 'cc');
    assert.deepEqual(t.ready().start, [2, 3]);
  });
});

test('ready: a slice waits for one in progress on the same paths, and one with no paths runs alone', () => {
  withPlan((t) => {
    deliver(t, 1);
    t.ok('set', ID, '2', '--status', 'in-progress');
    assert.deepEqual(t.ready().start, [3]);
    t.ok('set', ID, '3', '--paths', 'c/deep');
    assert.deepEqual(t.ready().start, []);
    t.ok('set', ID, '3', '--paths', 'none');
    assert.deepEqual(t.ready().start, []);
    assert.match(t.ready().waiting.find(({ k }) => k === 3).why, /names no paths/);
  });
});

test('ready: the close-out comes last, after every other row, split rows included', () => {
  withPlan((t) => {
    for (const k of [1, 2, 3]) {
      assert.ok(!t.ready().start.includes(4));
      deliver(t, k);
    }
    assert.deepEqual(t.ready().start, [4]);
    t.ok('set', ID, '5', '--goal', 'Fix a red check', '--tier', 'routine');
    assert.deepEqual(t.ready().start, [5]);
    assert.equal(t.rows().at(-1).k, 4);
  });
});

// ------------------------------------------------------------------ status changes

test('set: a slice cannot start before the ones it runs after', () => {
  withPlan((t) => {
    t.fails(/after 1/, 'set', ID, '2', '--status', 'in-progress');
    t.ok('set', ID, '1', '--status', 'in-progress', '--model', 'm', '--effort', 'high');
    assert.equal(t.row(1).model, 'm');
    assert.equal(t.row(1).effort, 'high');
  });
});

test('set: done needs a commit on the branch, a record, checks green for that commit and no FAIL', () => {
  withPlan((t) => {
    t.fails(/in progress/, 'set', ID, '1', '--status', 'done', '--commit', 'HEAD');
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.fails(/--commit/, 'set', ID, '1', '--status', 'done');
    t.fails(/no entry/, 'set', ID, '1', '--status', 'done', '--commit', 'HEAD');
    t.write(`${DIR}/s1.md`, record(1, ['true', 'test -e a.txt']));
    const first = t.save();
    t.fails(/not been checked/, 'set', ID, '1', '--status', 'done', '--commit', first);
    t.fails(/exit 1/, 'check', ID, '1', '--commit', first);
    t.fails(/exit 1/, 'set', ID, '1', '--status', 'done', '--commit', first);

    t.write('a.txt', 'x');
    const second = t.save();
    t.fails(/exit 1|not been checked/, 'set', ID, '1', '--status', 'done', '--commit', second);
    t.ok('check', ID, '1', '--commit', second);
    appendFileSync(join(t.root, DIR, 's1.md'), '\n### 2026-03-01 — verify slice 1 (m/high)\n- **Verdict**: FAIL\n');
    t.fails(/FAIL/, 'set', ID, '1', '--status', 'done', '--commit', second);
    appendFileSync(join(t.root, DIR, 's1.md'), '\n### 2026-03-01 — verify slice 1, second pass (m/high)\n- **Verdict**: PASS\n');

    t.git(['branch', 'elsewhere', 'main']);
    t.git(['stash', '-q', '-u']);
    t.git(['checkout', '-q', 'elsewhere']);
    const foreign = t.save('not on the task branch');
    t.git(['checkout', '-q', `feat/${ID}`]);
    t.git(['stash', 'pop', '-q']);
    t.fails(/not on this branch/, 'set', ID, '1', '--status', 'done', '--commit', foreign);
    t.fails(/no commit/, 'set', ID, '1', '--status', 'done', '--commit', 'deadbeef');

    t.ok('set', ID, '1', '--status', 'done', '--commit', second);
    assert.equal(t.row(1).status, 'done');
    assert.ok(second.startsWith(t.row(1).commit));
  });
});

test('set: a blocked slice reopens only on evidence', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--blocked', 'the suite needs a tool that is not here');
    assert.match(t.ready().waiting.find(({ k }) => k === 1).why, /blocked: agent — the suite needs/);
    t.fails(/--note/, 'set', ID, '1', '--status', 'open');
    t.ok('set', ID, '1', '--status', 'open', '--note', 'the tool is installed');
    assert.equal(t.row(1).note, 'the tool is installed');
    assert.equal(t.row(1).blocked, undefined);
    assert.deepEqual(t.ready().start, [1]);
  });
});

test('set: a done row reopens only with a note, and drops its commit', () => {
  withPlan((t) => {
    deliver(t, 1);
    t.fails(/--note/, 'set', ID, '1', '--status', 'open');
    t.ok('set', ID, '1', '--status', 'open', '--note', 'CI found a hole');
    assert.equal(t.row(1).commit, undefined);
  });
});

test('set: without a slice it sets the status of the task, and only that line', () => {
  withPlan((t) => {
    const before = t.read(`${DIR}/task.md`);
    t.ok('set', ID, '--status', 'in-progress — slice 1 of $& runs');
    const after = t.read(`${DIR}/task.md`);
    assert.match(after, /^- \*\*Status\*\*: in-progress — slice 1 of \$& runs$/m);
    const rest = (text) => text.split('\n').filter((line) => !line.startsWith('- **Status**:'));
    assert.deepEqual(rest(after), rest(before));
    t.fails(/draft, planned/, 'set', ID, '--status', 'going well');
    t.fails(/slice/, 'set', ID, '--goal', 'x');
  });
});

test('set: done looks at the last run of each command, at the commit it is given and no other', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, record(1, ['test ! -e .git/broken']) + verdict(1));
    const first = t.save();
    t.ok('check', ID, '1', '--commit', first);
    t.write('.git/broken', 'x');
    t.fails(/exit 1/, 'check', ID, '1', '--commit', first);
    t.fails(/exit 1/, 'set', ID, '1', '--status', 'done', '--commit', first);
    rmSync(join(t.root, '.git/broken'));
    t.ok('check', ID, '1', '--commit', first);
    const second = t.save('a later commit');
    t.fails(/not been checked at/, 'set', ID, '1', '--status', 'done', '--commit', second);
    t.ok('set', ID, '1', '--status', 'done', '--commit', first);
  });
});

test('set: done needs a check that can be read, whatever else the record says', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    // Without its backticks the line names no command, so nothing was run for it.
    t.write(`${DIR}/s1.md`, record(1).replace('`true`', 'true') + verdict(1));
    t.fails(/names no test/, 'set', ID, '1', '--status', 'done', '--commit', t.save());
  });
});

test('set: at medium and high risk done needs a PASS; an entry that says neither is no PASS', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, record(1));
    const sha = t.save();
    t.ok('check', ID, '1', '--commit', sha);
    const done = ['set', ID, '1', '--status', 'done', '--commit', sha];
    t.fails(/no verdict/, ...done);
    t.write(`${DIR}/s1.md`, record(1) + verdict(1, 'looks fine'));
    t.fails(/UNREAD/, ...done);
    // Two slips of the pen that must not hide a FAIL.
    t.write(`${DIR}/s1.md`, record(1) + verdict(1, 'FAIL').replace('2026-03-01', '2026-03-01 14:05'));
    t.fails(/FAIL/, ...done);
    t.write(`${DIR}/s1.md`, record(1) + verdict(1, 'FAIL').replace('**Verdict**:', '**Verdict:**'));
    t.fails(/FAIL/, ...done);
    // The tier as a person writes it, or no tier at all, is no way round it; only `low` is.
    const tier = (from, to) => t.write(`${DIR}/task.md`, t.read(`${DIR}/task.md`).replace(`**Risk tier**: ${from}`, `**Risk tier**: ${to}`));
    t.write(`${DIR}/s1.md`, record(1));
    tier('medium', 'High');
    t.fails(/no verdict/, ...done);
    tier('High', '**medium**');
    t.fails(/no verdict/, ...done);
    tier('**medium**', 'low');
    t.write(`${DIR}/s1.md`, record(1) + verdict(1, 'FAIL'));
    t.fails(/FAIL/, ...done);
    t.write(`${DIR}/s1.md`, record(1));
    t.ok(...done);
  });
});

test('set: a verdict is on what came before it: work added after a PASS needs another', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    const fix = '\n### 2026-03-02 — slice 1 fix 1 (m/high)\n- **Changed**: more\n';
    t.write(`${DIR}/s1.md`, record(1) + verdict(1) + fix);
    const sha = t.save();
    t.ok('check', ID, '1', '--commit', sha);
    t.fails(/no verdict since/, 'set', ID, '1', '--status', 'done', '--commit', sha);
    t.write(`${DIR}/s1.md`, record(1) + verdict(1, 'FAIL') + fix + verdict(1));
    t.ok('set', ID, '1', '--status', 'done', '--commit', sha);
  });
});

test('set: done copies what the slice left for later ones into Decisions, once', () => {
  withPlan((t) => {
    const notes = '\n## For later slices\n\n- `open()` now takes a path, not $& a name\n';
    deliver(t, 1, record(1) + notes + verdict(1));
    const decisions = () => t.read(`${DIR}/task.md`).split(/^## Decisions & surprises$/m)[1];
    assert.match(decisions(), /\*\*From slice 1\*\*\n\n- `open\(\)` now takes a path, not \$& a name\n/);
    assert.doesNotMatch(decisions(), /Verdict/);
    t.ok('set', ID, '1', '--status', 'open', '--note', 'again');
    deliver(t, 1, record(1) + notes + verdict(1));
    assert.equal(decisions().split('From slice 1').length, 2);
  });
});

test('set: done loses no note: sub-headings are part of it, and one that cannot be read or does not fit is refused', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    const at = (notes) => t.write(`${DIR}/s1.md`, record(1) + notes + verdict(1));
    at('');
    const sha = t.save();
    t.ok('check', ID, '1', '--commit', sha);
    const done = ['set', ID, '1', '--status', 'done', '--commit', sha];
    const before = t.read(`${DIR}/task.md`);
    at('\n## For later slices: the API\n\n- x\n');
    t.fails(/For later slices/, ...done);
    at('\n## For later slices\n\n');
    t.fails(/For later slices/, ...done);
    at(`\n## For later slices\n\n${'x'.repeat(33_000)}\n`);
    t.fails(/over its budget|32768/, ...done);
    assert.equal(t.read(`${DIR}/task.md`), before);
    assert.equal(t.row(1).status, 'in-progress');

    t.write(`${DIR}/task.md`, `${before.trimEnd()}\n\n## Decisions from the review\n\nKept.\n`);
    at('\n## For later slices \n\n### The API\n\n- `open()` takes a path\n');
    t.ok(...done);
    const after = t.read(`${DIR}/task.md`);
    assert.match(after, /\*\*From slice 1\*\*\n\n### The API\n\n- `open\(\)` takes a path\n\n## Decisions from the review\n\nKept\.\n$/);
    assert.doesNotMatch(after, /Verdict/);
  });
});

// ------------------------------------------------------------------ owner questions

const QUESTION = 'Q1.1 (slice 1): Which colour? | red / blue | red';

test('owner question: raised in a slice record, shown, answered into task.md, and its row reopened', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, `${QUESTION}\n\n${record(1)}`);
    t.ok('set', ID, '1', '--blocked', 'Q1.1');
    assert.match(t.ready().waiting.find(({ k }) => k === 1).why, /blocked: owner — Q1\.1/);
    assert.ok(t.ok('rows', ID).includes(QUESTION));
    t.fails(/no answer/, 'set', ID, '1', '--status', 'open');

    t.ok('set', ID, 'Q1.1', '--answer', 'Blue, and "only" blue: $1');
    const section = t.read(`${DIR}/task.md`).split(/^## Owner questions$/m)[1].split(/^## /m)[0];
    assert.match(section, /Q1\.1 \(slice 1\): Which colour\? .*\n {2}- Answer \(owner, \d{4}-\d\d-\d\d\): "Blue, and "only" blue: \$1"\n/);
    assert.equal(t.row(1).status, 'open');
    assert.ok(!t.ok('rows', ID).includes('Which colour?'));
  });
});

test('owner question: a ruling answers it too; one already in task.md is not copied', () => {
  withPlan((t) => {
    t.write(`${DIR}/task.md`, t.read(`${DIR}/task.md`).replace(/^## Owner questions$/m, (heading) => `${heading}\n\n${QUESTION}\n\nQ2.1 (slice 2): Another? | yes / no | yes`));
    t.ok('set', ID, '1', '--blocked', 'Q1.1');
    t.ok('set', ID, 'Q1.1', '--ruling', 'red, because it is reversible');
    const text = t.read(`${DIR}/task.md`);
    assert.equal(text.split('Which colour?').length, 2);
    assert.match(text, /Which colour\?.*\n {2}- Ruling \(conductor, [\d-]+\): red, because it is reversible\n\nQ2\.1/);
    assert.equal(t.row(1).status, 'open');
    assert.deepEqual(JSON.parse(t.ok('rows', ID, '--json')).questions.map(({ id }) => id), ['Q2.1']);
  });
});

test('owner question: one that nobody asked can neither block a row nor be answered', () => {
  withPlan((t) => {
    t.fails(/no question Q9\.9/, 'set', ID, '1', '--blocked', 'Q9.9');
    t.fails(/no question Q9\.9/, 'set', ID, 'Q9.9', '--answer', 'x');
    t.write(`${DIR}/s1.md`, `${QUESTION}\n`);
    t.fails(/--answer or --ruling/, 'set', ID, 'Q1.1');
    t.fails(/--answer or --ruling/, 'set', ID, 'Q1.1', '--answer', 'x', '--ruling', 'y');
  });
});

// ------------------------------------------------------------------ split

const SPLIT = [
  '', '## Rows to add', '',
  '| # | Goal | After | Tier | Paths |', '|---|---|---|---|---|',
  '| a | The rest of it | 1 | deep | `x/one` `x/two` |',
  '| b | Its docs | 1, a | mechanical | docs/x |', '',
].join('\n');

test('split: the rows a slice left are added above the close-out, and what waited for it waits for them', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, record(1) + SPLIT);
    t.ok('set', ID, '--split', '1');
    assert.deepEqual(t.rows().map(({ k }) => k), [1, 2, 3, 5, 6, 4]);
    assert.deepEqual(t.row(5), { k: 5, goal: 'The rest of it', after: [1], tier: 'deep', paths: ['x/one', 'x/two'], status: 'open', from: 1 });
    assert.deepEqual(t.row(6).after, [1, 5]);
    assert.deepEqual(t.row(2).after, [1, 5, 6]);
    t.fails(/already/, 'set', ID, '--split', '1');
  });
});

test('split: a slice is not done, nor the task closed, while the rows it left are not in the table', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, record(1) + SPLIT + verdict(1));
    const sha = t.save();
    t.ok('check', ID, '1', '--commit', sha);
    t.fails(/--split 1/, 'set', ID, '1', '--status', 'done', '--commit', sha);
    t.fails(/--split 1/, 'close', ID);
    t.ok('set', ID, '--split', '1');
    const done = ['set', ID, '1', '--status', 'done', '--commit', sha];
    // A row a fix round left after the split, and a section whose rows are not lettered.
    t.write(`${DIR}/s1.md`, record(1) + SPLIT.replace('| b |', '| c | One more | 1 | deep | y |\n| b |') + verdict(1));
    t.fails(/"One more" is not in the table/, ...done);
    t.write(`${DIR}/s1.md`, record(1) + SPLIT.replace('| a |', '| 1 |').replace('| b |', '| 2 |') + verdict(1));
    t.fails(/no row that can be read/, ...done);
    t.write(`${DIR}/s1.md`, record(1) + SPLIT + verdict(1));
    // Rewording an added row later is no missing row.
    t.ok('set', ID, '5', '--goal', 'The rest, said better');
    t.ok(...done);
  });
});

test('split: a record with no rows to add, or one that cannot be read, is refused', () => {
  withPlan((t) => {
    t.write(`${DIR}/s1.md`, record(1));
    t.fails(/Rows to add/, 'set', ID, '--split', '1');
    t.write(`${DIR}/s1.md`, record(1) + SPLIT.replace('| deep |', '|'));
    t.fails(/The rest of it/, 'set', ID, '--split', '1');
    t.write(`${DIR}/s1.md`, record(1) + SPLIT.replace('1, a', '1, z'));
    t.fails(/"z"/, 'set', ID, '--split', '1');
    assert.equal(t.rows().length, 4);
  });
});

// ------------------------------------------------------------------ check

test('check: runs each command of the record once, one line and one ledger row each, the rest in a log', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    const noisy = `node -e "console.log('NOISE')"`;
    const fix = `\n### 2026-03-01 — slice 1 fix 1 (m/high)\n- **Tests**: \`${noisy}\` · tree abc · exit 0\n- **Tests**: \`false || true\` · tree abc · exit 0\n`;
    t.write(`${DIR}/s1.md`, record(1, [noisy, 'test -d docs']) + fix);
    const sha = t.save();
    const text = t.ok('check', ID, '1', '--commit', sha);
    assert.doesNotMatch(text.replaceAll(noisy, ''), /NOISE/);
    const printed = text.trim().split('\n');
    assert.equal(printed.length, 3);
    const log = /(\S+\.log)$/.exec(printed[0])[1];
    assert.match(readFileSync(log, 'utf8'), /NOISE/);
    const runs = t.ledger();
    assert.deepEqual(runs.map(({ command }) => command), [noisy, 'test -d docs', 'false || true']);
    for (const run of runs) {
      assert.deepEqual(Object.keys(run), ['at', 'slice', 'commit', 'tree', 'command', 'exit', 'seconds']);
      assert.equal(run.slice, 1);
      assert.equal(run.exit, 0);
      assert.ok(sha.startsWith(run.commit) && sha.startsWith(run.tree));
    }
  });
});

test('check: a red command makes it exit 1, and the ones after it still run', () => {
  withPlan((t) => {
    t.write(`${DIR}/s1.md`, record(1, ['exit 3', 'true']));
    const sha = t.save();
    t.fails(/exit 3/, 'check', ID, '1', '--commit', sha);
    assert.deepEqual(t.ledger().map(({ exit }) => exit), [3, 0]);
  });
});

test('check: refuses, and runs nothing, when saved state does not hold what it would vouch for', () => {
  withPlan((t) => {
    t.fails(/no entry/, 'check', ID, '1', '--commit', 'HEAD');
    t.write(`${DIR}/s1.md`, record(1, []));
    t.save();
    t.fails(/names no test/, 'check', ID, '1', '--commit', 'HEAD');
    t.write(`${DIR}/s1.md`, record(1));
    t.fails(/uncommitted.*s1\.md/s, 'check', ID, '1', '--commit', 'HEAD');
    t.save();
    t.fails(/--commit/, 'check', ID, '1');
    t.fails(/no commit/, 'check', ID, '1', '--commit', 'deadbeef');
    t.fails(/no slice 9/, 'check', ID, '9', '--commit', 'HEAD');
    t.write(`${DIR}/s1.md`, record(1, ['true'], 'x'.repeat(13_000)));
    t.save();
    t.fails(/over its budget/, 'check', ID, '1', '--commit', 'HEAD');
    assert.ok(!existsSync(join(t.root, DIR, 'ledger.jsonl')));
  });
});

test('check: a full ledger drops the runs a later one replaced, and never blocks the task', () => {
  withPlan((t) => {
    t.ok('set', ID, '1', '--status', 'in-progress');
    t.write(`${DIR}/s1.md`, record(1) + verdict(1));
    const { maxBytes } = TASK_BUDGETS.find(({ name }) => name.test('ledger.jsonl'));
    const old = (slice, command) => `${JSON.stringify({ at: 'x', slice, commit: 'abc', tree: 'abc', command, exit: 1, seconds: 1 })}\n`;
    const kept = old(2, 'other');
    let text = kept;
    while (Buffer.byteLength(text + old(1, 'true')) <= maxBytes) text += old(1, 'true');
    t.write(`${DIR}/ledger.jsonl`, text);
    const sha = t.save();
    t.ok('check', ID, '1', '--commit', sha);
    assert.deepEqual(t.ledger().map(({ slice, command, exit }) => [slice, command, exit]), [[2, 'other', 1], [1, 'true', 0]]);
    assert.deepEqual(checkTaskFolders(t.root).violations, []);
    t.ok('set', ID, '1', '--status', 'done', '--commit', sha);

    // One that a cut-off run left over its budget is put in order too, not refused.
    t.write(`${DIR}/ledger.jsonl`, text + old(1, 'true').repeat(3));
    t.ok('check', ID, '1', '--commit', sha);
    assert.deepEqual(t.ledger().map(({ slice, exit }) => [slice, exit]), [[2, 1], [1, 1], [1, 0]]);
  });
});

test('parallel slices: checked in their own worktrees, folded by a plain merge, one ledger', () => {
  withPlan((t) => {
    deliver(t, 1);
    const trees = [2, 3].map((k) => ({ k, branch: `feat/${ID}-s${k}`, dir: join(t.root, `.git/wt-${k}`) }));
    for (const { k } of trees) t.ok('set', ID, String(k), '--status', 'in-progress');
    t.save('slices 2,3 in-progress');
    for (const { k, branch, dir } of trees) {
      t.git(['worktree', 'add', '-q', dir, '-b', branch]);
      writeFileSync(join(dir, `only-${k}.txt`), 'x');
      writeFileSync(join(dir, DIR, `s${k}.md`), record(k, [`test -e only-${k}.txt`]) + verdict(k));
      t.git(['-C', dir, 'add', '-A']);
      t.git(['-C', dir, 'commit', '-q', '-m', `slice ${k}`]);
    }
    const shas = trees.map(({ branch }) => t.git(['rev-parse', branch]));
    trees.forEach(({ k, dir }, i) => {
      t.fails(/not on this branch/, 'check', ID, String(k), '--commit', shas[i]);
      t.ok('check', ID, String(k), '--commit', shas[i], '--in', dir);
      // The run is the conductor's to record: the slice's own worktree stays clean.
      assert.equal(t.git(['-C', dir, 'status', '--porcelain']), '');
      t.fails(/not on this branch/, 'set', ID, String(k), '--status', 'done', '--commit', shas[i]);
    });
    t.save('checks');
    trees.forEach(({ k, branch }, i) => {
      t.git(['merge', '-q', '--no-ff', branch, '-m', `merge slice ${k}`]);
      t.ok('set', ID, String(k), '--status', 'done', '--commit', shas[i]);
      t.save(`fold slice ${k}`);
    });
    assert.deepEqual(t.ledger().map(({ slice }) => slice), [1, 2, 3]);
    assert.deepEqual(t.ready().start, [4]);
  });
});

// ------------------------------------------------------------------ close and retire

const suite = (exit, tree) => `### 2026-03-02 — slice 4 (model/high)\n- **Changed**: closed\n- **Full suite**: \`pnpm test\` · tree ${tree} · exit ${exit}\n`;

const withDelivered = (run) =>
  withPlan((t) => {
    for (const k of [1, 2, 3]) deliver(t, k);
    t.ok('set', ID, '4', '--status', 'in-progress');
    run(t, t.save('close-out starts').slice(0, 8));
  });

test('close: only when every slice is done and the full suite was green on this branch', () => {
  withPlan((t) => t.fails(/slices? 1, 2, 3 .*not done/, 'close', ID));
  withDelivered((t, tree) => {
    t.fails(/Full suite/, 'close', ID);
    t.write(`${DIR}/s4.md`, suite(1, tree));
    t.fails(/Full suite/, 'close', ID);
    t.write(`${DIR}/s4.md`, suite(0, 'deadbeef'));
    t.fails(/deadbeef/, 'close', ID);
    t.fails(/brain task close/, 'set', ID, '4', '--status', 'done', '--commit', 'HEAD');
    t.write(`${DIR}/s4.md`, `${suite(1, tree)}${suite(0, tree)}`);
    t.write(`${DIR}/notes.md`, 'x');
    t.fails(/notes\.md does not belong/, 'close', ID);
    rmSync(join(t.root, DIR, 'notes.md'));
    t.ok('close', ID);
    assert.equal(t.row(4).status, 'done');
    assert.match(t.read(`${DIR}/task.md`), /^- \*\*Status\*\*: done$/m);
    assert.deepEqual(t.ready(), { start: [], waiting: [], done: true });
  });
});

test('close: not while the close-out waits for an answer; a session that closes its own task need not start the row', () => {
  withDelivered((t, tree) => {
    t.write(`${DIR}/s4.md`, `Q4.1 (slice 4): Push? | yes / no | yes\n\n${suite(0, tree)}`);
    t.ok('set', ID, '4', '--blocked', 'Q4.1');
    t.fails(/blocked on Q4\.1/, 'close', ID);
    assert.equal(t.row(4).status, 'blocked');
    t.ok('set', ID, 'Q4.1', '--answer', 'yes');
    t.ok('close', ID);
    t.fails(/is done/, 'close', ID);
  });
});

test('close: a later red run of the suite outweighs an earlier green one', () => {
  withDelivered((t, tree) => {
    t.write(`${DIR}/s4.md`, `${suite(0, tree)}${suite(1, tree)}`);
    t.fails(/Full suite/, 'close', ID);
  });
});

test('retire: one line at the end of the index, the folder gone, its last state still in history', () => {
  withDelivered((t, tree) => {
    t.fails(/not closed/, 'retire', ID, '--line', 'x');
    t.write(`${DIR}/s4.md`, suite(0, tree));
    t.ok('close', ID);
    t.fails(/uncommitted/, 'retire', ID, '--line', 'x');
    t.save('close-out done');
    t.fails(/--line/, 'retire', ID);
    t.fails(/one line/, 'retire', ID, '--line', 'x\ny');
    t.fails(/400/, 'retire', ID, '--line', 'é'.repeat(200));
    assert.ok(existsSync(join(t.root, DIR)));

    t.ok('retire', ID, '--line', 'A sample task · PR #9 · it works');
    assert.ok(!existsSync(join(t.root, DIR)));
    assert.equal(t.read(INDEX), `# Done tasks\n\n- **TASK-20260101-old** — An old one\n- **${ID}** — A sample task · PR #9 · it works\n`);
    // Staged, for the caller to commit; nothing else is.
    const staged = t.git(['diff', '--cached', '--name-only']).split('\n');
    assert.ok(staged.every((path) => path === INDEX || path.startsWith(`${DIR}/`)));
    assert.equal(t.git(['diff', '--name-only']), '');
    t.git(['commit', '-q', '-m', 'retire']);

    const text = t.ok('rows', 'sample');
    assert.match(text, /retired in [0-9a-f]{8}/);
    assert.match(text, /^ *4 +done .*CLOSE-OUT/m);
    t.fails(/no task/, 'ready', ID);
    t.fails(/done/, 'new', ID, '--title', 'again');
  });
});

test('a retirement undone because CI is red: a new row reopens the close-out, so the suite runs again', () => {
  withDelivered((t, tree) => {
    t.write(`${DIR}/s4.md`, suite(0, tree));
    t.ok('close', ID);
    t.save('close-out done');
    t.ok('retire', ID, '--line', 'x');
    t.save('retire');
    t.git(['revert', '--no-edit', 'HEAD']);
    t.ok('set', ID, '5', '--goal', 'Fix the red check', '--tier', 'routine');
    assert.equal(t.row(4).status, 'open');
    assert.deepEqual(t.ready().start, [5]);

    // The suite that was green before slice 5 says nothing of slice 5.
    deliver(t, 5);
    t.ok('set', ID, '4', '--status', 'in-progress');
    t.fails(/older than slice 5/, 'close', ID);
    t.write(`${DIR}/s4.md`, suite(0, t.save('close-out again').slice(0, 8)));
    t.ok('close', ID);
  });
});

// ------------------------------------------------------------------ the command and the template

test('an unknown subcommand and an unknown option are errors that name the known ones', () => {
  withTasks((t) => {
    t.fails(/new, rows, ready, set, check, close, retire/, 'fold', ID);
    t.fails(/--colour/, 'rows', ID, '--colour', 'red');
  });
});

test('the slice record of the template is one the journal reader reads', () => {
  const text = readFileSync(join(REPO, TEMPLATE, 's1.md'), 'utf8');
  assert.ok(hasSliceEntry(text, 1));
  assert.equal(readTestCommands(text, 1).length, 1);
  assert.deepEqual(readVerdicts(text), [{ slice: 1, verdict: 'PASS' }]);
  assert.equal(countFixRounds(text), 1);
});

test('no other slice\'s entry counts as this one\'s', () => {
  assert.ok(!hasSliceEntry(record(12), 1));
  assert.ok(!hasSliceEntry('### 2026-03-01 — verify slice 1 (m/high)\n- **Verdict**: PASS\n', 1));
  assert.deepEqual(readTestCommands(`${record(12, ['twelve'])}\n${record(1, ['one'])}`, 1), ['one']);
});
