---
description: Run a planned task's slices to merge — thin conductor, one fresh agent per slice, model and effort per row
---

Run the slices of task: $ARGUMENTS

This session is the **conductor**, and it stays thin until the task ends. Its jobs: choose what
runs next and on which model, check saved state, merge parallel work, and relay questions and
answers between the owner and the agents. It stops only for the stop list,
[`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner)
(items 1–4). This command adds no stop of its own; a prod deploy is never part of the loop.

**Repo mapping** (ADR-0080):
- **Ticket** = the task file's `- **Status**:` line. "In Progress" = `in-progress` committed; "post
  to the ticket" = a journal entry; "Done" = the task's line in `docs/tasks/done/INDEX.md`, which
  reaches `main` with the merge.
- **"Task file moved to done/"** = ADR-0027 retirement, in two close-out commits: (a) close-out row
  done + closing journal entry; (b) one line in `docs/tasks/done/INDEX.md` + `git rm` of the task file.
- **AI review** = the `/code-review` skill (other tools: a fresh-context agent given the diff and the
  task file).
- **Merge** = `gh pr merge <pr> --squash` once `gh pr checks <pr> --required` exits 0. The
  `main-pr-only` ruleset requires a PR and the `workspace` + `desktop-shell (macos-latest)` checks,
  0 approvals. Never push or commit to `main`.
- **Models** rank `haiku < sonnet < opus < fable` (the Agent tool's `model`, or Workflow agent options); efforts
  `low < medium < high < xhigh < max` (its `effort`). This command is the explicit instruction to
  set both on every agent start.

**Never start a task in the session that planned it.** If this session ran `/start-task` for the
task, say so, print the start line (`cd <worktree>`, then `/run-slices <id>`) and end. The run
starts only from saved state in a fresh session.

---

## 1. What the conductor reads — and nothing else

1. Saved state only: the task file's header, Slices table and Owner questions (by grep/sed, never
   the whole file), single marked lines found by grep (a Plan `- **S<k>**` line for paths, a
   journal `- **Tests**:` line), `git log --oneline` lines, exit codes, and the **first line** of
   each agent reply.
2. Never read source, diffs, test output, a side file's body or an agent's transcript.
3. A test you rerun writes to a log file; read its exit code only.

Shell state does not persist between Bash calls: set these at the top of every call, quoted.

```sh
ID='TASK-<id>'; WT='<task worktree>'; BR='<task branch>'
TF="docs/tasks/active/$ID.md"; LOG='<scratchpad dir>'; cd "$WT"
```

One-liners (run in `$WT`; `<k>` is the row number):

```sh
sed -n '1,/^## /p' "$TF" | grep '^- \*\*'                     # header
grep -m1 '^- \*\*Risk tier' "$TF"; grep -m1 '^- \*\*Status' "$TF"
sed -n '/^## Slices/,/^## /p' "$TF" | grep '^| *[0-9]'         # Slices rows
sed -n '/^## Owner questions/,/^## /p' "$TF" | sed '1d;$d'     # Owner questions
grep -n -A3 'Q<k>\.<n> (slice <k>)' "$TF"                      # one question + its answer
grep -E '^- \*\*S<k>\*\*' "$TF" | grep -oE '`[^`]+`'           # Plan paths of slice k
grep -c -- '— slice <k> (' "$TF"                               # slice k's journal entry exists
awk -v k=<k> '/^### /{f=index($0,"— slice " k " (")>0;next} f&&/^- \*\*Tests\*\*:/' "$TF"  # its test lines
git merge-base --is-ancestor <sha> "$BR"; echo $?              # 0 = sha is on the branch
git log --oneline main.."$BR"
# set row k's Status and Commit cells (no '#', '&' or '\' in <status>):
sed -i '' -E 's#^(\| <k> \|.*)\|[^|]*\|[^|]*\|$#\1| <status> | <sha> |#' "$TF"
```

Ready set (open rows whose After rows are all `done`):

```sh
sed -n '/^## Slices/,/^## /p' "$TF" | awk -F'|' '/^\| *[0-9]/{k=$2+0; a=$4; gsub(/ /,"",a);
  st=$7; gsub(/^ +| +$/,"",st); s[k]=st; af[k]=a; o[++c]=k} END{for(i=1;i<=c;i++){k=o[i];
  if(s[k]!="open") continue; ok=1; m=split(af[k],d,",");
  for(j=1;j<=m;j++) if(d[j]~/^[0-9]+$/ && s[d[j]]!="done") ok=0; if(ok) print k}}'
