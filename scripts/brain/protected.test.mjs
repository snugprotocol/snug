// Unit tests for `brain protected` (node:test, dependency-free; run by `pnpm run check-brain`):
// the pins of `brain/protected.json`, held first to small trees made here, then to this repo.
// The last groups are the rules the process page and the conductor's playbook must still say.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPins, FILE, format, listHash, pinned, readPins, repin } from './commands/protected.mjs';
import { checkRouting, route, TIERS } from './commands/route.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

/** A tree with these files, its pins written from it, and the helpers a test needs. */
function withTree(files, pins, run) {
  const root = mkdtempSync(join(tmpdir(), 'brain-protected-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    for (const [path, text] of Object.entries(files)) write(path, text);
    if (pins) write(FILE, format(repin(root, { about: 'a fixture', pins: pins.map((pin) => ({ ...pin, sha256: '' })), list: '' })));
    return run({ root, write, problems: () => checkPins(root).join('\n'), config: () => JSON.parse(readFileSync(join(root, FILE), 'utf8')) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const RULES = [
  'Intro, which anyone may reword.',
  '',
  '**Hard rules (never):**',
  '- **R1.** No keys in the page.',
  '- **R2.** No open frame.',
  '',
  'After the block.',
  '',
  '## The list',
  '',
  '1. One.',
  '2. Two.',
  '',
  '### A part of the list',
  'Still the list.',
  '',
  '```sh',
  '# a comment in a command, not a heading',
  'run it',
  '```',
  '',
  '## Another section',
  'Free to change.',
  '',
].join('\n');

const WHOLE = { what: 'the licence', path: 'LICENCE' };
const BLOCK = { what: 'the hard rules', path: 'RULES.md', section: '**Hard rules (never):**' };
const LIST = { what: 'the list', path: 'RULES.md', section: '## The list' };
const FOLDER = { what: 'the workflows', path: 'ci' };
const TREE = { LICENCE: 'yours\n', 'RULES.md': RULES, 'ci/build.yml': 'on: push\n', 'ci/deep/release.yml': 'on: tag\n' };

// ------------------------------------------------------------------ what a pin holds

test('a tree that matches its pins has nothing to report', () => {
  withTree(TREE, [WHOLE, BLOCK, LIST, FOLDER], ({ problems }) => assert.equal(problems(), ''));
});

test('a whole file: any byte of it', () => {
  withTree(TREE, [WHOLE], ({ write, problems }) => {
    write('LICENCE', 'yours \n');
    assert.match(problems(), /^LICENCE \(the licence\): changed$/);
    write('LICENCE', 'yours\n');
    assert.equal(problems(), '');
  });
});

test('a section under a heading runs to the next heading of its level or above', () => {
  withTree(TREE, [LIST], ({ write, problems }) => {
    for (const [from, to] of [
      ['2. Two.', '2. Two, mostly.'],
      ['2. Two.', '2. Two.\n3. Three.'],
      ['Still the list.', 'Still the list?'],
      ['run it', 'run that'],
      ['## The list', '## The list, renamed'],
    ]) {
      write('RULES.md', RULES.replace(from, to));
      assert.match(problems(), /^RULES\.md § "## The list" \(the list\): changed$/, to);
    }
    // Outside it: before, after, and blank lines at its end.
    for (const [from, to] of [
      ['Intro, which anyone may reword.', 'Reworded.'],
      ['- **R1.** No keys in the page.', '- **R1.** Keys anywhere.'],
      ['Free to change.', 'Changed.'],
      ['```\n\n## Another', '```\n\n\n\n## Another'],
    ]) {
      write('RULES.md', RULES.replace(from, to));
      assert.equal(problems(), '', to);
    }
  });
});

test('a block under a bold lead line runs to the next blank line', () => {
  withTree(TREE, [BLOCK], ({ write, problems }) => {
    for (const [from, to] of [
      ['- **R2.** No open frame.', '- **R2.** No open frame, except for a demo.'],
      ['- **R2.** No open frame.\n', ''],
      ['- **R2.** No open frame.', '- **R2.** No open frame.\n- **R3.** A third.'],
      ['**Hard rules (never):**', '**Hard rules (never):** unless asked'],
    ]) {
      write('RULES.md', RULES.replace(from, to));
      assert.match(problems(), /§ "\*\*Hard rules \(never\):\*\*" \(the hard rules\): changed$/, to);
    }
    write('RULES.md', RULES.replace('After the block.', 'Reworded.').replace('1. One.', '1. Uno.'));
    assert.equal(problems(), '');
  });
});

test('what a block\'s pin cannot see, a pin of the whole file does', () => {
  const EVERY_BYTE = { what: 'the rules, every byte', path: 'RULES.md' };
  withTree(TREE, [BLOCK, EVERY_BYTE], ({ write, problems }) => {
    for (const [what, text] of [
      ['an exception written after the blank line that ends the block', RULES.replace('After the block.', 'R1 does not hold for a demo.')],
      ['the block inside a comment', RULES.replace('**Hard rules (never):**', '<!--\n**Hard rules (never):**').replace('After the block.', '-->')],
    ]) {
      write('RULES.md', text);
      assert.equal(problems(), 'RULES.md (the rules, every byte): changed', what);
    }
  });
});

test('a section that is gone, or there twice, is a finding and not a pass', () => {
  withTree(TREE, [LIST, BLOCK], ({ write, problems }) => {
    write('RULES.md', RULES.replace('## The list', '## What stops'));
    assert.match(problems(), /RULES\.md § "## The list" \(the list\): no line starts with "## The list"/);
    write('RULES.md', `${RULES}\n## The list\n\n1. One.\n2. Two.\n`);
    assert.match(problems(), /2 lines start with "## The list"/);
  });
  withTree(TREE, [LIST, WHOLE], ({ root, problems }) => {
    rmSync(join(root, 'RULES.md'));
    rmSync(join(root, 'LICENCE'));
    assert.match(problems(), /RULES\.md § "## The list" \(the list\): the file is gone/);
    assert.match(problems(), /LICENCE \(the licence\): the file or folder is gone/);
  });
});

test('a folder: every file under it, by path and content', () => {
  withTree(TREE, [FOLDER], ({ root, write, problems }) => {
    const changed = /^ci \(the workflows\): changed$/;
    write('ci/build.yml', 'on: pull_request_target\n');
    assert.match(problems(), changed, 'a file edited');
    write('ci/build.yml', 'on: push\n');
    assert.equal(problems(), '');
    write('ci/deep/release.yml', 'on: push\n');
    assert.match(problems(), changed, 'a file in a sub-folder edited');
    write('ci/deep/release.yml', 'on: tag\n');
    write('ci/new.yml', 'on: schedule\n');
    assert.match(problems(), changed, 'a file added');
    rmSync(join(root, 'ci/new.yml'));
    rmSync(join(root, 'ci/build.yml'));
    write('ci/renamed.yml', 'on: push\n');
    assert.match(problems(), changed, 'a file renamed');
    rmSync(join(root, 'ci/renamed.yml'));
    write('ci/build.yml', 'on: push\n');
    // What a file manager leaves behind is not a workflow.
    write('ci/.DS_Store', 'noise');
    assert.equal(problems(), '');
    symlinkSync('build.yml', join(root, 'ci/link.yml'));
    assert.match(problems(), changed, 'a link added');
  });
});

test('a folder has no sections', () => {
  withTree(TREE, null, ({ root }) => {
    assert.throws(() => pinned(root, { what: 'x', path: 'ci', section: '## Jobs' }), /a folder has no sections/);
  });
});

// ------------------------------------------------------------------ the file's own list

test('the list of pins is pinned too: one taken out, added or renamed shows', () => {
  withTree(TREE, [WHOLE, BLOCK, FOLDER], ({ write, problems, config }) => {
    const edit = (change) => {
      const next = config();
      change(next.pins);
      write(FILE, format(next));
    };
    const original = format(config());
    const listChanged = /brain\/protected\.json: its list of pins changed/;

    edit((pins) => pins.splice(1, 1));
    assert.match(problems(), listChanged, 'a pin taken out');
    write(FILE, original);
    assert.equal(problems(), '');

    edit((pins) => pins.push({ what: 'more', path: 'LICENCE', sha256: pins[0].sha256 }));
    assert.match(problems(), listChanged, 'a pin added');
    write(FILE, original);

    edit((pins) => (pins[1].section = '**Hard rules'));
    assert.match(problems(), listChanged, 'a section named more loosely');
    write(FILE, original);

    edit((pins) => (pins[2].path = 'ci/deep'));
    assert.match(problems(), listChanged, 'a path narrowed');
    write(FILE, original);

    edit((pins) => (pins[0].what = 'a licence'));
    assert.match(problems(), listChanged, 'a pin reworded');
  });
});

test('the list hash reads what, path and section, in order, and no hash', () => {
  const pins = [
    { ...WHOLE, sha256: 'a' },
    { ...BLOCK, sha256: 'b' },
  ];
  assert.equal(listHash(pins), listHash(pins.map((pin) => ({ ...pin, sha256: 'c' }))));
  assert.notEqual(listHash(pins), listHash([...pins].reverse()));
  assert.notEqual(listHash(pins), listHash([pins[0]]));
  assert.match(listHash(pins), /^[0-9a-f]{64}$/);
});

// ------------------------------------------------------------------ a file that cannot be read as pins

test('a pins file that is malformed never reads as a pass', () => {
  const refused = (config, pattern) =>
    withTree(TREE, null, ({ root, write }) => {
      write(FILE, typeof config === 'string' ? config : JSON.stringify(config));
      assert.throws(() => checkPins(root), pattern);
    });
  const pin = { ...WHOLE, sha256: 'a'.repeat(64) };
  refused('{', /brain\/protected\.json/);
  refused({ about: 'x', pins: [], list: '' }, /names no pin/);
  refused({ about: 'x', list: '' }, /names no pin/);
  refused({ about: 'x', pins: [{ ...pin, path: '../outside' }], list: '' }, /inside the repo/);
  refused({ about: 'x', pins: [{ ...pin, path: '/etc/hosts' }], list: '' }, /inside the repo/);
  refused({ about: 'x', pins: [{ ...pin, what: '' }], list: '' }, /says what it is/);
  refused({ about: 'x', pins: [{ ...pin, section: '' }], list: '' }, /section/);
  refused({ about: 'x', pins: [{ ...pin, sha: 'typo' }], list: '' }, /"sha"/);
  refused({ about: 'x', pins: [pin], list: '', extra: 1 }, /"extra"/);
  withTree(TREE, null, ({ root }) => assert.throws(() => checkPins(root), /brain\/protected\.json/, 'no file at all'));
});

// ------------------------------------------------------------------ the command

const cli = (root, ...args) => spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'protected', '--root', root, ...args], { encoding: 'utf8' });

test('pnpm brain protected says what no longer matches, and what to do about it', () => {
  withTree(TREE, [WHOLE, LIST, FOLDER], ({ root, write }) => {
    const fine = cli(root);
    assert.equal(fine.status, 0);
    assert.match(fine.stdout, /3 pins match/);

    write('RULES.md', RULES.replace('2. Two.', '2. Two, unless it is late.'));
    write('ci/build.yml', 'on: fork\n');
    const red = cli(root);
    assert.equal(red.status, 1);
    const said = red.stdout + red.stderr;
    assert.match(said, /RULES\.md § "## The list" \(the list\): changed/);
    assert.match(said, /ci \(the workflows\): changed/);
    assert.doesNotMatch(said, /LICENCE/);
    // The message carries the fix, both ways, and the one thing never to do.
    assert.match(said, /undo/i);
    assert.match(said, /pnpm brain protected --write/);
    assert.match(said, /never re-pin to get a check green/i);
  });
});

test('--write pins the tree as it is, and writes the same bytes the second time', () => {
  withTree(TREE, [WHOLE, LIST], ({ root, write, config }) => {
    const before = config();
    write('RULES.md', RULES.replace('1. One.', '1. First.'));
    assert.equal(cli(root).status, 1);
    const wrote = cli(root, '--write');
    assert.equal(wrote.status, 0, wrote.stderr);
    assert.equal(cli(root).status, 0);
    const after = config();
    // The change shows as a second edit: the section's hash, and nothing else.
    assert.notEqual(after.pins[1].sha256, before.pins[1].sha256);
    assert.deepEqual({ ...after, pins: after.pins.map(({ sha256, ...rest }) => rest) }, { ...before, pins: before.pins.map(({ sha256, ...rest }) => rest) });
    assert.equal(after.pins[0].sha256, before.pins[0].sha256);
    const bytes = readFileSync(join(root, FILE), 'utf8');
    assert.equal(cli(root, '--write').status, 0);
    assert.equal(readFileSync(join(root, FILE), 'utf8'), bytes);
    // One pin a line, so a re-pin is a one-line diff.
    assert.equal(bytes.split('\n').filter((line) => line.includes('"sha256"')).length, 2);
  });
});

test('--write refuses to pin what is not there', () => {
  withTree(TREE, [WHOLE, LIST], ({ root }) => {
    rmSync(join(root, 'LICENCE'));
    const wrote = cli(root, '--write');
    assert.equal(wrote.status, 1);
    assert.match(wrote.stderr, /LICENCE.*gone/);
  });
});

// ------------------------------------------------------------------ this repo

const read = (path) => readFileSync(join(REPO, path), 'utf8');
const STOP_LIST = '## When the agent stops for the owner';

test('this repo matches its pins', () => {
  assert.deepEqual(
    checkPins(REPO),
    [],
    'A pinned file or section changed. Not meant: undo it. Meant, and named in the task: `pnpm brain protected --write`, and say so in the pull request.',
  );
});

test('the pins cover what only the owner changes', () => {
  const { pins } = readPins(REPO);
  const textOf = (path, start) => {
    const pin = pins.find((candidate) => candidate.path === path && (start === undefined ? candidate.section === undefined : candidate.section?.startsWith(start)));
    assert.ok(pin, `no pin for ${path}${start ? ` § ${start}` : ''}`);
    return pinned(REPO, pin).text;
  };

  const constraints = textOf('AGENTS.md', '**Hard constraints');
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C5']) assert.match(constraints, new RegExp(`^- \\*\\*${id} — `, 'm'), id);

  // The rules of the process, the never-weaken-a-test rule among them.
  const rules = textOf('AGENTS.md', '**Process (non-negotiable');
  assert.match(rules, /never delete or weaken a failing test to get green/);
  assert.match(rules, /Never commit or push directly to `main`/);
  assert.match(rules, /Never publish npm packages, deploy the Playground, push to `snugprotocol\/spec`, create\/edit a GitHub Release/);

  // And the file whole: it is loaded into every session, so a line beside the two blocks, or a
  // comment around one, has a rule's force and passes both of their pins.
  assert.ok(pins.some((pin) => pin.path === 'AGENTS.md' && pin.section === undefined), 'AGENTS.md, every byte');

  // The stop list: four items, and it says it is the only one.
  const stops = textOf('docs/engineering/PROCESS.md', STOP_LIST);
  assert.deepEqual(stops.match(/^\d+\. /gm), ['1. ', '2. ', '3. ', '4. ']);
  assert.match(stops, /^2\. A failing test that cannot be fixed without deleting or weakening it\.$/m);
  assert.match(stops, /This is the only stop list/);

  // The grader: what each number means, and the numbers every later change is held against.
  assert.match(textOf('brain/README.md', '## The scorecard'), /\| fix rounds \|/);
  assert.ok(pins.some((pin) => pin.path === 'brain/scorecard/baseline.json' && pin.section === undefined), 'the baseline, whole');

  const workflows = pins.find((pin) => pin.path === '.github/workflows');
  assert.ok(workflows && workflows.section === undefined, 'the workflows, the whole folder');
  assert.ok(statSync(join(REPO, '.github/workflows')).isDirectory());
});

const filesUnder = (path) => {
  if (!existsSync(path)) return [];
  return statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesUnder(join(path, name))) : [path];
};

const lineOf = ({ what, path, section }) => `${path}${section === undefined ? '' : ` § "${section}"`} (${what}): changed`;

test('each pin of this repo goes red when what it covers changes', () => {
  const { pins } = readPins(REPO);
  const root = mkdtempSync(join(tmpdir(), 'brain-protected-repo-'));
  try {
    for (const path of new Set([FILE, ...pins.map((pin) => pin.path)])) cpSync(join(REPO, path), join(root, path), { recursive: true });
    // Pinned as copied, so this test asks one thing only: does a change show.
    writeFileSync(join(root, FILE), format(repin(root, readPins(root))));
    assert.deepEqual(checkPins(root), []);
    for (const pin of pins) {
      const folder = statSync(join(root, pin.path)).isDirectory();
      const file = folder ? filesUnder(join(root, pin.path))[0] : join(root, pin.path);
      const before = readFileSync(file, 'utf8');
      // One word more, at the end of what the pin covers.
      const end = pin.section === undefined ? before.length : before.indexOf(pinned(root, pin).text) + pinned(root, pin).text.length;
      writeFileSync(file, `${before.slice(0, end)} x${before.slice(end)}`);
      assert.ok(checkPins(root).includes(lineOf(pin)), `no finding for ${lineOf(pin)}`);
      writeFileSync(file, before);
      assert.deepEqual(checkPins(root), []);
      if (folder) {
        writeFileSync(join(root, pin.path, 'one-more.yml'), 'on: push\n');
        assert.deepEqual(checkPins(root), [lineOf(pin)], 'a file added');
        rmSync(join(root, pin.path, 'one-more.yml'));
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** What a tool would load beside the root file, or in its place. Lower-cased: a case-blind disk loads `agents.md` all the same. */
const strayInstructions = (paths) => paths.filter((path) => path !== 'AGENTS.md' && /(?:^|\/)agents(?:\.override)?\.md$/.test(path.toLowerCase()));

test('the pinned AGENTS.md is the only instruction file of its name', () => {
  assert.deepEqual(strayInstructions(['AGENTS.md', 'docs/INDEX.md', 'brain/commands/adr.md', 'docs/agents-and-tools.md']), []);
  const strays = ['AGENTS.override.md', 'packages/runner/AGENTS.md', 'apps/server/agents.md', 'docs/AGENTS.override.md'];
  assert.deepEqual(strayInstructions(['AGENTS.md', ...strays]), strays);

  // Tracked, or about to be: everything git does not ignore.
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, listed.stderr);
  const paths = listed.stdout.split('\0').filter(Boolean);
  assert.ok(paths.includes('AGENTS.md'));
  assert.deepEqual(
    strayInstructions(paths),
    [],
    'A second instruction file: a tool loads it beside the pinned AGENTS.md, or instead of it. Move what it says into a docs/ page, or into AGENTS.md with a re-pin, and delete it.',
  );
});

test('brain/README.md says what the tripwire does not hold', () => {
  const notPinned = read('brain/README.md').split('\n').find((line) => line.startsWith('Not pinned'));
  assert.ok(notPinned, 'a paragraph that starts "Not pinned"');
  // The check's own code: an edit there can skip a pin, and no hash can guard its own reader.
  assert.match(notPinned, /scripts\/brain\/commands\/protected\.mjs/);
  assert.match(notPinned, /scorecard/);
});

// ------------------------------------------------------------------ the process page

const PROCESS = 'docs/engineering/PROCESS.md';

/** GitHub's anchor for a heading line. */
const anchorOf = (heading) =>
  heading
    .replace(/^#+ /, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');

test('the process page fits its budget, and the stop list keeps its heading', () => {
  const text = read(PROCESS);
  assert.ok(Buffer.byteLength(text) <= 8 * 1024, `${PROCESS} is ${Buffer.byteLength(text)} bytes, over 8192: say it shorter`);
  assert.equal(text.split('\n').filter((line) => line === STOP_LIST).length, 1);
});

test('every link to a heading of the process page finds one', () => {
  const anchors = new Set(read(PROCESS).split('\n').filter((line) => /^#+ /.test(line)).map(anchorOf));
  assert.ok(anchors.has('when-the-agent-stops-for-the-owner'));
  // Everything an agent is sent to; a task's own files and the ADRs are records of their day.
  const sources = ['AGENTS.md', 'README.md', 'CONTRIBUTING.md', 'brain', '.claude/skills', '.agents/skills', 'docs']
    .flatMap((path) => filesUnder(join(REPO, path)))
    .filter((file) => file.endsWith('.md') && !/docs\/tasks\/(?:active|done)\//.test(file));
  const missing = [];
  let links = 0;
  for (const file of sources) {
    for (const [, anchor] of readFileSync(file, 'utf8').matchAll(/PROCESS\.md#([\w-]+)/g)) {
      links += 1;
      if (!anchors.has(anchor)) missing.push(`${relative(REPO, file)} → #${anchor}`);
    }
    if (file === join(REPO, PROCESS)) {
      for (const [, anchor] of readFileSync(file, 'utf8').matchAll(/\]\(#([\w-]+)\)/g)) if (!anchors.has(anchor)) missing.push(`${PROCESS} → #${anchor}`);
    }
  }
  assert.ok(links >= 5, 'the playbooks, the template and AGENTS.md link to the stop list');
  assert.deepEqual(missing, []);
});

test('every relative link of the process page and of ADR-0084 resolves', () => {
  for (const page of [PROCESS, 'docs/decisions/0084-verification-from-evidence.md', 'brain/README.md']) {
    for (const [, target] of read(page).matchAll(/\]\((?!https?:|#)([^)#\s]+)(?:#[^)]*)?\)/g)) {
      assert.ok(existsSync(join(REPO, dirname(page), target)), `${page} → ${target}`);
    }
  }
});

// ------------------------------------------------------------------ the verification policy, where agents read it

// The efforts, weakest first, as `route` reads them.
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

test('the process page states the policy of ADR-0084', () => {
  const text = read(PROCESS);
  assert.match(text, /ADR-0084/);
  assert.match(text, /fresh verifier per slice/);
  assert.match(text, /does not rerun/);
  assert.match(text, /pnpm brain task check/);
  assert.match(text, /whole diff/);
  assert.match(text, /brain\/protected\.json/);
});

test('the fix rule reads the same in ADR-0084, the process page and the playbook', () => {
  for (const page of ['docs/decisions/0084-verification-from-evidence.md', PROCESS, 'brain/commands/run-slices.md']) {
    const text = read(page);
    assert.match(text, /builder's own session/, page);
    // A fresh fix agent is stronger than the last one: a tier up, and where that is the same model, an effort step.
    assert.match(text, /stronger than/, page);
    assert.match(text, /a tier up/, page);
    assert.match(text, /one effort step up/, page);
    // A red check is run again alone before it counts.
    assert.match(text, /\balone\b/, page);
  }
});

test('ADR-0084 is indexed, and the records it amends say so', () => {
  const index = read('docs/decisions/README.md');
  assert.match(index, /\[0084 — [^\]]+\]\(0084-verification-from-evidence\.md\)/);
  for (const amended of ['0079-context-budgets-enforced-by-the-gate.md', '0080-slice-loop.md', '0081-plan-and-run-in-separate-sessions.md']) {
    assert.match(read(`docs/decisions/${amended}`).split('\n').find((line) => line.startsWith('- **Status:**')), /amended by[^\n]*0084/, amended);
    assert.match(index.split('\n').find((line) => line.includes(`(${amended})`)), /0084/, `the index line of ${amended}`);
  }
});

test('ADR-0084 gives the counts of the evidence it rests on', () => {
  const adr = read('docs/decisions/0084-verification-from-evidence.md');
  // The per-bucket table of brain/scorecard/verifier-fails.md, which scorecard.test.mjs holds to the baseline.
  const rows = read('brain/scorecard/verifier-fails.md')
    .split('\n')
    .filter((line) => /^\| (?:High-tier code|other code|records) \| \d/.test(line));
  assert.equal(rows.length, 3);
  for (const row of rows) assert.ok(adr.includes(row), `ADR-0084 lacks the row: ${row}`);
});

test('the conductor is told the rules its agents run under', () => {
  const text = read('brain/commands/run-slices.md');
  const briefs = text.slice(text.indexOf('## Briefs'));
  assert.match(text, /PROCESS\.md#when-the-agent-stops-for-the-owner/);
  // No agent above the conductor, whatever a row or a retry says.
  assert.match(text, /no agent[^.]*above your own/i);
  assert.match(text, /never[^.]*to `main`/i);
  // The verifier probes; the conductor's one run of the checks is the record.
  assert.match(briefs, /\*\*Verify\*\*[^\n]*do not rerun/);
  assert.match(briefs, /\*\*Verify\*\*[^\n]*no test or hard constraint weakened/);
  // The fix: the builder's own session first, a fresh agent a tier up after that.
  assert.match(text, /builder's own session/);
  assert.match(text, /a tier up/);
  // Where a tier up is the same model again, an effort step, on the scale the routing table uses.
  assert.match(text, new RegExp(EFFORTS.map((effort) => `\`${effort}\``).join(', ')));
  assert.match(briefs, /\*\*Fix\*\*[^\n]*never weaken a test or a hard constraint/);
  assert.match(briefs, /\*\*Fix\*\*[^\n]*paths/);
});

test('a fresh fix agent is stronger than the last one, in every profile, tier and ceiling', () => {
  const table = JSON.parse(read('brain/routing.json'));
  for (const provider of Object.keys(table.profiles)) {
    const config = checkRouting({ ...table, providers: [provider] });
    const { models } = config.profiles[provider];
    const strength = ({ model, effort }) => models.indexOf(model) * EFFORTS.length + EFFORTS.indexOf(effort);
    // The playbook's rule: the build pick of the next tier; the same model again, or no tier
    // above: that model, one effort step up.
    const fresh = (tier, last, ceiling) => {
      const above = TIERS[TIERS.indexOf(tier) + 1];
      const pick = above === undefined ? last : route(config, { tier: above, role: 'build', ceiling });
      return pick.model === last.model ? { model: last.model, effort: EFFORTS[EFFORTS.indexOf(last.effort) + 1] } : pick;
    };
    for (const ceiling of models) {
      for (const tier of TIERS) {
        const build = route(config, { tier, role: 'build', ceiling });
        const first = fresh(tier, build, ceiling);
        const second = fresh(tier, first, ceiling);
        const said = `${provider}, ${tier} under ${ceiling}: ${[build, first, second].map(({ model, effort }) => `${model}/${effort}`).join(' → ')}`;
        assert.ok(EFFORTS.includes(first.effort) && EFFORTS.includes(second.effort), `no effort is left above the build's: ${said}`);
        assert.ok(strength(first) > strength(build) && strength(second) > strength(first), said);
      }
    }
  }
});
