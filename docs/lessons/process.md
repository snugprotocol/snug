# Lessons — Agents, reviews and process memory

Part of the [lessons index](../lessons.md).

### Reviews and verification

- **Give every High/Medium merge a fresh-context adversarial review that runs probes, and pair each finder with a refuter that defaults to refuted and must produce a runnable probe.** Authors' green suites missed a credential leak; refuters killed would-be "fixes" to correct code. (2026-07-31, 2026-08-08)
- **Run both a plan review and a diff review on High tier; they find disjoint defect classes, and the second may contradict the first.** Treat findings as inputs to a decision and record rejected ones with their rationale in the task file. (2026-08-08, 2026-08-20)
- **Verify every claim about how existing code behaves at the line.** Put `file:line` beside each "today X does Y" in a contract, and brief reviewers to trace the plan's mechanism claims and real request shapes through the named code, not the plan's prose. (2026-08-21, 2026-09-13, 2026-10-11)
- **Re-derive consequential claims from the primary source before acting on them, whether an agent, a session prompt or memory made them.** Repo visibility, deploys, published versions and agent verdicts were all wrong at least once. (2026-08-13, 2026-10-23)
- **Slices verified one by one still need one review of the whole diff by area: the seams between them are no slice's.** After twenty verified slices it found a sibling route the scrub had not reached, a fake in a suite no slice ran, a quadratic scan and a zero count read as a count (ADR-0082). (2026-12-22)
- **A verdict in a record is no stronger than its weakest source: quote each source beside it and word the verdict to the one that says least.** ADR-0083's first draft called plan credentials "forbidden" while one of its two pages begins "Unless previously approved". (2026-12-21)
- **Treat a comment's claim about another surface as a pointer to verify, not evidence.** Before citing "X renders/enforces Y", grep for the consumer; a doc-comment can describe something nobody built. (2026-08-15)
- **A mechanical check proves only what its mechanism supports; write down what it does not prove beside it, and confirm the fixture can express the failure.** A floor-count assertion and identity-encoded test tokens were both green and blind. (2026-08-20, 2026-08-21)
- **When a control exists in one seat, grep for sibling seats with the same shape that lack it.** Ask it whenever a control is added and before any launch; the pre-launch security fixes were all this shape. (2026-08-21)
- **End multi-phase work with a whole-surface review that traces one datum end to end, asking at each handoff what the receiver trusts that the sender never guaranteed.** (2026-08-10)
- **Commit to a coherent state before dispatching reviewers, and measure any finding that contradicts something measurable.** A reviewer on a mid-edit tree reports confident findings about code that no longer exists. (2026-08-20)
- **Before a status surface claims to mirror a routing decision, enumerate every override layer that can re-route the value per context.** Feed each into the derivation or document the gap; stamping provenance at the decision stays right. (2026-08-26)
- **Before recording a residual as open, find which site the wall belongs to.** A missing call at one site recorded a gap the executor already closed; pin the wall with a test where it stands. (2026-10-09)

### Agent lanes and workflows

- **Give every agent that writes `isolation: "worktree"`.** File-disjoint lanes still share the git index; only read-only reviewers may share a tree, otherwise serialize commits through the orchestrator. (2026-08-12)
- **Open every worktree lane brief with a reset to the task branch.** An Agent-tool worktree starts at the main checkout's HEAD: check `git status --porcelain` is empty, `git reset --hard <task branch>`, then `git log --oneline -3`. (2026-10-24)
- **A consumer's first act is verifying the producer's work exists (commits present, symbols grep-able), not trusting the summary.** Read an empty fan-out result as a possible tool failure, and budget one integration probe across green components. (2026-08-12)
- **When lanes run in parallel, land every shared seam first in one sequential lane: the type surface as throwing signatures and every new user-visible sentence by key.** (2026-10-12)
- **Give every file the criteria can reach an owner, or name who fixes findings outside every lane.** Tell lanes what to do when the contract makes a forbidden file red: report it under deviations and move only the pin, never the behaviour. (2026-10-04, 2026-10-10)
- **A fold is done only when every copy is changed.** Grep every copy of a pinned value across suites before saying "folded", and list every call site of a changed shared signature with its owning lane in the fold record. (2026-10-12, 2026-10-24)
- **Fold a review pins-first: write a failing test for every finding before any code lane starts.** Then "folded" is a test result, not a reviewer's sentence. (2026-10-12)
- **Write orchestrator corrections made while a lane runs into the task file's journal, where the next lane reads.** (2026-10-10)
- **Serialize suites that boot servers on fixed ports, or give lanes per-lane ports or a lock.** Parallel e2e lanes collided on the fake IdP's port. (2026-10-10)
- **Journal a workflow's run id when it starts; after a harness death, resume it instead of re-planning.** Before trusting a replayed phase that wrote files, confirm the tree still holds its output. (2026-09-05)
- **When a tool call writes `\uXXXX` into source, write the line through a script that emits the escape and check the bytes with `od`.** A decoded U+2028 inside a regex literal reds every importing suite. (2026-10-11)

### Plans, contracts and owner steps

