# TASK-20261207-slice-loop: Slice loop — a planned task runs to merge on its own

- **Status**: done
- **Owner**: jeetu (conductor: Claude Code, Opus 5.5)
- **Risk tier**: medium — the table says Low (docs and `.claude/commands/` only; no code, no CI config), but the change moves merge authority from the owner to the agent, so every slice gets a fresh AI verifier
- **Branch**: `feat/TASK-20261207-slice-loop` (worktree `/Users/jeetu/SnugProtocol/snug-slice-loop`)
- **Packages touched**: none (docs, `.claude/commands/`, root AI files, `.github/` text)
- **Spec impact**: none
- **Related**: ADR-0001 (process), ADR-0027 (task file retired on merge), ADR-0041/0058 (merge gate), ADR-0079 (context budgets); new ADR-0080

## Spec (what & why)

The owner wants a planned task to run to merge without them: one fresh agent per slice, on the model and effort that slice needs, in sequence or in parallel, with a thin conductor that works only from saved state and relays questions. The agent stops only for the four items on one stop list. This change is itself delivered under the new rules.

**The owner's request is the spec, verbatim below.** Every slice reads the part it implements here; never paraphrase the stop list or the `/run-slices` behaviour from memory.

<details><summary>Owner's request, 2026-12-07 (verbatim)</summary>

