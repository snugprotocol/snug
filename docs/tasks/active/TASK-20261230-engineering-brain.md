# TASK-20261230-engineering-brain: The engineering brain, part 1 — a lean core that measures itself

- **Status**: in-progress — slice 1 done: `pnpm brain scorecard`, its baseline and the FAIL table are committed; slices 2, 3 and 4 are ready
- **Owner**: Jeetu
- **Risk tier**: high — by choice: no High-tier path is touched, but the task rewrites how every later merge is planned, run and verified
- **Branch**: `feat/TASK-20261230-engineering-brain` (worktree `/Users/ji/SnugProtocol/snug-engineering-brain`, off `main` @ `19a3a77c`)
- **Packages touched**: none under `packages/` and no app source. New: `scripts/brain/`, `brain/`. Changed: `scripts/check-context-budget.mjs`, `package.json`, the root agent files, `.claude/`, `docs/`, `README.md` and the website's sync manifest.
- **Spec impact**: none
- **Related**: ADR-0027, 0079, 0080, 0081 (amended by ADR-0084, written in slice 8) · `docs/lessons/process.md` (2026-12-22: verified slices still need one whole-diff review)

## Spec (what & why)

**What.** The owner asked for an engineering process that gets smarter with every task while getting lighter: only the context a task needs, the right model for each piece of work, any model provider, the whole build machine put to use, and in time its own agents that find bugs, watch production and propose product work. This task is part 1 of 3, the lean core. It removes the measured causes of today's slowdown, moves bookkeeping and choices that code can make out of prompts into tested scripts, and sets up the scorecard that every later process change is judged against.

**Why — measured on 2026-12-30** (commands in the planning journal entry):

- Tasks finished, by start month (`docs/tasks/done/INDEX.md`): Aug 105, Sep 12, Oct 10, Nov 1, Dec 5.
- TASK-20261221-proven-updates: 311 commits in 25 hours. 91 were work; 220 were process (66 journal and row updates, 62 fixes to verifier findings, 58 verifier entries, 23 folds, 11 conductor commits). Verifier verdicts: 34 PASS, 23 FAIL.
- Its task file reached 1,028,504 bytes before retirement (TASK-20261221-claude-key-models: 208,944 bytes for 6 slices). Every slice, verifier and fix agent starts cold and reads from that file. This, not the wiki, is the largest context load in the repo.
- A docs-only slice of that task (slice 18) took three verifier rounds and two fix rounds, about 3.7 hours, on wording.
- `docs/architecture.md` (179,305 B) and `docs/next-steps.md` (168,002 B) both sit at 99% of their legacy ceilings (ADR-0079), so every task must distill before it can add a line.
- `.claude/commands/run-slices.md` is 20,965 bytes of prose with inline `sed` and `awk`; the conductor does table bookkeeping by prompt.
- CI takes 10 to 15 minutes per PR and both jobs are long: over four runs `workspace` took 7.5 to 13.1 minutes and `desktop-shell` 3.8 to 12.6.
- Three root agent files are kept identical by hand. Claude Code reads a root `AGENTS.md` by itself when no `CLAUDE.md` exists (documented for 2.1.277 and later; installed here: 2.1.358).
- Six July copies of this repo's commands sit in the owner's user-level command folder and shadow the repo's. The planning session for this task ran the stale `/start-task`, which still says "stop for plan approval". `close-session.md` pins `model: claude-opus-5`, and model names are Claude aliases throughout.
- No file in this repo calls the compound-engineering plugin. It is enabled at user level, so its 31 skill descriptions load into every session here.

**The program — three PRs, each planned from the previous one's numbers.**

1. **Part 1, this task.** One instruction file. A task workspace that cannot bloat. Bookkeeping, model routing and test selection in code. A verification policy set from evidence. The big docs paged. A scorecard and its baseline.
2. **Part 2, the loop.** A ledger of every run (model, effort, tokens, wall time, verdicts). A retro after each merged task that proposes at most three changes, each one naming the scorecard number it should move, each landing as a small PR. Lessons that keep mattering become tests or lints and leave the prose. A headless runner with one adapter per agent CLI, so any provider can run a slice, and schedules on the build machine. A replay set of 20 to 50 past tasks drawn from real failures, kept out of the loop's reach, on which a process change or a new model is scored before it is adopted; every process step is re-tested when the model changes. CI scoped to the change in both jobs, from part 1's map once it has proven itself locally. A measured trial of a local model on the GPU for cheap, high-volume jobs.
3. **Part 3, the scouts.** Read-only agents that file Linear tickets with evidence: a bug scout, a production watch, a UX review, a product and market scout. Each is scored by how many of its tickets are accepted, and one that keeps missing is retired. Product and market output goes to Linear only and never into this public repo (C4).