```

## 2. Model and effort per slice

1. **Chosen at plan time, recorded in the row**: the cheapest model that does the slice well, and
   the effort its reasoning needs.
   - mechanical (doc sync, renames, fixtures, config, searches) → `haiku` / `low`
   - routine work in a known area → `sonnet` / `medium`
   - design-heavy, cross-module, unfamiliar code, tricky bugs, ambiguous specs → `opus` / `high`
   - high-risk areas (money, auth, secrets, migrations, live systems) or architecture-setting →
     the strongest model at or under the ceiling / `high` or `xhigh`
   - the close-out → `sonnet` / `medium` (`opus` / `high` for a High-tier task)
   - a verifier → a model different from the builder's (the strongest such model ≤ ceiling)
2. Pass `model` and `effort` on **every** agent start, from the row.
3. A slice that comes back wrong reruns one step up in model (up to the ceiling) or in effort;
   write the new values into the row and say why in the journal.
4. **The ceiling.** Rank your own model (the system prompt names it: a name containing `fable`,
   `opus`, `sonnet` or `haiku`). No agent ever runs above it, whatever the table, a row or a retry
   says: cap the row at the ceiling and write the capped model into it. Check your model at the
   start of each run, after any model switch and after a compaction. "The strongest model" always
   means the strongest at or under the ceiling. Every brief tells the agent to cap its own
   sub-agents at its own model.
5. **Fallback.** If an agent start fails because the model's credits, quota or usage limit are
   exhausted, or the model is unavailable:
   1. drop the ceiling one rank (e.g. `fable` → `opus`) for the rest of the run;
   2. rerun that slice at once on the lower model, same effort;
   3. rewrite every open row above the new ceiling;
   4. journal the downgrade: from, to, time, the error's first line; commit;
   5. continue without asking.
   A transient overload gets one retry on the same model first. If even `sonnet` is unavailable,
   the slice is `blocked: agent — no model available`.

## 3. Set up

0. Rank your own model (§2.4); rewrite any open row above that ceiling with the capped model.
1. Find the saved state from any checkout. First the current `docs/tasks/active/`:
   `ls docs/tasks/active/ | grep -i -- "$ARGUMENTS"` (several hits: pick the exact id). None there:
   a local task branch. Strip a leading `TASK-` from the argument (`A="${ARGUMENTS#TASK-}"`), then
   `git branch --list --format='%(refname:short)' "*TASK-*$A*" | grep -v -- '-s[0-9]*$'` (the `grep`
   drops the parallel sub-branches `<branch>-s<k>`; several hits: take the one the header names),
   then its task file with `git show "<branch>:docs/tasks/active/<id>.md"` (no such branch or file:
   stop and say so).
2. Work in its worktree and branch, read from the header's `**Branch**` line. Find the worktree
   with `git worktree list | grep -- "$BR"`; if missing, create it at the path the header names, else
   at `<main checkout>-<slug>` (the first `git worktree list` path plus the task slug):
   `WT=...; git worktree add "$WT" "$BR"`. Then `cd "$WT"` and re-read the task file there.
3. No `## Slices` table: start a fresh planning agent (`opus`/`high`, capped) to write it from the
   Plan per `docs/tasks/TEMPLATE.md`, close-out as the last row, commit. Re-read the table.
4. Risk tier High and no `plan review` entry in the journal (`grep -c 'plan review' "$TF"`): start a
   fresh-context plan-review agent (strongest ≤ ceiling, `high`) that writes its review to the
   journal and commits. It is not an owner stop.
5. Status `planned` (set by `/start-task`): move it from `planned` to `in-progress`; any other Status but `in-progress` (draft, blocked) also becomes `in-progress`. Commit `<id>: in-progress`.
6. Rows left `in-progress` by an earlier run — settle each from saved state:
   - parallel (`git rev-parse -q --verify "$BR-s<k>"` exits 0) and its side file is on the
     sub-branch (`git cat-file -e "$BR-s<k>:docs/tasks/active/$ID.s<k>.md"`): treat as a `DONE`
     reply with sha `git rev-parse "$BR-s<k>"` and go to §5 (a `Q<k>.` line in it means `OWNER`,
     table rows mean `SPLIT`: `git show "$BR-s<k>:<side file>" | grep -c 'Q<k>\.\|^| *[0-9]'`).
   - sequential, row has a sha and a journal entry exists: treat as `DONE <k> <sha>`.
   - otherwise: set the row `open` (the fresh agent finds earlier commits in `git log`).
