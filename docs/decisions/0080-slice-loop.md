# 0080 — A planned task runs to merge in a slice loop; the agent stops only for the owner's list

- **Status:** accepted (amended by 0081; amended by [0084](0084-verification-from-evidence.md), 2026-12-31 — a row carries a tier that code routes; a task is a folder; who verifies what; the mechanics live in `brain/commands/`)
- **Date:** 2026-12-07
- **Task:** TASK-20261207-slice-loop
- **Amends:** [0001](0001-adopt-agentic-engineering-process.md) (the process: verification and the merge are no longer a human beat), [0041](0041-local-merge-gate.md) (§2's per-merge leg selection "under direct human control")

## Context
The owner wants a planned task to run to merge without them. Until now the process stopped for plan approval at Gate 2, for confirmations in `/start-task` and `/pickup`, for a human second review at Gate 5, and for the leg selection before the merge in `/close-session`. A long task also outgrows one context. `/clear` cannot be scripted, but a fresh agent that starts from the task file and git does what `/pickup` does after a `/clear`: everything it needs is on disk.

## Decision
1. **Slices in a loop.** A plan ends in a `## Slices` table: one reviewable increment per row, with its own targeted tests, the rows it runs **After**, and a **Model** and **Effort**. The last row is always the close-out (full suite, AI review fixed, task file retired, PR opened). `/run-slices` runs the table; each slice goes to **one fresh agent** that manages its own context and replies with one line.
2. **Model and effort per slice, chosen at plan time**: the cheapest model that does the slice well. **The ceiling** is the conductor's own model: no agent, retry or sub-agent runs above it. **Fallback**: when a model is out of credits or unavailable, the ceiling drops one rank, the open rows are rewritten and the downgrade is journaled, without asking.
3. **In sequence or in parallel.** Ready rows whose planned paths are disjoint run in parallel, each in its own worktree on a sub-branch `<branch>-s<k>`, and write to a side file `<stem>.s<k>.md` instead of the task file. The conductor merges the sub-branch and folds the side file.
4. **The conductor stays thin.** It works only from saved state: the task file's header, Slices table and Owner questions, `git log --oneline` and exit codes. It chooses what runs next, verifies on disk (plus a fresh AI verifier at Medium and High), merges parallel work, and relays questions between the owner and the agents in one batch.
5. **One stop list.** The agent stops only for the four items in [PROCESS.md — When the agent stops for the owner](../engineering/PROCESS.md#when-the-agent-stops-for-the-owner). Every command, template and root AI file points there and carries no stop of its own. Any other open point is decided by the nearest faithful reading of the spec and recorded as a deviation.
6. **The agent merges its own PR** after an AI review of the diff and the task file (findings fixed), once CI (`workspace` + `desktop-shell (macos-latest)`, ADR-0058) and the gates are green. With no CI, it runs the full suite on the PR's head and journals the result. It never pushes to `main`. The `gate:local` legs are picked from the diff, not by the owner.
7. **High tier keeps its second plan review** as a fresh-context AI review recorded in the journal, not as an owner stop.

The mechanics, the briefs and the repo mapping (ticket = the task file's Status line; retirement per ADR-0027) are in `.claude/commands/run-slices.md` (since ADR-0084: [`brain/commands/run-slices.md`](../../brain/commands/run-slices.md)).

## Alternatives considered
- **Keep owner approval of the plan and the merge.** Rejected: it is the wait the owner asked to remove, and it adds little that a fresh-context AI review and a required CI do not.
- **One long agent per task, with compaction.** Rejected: context degrades over a long task, and a compacted summary is less reliable than state saved on disk.
- **The conductor carries context between agents.** Rejected: it grows the conductor's context and hides state that must be on disk to survive a compaction or a crash.
- **A fixed model for every slice.** Rejected: it is too costly for mechanical slices and too weak for architecture-setting ones.

## Consequences
- The owner gives up approving the plan before implementation, the human second review, the leg choice and the merge click. They keep the ability to redirect the printed plan, and git keeps the history of every slice, verifier and fix.
- The owner is still needed for the four items of the stop list, and only for those. Releases and deploys (npm publish, website and relay deploys, a spec-repo push, a GitHub Release) stay explicit asks as instances of items 1 and 3. A deploy is never part of the loop.
- Merge safety now rests on required CI, the AI review and the per-slice verifier. A weak test suite lets a bad change merge without a human noticing.
- Outside contributors' PRs keep a maintainer review. This decision covers agent work driven by the maintainer.
