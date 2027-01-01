---
title: Conducting /run-slices on a task folder with three rows ready at once (TASK-20261231-hardening)
author: Jeetu
date: 2027-01-01
branch: fix/TASK-20261231-hardening
---

## Decided
- `pnpm brain task ready <id>` already answers which rows can run side by side and prints each row's paths, so the conductor needs no one-liner over the Plan text for a task that is a folder (`task.md` + `slices.json`).
- The ceiling name for a Fable conductor is `fable`: `pnpm brain route --tier deep --role build --ceiling fable` gave opus/high, and `--tier critical` gave fable/high (2026-12-31).
- For parallel rows, do `task set <k> --status in-progress`, commit, then `git worktree add -b <branch>-s<k> <worktree>-s<k> HEAD`, one row at a time. Each slice's base is then its own in-progress commit, and `git diff <base>..<sha>` holds no other row's table write.
- The plan-review test for a task folder: a bullet under `## Decisions & surprises` in `task.md` that starts `- **Plan review (`. The Risk tier line and the S3 plan line also contain the words "plan review".
- `pnpm install --frozen-lockfile` in three fresh slice worktrees at once passed, all three exit 0.

## Tried and ruled out
- `pnpm brain task --help`: it is an unknown subcommand and exits 1. The subcommands are new, rows, ready, set, check, close, retire.
- `pnpm brain route` with no `--tier`: exits with `unknown tier "undefined"`; the tiers are mechanical, routine, deep, critical.

## Watch out
- An agent started from the conductor's session begins in the main checkout, which is on `main`, and its shell returns there after each call. Put the `cd <slice worktree> &&` rule and a `git branch --show-current` check before commits in the brief itself.
- `pnpm brain doctor` reports user-level commands in `~/.claude/commands` that have a playbook's name (adr, close-session, handoff, learn, pickup, start-task). They are outside the repo: report them and follow the repo playbook, do not remove them.
- The slice worktrees are cut before a learning saved mid-run is committed, so the learning reaches a slice only at the fold.