7. Print the rows (one line each) and continue.

## 4. Loop

1. Re-read the Slices table **from disk** (never from memory).
2. Reopen blocked rows only on evidence, never silently:
   - `blocked: owner — Q<k>.<n>` → `open` only when an `Answer (owner…)` line sits under that
     question in Owner questions;
   - `blocked: agent — <why>` → `open` only when the journal records what changed.
3. Compute the ready set (§1). Empty, and rows still open or blocked → §7. Every row `done` → §8.
4. **One** ready row → it runs in `$WT` on `$BR` (IN SEQUENCE).
   **Several** ready rows → compare their Plan paths (§1 one-liner). Rows whose paths are disjoint
   run IN PARALLEL, each in its own worktree on sub-branch `$BR-s<k>`. Rows that overlap wait for
   the next pass.
5. Set the chosen rows `in-progress`, commit `<id>: slice(s) <k,…> in-progress`, and note
   `BASE=$(git rev-parse --short HEAD)`. Parallel: now create each worktree,
   `git worktree add "$WT-s<k>" -b "$BR-s<k>" "$BR"`.
6. Start one fresh agent per row with the §9 brief (`model`, `effort` from the row, capped). Start
   parallel agents in one message. Wait for their replies.
7. Handle each reply (§5), then go to 1.

**Never SendMessage a running agent** (it can fork a second live copy that edits the same
worktree); an agent that needs a ruling replies `OWNER` instead. After a compaction everything is
on disk: re-check your model (§2.4), set the variables again, and restart at step 1.

## 5. Replies

Read the **first line only**: `DONE <k> <sha>` | `OWNER <k>` | `SPLIT <k>` | `BLOCKED <k>`.
Anything else counts as `BLOCKED <k>`.

**DONE** — verify on disk:
1. Sha on the branch: sequential `git merge-base --is-ancestor <sha> "$BR"`; parallel
   `git merge-base --is-ancestor <sha> "$BR-s<k>"`.
2. Row: sequential, row `k` is `done` with a sha; parallel, the side file exists
   (`git cat-file -e "$BR-s<k>:docs/tasks/active/$ID.s<k>.md"`).
3. Journal entry: `grep -c -- '— slice <k> ('` on the task file (sequential) or the side file
   via `git show "$BR-s<k>:<side file>" | grep -c …` (parallel).
4. Targeted tests rerun green: take each `- **Tests**:` line's command
   (`` … | sed -E 's/^[^`]*`([^`]*)`.*/\1/' ``) and run it in the slice's worktree,
   `> "$LOG/slice-<k>.log" 2>&1; echo $?` — exit code only. For a parallel slice read the lines
   with `git show "$BR-s<k>:<side file>" | grep '^- \*\*Tests\*\*:'`.
5. Risk tier Medium or High: start a fresh verifier (§9.2) on a model different from the
   builder's; it replies `PASS <k>` or `FAIL <k>`.
6. The close-out instead: the named full-suite run in the journal, the task file retired and the
   PR open — do not rerun the suite:
   ```sh
   B=$(git log --format=%h -1 -- "$TF")                            # commit (b), the deletion
   git show "$B^:$TF" | grep -c '^- \*\*Full suite\*\*:.*exit 0'    # ≥ 1
   git show "$B^:$TF" | grep '^| *[0-9].*CLOSE-OUT' | grep -c '| done |'   # 1
   grep -c -- "$ID" docs/tasks/done/INDEX.md; test ! -e "$TF"; echo $?     # ≥ 1, then 0
   gh pr view "$BR" --json state -q .state                         # OPEN
   ```
7. All pass → parallel only: fold (§6). Then print
   `slice k/N done — <goal> — <model>/<effort> — <sha>`.
8. A gap or `FAIL` → a fresh fix agent (§9.3) pointed at the journal's findings, one step up in
   model or effort (≤ ceiling); then re-verify from step 1. After two fix agents still failing:
   row `blocked: agent — <why in ≤ 10 words>`, journal it, commit.

**OWNER** — read just that question (§1 one-liner; parallel: `git show "$BR-s<k>:<side file>" |
grep -m1 'Q<k>\.'`). Parallel: fold the side file first (§6) and add the question line under Owner
questions (§6.4).
- Not on the stop list → write a ruling under it,
  `  - Ruling (conductor, <date>): <decision> — not stop-list item 1–4 because <reason>`, set the
  row `open`, commit, and start a fresh agent next pass.
