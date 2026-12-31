---
description: Save a task's state so that a teammate, or you later, can take over cold
---

Argument: the task, if it is not the one in hand. A handoff is a record, not a stop.

1. Write it for a reader who knows nothing of this session. In the record of the slice in hand, `s<k>.md`: what is done, what is half done and in which files, the test status of each package touched, the **one next step**, what to watch out for. A slice that is half done gets this under a heading `## Handoff`, not as an entry: an entry says it is delivered. What concerns other slices goes under Decisions in `task.md`.
2. Bring the table and the status up to date (`pnpm brain task set <id> …`), and run `pnpm run check-context-budget`.
3. Commit everything on the task branch, by file name, as `<id>: handoff`. If something cannot be committed, say in the record what and why. `git status` is then clean.
4. Print five lines: task, branch and worktree, slices done and open, next step, watch-outs; and that pickup with the id resumes it.
