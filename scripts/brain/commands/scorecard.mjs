// scorecard.mjs — `pnpm brain scorecard`: what each task the slice loop ran has cost, and
// what an agent has to read today. The numbers every process change is judged against.
//
// Everything comes from git: a merged pull request is a squash commit on main, and its branch
// (which the squash drops) is the ref `pr/<number>`; `--fetch` gets the ones that are missing.
// Definitions, one per number, are in `brain/README.md`.

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { git, lines, listFiles, resolveCommit, statObjects } from '../lib/git.mjs';
import { countFixRounds, headerField, readVerdicts } from '../lib/journal.mjs';

export const summary = 'what each task cost, and the context an agent loads today (--json, --out <file>, --fetch)';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LOOP_ADR = 'docs/decisions/0080-slice-loop.md';
const ACTIVE = 'docs/tasks/active';
const TASK_ID = /TASK-\d{8}-[a-z0-9]+(?:[.-][a-z0-9]+)*/;
const ROOT_AGENT_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];
/** Read when planning. `docs/<name>.md` may be an index over pages in `docs/<name>/`. */
const PLAN_TIME_DOCS = [
  'docs/INDEX.md',
  'docs/architecture.md',
  'docs/code-map.md',
  'docs/lessons.md',
  'docs/next-steps.md',
  'docs/engineering/PROCESS.md',
];

// ------------------------------------------------------------------ commits by kind

/** First match wins. A subject that matches none is work. */
const KIND_RULES = [
  ['verify', /^(?:verify slice \d|(?:S|slice )\d+ verify\b|slice \d+ verification$)/],
  ['fold', /^(?:merge|fold) slice \d/],
  ['conductor', /\bin[- ]progress\b|^slice \d+ (?:first |second |third )?verified\b|\bverification (?:PASS|FAIL)\b|\bfolded\b|^Q\d+\.\d+/],
  ['journal', /\bjournal\b|\bside file\b|^rows? \d|\brows? (?:\d+ )?done\b/],
  ['fix', /^(?:S|slice )\d+ fix\b/],
];

export const COMMIT_KINDS = ['work', 'fix', 'verify', 'journal', 'fold', 'conductor'];

export function classifyCommit({ subject, parents }) {
  if (parents > 1) return 'fold';
  const text = subject.replace(/^TASK-\S*?:? +/, '').replace(/^(S\d+): /, '$1 ');
  return KIND_RULES.find(([, rule]) => rule.test(text))?.[0] ?? 'work';
}

// ------------------------------------------------------------------ pull requests and tasks

const prRef = (number) => `refs/remotes/pr/${number}`;