- On the stop list → set the row `blocked: owner — Q<k>.<n>`, commit; it waits for §7.

**SPLIT** — the agent committed part of the slice and added rows (parallel: in its side file; fold
it, §6). Re-read the table; the new rows run in later passes. Row `k` holds what was delivered.

**BLOCKED** — the row reads `blocked: agent — <why>` (parallel: set it from the side file's
heading-line reason, or `see journal`). Fold if parallel. It reopens only per §4.2.

## 6. Fold a parallel slice (after it verifies, or on OWNER / SPLIT / BLOCKED)

In `$WT`, on `$BR`, without reading the side file:

1. Merge: `git merge --no-ff "$BR-s<k>" -m "<id>: merge slice <k>"`.
2. Journal: `S="docs/tasks/active/$ID.s<k>.md"; { printf '\n'; grep -v '^| *[0-9]' "$S" | grep -v 'Q<k>\.[0-9]* (slice'; } >> "$TF"` — the journal is the file's last section.
3. Row: the §1 row `sed` with `done` and the reply's sha (or the `blocked: …` status).
4. Owner question, if any: `Q=$(grep -m1 'Q<k>\.[0-9]* (slice' "$S")`, then
   `awk -v q="$Q" '/^## Owner questions/{f=1;print;next} f&&/^## /{print q;print "";f=0} {print}' "$TF" > "$TF.tmp" && mv "$TF.tmp" "$TF"`.
5. Split rows, if any: `grep '^| *[0-9]' "$S" > "$LOG/rows"`, then insert them above the
   close-out row
   `awk 'NR==FNR{r=r $0 "\n";next} /^\| *[0-9].*CLOSE-OUT/{printf "%s",r} {print}' "$LOG/rows" "$TF" > "$TF.tmp" && mv "$TF.tmp" "$TF"`
   and add their numbers to the close-out row's After cell
   (`sed -i '' -E '/CLOSE-OUT/s#^(\| [0-9]+ \|[^|]*\|)[^|]*\|#\1 <after list> |#' "$TF"`).
6. `git rm -q "$S"`, commit `<id>: fold slice <k>`, then
   `git worktree remove "$WT-s<k>" && git branch -d "$BR-s<k>"`.

## 7. Asking the owner

1. Only once nothing else is ready: finish every row that does not depend on a blocked one first.
2. Commit; journal `### <date> — conductor — owner questions` listing the Q ids (this is the
   ticket post).
3. Send the owner **one** message: every open question, its options and the agent's
   recommendation (read each with the §1 one-liner).
4. Write the answer word for word under each question,
   `  - Answer (owner, <date>): "<verbatim>"`; set those rows `open`; commit; go to §4.
   The fresh agent reads the answer from the file — never carry context from one agent to
   another.

## 8. Finish

1. Wait for CI in foreground pieces under 3 minutes:
   `gh pr checks <pr> --required >/dev/null 2>&1; echo $?` — 0 green, 8 pending, else red.
2. A red check becomes a new fix row: `git revert --no-edit "$B"` (§5.6) (restores the task file, drops
   the INDEX line), add the row above the close-out (`sonnet`/`medium`, or up a step), set the
   close-out row `open` with the new row in its After, commit, push, go to §4. The close-out
   reruns last.
3. Green → `gh pr merge <pr> --squash`. Merge commit:
   `gh pr view <pr> --json mergeCommit -q .mergeCommit.oid`.
4. Ticket Done: `git fetch -q origin main && git show origin/main:docs/tasks/done/INDEX.md | grep -c -- "$ID"` ≥ 1.
5. Print: one line per slice with model/effort and sha (`git show "$B^:$TF" | sed -n '/^## Slices/,/^## /p' | grep '^| *[0-9]'`),
   the PR URL, the merge commit, and what the owner should look at after the fact: your rulings,
   any model downgrade, any `blocked: agent`, any verifier FAIL that was fixed, and
   `git show "$B^:$TF" | grep '^- \*\*Deviations\*\*:' | grep -v ': none'`.

## 9. Briefs (fill in every `<…>`; pass `model` and `effort` from the row)

### 9.1 Slice brief

