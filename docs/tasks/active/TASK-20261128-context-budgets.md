# TASK-20261128-context-budgets: Context budgets enforced by the gate; lessons and code map paged

- **Status**: in-progress
- **Owner**: Jeetu (Claude, Fable 5.2)
- **Risk tier**: high (auto-escalated: `scripts/gate-local.mjs` gains one command; `ci.yml` is NOT touched)
- **Branch**: `feat/TASK-20261128-context-budgets`
- **Packages touched**: `packages/db` and `apps/playground` — five test files only (date-dependent rows red on `main`, see the journal); otherwise `scripts/`, `docs/`, `.claude/commands/`, root `package.json`
- **Spec impact**: none
- **Related**: [ADR-0027](../../decisions/0027-docs-memory-distilled-not-accumulated.md) (amended by ADR-0079, this task)

## Spec (what & why)

Building a feature got slower as the repo grew. Measured on 2026-11-28: the planning gate tells every task to read `architecture.md` (178 KB), `code-map.md` (240 KB) and `lessons.md` (256 KB) — about 170K tokens before any code. ADR-0027 (2026-08-15) called 76 KB of lessons too much and made distillation "a normal Gate 6 act"; nothing enforced it, and the file more than tripled. `tasks/done/INDEX.md`, defined as one line per task, is 191 KB. This task makes the budget a gate check so the docs cannot regrow, distills and pages the two worst offenders, and has planning read only the pages for the area touched. Owner approved items 5 and 6 of the 2026-11-28 analysis in session ("go ahead with 5 and 6 first"); the plan below is that approval made concrete.

**Acceptance criteria** (each becomes at least one test):
1. `pnpm run check-context-budget` exits non-zero and names the file, its size, its budget and the remedy when a budgeted file is over; it passes on this repo at the end of the task.
2. A budgeted single file that is missing fails the check (the table cannot rot silently). A directory rule covers every `.md` in that directory, including pages added later.
3. Every page in `docs/lessons/` and `docs/code-map/` is linked from its index (`docs/lessons.md`, `docs/code-map.md`); an orphan page fails.
4. No entry line in `docs/tasks/done/INDEX.md` exceeds 400 bytes.
5. The check runs in root `pnpm test` and in the `workspace` leg of `gate:local`.
6. Lessons: `docs/lessons.md` is an index of at most 6 KB; the eight themes are pages under `docs/lessons/` of at most 16 KB each. Rules are reworded to one bullet (rule, where it bit, date); they are merged or dropped only when duplicate, superseded by code that no longer exists, or carrying no forward-looking rule. Every date cited from source comments survives on its page. The counts are journaled.
7. Code map: `docs/code-map.md` is an index of at most 8 KB; rows live in per-package pages under `docs/code-map/` of at most 24 KB each. No row is lost, each row's Location cell is byte-identical, and the count tokens the regenerator matches survive. A row is filed under the first package its Location names; the other packages' pages carry a see-also line. `pnpm run update-code-map` rewrites counts across the index and the pages (unit test).
8. Gate 2 instructions (PROCESS.md, `/start-task`, `/learn`, PROMPT_TEMPLATES, INDEX.md) say: read the index, then only the pages for the area touched; for `architecture.md`, the Components and Dependency graph sections plus the touched area's section.
9. `architecture.md` and `next-steps.md` get legacy ceilings at today's size (rounded up to 4 KB). The ceiling is a ratchet the check enforces: more than 8 KB of slack fails until the ceiling is lowered. `/close-session` gains a memory step, and runs the budget check after its last doc write, before the commit.
10. ADR-0079 records the decision; ADR-0027's status line says "amended by 0079".

**Out of scope**: distilling `architecture.md`, `next-steps.md`, `glossary.md`, the ADR index, `threat-model.md` (governed by `check-threat-model`), `spec-changelog.md` (a record); active task-file size caps; any test-suite pruning or process fast lane (items 1–4 and 7 of the analysis — awaiting owner approval); `ci.yml`.

