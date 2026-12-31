// Unit tests for the context-budget gate (node:test — dependency-free, runs as part of
// `pnpm run check-context-budget` so the gate cannot rot unexercised).
//
// The property under test is "this gate can FAIL": every rule is shown red on a fixture
// tree before the real repo is graded (TASK-20261128-context-budgets, ADR-0079).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BUDGETS, checkAgentFiles, checkBudgets, checkTaskFolders, TASK_BUDGETS, validateBudgets } from './check-context-budget.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-context-budget.mjs');
const REPO = join(dirname(SCRIPT), '..');

// Set when the tests run from a git hook; they would point git, below, at the real repository.
const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...ENV } = process.env;

/** Make a fixture tree a repository with everything in it tracked. */
function track(root) {
  for (const args of [['init', '--quiet'], ['add', '--all', '--force']]) {
    const run = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: ENV });
    assert.equal(run.status, 0, run.stderr);
  }
}

/** Build a throwaway tree: { 'docs/a.md': 'text', ... } → root path. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'context-budget-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

const withTree = (files, run) => {
  const root = tree(files);
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

// ------------------------------------------------------------------ AC1: single files

test('a file at exactly its budget passes; one byte over fails', () => {
  const budgets = [{ path: 'docs/a.md', maxBytes: 10 }];
  withTree({ 'docs/a.md': 'x'.repeat(10) }, (root) => {
    assert.deepEqual(checkBudgets(root, budgets).violations, []);
  });
  withTree({ 'docs/a.md': 'x'.repeat(11) }, (root) => {
    assert.equal(checkBudgets(root, budgets).violations.length, 1);
  });
});

test('an over-budget violation names the file, its size, its budget and the remedy', () => {
  withTree({ 'docs/a.md': 'x'.repeat(25) }, (root) => {
    const [violation] = checkBudgets(root, [{ path: 'docs/a.md', maxBytes: 10 }]).violations;
    assert.match(violation, /docs\/a\.md/);
    assert.match(violation, /\b25\b/);
    assert.match(violation, /\b10\b/);
    assert.match(violation, /distill/i);
    assert.match(violation, /do not raise the budget/i);
  });
});

test('size is measured in bytes, not characters', () => {
  // 'é' is two bytes in UTF-8: six characters, twelve bytes.
  withTree({ 'docs/a.md': 'é'.repeat(6) }, (root) => {
    assert.equal(checkBudgets(root, [{ path: 'docs/a.md', maxBytes: 10 }]).violations.length, 1);
    assert.deepEqual(checkBudgets(root, [{ path: 'docs/a.md', maxBytes: 12 }]).violations, []);
  });
});

// ------------------------------------------------------------------ AC2: the table cannot rot

test('a budgeted file that is missing fails', () => {
  withTree({ 'docs/other.md': 'x' }, (root) => {
    const [violation] = checkBudgets(root, [{ path: 'docs/a.md', maxBytes: 10 }]).violations;
    assert.match(violation, /docs\/a\.md/);
    assert.match(violation, /missing/i);
  });
});

test('a directory rule grades every markdown page in it, including nested ones', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 10, index: 'docs/pages.md' }];
  const index = '[a](pages/a.md) [b](pages/b.md) [c](pages/deep/c.md)';
  withTree(
    {
      'docs/pages.md': index,
      'docs/pages/a.md': 'x'.repeat(5),
      'docs/pages/b.md': 'x'.repeat(11),
      'docs/pages/deep/c.md': 'x'.repeat(12),
      'docs/pages/notes.txt': 'x'.repeat(500), // not markdown: not a page
    },
    (root) => {
      const { violations } = checkBudgets(root, budgets);
      assert.equal(violations.length, 2);
      assert.ok(violations.some((v) => v.includes('docs/pages/b.md')));
      assert.ok(violations.some((v) => v.includes('docs/pages/deep/c.md')));
    },
  );
});

test('a directory rule with no pages fails rather than passing vacuously', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 10, index: 'docs/pages.md' }];
  withTree({ 'docs/pages.md': 'index' }, (root) => {
    const [violation] = checkBudgets(root, budgets).violations;
    assert.match(violation, /docs\/pages/);
    assert.match(violation, /no pages/i);
  });
});

// ------------------------------------------------------------------ AC3: no orphan pages

test('a page the index does not link to fails; a linked page passes', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree(
    {
      'docs/pages.md': 'See [a](pages/a.md) and [b, a section](pages/b.md#part).',
      'docs/pages/a.md': 'a',
      'docs/pages/b.md': 'b',
      'docs/pages/orphan.md': 'o',
    },
    (root) => {
      const { violations } = checkBudgets(root, budgets);
      assert.equal(violations.length, 1);
      assert.match(violations[0], /docs\/pages\/orphan\.md/);
      assert.match(violations[0], /not linked from docs\/pages\.md/);
    },
  );
});

test('naming a page in prose is not a link', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree({ 'docs/pages.md': 'the page pages/a.md exists', 'docs/pages/a.md': 'a' }, (root) => {
    assert.equal(checkBudgets(root, budgets).violations.length, 1);
  });
});

test('an index link to a page that does not exist fails', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree({ 'docs/pages.md': '[a](pages/a.md) [gone](pages/gone.md)', 'docs/pages/a.md': 'a' }, (root) => {
    const { violations } = checkBudgets(root, budgets);
    assert.equal(violations.length, 1);
    assert.match(violations[0], /docs\/pages\/gone\.md/);
    assert.match(violations[0], /does not exist/);
  });
});

test('an index may link to the directory itself and to files elsewhere', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree(
    { 'docs/pages.md': '[the folder](pages/) [a](pages/a.md) [other](other.md) [site](https://example.org/pages/x.md)', 'docs/pages/a.md': 'a' },
    (root) => {
      assert.deepEqual(checkBudgets(root, budgets).violations, []);
    },
  );
});

test('a link with a title or angle brackets counts; a query string is ignored', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree(
    {
      'docs/pages.md': '[a](pages/a.md "the a page") [b](<pages/b.md>) [c](pages/c.md?plain=1#top)',
      'docs/pages/a.md': 'a',
      'docs/pages/b.md': 'b',
      'docs/pages/c.md': 'c',
    },
    (root) => {
      assert.deepEqual(checkBudgets(root, budgets).violations, []);
    },
  );
});

test('a link inside a code fence or an HTML comment is not a link', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  const fenced = 'Example:\n\n```md\n[a](pages/a.md)\n```\n';
  withTree({ 'docs/pages.md': fenced, 'docs/pages/a.md': 'a' }, (root) => {
    assert.match(checkBudgets(root, budgets).violations.join('\n'), /docs\/pages\/a\.md is not linked/);
  });
  const commented = '[a](pages/a.md) <!-- old: [gone](pages/gone.md) -->';
  withTree({ 'docs/pages.md': commented, 'docs/pages/a.md': 'a' }, (root) => {
    assert.deepEqual(checkBudgets(root, budgets).violations, []);
  });
});

test('a page under another markdown extension, or behind a symlink, is refused rather than skipped', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree({ 'docs/pages.md': '[a](pages/a.md)', 'docs/pages/a.md': 'a', 'docs/pages/b.markdown': 'x'.repeat(5000) }, (root) => {
    assert.match(checkBudgets(root, budgets).violations.join('\n'), /docs\/pages\/b\.markdown.*\.md/);
  });
  withTree({ 'docs/pages.md': '[a](pages/a.md)', 'docs/pages/a.md': 'a', 'docs/pages/B.MD': 'x' }, (root) => {
    assert.match(checkBudgets(root, budgets).violations.join('\n'), /docs\/pages\/B\.MD/);
  });
  withTree({ 'docs/pages.md': '[a](pages/a.md)', 'docs/pages/a.md': 'a', 'elsewhere/big.md': 'x'.repeat(5000) }, (root) => {
    symlinkSync(join(root, 'elsewhere'), join(root, 'docs', 'pages', 'more'));
    assert.match(checkBudgets(root, budgets).violations.join('\n'), /docs\/pages\/more.*symlink/);
  });
});

test('a directory rule whose index is missing fails', () => {
  const budgets = [{ dir: 'docs/pages', maxBytes: 100, index: 'docs/pages.md' }];
  withTree({ 'docs/pages/a.md': 'a' }, (root) => {
    assert.ok(checkBudgets(root, budgets).violations.some((v) => /docs\/pages\.md.*missing/i.test(v)));
  });
});

// ------------------------------------------------------------------ AC4: the line rule

test('a line rule fails on the first over-long line and names its line number', () => {
  const budgets = [{ path: 'docs/index.md', maxLineBytes: 20 }];
  withTree({ 'docs/index.md': `# title\n- short\n- ${'x'.repeat(30)}\n- short\n` }, (root) => {
    const { violations } = checkBudgets(root, budgets);
    assert.equal(violations.length, 1);
    assert.match(violations[0], /docs\/index\.md:3\b/);
    assert.match(violations[0], /\b32\b/); // "- " + 30
    assert.match(violations[0], /\b20\b/);
  });
  withTree({ 'docs/index.md': '# title\n- short\n' }, (root) => {
    assert.deepEqual(checkBudgets(root, budgets).violations, []);
  });
});

test('a line rule ignores the carriage return of a CRLF checkout', () => {
  const budgets = [{ path: 'docs/index.md', maxLineBytes: 10 }];
  withTree({ 'docs/index.md': `${'x'.repeat(10)}\r\nok\r\n` }, (root) => {
    assert.deepEqual(checkBudgets(root, budgets).violations, []);
  });
});

test('a line rule reports every over-long line, and counts bytes', () => {
  const budgets = [{ path: 'docs/index.md', maxLineBytes: 10 }];
  withTree({ 'docs/index.md': `${'é'.repeat(6)}\nok\n${'x'.repeat(11)}\n` }, (root) => {
    assert.equal(checkBudgets(root, budgets).violations.length, 2);
  });
});

// ------------------------------------------------------------------ AC9: legacy ceilings

test('a legacy ceiling fails when exceeded and says the file may only shrink', () => {
  const budgets = [{ path: 'docs/big.md', maxBytes: 10, legacy: true }];
  withTree({ 'docs/big.md': 'x'.repeat(11) }, (root) => {
    const [violation] = checkBudgets(root, budgets).violations;
    assert.match(violation, /legacy ceiling/i);
    assert.match(violation, /shrink/i);
  });
});

test('a legacy ceiling left far above a file that shrank fails, naming the new ceiling', () => {
  // The ratchet: once the file is distilled, the saving is kept by lowering the ceiling.
  const budgets = [{ path: 'docs/big.md', maxBytes: 20_000, legacy: true }];
  withTree({ 'docs/big.md': 'x'.repeat(5_000) }, (root) => {
    const [violation] = checkBudgets(root, budgets).violations;
    assert.match(violation, /docs\/big\.md/);
    assert.match(violation, /lower/i);
    assert.match(violation, /\b8192\b/); // 5,000 rounded up to the next 4 KiB
  });
  // Within the slack: fine.
  withTree({ 'docs/big.md': 'x'.repeat(15_000) }, (root) => {
    assert.deepEqual(checkBudgets(root, budgets).violations, []);
  });
});

test('an ordinary budget has no ratchet: a small file under a large budget passes', () => {
  withTree({ 'docs/a.md': 'x' }, (root) => {
    assert.deepEqual(checkBudgets(root, [{ path: 'docs/a.md', maxBytes: 50_000 }]).violations, []);
  });
});

// ------------------------------------------------------------------ negative: a malformed table

test('a budget entry with no size is rejected', () => {
  assert.throws(() => validateBudgets([{ path: 'docs/a.md' }]), /maxBytes|maxLineBytes/);
});

test('a budget entry needs exactly one of path or dir', () => {
  assert.throws(() => validateBudgets([{ maxBytes: 10 }]), /path|dir/);
  assert.throws(() => validateBudgets([{ path: 'a.md', dir: 'a', maxBytes: 10 }]), /path|dir/);
});

test('a non-positive or non-integer size is rejected', () => {
  assert.throws(() => validateBudgets([{ path: 'a.md', maxBytes: 0 }]));
  assert.throws(() => validateBudgets([{ path: 'a.md', maxBytes: -5 }]));
  assert.throws(() => validateBudgets([{ path: 'a.md', maxBytes: 1.5 }]));
  assert.throws(() => validateBudgets([{ path: 'a.md', maxLineBytes: Number.NaN }]));
});

test('a directory rule without an index is rejected', () => {
  assert.throws(() => validateBudgets([{ dir: 'docs/pages', maxBytes: 10 }]), /index/);
  assert.throws(() => validateBudgets([{ dir: 'docs/pages', maxBytes: 10, index: '../pages.md' }]), /index/);
});

test('a legacy ceiling or a directory rule cannot be a per-line budget', () => {
  assert.throws(() => validateBudgets([{ path: 'a.md', maxLineBytes: 10, legacy: true }]));
  assert.throws(() => validateBudgets([{ dir: 'docs/pages', maxLineBytes: 10, index: 'docs/pages.md' }]));
});

test('an empty table is rejected', () => {
  assert.throws(() => validateBudgets([]));
});

test('a path that escapes the repo is rejected', () => {
  assert.throws(() => validateBudgets([{ path: '../outside.md', maxBytes: 10 }]));
  assert.throws(() => validateBudgets([{ path: '/etc/passwd', maxBytes: 10 }]));
});

test('checkBudgets refuses a malformed table instead of passing', () => {
  withTree({ 'docs/a.md': 'x' }, (root) => {
    assert.throws(() => checkBudgets(root, [{ path: 'docs/a.md' }]));
  });
});

// ------------------------------------------------------------------ the shipped table

test('the shipped table is well-formed and covers the planning docs', () => {
  assert.doesNotThrow(() => validateBudgets(BUDGETS));
  const targets = BUDGETS.map((b) => b.path ?? b.dir);
  for (const expected of [
    'AGENTS.md',
    'docs/INDEX.md',
    'docs/lessons.md',
    'docs/lessons',
    'docs/code-map.md',
    'docs/code-map',
    'docs/tasks/done/INDEX.md',
    'docs/architecture.md',
    'docs/architecture',
    'docs/next-steps.md',
    'docs/next-steps',
  ]) {
    assert.ok(targets.includes(expected), `${expected} has no budget`);
  }
  assert.equal(new Set(targets).size, targets.length, 'a target is budgeted twice');
  for (const gone of ['CLAUDE.md', 'GEMINI.md']) assert.ok(!targets.includes(gone), `${gone} is forbidden, not budgeted`);
});

test('the planning-doc budgets are the ones ADR-0079 records', () => {
  const of = (target) => BUDGETS.find((b) => (b.path ?? b.dir) === target);
  assert.equal(of('docs/lessons.md').maxBytes, 6144);
  assert.equal(of('docs/lessons').maxBytes, 16384);
  assert.equal(of('docs/code-map.md').maxBytes, 8192);
  assert.equal(of('docs/code-map').maxBytes, 24576);
  assert.equal(of('docs/tasks/done/INDEX.md').maxLineBytes, 400);
});

// ------------------------------------------------------------------ paged docs

/** Docs that are an index over pages in the directory of the same name. */
const PAGED_DOCS = ['docs/architecture.md', 'docs/next-steps.md'];

