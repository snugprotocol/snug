# 0079 — Context budgets are enforced by the gate; lessons and the code map are paged

- **Status:** accepted (owner approved in session 2026-11-28); amended by [0084](0084-verification-from-evidence.md), 2026-12-31 — decision 8 is spent: `architecture.md` and `next-steps.md` are paged, and no legacy ceiling is left
- **Date:** 2026-11-28
- **Task:** TASK-20261128-context-budgets
- **Amends:** [ADR-0027](0027-docs-memory-distilled-not-accumulated.md)

## Context

ADR-0027 (2026-08-15) decided that docs memory is distilled, not accumulated, and made distillation "a normal Gate 6 act". It named 76 KB of `lessons.md` as too much. Nothing enforced the decision. By 2026-11-28:

| Doc | 2026-08-15 | 2026-11-28 |
|---|---|---|
| `lessons.md` | 76 KB | 256 KB (376 rules) |
| `code-map.md` | — | 240 KB (126 rows, up to 9 KB per row) |
| `architecture.md` | — | 178 KB |
| `tasks/done/INDEX.md` ("one line per task") | — | 191 KB (154 lines) |

Gate 2 told every task to read the first three: about 170K tokens before any code. A session audit of one large task (PR #214) found test runs were about 4% of agent time; the cost of a change was what the agent had to read and write around it. The owner's question was how the project gets faster as it grows, not slower.

## Decision

1. **Budgets are a gate check.** `scripts/check-context-budget.mjs` holds one table of byte budgets for the docs agents load when planning. It runs in root `pnpm test` and in the `workspace` leg of `gate:local`. Over budget is a red gate.
2. **A red budget is fixed by distilling or paging, never by raising the number.** Raising a budget is a decision and needs an amendment to this ADR.
3. **Lessons and the code map are an index plus pages.** `docs/lessons.md` and `docs/code-map.md` stay at their paths as short indexes; the content lives in `docs/lessons/<theme>.md` and `docs/code-map/<package>.md`. Every page must be linked from its index.
4. **Planning reads the index, then only the pages for the area touched.** For `architecture.md`: the Components and Dependency graph sections plus the touched area's section.
5. **A lesson is one bullet:** the rule in bold, one clause on where it bit, the date. The narrative lives in git history and the task's PR. Source comments cite lessons by date ("lessons 2026-08-10"), so a merged bullet carries every date it merges, and a rule whose date is cited from code is never dropped.
6. **A code-map row says what lives there now.** History, acceptance-criteria ids and design rationale belong to the ADR the row cites. A row is filed on the page of the first package its Location names; the other packages' pages carry a "see also" line to it.
7. **`tasks/done/INDEX.md` entries are at most 400 bytes:** id · title · PR · ADRs · one-clause outcome.
8. **Legacy ceilings.** `architecture.md` and `next-steps.md` are not distilled yet. Each is capped at its 2026-11-28 size, rounded up to 4 KB. The rule until they are distilled: a task prunes at least as much as it adds. The ceiling is a ratchet — when a file shrinks more than 8 KB below its ceiling, the check fails until the ceiling is lowered to match.
9. **Session auto-memory follows the same rule** (ADR-0027 item 5, made a `/close-session` step): no memory file for a closed task; the index is pointers only.

Budgets (bytes): root agent files 4,096 · `docs/INDEX.md` 10,240 · `lessons.md` 6,144 · each lessons page 16,384 · `code-map.md` 8,192 · each code-map page 24,576 · done-index line 400 · legacy ceilings 180,224 (`architecture.md`) and 168,960 (`next-steps.md`).

## Alternatives considered

- **Keep relying on Gate 6 discipline** — rejected: that is ADR-0027 as written, and it failed for three months under exactly the conditions it was written for.
- **One capped `lessons.md`** — rejected: a single file every task must read would need about a sixfold cut to be affordable, which loses rules that still hold. Pages keep them and cost only the tasks that touch that theme.
- **Keep everything, load selectively** (rejected in ADR-0027) — still rejected as stated: selective loading without a size limit lets each page become its own unbounded file. Paging is adopted here only together with per-page budgets.
- **Put the check in `ci.yml`** — deferred: a docs-size red on an outside contributor's PR is a poor first experience, and the maintainer's local gate already sits before every merge.

## Consequences

- A task that adds a lesson to a full page must first merge or drop one. That is the intended cost, paid once by the task that grows the page instead of by every later task that reads it.
- Detail removed from the working tree is recovered with `git log -- docs/lessons.md docs/code-map.md` before the 2026-11-28 commit of this task.
- `scripts/update-code-map-counts.mjs` rewrites counts across the index and the pages.
- `/start-task`, `/learn`, `/close-session`, PROCESS.md, PROMPT_TEMPLATES.md and INDEX.md change in the same task.
- The first task to add an architecture section or a next-steps entry meets the legacy ceiling (about 2 KB of headroom each) and must prune first. Distilling those two files properly is the natural next task; it would replace the ceilings with ordinary budgets.
- Not covered: `glossary.md` (a lookup page that grows with the product's vocabulary and is not loaded at planning time), active task files (one reached 163 KB), the ADR index, `threat-model.md` (graded by its own check) and `spec-changelog.md` (a record).