## Plan

**Budgets (bytes)** — one table in `scripts/check-context-budget.mjs`:

| Target | Budget | Kind |
|---|---|---|
| `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` | 4,096 each | file |
| `docs/INDEX.md` | 10,240 | file |
| `docs/lessons.md` | 6,144 | index |
| `docs/lessons/*.md` | 16,384 each | pages, must be linked from the index |
| `docs/code-map.md` | 8,192 | index |
| `docs/code-map/*.md` | 24,576 each | pages, must be linked from the index |
| `docs/tasks/done/INDEX.md` | 400 per line | line rule |
| `docs/architecture.md` | 180,224 | legacy ceiling |
| `docs/next-steps.md` | 168,960 | legacy ceiling |

**Order**
1. Tests first: `scripts/check-context-budget.test.mjs` (node:test, dependency-free like its siblings) — over budget fails and names file/size/budget/remedy; under passes; missing single file fails; directory rule; orphan page; line rule; an optional file (`GEMINI.md`) is skipped when absent; negative: a budget table entry with no size is rejected. Shown red, then `scripts/check-context-budget.mjs`.
2. Wire: `check-context-budget` script in root `package.json`, appended to `test`; one line in the `workspace` leg of `scripts/gate-local.mjs` (after `check-host-mcp`). `gate-local.test.mjs` AC3 only requires every CI step to have a local twin, so a local-only command is allowed; `ci.yml` unchanged.
3. Lessons: split the eight `##` sections into `docs/lessons/{tests,green-runs,browsers,security-seams,diagnosis,process,storage-config,data-loss}.md`, distilled to about 12 KB each (headroom under 16 KB). Each rule becomes one bullet: the rule in bold, one clause of where it bit, the date. `docs/lessons.md` becomes the index with a "load when" line per page.
4. Code map: a script moves each table row to the page for its Location's package (`docs/code-map/<name>.md`; scripts, `.github`, docs and examples share `tooling.md`), then the first and Tests cells are shortened to what lives there now; Location cells keep their paths. `update-code-map-counts.mjs` loops over the index and the pages.
5. Done index: each entry compacted to id · title · PR · ADRs · one-clause outcome, at most 400 bytes. The three full `TASK-20261023-siwc-chatgpt-plan*.md` files in `done/` stay: they were kept on purpose as the field manual for the open Claude-plan task.
6. Process docs (AC8, AC9), ADR-0079, ADR-0027 status line, ADR index.
7. Verify: the new check, `update-code-map` unit tests, `check-threat-model`, `check-website-sync`, `check-gate-local`, then the gate at `/close-session`.

**Cross-package impact**: none — no package source changes. Source comments that mention `docs/code-map.md` or `docs/lessons.md` stay valid (both files remain, as indexes).

**Verification of the lossy steps**: row count and Location paths compared before/after by script (code map); the set of task ids and PR numbers compared before/after (done index); lessons counts in/out plus the dropped list in the journal.

## Decisions & surprises

- The existing count script reads `cells[2]`/`cells[3]`, so the ten rows whose first cell contains a `|` were already mis-parsed; the paged rows avoid pipes inside cells.
- **Fresh-context plan review (High tier), folded 2026-11-28** — 1 blocker, 4 major, 7 minor:
  - BLOCKER: the bold rule sentences alone nearly fill three lessons pages → AC6 now says rules are reworded; the eight pages landed at 6–12 KB.
  - MAJOR: 2 KB of headroom on the legacy ceilings means the next task that adds an architecture section must prune first → kept on purpose and stated as the rule ("prune at least as much as you add") in the check's message and ADR-0079; reported to the owner as reversible. `glossary.md` was removed from the table: it is a lookup page, not a planning doc, and a good-first-issue invites adding to it.
  - MAJOR: `/close-session` ran the check before writing the done line → the check now runs after the last doc write, before the commit.
  - MAJOR: 32 rows name more than one package → filed by first path, with generated see-also lines on the other pages.
  - MAJOR: the count script had no testable seam → `codeMapFiles(root)` exported and unit-tested.
  - MINOR, taken: the test file is named in a root script (`check-host-mcp`'s own test requires it); an index link to a missing page fails; the ratchet is enforced by the check, not by prose; the branch is `feat/` per PROCESS; commit by file name, never "everything" (the tree holds an unrelated `.gitignore` edit and an untracked task file).
  - MINOR, noted: the open Claude-plan branch also planned an ADR numbered 0079; it takes the next free number when it lands.
- Subagent routing: the docs lanes ran on Opus, the conductor and the gate script on Fable 5.2 — the shape the owner used on the last three tasks; no routing was given for this one.

## Session journal (append-only, newest last)

### 2026-11-28 — Claude (Fable 5.2) — session
- Done: Gate 1–2 — spec and plan written from the owner's in-session approval of analysis items 5 and 6; branch created. Fresh-context plan review folded (see Decisions & surprises).
- Done: Gate 3–4 — `check-context-budget` written test-first (32 tests; each rule shown red on a fixture tree, including a bug the real repo exposed: an index link to the directory itself read as a dangling page link). Wired into root `pnpm test` and the `workspace` leg of `gate:local`. `update-code-map-counts.mjs` walks the index and the pages (`codeMapFiles`, 3 new tests, 11 total).
- Done: the docs.

  | Doc | Before | After |
  |---|---|---|
  | `lessons.md` | 256,399 B, 376 rules, one page | 2,895 B index + 8 pages, 76,389 B, 340 rules (36 merged, none dropped outright) |
  | `code-map.md` | 240,271 B, 126 rows, one table | 4,243 B index + 18 pages, about 104 KB, 127 rows (one new: this gate) + 98 see-also lines |
  | `tasks/done/INDEX.md` | 191,559 B, longest line several KB | 38,154 B, 135 entries, longest line 363 B |
  | Read at Gate 2 | about 674 KB (all three planning docs in full) | about 80–110 KB (two indexes, 3 lessons pages, 1–2 code-map pages, three architecture sections) |

- Verified by script against snapshots taken before the split: all 126 original rows present with byte-identical Location cells and every regenerable count token; every date on every lessons page before is still on that page (all 25 dates cited from source comments included); the 135 task ids in the same order, every entry that had its own PR number still has one. Nine done entries lost an ADR number — each original says "no ADR" and only cited one as precedent.
- Verified on Node 22: `check-context-budget` OK (35 targets), `check-threat-model` 678/678, `check-website-sync` OK, `check-gate-local` 15/15, `check-host-mcp.test.mjs` 158/158 (its rule that every `scripts/*.test.mjs` is named by a root script), `update-code-map` tests 11/11, `check-public-scrub` OK by hand, gitleaks clean on the new and changed docs. `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` untouched.
- `next-steps.md`: three struck DONE lines pruned, this task's four follow-ups added (net −934 B, under its ceiling).
- Session auto-memory distilled the same day (ADR-0079 item 9): 160,882 B → about 32 KB; closed-task files removed, the index is pointers only, a dated backup kept beside it.
- **`main` was red, unrelated to this task, and blocked every merge.** The first gate run failed on one row: db `access.test.ts` "when nothing prunable is left…". It revoked grants at a fixed `2026-10-10` with the comment "recently, so not pruned", while `putAccessGrant` prunes ended grants older than `ACCESS_ENDED_RETENTION_MS` (30 days) on the real clock — so from 2026-11-09 the fixture pruned itself and the refusal under test never happened. Product code is right. CI shows the same failure on the 2026-11-14 Dependabot run; the last green was 2026-11-02. Fixed in this PR on the precedent of PR #214 (a test-only time-bomb fix the required check surfaced): the stop is dated `daysAgo(1)`, the helper the sibling rows already use. Shown green (59/59), then shown still able to fail with `daysAgo(31)`, then restored. The claim under test is unchanged. Lesson sharpened on `lessons/tests.md` (third instance of the same rule).
- **The second gate run unmasked the rest of the same bomb:** with db green, 27 playground rows failed in `accessDrift`, `accessGrants`, `accessSettingsCard` and `materialise` (turbo had stopped at db before). Same cause: grants planted around the fixed `T0 = 2026-10-10` and an injected engine clock, while the user DB prunes ended grants on `Date.now()`. Fixed the way PR #214 fixed `writeBroker`: `Date` alone is faked at T0 in each file's `beforeEach`, real timers restored in `afterEach`. One row re-arms fake timers for its own timeout; `vi.useFakeTimers` is a no-op while timers are already faked, so that row now takes the file-wide fake down first. The four files: 148/148, twice; `tsc -p tsconfig.test.json` clean. No assertion changed. So `main` has carried 28 red rows since 2026-11-09, and every PR's required `workspace` check has been unpassable since then.
- **Gate 5 diff review (fresh context), folded** — no blocker, 1 major, 8 minor:
  - MAJOR: a shortened Tests cell (`forget suite (2)`) newly matched the regenerator's package-total form and would have been overwritten with the db total → reworded; a scan found no other new `suite (N)` / `vitest (N)` token.
  - MINOR, taken (each test-first): links with a title, angle brackets or a query now count; links inside a code fence or an HTML comment do not; markdown under another extension and symlinks inside a paged directory are refused instead of skipped; CRLF no longer counts toward a line; an index outside the repo is rejected; the count script computes every rewrite before writing any; PROCESS Gate 6 and `/close-session` wording; the desktop-gate rule a lessons merge had dropped is restored on `lessons/data-loss.md`.
  - Fidelity sample by the reviewer: 19 lessons bullets (18 faithful, 1 weaker — restored) and about 20 code-map rows (all faithful).
  - Not taken: reference-style links are not parsed (a page linked only that way is reported as not linked, which fails safe).
- **Gate verdict on the final tree (Node 22, `gate:local --legs=workspace,smoke`):** `PARTIAL PASS — 2/6 legs green (workspace, smoke). NOT VERIFIED: e2e, rust, desktop, release. This run is NOT equivalent to ci.yml. Merging on it accepts the gap above.` turbo 30/30 tasks; db 1163/1163; playground 7301 passed, 3 skipped; context-budget OK. Two earlier runs the same day were red on the clock bomb above (db, then playground).
- State: two commits on `feat/TASK-20261128-context-budgets` (`b4fe22c` the clock fix, `f3b4ed2` the budgets), not pushed; the gate legs are the owner's choice at `/close-session`.
- Next step: `/close-session` (the owner picks the gate legs), then push, PR, merge.
- Open questions for the owner: (1) the legacy ceilings leave about 2 KB of headroom on `architecture.md` and `next-steps.md`, so the next task that adds to either must prune first — reversible by raising two numbers; (2) items 1–4 and 7 of the speed-up proposal.
- **Self-sign-off (High tier):** the only High-tier surface touched is one added command in `gate-local.mjs`'s `workspace` leg; `ci.yml` is unchanged, the gate's own AC3 test passes, and the new check was shown able to fail before it was shown green.

### 2026-11-28 — Claude (Fable 5.2) — session close (Gate 6)
- Done: the owner chose "merge on current gate" (workspace + smoke; e2e, rust, desktop and release deselected and disclosed). Lessons: two added (`vi.useFakeTimers` no-op on `lessons/tests.md`; a red package masks the reds behind it on `lessons/green-runs.md`), one sharpened (fixed instants, third instance). Docs drift: none beyond this task's own changes. `packages/protocol` untouched → no spec-changelog entry. Memory step done.
- State: pushed, PR opened, done line added, this file retired in the same PR (ADR-0027).
- Next step: none for this task. The owner decides items 1–4 and 7 of the speed-up proposal (next-steps 2026-11-28).
- Open questions: the legacy ceilings' 2 KB headroom (reversible by two numbers).
