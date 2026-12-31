// Unit tests for `brain doctor` (node:test, dependency-free; run by `pnpm run check-brain`).
// Each test makes a home folder of its own; the real one is never read.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { findShadows } from './commands/doctor.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

function withHome(files, run) {
  const home = mkdtempSync(join(tmpdir(), 'brain-doctor-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(home, path)), { recursive: true });
      writeFileSync(join(home, path), text);
    }
    run(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const NAMES = ['adr', 'start-task'];
const found = (home, env = {}) => findShadows({ names: NAMES, home, env }).map(({ name, path }) => `${name} ${path.slice(home.length + 1)}`);

test('a user-level command with the name of a playbook is found; any other is left out', () => {
  withHome({ '.claude/commands/start-task.md': 'stale', '.claude/commands/other.md': 'mine', '.claude/commands/adr.txt': 'no command' }, (home) => {
    assert.deepEqual(found(home), ['start-task .claude/commands/start-task.md']);
  });
});

test('so is a user-level skill, by its folder or by the name it gives itself', () => {
  withHome(
    {
      '.claude/skills/adr/SKILL.md': '---\ndescription: x\n---\n',
      '.claude/skills/mine/SKILL.md': '---\nname: "start-task"\ndescription: x\n---\n',
      '.claude/skills/other/SKILL.md': '---\ndescription: x\n---\nname: adr\n',
      '.claude/skills/start-task/notes.md': 'no skill without a SKILL.md',
      '.agents/skills/adr/SKILL.md': '---\nname: adr\n---\n',
    },
    (home) => {
      assert.deepEqual(found(home), ['adr .claude/skills/adr', 'start-task .claude/skills/mine', 'adr .agents/skills/adr']);
    },
  );
});

test('a tool folder moved by its own variable is read where it is', () => {
  withHome({ 'elsewhere/commands/adr.md': 'stale', '.claude/commands/start-task.md': 'not read then' }, (home) => {
    assert.deepEqual(found(home, { CLAUDE_CONFIG_DIR: join(home, 'elsewhere') }), ['adr elsewhere/commands/adr.md']);
  });
});

test('a home without any tool folder has nothing to report', () => {
  withHome({}, (home) => assert.deepEqual(found(home), []));
});

const { CLAUDE_CONFIG_DIR, ...ENV } = process.env;
const doctor = (home, ...args) => spawnSync(process.execPath, [join(HERE, 'cli.mjs'), 'doctor', ...args], { encoding: 'utf8', env: { ...ENV, HOME: home } });

test('the command names each file, what it does and the fix, changes nothing, and stops nobody', () => {
  withHome({ '.claude/commands/start-task.md': 'stale', '.claude/skills/adr/SKILL.md': 'x' }, (home) => {
    const { status, stdout } = doctor(home);
    assert.equal(status, 0);
    assert.match(stdout, /start-task\.md/);
    assert.match(stdout, /brain\/commands\/start-task\.md/);
    assert.match(stdout, /rm ~\/\.claude\/commands\/start-task\.md/);
    assert.match(stdout, /rm -r ~\/\.claude\/skills\/adr/);
    assert.equal(readFileSync(join(home, '.claude/commands/start-task.md'), 'utf8'), 'stale');
    assert.deepEqual(readdirSync(join(home, '.claude/skills/adr')), ['SKILL.md']);
  });
});

test('with nothing in the way the command says so in one line', () => {
  withHome({}, (home) => {
    const { status, stdout } = doctor(home);
    assert.equal(status, 0);
    assert.equal(stdout.trim().split('\n').length, 1);
    assert.equal(doctor(home, '--fix').status, 1, 'there is no option that changes anything');
  });
});