test('the architecture doc and the backlog are indexes of at most 8 KiB over pages of at most 24 KiB', () => {
  for (const path of PAGED_DOCS) {
    const index = BUDGETS.find((b) => b.path === path);
    assert.equal(index.maxBytes, 8 * 1024, path);
    const pages = BUDGETS.find((b) => b.dir === path.replace(/\.md$/, ''));
    assert.equal(pages?.maxBytes, 24 * 1024, path);
    assert.equal(pages.index, path);
  }
});

test('no legacy ceiling is left in the shipped table', () => {
  assert.deepEqual(BUDGETS.filter((b) => b.legacy === true), []);
});

test('every relative link of a paged doc, in its index and in its pages, resolves', () => {
  for (const index of PAGED_DOCS) {
    const dir = index.replace(/\.md$/, '');
    const files = [index, ...readdirSync(join(REPO, dir)).map((name) => `${dir}/${name}`)];
    for (const file of files) {
      const text = readFileSync(join(REPO, file), 'utf8').replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '');
      for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(?:[a-z]+:|#)/i.test(href)) continue;
        assert.ok(existsSync(join(REPO, dirname(file), href.split('#')[0])), `${file} links to ${href}, which does not exist`);
      }
    }
  }
});

// ------------------------------------------------------------------ AC1: the command itself

