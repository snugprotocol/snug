#!/usr/bin/env node
// check-context-budget.mjs — the docs an agent loads when planning have byte budgets, and
// this gate goes RED when one outgrows its budget (TASK-20261128-context-budgets, ADR-0079).
//
// Why it exists: ADR-0027 (2026-08-15) decided docs memory is distilled, not accumulated,
// and left the distilling to Gate 6 discipline. Nothing enforced it; `lessons.md` went from
// 76 KB to 256 KB in three months and every task was told to read it. A budget nobody
// grades is a wish.
//
// What a green DOES prove: every budgeted doc is within its size, every page under a paged
// directory is linked from its index, and no index links to a page that is gone.
// It also proves there is one instruction file: a tracked CLAUDE.md or GEMINI.md, anywhere,
// is red, so `AGENTS.md` cannot quietly get a second, diverging copy.
// And that a task's folder under docs/tasks/active/ holds only the files a task is made of,
// each within its size. (Tasks from before the folders are single files; they are not graded.)
//
// What it does NOT prove: that what is left is the RIGHT content. Distilling is judgement;
// this gate only makes sure someone exercises it.
//
// Remedy when red: distill the doc (merge overlapping entries, drop what later work
// superseded — git history is the archive) or move a section to its own page. Raising a
// number below is a decision, not a fix: it needs an amendment to ADR-0079.
//
// Dependency-free on purpose: node built-ins (and `git` for the list of tracked files). Run via `pnpm run check-context-budget`
// (which runs this script's own node:test suite first).

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const KIB = 1024;

/**
 * A legacy ceiling may sit at most this far above its file. Past that the file has been
 * distilled and the ceiling must come down with it, or the saving is given back silently.
 */
export const LEGACY_SLACK_BYTES = 8 * KIB;

/**
 * The budget table. One entry per target:
 *   { path, maxBytes }                 a single file, whole-file budget
 *   { path, maxBytes, legacy: true }   a file that predates the budgets: capped where it
 *                                      stood on 2026-11-28; it may shrink, never grow
 *   { path, maxLineBytes }             a single file, per-line budget
 *   { dir, maxBytes, index }           every .md under dir is a page with that budget and
 *                                      must be linked from the index file
 */
export const BUDGETS = [
  // The one root agent file: loaded into every session of every tool.
  { path: 'AGENTS.md', maxBytes: 4 * KIB },
  // The wiki hub.
  { path: 'docs/INDEX.md', maxBytes: 10 * KIB },
  // Read at Gate 2: an index, then only the pages for the area touched.
  { path: 'docs/lessons.md', maxBytes: 6 * KIB },
  { dir: 'docs/lessons', maxBytes: 16 * KIB, index: 'docs/lessons.md' },
  { path: 'docs/code-map.md', maxBytes: 8 * KIB },
  { dir: 'docs/code-map', maxBytes: 24 * KIB, index: 'docs/code-map.md' },
  // "One line per finished task" — a line, not a paragraph.
  { path: 'docs/tasks/done/INDEX.md', maxLineBytes: 400 },
  // Read at Gate 2 and when designing: an index, then Components, the Dependency graph and
  // the page for the area touched.
  { path: 'docs/architecture.md', maxBytes: 8 * KIB },
  { dir: 'docs/architecture', maxBytes: 24 * KIB, index: 'docs/architecture.md' },
  // The backlog: an index, then the page for the area touched.
  { path: 'docs/next-steps.md', maxBytes: 8 * KIB },
  { dir: 'docs/next-steps', maxBytes: 24 * KIB, index: 'docs/next-steps.md' },
];

const ACTIVE_TASKS = 'docs/tasks/active';

/**
 * What a task's folder is made of. An agent reads `task.md` and its own slice's record, so
 * those two are what a slice costs to start; the other two are the conductor's.
 */
