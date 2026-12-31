# TASK-YYYYMMDD-short-slug: <title>

- **Status**: draft | planned | in-progress | blocked | done (`planned` = plan committed and pushed, not started; `/run-slices` sets `in-progress` when the run starts)
- **Owner**: <current dev>
- **Risk tier**: low | medium | high (see [engineering/PROCESS.md](../engineering/PROCESS.md#risk-tiers); protocol/runner/auth auto-escalate to High)
- **Branch**: `feat/TASK-YYYYMMDD-short-slug`
- **Packages touched**: <list>
- **Spec impact**: none | spec vX.Y planned (→ [SPEC_SYNC.md](../engineering/SPEC_SYNC.md))
- **Related**: ADRs, solutions, next-steps item, other tasks

## Spec (what & why)

2–10 sentences.

**Acceptance criteria** (each becomes at least one test):
1. ...

**Out of scope**: ...

## Plan

Files to touch, order, cross-package impact (dependency graph in [architecture.md](../architecture.md)), test plan (tests FIRST), spec-sync step if protocol changed; for slices that run in parallel, the paths each one touches (disjoint). Committed, then run by `/run-slices` — no wait.

## Slices

One row per reviewable increment with its own targeted tests, run by [the slice loop](../engineering/PROCESS.md#the-slice-loop). **After**: the rows that must be done first. **Model**/**Effort**: chosen at plan time — the cheapest model that does the slice well, never above the conductor's; `pnpm brain route --tier <mechanical|routine|deep|critical> --role build` prints the pick. **Status**: open / in-progress / done / blocked: owner — Q<k>.<n> / blocked: agent — <why>. The last row is always the close-out.

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | <one reviewable increment> | — | <model> | <effort> | open | |
| N | CLOSE-OUT: full test suite; AI review, findings fixed; then on the branch this row done, the task file retired (`done/INDEX.md` line, file deleted), docs and next-steps updated, a closing journal entry; push, open the PR. The conductor merges. | 1…N-1 | <model> | <effort> | open | |

## Owner questions

Only [stop-list](../engineering/PROCESS.md#when-the-agent-stops-for-the-owner) questions, one per line: `Q<k>.<n> (slice <k>): question | options | recommendation`. The owner's answer goes word for word under it. Every other choice is decided and recorded under Decisions.

## Decisions & surprises

Running notes; promote to ADR / lessons as warranted.

## Session journal (append-only, newest last)

### YYYY-MM-DD HH:MM — <dev | slice k (model/effort)> — <session|handoff|review>
- Done:
- State:
- Next step:
- Open questions:
