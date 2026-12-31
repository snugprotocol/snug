# TASK-YYYYMMDD-short-slug: <title>

- **Status**: draft
- **Owner**: <current dev>
- **Risk tier**: low | medium | high (see [PROCESS.md](../../../engineering/PROCESS.md#risk-tiers); protocol/runner/auth auto-escalate to High)
- **Branch**: `feat/TASK-YYYYMMDD-short-slug` (worktree <path>)
- **Packages touched**: <list>
- **Spec impact**: none | spec vX.Y planned (→ [SPEC_SYNC.md](../../../engineering/SPEC_SYNC.md))
- **Regression of**: none | <the id of the task whose change this one repairs>
- **Related**: ADRs, solutions, next-steps item, other tasks

## Spec (what & why)

2–10 sentences.

**Acceptance criteria** (each becomes at least one test):
1. ...

**Out of scope**: ...

## Plan

Files to touch, order, cross-package impact (dependency graph in [architecture.md](../../../architecture.md)), test plan (tests FIRST), spec-sync step if protocol changed. What only one slice needs goes on its line:

- **S1.** ...

The slices themselves are rows of `slices.json`, one per reviewable increment with its own targeted tests: `pnpm brain task set <id> <k> --goal … --after … --tier <mechanical|routine|deep|critical> --paths …`. The tier says how hard the slice is; `pnpm brain route` turns it into a model and an effort. The paths decide what can run side by side. The last row is always the close-out.

## Owner questions

Only [stop-list](../../../engineering/PROCESS.md#when-the-agent-stops-for-the-owner) questions, one per line: `Q<k>.<n> (slice <k>): question | options | recommendation`. The owner's answer goes word for word under it (`pnpm brain task set <id> Q<k>.<n> --answer …`). Every other choice is decided and recorded under Decisions.

## Decisions & surprises

Running notes, for every slice to read; promote to ADR / lessons as warranted. The review of a High-tier plan and what came of it go here too.
