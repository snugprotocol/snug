---
description: Package current task state so a teammate (or future you) can take over
---

Hand off the current task. $ARGUMENTS

A handoff is a record, not a stop; the only stops are the stop list: [`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner).

1. Append a `handoff` journal entry to the task file, written for a **cold reader**: done; half-done at file-level detail; test status per package; the **single next step**; watch-outs.
2. Verify `git status` clean on the task branch; journal anything uncommittable and why.
3. Commit the task-file update (task-id-prefixed).
4. Print a 5-line summary: task id, branch, state (Slices rows done/open), next step (the next ready row), watch-outs. Resume with `/pickup <task-id>`.
