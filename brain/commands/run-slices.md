---
description: Run a planned task's slices to merge — thin conductor, one fresh agent per slice, model and effort from the routing table
---

Argument: the task's id, or a part of it. You are the **conductor**. Read saved state only: `pnpm brain task`, `git log --oneline`, exit codes, one-line replies; never source, diffs, logs or records. Stop only for the [stop list](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner); a deploy is never part of the loop. No agent runs above your own model, whatever a row or a retry says: every `route` takes `--ceiling <your own model>`. Never commit or push to `main`. If this session planned the task, print its start line and end.

## Set up

1. `pnpm brain doctor`; print what it finds.
2. Find the branch (`git branch --list '*<id>*'`; `-s<k>` ones are slices) and its worktree (`git worktree list`; missing: add it, `pnpm install`). Work there. A single file `<id>.md` in `docs/tasks/active/` is an older task: follow `brain/commands/pickup.md`.
3. `pnpm brain task rows <id>`. Retired → Finish. High risk and no plan review under Decisions in `task.md`: a fresh agent (role `review`) writes one there.
4. `pnpm brain task set <id> --status in-progress`. If you have a Linear tool, set the issue that names the task id to started.
5. A row left in progress: with an entry in its `s<k>.md` (on the branch or `-s<k>`), treat it as DONE; else set it open.

Only `pnpm brain task` writes the table and the ledger; commit them after each step, `<id>: …`.

## Loop

1. `pnpm brain task ready <id>`. Several can start: side by side, at most the `slices` of `pnpm brain machine`, each in a worktree `<worktree>-s<k>` on a branch `<branch>-s<k>`, with `pnpm install`. Nothing can start → Owner.
2. Per row: `pnpm brain route --tier <tier> --role build --ceiling <your own model>`; `pnpm brain task set <id> <k> --status in-progress --model <m> --effort <e>`; commit (this HEAD is the slice's `<base>`); then branch, and start a fresh agent on that pick with its brief. Never message a running agent.
3. The model is gone or out of quota: `--unavailable <model>` on every `route` from now on, a note under Decisions, start again. An overload: retry once first.

**Fold** (parallel slices only): `git merge --no-ff <branch>-s<k>`, then remove its worktree and branch.

**DONE** (the close-out: go to Finish):
1. `pnpm brain task check <id> <k> --commit <sha>` (parallel: `--in <its worktree>`). It can outlast a tool call: let nothing cut it off.
2. Medium or High risk: a fresh verifier, `--role verify --builder <m>` under the same ceiling. It probes; your check is the one run.
3. PASS: fold, then `pnpm brain task set <id> <k> --status done --commit <sha>`; print one line.
4. A red check: step 1 once more, alone. Red again, or FAIL: first the builder's own session with the Fix brief, if your tool can resume it; else, and the second time, a fresh agent stronger than the row's: `route` a tier up (`--role build`); the same model, or no tier above: that model, one effort step up (`low`, `medium`, `high`, `xhigh`, `max`). `task set` the pick. Then from 1 with its sha. After two: BLOCKED.

**OWNER**: fold; `pnpm brain task set <id> <k> --blocked Q<k>.<n>`; `rows` prints the question. Not on the stop list: `pnpm brain task set <id> Q<k>.<n> --ruling "<decision>, not on the stop list because <why>"` reopens the row.
**SPLIT**: as DONE, then `pnpm brain task set <id> --split <k>`.
**BLOCKED**, or any other reply: fold; `--blocked "<why>"`. Reopen with `--status open --note "<what changed>"`.

## Owner

Once nothing else can run: one message with every open question, its options and the recommendation. `pnpm brain task set <id> Q<k>.<n> --answer "<their words>"`, then Loop.

## Finish

`rows` shows every row done and the task retired; the PR is open. Wait for `gh pr checks <pr> --required`.
- Red: `git revert --no-edit <the retiring commit>`, `pnpm brain task set <id> <next k> --goal … --tier …` (the close-out reopens), Loop.
- Green: `gh pr merge <pr> --squash`; check that `docs/tasks/done/INDEX.md` on `origin/main` has the task; set the Linear issue, if any, to completed. Report each slice, the PR, your rulings, fallbacks, FAILs fixed, deviations.

## Briefs

Common part, filled in, then the one for the role:

> Task `<id>`, slice `<k>`, in `<worktree>` on `<branch>`. You start cold: read `AGENTS.md`, `docs/tasks/active/<id>/task.md`, your row (`pnpm brain task rows <id>`) and `s<k>.md`, if any; no other slice's record. A record's format: `docs/tasks/TEMPLATE/s1.md`. Commit as `<id>: …`; never to `main`; leave `slices.json` and `ledger.jsonl` alone; only the close-out pushes. Your sub-agents run on your model or a lower one. Long commands: in the foreground, or poll a log. Reply one line; the rest goes in the record.

- **Build**: the row's goal, only that, inside its paths, tests first; the full suite is the close-out's. Open points: the nearest faithful reading, noted as a deviation. What later slices must know goes under Decisions (in your record if others run beside you). End with your entry (≤ 300 words); its test commands run from the root, exit 0 and leave the tree clean. A stop-list question goes in the record: `Q<k>.<n> (slice <k>): question | options | recommendation`. Too big: commit what is done, the rest under `## Rows to add` (`docs/tasks/README.md`). Reply `DONE|SPLIT <k> <sha>`, `OWNER <k>` or `BLOCKED <k> <why>`.
- **Verify**: `git diff <base>..<sha>` against `task.md`: the goal met, nothing outside the paths, no test or hard constraint weakened, deviations faithful. Probe; do not rerun the checks (the ledger has them); fix nothing. Append and commit your verdict entry, a bullet per finding. Reply `PASS <k>` or `FAIL <k>`.
- **Fix**: the last verdict's findings, or the red command `<command>`; nothing else, inside the slice's paths; never weaken a test or a hard constraint. Append a fix entry. Reply as Build.
- **Close-out**: follow `brain/commands/close-session.md` up to the open PR, its `task close` and `retire` included (you run alone, so the table is yours for those two); never merge.
