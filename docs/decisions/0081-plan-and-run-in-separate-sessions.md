# 0081 — Planning a task ends the session; the run starts only from saved state in a fresh one

- **Status:** accepted (amended by [0084](0084-verification-from-evidence.md), 2026-12-31 — the commands are playbooks in `brain/commands/`; saved state is the task folder)
- **Date:** 2026-12-07
- **Task:** TASK-20261207-plan-then-fresh-session
- **Amends:** [0080](0080-slice-loop.md) (a planned task no longer runs at once in the planning session)

## Context
ADR-0080 had `/start-task` print the plan and run `/run-slices` in the same session, so planning flowed straight into a run to merge. The owner does not want that. Owner's words, 2026-12-07 (verbatim): "if a new task is being planned then I don't want it kick start immediately in the same session. rather save all the state and let me start the task in a fresh new session. the task should start and finish only when started from an existing ticket or an already saved state".

## Decision
1. **Planning ends the session.** `/start-task` commits the plan and the Slices table on the task branch, sets Status `planned`, pushes the branch, prints the plan (at most 15 lines) and the start line (`cd <worktree>`, then `/run-slices <id>`), and ends. It never runs `/run-slices` or any slice. Saved state is the task file committed on its branch, the branch pushed (a feature branch, never `main`), the worktree left in place and the start line journaled.
2. **The run starts only from saved state in a fresh session**, with `/run-slices <id>` or `/pickup <id>`. Neither starts a task in the session that planned it; each says so and prints the start line. They find saved state from any checkout: the current `docs/tasks/active/` first, else a local branch matching `*TASK-*<arg>*` and its worktree (created if missing).
3. **`planned` is a Status.** It means the plan is committed and the run has not started. `/run-slices` sets it to `in-progress` when the run begins. This refines ADR-0080's "in progress once the plan is committed", which assumed an immediate start.
4. **No stop is added.** No approval is awaited and printing the plan is not a stop: the owner chooses when to start. The stop list in PROCESS.md is unchanged, and the slice loop's mechanics after the start are unchanged (ADR-0080 decisions 1 to 7 stand).
5. **A rule, not a mechanism.** No command can see a session boundary or run `/clear`. The rule is that `/start-task` never invokes `/run-slices`, and a session that planned a task does not run it.

## Alternatives considered
- **Keep ADR-0080's immediate start.** Rejected: it is what the owner asked to remove; they want to pick the moment the run begins.
- **Ask for approval before starting the run.** Rejected: it adds a stop that is not on the list; starting a fresh session is the owner's signal.
- **Detect the planning session and block the run mechanically.** Rejected: sessions are not visible to commands; a written rule is enough and costs nothing.
- **Leave Status `in-progress` at the plan commit.** Rejected: it would claim work had started when nothing was implemented.

## Consequences
- A task costs one extra owner action, starting a fresh session, between the plan and the run. In return, the plan is on disk and pushed, and the run starts from the same state a crash or a `/clear` would leave.
- Any other agent or checkout can resume a task by its id, since the lookup falls back to branches and worktrees.
- The planning session's context is not carried into the run, so the task file must hold everything the run needs. A thin plan now fails visibly in the fresh session.