**How it stays small while it learns.** Knowledge moves down a ladder: a journal note becomes a lesson; a lesson that keeps mattering becomes a test, a lint or a script; then the prose is deleted. Nothing is loaded by default beyond `AGENTS.md`; everything else is fetched for the task at hand, and every file an agent must read has a byte budget the gate enforces.

**Published practice this plan follows.** Gathered on 2026-12-30 through a summarising fetch, so slice 8 re-reads each page before ADR-0084 quotes it.

- A separate evaluator pays only where the task exceeds what the model does reliably alone, and once at the end, not per step; every harness component is re-tested when the model changes. Anthropic's planner, generator and evaluator harness took 6 hours where a solo run took 20 minutes. [Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps) → criterion 8; part 2.
- The always-loaded file is a short map into the docs; rules are enforced by lints and structural tests whose messages carry the fix; recurring agents garden stale docs. [Harness engineering](https://openai.com/index/harness-engineering/) → criteria 2 and 12; the ladder above; part 3.
- Injected memory stays small, the rest is read on demand, and memory is consolidated offline, because a wrong note is carried into every session. [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory) → criteria 3 and 9.
- State lives in checked-in artifacts the agent may advance but not redefine. [Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) → criteria 3, 4 and 12.
- Test output is sized for an agent: a few lines, the detail in a log file. [Building a C compiler with parallel Claudes](https://www.anthropic.com/engineering/building-c-compiler) → criterion 6.
- A self-improving loop proposes, scores on a fixed benchmark and archives every variant; the agent being improved does not see or edit its grader, and people decide what is adopted. [Darwin Gödel Machine](https://arxiv.org/abs/2505.22954), [AlphaEvolve](https://deepmind.google/discover/blog/alphaevolve-a-gemini-powered-coding-agent-for-designing-advanced-algorithms/) → criteria 1 and 12; part 2. Applying this to a repo's process is this plan's inference, not a claim of those sources.
- More is not better: context files did not raise task success and cost about 20% more ([Evaluating AGENTS.md](https://arxiv.org/abs/2602.11988)); multi-agent variants lost 39 to 70% on sequential planning ([Towards a science of scaling agent systems](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/)); a cheaper executor that consults a stronger advisor beat the stronger model alone on cost ([The advisor strategy](https://claude.com/blog/the-advisor-strategy)) → criteria 2, 5 and 8.

**Acceptance criteria** (each becomes a test, or a journaled measurement where no test can reach):

1. **Scorecard.** `pnpm brain scorecard` prints, from git history alone, for each task the slice loop has run since ADR-0080: lead time (first branch commit to merge), commits by kind, verifier PASS and FAIL counts, fix rounds, the peak size of its task file, and regressions (later tasks whose header names it under `Regression of`); plus today's context weights (the root agent file, the plan-time docs, the largest active task file). Tested on a fixture repository. The baseline is committed in `brain/scorecard/baseline.json`.
2. **One instruction file.** `AGENTS.md` is the only root agent file and names no tool. `CLAUDE.md` and `GEMINI.md` are deleted. The budget gate fails if a tracked file named `CLAUDE.md` or `GEMINI.md` appears anywhere. A fresh Claude Code session in the worktree is shown to have loaded `AGENTS.md` (journaled).
3. **A workspace that cannot bloat.** A task is a folder `docs/tasks/active/<id>/`: `task.md` (header, spec, plan, decisions, owner questions; budget 32 KiB), one `s<k>.md` per slice (its build entry, verdicts and fixes; budget 12 KiB), and two files only the conductor writes: `slices.json` (state) and `ledger.jsonl` (check runs). An agent reads `task.md` and its own slice record and no other slice's. The budget gate grades every file in a task folder; single-file tasks from before this change are not graded. Retirement is one INDEX line plus removal of the folder.
4. **Bookkeeping in code.** `pnpm brain task <new|rows|ready|set|check|close|retire>` covers every table operation the conductor does today, tested on temporary git repositories. The conductor's playbook is at most 6 KiB and contains no `sed` or `awk`. Parallel slices write only their own `s<k>.md`, so the fold step is a plain merge.
5. **Routing in code, for any provider.** `brain/routing.json` maps a tier (`mechanical`, `routine`, `deep`, `critical`) and a role (`plan`, `build`, `verify`, `review`) to a model and an effort, per provider profile. `pnpm brain route` prints the pick. The ceiling and the one-rank fallback of ADR-0080 are code, with tests. No model name appears in `PROCESS.md`, the task template or any playbook (a grep test). One setting switches the provider.
6. **Checks scoped to the change.** `pnpm brain affected --base <ref>` prints the packages to test (changed ones and their dependents, from the workspace graph), the root checks the changed paths trigger, and the gate legs. `pnpm test:affected` runs exactly those and prints one line per check with its exit code and time, and the path of the log that holds the rest. `brain/affected.json` declares every edge the graph cannot see, and a test scans each package's source and config for paths that leave the package and fails on an edge the file does not declare. Fixture tests cover: docs only; playground source (playground, desktop, host and website); `examples/` (playground); `packages/protocol` (everything downstream); `scripts/release-desktop.mjs` (its own check and desktop); `scripts/lib/page-blocks.mjs` (host). An unmapped path selects everything.
7. **Checks sized to the machine.** `pnpm brain machine` reads cores and memory and derives the concurrency for turbo, vitest, Playwright and parallel slices; the root `test` and `test:affected` scripts apply it. A benchmark slice that runs alone compares the forced full suite at today's settings and at the derived ones, five runs each. The derived settings are kept only if the median is faster and no run has a failing test. Five runs cannot prove a suite is free of flakes; the journal says so.
8. **Verification set from evidence (ADR-0084).** Slice 1 classifies every verifier FAIL in the baseline as a behaviour defect, a test defect or record wording, per bucket: code in a High-tier area, other code, records. A bucket loses its per-slice fresh verifier only if the baseline holds at least ten verdicts for it and none of its FAILs was a behaviour or test defect; otherwise it keeps one. High-tier areas keep one regardless. Records are graded by mechanical checks and by the whole-diff review. Every Medium and High task keeps one whole-diff review by area at the close-out. The conductor, not the builder, runs each slice's checks through the CLI, once; a verifier probes and does not rerun the suite. The scorecard's regression count lets the policy be reversed on evidence.
9. **The big docs are paged.** `docs/architecture.md` becomes an index of at most 8 KiB over pages under `docs/architecture/`, each at most 24 KiB, with no line lost (a line-multiset check). `docs/next-steps.md` becomes an index of at most 8 KiB over pages by area, with shipped and superseded items pruned, each pruned item listed in the slice record, and no item pruned that code or a doc cites. Both legacy ceilings leave the budget table. The three `docs/tasks/done/TASK-20261023-*` files (210 KB) are retired per ADR-0027.
10. **Commands live once.** Each workflow is a tool-neutral playbook under `brain/commands/` (at most 4 KiB; the conductor's 6 KiB). Tool shims are generated from the playbooks by `pnpm brain shims` and never edited by hand. At the end of this task `.claude/commands/` is gone. No playbook pins a model. `pnpm brain doctor` reports a user-level command or skill that shadows a playbook, and the fix; the start-task and run-slices playbooks print its findings.
11. **Tickets.** `start-task` binds or creates the Linear issue when a Linear tool is present, mirrors status at planned, in-progress and done, and works unchanged without one. The ticket links to the task. A ticket id is written into the repo only if Q10.1 allows it.
12. **A protected set.** `brain/protected.json` pins, by content hash, what only the owner changes: the hard-constraints block of `AGENTS.md`, the stop list in `PROCESS.md`, the scorecard's definitions, `.github/workflows/`, the never-weaken-a-test rule, and the file's own list. `pnpm run check-brain` fails when a pinned file or section no longer matches its hash, so changing one always shows up in the diff as a second, deliberate edit to the pin. It is a tripwire, not a lock: it proves the change was noticed, not who approved it.
13. **Close-out.** ADR-0084 written and indexed, the amended ADRs' status lines updated, `PROCESS.md` rewritten to the new mechanics in at most 8 KiB with the stop-list heading unchanged, `TDD.md`, `conventions.md`, `INDEX.md` and `docs/tasks/` updated, `pnpm test` green, the whole-diff review's findings fixed.

**Out of scope.** Parts 2 and 3, including any change to `.github/workflows/`. Any change to product code, to a test's strength, or to C1 to C5. Deploys, publishes and GitHub ruleset changes. Anything in the owner's user-level or local tool settings unless a question below is answered yes. Upgrading or removing `trail`. Rewriting the active program record `TASK-20260904-skill-only-snug.md`.

## Plan

**Layout.** Data and playbooks in `brain/` (`README.md`, `routing.json`, `affected.json`, `protected.json`, `scorecard/`, `commands/`). Code in `scripts/brain/`: `cli.mjs` discovers one module per subcommand under `scripts/brain/commands/`, so later slices add files and never edit the entry point. Test files sit flat in `scripts/brain/`. Dependency-free Node with `node:test`, like the other gates. Slice 1 adds the root scripts once: `brain`, `check-brain` (`node --test scripts/brain/*.test.mjs`, wired into `test`; a directory argument fails on Node 24) and `test:affected`.

**Tests first, per slice** (`docs/engineering/TDD.md`): each script's tests are written and shown failing before its code; fixtures are temporary git repositories or small trees under `scripts/brain/fixtures/`.

**This task runs on the old loop, to the end.** It is run with today's `/run-slices` and stays a single-file task. `.claude/commands/` is not touched until the close-out. The close-out's first act, before the full suite, is the swap: `pnpm brain shims --write`, then `git rm -r .claude/commands`, so the suite and the review see the final tree. If the conductor restarts after the swap, the old `/run-slices` no longer exists; finish by hand: confirm the journal's full-suite line, the close-out row done, the INDEX line and the open PR, wait for the required checks, then `gh pr merge <pr> --squash`. From slice 2 on, where a brief says `CLAUDE.md`, read `AGENTS.md`.

Paths per slice (the conductor reads these lines; rows that share a path run in sequence):

- **S1** scorecard, baseline, CLI skeleton, the FAIL classification — `scripts/brain/cli.mjs` `scripts/brain/commands/scorecard.mjs` `scripts/brain/lib/` `scripts/brain/scorecard.test.mjs` `scripts/brain/fixtures/` `brain/README.md` `brain/scorecard/` `package.json`
- **S2** one instruction file — `AGENTS.md` `CLAUDE.md` `GEMINI.md` `.gemini/settings.json` `docs/conventions.md` `docs/INDEX.md` `CONTRIBUTING.md` `scripts/check-context-budget.mjs` `scripts/check-context-budget.test.mjs`
- **S3** routing table — `brain/routing.json` `scripts/brain/commands/route.mjs` `scripts/brain/route.test.mjs`
- **S4** affected checks and the edge scan — `brain/affected.json` `scripts/brain/commands/affected.mjs` `scripts/brain/affected.test.mjs` `docs/engineering/TDD.md`
- **S5** machine profile and the benchmark, alone — `scripts/brain/commands/machine.mjs` `scripts/brain/machine.test.mjs` `package.json`
- **S6** task workspace — `scripts/brain/commands/task.mjs` `scripts/brain/task.test.mjs` `docs/tasks/TEMPLATE.md` `docs/tasks/TEMPLATE/` `docs/tasks/README.md` `scripts/check-context-budget.mjs` `scripts/check-context-budget.test.mjs`
- **S7** playbooks, shim generator, doctor, ticket binding — `brain/commands/` `scripts/brain/commands/shims.mjs` `scripts/brain/commands/doctor.mjs` `scripts/brain/shims.test.mjs` `scripts/brain/doctor.test.mjs` `docs/engineering/PROMPT_TEMPLATES.md` `AGENTS.md` `README.md` `docs/code-map/tooling.md` `apps/website/`
- **S8** verification policy, ADR-0084, process rewrite, protected set — `docs/decisions/` `docs/engineering/PROCESS.md` `brain/protected.json` `scripts/brain/commands/protected.mjs` `scripts/brain/protected.test.mjs` `brain/commands/run-slices.md` `brain/README.md`
- **S9** architecture paged — `docs/architecture.md` `docs/architecture/` `scripts/check-context-budget.mjs` `scripts/check-context-budget.test.mjs`
- **S10** next-steps paged and pruned, done task retired — `docs/next-steps.md` `docs/next-steps/` `docs/tasks/done/` `scripts/check-context-budget.mjs` `scripts/check-context-budget.test.mjs`

**Notes for the slices.**

- **S1.** Squash merges drop branch commits from `main`. Read them from pull-request refs (`git fetch origin 'refs/pull/*/head:refs/remotes/pr/*'`; the loop's tasks are PR #225 onward) or from local branches; the unit tests use a fixture branch. Kinds come from the loop's commit subjects (verify, fix, fold or merge slice, journal or row, in-progress; anything else is work). For the classification, pull only the `verify slice` entries out of each retired task file (`git show <sha>^:<path>`), never the whole file, and write the table (task, slice, bucket, class, one-clause reason) to `brain/scorecard/verifier-fails.md`; the journal entry carries the counts only.
- **S2.** For Gemini, confirm against its docs that a project setting can name `AGENTS.md` as the context file; if not, keep a one-line `GEMINI.md` that imports it and say so. Every doc that names the three files (`conventions.md` sync rule, `INDEX.md`) is updated here. The repo cannot switch the plugin off: `.claude/settings.json` here is the owner's local, untracked file (Q2.2).
- **S3.** Profiles: `anthropic` wired to today's aliases; `openai`, `google` and `local` defined and covered by resolution tests only. Live runs on another provider need part 2's runner; slice 8 says so in `brain/README.md`. The verify role prefers a model different from the builder's, and a different provider when two are configured.
- **S4.** Packages and dependents come from the workspace graph (confirm on a fixture that `turbo run test --filter='...[<base>]'` selects them here, including for a root-file change). Edges the graph cannot see, found at plan review: the website aliases playground source (`apps/website/vitest.config.ts`); playground source globs `examples/` (`apps/playground/src/starter/starterSource.ts`); a desktop test imports `scripts/release-desktop.mjs`; host source imports `scripts/lib/page-blocks.mjs`; `host-mcp` tests need the host build (`turbo.json`). The scan test is what keeps this list true.
- **S5.** Nothing else runs beside this row. Use `turbo run test --force`, since the root `test` script would replay the cache. Nothing in the build or the test suites can use the GPU; record that and leave it to part 2.
- **S6.** The template's header gains `Regression of` (the task whose change this one repairs; `none` otherwise). No budget entry names a single-file task.
- **S7.** One playbook each for start-task, run-slices, pickup, close-session, handoff, adr, learn and sync-website, written for any agent CLI. The shims test passes in two states only: `.claude/commands/` present and no generated shim, or every playbook with a matching shim and `.claude/commands/` absent. `README.md` is a source for the website's sync manifest: after editing it, follow `.claude/commands/sync-website.md` so `check-website-sync` stays green. `PROMPT_TEMPLATES.md` shrinks to a pointer.
- **S8.** Apply criterion 8's rule to slice 1's table and write the result as ADR-0084, including what was rejected. First fix round goes back to the builder's own session where the tool can resume it; a fresh, stronger agent only on the second. Keep the heading "When the agent stops for the owner" word for word: briefs and commands link to its anchor. Pins are whole files or one named section. The stop list gains the protected set only if Q8.1 is answered yes.
- **S9, S10.** Move, do not rewrite: distilling page content is a later judgement. Two architecture sections are larger than a page (29 KB and 54 KB) and split at their third-level headings. Before pruning a next-steps item, grep the repo for a citation of it (`packages/auth/src/well-known-providers.ts` cites one). Add a test that each link from the two indexes resolves.

**Cross-package impact.** None on packages. `pnpm test` gains `check-brain`; `README.md` changes re-hash the website's sync manifest.

## Slices

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | Scorecard and baseline for the loop's tasks, CLI skeleton; classify every verifier FAIL in the baseline (AC1, input to AC8) | — | opus | high | done | 5782d6bf |
| 2 | One instruction file (AC2) | 1 | sonnet | medium | in-progress | |
| 3 | Routing table and `brain route`, any provider (AC5) | 1 | sonnet | high | in-progress | |
| 4 | Affected checks and the edge scan (AC6) | 1 | opus | high | in-progress | |
| 5 | Machine profile; the benchmark, run alone (AC7) | 2, 3, 4 | sonnet | high | open | |
| 6 | Task workspace and `brain task`, budgets for it (AC3, AC4) | 5 | opus | high | open | |
| 7 | Playbooks, shim generator, doctor; ticket binding (AC10, AC11) | 3, 4, 6 | opus | high | open | |
| 8 | Verification policy from slice 1's evidence; ADR-0084; `PROCESS.md` rewritten; protected set (AC8, AC12) | 1, 7 | fable | high | open | |
| 9 | `architecture.md` paged, no line lost (AC9) | 6 | sonnet | high | open | |
| 10 | `next-steps.md` paged and pruned; the done task retired (AC9) | 9 | opus | medium | open | |
| 11 | CLOSE-OUT: first the swap (shims written, `.claude/commands/` removed); full test suite; AI review, findings fixed; then on the branch this row done, the task file retired (`done/INDEX.md` line, file deleted), docs and next-steps updated, a closing journal entry; push, open the PR. The conductor merges. (AC10, AC13) | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 | opus | high | open | |

## Owner questions

Asked at plan time. None blocks the run: if a question has no answer when its slice starts, the slice applies the default written here and says so in its journal entry.

Q1.1 (slice 1): The request describes things this repo does not have (a plugin wired into every task, several `CLAUDE.md` files, a Linear-driven flow) and reads as written with another setup in mind. Should part 1 proceed for this repo as measured here? | yes / no, the request meant something else | yes. Default: yes.

Q2.1 (slice 2): May the agent delete the six stale command files in your user-level command folder (`adr`, `close-session`, `handoff`, `learn`, `pickup`, `start-task`, all dated July 30) and remove the three worktrees whose PRs are merged and whose trees are clean (`snug-proven-updates`, `snug-claude-key-models`, `snug-desktop-v0.1.5`)? Both sit outside the repo. | yes to both / commands only / no | yes to both. Default: nothing is deleted; `brain doctor` keeps reporting the shadow.

Q2.2 (slice 2): The compound-engineering plugin can only be switched off in your own settings, since the repo's settings file is your local, untracked one. Which do you want? | off for every project (user level) / off in this checkout only (new worktrees still load it) / leave it on | off for every project, if no other project of yours calls it. Default: left as it is; nothing in this repo depends on it either way.

Q8.1 (slice 8): Should the stop list gain one narrow item: a change to the protected set (hard constraints, stop list, scorecard definitions, CI workflows, the never-weaken-a-test rule) needs your approval, so the brain can rewrite its own process but not its own rules or its own grader? | yes / no | yes. Default: the tripwire lands, the stop list stays as it is.

Q10.1 (slice 10): Should the open backlog (156 KB under "Now / next") move into Linear, leaving a short index in the repo? The detailed backlog would stop being public, and Linear ids would appear in branch names and PR titles of this public repo. | yes / keep it in the repo | yes. Default: keep it in the repo, paged and pruned; no Linear issues are created in bulk and no Linear id is written into the repo.

## Decisions & surprises

- **D1 — Three PRs, not one.** The largest recent PR is the evidence against one large PR. Part 1 is sliced here; parts 2 and 3 are planned from part 1's numbers.
- **D2 — `AGENTS.md` only.** Claude Code loads it when no `CLAUDE.md` exists, in sub-agents and headless runs too. Costs accepted: `/init` and `/memory` write `CLAUDE.md` (the gate catches a stray one); Claude Code older than 2.1.277 does not read it (a line in `CONTRIBUTING.md`).
- **D3 — The plugin is not replaced, because nothing here uses it.** Review, simplify, security review and PR watching are built into the tool (`/code-review`, `/simplify`, `/security-review`, `/ship`); planning, the slice loop and the close are this repo's own. Two of its ideas are kept and built in part 2: a lesson is captured in its cheapest durable form (a test before prose), and a measured loop keeps only changes that score better. Switching it off is the owner's setting (Q2.2).
- **D4 — Playbooks are tool-neutral; tool folders hold generated shims.** A provider switch then needs a shim target and a routing profile, nothing else.
- **D5 — Verification is decided by evidence, in slice 8.** Nothing is cut at plan time, and a bucket with little evidence keeps its verifier. This task itself runs under today's rules (a fresh verifier per slice).
- **D6 — The GPU.** Builds and tests here are CPU-bound; part 1 uses cores and memory. A local model on the GPU is tried in part 2 and kept only if it beats the paid model on a fixed set of cheap jobs.
- **D7 — C4.** Product and market findings never enter this repo; the scouts write to Linear. The scorecard and the ledger hold engineering numbers only.
- **D8 — Surprise.** The request's premises about this repo were partly wrong (see Q1.1); the plan follows what was measured.
- **D9 — Surprise.** `trail note` edits `.gitignore` in the main checkout by itself (a comment and a `/graft/` line). The owner keeps `trail` local-only and uncommitted (TASK-20261014-trail-setup; the paths are in the local exclude file), so that edit is never committed: if `git status` shows it, run `git restore .gitignore` before committing. The planning session restored it once. Learnings saved by `trail` stay local for the same reason.
- **D10 — CI scoping moves to part 2.** The plan first skipped only the macOS job's steps. Measured, `workspace` is the longer job in three runs of four, so that saves little, and this PR would itself edit the workflow, so the skip path would first run after the merge. Scoping both jobs from the affected map comes once the map has run locally for a few tasks.
- **D11 — Surprise: the Spec's verdict and commit counts for proven-updates are not that task's.** Its journal holds 37 verdicts, 20 PASS and 17 FAIL, and its branch 37 verifier commits. 34 PASS and 24 FAIL is the total over all the loop's tasks. `brain/scorecard/baseline.json` replaces the Spec's figures.
- **D12 — For slice 8: the *records* bucket has nine verdicts, one short of the ten the rule asks for**, so it keeps its verifier. The margin depends on how two mixed slices are bucketed; `brain/scorecard/verifier-fails.md` shows both ways. *Other code* and *High-tier code* hold behaviour defects and keep theirs on any reading.

## Session journal (append-only, newest last)

### 2026-12-30 23:10 — Jeetu's planning session (fable/high) — session
- Done: measured the current process, checked the tool facts, wrote the spec, plan and Slices table.
- Measurements, reproducible from `main` @ `19a3a77c`: tasks per month `grep -oE '^\- \*\*TASK-2026[0-9]{4}' docs/tasks/done/INDEX.md`; commit kinds and verdicts `git log --format=%s $(git merge-base main <branch>)..<branch>` on `feat/TASK-20261221-proven-updates` and `feat/TASK-20261221-claude-key-models`; task-file peak `git show <deleting sha>^:docs/tasks/active/<id>.md | wc -c`; budgets `node scripts/check-context-budget.mjs`; CI durations `gh run list --workflow ci`.
- Tool facts, from the Claude Code docs (memory, skills, sub-agents, model-config pages) read on 2026-12-30: native `AGENTS.md` loading; commands merged into skills, a personal skill beats a project one; `model:` takes an alias or a full id.

### 2026-12-30 23:35 — plan review (fresh context, fable/high) — review
- **Verdict**: APPROVE WITH CHANGES. Three blockers and ten should-fixes, each checked at the source before folding. Finding → decision:
- Blocker, the repo's settings file is locally excluded and untracked, so the plugin cannot be switched off by a commit → dropped from slice 2; Q2.2 asks the owner.
- Blocker, a legacy ceiling on this task's own file would red the budget gate as the journal grows and again at retirement → no budget entry for single-file tasks; folders only (AC3).
- Blocker, the protected-set check would fail this branch's own close-out, and its approval quote would be deleted with the task → hash pins in `brain/protected.json`; a mismatch fails, the pin update is the deliberate act (AC12).
- Slice 7 deleted the loop it runs on → `.claude/commands/` stays until the close-out's swap; restart steps written in the Plan; slice 7 now after 3, 4, 6.
- `node --test <directory>` fails on Node 24 → a shell glob over flat test files.
- The CI slice saved little and could skip the C2 gate on an unset output → moved to part 2 (D10).
- The affected map missed five edges the workspace graph cannot see → listed in the slice 4 note; an edge-scan test added to AC6.
- The verification rule could drop a verifier for being noisy, had no grouping unit, and its regression count would read zero → buckets, a minimum of ten verdicts, keep by default; `Regression of` header; the conductor runs the checks (AC8, AC1).
- The benchmark was unmeasurable beside parallel rows and on a cached suite → its own row, alone, forced, five runs (AC7).
- Unowned paths (`AGENTS.md`, `README.md`, `docs/code-map/tooling.md`, the website manifest, `brain/README.md`) → owners named in the S lines.
- Two writers on the ledger and the state file → conductor-only (AC3). The 24 KiB brief budget was smaller than this plan → 32 KiB.
- The default for the stale user-level commands left them shadowing the shims → `brain doctor` reports it (AC10).
- Public repo: an account's connector list, the other project's domain and a ticket id do not belong here → removed, reworded, and gated on Q10.1 (AC11).
- Not verified by the review, left as slice notes: turbo's filter on a root-file change; Node 22; Gemini's context-file setting.
- State: plan committed on the branch, Status `planned`, nothing implemented.
- Next step: in a fresh session, `cd /Users/ji/SnugProtocol/snug-engineering-brain`, then `/run-slices TASK-20261230-engineering-brain`.
- Open questions: Q1.1, Q2.1, Q2.2, Q8.1, Q10.1 above, each with a default.

### 2026-12-31 — slice 1 (opus/high)
- **Changed**: `scripts/brain/cli.mjs` finds one module per command in `commands/`; `commands/scorecard.mjs` measures the loop's tasks from git, with `--json`, `--out` and `--fetch`; `brain/README.md` defines every number. Root scripts `brain`, `check-brain` (in `test`) and `test:affected`, which fails as an unknown command until slice 4 adds `affected`. The baseline holds five tasks (PRs #225 to #231). FAILs by bucket: High-tier code 4 of 11 verdicts, all behaviour; other code 17 of 38 (15 behaviour, 1 test, 1 wording); records 3 of 9, all wording. See D11 and D12.
- **Tests**: `pnpm run check-brain` · tree 5782d6bf · exit 0
- **Tests**: `pnpm brain scorecard` · tree 5782d6bf · exit 0
- **Tests**: `pnpm run check-context-budget` · tree 5782d6bf · exit 0
- **Red first**: the test file failed on the missing modules, then on the missing baseline; the later commit-kind rows failed before their rules. The `--fetch` test was added after its code.
- **Deviations**:
  - Q1.1 has no owner answer; its default (yes, proceed) is applied.
  - Pull-request refs are fetched one by one. The planned `refs/pull/*` wildcard downloads the whole history: I stopped it after five minutes and removed its partial pack. Six `refs/remotes/pr/*` refs stay in this clone.
  - Verdicts and fix rounds are read from journal entries, not commit subjects, which repeat a verdict.
  - `conductor` also takes slices verified or folded, rulings and owner questions, not only in-progress rows.
  - Bucketing, and two borderline classes marked in the table, are my judgement.
  - `gate:local` lists root checks itself and does not run `check-brain`; it is outside this slice's paths.

### 2026-12-31 — verify slice 1 (fable/high)
- **Verdict**: PASS
- **How**: read the Spec (AC1, AC8), Plan S1, D1–D12, the slice's entry and `git diff bcbe8e3b..21c024ca`. Nothing in the worktree was changed; probes and mutations ran on copies outside it. Rerun here, exit 0: `pnpm run check-brain` (19 pass), `pnpm brain scorecard`, `check-context-budget`, `check-gate-local`, `check-website-sync`, `check-threat-model`, `check-sandbox-guard`. `turbo run test` was not run: this worktree has no `node_modules` and the slice touches no package.
- **Held**: ten files, all on S1's paths, plus this file. No existing test or check changed; `test` only gained `check-brain`. C1–C5 untouched; no ticket id or launch text in the new files. A fresh `scorecard --json` equals `baseline.json` in `tasks`, `skipped` and `main`. Counted by hand from the four retired task files: 58 verifier entries (5, 5, 11, 37), 34 PASS and 24 FAIL, 26 fix entries, slice by slice as the "Every verified slice" table has them; every heading the reader skips that mentions a verification is a conductor entry. Buckets checked against the files each borderline slice changed (key-models slice 5 did change `claudeKeyCopy.ts` and `SettingsView.tsx`, in `627b8cd5`). The 311 real subjects of PR #229 fall into sensible kinds. D11 and D12 hold. The six deviations are as stated: six `pr/*` refs, two whole packs, no partial one.
- `scripts/brain/commands/scorecard.mjs:211` — a task merged by two pull requests is counted twice where the second branch continues the first: its head still holds the first one's commits, and they are pushed again (probe: 3 commits on the branch, `total` 5). Not in the baseline: #230 and #231 share no commit (2 + 3). The fixture's second part is cut from `main` (`scorecard.test.mjs:176-182`), so no test sees it. Count each sha once.
- `scripts/brain/lib/journal.mjs:9-10` — a verifier or fix heading that carries a time (`### 2026-12-21 14:05 — verify slice 2`) is dropped, not reported as `unread`; this file's planning entries are headed that way. No entry in the baseline has one, and `brain/README.md:21` states the date-only form, so this holds while every verifier and fix entry keeps it. A dropped FAIL would hide from the count that criterion 8's reversal reads.
- `scripts/brain/scorecard.test.mjs` — four mutations of `scorecard.mjs` leave all 19 tests green: `:120` the peak replaced by the last size (in every fixture the last version is the largest); `:129` `ranTheLoop = true` (the "has no slices" rule of `brain/README.md:9` has no row, though the test at `:157` is named for it); `:225` a task naming itself as its own regression; `:72` fetching every ref, not only the missing. The first two are numbers AC1 names, and slice 6's folders can shrink.
- `brain/scorecard/verifier-fails.md:44` — proven-updates slice 3: the verifier's only blocking finding was scope (code placed in another slice's file); the guard that another thread could clear was "not blocking", found by reading. By the file's own rule (the class of the finding that made the FAIL) it fits none of the three classes. It is marked borderline, and *other code* holds thirteen plain behaviour defects without it and `:51`, so slice 8's result does not move.
- `scripts/brain/commands/scorecard.mjs:21,89,98-99` — the id pattern reads an old-loop side file `<id>.s1.md` as the id `<id>.s1`, so a pull request whose title names no task and whose branch has side files finds several ids and is listed as not counted. No effect on the baseline: every title but #231's names its task, and that branch has no side file.
- `package.json:16` — for slice 4: `test:affected` is `cli.mjs affected --run` with no `--base`, and slice 4 does not own `package.json`. Its `affected` has to take `--run` and choose a base by default.
- `package.json:15` — for slice 8 and the close-out: `check-brain` runs only inside the root `pnpm test`. `.github/workflows/ci.yml:92-108` names its checks one by one, as `gate:local` does (disclosed), and workflows are out of scope here, so until part 2 no CI job runs the brain's tests.