test('the command exits 1 and prints the violation when a tree is over budget', () => {
  // The shipped table against an empty tree: every required file is missing.
  withTree({ 'README.md': 'x' }, (root) => {
    const run = spawnSync(process.execPath, [SCRIPT, `--root=${root}`], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /docs\/lessons\.md/);
    assert.match(run.stderr, /missing/i);
  });
});

test('the command exits 0 on a tree that satisfies the shipped table', () => {
  const files = {};
  for (const budget of BUDGETS) {
    if (budget.path === undefined) continue;
    files[budget.path] = budget.legacy ? 'x'.repeat(budget.maxBytes - 1) : 'ok\n';
  }
  for (const budget of BUDGETS) {
    if (budget.dir === undefined) continue;
    const name = budget.dir.split('/').at(-1);
    files[`${budget.dir}/page.md`] = 'page\n';
    files[budget.index] = `[page](${name}/page.md)\n`;
  }
  withTree(files, (root) => {
    track(root);
    const run = spawnSync(process.execPath, [SCRIPT, `--root=${root}`], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /context-budget: OK/);
  });
});

// ------------------------------------------------------------------ task folders

const TASK = 'docs/tasks/active/TASK-20260301-sample';
const folder = (files) => ({ [`${TASK}/task.md`]: 'x', [`${TASK}/slices.json`]: '[]', ...files });

