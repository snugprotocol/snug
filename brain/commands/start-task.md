---
description: Plan a new task — spec, task folder, plan, slices; save the state and end (the run starts in a fresh session)
---

Argument: what the task is, or a ticket or task id. Gates 1 and 2 of `docs/engineering/PROCESS.md`; the only stops are the [stop list](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner).

1. `pnpm brain doctor`; print what it finds. A finding stops nothing.
2. **Bind.** Look for the work in `docs/tasks/active/` and in the task branches (`git branch -a --list '*TASK-*'`); a clear match is resumed with `brain/commands/pickup.md`. Otherwise the id is `TASK-<YYYYMMDD>-<short-slug>`, with today's date.
3. **Workspace.** `git worktree add <main checkout>-<slug> -b feat/<id> main` (`fix/` for a repair), and `pnpm install` in it. There: `pnpm brain task new <id> --title "<title>" --risk <low|medium|high>`. Fill in the header of `task.md`: branch and worktree, packages, and `Regression of` when it repairs an earlier task's change.
   High risk whenever it touches `packages/protocol` schemas, the sandbox or CSP of `packages/runner`, `packages/auth`, C1 or C2, npm publishing, CI or release config; at least medium for `packages/protocol` and `packages/db`.
4. **Spec**, in `task.md`: behaviour, acceptance criteria (each becomes a test), what is out of scope. Ask the owner only what stop-list item 4 allows, in one batch; write every other assumption into the spec.
5. **Read only what the task touches** (ADR-0079). `docs/architecture.md`, `docs/code-map.md` and `docs/lessons.md` are the way in: open the sections and pages they name for the area, no others; then the decisions and solutions that concern it, and the code itself.
6. **Plan**, in `task.md`: files, order, effect on other packages, tests first (`docs/engineering/TDD.md`), and the spec-sync step if the protocol changes (`docs/engineering/SPEC_SYNC.md`). A decision that outlives the task is an ADR (`brain/commands/adr.md`).
7. **Slices**, one per reviewable increment with its own targeted tests: `pnpm brain task set <id> <k> --goal "…" --after <k,…> --tier <tier> --paths "<path> …"`, numbered from 1; the close-out stays last. Tiers: `mechanical` (renames, doc sync, config), `routine` (known area), `deep` (design, several modules, unfamiliar code), `critical` (security, credentials, architecture). The table picks the model from the tier; never write one down. Slices with disjoint paths run side by side.
8. High risk: a fresh agent (`pnpm brain route --tier <tier> --role review --ceiling <your own model>`) reviews the plan; what it found and what came of it goes under Decisions.
9. **Save.** `pnpm brain task set <id> --status planned`, `pnpm run check-context-budget`, commit, `git push -u origin <branch>` (never `main`). Then the ticket, below.
10. **Print** the plan in at most 15 lines, then the start line: `cd <worktree>`, then run-slices with the id. Printing waits for no reply.
11. **End.** This session never starts the task it planned.

## Ticket

Only if you have a Linear tool; without one, skip this and lose nothing: the task folder is the record.

- Find the issue: the one given, else search for the task id, then for the title. None: create one in the team that holds this repo's other tasks; if you cannot tell which team that is, create none and say so.
- Write into the issue the task id, the branch, and a link to `task.md` on it. Set its state as the task moves: planned → unstarted, in-progress → started, done → completed. Whoever changes the status later finds the issue by the task id.
- This repo is public: write no ticket id, link or ticket text into it, its branch names, commits or pull requests.
