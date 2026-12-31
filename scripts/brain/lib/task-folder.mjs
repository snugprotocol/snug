// task-folder.mjs — a task as saved state: the folder docs/tasks/active/<id>/, how it is read
// and written, what a valid slice table is, and which slices can start.
//
//   task.md       header, spec, plan, decisions, owner questions
//   s<k>.md       slice k's record: its entry, its verdicts, its fixes (lib/journal.mjs)
//   slices.json   the table, one row per line; the close-out is the last
//   ledger.jsonl  every check run, one per line
//
// A row: k, goal, after [k], tier, paths [path], status, and where they apply: model and effort
// (what it ran on), commit, blocked (`Q<k>.<n>` or a reason), note (why it was changed), from
// (the slice whose split added it), closeOut.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { TIERS } from '../commands/route.mjs';
import { git, lines, resolveCommit } from './git.mjs';
import { isUnder } from './workspace.mjs';

export const ACTIVE = 'docs/tasks/active';
export const isTaskId = (id) => /^TASK-\d{8}-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(id);
export const isQuestionId = (text) => /^Q\d+\.\d+$/.test(text);

const STATUSES = ['open', 'in-progress', 'done', 'blocked'];
const slug = (name) => name.replace(/^TASK-/, '');

// ------------------------------------------------------------------ finding and reading

/** One hit is the task; an exact id wins over the ids that contain it. */
function pick(ids, name) {
  if (ids.includes(name)) return name;
  const hits = ids.filter((id) => id.includes(slug(name)));
  if (hits.length > 1) throw new Error(`"${name}" fits ${hits.length} tasks: ${hits.join(', ')}`);
  return hits[0];
}

/** The task folder a full or partial id names in this checkout, or undefined. */
function findActive(repo, name) {
  const dir = join(repo, ACTIVE);
  const found = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [];
  return pick(found.filter((entry) => entry.isDirectory()).map((entry) => entry.name), name);
}

/** Why a task is not in this checkout: a single file, or on a branch that is elsewhere. */
function whereabouts(repo, name) {
  const files = existsSync(join(repo, ACTIVE)) ? readdirSync(join(repo, ACTIVE)).filter((entry) => entry.endsWith('.md') && entry.includes(slug(name))) : [];
  if (files.length > 0) return `${join(ACTIVE, files[0])} is a single file, from before task folders; this command reads folders`;
  const branches = lines(git(repo, ['for-each-ref', '--format=%(refname:short)%09%(worktreepath)', 'refs/heads']))
    .map((line) => line.split('\t'))
    .filter(([branch]) => branch.includes(slug(name)))
    .map(([branch, worktree]) => (worktree ? `${branch} (in ${worktree})` : branch));
  return `no task "${name}" in ${ACTIVE}${branches.length > 0 ? `; branches with that name: ${branches.join(', ')}` : ''}`;
}

const parse = (id, read) => {
  const text = read('slices.json');
  if (text === undefined) throw new Error(`${id} has no slices.json`);
  let rows;
  try {
    rows = JSON.parse(text);
  } catch (error) {
    throw new Error(`${id}/slices.json: ${error.message}`);
  }
  return checkTable(rows);
};

/** A task of this checkout: { id, dir, rows, read(file), write(file, text) }. */
export function openTask(repo, name) {
  const id = findActive(repo, name);
  if (id === undefined) throw new Error(whereabouts(repo, name));
  const at = (file) => join(repo, ACTIVE, id, file);
  const read = (file) => (existsSync(at(file)) ? readFileSync(at(file), 'utf8') : undefined);
  return { id, dir: join(repo, ACTIVE, id), rows: parse(id, read), read, write: (file, text) => writeFileSync(at(file), text) };
}

/** The same for a task this branch has retired, as it last was: also { retiredIn }. */
export function openRetired(repo, name) {
  const [, ...log] = git(repo, ['log', '--diff-filter=D', '--no-renames', '--name-only', '--format=%x00%H', '--', `${ACTIVE}/*/slices.json`]).split('\0');
  const deletions = log.map(lines).flatMap(([sha, ...paths]) => paths.map((path) => ({ sha, id: path.split('/').at(-2) })));
  const id = pick([...new Set(deletions.map((entry) => entry.id))], name);
  if (id === undefined) return undefined;
  const { sha } = deletions.find((entry) => entry.id === id);
  const files = new Set(lines(git(repo, ['ls-tree', '--name-only', `${sha}^:${ACTIVE}/${id}`])));
  const read = (file) => (files.has(file) ? git(repo, ['show', `${sha}^:${ACTIVE}/${id}/${file}`]) : undefined);
  return { id, rows: parse(id, read), read, retiredIn: sha.slice(0, 8) };
}

export const saveRows = (task, rows) =>
  task.write('slices.json', `[\n${checkTable(rows).map((row) => `  ${JSON.stringify(row)}`).join(',\n')}\n]\n`);

/** Every line of the ledger, oldest first. */
export const readLedger = (task) => lines(task.read('ledger.jsonl') ?? '').map((line) => JSON.parse(line));

