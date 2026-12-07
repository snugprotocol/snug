---
description: Resume a task (yours or a teammate's) from its task file
---

Resume task: $ARGUMENTS

The only stops are the stop list: [`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner). This command adds none.

1. Find the task file in `docs/tasks/active/` (fuzzy-match; if ambiguous, pick the clearest match and say which). Read it fully — journal + recorded next step.
2. Check out the task branch. `git log --oneline main..HEAD`, `git diff main...HEAD --stat`, run the tests of every package the task lists as touched (`docs/engineering/TDD.md` table).
3. State the current state, last session's work, next step, test status — AND anything in the diff the journal does NOT explain (flag as lost context; journal it before continuing). No confirmation is needed; stating it is not a stop.
4. Update **Owner** if taking over. If the Slices table has open slices, run `/run-slices <task-id>`; otherwise continue test-first, journaling as you go.
