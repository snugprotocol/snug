// task.mjs — `pnpm brain task`: the bookkeeping of a task that runs in slices. A task is a
// folder, docs/tasks/active/<id>/; what is in it is described in docs/tasks/README.md.
//
//   new <id> --title <t> [--risk low|medium|high]
//   rows <id> [--json]                     header, rows, open owner questions; also once retired
//   ready <id> [--json]                    the slices that can start now, side by side
//   set <id> <k> [--goal --after --paths --tier --model --effort --note]
//                [--status open|in-progress|done] [--commit <sha>] [--blocked <Q<k>.<n>|why>]
//   set <id> --status <text>               the task's own status line
//   set <id> --split <k>                   add the rows slice k left in its record
//   set <id> Q<k>.<n> --answer <text> | --ruling <text>
//   check <id> <k> --commit <sha> [--in <worktree>]
//   close <id>                             the close-out row done, if the task's state allows it
//   retire <id> --line <text>              the index line, and the folder removed; both staged
//
// It writes files (and `retire` stages); it never commits. `slices.json` and `ledger.jsonl`
// are written here only, by the conductor's calls, in the task's own worktree. A slice, in its
// own worktree or not, writes its record `s<k>.md`, so folding one is a plain merge.
// Any <id> but `new`'s may be a part of the id.

import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { BUDGETS, checkTaskFolders, TASK_BUDGETS } from '../../check-context-budget.mjs';
import { git, lines, resolveCommit } from '../lib/git.mjs';
import { hasSliceEntry, headerField, readFullSuite, readNotes, readTestCommands, readVerdicts, standingVerdict } from '../lib/journal.mjs';
import {
  ACTIVE,
  checkTable,
  commitOnBranch,
  contains,
  isQuestionId,
  isTaskId,
  openRetired,
  openTask,
  readLedger,
  readyRows,
  saveRows,
  unfinishedBefore,
} from '../lib/task-folder.mjs';

export const summary = 'a task\'s folder and its slices: new, rows, ready, set, check, close, retire';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TEMPLATE = 'docs/tasks/TEMPLATE';
const INDEX = 'docs/tasks/done/INDEX.md';
const RISKS = ['low', 'medium', 'high'];
const budgetOf = (file) => TASK_BUDGETS.find(({ name }) => name.test(file)).maxBytes;
const TASK_STATUSES = ['draft', 'planned', 'in-progress', 'blocked', 'done'];

const today = () => new Date().toLocaleDateString('sv'); // the local date, as YYYY-MM-DD
const oneLine = (text) => text.trim().replace(/\s*\n\s*/g, ' ');
const recordOf = (task, k) => task.read(`s${k}.md`) ?? '';

function rowOf(rows, k) {
  const row = rows.find((candidate) => candidate.k === k);
  if (row === undefined) throw new Error(`no slice ${k}; the table has ${rows.map((candidate) => candidate.k).join(', ')}`);
  return row;
}

const sliceNumber = (text) => {
  if (!/^[1-9]\d*$/.test(text)) throw new Error(`not a slice number: "${text}"`);
  return Number(text);
};

/** `a, b` or `none` → a list. */
const list = (text) => (/^(?:none|—|-|)$/.test(text.trim()) ? [] : text.trim().split(/[\s,]+/));
const pathList = (text) => list(text.replaceAll('`', '')).map((path) => posix.normalize(path).replace(/\/$/, ''));

// ------------------------------------------------------------------ owner questions