export const TASK_BUDGETS = [
  { name: /^task\.md$/, maxBytes: 32 * KIB, remedy: 'Say it shorter, or split the task: what one slice alone needs belongs in its record' },
  { name: /^s[1-9]\d*\.md$/, maxBytes: 12 * KIB, remedy: 'Keep every heading and every verdict line, which the scorecard counts, and what the next agent needs; drop the rest: git history has every earlier version' },
  { name: /^slices\.json$/, maxBytes: 16 * KIB, remedy: 'Shorten the goals; detail belongs in the plan in task.md' },
  { name: /^ledger\.jsonl$/, maxBytes: 64 * KIB, remedy: 'The next `pnpm brain task check` drops the runs that a later one replaced' },
];

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;

const staysInside = (rel) =>
  typeof rel === 'string' && rel.length > 0 && !isAbsolute(rel) && !rel.split(/[\\/]/).includes('..');

/** Throw on a malformed table: a typo here must never read as a pass. */
export function validateBudgets(budgets) {
  if (!Array.isArray(budgets) || budgets.length === 0) throw new Error('the budget table is empty');
  for (const budget of budgets) {
    const label = JSON.stringify(budget);
    const hasPath = budget.path !== undefined;
    const hasDir = budget.dir !== undefined;
    if (hasPath === hasDir) throw new Error(`a budget needs exactly one of path or dir: ${label}`);
    if (!staysInside(budget.path ?? budget.dir)) throw new Error(`a budget target must be a relative path inside the repo: ${label}`);
    const hasBytes = budget.maxBytes !== undefined;
    const hasLine = budget.maxLineBytes !== undefined;
    if (hasBytes === hasLine) throw new Error(`a budget needs exactly one of maxBytes or maxLineBytes: ${label}`);
    if (!isPositiveInteger(budget.maxBytes ?? budget.maxLineBytes)) throw new Error(`a budget size must be a positive integer: ${label}`);
    if (hasDir && !staysInside(budget.index)) throw new Error(`a directory budget needs an index file inside the repo: ${label}`);
    if (hasDir && hasLine) throw new Error(`a directory budget is a whole-file budget (maxBytes): ${label}`);
    if (budget.legacy === true && !hasBytes) throw new Error(`a legacy ceiling is a whole-file budget (maxBytes): ${label}`);
  }
}

const toPosix = (rel) => rel.split(/[\\/]/).join('/');

/**
 * Every .md file under dir (recursive), as repo-relative posix paths, sorted — plus the
 * entries this gate refuses instead of silently skipping: a symlink (its target would go
 * ungraded) and markdown under any other spelling of the extension.
 */
function pagesUnder(root, dir) {
  const abs = join(root, dir);
  const pages = [];
  const refused = [];
  if (!existsSync(abs) || !statSync(abs).isDirectory()) return { pages, refused };
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const next = join(current, entry.name);
      const rel = toPosix(relative(root, next));
      if (entry.isSymbolicLink()) refused.push(`${rel} is a symlink. A paged directory holds real files only, so every page is graded.`);
      else if (entry.isDirectory()) walk(next);
      else if (entry.name.endsWith('.md')) pages.push(rel);
      else if (/\.(md|markdown|mdx)$/i.test(entry.name)) refused.push(`${rel} is markdown under another extension. Pages are named .md (lower case), so every page is graded.`);
    }
  };
  walk(abs);
  return { pages: pages.sort(), refused };
}

/**
 * Repo-relative targets of the inline markdown links in an index file. Anchors and query
 * strings are dropped; a title (`[a](x.md "t")`) and angle brackets (`[a](<x.md>)`) are
 * read; links inside a fenced code block or an HTML comment are not links. Reference-style
 * links are not read — a page linked only that way is reported as not linked.
 */