test('every file of a task folder is graded, each kind against its own budget', () => {
  assert.equal(TASK_BUDGETS.find(({ name }) => name.test('task.md')).maxBytes, 32 * 1024);
  assert.equal(TASK_BUDGETS.find(({ name }) => name.test('s12.md')).maxBytes, 12 * 1024);
  for (const [name, kib] of [['task.md', 32], ['s1.md', 12], ['s12.md', 12], ['slices.json', 16], ['ledger.jsonl', 64]]) {
    const rel = `${TASK}/${name}`;
    withTree(folder({ [rel]: 'x'.repeat(kib * 1024) }), (root) => {
      const { violations, report } = checkTaskFolders(root);
      assert.deepEqual(violations, []);
      assert.deepEqual(report.find(({ target }) => target === rel), { target: rel, bytes: kib * 1024, budget: kib * 1024 });
    });
    withTree(folder({ [rel]: 'x'.repeat(kib * 1024 + 1) }), (root) => {
      const { violations } = checkTaskFolders(root);
      assert.equal(violations.length, 1);
      assert.ok(violations[0].startsWith(`${rel} `), violations[0]);
      assert.match(violations[0], /do not raise the budget/i);
    });
  }
});

test('a file no budget covers cannot sit in a task folder, however small', () => {
  const strays = ['notes.md', 's1-more.md', 's0.md', 'S1.md', 'log.txt', 'side/s1.md'];
  withTree(folder(Object.fromEntries(strays.map((name) => [`${TASK}/${name}`, 'x']))), (root) => {
    symlinkSync(join(root, TASK, 'task.md'), join(root, TASK, 's2.md'));
    const { violations } = checkTaskFolders(root);
    for (const stray of ['notes.md', 's1-more.md', 's0.md', 'S1.md', 'log.txt', 'side', 's2.md']) {
      assert.ok(violations.some((v) => v.startsWith(`${TASK}/${stray} `)), `${stray} passed`);
    }
    assert.equal(violations.length, 7);
  });
});

