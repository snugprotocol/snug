// Unit tests for the playbooks and `brain shims` (node:test, dependency-free; run by
// `pnpm run check-brain`): what a playbook may be, the shims made from it, and the two states
// this repo may be in, the hand-written commands or the generated shims, never both.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkPlaybooks, checkShims, readPlaybooks, shimsOf, writeShims } from './commands/shims.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const PLAYBOOKS = ['adr', 'close-session', 'handoff', 'learn', 'pickup', 'run-slices', 'start-task', 'sync-website'];
const CLAUDE = '.claude/skills/adr/SKILL.md';
const AGENTS = '.agents/skills/adr/SKILL.md';

const playbook = (description, body = 'Do it.') => `---\ndescription: ${description}\n---\n\n${body}\n`;

/** A folder with `files` in it, removed again when `run` returns. */
function withTree(files, run) {
  const root = mkdtempSync(join(tmpdir(), 'brain-shims-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    for (const [path, text] of Object.entries(files)) write(path, text);
    run({ root, write, read: (path) => readFileSync(join(root, path), 'utf8'), has: (path) => existsSync(join(root, path)) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const TWO = {
  'brain/commands/adr.md': playbook('Record a decision: what, and why'),
  'brain/commands/learn.md': playbook('Learn an area'),
};

// ------------------------------------------------------------------ the generator

test('a playbook gives one shim per tool folder: its name, its description, and where it is', () => {
  withTree(TWO, ({ root }) => {
    const shims = shimsOf(root);
    assert.deepEqual([...shims.keys()].sort(), [AGENTS, '.agents/skills/learn/SKILL.md', CLAUDE, '.claude/skills/learn/SKILL.md'].sort());
    const text = shims.get(CLAUDE);
    // Quoted: the colon in it would end the field otherwise.
    assert.match(text, /^---\nname: adr\ndescription: "Record a decision: what, and why"\n---\n/);
    assert.match(text, /brain\/commands\/adr\.md/);
    assert.doesNotMatch(text, /Do it\./, 'the text of a playbook is in one place');
    assert.equal(shims.get(AGENTS), text);
  });
});

test('--write makes every shim, keeps skills that are not shims, and removes a shim whose playbook is gone', () => {
  withTree({ ...TWO, '.claude/skills/own/SKILL.md': '---\nname: own\n---\nHand-written.\n' }, ({ root, read, has }) => {
    writeShims(root);
    assert.deepEqual(checkShims(root), []);
    assert.equal(read(CLAUDE), shimsOf(root).get(CLAUDE));

    rmSync(join(root, 'brain/commands/adr.md'));
    assert.deepEqual(checkShims(root).map((line) => line.split(' ')[0]).sort(), [AGENTS, CLAUDE].sort());
    writeShims(root);
    assert.deepEqual(checkShims(root), []);
    assert.ok(!has('.claude/skills/adr') && !has('.agents/skills/adr'));
    assert.ok(has('.claude/skills/own/SKILL.md') && has('.claude/skills/learn/SKILL.md'));
  });
});

test('--write does not take the place of a hand-written skill, and writes nothing then', () => {
  withTree({ ...TWO, [CLAUDE]: 'mine\n' }, ({ root, read, has }) => {
    assert.throws(() => writeShims(root), /\.claude\/skills\/adr\/SKILL\.md/);
    assert.equal(read(CLAUDE), 'mine\n');
    assert.ok(!has(AGENTS));
  });
});

// ------------------------------------------------------------------ the two states

test('state one: the hand-written commands and no shim', () => {
  withTree({ ...TWO, '.claude/commands/adr.md': 'old\n' }, ({ root, write }) => {
    assert.deepEqual(checkShims(root), []);
    write(CLAUDE, shimsOf(root).get(CLAUDE));
    const [violation, ...others] = checkShims(root);
    assert.match(violation, /\.claude\/skills\/adr\/SKILL\.md.*\.claude\/commands/);
    assert.deepEqual(others, []);
    rmSync(join(root, 'brain/commands/adr.md'));
    assert.equal(checkShims(root).length, 1, 'a shim left behind by its playbook is one too');
  });
});

test('state two: every shim as generated, and no hand-written command', () => {
  withTree(TWO, ({ root, write }) => {
    assert.equal(checkShims(root).length, 4, 'no commands and no shims is neither state');
    writeShims(root);
    assert.deepEqual(checkShims(root), []);
    write(CLAUDE, `${shimsOf(root).get(CLAUDE)}edited by hand\n`);
    assert.match(checkShims(root).join('\n'), /^\.claude\/skills\/adr\/SKILL\.md .*brain shims --write$/);
    writeShims(root);
    write('brain/commands/learn.md', playbook('Another description'));
    assert.equal(checkShims(root).length, 2, 'a changed playbook makes its shims stale');
    writeShims(root);
    rmSync(join(root, AGENTS));
    assert.match(checkShims(root).join('\n'), /^\.agents\/skills\/adr\/SKILL\.md/);
    writeShims(root);
    write('.claude/commands/adr.md', 'back again\n');
    assert.equal(checkShims(root).length, 4);
  });
});

test('an empty .claude/commands folder, which git does not keep, counts as absent', () => {
  withTree(TWO, ({ root }) => {
    writeShims(root);
    mkdirSync(join(root, '.claude/commands'));
    assert.deepEqual(checkShims(root), []);
  });
});

test('this repo is in one of the two states', () => {
  assert.deepEqual(checkShims(REPO), []);
});

// ------------------------------------------------------------------ what a playbook may be

test('a playbook has a description and no other setting, a plain name, and a size', () => {
  const problems = (path, text) => {
    let found;
    withTree({ [path]: text }, ({ root }) => (found = checkPlaybooks(root)));
    return found.join('\n');
  };
  assert.equal(problems('brain/commands/adr.md', playbook('Fine')), '');
  assert.match(problems('brain/commands/adr.md', '---\ndescription: Fine\nmodel: some-model\n---\n\nDo it.\n'), /model/);
  assert.match(problems('brain/commands/adr.md', 'Do it.\n'), /description/);
  assert.match(problems('brain/commands/adr.md', '---\ndescription:\n---\n\nDo it.\n'), /description/);
  assert.match(problems('brain/commands/Bad_Name.md', playbook('Fine')), /name/);
  assert.match(problems('brain/commands/adr.txt', playbook('Fine')), /adr\.txt/);
  // At the limit and one byte over it; the conductor's is the only larger one.
  const sized = (bytes) => playbook('Fine', 'x'.repeat(bytes - playbook('Fine', '').length));
  assert.equal(problems('brain/commands/adr.md', sized(4096)), '');
  assert.match(problems('brain/commands/adr.md', sized(4097)), /4097.*4096/);
  assert.equal(problems('brain/commands/run-slices.md', sized(6144)), '');
  assert.match(problems('brain/commands/run-slices.md', sized(6145)), /6145.*6144/);
});

test('the workflows of this repo are eight playbooks, each in order', () => {
  assert.deepEqual(checkPlaybooks(REPO), []);
  assert.deepEqual(readPlaybooks(REPO).map(({ name }) => name), PLAYBOOKS);
});

const textOf = (name) => readFileSync(join(REPO, 'brain/commands', `${name}.md`), 'utf8');

test('no playbook does the bookkeeping by hand, or is written for one tool', () => {
  for (const name of PLAYBOOKS) {
    assert.doesNotMatch(textOf(name), /\b(?:sed|awk)\b/, name);
    assert.doesNotMatch(textOf(name), /\b(?:claude|codex|gemini|cursor|SendMessage)\b|\$ARGUMENTS/i, name);
  }
});

test('what a playbook names is there: commands, their options, scripts, files', () => {
  const scripts = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).scripts;
  for (const name of PLAYBOOKS) {
    for (const [, span] of textOf(name).replace(/\s*\n\s*(?:> ?)?/g, ' ').matchAll(/`([^`]+)`/g)) {
      const [, command, rest] = /^pnpm brain ([a-z]+)(.*)$/.exec(span) ?? [];
      if (command) {
        const file = join(HERE, 'commands', `${command}.mjs`);
        assert.ok(existsSync(file), `${name}: ${span}`);
        for (const [option] of rest.matchAll(/--[a-z]+/g)) assert.ok(readFileSync(file, 'utf8').includes(option), `${name}: ${option} in \`${span}\``);
      }
      const script = /^pnpm run ([\w:-]+)/.exec(span)?.[1];
      if (script) assert.ok(script in scripts, `${name}: ${span}`);
      if (/^(?:docs|brain|scripts|apps|packages)\/[\w./-]+$/.test(span)) assert.ok(existsSync(join(REPO, span)), `${name}: ${span}`);
    }
  }
});

test('the two playbooks that start work print what the doctor finds', () => {
  for (const name of ['start-task', 'run-slices']) assert.match(textOf(name), /`pnpm brain doctor`/, name);
});

test('the ticket is mirrored where the status changes, and only where there is a tool for it', () => {
  for (const name of ['start-task', 'run-slices', 'close-session']) {
    assert.match(textOf(name), /\bif [^.]*Linear tool/i, name);
  }
  assert.match(textOf('start-task'), /no ticket id/i);
});

// ------------------------------------------------------------------ the command

test('pnpm brain shims checks, --write writes; both say what they found', () => {
  withTree(TWO, ({ root, write }) => {
    const shims = (...args) => spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'shims', '--root', root, ...args], { encoding: 'utf8' });
    const before = shims();
    assert.equal(before.status, 1);
    assert.match(before.stdout + before.stderr, /\.agents\/skills\/adr\/SKILL\.md/);
    assert.equal(shims('--write').status, 0);
    assert.equal(shims().status, 0);
    write('.claude/commands/adr.md', 'old\n');
    const both = shims('--write');
    assert.equal(both.status, 0);
    assert.match(both.stdout, /git rm -r \.claude\/commands/);
    assert.equal(shims().status, 1);
    write('brain/commands/adr.md', 'no front matter\n');
    assert.equal(shims('--write').status, 1, 'nothing is made from a playbook that is not in order');
    assert.equal(shims('--no-such-option').status, 1);
  });
});
