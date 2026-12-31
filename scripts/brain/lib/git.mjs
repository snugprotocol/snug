// git.mjs — the few git reads the brain's commands share. Arguments go to git as an array,
// never through a shell.

import { execFileSync } from 'node:child_process';

const MAX_OUTPUT = 256 * 1024 * 1024;

/** Run git in `repo` and return its stdout. Throws with git's own first line on failure. */
export function git(repo, args, { input } = {}) {
  try {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8', input, maxBuffer: MAX_OUTPUT, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (error) {
    const said = String(error.stderr ?? '').trim().split('\n')[0];
    throw new Error(`git ${args[0]} failed: ${said || error.message}`);
  }
}

export const lines = (text) => text.split('\n').filter((line) => line !== '');

/** The commit `ref` names, or undefined when it names none. */
export function resolveCommit(repo, ref) {
  try {
    return git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).trim();
  } catch {
    return undefined;
  }
}

/** Files under `paths` in a commit or tree: [{ path, bytes }], in path order. */
export function listFiles(repo, treeish, paths = []) {
  return lines(git(repo, ['ls-tree', '-r', '-l', '--full-tree', treeish, '--', ...paths])).map((line) => {
    const [meta, path] = line.split('\t');
    return { path, bytes: Number(meta.trim().split(/ +/)[3]) };
  });
}

/** For each `<commit>:<path>` spec: { type, oid, bytes }, or undefined where nothing is there. */
export function statObjects(repo, specs) {
  if (specs.length === 0) return [];
  const out = lines(git(repo, ['cat-file', '--batch-check'], { input: `${specs.join('\n')}\n` }));
  return out.map((line) => {
    if (line.endsWith(' missing')) return undefined;
    const [oid, type, bytes] = line.split(' ');
    return { oid, type, bytes: Number(bytes) };
  });
}
