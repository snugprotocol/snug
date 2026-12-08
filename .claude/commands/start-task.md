---
description: Plan a new task — spec, task file, plan, Slices table; save state and end (the run starts in a fresh session)
---

Start a new task for: $ARGUMENTS

Follow `docs/engineering/PROCESS.md` (Gates 1–2). The only stops are the stop list: [`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner). This command adds none.

1. **Bind the task.** Use the task/ticket id given. Otherwise search `docs/tasks/active/` and bind a clear match; if none, create `docs/tasks/active/TASK-<YYYYMMDD>-<short-slug>.md` from `docs/tasks/TEMPLATE.md`. No confirmation either way.
2. **Pin the spec**: behavior, acceptance criteria (each becomes a test), out-of-scope, risk tier. Ask the owner ONLY stop-list item 4 questions, in one batch, and only if a wrong guess would waste the task; record every other assumption in the spec. **Auto-escalate to High** if the task touches: `packages/protocol` schemas, `packages/runner` sandbox/CSP, `packages/auth`, anything affecting hard constraints C1/C2, npm publish or CI/release config. Widely-depended packages (`protocol`, `db`) default to at least Medium.
3. **Read only what the task touches (ADR-0079)**: in `docs/architecture.md` the Components and Dependency graph sections plus the section for the area touched; the `docs/code-map.md` index, then the page under `docs/code-map/` for each package touched; the `docs/lessons.md` index, then the theme pages under `docs/lessons/` its "load when" lines select; relevant `docs/decisions/` + `docs/solutions/`; and the actual code. Do not read the other pages.
4. **Write the plan INTO the task file**: files to touch, order, cross-package impact, test plan (tests FIRST per `docs/engineering/TDD.md`), **spec-sync impact** (`docs/engineering/SPEC_SYNC.md`) if protocol is touched; plus the `## Slices` table — one row per reviewable increment, with After, Model and Effort filled (cheapest model that does the slice well, never above this session's own model) and the close-out as the last row. Draft an ADR now if a decision is being made (`/adr`).
5. Create the branch and its worktree off `main`: `git worktree add <main checkout>-<slug> -b feat/TASK-<id> main` (or `fix/`; already in a worktree on that branch: use it); record the branch and worktree path in the task file header. Commit the plan and the Slices table and set **Status** to `planned` (plan committed, not started), then `git push -u origin <branch>` (a feature branch, never `main`). Leave the worktree in place.
6. **Print the plan in ≤ 15 lines**, then the exact fresh-session start line: `cd <worktree>`, then `/run-slices <task-id>`. Printing is not a stop and nothing waits for a reply.
7. **END.** Do not run `/run-slices` or any slice: the owner starts the run in a fresh session, from the saved state. This session never starts the task it planned.
