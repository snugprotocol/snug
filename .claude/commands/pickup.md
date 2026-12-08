---
description: Resume a task (yours or a teammate's) from its task file
---

Resume task: $ARGUMENTS

The only stops are the stop list: [`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner). This command adds none.

1. Find the saved state from any checkout. First `docs/tasks/active/` in the current checkout (fuzzy-match; if ambiguous, pick the clearest match and say which); else a local branch matching `git branch --list "*TASK-*$ARGUMENTS*"`, with its worktree from `git worktree list` (create it with `git worktree add <path> <branch>` if missing) and the task file read from there. Read it fully — journal + recorded next step.
2. Work in the task branch's worktree (check it out if needed). `git log --oneline main..HEAD`, `git diff main...HEAD --stat`, run the tests of every package the task lists as touched (`docs/engineering/TDD.md` table).
3. State the current state, last session's work, next step, test status — AND anything in the diff the journal does NOT explain (flag as lost context; journal it before continuing). No confirmation is needed; stating it is not a stop.
4. Update **Owner** if taking over. If this session planned the task (ran `/start-task` for it), never start it here: print the start line for a fresh session (`cd <worktree>`, then `/run-slices <task-id>`) and end. Otherwise, if the Slices table has open slices, run `/run-slices <task-id>` (it moves `planned` to `in-progress`); otherwise continue test-first, journaling as you go.
