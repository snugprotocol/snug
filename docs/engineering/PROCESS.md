# Snug — Engineering Process (the six gates)

AI does the implementation, the review and the merge; the owner owns intent and the stop list below — and every session leaves the shared memory (git + `docs/`) richer than it found it (**compound engineering**).

Each workflow is a playbook in [`brain/commands/`](../../brain/commands/) on `pnpm brain` ([README](../../brain/README.md)).

## The one rule

**No work happens outside a task.** Every feature, bugfix and refactor gets a folder in [`docs/tasks/active/`](../tasks/active/) ([its files](../tasks/README.md)). [next-steps.md](../next-steps.md) is the *queue*; the task folder is the *workspace*.

## When the agent stops for the owner

1. A change to production: a deploy, a prod config or app setting, a migration applied to the prod database, starting, stopping or changing a live service, job or deployment, or anything that acts on real users or real money.
2. A failing test that cannot be fixed without deleting or weakening it.
3. Something irreversible or outward-facing that the plan does not cover: deleting data or files outside the repo, spending money, creating or rotating a secret, messaging people outside the session.
4. A question only the owner can answer: business intent that the request, the code and the docs do not settle, where a wrong guess would waste the task. A preference you can reasonably pick does not qualify; decide it and record it.

These no longer stop: plan approval, confirming the ticket, merges, reading or pulling prod data, and a change in scope or risk tier compared with the plan (journal it and apply the new tier's extra requirements yourself).

To stop: commit everything, set the slice row to `blocked: owner — <question>`, journal it, and send me one message with the question, the options and your recommendation. Record my answer in the task file and resume the loop.

This is the only stop list: every command, template and root AI file points here and carries no stop of its own.

## Gate 1 — Spec
`start-task` makes the folder (`pnpm brain task new`). WHAT and WHY, acceptance criteria, out-of-scope, risk tier. Only stop-list item 4 questions go to the owner (one batch); every other assumption is recorded in the spec.

## Gate 2 — Plan
Read only what the task touches (ADR-0079): the [architecture](../architecture.md), [code-map](../code-map.md) and [lessons](../lessons.md) indexes, then the pages for the area touched (Components and Dependency graph always); open ADRs, [solutions/](../solutions/) **and the actual code**. The plan goes into `task.md`: files, test plan, cross-package impact, the [spec-sync](SPEC_SYNC.md) step if `packages/protocol` changes, and the slices, each with a tier and its paths. High tier: the plan's fresh-context AI review comes before the commit. Commit, Status `planned`, push, print the plan (≤ 15 lines) and the start line, end the session: the planning session never starts the run (ADR-0081).

## Gate 3 — Tests first
Failing tests before implementation ([TDD.md](TDD.md)). One per acceptance criterion; regression test per bug; **negative tests for anything touching C1/C2**. Never delete or weaken a failing test to get green.

## Gate 4 — Implement
One branch per task — `feat/TASK-<id>` or `fix/TASK-<id>` off `main`. Small task-id-prefixed commits. Never commit to `main`; never commit secrets.

## Gate 5 — Verify and review
`pnpm test:affected` runs the changed packages **plus dependents**, the root checks their paths trigger and the gate legs; the close-out runs `pnpm test`. Who verifies what (ADR-0084, from [the baseline](../../brain/scorecard/verifier-fails.md)):

- **Checks: the conductor, once** (`pnpm brain task check`, into the ledger). A slice is not done on its builder's word.
- **Medium and High: a fresh verifier per slice**, documents too. It probes; it does not rerun the checks.
- **A FAIL, or a check red twice** (rerun alone): first the builder's own session, if the tool can resume it; else, and the second time, a fresh agent stronger than the last: a tier up, or one effort step up where that is no stronger; after two, blocked.
- **Every task: one AI review of the whole diff and `task.md`** at the close, by area and the seams between; findings fixed.

A change to this list is an ADR citing `pnpm brain scorecard`. Open the PR; the agent merges it itself (`gh pr merge --squash`) once CI (`workspace` + `desktop-shell (macos-latest)`) and the gates are green — with no CI, the full suite run on the PR's head and recorded. Never push to `main` directly.

## Gate 6 — Close the loop (never skip)
`close-session`: record → lessons → doc drift fixed in the same branch → ADR if a decision was made → **spec-changelog entry if `packages/protocol` changed** → `pnpm run check-context-budget` → commit. The close-out retires the task on the branch, before the merge: one line in `tasks/done/INDEX.md`, the folder removed.

**Distill, don't only append (ADR-0027); the budget is a gate (ADR-0079):** a doc that outgrows it is distilled or paged, and the number is never raised.

## The slice loop
A planned task runs to merge without the owner (ADR-0080): a fresh session starts it from saved state with `run-slices <id>` or `pickup <id>`. A slice is a reviewable increment with its own targeted tests, its paths and a **tier**, which `pnpm brain route` turns into a model and an effort ([`brain/routing.json`](../../brain/routing.json)), never above the conductor's own. The last slice is the close-out (Gates 5 and 6). The conductor ([`run-slices`](../../brain/commands/run-slices.md)) works from saved state only and starts one fresh agent per slice. A prod deploy is never part of the loop.

The gates are identical whoever drives — **autonomy changes who types, not what gets verified.**

## The protected set
[`brain/protected.json`](../../brain/protected.json) pins by hash what only the owner changes: `AGENTS.md`, the stop list above, the scorecard's definitions and baseline, `.github/workflows/`. `pnpm run check-brain` is red when one changes. An intended change is named in the plan and the PR and re-pinned (`pnpm brain protected --write`); never re-pin to get a check green. A tripwire, not a lock.

## Risk tiers

| Tier | Snug areas | Extra requirements |
|---|---|---|
| **Low** | docs, `examples/`, Playground styling, marketing pages | Tests where practical; gates still apply |
| **Medium** | `packages/sdk`, `packages/db`, `packages/knowledge`, `packages/adapters`, `apps/server`, Playground logic | Full TDD + AI review + a fresh verifier per slice |
| **High** | `packages/protocol` (schemas = the public spec), `packages/runner` (sandbox/CSP), `packages/auth` (credential broker), anything touching C1/C2, npm publish config, CI/release workflows | Full TDD + negative tests + plan gets a fresh-context AI review **before implementation**, recorded under Decisions + a fresh verifier per slice + explicit self-sign-off in the record |

Auto-escalate: touching a High-tier area at all makes the task High.

## Release & publish rules

Each is an instance of the stop list: npm publish, a Playground deploy and a GitHub Release act on real users (item 1); a push to `snugprotocol/spec` and a visibility change are outward-facing (item 3).

- **Never** publish npm packages, deploy the Playground, push to `snugprotocol/spec`, or change repo visibility without an explicit human ask in that session.
- **Never** create or edit a GitHub Release on a snugprotocol repo (desktop binaries, `latest.json` — every installed client trusts these) without an explicit human ask in that session; each one is journaled (ADR-0047).
- Every publish/deploy/spec-push is recorded in the task journal (what, when UTC, verification performed).
- Spec pushes additionally require a [spec-changelog](../spec-changelog.md) entry and follow [SPEC_SYNC.md](SPEC_SYNC.md).

## Definition of Done
Spec + plan with slices · every slice done · tests first and green (touched + dependents) · docs/ADR/lessons/next-steps updated in-branch · spec-changelog if protocol changed · AI-reviewed, findings fixed · task retired · merged via PR by the agent on green CI.