/** Whether `commit` has `other` in its history (or is it). */
export const contains = (dir, commit, other) => git(dir, ['merge-base', commit, other]).trim() === resolveCommit(dir, other);

/** Whether `ref` is a commit HEAD of `dir` contains; the full sha if so, else a throw. */
export function commitOnBranch(dir, ref) {
  const sha = resolveCommit(dir, ref);
  if (sha === undefined) throw new Error(`no commit "${ref}"`);
  if (!contains(dir, 'HEAD', sha)) throw new Error(`${ref} is not on this branch (${dir})`);
  return sha;
}

// ------------------------------------------------------------------ the table

/** The rows as given, or a throw that says what is wrong with them. */
export function checkTable(rows) {
  const fail = (what) => {
    throw new Error(`slices.json: ${what}`);
  };
  if (!Array.isArray(rows)) fail('not a list of rows');
  const known = new Set();
  for (const row of rows) {
    if (!Number.isInteger(row?.k) || row.k < 1) fail(`not a slice number: ${row?.k}`);
    if (known.has(row.k)) fail(`slice ${row.k} is there twice`);
    known.add(row.k);
    if (typeof row.goal !== 'string' || row.goal.trim() === '' || row.goal.includes('\n')) fail(`slice ${row.k} has no goal on one line`);
    if (!TIERS.includes(row.tier)) fail(`slice ${row.k}: unknown tier "${row.tier}"; one of ${TIERS.join(', ')}`);
    if (!STATUSES.includes(row.status)) fail(`slice ${row.k}: unknown status "${row.status}"; one of ${STATUSES.join(', ')}`);
    if ((row.status === 'blocked') !== (typeof row.blocked === 'string')) fail(`slice ${row.k}: "blocked" goes with the status blocked, and says on what`);
    if (!Array.isArray(row.after) || !Array.isArray(row.paths)) fail(`slice ${row.k}: "after" and "paths" are lists`);
    for (const path of row.paths) {
      const plain = typeof path === 'string' && /^[^\s*?[\]{}]+$/.test(path) && posix.normalize(path) === path;
      if (!plain || path === '.' || path.startsWith('/') || path.endsWith('/') || path.split('/')[0] === '..') {
        fail(`slice ${row.k}: "${path}" is not a path inside the repo (a file or a folder, no pattern)`);
      }
    }
  }
  const last = rows.at(-1);
  if (!last?.closeOut || rows.filter((row) => row.closeOut).length !== 1) fail('the close-out must be the last row, and the only one');
  if (last.after.length > 0) fail('the close-out runs after every other row; it names none');
  for (const { k, after } of rows) {
    for (const other of after) {
      if (!known.has(other)) fail(`slice ${k} runs after ${other}, and there is no slice ${other}`);
      if (other === last.k) fail(`slice ${k} runs after the close-out`);
    }
  }
  // Take away what can run, again and again; what is left goes round in a circle.
  let left = rows;
  for (let before = Infinity; left.length < before; ) {
    before = left.length;
    const waiting = new Set(left.map(({ k }) => k));
    left = left.filter(({ after }) => after.some((other) => waiting.has(other)));
  }
  if (left.length > 0) fail(`slices ${left.map(({ k }) => k).join(', ')} wait for each other`);
  return rows;
}

/** The rows `row` runs after that are not done; the close-out runs after all of them. */
export const unfinishedBefore = (rows, row) =>
  rows.filter((other) => other !== row && other.status !== 'done' && (row.closeOut || row.after.includes(other.k))).map(({ k }) => k);

/** Why two rows cannot be worked on at once, or undefined. */
function conflict(row, other) {
  const vague = [row, other].find(({ paths }) => paths.length === 0);
  if (vague) return `slice ${vague.k} names no paths, so nothing runs beside it; slice ${other.k} is first`;
  const shared = row.paths.find((path) => other.paths.some((theirs) => isUnder(path, theirs) || isUnder(theirs, path)));
  return shared && `shares ${shared} with slice ${other.k}`;
}

/**
 * What can start now: { start: [k], waiting: [{ k, why }], done }. The rows of `start` can run
 * side by side, with each other and with what is in progress; in table order, first come first.
 */
export function readyRows(rows) {
  const busy = rows.filter(({ status }) => status === 'in-progress');
  const start = [];
  const waiting = [];
  for (const row of rows) {
    if (row.status === 'done') continue;
    const before = unfinishedBefore(rows, row);
    let why;
    if (row.status === 'in-progress') why = 'in progress';
    else if (row.status === 'blocked') why = `blocked: ${isQuestionId(row.blocked) ? 'owner' : 'agent'} — ${row.blocked}`;
    else if (before.length > 0) why = `after ${before.join(', ')}`;
    else why = [...busy, ...start].map((other) => conflict(row, other)).find(Boolean);
    if (why === undefined) start.push(row);
    else waiting.push({ k: row.k, why });
  }
  return { start: start.map(({ k }) => k), waiting, done: rows.every(({ status }) => status === 'done') };
}
