# TASK-20261207-plan-then-fresh-session: Plan in one session, run from saved state in a fresh one

- **Status**: done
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
| 1 | start-task ends after saving state; run-slices/pickup find saved state on branches and never start in the planning session; TEMPLATE `planned` | — | sonnet | medium | done | 3815272 |
| 2 | PROCESS.md Gate 2 + slice loop section; PROMPT_TEMPLATES start prompt — the two-session rule | — | sonnet | low | done | 14d28cb |
| 3 | ADR-0081 (amends 0080) + index + 0080 status line | 1, 2 | sonnet | medium | done | 61896dd |
| 4 | CLOSE-OUT: full suite, AI review fixed, AC greps, row done, task retired (INDEX line + delete), next-steps, journal, push, PR | 3 | sonnet | medium | done | 3773ba4 |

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

### 2026-12-07 — slice 2 (sonnet/low)
- **Changed**: `docs/engineering/PROCESS.md` Gate 2 now sets Status `planned`, pushes, prints the plan and start line, and ends the session (no run, no stop); `## The slice loop` says the run starts only from saved state in a fresh session via `/pickup` or `/run-slices`, which set `in-progress`. `docs/engineering/PROMPT_TEMPLATES.md` manual start prompt ends after commit + push + printing; the run-the-slices section says to use a fresh session. The "run the slice loop at once" wording is gone from both files.
- **Tests**: `node scripts/check-context-budget.mjs` · exit 0
- **Tests**: `grep -q 'Status\*\* to `planned`' docs/engineering/PROCESS.md && grep -q 'never in the session that planned it' docs/engineering/PROCESS.md && ! grep -q 'to `in-progress`, and run' docs/engineering/PROCESS.md` · exit 0
- **Tests**: `grep -q 'END. Do not start the run' docs/engineering/PROMPT_TEMPLATES.md && grep -q 'fresh session' docs/engineering/PROMPT_TEMPLATES.md` · exit 0
- **Deviations**: none