function linkTargets(root, indexRel) {
  const content = readFileSync(join(root, indexRel), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
  const base = posix.dirname(toPosix(indexRel));
  const targets = new Set();
  for (const match of content.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
    const href = match[1].split('#')[0].split('?')[0];
    targets.add(posix.normalize(posix.join(base, href)));
  }
  return targets;
}

const OVER_REMEDY =
  'Distill it — merge overlapping entries, drop what later work superseded (git history is the archive, ADR-0027) — or move a section to its own page. Do not raise the budget to get green (ADR-0079).';

const roundUpTo = (value, step) => Math.ceil(value / step) * step;

/**
 * Grade a tree against a budget table.
 *
 * @param root     repo root (absolute)
 * @param budgets  the table (defaults to the shipped one)
 * @returns { violations: string[], report: { target, bytes, budget }[] }
 */
export function checkBudgets(root, budgets = BUDGETS) {
  validateBudgets(budgets);
  const violations = [];
  const report = [];
  const sizeOf = (rel) => statSync(join(root, rel)).size;

  const gradeFile = (rel, budget) => {
    const bytes = sizeOf(rel);
    report.push({ target: rel, bytes, budget: budget.maxBytes });
    if (bytes > budget.maxBytes) {
      violations.push(
        budget.legacy === true
          ? `${rel} is ${bytes} bytes, over its legacy ceiling of ${budget.maxBytes}. This file predates the budgets: it may shrink, never grow. Prune what shipped or was superseded before adding — at least as much as you add. Do not raise the budget to get green (ADR-0079).`
          : `${rel} is ${bytes} bytes, over its budget of ${budget.maxBytes}. ${OVER_REMEDY}`,
      );
    } else if (budget.legacy === true && budget.maxBytes - bytes > LEGACY_SLACK_BYTES) {
      violations.push(
        `${rel} shrank to ${bytes} bytes but its legacy ceiling is still ${budget.maxBytes}. Lower the ceiling in scripts/check-context-budget.mjs to ${roundUpTo(bytes, 4 * KIB)} so the saving is kept.`,
      );
    }
  };

  for (const budget of budgets) {
    if (budget.path !== undefined) {
      if (!existsSync(join(root, budget.path))) {
        violations.push(`${budget.path} is missing. It has a budget, so it must exist — or its entry in scripts/check-context-budget.mjs must be removed on purpose.`);
        continue;
      }
      if (budget.maxLineBytes === undefined) {
        gradeFile(budget.path, budget);
        continue;
      }
      const lines = readFileSync(join(root, budget.path), 'utf8').split(/\r?\n/);
      let longest = 0;
      lines.forEach((line, index) => {
        const bytes = Buffer.byteLength(line, 'utf8');
        longest = Math.max(longest, bytes);
        if (bytes > budget.maxLineBytes) {
          violations.push(
            `${budget.path}:${index + 1} is ${bytes} bytes, over the per-line budget of ${budget.maxLineBytes}. One line per entry: id · title · PR · ADRs · one-clause outcome. The full text lives in git history (ADR-0027). Do not raise the budget to get green (ADR-0079).`,
          );
        }
      });
      report.push({ target: `${budget.path} (longest line)`, bytes: longest, budget: budget.maxLineBytes });
      continue;
    }

    // A paged directory.
    const dir = toPosix(budget.dir);
    const { pages, refused } = pagesUnder(root, dir);
    violations.push(...refused);
    if (pages.length === 0) {
      violations.push(`${dir}/ has no pages. A paged directory with nothing in it would pass this gate vacuously.`);
    }
    for (const page of pages) gradeFile(page, budget);
    if (!existsSync(join(root, budget.index))) {
      violations.push(`${budget.index} is missing. It is the index of ${dir}/ and every page must be linked from it.`);
      continue;
    }
    const linked = linkTargets(root, budget.index);
    for (const page of pages) {
      if (!linked.has(page)) {
        violations.push(`${page} is not linked from ${budget.index}. A page no index points to is never loaded — link it, or fold it into another page.`);
      }
    }
    for (const target of linked) {
      if (target.startsWith(`${dir}/`) && target.endsWith('.md') && !pages.includes(target)) {
        violations.push(`${budget.index} links to ${target}, which does not exist.`);
      }
    }
  }
  return { violations, report };
}

/**
 * Grade every task folder of a tree: each file against its budget, and nothing else in it.
 *
 * @param root  repo root (absolute)
 * @returns { violations: string[], report: { target, bytes, budget }[] }
 */
export function checkTaskFolders(root) {
  const violations = [];
  const report = [];
  const active = join(root, ACTIVE_TASKS);
  const folders = existsSync(active) ? readdirSync(active, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  for (const { name: id } of folders) {
    // The Finder leaves its file in every folder it opens; git ignores it.
    const entries = readdirSync(join(active, id), { withFileTypes: true }).filter(({ name }) => name !== '.DS_Store');
    for (const entry of entries) {
      const target = `${ACTIVE_TASKS}/${id}/${entry.name}`;
      const budget = entry.isFile() ? TASK_BUDGETS.find(({ name }) => name.test(entry.name)) : undefined;
      if (budget === undefined) {
        violations.push(`${target} does not belong in a task folder, which holds task.md, slices.json, ledger.jsonl and one s<k>.md per slice, all plain files. Put what it says into one of those.`);
        continue;
      }
      const { size: bytes } = statSync(join(root, target));
      report.push({ target, bytes, budget: budget.maxBytes });
      if (bytes > budget.maxBytes) {
        violations.push(`${target} is ${bytes} bytes, over its budget of ${budget.maxBytes}. ${budget.remedy}. Do not raise the budget to get green (ADR-0079).`);
      }
    }
    for (const needed of ['task.md', 'slices.json']) {
      if (!entries.some((entry) => entry.name === needed)) violations.push(`${ACTIVE_TASKS}/${id}/ has no ${needed}. \`pnpm brain task new\` creates both.`);
    }
  }
  return { violations, report };
}

/** Lower-cased, because a case-insensitive file system loads `claude.md` all the same. */
const FORBIDDEN_AGENT_FILES = new Set(['claude.md', 'gemini.md']);

/**
 * Tracked files that would be a second instruction file, as violations. Fails closed: a tree
 * git cannot list is a violation, not a pass.
 *
 * @param root  repo root (absolute)
 */
export function checkAgentFiles(root) {
  // Set in a git hook, where they would answer for another repository than `root`.
  const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...env } = process.env;
  const listed = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * KIB * KIB, env });
  if (listed.status !== 0) {
    return [`cannot list the tracked files of ${root} (${(listed.stderr || listed.error?.message || '').trim()}), so the one-instruction-file rule is unproven.`];
  }
  return listed.stdout
    .split('\0')
    .filter((path) => FORBIDDEN_AGENT_FILES.has(posix.basename(path).toLowerCase()))
    .map((path) => `${path} is tracked. AGENTS.md is the only instruction file: move what it says into AGENTS.md or a docs/ page and delete it.`);
}

function main() {
  const rootArg = process.argv.slice(2).find((arg) => arg.startsWith('--root='));
  const root = rootArg === undefined ? resolve(dirname(fileURLToPath(import.meta.url)), '..') : resolve(rootArg.slice('--root='.length));
  const { violations, report } = checkBudgets(root);
  const tasks = checkTaskFolders(root);
  violations.push(...tasks.violations, ...checkAgentFiles(root));
  report.push(...tasks.report);
  if (violations.length > 0) {
    console.error(`context-budget: FAILED — ${violations.length} problem(s)\n`);
    for (const violation of violations) console.error(`  ✖ ${violation}\n`);
    process.exit(1);
  }
  for (const row of report) {
    const percent = Math.round((row.bytes / row.budget) * 100);
    console.log(`  ${String(row.bytes).padStart(7)} / ${String(row.budget).padStart(7)}  ${String(percent).padStart(3)}%  ${row.target}`);
  }
  console.log(`context-budget: OK (${report.length} targets within budget)`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
