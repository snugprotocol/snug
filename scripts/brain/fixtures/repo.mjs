// repo.mjs — builds a throwaway git repository for the brain's tests: real commits, real
// squash merges, real pull-request refs, dates chosen by the test.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  // The developer's own settings (signing, hooks, default branch) must not reach the fixture.
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};

// Set when the tests run from a git hook; they would point every command below at the real repo.
const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...ENV } = process.env;

/** A repository on branch `main`, removed again when `run` returns. */
export function withRepo(run) {
  const root = mkdtempSync(join(tmpdir(), 'brain-repo-'));

  const git = (args, date = '2026-01-01T00:00:00Z') =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...ENV, ...IDENTITY, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    }).trim();

  /** Commit `files` ({ path: text, or null to delete }) and return the sha. */
  const commit = (subject, files, date) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) {
        git(['rm', '-q', '--', path]);
        continue;
      }
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
      git(['add', '--', path]);
    }
    git(['commit', '-q', '--allow-empty', '-m', subject], date);
    return git(['rev-parse', 'HEAD']);
  };

  /** Squash `branch` into main as pull request `number`, keeping its head as GitHub does. */
  const squash = (branch, number, subject, date) => {
    git(['update-ref', `refs/remotes/pr/${number}`, branch]);
    git(['checkout', '-q', 'main']);
    git(['merge', '-q', '--squash', branch]);
    git(['commit', '-q', '--allow-empty', '-m', `${subject} (#${number})`], date);
    return git(['rev-parse', 'HEAD']);
  };

  try {
    git(['init', '-q', '-b', 'main']);
    return run({ root, git, commit, squash });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