> You are delivering ONE slice of task `<id>` in `<worktree>` on `<branch>` (IN SEQUENCE | IN
> PARALLEL with slice(s) `<j,…>`, which edit `<their paths>` in other worktrees — do not touch
> those files). You start cold and manage your own context: read the task file `<task file>`
> (header, Spec, Plan, Slices, Decisions, Owner questions, last two journal entries), the root AI
> file `CLAUDE.md` and the docs the plan names; prefer targeted search to reading whole files, and
> use your own sub-agents for wide searches (cap them at your own model, `<model>`). Deliver slice
> `<k>`: `<goal>`, and only that. Never commit to main; never merge to main. Work test-first; run
> this slice's targeted tests (`<targeted checks>`; the full suite belongs to the close-out). If
> the slice is too big for one context, commit what is done, add rows for the rest (After, Model,
> Effort filled), and reply SPLIT. Decide anything open by the nearest faithful reading of the spec
> and plan and record it as a deviation; never wait on the conductor. Stop only for the stop list
> (`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`): write the question under
> Owner questions as 'Q<k>.<n> (slice <k>): question | options | recommendation', set the row to
> blocked: owner, commit, reply OWNER. In parallel, write to the side file instead of the task
> file. Run long commands in the foreground in pieces under 3 minutes, or poll a log; never leave a
> background task to notify you. Finish with small task-id-prefixed commits (end each message with
> `<commit trailer>`), a journal entry of ≤ 300 words headed with the slice (what changed; tests
> with command, tree and result; deviations), the row set to done with the sha, Status
> overwritten, all committed (close-out only: also move the task file to done/, update docs, push,
> open the PR). Your reply is ONE line: DONE <k> <sha> | OWNER <k> | SPLIT <k> | BLOCKED <k>.
> Everything else belongs in the task file.
>
> Journal entry format: heading `### <date> — slice <k> (<model>/<effort>)`, then
> `- **Changed**: …`, one `` - **Tests**: `<command>` · tree <short sha> · exit <n> `` line per
> command (the conductor reruns these), `- **Deviations**: … | none`. Row Commit = your last work
> commit; the reply's sha = your final commit.

Append the clause that applies:

- **IN PARALLEL**: "Never edit the task file. Write your journal entry (and any owner question
  line, and any SPLIT rows as table rows) to the side file `docs/tasks/active/<id>.s<k>.md` and
  commit it on your sub-branch. It contains ONLY that text, starting with the heading line, ready
  to append to the journal verbatim. A BLOCKED reason goes in the heading line after `—`."
- **CLOSE-OUT**: "Run the full suite (`pnpm test` at the root) to a log; journal it as
  `` - **Full suite**: `pnpm test` · tree <sha> · exit <n> ``. Run `/code-review` on
  `git diff main...HEAD` and the task file; fix what it finds. Then commit (a): row done +
  closing journal entry; commit (b): one line in `docs/tasks/done/INDEX.md` (≤ 400 bytes) +
  `git rm` of the task file; update docs and `docs/next-steps.md` before (a);
  `pnpm run check-context-budget` exit 0; push; open the PR. Never merge."

### 9.2 Verifier brief (fresh agent, a model different from the builder's)

> You are verifying slice `<k>` of task `<id>` in `<worktree>` on `<branch or sub-branch>`. Read
> the task file's Spec, Plan line for S`<k>`, Decisions and slice `<k>`'s journal entry (parallel:
> the side file `<side file>`), then the slice's diff, `git diff <BASE>..<sha>`. Check it against
> the spec and plan: every requirement the slice owns is met, nothing outside its paths changed,
> no hard constraint or test was weakened, the deviations are faithful. Do not fix anything. Write
> your findings as a journal entry `### <date> — verify slice <k> (<model>/<effort>)` with
> `- **Verdict**: PASS | FAIL` and one bullet per finding (file:line, what, why) — to the task
> file in sequence, to the side file in parallel — and commit it (`<commit trailer>`). Cap your
> sub-agents at your own model. Your reply is ONE line: PASS <k> | FAIL <k>.

### 9.3 Fix-agent brief (fresh agent, one step up in model or effort)

> You are fixing slice `<k>` of task `<id>` in `<worktree>` on `<branch>`. Read the task file's
> header, Spec, Plan, Decisions, and the journal's latest `verify slice <k>` entry (or the gap the
> conductor names: `<gap>`). Fix only those findings, within slice `<k>`'s paths; never weaken a
> test or a hard constraint. Rerun the slice's targeted checks. Append a journal entry
> `### <date> — slice <k> fix <n> (<model>/<effort>)` in the slice format (task file in sequence,
> side file in parallel), update the row's Commit (sequence only), commit (`<commit trailer>`).
> Stop only for the stop list, as in the slice brief. Your reply is ONE line: DONE <k> <sha> |
> OWNER <k> | BLOCKED <k>.