test('what the Finder leaves in a folder it opened is no file of the task', () => {
  withTree(folder({ [`${TASK}/.DS_Store`]: 'x' }), (root) => assert.deepEqual(checkTaskFolders(root).violations, []));
});

test('the remedies keep what the tools count: verdicts and fix headings, and an open way to close', () => {
  const remedy = (file) => TASK_BUDGETS.find(({ name }) => name.test(file)).remedy;
  assert.match(remedy('s1.md'), /every heading and every verdict line/);
  assert.match(remedy('ledger.jsonl'), /pnpm brain task check/);
});

test('a task folder without its task.md or its slices.json fails', () => {
  withTree({ [`${TASK}/s1.md`]: 'x' }, (root) => {
    const text = checkTaskFolders(root).violations.join('\n');
    assert.match(text, /no task\.md/);
    assert.match(text, /no slices\.json/);
  });
});

test('a single-file task is not graded, and a tree with no active task is fine', () => {
  withTree({ 'docs/tasks/active/TASK-20260301-old.md': 'x'.repeat(200_000), 'docs/tasks/active/.gitkeep': '' }, (root) => {
    assert.deepEqual(checkTaskFolders(root), { violations: [], report: [] });
  });
  withTree({ 'README.md': 'x' }, (root) => assert.deepEqual(checkTaskFolders(root), { violations: [], report: [] }));
});

