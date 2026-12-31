# Snug — Engineering Process (the six gates)

AI does the implementation, the review and the merge; the owner owns intent and the stop list below — and every session leaves the shared memory (git + `docs/`) richer than it found it (**compound engineering**).

Working agreements on top: [conventions.md](../conventions.md) · [architecture.md](../architecture.md).

## The one rule

**No work happens outside a task file.** Every feature, bugfix, refactor gets a file in [`docs/tasks/active/`](../tasks/active/). The task file is the durable memory: spec, plan, slices, decisions, session journal, next step. [next-steps.md](../next-steps.md) is the *queue*; the task file is the *workspace*.

## When the agent stops for the owner

1. A change to production: a deploy, a prod config or app setting, a migration applied to the prod database, starting, stopping or changing a live service, job or deployment, or anything that acts on real users or real money.
2. A failing test that cannot be fixed without deleting or weakening it.
3. Something irreversible or outward-facing that the plan does not cover: deleting data or files outside the repo, spending money, creating or rotating a secret, messaging people outside the session.
4. A question only the owner can answer: business intent that the request, the code and the docs do not settle, where a wrong guess would waste the task. A preference you can reasonably pick does not qualify; decide it and record it.

These no longer stop: plan approval, confirming the ticket, merges, reading or pulling prod data, and a change in scope or risk tier compared with the plan (journal it and apply the new tier's extra requirements yourself).

To stop: commit everything, set the slice row to `blocked: owner — <question>`, journal it, and send me one message with the question, the options and your recommendation. Record my answer in the task file and resume the loop.

This is the only stop list: every command, template and root AI file points here and carries no stop of its own.

## Gate 1 — Spec
Create the task from [tasks/TEMPLATE/](../tasks/TEMPLATE/) with `pnpm brain task new` (or `/start-task`). WHAT and WHY, acceptance criteria, out-of-scope, risk tier. Only stop-list item 4 questions go to the owner (one batch); every other assumption is recorded in the spec.

## Gate 2 — Plan
Read only what the task touches (ADR-0079): in [architecture.md](../architecture.md) the Components and Dependency graph sections plus the section for the area touched; the [code-map.md](../code-map.md) index, then the page for each package touched; the [lessons.md](../lessons.md) index, then the theme pages its "load when" lines select; open ADRs, relevant [solutions/](../solutions/) **and the actual code**. Then write the plan INTO the task file: files to touch, test plan, cross-package impact, spec-sync implications (does this touch `packages/protocol` schemas? → [SPEC_SYNC.md](SPEC_SYNC.md)), and the `## Slices` table. High tier: a fresh-context AI review of the plan, recorded in the journal, runs in the planning session before the commit. Commit it, set the task **Status** to `planned`, push the branch, print the plan (≤ 15 lines) and the fresh-session start line (`cd <worktree>`, then `/run-slices <id>`), and end the session. The planning session never starts the run: the owner starts [the slice loop](#the-slice-loop) in a fresh session from saved state. No approval is awaited; printing the plan is not a stop.

## Gate 3 — Tests first
Failing tests before implementation ([TDD.md](TDD.md)). One per acceptance criterion; regression test per bug; **negative tests for anything touching C1/C2** (e.g. an app envelope carrying an `Authorization` header must be stripped; an iframe with `allow-same-origin` must fail CI).

## Gate 4 — Implement
One branch per task — `feat/TASK-<id>` or `fix/TASK-<id>` off `main`. Small task-id-prefixed commits. Never commit to `main`; never commit secrets.

## Gate 5 — Verify and review
Run suites of every package touched **plus dependents** (graph in [architecture.md](../architecture.md); in doubt → `pnpm test` at root). AI review of the diff AND the task file (`/code-review`; other tools: a fresh-context review agent), and fix what it finds. Open the PR; the agent merges it itself (`gh pr merge --squash`) once CI (`workspace` + `desktop-shell (macos-latest)`) and the gates are green — with no CI, the full suite run locally on the PR's head and journaled. Never push to `main` directly.

## Gate 6 — Close the loop (never skip)
`/close-session`: journal entry → lessons → doc drift fixed in the same branch → ADR if a decision was made → **spec-changelog entry if `packages/protocol` changed** → `pnpm run check-context-budget` → commit this task's files. The close-out slice retires the task file on the branch before the merge: one line in `tasks/done/INDEX.md` and the file deleted (ADR-0027; git history is the archive).

**Distill, don't only append (ADR-0027).** Memory the agent loads every session stays small: prune shipped/superseded `next-steps` items on every touch; merge or drop rules on the `lessons/` pages that later work superseded; a superseding ADR updates the old ADR's status line in the same change. Git keeps every historical byte — the working tree keeps only what is currently true. **The budget is a gate (ADR-0079):** `pnpm run check-context-budget` fails when a planning doc outgrows its budget; the fix is to distill or page the doc, never to raise the number.

## The slice loop
A planned task runs to merge without the owner (ADR-0080), but never in the session that planned it: the run starts only from saved state (an existing ticket or task file, Status `planned`) in a fresh session, via `/pickup <id>` or `/run-slices <id>`, which then set Status `in-progress`. The plan's `## Slices` table cuts the work into reviewable increments, each with its own targeted tests, the rows it runs **After**, and a **Model** and **Effort** chosen at plan time — the cheapest model that does the slice well, never above the conductor's own model. The last row is always the close-out: full suite, AI review fixed, task file retired, PR opened.

`/run-slices` is the conductor. It stays thin: it works only from saved state (the task file's header, Slices table and Owner questions; `git log --oneline`; exit codes), starts one fresh agent per ready slice — in sequence in the task worktree, or in parallel on `<branch>-s<k>` sub-branches when the plan says their paths are disjoint — verifies each on disk (plus a fresh AI verifier at Medium and High), relays stop-list questions to the owner in one batch once nothing else is ready, and merges the PR on green CI. Each agent replies with one line; everything else goes into the task file. A prod deploy is never part of the loop. Mechanics, briefs and the model ceiling: [`.claude/commands/run-slices.md`](../../.claude/commands/run-slices.md); tools without slash commands: [PROMPT_TEMPLATES.md](PROMPT_TEMPLATES.md).

The gates are identical whoever drives — **autonomy changes who types, not what gets verified.**

## Handoffs
`/handoff` then `/pickup <task-id>`. A handoff to future-you is still a handoff.

## Risk tiers

| Tier | Snug areas | Extra requirements |
|------|-----------|--------------------|
| **Low** | docs, `examples/`, Playground styling, marketing pages | Tests where practical; gates still apply |
| **Medium** | `packages/sdk`, `packages/db`, `packages/knowledge`, `packages/adapters`, `apps/server`, Playground logic | Full TDD + AI review + a fresh-context AI verifier per slice |
| **High** | `packages/protocol` (schemas = the public spec), `packages/runner` (sandbox/CSP), `packages/auth` (credential broker), anything touching C1/C2, npm publish config, CI/release workflows | Full TDD + negative tests + plan gets a fresh-context AI review **before implementation**, recorded in the journal + a fresh-context AI verifier per slice + explicit self-sign-off in the journal |

Auto-escalate: touching a High-tier area at all makes the task High.

## Release & publish rules

Each is an instance of the stop list: npm publish, a Playground deploy and a GitHub Release act on real users (item 1); a push to `snugprotocol/spec` and a visibility change are outward-facing (item 3).

- **Never** publish npm packages, deploy the Playground, push to `snugprotocol/spec`, or change repo visibility without an explicit human ask in that session.
- **Never** create or edit a GitHub Release on a snugprotocol repo (desktop binaries, `latest.json` — every installed client trusts these) without an explicit human ask in that session; each one is journaled (ADR-0047).
- Every publish/deploy/spec-push is recorded in the task journal (what, when UTC, verification performed).
- Spec pushes additionally require a [spec-changelog](../spec-changelog.md) entry and follow [SPEC_SYNC.md](SPEC_SYNC.md).

## Definition of Done
Spec + plan with a Slices table · every slice done · tests first and green (touched + dependents) · docs/ADR/lessons/next-steps updated in-branch · spec-changelog updated if protocol changed · journal current · AI-reviewed, findings fixed · task file retired in `done/` · merged via PR by the agent on green CI.
