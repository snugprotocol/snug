// doctor.mjs — `pnpm brain doctor`: what in the user's own tool folders gets in the way of this
// repo's playbooks. A command or a skill there with the name of a playbook may run in its
// place, and nothing in the session says so.
//
// It reports and never changes anything: those files are outside the repo, so they are their
// owner's. It ends with 0 whatever it finds; a finding is no reason to stop.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { readPlaybooks } from './shims.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const summary = 'user-level commands and skills that take the place of a playbook, and the fix';

/** The user-level folders the tools read. What each does was measured or is in the tool's docs. */
const places = ({ home, env }) => {
  const claude = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  return [
    // Measured on Claude Code 2.1.358.
    { dir: join(claude, 'commands'), kind: 'command', effect: 'runs instead of .claude/commands/ in every checkout that still has it; a repo skill wins over it' },
    { dir: join(claude, 'skills'), kind: 'skill', effect: 'runs instead of the repo\'s skill' },
    { dir: join(home, '.agents', 'skills'), kind: 'skill', effect: 'is offered beside the repo\'s by Codex, both under one name' },
  ];
};

const entriesOf = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** The names a skill answers to: its folder's, and the one its front matter gives. */
function skillNames(dir, folder) {
  const file = join(dir, folder, 'SKILL.md');
  if (!existsSync(file)) return [];
  const matter = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
  return [folder, /^name: *["']?([^"'\n]+?)["']? *$/m.exec(matter)?.[1]];
}

/** Every user-level command or skill named like one of `names`: [{ name, path, kind, effect }]. */
export function findShadows({ names, home, env }) {
  return places({ home, env }).flatMap(({ dir, kind, effect }) =>
    entriesOf(dir).flatMap((entry) => {
      const answersTo = kind === 'skill' ? skillNames(dir, entry) : [/^(.+)\.md$/.exec(entry)?.[1]];
      const name = names.find((candidate) => answersTo.includes(candidate));
      return name === undefined ? [] : [{ name, path: join(dir, entry), kind, effect }];
    }),
  );
}

export function run(args) {
  parseArgs({ args, options: {} });
  const home = homedir();
  const shadows = findShadows({ names: readPlaybooks(REPO).map(({ name }) => name), home, env: process.env });
  if (shadows.length === 0) {
    console.log('no user-level command or skill has the name of a playbook');
    return;
  }
  const show = (path) => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);
  console.log('User-level files with the name of a playbook. The playbook is the one to follow.');
  for (const effect of new Set(shadows.map((shadow) => shadow.effect))) {
    const group = shadows.filter((shadow) => shadow.effect === effect);
    const [{ kind, path }] = group;
    console.log(`\n${show(dirname(path))}: a ${kind} there ${effect}`);
    for (const { name, path: file } of group) console.log(`  ${basename(file)}  has the name of brain/commands/${name}.md`);
    const files = group.map(({ path: file }) => (/\s/.test(file) ? `"${file}"` : show(file)));
    console.log(`  fix: rm ${kind === 'skill' ? '-r ' : ''}${files.join(' ')}`);
  }
  console.log('\nThey are outside the repo: to remove them is for their owner to do, or to ask for.');
}