/** The squash merges on main since the loop's ADR landed (that one included), oldest first. */
function mergedPullRequests(repo, main) {
  const [adopted] = lines(git(repo, ['log', '--format=%H', '--diff-filter=A', '--reverse', main, '--', LOOP_ADR]));
  if (adopted === undefined) throw new Error(`${main} never added ${LOOP_ADR}, so there is no slice loop to measure`);
  const since = lines(git(repo, ['log', '--first-parent', '--reverse', '--format=%H%x09%cI%x09%s', main]));
  return since.slice(since.findIndex((line) => line.startsWith(adopted))).flatMap((line) => {
    const [sha, mergedAt, subject] = line.split('\t');
    const number = / \(#(\d+)\)$/.exec(subject)?.[1];
    return number === undefined ? [] : [{ number: Number(number), sha, mergedAt, subject }];
  });
}

function requireBranches(repo, pulls, { fetch }) {
  const missing = () => pulls.map(({ number }) => number).filter((number) => resolveCommit(repo, prRef(number)) === undefined);
  // Named one by one: the refs/pull/* wildcard downloads the whole history of the repository.
  if (fetch && missing().length > 0) {
    git(repo, ['fetch', '--quiet', 'origin', ...missing().map((number) => `refs/pull/${number}/head:${prRef(number)}`)]);
  }
  if (missing().length > 0) {
    throw new Error(`the commits of pull request(s) ${missing().join(', ')} are not in this clone; run: pnpm brain scorecard --fetch`);
  }
}

/** A branch's own commits, oldest first: those main did not have before the merge. */
function branchCommits(repo, { number, sha }) {
  const format = '--format=%H%x09%aI%x09%P%x09%s';
  return lines(git(repo, ['log', '--reverse', format, prRef(number), '--not', `${sha}^`])).map((line) => {
    const [commit, authoredAt, parents, ...subject] = line.split('\t');
    return { sha: commit, authoredAt, parents: parents.split(' ').length, subject: subject.join('\t') };
  });
}

/** An id may itself end in dots and digits (`…-v0.1.5`), so the extension is taken off by name. */
const idInPath = (path) => TASK_ID.exec(path.replace(/\.md$/, ''))?.[0];

const taskPaths = (id) => [`${ACTIVE}/${id}.md`, `${ACTIVE}/${id}`];

/** The task a pull request belongs to: named by its title, else the one task file it touched. */
function taskOf(repo, pull) {
  const named = TASK_ID.exec(pull.subject)?.[0];
  if (named !== undefined) return named;
  const touched = git(repo, ['log', '--format=', '--name-only', prRef(pull.number), '--not', `${pull.sha}^`, '--', ACTIVE]);
  const ids = new Set(lines(touched).map(idInPath));
  return ids.size === 1 ? [...ids][0] : undefined;
}

/**
 * A task's record over its branch: the largest it ever was, and its text when last present.
 * A single file or a folder; a parallel slice's side file is folded into the single file by
 * the loop, so it is not read again here.
 */
function taskRecord(repo, id, commits) {
  const stats = statObjects(repo, commits.flatMap(({ sha }) => taskPaths(id).map((path) => `${sha}:${path}`)));
  const sizes = new Map();
  let peakBytes = 0;
  let last;
  commits.forEach(({ sha }, index) => {
    const [file, folder] = stats.slice(index * 2, index * 2 + 2);
    const found = file ?? folder;
    if (found === undefined) return;
    if (!sizes.has(found.oid)) {
      const bytes = found.type === 'tree' ? listFiles(repo, found.oid).reduce((sum, entry) => sum + entry.bytes, 0) : found.bytes;
      sizes.set(found.oid, bytes);
    }
    peakBytes = Math.max(peakBytes, sizes.get(found.oid));
    last = { sha, isFolder: file === undefined };
  });
  if (last === undefined) return undefined;
  const files = listFiles(repo, last.sha, [taskPaths(id)[last.isFolder ? 1 : 0]]).map(({ path }) => path);
  const read = (path) => git(repo, ['show', `${last.sha}:${path}`]);
  const text = files.filter((path) => path.endsWith('.md')).map(read).join('\n');
  // The header is the single file's, or task.md's; a folder's slice records have none.
  const header = last.isFolder ? read(`${taskPaths(id)[1]}/task.md`) : text;
  const ranTheLoop = files.some((path) => path.endsWith('/slices.json')) || /^## Slices$/m.test(text);
  return { peakBytes, text, regressionOf: headerField(header, 'Regression of') ?? '', ranTheLoop };
}

/** Header lines of the tasks on main that no merged pull request has retired. */
function activeRegressions(repo, main) {
  return listFiles(repo, main, [ACTIVE])
    .filter(({ path }) => new RegExp(`^${ACTIVE}/${TASK_ID.source}(?:\\.md|/task\\.md)$`).test(path))
    .map(({ path }) => ({
      id: idInPath(path),
      regressionOf: headerField(git(repo, ['show', `${main}:${path}`]), 'Regression of') ?? '',
    }));
}

function measure({ id, pulls, commits, record }) {
  const authored = commits.map(({ authoredAt }) => Date.parse(authoredAt));
  const first = Math.min(...authored);
  const merged = Math.max(...pulls.map(({ mergedAt }) => Date.parse(mergedAt)));
  const byKind = Object.fromEntries(COMMIT_KINDS.map((kind) => [kind, 0]));
  for (const commit of commits) byKind[classifyCommit(commit)] += 1;
  const verdicts = readVerdicts(record.text);
  const count = (verdict) => verdicts.filter((entry) => entry.verdict === verdict).length;
  return {
    id,
    pullRequests: pulls.map(({ number }) => number),
    firstCommitAt: new Date(first).toISOString(),
    mergedAt: new Date(merged).toISOString(),
    leadTimeHours: Math.round((merged - first) / 36_000) / 100,
    commits: { total: commits.length, ...byKind },
    verifier: { pass: count('PASS'), fail: count('FAIL'), unread: count('UNREAD') },
    fixRounds: countFixRounds(record.text),
    taskFilePeakBytes: record.peakBytes,
    regressions: [],
  };
}

// ------------------------------------------------------------------ context weights

function contextWeights(repo, at) {
  const files = listFiles(repo, at, [...ROOT_AGENT_FILES, 'docs']);
  const sizeOf = new Map(files.map(({ path, bytes }) => [path, bytes]));
  const present = (paths) => paths.filter((path) => sizeOf.has(path));
  const activeSizes = new Map();
  for (const { path, bytes } of files.filter(({ path }) => path.startsWith(`${ACTIVE}/`))) {
    const [name] = path.slice(ACTIVE.length + 1).split('/');
    activeSizes.set(`${ACTIVE}/${name}`, (activeSizes.get(`${ACTIVE}/${name}`) ?? 0) + bytes);
  }
  const [largest] = [...activeSizes].sort(([, a], [, b]) => b - a);
  return {
    rootAgentFiles: present(ROOT_AGENT_FILES).map((path) => ({ path, bytes: sizeOf.get(path) })),
    planTimeDocs: present(PLAN_TIME_DOCS).map((path) => {
      const pages = files.filter((file) => file.path.startsWith(`${path.replace(/\.md$/, '')}/`)).map(({ bytes }) => bytes);
      return {
        path,
        bytes: sizeOf.get(path),
        pages: pages.length,
        pagesBytes: pages.reduce((sum, bytes) => sum + bytes, 0),
        largestPageBytes: Math.max(0, ...pages),
      };
    }),
    largestActiveTask: largest === undefined ? null : { path: largest[0], bytes: largest[1] },
  };
}

// ------------------------------------------------------------------ the card

/** The whole scorecard as data. `main` defaults to origin's, else the local branch. */
export function scorecard({ repo = REPO, main, fetch = false } = {}) {
  const mainRef = main ?? (resolveCommit(repo, 'origin/main') === undefined ? 'main' : 'origin/main');
  const pulls = mergedPullRequests(repo, mainRef);
  requireBranches(repo, pulls, { fetch });

  const skipped = [];
  const byTask = new Map();
  for (const pull of pulls) {
    const id = taskOf(repo, pull);
    if (id === undefined) {
      skipped.push({ pullRequest: pull.number, reason: 'no task file on the branch' });
      continue;
    }
    const task = byTask.get(id) ?? { id, pulls: [], commits: [] };
    task.pulls.push(pull);
    // A squash leaves the branch's commits off main, so a second pull request from it has them again.
    const known = new Set(task.commits.map(({ sha }) => sha));
    task.commits.push(...branchCommits(repo, pull).filter(({ sha }) => !known.has(sha)));
    byTask.set(id, task);
  }

  const merged = [...byTask.values()].map((task) => ({ ...task, record: taskRecord(repo, task.id, task.commits) }));
  const tasks = [];
  for (const task of merged) {
    if (task.record?.ranTheLoop) tasks.push(measure(task));
    else for (const { number } of task.pulls) skipped.push({ pullRequest: number, reason: `${task.id} has no slices` });
  }

  const repairs = new Map(merged.map(({ id, record }) => [id, record?.regressionOf ?? '']));
  for (const { id, regressionOf } of activeRegressions(repo, mainRef)) if (!repairs.has(id)) repairs.set(id, regressionOf);
  for (const task of tasks) {
    task.regressions = [...repairs].filter(([id, of]) => id !== task.id && TASK_ID.exec(of)?.[0] === task.id).map(([id]) => id);
  }

  return {
    schema: 'snug-brain-scorecard/1',
    main: resolveCommit(repo, mainRef),
    weightsAt: resolveCommit(repo, 'HEAD'),
    tasks,
    skipped,
    weights: contextWeights(repo, 'HEAD'),
  };
}

// ------------------------------------------------------------------ printing

const COLUMNS = [
  ['task', ({ id }) => id],
  ['PRs', ({ pullRequests }) => pullRequests.join(',')],
  ['hours', ({ leadTimeHours }) => leadTimeHours],
  ['commits', ({ commits }) => commits.total],
  ...COMMIT_KINDS.map((kind) => [kind, ({ commits }) => commits[kind]]),
  ['pass', ({ verifier }) => verifier.pass],
  ['fail', ({ verifier }) => verifier.fail],
  ['unread', ({ verifier }) => verifier.unread],
  ['fix rounds', ({ fixRounds }) => fixRounds],
  ['peak bytes', ({ taskFilePeakBytes }) => taskFilePeakBytes],
  ['regressions', ({ regressions }) => regressions.length],
];

function render({ tasks, skipped, weights }) {
  const rows = [COLUMNS.map(([name]) => name), ...tasks.map((task) => COLUMNS.map(([, read]) => String(read(task))))];
  const widths = COLUMNS.map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const table = rows.map((row) => row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  '));
  const pages = (doc) => (doc.pages === 0 ? '' : ` + ${doc.pages} pages, ${doc.pagesBytes} (largest ${doc.largestPageBytes})`);
  return [
    ...table,
    ...skipped.map(({ pullRequest, reason }) => `not counted: #${pullRequest}, ${reason}`),
    '',
    'context, in bytes',
    ...weights.rootAgentFiles.map(({ path, bytes }) => `  ${path}: ${bytes}`),
    ...weights.planTimeDocs.map((doc) => `  ${doc.path}: ${doc.bytes}${pages(doc)}`),
    ...(weights.largestActiveTask ? [`  largest active task, ${weights.largestActiveTask.path}: ${weights.largestActiveTask.bytes}`] : []),
  ].join('\n');
}

export function run(args) {
  const { values } = parseArgs({
    args,
    options: {
      repo: { type: 'string' },
      main: { type: 'string' },
      fetch: { type: 'boolean' },
      json: { type: 'boolean' },
      out: { type: 'string' },
    },
  });
  const card = scorecard({ repo: values.repo, main: values.main, fetch: values.fetch });
  const json = `${JSON.stringify(card, null, 2)}\n`;
  if (values.out !== undefined) writeFileSync(values.out, json);
  if (values.json) process.stdout.write(json);
  else console.log(render(card));
}
