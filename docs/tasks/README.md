# Task registry

Every unit of work is one folder here, made by `pnpm brain task new <id> --title "<title>"` from [TEMPLATE/](TEMPLATE/) (usually via `/start-task`). It is the task's durable memory. Process: [engineering/PROCESS.md](../engineering/PROCESS.md).

- **`active/<id>/`** — a task in flight.
- **`done/INDEX.md`** — one line per finished task (id · title · PR · ADRs · one-clause outcome), at most 400 bytes (ADR-0079). The close-out adds the line and removes the folder on the branch, before the merge (`pnpm brain task retire`), so nothing is left to commit after it (ADR-0027). The full text stays in git history: `git log --all --oneline -- 'docs/tasks/**<slug>*'`, then `git show <sha>:<path>`; on the task's own branch, `pnpm brain task rows <id>` shows its last state.

Naming: `TASK-YYYYMMDD-short-slug` (start date); the branch mirrors it: `feat/TASK-…` or `fix/TASK-…`.

[next-steps.md](../next-steps.md) is the queue; a task folder is the workspace. ADRs record decisions surfaced during a task; lessons/solutions record what it taught us. **Tasks that change `packages/protocol` must plan and record their spec-sync step** ([engineering/SPEC_SYNC.md](../engineering/SPEC_SYNC.md)).

## What is in a task folder

| File | Holds | Written by | At most |
|---|---|---|---|
| `task.md` | header, spec, plan, owner questions, decisions: what every slice reads | whoever plans; then any slice that runs alone, and the conductor | 32 KiB |
| `s<k>.md` | slice k's record: its entry, its verdicts, its fixes ([format](TEMPLATE/s1.md)) | slice k's agents only | 12 KiB |
| `slices.json` | the slice table | the conductor, through `pnpm brain task` | 16 KiB |
| `ledger.jsonl` | the check runs: commit, command, exit, time; once full, the last run of each command | `pnpm brain task check` | 64 KiB |

An agent reads `task.md` and its own slice's record, and no other slice's. What the others must know goes into its record under `## For later slices`; `set … --status done` copies that into `task.md`, under Decisions. `pnpm run check-context-budget` grades every file of a task folder and refuses any other. Tasks from before the folders are single files in `active/`: they run to their end as they are, and are not graded.

## The table

`pnpm brain task` does all the bookkeeping; its options are at the top of [`scripts/brain/commands/task.mjs`](../../scripts/brain/commands/task.mjs). It writes files and never commits.

- **A slice starts** when the slices it runs after are done. Slices run side by side when their paths are disjoint; one that names no paths runs alone. `ready` works this out.
- **A slice is done** when its commit is on the branch, its record has its entry, the record names at least one command and each passed `check` at that commit, its last verdict is PASS (at low risk it may have none), and the rows it left are in the table. `set … --status done` refuses otherwise.
- **A blocked slice reopens** when its owner question has a reply (`set <id> Q<k>.<n> --answer` or `--ruling`), or with a `--note` that says what changed.
- **A slice too big for one agent** leaves the rest in its record, under `## Rows to add`, as a table `| # | Goal | After | Tier | Paths |` numbered a, b, …; `After` may name those letters or existing slices. `set <id> --split <k>` adds them, before the slice is set done.
- **A parallel slice** works in its own worktree and writes only its own record, so folding it is a plain merge. It is checked there with `check … --in <worktree>`, and set done after the merge.