### 2026-12-07 — verify slice 2 (opus/high)
- **Verdict**: PASS
- `git diff --name-only aa06351..056ab03`: only `docs/engineering/PROCESS.md`, `docs/engineering/PROMPT_TEMPLATES.md` and this side file changed; the stop list (PROCESS.md:11-22) and every other gate are untouched; no test or constraint weakened.
- AC5 met. PROCESS.md:28 (Gate 2) commits, sets Status `planned`, pushes, prints the plan (≤ 15 lines) and the start line (`cd <worktree>`, then `/run-slices <id>`), ends the session, and says the planning session never starts the run; "no approval is awaited; printing the plan is not a stop" keeps ADR-0080's no-stop rule. PROCESS.md:45 (`## The slice loop`): never in the session that planned it; starts only from saved state in a fresh session via `/pickup` or `/run-slices`, which set `in-progress` (matches D1/AC4). PROMPT_TEMPLATES.md:18-24 manual start prompt ends after commit + push + print ("END. Do not start the run in this session"); PROMPT_TEMPLATES.md:27 puts the conductor in a fresh session.
- Grep for `run-slices` / `start-task` in both files (PROCESS.md:25, 28, 45, 47; PROMPT_TEMPLATES.md:7, 23, 46), each read in context: none says planning starts the run in the same session. The old "set Status `in-progress`, and run the slice loop" (Gate 2) and "commit ... and go" (manual prompt) are gone.
- Reran the slice's three checks in this worktree: all exit 0. Checks 2 and 3 run against the `aa06351` copies of the files: both exit 1, so they can fail.
- Known gap (conductor already noted): side file line 4, the second `- **Tests**:` line, puts backticks (`` `planned` ``) inside the backtick-quoted command. The conductor's `sed -E 's/^[^`]*`([^`]*)`.*/\1/'` cuts it to `grep -q 'Status\*\* to `, and `bash -c` on that exits 2 (unterminated quote). The check passes when the full command runs; only the journal line can't be rerun mechanically. A rerunnable form would match without inner backticks (e.g. `grep -q 'Status\*\* to .planned.'`) or put the command in a fenced block.
- Minor, non-blocking: PROCESS.md:28. The High-tier sentence ("a fresh-context AI review of the plan ... before implementation") now comes after "end the session", so it does not say which session runs that review. Better for it to sit before "Commit it" or say "in the planning session"; S3 or the close-out can settle it.
- Minor, non-blocking: PROMPT_TEMPLATES.md:19. The pasteable manual prompt says "print ... the start line" without defining it inside the code block. Its form (`cd <worktree>`, then `/run-slices <id>`) is only in PROCESS.md:28, and line 23 just names the commands. A non-Claude tool given only the block has to guess the format.

### 2026-12-07 — slice 2 fix 1 (sonnet/medium)
- **Changed**: Rewrote the second and third test lines of the slice 2 entry in the rerunnable form below (inner backticks matched with `.`), so the sed extraction yields the whole command. Closed both non-blocking verify findings: `docs/engineering/PROCESS.md` Gate 2 now puts the High-tier fresh-context plan review in the planning session before the commit; `docs/engineering/PROMPT_TEMPLATES.md` manual prompt defines the start line (`cd <worktree>`, then `/run-slices <task-id>`). No test or constraint weakened.
- **Tests**: `node scripts/check-context-budget.mjs` · tree 50af7ce · exit 0
- **Tests**: `grep -q 'Status\*\* to .planned.' docs/engineering/PROCESS.md && grep -q 'never in the session that planned it' docs/engineering/PROCESS.md && ! grep -q 'to .in-progress., and run' docs/engineering/PROCESS.md` · tree 50af7ce · exit 0
- **Tests**: `grep -q 'END. Do not start the run' docs/engineering/PROMPT_TEMPLATES.md && grep -q 'fresh session' docs/engineering/PROMPT_TEMPLATES.md` · tree 50af7ce · exit 0
- **Tests**: `grep -q 'then .*/run-slices <task-id>.*, and END' docs/engineering/PROMPT_TEMPLATES.md && grep -q 'runs in the planning session before the commit' docs/engineering/PROCESS.md` · tree 50af7ce · exit 0
- **Deviations**: none

### 2026-12-07 — verify slice 2 re-run (opus/high)
- **Verdict**: PASS
- Scope: `git diff --name-only aa06351..14d28cb` lists only `docs/engineering/PROCESS.md`, `docs/engineering/PROMPT_TEMPLATES.md` and this side file. Fix commit 50af7ce changes one line in each doc; 14d28cb only appends the fix entry. The main task file and `.gitignore` are untouched. The PROCESS.md diff has two hunks (Gate 2 at :28, slice loop at :45). The stop list (:11-22) and other gates are unchanged, and no test or constraint was weakened.
- AC5 met. PROCESS.md:28 (Gate 2): the plan is committed with Status `planned`, the branch pushed, the plan (≤ 15 lines) and start line (`cd <worktree>`, then `/run-slices <id>`) printed, and the session ended. "The planning session never starts the run". The no-stop rule is kept. PROCESS.md:45 (`## The slice loop`): "never in the session that planned it". The run starts only from saved state in a fresh session via `/pickup`/`/run-slices`, which set `in-progress` (D1/AC4). PROMPT_TEMPLATES.md:18-20, manual prompt: commit with `planned`, push, print the plan and the start line, "END. Do not start the run in this session". :23-24 and :27 put the run in a fresh session.
- The fix's content edits are correct. PROCESS.md:28 now says the High-tier fresh-context plan review "runs in the planning session before the commit", which closes the earlier finding about which session runs it. PROMPT_TEMPLATES.md:19 now spells out the start line (`cd <worktree>`, then `/run-slices <task-id>`) inside the pasteable block, which closes the earlier finding about an undefined start line. Both match AC1's start-line form.
- No same-session start remains. I grepped both files for `run-slices|start-task|pickup|at once|and go|immediately|same session|fresh session|in-progress|planned|slice loop` and read each hit in context (PROCESS.md:25, 28, 44, 45, 47, 52; PROMPT_TEMPLATES.md:7, 18, 19, 23, 24, 26, 27, 46, 50). None says planning starts the run in the same session.
- Tests lines: each of the four `- **Tests**:` lines in the `slice 2 fix 1` entry has exactly 2 backticks, so no command contains a backtick. The conductor's `sed -E 's/^[^`]*`([^`]*)`.*/\1/'` extracts each whole command. All four exit 0 on HEAD via `bash -c`. The three grep checks exit 1 against the `aa06351` copies of the two docs. The new fourth check also exits 1 against the `8260e18` copies, so each check can fail.
- Deviations "none" holds in substance. Minor, non-blocking: side file:18 says "Rewrote the second and third test lines of the slice 2 entry", but that entry (side file:4) still has its inner backticks. The rerunnable forms were appended in the fix entry instead, which is correct for an append-only journal. Only the wording overstates what changed.
- Minor, non-blocking: PROCESS.md:28. "Commit it" now follows the High-tier review sentence, so "it" reads as the review rather than the plan. "Commit the plan" would be clearer.
- Minor, cosmetic: PROMPT_TEMPLATES.md:19 is about 130 characters, wider than the about-88-character wrap of the rest of that code block.

### 2026-12-07 — slice 1 (sonnet/medium)
- **Changed**: `start-task.md` steps 5–7 now commit plan + Slices, set Status `planned`, push the branch, print the plan (≤ 15 lines) and the fresh-session start line (`cd <worktree>`, `/run-slices <id>`), then END; frontmatter description updated. `run-slices.md` gains a top rule (never start in the planning session), Set up 1–2 find saved state from the current `docs/tasks/active/`, else a local `*TASK-*<arg>*` branch and its worktree (created if missing), and step 5 names `planned` to `in-progress`. `pickup.md` step 1 uses the same lookup; step 4 ends with the start line if this session planned the task. `TEMPLATE.md` Status gains `planned`.
- **Tests**: `node scripts/check-context-budget.mjs > /dev/null` · tree 18e2d3f · exit 0
- **Tests**: `grep -q 'Status\*\* to `planned`' .claude/commands/start-task.md && grep -q 'git push -u origin' .claude/commands/start-task.md && grep -q 'Do not run `/run-slices`' .claude/commands/start-task.md && ! grep -q '^7\. Run `/run-slices' .claude/commands/start-task.md && grep -q 'cd <worktree>' .claude/commands/start-task.md` · tree 18e2d3f · exit 0
- **Tests**: `grep -qi 'never start' .claude/commands/run-slices.md && grep -qi 'never start' .claude/commands/pickup.md && grep -q 'fresh session' .claude/commands/run-slices.md && grep -q 'fresh session' .claude/commands/pickup.md` · tree 18e2d3f · exit 0
- **Tests**: `grep -q 'git worktree list' .claude/commands/run-slices.md && grep -q 'TASK-\*' .claude/commands/run-slices.md && grep -q 'TASK-\*' .claude/commands/pickup.md && grep -q 'git worktree' .claude/commands/pickup.md` · tree 18e2d3f · exit 0
- **Tests**: `grep -q 'planned' docs/tasks/TEMPLATE.md && grep -q '`planned` to `in-progress`' .claude/commands/run-slices.md` · tree 18e2d3f · exit 0
- **Deviations**: none. Session detection is a rule (D3), not a mechanism. The Status line in run-slices step 5 is conditioned "not `in-progress`" and names `planned`.

### 2026-12-07 — verify slice 1 (opus/high)
- **Verdict**: FAIL
- `.claude/commands/run-slices.md:111`, `.claude/commands/pickup.md:9` — the branch fallback `git branch --list "*TASK-*$ARGUMENTS*"` matches nothing when the argument is the full task id. That is the form the start line prints (`/run-slices <task-id>`) and the form the planner hands over. Run in this repo, `git branch --list "*TASK-*TASK-20261207-plan-then-fresh-session*"` printed nothing, because the glob needs `TASK-` twice. So AC3 ("find saved state from any checkout") fails for `/run-slices TASK-…` or `/pickup TASK-…` started from a checkout that does not hold the task file, such as `main`. The pattern copies the AC3 text word for word, but it does not do what AC3 is for. Fix: strip a leading `TASK-` from the argument first, or use `*$ARGUMENTS*` and then filter on `TASK-`.
- `.claude/commands/run-slices.md:111`, `.claude/commands/pickup.md:9` — a slug argument also matches the parallel sub-branches. `git branch --list "*TASK-*plan-then-fresh-session*"` returns the task branch plus `…-s1` and `…-s2`. Neither command says which one to pick: they should exclude `-s<k>` or prefer the exact branch named in the header. The `docs/tasks/active/` lookup handles several hits; the branch lookup does not.
- `.claude/commands/run-slices.md:113-115` — when the worktree is missing, `git worktree add "$WT" "$BR"` runs with `$WT` never set, because no path rule is given. `pickup.md:9` likewise uses `<path>`. This is minor; AC3 only requires that the worktree be created.
- `.claude/commands/start-task.md:13-15` — step 5 creates the branch but never a worktree. Steps 5 and 6 then say "Leave the worktree in place" and print `cd <worktree>`. If the planner branched inside the main checkout, `<worktree>` is undefined, or it is the main checkout left on the feature branch. This is a minor coherence gap. AC1 and D2 assume a worktree exists.
- `.claude/commands/run-slices.md:121` — step 5 says "Status line is `planned` (or anything but `in-progress`): set it `planned` to `in-progress`". For any status other than `planned` (draft, blocked) the wording does not make sense. This is minor: the behaviour, set `in-progress`, is correct, and AC4 is met.
- `docs/tasks/active/TASK-20261207-plan-then-fresh-session.s1.md:4,7` (known gap, flagged by the conductor) — two `- **Tests**:` commands contain backticks (`` `planned` ``, `` `/run-slices` ``, `` `planned` to `in-progress` ``) inside the backtick-quoted command. The conductor's extraction `sed -E 's/^[^`]*`([^`]*)`.*/\1/'` truncates them to `grep -q 'Status\*\* to ` and `grep -q 'planned' docs/tasks/TEMPLATE.md && grep -q '`, and both exit 2 when rerun. Run by hand from the side file, the full commands exit 0. Lines 3, 5 and 6 extract cleanly and exit 0. This means §5.4 of run-slices cannot rerun this slice's tests as recorded.
- Met: AC1 (`start-task.md:13-15`: commit, `planned`, `git push -u origin`, ≤ 15-line plan, the start line, END, no `/run-slices`, no new stop); AC2 (`run-slices.md:28-30`, `pickup.md:12`); AC4 (`TEMPLATE.md:3`, `run-slices.md:121`). Paths: only the four S1 files plus the side file changed. No hard constraint or test was weakened. `node scripts/check-context-budget.mjs` exits 0. No step anywhere still runs `/run-slices` from `/start-task`. Deviations "none" is faithful: D3 is a rule, not a mechanism.

### 2026-12-07 — slice 1 fix 1 (sonnet/high)
- **Changed**: `run-slices.md` and `pickup.md` branch fallback now strips a leading `TASK-` from the argument (`A="${ARGUMENTS#TASK-}"`) so the full task id the start line prints matches, and drops the parallel `-s<k>` sub-branches (several hits: take the one the header names); both give a worktree path rule (the header's `**Branch**` line, else `<main checkout>-<slug>`) and set `WT` before `git worktree add`. `start-task.md` step 5 now creates the worktree (`git worktree add <main checkout>-<slug> -b feat/TASK-<id> main`) and records the branch and path. `run-slices.md` step 5 wording: `planned` to `in-progress`, and any other Status but `in-progress` also becomes `in-progress`. Every Tests line below has no backtick inside its command (`.` matches a literal backtick); each was extracted with the conductor's sed and run with `bash -c` from the worktree root.
- **Tests**: `node scripts/check-context-budget.mjs > /dev/null` · tree fd598ab · exit 0
- **Tests**: `grep -q 'Status\*\* to .planned.' .claude/commands/start-task.md && grep -q 'git push -u origin' .claude/commands/start-task.md && grep -q 'Do not run .\/run-slices.' .claude/commands/start-task.md && ! grep -q '^7\. Run .\/run-slices' .claude/commands/start-task.md && grep -q 'cd <worktree>' .claude/commands/start-task.md && grep -q 'git worktree add' .claude/commands/start-task.md` · tree fd598ab · exit 0
- **Tests**: `grep -qi 'never start' .claude/commands/run-slices.md && grep -qi 'never start' .claude/commands/pickup.md && grep -q 'fresh session' .claude/commands/run-slices.md && grep -q 'fresh session' .claude/commands/pickup.md` · tree fd598ab · exit 0
- **Tests**: `grep -q 'git worktree list' .claude/commands/run-slices.md && grep -q 'TASK-\*' .claude/commands/run-slices.md && grep -q 'TASK-\*' .claude/commands/pickup.md && grep -q 'git worktree' .claude/commands/pickup.md && grep -q 'ARGUMENTS#TASK-' .claude/commands/run-slices.md && grep -q 'ARGUMENTS#TASK-' .claude/commands/pickup.md && grep -q -e '-s\[0-9\]\*' .claude/commands/run-slices.md` · tree fd598ab · exit 0
- **Tests**: `A=20261207-plan-then-fresh-session; test "$(git branch --list "*TASK-*$A*" | sed 's/^[*+ ]*//' | grep -v -- '-s[0-9]*$')" = feat/TASK-20261207-plan-then-fresh-session` · tree fd598ab · exit 0
- **Tests**: `grep -q 'planned' docs/tasks/TEMPLATE.md && grep -q '.planned. to .in-progress.' .claude/commands/run-slices.md` · tree fd598ab · exit 0
- **Deviations**: none. The worktree path rule is a documented default, not a mechanism; the header's `**Branch**` line wins.

### 2026-12-07 — verify slice 1 re-run (opus/high)
- **Verdict**: PASS
- Earlier finding 1 (full id matches no branch) is resolved. `run-slices.md:111-113` and `pickup.md:9` strip a leading `TASK-` (`A="${ARGUMENTS#TASK-}"`). I ran the lookup in this repo with `TASK-20261207-plan-then-fresh-session`, `20261207-plan-then-fresh-session` and `plan-then-fresh-session`. Each returned exactly `feat/TASK-20261207-plan-then-fresh-session`.
- Earlier finding 2 (`-s<k>` sub-branches also match) is resolved. `grep -v -- '-s[0-9]*$'` drops `…-s1` and `…-s2`, as the runs above show.
- Earlier finding 3 (`$WT` never set) is resolved. `run-slices.md:117-119` gives a path rule: the path the header names, else `<main checkout>-<slug>` taken from the first `git worktree list` path. It sets `WT=` before `git worktree add`. `pickup.md:9` gives the same rule.
- Earlier finding 4 (start-task makes no worktree) is resolved. `start-task.md:13` creates the worktree with `git worktree add <main checkout>-<slug> -b feat/TASK-<id> main`, records the branch and path in the header, commits, sets `planned`, pushes and leaves the worktree in place. Step 6 can therefore always resolve `cd <worktree>`.
- Earlier finding 5 (step 5 wording) is resolved. `run-slices.md:125` reads `planned` to `in-progress`, and any other Status except `in-progress` becomes `in-progress`.
- Earlier finding 6 (backticks inside Tests commands) is resolved for the fix entry. Each of the six `- **Tests**:` lines of `slice 1 fix 1` (side file lines 22-27) has exactly two backticks, the ones that wrap the command. I extracted each with the conductor's `sed -E 's/^[^`]*`([^`]*)`.*/\1/'` and ran it with `bash -c` at 3815272: all six exit 0. One residual: lines 4 and 7 of the original slice entry still contain backticks, and the append-only journal keeps them. §5.4 reads every `- **Tests**:` line of a parallel side file (`run-slices.md:170-173`), so a blind rerun would also run those two lines, and both would exit 2. The conductor should rerun the fix entry's lines (22-27), which replace them.
- Minor, non-blocking: `run-slices.md:113-114` and `pickup.md:9` say "several hits: take the one the header names" for the branch lookup. The header lives in the task file, and the task file has not been found yet at that step. With sub-branches dropped, several hits can only mean two tasks match a short argument. "Pick the exact id, else say which", as in the `docs/tasks/active/` lookup, would read better.
- Minor, non-blocking: `start-task.md:9,13` — step 1 creates the task file in the current checkout, but step 5 creates the worktree only afterwards. When the planner starts in the main checkout, the uncommitted file sits there and not in the new worktree, so it must be moved before the commit. No step says so.
- Minor, non-blocking: the `-s[0-9]*$` filter (`run-slices.md:113`, `pickup.md:9`) also drops a real task branch whose slug ends in `-s` or `-s<digits>`, for example `…-upload-to-s3`. This is a rare edge case.
- Met: AC1 (`start-task.md:2,13-15`: frontmatter, commit, `planned`, `git push -u origin`, the ≤ 15-line plan, the start line, END, no `/run-slices`, no new stop). AC2 (`run-slices.md:28-30` near the top; `pickup.md:12`). AC3 (`run-slices.md:110-119`, `pickup.md:9`: `docs/tasks/active/` first, then the `*TASK-*$A*` branch, then `git worktree list`, creating the worktree if missing). AC4 (`TEMPLATE.md:3`, `run-slices.md:125`). Paths: `git diff --name-only aa06351..3815272` lists only the four S1 files and this side file, and the main task file is untouched. No hard constraint (C1–C5) or test was weakened. `node scripts/check-context-budget.mjs` exits 0. Each edited command reads coherently end to end, apart from the minor points above. The deviations "none" is faithful: the worktree path is a documented default, and D3 is a rule, not a mechanism.

### 2026-12-07 — slice 3 (sonnet/medium)
- **Changed**: added `docs/decisions/0081-plan-and-run-in-separate-sessions.md` (house format; amends 0080; quotes the owner's words verbatim; records D1–D5 as five decisions, alternatives, consequences). ADR-0080 status line is now "accepted (amended by 0081)"; `docs/decisions/README.md` gets the 0081 index line and 0080's index line is annotated "amended by 0081, 2026-12-07" (ADR-0027: status line only, body untouched).
- **Tests**: `node scripts/check-context-budget.mjs > /dev/null` · tree 61896dd · exit 0
- **Tests**: `test -f docs/decisions/0081-plan-and-run-in-separate-sessions.md && grep -q 'Amends:.*0080' docs/decisions/0081-plan-and-run-in-separate-sessions.md && grep -q 'kick start immediately in the same session' docs/decisions/0081-plan-and-run-in-separate-sessions.md` · tree 61896dd · exit 0
- **Tests**: `grep -q 'Status:\*\* accepted (amended by 0081)' docs/decisions/0080-slice-loop.md && grep -q '^- \[0081 .*0081-plan-and-run-in-separate-sessions.md' docs/decisions/README.md && grep -q '^- \[0080 .*amended by 0081' docs/decisions/README.md` · tree 61896dd · exit 0
- **Deviations**: none

### 2026-12-07 — verify slice 3 (opus/high)
- **Verdict**: PASS
- Scope: `git diff --name-only 44f786a..0d097af` lists only `docs/decisions/0080-slice-loop.md`, `docs/decisions/0081-plan-and-run-in-separate-sessions.md`, `docs/decisions/README.md` and this task file (row 3 done + the slice journal entry). These are the S3 paths. In ADR-0080 only line 3 (the status line) changed, and its body is untouched, as the ADR-0027 rule requires. The stop list, the commands and PROCESS.md are untouched. No hard constraint or test was weakened.
- AC6 met. `0081-plan-and-run-in-separate-sessions.md:6` reads `**Amends:** [0080]`. `0080-slice-loop.md:3` reads `accepted (amended by 0081)`, which is in the README's status vocabulary (README.md:3). README.md:101 annotates 0080 as `**accepted (amended by 0081, 2026-12-07)**`, the same form as the 0027 line at :48. README.md:102 is the new 0081 index line, appended last in number order, and its summary matches the ADR.
- The owner's words are verbatim. I extracted the quote from task file line 15 and `grep -F` found it exactly once in 0081:9.
- House format matches 0079 and 0080: the title `# NNNN — …`, then Status, Date, Task and Amends bullets, then Context, Decision (numbered, bold lead), Alternatives considered and Consequences.
- Consistent with the commands and PROCESS.md. 0081:12 (planning ends: commit, `planned`, push, ≤ 15-line plan, the start line, END, never `/run-slices`) matches `start-task.md:13-15` and PROCESS.md:28. 0081:13 (start only from saved state in a fresh session via `/run-slices`/`/pickup`; neither starts in the planning session; the lookup order) matches `run-slices.md:28-30,110-119`, `pickup.md:9,12` and PROCESS.md:45. 0081:14 (`planned` to `in-progress` at run start) matches `run-slices.md:125` and D1. 0081:15 (no stop added; ADR-0080 decisions 1–7 stand, and 0080 has exactly 7) matches the spec. 0081:16 (a rule, not a mechanism) matches D3. Saved state in 0081:12 matches D2.
- Reran the slice's three checks in this worktree: all exit 0. Checks 2 and 3 run against the `44f786a` copies of 0080 and README exit 1, so they can fail. Each Tests line has no inner backtick, so the conductor's sed extracts it whole.
- Minor, non-blocking: 0081:14 puts "in progress once the plan is committed" in quotes as ADR-0080's words, but ADR-0080 has no such text. That rule lived in `start-task.md` step 5 on `main` ("ticket In Progress = plan committed, not approved"), the mechanics ADR-0080 delegates to its commands. It is a paraphrase shown as a quotation. "the slice loop's rule (start-task step 5)" or dropping the quotation marks would be exact.
- Minor, non-blocking: 0081:13 states the branch lookup as `*TASK-*<arg>*`, the AC3 wording. The implemented lookup (`run-slices.md:111-113`, `pickup.md:9`) also strips a leading `TASK-` and drops `-s<k>` sub-branches. That is fine at ADR level, because the mechanics are in the commands.
- Deviations "none" holds. The journal's "records D1–D5 as five decisions" overstates slightly. D1, D2 and D3 map to decisions 3, 1 and 5. D4 (this task follows its own rule) and D5 (the model ceiling) are task-local and, rightly, not in the ADR. The ADR's decisions 2 and 4 come from AC2/AC3 and the spec instead.

### 2026-12-07 — slice 4 (sonnet/medium)
- **Changed**: close-out. AI review (sonnet sub-agent on the diff + task file) found 3: `docs/next-steps.md` still said `/start-task` ends in `/run-slices` (reworded to the two-session rule); `start-task.md` step 5 now moves the task file into the new worktree before committing; ADR index line for 0080 had the date twice (fixed). AC1-AC6 greps rerun from the slices' last Tests lines, all exit 0; AC7 CI is checked on the PR. Task retired (INDEX line, file removed in the next commit).
- **Full suite**: `pnpm test` · tree 2db920d · exit 0
- **Tests**: `node scripts/check-context-budget.mjs` · tree 20490b4 · exit 0
- **Tests**: `grep -q 'move it into the worktree' .claude/commands/start-task.md && ! grep -q 'ends in .\/run-slices' docs/next-steps.md` · tree 20490b4 · exit 0
- **Deviations**: ran `pnpm test` under Node 22.13.1 after `pnpm install --frozen-lockfile` in this worktree (it had no node_modules; the default shell Node was 24). The suite started before the review fixes were committed; the fixes touch only docs and the budget check was rerun after them.