test('the command exits 1 on a task folder over budget, and lists the ones within it', () => {
  const shipped = {};
  for (const budget of BUDGETS) {
    if (budget.path !== undefined) shipped[budget.path] = budget.legacy ? 'x'.repeat(budget.maxBytes - 1) : 'ok\n';
    else {
      shipped[`${budget.dir}/page.md`] = 'page\n';
      shipped[budget.index] = `[page](${budget.dir.split('/').at(-1)}/page.md)\n`;
    }
  }
  const run = (files) =>
    withTree({ ...shipped, ...files }, (root) => {
      track(root);
      return spawnSync(process.execPath, [SCRIPT, `--root=${root}`], { encoding: 'utf8' });
    });
  const green = run(folder({}));
  assert.equal(green.status, 0, green.stderr);
  assert.match(green.stdout, /TASK-20260301-sample\/task\.md/);
  const red = run(folder({ [`${TASK}/s3.md`]: 'x'.repeat(12 * 1024 + 1) }));
  assert.equal(red.status, 1);
  assert.match(red.stderr, /TASK-20260301-sample\/s3\.md/);
});

// ------------------------------------------------------------------ one instruction file

test('a tracked CLAUDE.md or GEMINI.md fails wherever it is, in any letter case', () => {
  const strays = ['CLAUDE.md', 'GEMINI.md', '.claude/CLAUDE.md', 'apps/web/gemini.md'];
  withTree(Object.fromEntries([...strays, 'AGENTS.md'].map((rel) => [rel, 'x'])), (root) => {
    track(root);
    const violations = checkAgentFiles(root);
    assert.equal(violations.length, strays.length);
    for (const stray of strays) assert.ok(violations.some((v) => v.startsWith(`${stray} `)), `${stray} passed`);
    assert.match(violations[0], /AGENTS\.md/);
  });
});

test('an untracked CLAUDE.md, and a name that only contains it, are not violations', () => {
  withTree({ 'AGENTS.md': 'x', 'docs/about-CLAUDE.md': 'x', 'CLAUDE.md.bak': 'x' }, (root) => {
    track(root);
    writeFileSync(join(root, 'CLAUDE.md'), 'x');
    assert.deepEqual(checkAgentFiles(root), []);
  });
});

test('the listing is of the tree it is given, also from a git hook, which names another repository', () => {
  withTree({ 'AGENTS.md': 'x' }, (clean) => {
    track(clean);
    withTree({ 'CLAUDE.md': 'x' }, (stray) => {
      track(stray);
      const url = new URL('./check-context-budget.mjs', import.meta.url).href;
      const code = `import(${JSON.stringify(url)}).then(({ checkAgentFiles }) => console.log(checkAgentFiles(${JSON.stringify(stray)}).length))`;
      const run = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8', env: { ...ENV, GIT_DIR: join(clean, '.git') } });
      assert.equal(run.stdout.trim(), '1', run.stderr);
    });
  });
});

test('a tree whose tracked files cannot be listed fails rather than passing', () => {
  withTree({ 'AGENTS.md': 'x' }, (root) => {
    const [violation] = checkAgentFiles(root);
    assert.match(violation, /tracked files/);
  });
});

test('the command exits 1 on a tree that is within budget but tracks a CLAUDE.md', () => {
  withTree({ 'sub/CLAUDE.md': 'x' }, (root) => {
    track(root);
    const run = spawnSync(process.execPath, [SCRIPT, `--root=${root}`], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /sub\/CLAUDE\.md/);
  });
});

test('AGENTS.md is the only root agent file and names no tool', () => {
  assert.deepEqual(checkAgentFiles(REPO), []);
  const text = readFileSync(join(REPO, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(text, /claude|gemini|codex|cursor|copilot/i);
});

test('the project setting that names the context file names AGENTS.md', () => {
  const settings = JSON.parse(readFileSync(join(REPO, '.gemini', 'settings.json'), 'utf8'));
  assert.equal(settings.context.fileName, 'AGENTS.md');
});