- **Run several fresh-context plan reviews before any test, fold the findings the lenses share first, and name every finding → decision in a fold record.** Treat disagreements between lenses as the design question worth most thought. (2026-10-11)
- **Propose into a codebase's stated doctrine: before extending an enum or state machine, grep its module for rationale comments.** A "WHY NOT NEW STEPS" block rejected exactly the planned step. (2026-08-19)
- **Before adding a variant to a discriminated set, name the discriminator.** A member sharing the discriminant value is invisible to consumers; that is a redesign, not a variant. (2026-08-22)
- **When a plan orders a publish, push or release, write the order the tool's preflights enforce, then the constraint that order protects.** `publish-starters.mjs` only publishes from a fresh `origin/main`. (2026-10-12)
- **Before an irreversible publish whose bytes consumers bake in, enumerate every distributed consumer and grep what each baked.** Plugin builds had already baked conflicting `0.1.0` hashes. (2026-10-09)
- **When a counter handed to a sibling can coincide with a real value, pick one named rule instead of widening the counter.** (2026-10-10)
- **Derive any number a document cites (grep the code) or leave the number out.** (2026-10-10)
- **Verify a public-facing name (package, command, message) against GitHub, npm and the web in the session it is proposed.** (2026-07-31)
- **Check a document derived from a spec by diffing sets and modality, not token presence; grep the source for each MUST/never/always.** (2026-08-07)
- **Make a vocabulary scan that decides what ships parse the language (TypeScript compiler API), not regex it.** Regex reads import specifiers as copy and misses JSX text. (2026-10-10)
- **A slice never takes a feature out to get under a gate's number; a size gate the work outgrows is an owner question, with each option measured.** Swapping the start-up check out of the host kit kept `check-host-kit` green and would have shipped the kit without the check (ADR-0082). (2026-12-22)

### Project memory and records

- **Before the first commit on a machine, check `git config user.name` and `user.email`; with neither set, git makes an author up from the account and the hostname.** 28 commits of one task carried such an author before anyone looked. Do it before the first push above all: a rewrite and a force-push move the branch, but the host keeps serving a pushed commit by its sha until it is purged there. (2026-12-31)
- **Urgency does not exempt a change from the gates: write the task file first even when the fix is obvious.** (2026-08-18)
- **Run `git status` before the first add, and never `git add -A` on a branch not cut from a clean tree.** A blanket add swept another task's uncommitted work into a squash merge. (2026-08-18)
- **When a journaled mistake repeats, rewrite the entry as a procedure change that makes the error unreachable, never as "be careful".** (2026-08-08)
- **When a task fixes another task's numbered finding, strike it in place in `next-steps.md` with the closing commit; add a dated errata line when a threat-model premise flips.** (2026-08-26)
- **Before retiring a task, read its last journal entries and carry recorded completions into `next-steps`.** Otherwise finished owner work comes back as owed. (2026-10-09)
- **Treat a "what this version did not do" scope note as an open work item with an owner, and brief the next pass to find it.** (2026-08-21)
- **Before any downstream publication, `git fetch --all && git branch -a -v` in the downstream clone and land or delete every unmerged branch with a reason.** (2026-08-20)
- **Write a Gate-2 threat-model delta beside the task file (`docs/tasks/active/<task>.threat-delta.md`); move it into `docs/security/` only with its ledger row.** `check-threat-model` TM3 reds on an unledgered delta. (2026-10-23)
- **Make an operator walk's steps idempotent and self-advancing, regenerate deterministic inputs at boot, and let the page return results as data (`db` + `read_db`, or one-line JSON).** (2026-09-05)

### Dependencies, gates and assets

- **Never list forbidden secrets in plaintext in a guard; hash them, and have the planted-token test recover its sample from the hash set.** Keep ordinary English and public bylines out of a must-be-zero term list, or false positives hide real hits. (2026-08-21)

- **After editing a package's src, rebuild it before trusting a dependent app's tests.** Apps resolve `@snugprotocol/*` through `dist/`; root `turbo run test --force` rebuilds, bare `vitest` does not. (2026-08-15)
- **Classify a dependency advisory by reachability in what you ship, not severity.** Read `pnpm why` and the config first. (2026-08-24)
- **Pin `pnpm.overrides` to the line you mean (`"^3.3.18"`), never `>=`, and check the lockfile for what resolved.** `>=` installs the newest major. (2026-08-24)
- **Before you write "fixed" beside an advisory, find what builds the artifact that ships.** The WhatsApp helper is built by a fresh `npm install` and pinned by hash, so a lockfile bump changed nothing for its users. Say "fixed in the tree" and name the release that delivers it. (2026-12-31)
- **Diagnose a wrong module with `createRequire(cwd).resolve('<pkg>')`, and declare the dependency in-repo.** Node resolution walks above the repo, so a `node_modules` in `$HOME` can win. (2026-08-24)
- **Test a dependency upgrade by diffing rendered output, not the exit code.** Strip styles and normalize hashes, but do not normalize whitespace; check inline-element adjacency. (2026-08-24)
- **When `gate-local` fails the desktop leg locally, read the FATAL line first; a running `Snug.app` holds the single-instance lock.** Quit it gracefully and re-run `--legs=desktop`. (2026-08-27)
- **Edit a derived page's upstream source (per `docs-sync.json`) first, then the page, then re-hash.** (2026-08-27)
- **Draw social cards (generated SVG) rather than screenshot the product, and check what a card shows before any re-scrape.** The re-scrape pins the image in caches for weeks. (2026-08-27)
- **Audit copy nobody sees (alt, aria-label, title, meta) as a separate pass.** A retired claim survived there. (2026-08-27)
- **Make a caption, alt text or label describe the asset as it is; when copy and asset disagree, regenerate the asset.** (2026-08-27)
- **Before calling an asset unmaintainable, look for its generator in `scripts/` and the runbooks.** The org banner comes from `scripts/build-social-previews.mjs`. (2026-08-27)
