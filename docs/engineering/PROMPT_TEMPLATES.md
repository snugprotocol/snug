# Snug — Prompt Templates

Short copy-paste prompts per workflow stage. The slash commands in `.claude/commands/` automate these; templates are for manual steering or non-Claude tools.

## Start a task (Gate 1–2)
```
/start-task <short description>
```
or manually:
```
New task: <what and why, 2–5 sentences>.
Acceptance criteria: <list>. Out of scope: <list>.
Create the task with `pnpm brain task new <id> --title "<title>"`, read only what
the task touches (the area's section of docs/architecture.md, its page under
docs/code-map/, the theme pages docs/lessons.md selects, relevant docs/decisions/)
and the actual code, write the plan into the task file (note spec-sync impact if
packages/protocol is touched), add its slices with `pnpm brain task set` (goal, After,
tier, paths), create the branch, commit the task file and plan with Status `planned`, push the
branch, print the plan (<= 15 lines) and the start line (`cd <worktree>`, then `/run-slices <task-id>`), and END. Do not start the run in
this session. Stop for me only for the list in
docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner.
```
The run starts in a fresh session (`/run-slices <task-id>` or `/pickup <task-id>`), never
in the session that planned the task.

## Run the slice loop → implement (Gate 3–4)
Use a fresh session, started from the saved task file (never the session that planned it).
Slash-less tools: act as the conductor. Per ready row of the task file's Slices table,
start one fresh agent with the slice brief below; read back only its one-line reply.
```
Run the slices of task <task-id> per docs/engineering/PROCESS.md#the-slice-loop.
Pick each row whose After slices are done; use the row's Model and Effort. After each
slice: check saved state (Slices row, commit), then go on. Proceed test-first per
docs/engineering/TDD.md. Stop only for the stop list (PROCESS.md#when-the-agent-stops-for-the-owner).
```

### Slice brief (copy per slice)
```
You deliver ONE slice of <task-id>, row <n>, on branch <branch>. Cold start: read the
task file's header, Spec, Plan, Slices, Decisions and last two journal entries, the root
AI file, and the docs the plan names. Do exactly the Plan's S<n> bullet. Small
task-id-prefixed commits; journal entry; set the Slices row to done with your last
commit sha. Decide open points by the nearest faithful reading and record a deviation.
Reply ONE line: DONE <n> <sha> | OWNER <n> | SPLIT <n> | BLOCKED <n>.
```
The full template (checks, owner-question format, split rule) is in `.claude/commands/run-slices.md`.

## Resume (any gate)
```
/pickup <task-id or fuzzy name>
```

## Verify (Gate 5)
```
Run the suites of every package this task touched plus their dependents
(docs/architecture.md dependency graph; in doubt run `pnpm test`).
Then AI code review (a fresh-context agent given the diff and the task file); fix
the findings; open the PR and merge it once required CI checks are green (ADR-0080).
Report failures verbatim. Never push to main. Stop list: PROCESS.md#when-the-agent-stops-for-the-owner.
```

## Hand off / end session / record a decision
```
/handoff        /close-session        /adr <one-line decision>
```