const QUESTION = /^(?:- )?(Q\d+\.\d+) \(slice \d+\): /;
const REPLY = /^\s+- (?:Answer|Ruling) \(/;

/** Where the section `## Owner questions` starts and ends in the lines of task.md. */
function questionSection(taskLines) {
  const start = taskLines.indexOf('## Owner questions') + 1;
  if (start === 0) throw new Error('task.md has no "## Owner questions" section');
  const end = taskLines.findIndex((line, i) => i >= start && line.startsWith('## '));
  return [start, end === -1 ? taskLines.length : end];
}

/** Every question of the task, wherever it was raised: [{ id, text, answered }]. */
function readQuestions(task) {
  const taskLines = (task.read('task.md') ?? '').split('\n');
  const found = new Map();
  for (const source of [taskLines.slice(...questionSection(taskLines)), ...task.rows.map(({ k }) => recordOf(task, k).split('\n'))]) {
    source.forEach((line, i) => {
      const id = QUESTION.exec(line)?.[1];
      // task.md comes first: it is where the answers are.
      if (id !== undefined && !found.has(id)) found.set(id, { id, text: line.replace(/^- /, ''), answered: REPLY.test(source[i + 1] ?? '') });
    });
  }
  return [...found.values()];
}

function questionOf(task, id) {
  const question = readQuestions(task).find((candidate) => candidate.id === id);
  if (question === undefined) throw new Error(`no question ${id} in task.md or a slice's record`);
  return question;
}

/** Write a reply under its question in task.md, bringing the question there if need be. */
function reply(task, id, line) {
  const { text } = questionOf(task, id);
  const all = task.read('task.md').split('\n');
  let [at, end] = questionSection(all);
  while (at < end && QUESTION.exec(all[at])?.[1] !== id) at += 1;
  if (at === end) {
    while (all[at - 1] === '') at -= 1;
    all.splice(at, 0, '', text);
    at += 1;
  }
  do at += 1;
  while (REPLY.test(all[at] ?? ''));
  all.splice(at, 0, `  - ${line}`);
  task.write('task.md', all.join('\n'));
}

// ------------------------------------------------------------------ evidence

/** Why slice `k` cannot be called done at `sha`: every reason, from its record and the ledger. */
function missingEvidence(task, k, sha) {
  const record = recordOf(task, k);
  if (!hasSliceEntry(record, k)) return [`s${k}.md has no entry headed "### <date> — slice ${k} (…)"`];
  const commands = readTestCommands(record, k);
  const reasons = commands.length === 0 ? [namesNoTest(k)] : [];
  for (const command of commands) {
    const last = readLedger(task).findLast((run) => run.slice === k && run.command === command && sha.startsWith(run.commit));
    if (last === undefined) reasons.push(`\`${command}\` has not been checked at ${sha.slice(0, 8)}; run: pnpm brain task check`);
    else if (last.exit !== 0) reasons.push(`\`${command}\` ended with exit ${last.exit}`);
  }
  const { verdict, judged } = standingVerdict(record, k);
  const isLow = /^\W*low\b/i.test(headerField(task.read('task.md'), 'Risk tier') ?? '');
  if (verdict !== undefined && verdict !== 'PASS') reasons.push(`its last verdict is ${verdict}`);
  else if (verdict === undefined && judged) reasons.push('it has no verdict since its last entry');
  else if (verdict === undefined && !isLow) reasons.push('it has no verdict, and only a low-risk task goes without a PASS');
  if (readNotes(record).includes('')) reasons.push(`s${k}.md has a "## For later slices" that cannot be read: that heading alone on its line, the notes under it`);
  return [...reasons, ...notSplit(task, k)];
}

const namesNoTest = (k) => `s${k}.md names no test ("- **Tests**: \`<command>\` …")`;

/** The rows slice k left for the table and that nobody added to it yet, as reasons. */
function notSplit(task, k) {
  const record = recordOf(task, k);
  const left = rowsToAdd(record);
  if (left.length === 0) return /^## Rows to add\b/m.test(record) ? [`s${k}.md has a "## Rows to add" with no row that can be read (| a | goal | after | tier | paths |)`] : [];
  const added = task.rows.filter((row) => row.from === k);
  if (added.length === 0) return [`s${k}.md has rows to add; run: pnpm brain task set ${task.id} --split ${k}`];
  if (added.length >= left.length) return [];
  // A row left after the split. Its number is the table's to give, so it is added as any other.
  const goals = new Set(task.rows.map(({ goal }) => goal));
  return left.map((line) => line.split('|')[2].trim()).filter((goal) => !goals.has(goal)).map((goal) => `"${goal}" is not in the table; add it: pnpm brain task set ${task.id} <next k> --goal … --tier …`);
}

/** Copy what slice k left for later slices to the end of Decisions, unless it is there. */
function carryNotes(task, k) {
  const text = task.read('task.md');
  const notes = readNotes(recordOf(task, k)).filter((note) => !text.includes(note));
  if (notes.length === 0) return;
  const sections = text.split(/^(?=## )/m);
  const at = sections.findIndex((section) => section.startsWith('## Decisions'));
  if (at === -1) throw new Error('task.md has no "## Decisions" section');
  sections[at] = `${sections[at].trimEnd()}\n\n**From slice ${k}**\n\n${notes.join('\n\n')}\n${at < sections.length - 1 ? '\n' : ''}`;
  const whole = sections.join('');
  if (Buffer.byteLength(whole) > budgetOf('task.md')) throw new Error(`what s${k}.md leaves for later slices takes task.md over its budget of ${budgetOf('task.md')} bytes; say it shorter`);
  task.write('task.md', whole);
}

const refuse = (what, reasons) => {
  if (reasons.length > 0) throw new Error(`${what}: ${reasons.join('; ')}`);
};

// ------------------------------------------------------------------ new

function create({ repo, positionals: [id], values }) {
  if (!isTaskId(id ?? '')) throw new Error(`not a task id: "${id ?? ''}"; it is TASK-<YYYYMMDD>-<short-slug>`);
  if (!values.title?.trim()) throw new Error('name it: --title "<title>"');
  const risk = values.risk ?? 'medium';
  if (!RISKS.includes(risk)) throw new Error(`unknown risk "${risk}"; one of ${RISKS.join(', ')}`);
  const dir = join(repo, ACTIVE, id);
  if (existsSync(dir) || existsSync(`${dir}.md`)) throw new Error(`${id} is already in ${ACTIVE}`);
  if (readFileSync(join(repo, INDEX), 'utf8').includes(`**${id}**`)) throw new Error(`${id} is done (${INDEX})`);

  const template = (file) => readFileSync(join(repo, TEMPLATE, file), 'utf8');
  const text = template('task.md')
    .replaceAll('TASK-YYYYMMDD-short-slug', id)
    .replace('<title>', () => oneLine(values.title))
    .replace('low | medium | high', risk);
  const rows = checkTable(JSON.parse(template('slices.json')));
  // Reviewing the whole of a high-risk change is not routine work.
  if (risk === 'high') rows.at(-1).tier = 'deep';
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'task.md'), text);
  saveRows({ write: (file, content) => writeFileSync(join(dir, file), content) }, rows);
  console.log(`${ACTIVE}/${id}/ created: write the spec and the plan into task.md, add slices with \`pnpm brain task set ${id} <k> --goal … --tier …\``);
}

// ------------------------------------------------------------------ rows and ready

function printTable(cells) {
  const widths = cells[0].map((_, column) => Math.max(...cells.map((row) => row[column].length)));
  for (const row of cells) console.log(row.map((cell, i) => (i === 0 ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('  ').trimEnd());
}

const modelOf = ({ model, effort }) => [model, effort].filter(Boolean).join('/') || '-';

function showRows({ repo, positionals: [name], values }) {
  let task;
  try {
    task = openTask(repo, name);
  } catch (error) {
    task = openRetired(repo, name);
    if (task === undefined) throw error;
  }
  const questions = readQuestions(task).filter(({ answered }) => !answered);
  const text = task.read('task.md');
  const slices = task.rows;
  if (values.json) {
    console.log(JSON.stringify({ id: task.id, retiredIn: task.retiredIn, slices, questions }, null, 2));
    return;
  }
  console.log(text.split('\n')[0].replace(/^# /, ''));
  if (task.retiredIn) console.log(`retired in ${task.retiredIn}; this is its last state`);
  for (const field of ['Status', 'Risk tier', 'Branch']) console.log(`- **${field}**: ${headerField(text, field) ?? '-'}`);
  console.log('');
  printTable(
    slices.map((row) => {
      const record = recordOf(task, row.k);
      const verdict = readVerdicts(record).at(-1)?.verdict ?? (hasSliceEntry(record, row.k) ? 'delivered' : '-');
      const state = [row.blocked && `on: ${row.blocked}`, row.note && `note: ${row.note}`].filter(Boolean).map((part) => ` (${part})`);
      return [String(row.k), row.status, row.tier, modelOf(row), row.commit ?? '-', verdict, row.goal + state.join('')];
    }),
  );
  if (questions.length > 0) console.log(`\nowner questions without an answer\n${questions.map((question) => question.text).join('\n')}`);
}

function showReady({ repo, positionals: [name], values }) {
  const task = openTask(repo, name);
  const answer = readyRows(task.rows);
  if (values.json) {
    console.log(JSON.stringify(answer));
    return;
  }
  if (answer.done) console.log('every slice is done');
  else if (answer.start.length === 0) console.log('nothing can start');
  if (answer.start.length > 0) {
    console.log(answer.start.length > 1 ? 'can start, side by side' : 'can start');
    printTable(answer.start.map((k) => rowOf(task.rows, k)).map((row) => [String(row.k), row.tier, modelOf(row), row.paths.join(' ') || '-', row.goal]));
  }
  if (answer.waiting.length > 0) {
    console.log('waiting');
    printTable(answer.waiting.map(({ k, why }) => [String(k), why]));
  }
}

// ------------------------------------------------------------------ set

/** The table with `row` in it, above the close-out, which runs (again) after it. */
function withRow(table, row) {
  const closeOut = { ...table.at(-1) };
  if (closeOut.k === row.k) {
    if (closeOut.status !== 'open') throw new Error(`slice ${row.k} is the close-out, and it has started; take the next free number`);
    closeOut.k = Math.max(...table.map(({ k }) => k)) + 1;
  }
  if (closeOut.status === 'done') {
    closeOut.status = 'open';
    delete closeOut.commit;
  }
  return [...table.slice(0, -1), row, closeOut];
}

/** Move a row to `status`, or throw what stands in the way. */
function changeStatus(task, row, { status, commit, note }, repo) {
  if (status === 'open') {
    if (row.status === 'blocked' && isQuestionId(row.blocked)) {
      if (!questionOf(task, row.blocked).answered) throw new Error(`${row.blocked} has no answer yet`);
    } else if (['blocked', 'done'].includes(row.status) && !note) {
      throw new Error(`slice ${row.k} is ${row.status}; say what changed with --note`);
    }
    delete row.blocked;
    delete row.commit;
  } else if (status === 'in-progress') {
    if (!['open', 'in-progress'].includes(row.status)) throw new Error(`slice ${row.k} is ${row.status}; set it open first`);
    const before = unfinishedBefore(task.rows, row);
    if (before.length > 0) throw new Error(`slice ${row.k} runs after ${before.join(', ')}, not done yet`);
  } else if (status === 'done') {
    if (row.closeOut) throw new Error(`slice ${row.k} is the close-out; \`pnpm brain task close\` ends it`);
    if (row.status !== 'in-progress') throw new Error(`slice ${row.k} is ${row.status}, not in progress`);
    if (!commit) throw new Error('name the slice\'s commit with --commit');
    const sha = commitOnBranch(repo, commit);
    refuse(`slice ${row.k} is not done`, missingEvidence(task, row.k, sha));
    row.commit = sha.slice(0, 8);
  } else {
    throw new Error(`unknown status "${status}"; one of open, in-progress, done (or --blocked <Q<k>.<n>|why>)`);
  }
  row.status = status;
}

function setSlice({ task, repo, k, values }) {
  const { goal, after, paths, tier, model, effort, note, status, commit, blocked } = values;
  const given = Object.fromEntries(
    Object.entries({
      goal: goal && oneLine(goal),
      after: after === undefined ? undefined : list(after).map(sliceNumber),
      tier,
      paths: paths === undefined ? undefined : pathList(paths),
      model,
      effort,
      note: note && oneLine(note),
    }).filter(([, value]) => value !== undefined),
  );
  if (status === undefined && blocked === undefined && Object.keys(given).length === 0) throw new Error(`nothing to set on slice ${k}`);
  if (commit !== undefined && status !== 'done') throw new Error('--commit goes with --status done');

  // The number the close-out holds is free to take while rows are being added to the plan.
  const adding = !task.rows.some((row) => row.k === k && !(row.closeOut && goal && tier));
  if (adding) {
    if (!goal || !tier) throw new Error(`there is no slice ${k}; a new one needs --goal and --tier`);
    if (status !== undefined || blocked !== undefined) throw new Error(`slice ${k} is new, so it is open`);
    return withRow(task.rows, { k, goal: given.goal, after: [], tier, paths: [], ...given, status: 'open' });
  }
  const table = structuredClone(task.rows);
  const row = rowOf(table, k);
  Object.assign(row, given);
  if (blocked !== undefined) {
    if (status !== undefined) throw new Error('--blocked is a status of its own');
    if (row.status === 'done') throw new Error(`slice ${k} is done`);
    if (isQuestionId(blocked)) questionOf(task, blocked);
    row.status = 'blocked';
    row.blocked = oneLine(blocked);
  } else if (status !== undefined) {
    changeStatus({ ...task, rows: table }, row, { status, commit, note }, repo);
  }
  return table;
}

/** The lines of the table under a record's `## Rows to add`. */
const rowsToAdd = (record) =>
  (record.split(/^## Rows to add$/m)[1]?.split(/^###? /m)[0] ?? '').split('\n').filter((line) => /^\| *[a-z] *\|/.test(line));

/** The table with the rows of slice k's `## Rows to add` in it: `| # | Goal | After | Tier | Paths |`. */
function split(task, k) {
  rowOf(task.rows, k);
  if (task.rows.some((row) => row.from === k)) throw new Error(`the rows of slice ${k} are already in the table`);
  const added = rowsToAdd(recordOf(task, k)).map((line) => ({ line, cells: line.split('|').slice(1, -1).map((cell) => cell.trim()) }));
  if (added.length === 0) throw new Error(`s${k}.md has no rows under "## Rows to add" (| a | goal | after | tier | paths |)`);

  // The record numbers its rows a, b, …: two slices that split side by side cannot collide.
  const next = Math.max(...task.rows.map((row) => row.k)) + 1;
  const numberOf = new Map(added.map(({ cells: [letter] }, i) => [letter, next + i]));
  let table = structuredClone(task.rows);
  // Who waited for the slice waits for all of what it was.
  for (const row of table) if (row.after.includes(k)) row.after.push(...numberOf.values());
  for (const { line, cells } of added) {
    if (cells.length !== 5) throw new Error(`s${k}.md: cannot read the row "${line}"`);
    const [letter, goal, after, tier, paths] = cells;
    const runsAfter = list(after).map((name) => {
      const number = numberOf.get(name) ?? Number(name);
      if (!Number.isInteger(number)) throw new Error(`s${k}.md: row ${letter} runs after "${name}", which is no row`);
      return number;
    });
    table = withRow(table, { k: numberOf.get(letter), goal, after: runsAfter, tier, paths: pathList(paths), status: 'open', from: k });
  }
  return table;
}

function set({ repo, positionals: [name, target], values }) {
  const task = openTask(repo, name);
  const { answer, ruling, split: splitOf, status, ...rest } = values;
  const others = Object.keys(rest).filter((option) => option !== 'repo');

  if (target !== undefined && isQuestionId(target)) {
    if ((answer === undefined) === (ruling === undefined)) throw new Error(`${target} takes --answer or --ruling, one of them`);
    reply(task, target, answer !== undefined ? `Answer (owner, ${today()}): "${oneLine(answer)}"` : `Ruling (conductor, ${today()}): ${oneLine(ruling)}`);
    const table = structuredClone(task.rows);
    for (const row of table.filter(({ blocked }) => blocked === target)) {
      row.status = 'open';
      delete row.blocked;
    }
    saveRows(task, table);
    return;
  }
  if (answer !== undefined || ruling !== undefined) throw new Error('--answer and --ruling go with a question: set <id> Q<k>.<n>');

  if (target === undefined && splitOf !== undefined) {
    saveRows(task, split(task, sliceNumber(splitOf)));
    return;
  }
  if (target === undefined) {
    if (status === undefined || others.length > 0) throw new Error('name a slice, or set the status of the task with --status alone');
    setTaskStatus(task, status);
    return;
  }
  if (splitOf !== undefined) throw new Error('--split stands alone: set <id> --split <k>');
  const k = sliceNumber(target);
  const table = setSlice({ task, repo, k, values });
  if (status === 'done') carryNotes(task, k);
  saveRows(task, table);
}

function setTaskStatus(task, status) {
  if (!TASK_STATUSES.some((word) => new RegExp(`^${word}(?![\\w-])`).test(status))) throw new Error(`the status starts with one of ${TASK_STATUSES.join(', ')}`);
  const text = task.read('task.md');
  const line = text.split(/^## /m)[0].split('\n').find((candidate) => candidate.startsWith('- **Status**:'));
  if (line === undefined) throw new Error('task.md has no "- **Status**:" line');
  task.write('task.md', text.replace(line, () => `- **Status**: ${oneLine(status)}`));
}

// ------------------------------------------------------------------ check

/** Files with changes no commit holds, the conductor's own two left out. */
const uncommitted = (dir, id, under = '.') =>
  lines(git(dir, ['status', '--porcelain', '--untracked-files=all', '--', under, ...['slices.json', 'ledger.jsonl'].map((file) => `:(exclude)${ACTIVE}/${id}/${file}`)])).map((line) => line.slice(3));

const recordViolations = (dir, id) => checkTaskFolders(dir).violations.filter((violation) => violation.startsWith(`${ACTIVE}/${id}/`));

/** Run the commands slice k's record names, where the slice was built, and write each run down here. */
function check({ repo, positionals: [name, target], values }) {
  const task = openTask(repo, name);
  const k = sliceNumber(target ?? '');
  rowOf(task.rows, k);
  if (!values.commit) throw new Error('name the slice\'s commit with --commit');
  const dir = values.in === undefined ? repo : resolve(values.in);
  const built = dir === repo ? task : openTask(dir, task.id);
  const sha = commitOnBranch(dir, values.commit);

  const record = recordOf(built, k);
  if (!hasSliceEntry(record, k)) throw new Error(`s${k}.md has no entry headed "### <date> — slice ${k} (…)"`);
  const commands = readTestCommands(record, k);
  if (commands.length === 0) throw new Error(namesNoTest(k));
  const dirty = uncommitted(dir, task.id);
  if (dirty.length > 0) throw new Error(`uncommitted changes in ${dir}, so a run would prove no commit: ${dirty.join(', ')}`);
  dropReplacedRuns(task);
  refuse(`slice ${k}'s record is not in order`, recordViolations(dir, task.id));

  const tree = git(dir, ['rev-parse', 'HEAD']).trim().slice(0, 12);
  const logs = mkdtempSync(join(tmpdir(), `snug-check-s${k}-`));
  let failed = false;
  commands.forEach((command, i) => {
    const log = join(logs, `${i + 1}.log`);
    const out = openSync(log, 'w');
    const started = Date.now();
    const { status, signal, error } = spawnSync(command, { cwd: dir, shell: true, stdio: ['ignore', out, out] });
    closeSync(out);
    const exit = status ?? signal ?? error?.code ?? 'unknown';
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    if (exit !== 0) failed = true;
    const run = { at: new Date(started).toISOString(), slice: k, commit: sha.slice(0, 12), tree, command, exit, seconds };
    appendFileSync(join(repo, ACTIVE, task.id, 'ledger.jsonl'), `${JSON.stringify(run)}\n`);
    console.log(`exit ${String(exit).padEnd(3)} ${`${seconds.toFixed(1)}s`.padStart(8)}  ${command}  ${log}`);
  });
  dropReplacedRuns(openTask(repo, task.id));
  return failed ? 1 : 0;
}

/** Keep a full ledger inside its budget: only the last run of each command, git history has the rest. */
function dropReplacedRuns(task) {
  const text = task.read('ledger.jsonl') ?? '';
  if (Buffer.byteLength(text) <= budgetOf('ledger.jsonl')) return;
  const runs = readLedger(task);
  const last = new Map(runs.map((run) => [`${run.slice} ${run.command}`, run]));
  task.write('ledger.jsonl', runs.filter((run) => last.get(`${run.slice} ${run.command}`) === run).map((run) => `${JSON.stringify(run)}\n`).join(''));
}

// ------------------------------------------------------------------ close and retire

function close({ repo, positionals: [name] }) {
  const task = openTask(repo, name);
  const table = structuredClone(task.rows);
  const last = table.at(-1);
  const reasons = [];
  const before = unfinishedBefore(table, last);
  if (before.length > 0) reasons.push(`slices ${before.join(', ')} are not done`);
  else if (['blocked', 'done'].includes(last.status)) reasons.push(`slice ${last.k}, the close-out, is ${last.status}${last.blocked ? ` on ${last.blocked}` : ''}`);
  for (const { k } of table) reasons.push(...notSplit(task, k));
  const suite = readFullSuite(recordOf(task, last.k), last.k);
  if (suite?.exit !== 0) {
    reasons.push(`the last "- **Full suite**: \`<command>\` · tree <sha> · exit <n>" line of s${last.k}.md is ${suite ? `exit ${suite.exit}` : 'missing'}`);
  } else if (resolveCommit(repo, suite.tree) === undefined) {
    reasons.push(`the full suite ran on ${suite.tree}, which is no commit here`);
  } else {
    const tree = commitOnBranch(repo, suite.tree);
    const later = table.filter(({ commit }) => commit !== undefined && !contains(repo, tree, commit)).map(({ k }) => k);
    if (later.length > 0) reasons.push(`the full suite ran on ${suite.tree}, older than slice ${later.join(', ')}; run it again`);
  }
  reasons.push(...recordViolations(repo, task.id));
  refuse(`${task.id} cannot close`, reasons);
  last.status = 'done';
  last.commit = git(repo, ['rev-parse', 'HEAD']).trim().slice(0, 8);
  saveRows(task, table);
  setTaskStatus(task, 'done');
  console.log(`${task.id}: every slice is done; commit, then \`pnpm brain task retire ${task.id} --line "<title> · PR · ADRs · <outcome>"\``);
}

function retire({ repo, positionals: [name], values }) {
  const { id, rows: table } = openTask(repo, name);
  if (!values.line?.trim()) throw new Error('say what was done: --line "<title> · PR · ADRs · <one-clause outcome>"');
  if (values.line.includes('\n')) throw new Error('--line is one line');
  if (table.some(({ status }) => status !== 'done')) throw new Error(`${id} is not closed; run: pnpm brain task close ${id}`);
  // Git history is the archive, so what is removed must be in it.
  const unsaved = lines(git(repo, ['status', '--porcelain', '--untracked-files=all', '--', `${ACTIVE}/${id}`]));
  if (unsaved.length > 0) throw new Error(`uncommitted changes in ${ACTIVE}/${id}; commit its last state first`);

  const entry = `- **${id}** — ${values.line.trim()}`;
  const { maxLineBytes } = BUDGETS.find(({ path }) => path === INDEX);
  const bytes = Buffer.byteLength(entry);
  if (bytes > maxLineBytes) throw new Error(`the index line is ${bytes} bytes, over ${maxLineBytes} (ADR-0079); say it shorter`);
  const index = readFileSync(join(repo, INDEX), 'utf8');
  if (index.includes(`**${id}**`)) throw new Error(`${id} is already in ${INDEX}`);

  writeFileSync(join(repo, INDEX), `${index.trimEnd()}\n${entry}\n`);
  git(repo, ['add', '--', INDEX]);
  git(repo, ['rm', '-r', '-q', '--', `${ACTIVE}/${id}`]);
  console.log(`${id} is in ${INDEX} and its folder is gone; both are staged, commit them`);
}

// ------------------------------------------------------------------ the command

const string = { type: 'string' };
const SUBCOMMANDS = {
  new: { run: create, options: { title: string, risk: string } },
  rows: { run: showRows, options: { json: { type: 'boolean' } } },
  ready: { run: showReady, options: { json: { type: 'boolean' } } },
  set: {
    run: set,
    options: Object.fromEntries(
      ['goal', 'after', 'paths', 'tier', 'model', 'effort', 'note', 'status', 'commit', 'blocked', 'split', 'answer', 'ruling'].map((name) => [name, string]),
    ),
  },
  check: { run: check, options: { commit: string, in: string } },
  close: { run: close, options: {} },
  retire: { run: retire, options: { line: string } },
};

export function run([name, ...args]) {
  const names = Object.keys(SUBCOMMANDS);
  if (!names.includes(name)) throw new Error(`${name === undefined ? 'say what to do' : `unknown subcommand "${name}"`}; one of ${names.join(', ')}`);
  const { run: act, options } = SUBCOMMANDS[name];
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { ...options, repo: string } });
  if (positionals.length === 0) throw new Error(`name the task: pnpm brain task ${name} <id>`);
  if (positionals.length > (['set', 'check'].includes(name) ? 2 : 1)) throw new Error(`cannot read "${positionals.at(-1)}"`);
  return act({ repo: resolve(values.repo ?? REPO), positionals, values });
}