> 2. ONE STOP LIST. Add this section to the process doc. Every other file points at it and carries no stop of its own:
>
>    ## When the agent stops for the owner
>    1. A change to production: a deploy, a prod config or app setting, a migration applied to the prod database, starting, stopping or changing a live service, job or deployment, or anything that acts on real users or real money.
>    2. A failing test that cannot be fixed without deleting or weakening it.
>    3. Something irreversible or outward-facing that the plan does not cover: deleting data or files outside the repo, spending money, creating or rotating a secret, messaging people outside the session.
>    4. A question only the owner can answer: business intent that the request, the code and the docs do not settle, where a wrong guess would waste the task. A preference you can reasonably pick does not qualify; decide it and record it.
>    These no longer stop: plan approval, confirming the ticket, merges, reading or pulling prod data, and a change in scope or risk tier compared with the plan (journal it and apply the new tier's extra requirements yourself).
>    To stop: commit everything, set the slice row to `blocked: owner — <question>`, journal it, and send me one message with the question, the options and your recommendation. Record my answer in the task file and resume the loop.
>
> 3. REMOVE EVERY OTHER STOP.
>    - start-task (or this repo's equivalent): bind the ticket id given; otherwise search and bind a clear match or create one, with no confirmation. Ask only stop-list item 4 questions (one batch); record every other assumption in the spec. Write the plan and a Slices table, commit, move the ticket to In Progress, print the plan in ≤ 15 lines so I can redirect it, do NOT wait, then run /run-slices.
>    - pickup: no confirmation; if the task has open slices, run /run-slices.
>    - adr: no approval step; write it, index it, commit it.
>    - Domain commands with their own "STOP for approval": the same treatment. Keep a stop only if it is on the list (e.g. stopping a live deployment is item 1).
>    - Review and merge: AI review of the diff and the task file (/code-review or the repo's equivalent), fix what it finds, open the PR, and merge it yourself once CI and the gates are green (no CI: run the full suite locally on the PR's head and journal the result). Never push to main directly.
>    - A High-tier "second plan review before implementation" stays, as a fresh-context AI plan review recorded in the journal, not an owner stop.
>    - Ticket status: In Progress when the plan is committed, not on approval.
>    - Keep everything else: hard constraints, security rules, test-first, never weakening a failing test, deploy rules, the end-of-session close.
>
> 4. TASK TEMPLATE. Add a `## Slices` table (| # | Goal | After | Model | Effort | Status | Commit |) and an `## Owner questions` section. Statuses: open / in-progress / done / blocked: owner — Q<k>.<n> / blocked: agent — <why>. "After" lists the rows that must be done first. Each slice is one reviewable increment with its own targeted tests. The LAST row is always the CLOSE-OUT: full test suite, AI review with its findings fixed, then on the branch the row marked done, the task file moved to done/, docs and next-steps updated, a closing journal entry; then push and open the PR. Doing this bookkeeping before the merge leaves nothing to commit after it. The conductor merges.
>
> 5. ADD the command /run-slices (.claude/commands/run-slices.md) with this behavior:
>    THE CONDUCTOR STAYS THIN UNTIL THE TASK ENDS.
>    - The session is the conductor. It works only from the state agents save: the task file's header, Slices table and Owner questions (read with grep/sed, never the whole file), `git log --oneline` lines and exit codes. It never reads source, diffs, test output or an agent's transcript; a test it reruns goes to a log file and it reads the exit code only. Its jobs: choose what runs next and on which model, check saved state, merge parallel work, and relay questions and answers between me and the agents.
>    - Each slice goes to ONE fresh agent that manages its own context and replies with ONE line only: "DONE <k> <sha>" | "OWNER <k>" | "SPLIT <k>" | "BLOCKED <k>". Everything else (journal entry, deviations, row status, questions) goes into the task file. The conductor never reads past the first line of a reply.
>    - MODEL AND EFFORT PER SLICE, chosen at plan time and recorded in the row: the cheapest model that does the slice well, and the effort its reasoning needs. Use this harness's models, for example: mechanical work (doc sync, renames, fixtures, config, searches) → smallest model, low effort; routine work in a known area → mid model, medium; design-heavy, cross-module, unfamiliar code, tricky bugs, ambiguous specs → large model, high; high-risk areas (money, auth, secrets, migrations, live systems) or architecture-setting slices → the strongest model, high or xhigh; the close-out → mid model, medium (large/high for a high-risk task); a verifier → a different model from the builder. Pass them on every agent start (the Agent tool's model and effort, or Workflow agent options); the command is the explicit instruction to set them. When a slice comes back wrong, raise the model (up to the ceiling) or the effort and record it in the row.
>    - THE CEILING: rank the models (e.g. haiku < sonnet < opus < fable). NO agent ever runs on a model above the conductor's own model, whatever the table, the row or a retry says: a conductor on Opus never routes a slice to Fable; it caps the row at Opus and writes the capped model into it. The conductor checks its own model at the start of each run and after any model switch. Slice agents cap their own sub-agents at their own model. "The strongest model" always means the strongest at or under the ceiling.
>    - FALLBACK: if an agent start fails because the model's credits, quota or usage limit are exhausted, or the model is unavailable, drop the ceiling one rank (e.g. Fable → Opus) for the rest of the run. Rerun that slice at once on the lower model with the same effort, rewrite every open row above the new ceiling, journal the downgrade (from, to, time, the error's first line), and continue without asking me. A transient overload gets one retry on the same model first; if even the mid model is unavailable, the slice is blocked: agent.
>    - SEQUENCE OR PARALLEL: the ready set is every open row whose After rows are done. One ready row runs in the task worktree. Several ready rows whose paths the plan says are disjoint run IN PARALLEL, each in its own worktree on a sub-branch <branch>-s<k>. A parallel agent never edits the task file: it writes its journal entry (and any owner question) to a side file <task-file-stem>.s<k>.md. After verifying, the conductor merges the sub-branch, folds the side file into the task file without reading it (cat onto the journal, sed for the row), deletes it, and commits.
>    - Set up: find the task file, work in its worktree and branch (a worktree whenever another session may share the checkout), have a fresh planning agent write the Slices table if it is missing, run the high-risk fresh-context plan review if the tier needs one and the journal has none, move the ticket to In Progress if it isn't, and settle rows left in-progress by an earlier run from git log.
>    - Loop: re-read the Slices table FROM DISK. A `blocked: owner` row reopens only when its answer is in Owner questions; a `blocked: agent` row only when the journal records what changed. Never retry a blocked row silently. Mark the ready rows in-progress, commit, start their agents, and wait.
>    - Replies: OWNER → read just that question; if it is not on the stop list, write a ruling under it and start a fresh agent; if it is, keep the row blocked. SPLIT → the agent committed part of the slice and added rows; re-read the table. DONE → verify on disk: the sha on the branch, the row done (or the side file), the journal entry, the targeted tests rerun green (exit code only). For medium and high risk, a fresh verifier agent reads the diff against the spec, writes its findings to the journal and replies "PASS <k>" or "FAIL <k>". For the close-out, check its named full-suite run in the journal, the task file in done/ and the PR open, instead of rerunning. On a gap or FAIL, a fresh fix agent pointed at the journal's findings (at most twice, on a stronger model or effort), then `blocked: agent — <why>`.
>    - Print one line per slice: `slice k/N done — <goal> — <model>/<effort> — <sha>`.
>    - Asking me: only once nothing else is ready (finish every row that doesn't depend on a blocked one first). Commit, journal, post to the ticket, then send me ONE message with every open question, its options and the agent's recommendation. Write my answer word for word under each question, reopen the rows, and resume. The fresh agent reads the answer from the file; the conductor never carries context from one agent to another.
>    - Finish: wait for CI (a red check becomes a new fix row), merge the PR yourself, move the ticket to Done, and print slices with their model/effort, the PR, the merge commit and anything I should look at after the fact. A prod deploy is never part of the loop.
>    - A compaction is safe because everything is on disk; re-read the Slices table after one. Never SendMessage a running agent (it can fork a second live copy that edits the same worktree); an agent that needs a ruling replies OWNER instead.
>    - Slice brief (put it in the command as a fill-in template): "You are delivering ONE slice of task <id> in <worktree> on <branch> (IN SEQUENCE | IN PARALLEL with …). You start cold and manage your own context: read the task file (header, Spec, Plan, Slices, Decisions, Owner questions, last two journal entries), the root AI file and the docs the plan names; prefer targeted search to reading whole files, and use your own sub-agents for wide searches. Deliver slice <k>: <goal>, and only that. Never commit to main; never merge to main. Work test-first; run this slice's targeted tests (the full suite belongs to the close-out). If the slice is too big for one context, commit what is done, add rows for the rest (After, Model, Effort filled), and reply SPLIT. Decide anything open by the nearest faithful reading of the spec and plan and record it as a deviation; never wait on the conductor. Stop only for the stop list: write the question under Owner questions as 'Q<k>.<n> (slice <k>): question | options | recommendation', set the row to blocked: owner, commit, reply OWNER. In parallel, write to the side file instead of the task file. Run long commands in the foreground in pieces under 3 minutes, or poll a log; never leave a background task to notify you. Finish with small task-id-prefixed commits, a journal entry of ≤ 300 words headed with the slice (what changed; tests with command, tree and result; deviations), the row set to done with the sha, Status overwritten, all committed (close-out only: also move the task file to done/, update docs, push, open the PR). Your reply is ONE line: DONE <k> <sha> | OWNER <k> | SPLIT <k> | BLOCKED <k>. Everything else belongs in the task file."
>
> 6. DOCUMENT IT. Write an ADR (slices run in a loop with a fresh agent each, on a model and effort per slice, in sequence or parallel; the conductor stays thin and relays questions; the agent stops only for the owner's list; which ADRs it amends). Add a "slice loop" section to the process doc. Update the Definition of Done (every slice done; AI-reviewed; merged), the prompt templates for tools without slash commands, the root AI files (add /run-slices to the command list; the same edit in all of them per the sync rule), and any bootstrap or scaffold doc that embeds copies of these files.
>
> 8. VERIFY AND SHIP. Grep again for stops; every survivor must be on the list, or name why it stays.

</details>

**Acceptance criteria** (docs task: each is checked by a grep or a gate, named in the close-out journal):
1. `docs/engineering/PROCESS.md` carries the section `## When the agent stops for the owner` with the four items, the "no longer stop" line and the "To stop" procedure, word for word, and a `## The slice loop` section.
2. `docs/tasks/TEMPLATE.md` has `## Slices` (the seven columns, the close-out as the last row) and `## Owner questions`.
3. `.claude/commands/run-slices.md` exists and implements every bullet of request §5, with the slice brief as a fill-in template.
4. `/start-task`, `/pickup`, `/adr`, `/close-session`, `/handoff` carry no owner stop of their own; each points at the stop list; `/start-task` and `/pickup` end by running `/run-slices`.
5. ADR-0080 is written and indexed; every ADR it amends has its status line updated in the same change (ADR-0027 rule).
6. The Definition of Done, `PROMPT_TEMPLATES.md`, and the three root AI files are updated; `diff` of the three root files' shared bodies is empty.
7. A final grep for `STOP|approv|confirm|wait for|sign-off|human review|owner's word|ask the developer|on confirmation` over the process files finds only stop-list items or survivors whose reason is named in the close-out journal.
8. `pnpm run check-context-budget` is green; the full gate (CI `workspace` + `desktop-shell (macos-latest)`) is green on the PR.

**Out of scope**: changing any code, CI config or release script; the deploy runbooks' 🔑 steps (they are stop-list item 1 and stay); the open tasks in `docs/tasks/active/`.

## Plan

Paths per slice (disjoint where slices run in parallel):
- **S1** `docs/engineering/PROCESS.md` — add `## When the agent stops for the owner` (verbatim from the spec; anchor `#when-the-agent-stops-for-the-owner`) right after "The one rule"; add `## The slice loop` (a short summary that points at `.claude/commands/run-slices.md` for the mechanics); Gate 2: "Owner approves before implementation" → plan committed with a Slices table, no wait; High tier's plan review is a fresh-context AI review recorded in the journal; Gate 5: "AI review first, human second" → AI review (`/code-review`), findings fixed, the agent merges on green CI; Medium tier "human review" → fresh-context AI verifier; Release rules: keep them, each named as an instance of stop-list item 1 or 3; "Conductor vs orchestrator" → rewrite around the slice loop; Definition of Done → every slice done · AI-reviewed · merged by the agent on green CI. `docs/tasks/TEMPLATE.md` — Status values, `## Slices` table with a close-out row, `## Owner questions`, Plan line "Approved before implementation" removed. `docs/tasks/README.md` — one sentence on Slices and the close-out retiring the file.
- **S2** `.claude/commands/run-slices.md` (new) — request §5 as an operating procedure, mapped to this repo (Decisions D1–D6), slice brief and verifier brief as fill-in templates.
- **S3** `.claude/commands/{start-task,pickup,adr,handoff,close-session}.md` — request §3 applied; `close-session` loses the AskUserQuestion leg selection (legs chosen from the diff, D6) and its stale "Actions dormant" premise (ADR-0058); a red gate is fixed, never weakened, and stops only under item 2.
- **S4** `docs/decisions/0080-slice-loop.md` + `docs/decisions/README.md` index line + status lines of the ADRs it amends (at least 0001; check 0041/0058 for the "leg selection is the human beat" rule).
- **S5** `docs/engineering/PROMPT_TEMPLATES.md` (a manual slice-loop and slice-brief template for tools without slash commands; no "STOP for my approval"), `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` (identical edit: `/run-slices` in the command list; rule 3's "review (AI first, human second)" → AI review, agent merges on green; a pointer to the stop list; stay under 4 KiB), `CONTRIBUTING.md` (maintainer-driven agent work is AI-reviewed and merged by the agent; outside contributors' PRs keep a maintainer review), `.github/PULL_REQUEST_TEMPLATE.md` and `.github/CODEOWNERS` comments if they promise a human sign-off for agent PRs, `docs/INDEX.md` and `docs/code-map/tooling.md` rows, `docs/lessons/process.md` if it carries a stop.
- **S6** Close-out (see Slices).

Tests: no code changes. Each slice's targeted check is `pnpm run check-context-budget` (exit 0) plus its own greps; S5 adds the root-file sync diff. The close-out runs `pnpm test` at the root as the full suite (`turbo` forced: `pnpm turbo run test --force` is not needed for a docs-only diff, but the root script runs the doc gates).

## Slices

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | PROCESS.md stop list + slice loop + gates/tiers/DoD; TEMPLATE.md Slices + Owner questions; tasks/README | — | opus | high | done | 03f537d |
| 2 | New `.claude/commands/run-slices.md` (request §5, repo-mapped) | — | opus | high | done | 226d3af |
| 3 | start-task, pickup, adr, handoff, close-session: remove stops, chain into /run-slices | 1, 2 | sonnet | medium | done | 721e9c9 |
| 4 | ADR-0080 + index + amended ADRs' status lines | 1, 2 | opus | medium | done | f5813ca |
| 5 | PROMPT_TEMPLATES, root AI files ×3, CONTRIBUTING, .github text, INDEX, code-map/tooling, lessons/process | 3, 4 | sonnet | low | done | 05aa7d2 |
| 6 | CLOSE-OUT: full suite, AI review fixed, stop grep (AC7), row done, task retired (INDEX line + delete), next-steps, journal, push, PR | 5 | sonnet | medium | done | 808b5e8 |

## Owner questions

None asked at plan time: the request settles intent; every other choice is recorded under Decisions.

## Decisions & surprises

- **D1 Ticket.** The repo has no ticket tracker (no Linear/Jira/GitHub-issue rule in the process docs). The nearest equivalent is the task file's **Status** line: "ticket In Progress" = `Status: in-progress` committed with the plan; "post to the ticket" = a journal entry; "ticket Done" = the `docs/tasks/done/INDEX.md` line, which lands with the merge.
- **D2 "Task file moved to done/".** This repo retires a finished task by adding one line to `docs/tasks/done/INDEX.md` and deleting the file (ADR-0027). The close-out does it in two commits: (a) row 6 done + closing journal entry, (b) INDEX line + `git rm` of the task file. The conductor verifies the close-out with `git show <b>^:<task path> | grep` (row, full-suite line) and the INDEX line on the branch.
- **D3 Review command.** The repo names no review command of its own; "AI review" is the Claude Code `/code-review` skill (other tools: a fresh-context review agent given the diff and the task file). Findings are fixed in the branch before the PR.
- **D4 Merge.** The `main-pr-only` ruleset requires a PR and the `workspace` + `desktop-shell (macos-latest)` checks, with 0 approvals. The agent merges with `gh pr merge --squash` once `gh pr checks` is green (squash is the repo's style; branches auto-delete).
- **D5 Models.** Ranking `haiku < sonnet < opus < fable`. This run's conductor is Opus 5.5, so the ceiling is `opus`; no row may say `fable`.
- **D6 close-session legs.** The AskUserQuestion leg selection was an owner beat (owner decision 2026-08-20). Under the stop list it goes: the agent picks `gate:local` legs from the diff using the existing recommendations, and CI is the merge gate (ADR-0058).
- **D7 Release rules stay.** npm publish, Playground/website/relay deploy, a push to `snugprotocol/spec`, a GitHub Release and a repo visibility change remain owner acts, as instances of stop-list item 1 (production, real users) or item 3 (outward-facing).
- **D8 Memory.** Request §7 (a standing-rule memory, older memories marked superseded) lives outside the repo; the conductor does it, not a slice.

## Session journal (append-only, newest last)

### 2026-12-07 — conductor (Opus 5.5) — plan
- Done: survey (process doc, template, 7 commands, root files + sync rule, ADR folder, CONTRIBUTING, `.github/`, budgets gate, memory); worktree and branch; this task file with Spec, Plan, Slices, Decisions.
- Owner stops found before the change: `start-task.md:2,13` (stop for plan approval); `pickup.md:10` (on confirmation); `adr.md:9-10` (draft for approval); `close-session.md:21` (AskUserQuestion leg selection) and `:37` (red gate STOP); `PROCESS.md:15` (owner approves plan), `:24` (human review second), `:39` (Medium: human review), `:55` (DoD: approved plan, reviewed); `PROMPT_TEMPLATES.md:17` (STOP for my approval), `:20-23` (plan approved); `TEMPLATE.md:22` (approved before implementation); root files rule 3 "review (AI first, human second)"; `CONTRIBUTING.md:25` (human maintainer review second). Kept by design: release/deploy owner asks (stop-list items 1/3).
- Gate constraints: `docs/next-steps.md` is 165,829 B against a 168,960 B legacy ceiling (prune as much as is added); root AI files ≤ 4 KiB (≈ 800 B headroom each).
- Next step: `/run-slices` — slices 1 and 2 in parallel.

### 2026-12-07 — slice 1 (opus/high)
- Done (dd6c63d): `docs/engineering/PROCESS.md` — `## When the agent stops for the owner` right after "The one rule", spliced verbatim from the spec quote (blank lines added only for rendering), plus a line that it is the only stop list; Gate 1 batches only item-4 questions; Gate 2 commits the plan with a Slices table, sets Status in-progress and runs the loop (High: fresh-context AI plan review in the journal); Gate 5 AI review → fix → PR → agent squash-merges on green CI, never push to main; Gate 6 the close-out retires the task file before the merge; `## The slice loop` replaces "Conductor vs orchestrator" (summary linking `.claude/commands/run-slices.md`); Medium/High tiers get a fresh AI verifier per slice; release rules kept, mapped to items 1/3; DoD rewritten. `docs/tasks/TEMPLATE.md` — `## Slices` (seven columns, statuses, close-out last row), `## Owner questions`, Plan line without approval. `docs/tasks/README.md` — the close-out retires the file before the merge.
- Checks (tree dd6c63d): `pnpm run check-context-budget` → exit 0. AC1/AC2 script (7 owner lines matched verbatim against the spec; slice-loop heading + link; Slices header, CLOSE-OUT last row; Owner questions) → exit 1 before the edits, exit 0 after. Stop-word grep (AC7 pattern) over the three files: survivors are the owner's own "no longer stop" line and High tier's "self-sign-off" (the agent's own journal sign-off, not an owner stop).
- Deviations: (a) intro line "humans own … verification" → "AI does the implementation, the review and the merge; the owner owns intent and the stop list" (it contradicted the new gates). (b) Template Status values `planned` and `in-review` dropped (the plan commit is in-progress; D1). (c) Journal heading template accepts `slice k (model/effort)`. (d) `.gitignore` carries an uncommitted `/graft/` line from local trail setup; left unstaged on purpose.

### 2026-12-07 — slice 1 verifier (sonnet/medium)
PASS

1. No gaps found. Checked against the spec and the diff:
   - Check 1: PROCESS.md:13-20 matches the owner's section 2 word for word, covering the four items, the "These no longer stop" line and the "To stop" procedure. Line 22 is an added pointer sentence, not a change to the quoted text.
   - Check 2: every change in the S1 bullet is present (Gate 2 at :25, Gate 5, the Medium and High tiers at :59-60, the release rules at :66, the slice loop section at :44-49 with the run-slices link, the Definition of Done). The old "Conductor vs orchestrator" section is removed and replaced by the slice loop section.
   - Check 3: TEMPLATE.md has the seven columns, the close-out as the last row, `## Owner questions` with the Q form, and no "approved before implementation".
   - Check 4: the only stops left are the release rules, which line 66 ties to items 1 and 3. No constraint, security rule, test-first rule or never-weaken-a-test rule was dropped.
   - Check 5: `node scripts/check-context-budget.mjs` exits 0.
2. Nit, not a gap: the TEMPLATE.md close-out row is brief on D2's two-commit split; it is covered by Decisions.

### 2026-12-07 — slice 2 (opus/high)
- **Changed**: new `.claude/commands/run-slices.md` (conductor procedure, §1–§9; stop list referenced by anchor and item number only). Mapping of request §5 bullets to sections:
  - thin conductor, state-only reads → header + §1 (one-liners)
  - one fresh agent, one-line reply → §4.6, §5 (first line only)
  - model/effort per slice, raise on wrong → §2.1–2.3
  - ceiling → §2.4, §3.0
  - fallback → §2.5
  - sequence or parallel, side files, fold → §4.4–4.5, §6
  - set up → §3
  - loop → §4
  - replies (OWNER/SPLIT/DONE/verifier/close-out/fix) → §5
  - print line per slice → §5.7
  - asking the owner → §7
  - finish → §8
  - compaction, never SendMessage → §4 (closing paragraph)
  - slice brief template → §9.1 (+ verifier §9.2, fix agent §9.3)
- **Tests**: `pnpm run check-context-budget` · tree 68d3d45 · exit 0
- **Tests**: one-liners (row sed, ready-set awk, test-line awk, fold, question and split-row inserts) run on a scratch copy of the task file → expected output
- **Deviations**:
  - Journal entries carry `- **Tests**:` / `- **Deviations**:` marker lines (close-out: `- **Full suite**:`) so the conductor can grep the commands to rerun without reading the entry.
  - A red CI check after the close-out: `git revert` of commit (b), a fix row above the close-out, which reruns last (keeps the close-out the last row).
  - A parallel slice is verified on its sub-branch before the merge; on OWNER the conductor folds the side file and moves the `Q<k>.<n>` line into Owner questions.
  - A reply that is not one of the four forms counts as BLOCKED.
  - The mapping cites ADR-0080 (slice 4 writes it).
  - Split-row insertion reads rows from a file: BSD awk rejects a newline in `-v`.

### 2026-12-07 — slice 2 verifier (sonnet/medium)
PASS

Checked every §5 bullet against `.claude/commands/run-slices.md`, the D1–D6 mapping, the stop-list pointer, the shell one-liners and the budget gate. No missing or contradicted requirement. No broken one-liner.
- The row sed, ready-set awk, Owner-questions sed, Plan-path grep, `\|` grep, close-out After sed, question insert and split-row insert were run on a scratch copy of the task file under macOS BSD sed/awk/grep and zsh. All gave the expected output.
- `node scripts/check-context-budget.mjs` exits 0.

Nits (not failures):
1. run-slices.md:106 "none: stop and say so" is a stop the command invents, while :11 says it adds none. Reword it as `blocked: agent` or "report and end the run".
2. run-slices.md:10 and :255 link to `PROCESS.md#when-the-agent-stops-for-the-owner`. That anchor does not exist on this branch until slice 1 merges. Re-check it at the fold.
3. run-slices.md:99 says "mid model" is `sonnet`. Fine, but state it as the mid rank so a changed ranking does not break it.
4. run-slices.md:200 puts the folded journal after a blank line only. This relies on the journal being the last section, as the template has it. The assumption is recorded, so it is acceptable.
5. run-slices.md:60 and :208 use `#` as the sed delimiter, which breaks if a status contains `#`. The warning is stated at :59 for the status cell only; :208's `<after list>` is digits and commas, so it is safe.

### 2026-12-07 — slice 3 (sonnet/medium)

**Changed.** `.claude/commands/{start-task,pickup,adr,handoff,close-session}.md` rewritten per request §3. Each points at `docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner` and carries no stop. start-task: bind id / search / create with no confirmation, item-4 questions only (one batch), Slices table with model/effort capped at the session's model, commit, Status `in-progress`, print plan ≤ 15 lines without waiting, then `/run-slices`; risk-tier escalation and ADR-0079 reading list kept. pickup: no confirmation, lost-context check kept, runs `/run-slices` if rows are open. adr: approval step dropped, ADR-0027 status-line rule added. handoff: no stop; summary mentions Slices rows and next ready row. close-session: AskUserQuestion removed (legs from the diff, D6); dormant-Actions premise replaced with ADR-0058 (CI live, required checks, PR ruleset); merge after `gh pr checks --watch` green then `gh pr merge --squash`; red gate fixed in-branch, stops only under item 2. `model:` pin, journal/lessons/docs/memory/retire/return-to-main/closing sentence kept.

**Checks.**
- `node scripts/check-context-budget.mjs` (slice worktree) — exit 0, 35 targets OK.
- `grep -n -i -E 'STOP|approv|confirm|wait for|sign-off|on confirmation|AskUserQuestion' .claude/commands/{start-task,pickup,adr,handoff,close-session}.md` — surviving hits, all pointers or "not a stop":
  - adr:7, pickup:7, start-task:7, handoff:7, close-session:17 — pointer to the stop list.
  - adr:7 "needs no approval"; start-task:13 "not approved" — says there is no approval.
  - pickup:11 "No confirmation is needed; stating it is not a stop"; start-task:9 "No confirmation either way"; close-session:93 "No confirmation is required" — explicit non-stops.
  - start-task:10 "item 4 questions" — stop-list item 4.
  - start-task:14 "Do NOT wait ... not a stop" — explicit non-stop.
  - close-session:34 "Stop ... item 2" — stop-list item 2.
  - close-session:92 "Wait for CI" — waiting on CI, not on the owner.
  - close-session:100 "Confirm the merge landed" — verification, not owner confirmation.

**Deviations.** None of substance. In close-session the leg list also maps `release` to release config/script changes (the old text had no diff rule for it).

### 2026-12-07 — slice 3 verifier (opus/medium)
PASS

Checks 1–7 hold against request §3, AC4, the S3 bullet and D1/D3/D4/D6. Each of the five commands points at `PROCESS.md#when-the-agent-stops-for-the-owner` (the anchor exists at PROCESS.md:11). Every grep survivor is a pointer to the list, an explicit non-stop, item 2 (close-session:34), item 4 (start-task:10), a wait on CI (:92) or a verification step (:100). No constraint was dropped: C1/C2 auto-escalation, ADR-0079 reading list, TDD test-first, spec-sync, never weakening a test, never pushing to main, journal, lessons, docs, memory, retire-before-commit, the budget gate, return to main, the closing sentence and the `model:` pin are all still there.

Nits (not failures):
1. start-task.md:13 says "Commit the plan and set Status to in-progress". Status should be set before the commit, or the commit misses it. Reorder the words.
2. close-session.md:94: after a red CI check is fixed and pushed, the text does not say to watch CI again before merging. It is implied, but state it.
3. close-session.md:28: the new `release` leg rule ("release config or scripts") has no source in the old text. The builder notes this as a deviation, and it is harmless.

### 2026-12-07 — slice 4 (opus/medium)
- **Changed**: new `docs/decisions/0080-slice-loop.md` (Context, seven-point Decision, Alternatives, Consequences; the stop list is linked by anchor, not restated). Added the 0080 index line to `docs/decisions/README.md`.
- **Amended ADRs** (status line only, ADR-0027 rule; index lines given a status):
  - **0001**: the process. Verification and the merge are no longer a human beat. The PROCESS.md intro "humans own … verification" and Gate 5 "AI first, human second" derive from it.
  - **0041**: §2 "the user selects legs per merge at `/close-session` … under direct human control". The agent now picks the legs from the diff (D6).
- **Checked, not amended**:
  - 0058 has no human-merge or leg-selection rule. 0080 relies on its required CI.
  - 0047, 0054, 0064 and other "explicit ask" release rules stay, as stop-list items 1 and 3 (D7).
  - "Owner approved the plan" in 0004–0079 status lines records history, not a standing rule.
  - The "human review" in 0017 and 0022 is about product templates, not process.
  - 0027's retirement rule is unchanged.
- **Tests**: `node scripts/check-context-budget.mjs` · tree s4 HEAD · exit 0
- **Tests**: `git diff 174f937 --stat` → only `docs/decisions/{0001,0041,0080,README}` + this side file
- **Tests**: `git diff 174f937 -- docs/decisions/0001* docs/decisions/0041*` → one status line each
- **Deviations**:
  - The brief's `git diff d35bd01 --stat` also lists slices 1–2, which merged after d35bd01. The check was run against this sub-branch's base, 174f937.
  - 0041's status is a multi-line block. The amendment is appended to its last status line, so only that line changes.
  - The 0001 index line now also names the earlier 0027 amendment, which was missing.
  - ADR-0080 carries an `Amends:` header line. The template has none; it follows 0076/0077 practice.

### 2026-12-07 — slice 4 verifier (sonnet/medium)
PASS

1. No gaps. Check 1: ADR-0080 has Status/Date/Task, Context, Decision, Alternatives, Consequences (32 lines, 4.8 KB). Decision points 1-7 cover fresh agent per slice, model/effort with ceiling and fallback, sequence or parallel, thin conductor, stop list (linked by anchor to PROCESS.md, not restated), merge on green CI, High-tier fresh-context plan review, and an `Amends:` line (0001, 0041).
2. Check 2: 0001 and 0041 each change one status line only. Both are justified: 0001 for the human-merge process, 0041:47 "direct human control" for the leg selection. In the grep of docs/decisions, "owner approved the plan" in 0018/0019/0026/0028/0029/0038/0039/0061/0065/0068/0078 is history, and "human review" in 0017/0022 concerns product templates. 0076:125 (owner pushes the spec) stays as stop-list item 1 or 3. No missed amendment.
3. Check 3: README 0080 line sits in order after 0079. The 0001 and 0041 annotations match their files.
4. Check 4: `node scripts/check-context-budget.mjs` exits 0.

Nits: (a) 0041's amendment is appended inside a long status block, so its README annotation is the more visible one. (b) The `Amends:` header is not in the template, per the builder's deviation note.

### 2026-12-07 — slice 5 (sonnet/low)
- **Changed**: PROMPT_TEMPLATES (manual start prompt without the approval stop, conductor prompt, copyable slice brief pointing at run-slices.md, Verify with AI review/merge on green CI); CLAUDE/AGENTS/GEMINI rule 3, stop-list pointer, `/run-slices`; CONTRIBUTING AI-review bullet; CODEOWNERS comment only (no rule line); INDEX PROCESS row; code-map/tooling row; SPEC_SYNC line 3 names stop-list items 1 and 3.
- **Checks**: root-file diff of tails empty; sizes 3427/3404/3406 B (< 4096); `node scripts/check-context-budget.mjs` exit 0 (35 targets OK), tree snug-slice-loop.
- **Deviations**: PULL_REQUEST_TEMPLATE has no sign-off promise, unchanged. INDEX lists ADRs only via decisions/README, so no ADR-0080 row added. lessons/process.md, README, tasks/README, TDD: no contradicting stops (README "human-approved" is the product ceiling). .gitignore modified locally, not committed.

### 2026-12-07 — slice 5 verifier (opus/medium)
**PASS**
- Checks: no "STOP for my approval"/"Plan approved" in PROMPT_TEMPLATES; manual start (plan + Slices, commit, go), conductor prompt and slice brief match run-slices.md §9.1 reply format; Verify = AI review, fix, PR, merge on green CI, stop-list pointer. Root shared bodies identical (CLAUDE/AGENTS/GEMINI), 3427/3404/3406 B; `/run-slices` listed; rule 3 drops human review; rule 4 and C1–C5 unchanged. CODEOWNERS: comment lines only. CONTRIBUTING keeps the outside-contributor maintainer review. PR template, lessons/process.md: no contradicting stop. `node scripts/check-context-budget.mjs` exit 0.
- Nits (no FAIL):
  1. docs/engineering/PROMPT_TEMPLATES.md:13 — manual start prompt omits "print the plan in ≤ 15 lines" (request §3) and the one-batch item-4 question rule.
  2. docs/engineering/PROMPT_TEMPLATES.md:34 — short slice brief omits "never commit/merge to main", IN SEQUENCE/PARALLEL and the side-file rule; mitigated by the pointer at :41 to run-slices.md.

### 2026-12-07 — slice 6 close-out (sonnet/medium)
- **Full suite**: `pnpm test` (Node 22.13.1) on tree e307159, exit 0. Full suite: exit 0 on e307159 (next-steps edit 808b5e8 is docs-only; `node scripts/check-context-budget.mjs` exit 0 after it, next-steps 163,170 of 168,960 B).
- **AI review (D3)**: fresh sonnet reviewer on `git diff origin/main...HEAD`: NONE. It noted one broken link, `docs/code-map/tooling.md` to `runbooks/publish-starters.md`, which exists unchanged on origin/main, so it is out of scope and not fixed here.
- **AC status**: AC1 PROCESS.md stop list and slice-loop sections present; AC2 TEMPLATE Slices and Owner questions present; AC3 run-slices.md exists; AC4 five commands point at the stop list, start-task and pickup chain into /run-slices; AC5 ADR-0080 indexed, 0001 and 0041 status lines updated; AC6 root files' shared bodies identical, 3.4 KB each; AC7 grep below; AC8 budget green locally, CI gate runs on the PR.
- **AC7 survivors** (all fine, no contradictions): commands adr:7, close-session:17, handoff:7, pickup:7, start-task:7, run-slices:9-11, CLAUDE/AGENTS/GEMINI:22, PROMPT_TEMPLATES:18,19,29,54, TEMPLATE:35, PROCESS:11-22 = pointers to or the list itself; close-session:34, run-slices:187, :254 = item 2 and the blocked-owner procedure; close-session:92-94,100, run-slices:226 = wait for CI and merge with no confirmation; run-slices:23 = "0 approvals" ruleset fact; run-slices:106,135,141 = wait for parallel slices or missing task id; start-task:9,13,14 and pickup:11 = "not approval, do not wait"; PROCESS:25,47 = item 4 questions batched; PROCESS:60,66,68,69 = High-tier C1/C2 and release rules (items 1 and 3); SPEC_SYNC:3 = "human-readable"; CODEOWNERS:8 = outside-PR maintainer review; security.md:3 and ci.yml = unrelated wording.
- **Deviations**: next-steps prune took the shipped stage-0 narrative of the 2026-08-24 entry down to its open follow-ups.
