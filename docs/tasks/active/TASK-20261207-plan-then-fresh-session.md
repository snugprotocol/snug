# TASK-20261207-plan-then-fresh-session: Plan in one session, run from saved state in a fresh one

- **Status**: in-progress
- **Owner**: jeetu (planned by Claude Code, Opus 5.5)
- **Risk tier**: medium — by the table Low (docs and `.claude/commands/` only), run as medium like TASK-20261207-slice-loop because it changes when work starts: every slice gets a fresh AI verifier
- **Branch**: `feat/TASK-20261207-plan-then-fresh-session` (worktree `/Users/jeetu/SnugProtocol/snug-plan-fresh`)
- **Packages touched**: none (docs, `.claude/commands/`)
- **Spec impact**: none
- **Related**: ADR-0080 (amended), PR #225 (TASK-20261207-slice-loop); new ADR-0081

## Spec (what & why)

ADR-0080 made `/start-task` print the plan and run `/run-slices` at once, in the same session. The owner does not want that. Planning ends the session with all state saved; the task starts, and runs to merge, only when the owner starts it from an existing ticket or saved state in a fresh session (`/pickup <id>` or `/run-slices <id>`). No approval is awaited and printing the plan is still not a stop: the owner simply chooses when to start the run.

Owner's words, 2026-12-07 (verbatim): "if a new task is being planned then I don't want it kick start immediately in the same session. rather save all the state and let me start the task in a fresh new session. the task should start and finish only when started from an existing ticket or an already saved state"

**Acceptance criteria** (docs task: each checked by a grep or a gate, named in the close-out journal):
1. `/start-task` ends after saving state: plan + Slices table committed on the task branch, Status `planned`, branch pushed, the plan printed in ≤ 15 lines followed by the exact fresh-session start line (`cd <worktree>`, then `/run-slices <id>`). It never runs `/run-slices` or any slice. No owner stop is added.
2. `/run-slices` and `/pickup` never start a task in the session that planned it; they say so and print the start line instead.
3. `/run-slices` and `/pickup` find saved state from any checkout: the current `docs/tasks/active/` first, else a local branch matching `*TASK-*<arg>*` and its worktree (`git worktree list`), creating the worktree if missing.
4. `docs/tasks/TEMPLATE.md` Status values gain `planned` (plan committed, not started); `/run-slices` setup moves it to `in-progress` when the run starts.
5. `docs/engineering/PROCESS.md` (Gate 2 and `## The slice loop`) and `docs/engineering/PROMPT_TEMPLATES.md` (the manual start prompt) state the two-session rule.
6. ADR-0081 records the rule and amends ADR-0080; ADR-0080's status line and index line say so (ADR-0027 rule).
7. `pnpm run check-context-budget` green; CI `workspace` + `desktop-shell (macos-latest)` green on the PR.

**Out of scope**: the stop list itself (unchanged); the slice loop's mechanics after start; any code or CI config.

## Plan

- **S1** `.claude/commands/start-task.md` — steps 5–7: commit, set Status `planned`, `git push -u origin <branch>`, print the plan (≤ 15 lines) and the start line, then END: "Do not run `/run-slices`; the owner starts the run in a fresh session." Frontmatter description updated. `.claude/commands/run-slices.md` — Set up step 1: find the task file per AC3; new rule near the top: never start in the session that planned the task (print the start line and end); step 5 already moves Status to `in-progress` — make it name `planned` → `in-progress`. `.claude/commands/pickup.md` — step 1 per AC3; step 4: if this session planned the task, print the start line and end. `docs/tasks/TEMPLATE.md` — Status line per AC4.
- **S2** `docs/engineering/PROCESS.md` — Gate 2 and `## The slice loop`: planning session ends with state saved; the run starts only from saved state in a fresh session (`/pickup` or `/run-slices`). `docs/engineering/PROMPT_TEMPLATES.md` — the manual start prompt ends after committing and pushing the plan; the conductor prompt is for a fresh session.
- **S3** `docs/decisions/0081-plan-and-run-in-separate-sessions.md` + `docs/decisions/README.md` index line + ADR-0080 status line and index annotation ("amended by 0081").
- **S4** Close-out.

Checks per slice: `node scripts/check-context-budget.mjs` exit 0 plus the slice's AC greps. Close-out: `pnpm test` at root (Node 22), AI review, the AC greps, then the usual retirement (Decision D2 of TASK-20261207-slice-loop: done row + journal, then INDEX line + `git rm` of this file).

## Slices

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | start-task ends after saving state; run-slices/pickup find saved state on branches and never start in the planning session; TEMPLATE `planned` | — | sonnet | medium | in-progress | |
| 2 | PROCESS.md Gate 2 + slice loop section; PROMPT_TEMPLATES start prompt — the two-session rule | — | sonnet | low | in-progress | |
| 3 | ADR-0081 (amends 0080) + index + 0080 status line | 1, 2 | sonnet | medium | open | |
| 4 | CLOSE-OUT: full suite, AI review fixed, AC greps, row done, task retired (INDEX line + delete), next-steps, journal, push, PR | 3 | sonnet | medium | open | |

Slices 1 and 2 touch disjoint paths and run in parallel.

## Owner questions

None: the owner's words settle intent; other choices are under Decisions.

## Decisions & surprises

- **D1 `planned`, not `in-progress`, at plan commit.** This refines the earlier rule "ticket In Progress when the plan is committed" (that rule assumed the run started at once). `planned` = saved, not started; `/run-slices` sets `in-progress` when the run begins. Reversible by one word.
- **D2 "Save all state"** = the task file committed on its branch, the branch pushed to origin (a feature branch, never `main`), the worktree left in place, and the start line printed and journaled.
- **D3 Session boundary is a rule, not a mechanism.** No command can see session boundaries or run `/clear`; the rule is that `/start-task` never invokes `/run-slices`, and a session that ran `/start-task` for a task does not run it. Nothing in the task file marks the session.
- **D4 This task follows its own rule:** planned in the session that merged PR #225, saved, and started by the owner in a fresh session.
- **D5 Model ceiling** is the fresh session's conductor model; every row is sonnet, so it holds under any conductor except haiku (cap and record if so).

## Session journal (append-only, newest last)

### 2026-12-07 — planner (Opus 5.5) — plan saved, not started
- Done: spec from the owner's words; plan; Slices table; Decisions; branch `feat/TASK-20261207-plan-then-fresh-session` off `main` @ `f79f531`, worktree `/Users/jeetu/SnugProtocol/snug-plan-fresh`; committed and pushed.
- State: nothing implemented; Status `planned`.
- Next step: the owner starts it in a fresh session: `cd /Users/jeetu/SnugProtocol/snug-plan-fresh`, start Claude Code, then `/run-slices TASK-20261207-plan-then-fresh-session`.
