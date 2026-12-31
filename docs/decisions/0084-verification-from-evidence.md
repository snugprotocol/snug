# 0084 — Who verifies what is set from the loop's own record; what only the owner changes is pinned

- **Status:** accepted
- **Date:** 2026-12-31
- **Task:** TASK-20261230-engineering-brain
- **Amends:** [0080](0080-slice-loop.md) (decisions 1 to 4 and where its mechanics live), [0081](0081-plan-and-run-in-separate-sessions.md) (the commands it names and what saved state is), [0079](0079-context-budgets-enforced-by-the-gate.md) (decision 8, the two legacy ceilings)

## Context
The slice loop of ADR-0080 has run five tasks. The owner asked for a process that gets lighter as it learns, and the loop's cost is on record: on TASK-20261221-proven-updates 215 of 311 commits were process, not work (`brain/scorecard/baseline.json`). The cheap answer is to verify less. This record decides how much less, from what the verifiers actually found, and nothing is cut on a feeling.

## The evidence
`brain/scorecard/verifier-fails.md` classifies all 58 verdicts of the baseline, 34 PASS and 24 FAIL, by the riskiest path the slice changed:

| Bucket | Verdicts | PASS | FAIL | Behaviour defect | Test defect | Record wording |
|---|---|---|---|---|---|---|
| High-tier code | 11 | 7 | 4 | 4 | 0 | 0 |
| other code | 38 | 21 | 17 | 15 | 1 | 1 |
| records | 9 | 6 | 3 | 0 | 0 | 3 |

Three more facts were read for this record from the same four retired task files (`git show <retiring commit>^:docs/tasks/active/<id>.md`). They are a reading, spot-checked, not a generated number:

- **E1 — No FAIL came from rerunning the builder's checks.** Of the 24, 13 were found by a probe the builder's commands did not make (a hand-written input, a mutation, a scripted turn), 8 by reading the diff against the spec or a source, 3 by both.
- **E2 — The verifier's reruns agreed with the builder.** 48 of the 58 entries reran some or all of the slice's named commands. A named command came out red in two, both from a quoting fault in the journal line, none from a defect. The conductor's own reruns were red four times where the builder had journaled green, each under machine load and green when run again, and they showed that a recorded line is not always what it claims: one, two commands joined by `;`, exited 0 past a failing first command.
- **E3 — Fixes.** 18 slices had a FAIL. 14 passed at the first verdict after their first fix; 4 needed a second, and 2 of those never passed whole (one was split, one corrected by the conductor). The first fix came from the builder's model in 11 slices, at a higher effort in 10 of them (10 of the 11 passed next), and from another model in 7 (4 passed). Every fix was written by a fresh agent: the record holds no fix by a resumed session.

## Decision
1. **The rule.** A bucket loses its fresh verifier per slice only if the baseline holds at least ten verdicts for it and none of its FAILs was a behaviour or a test defect. High-tier code keeps one whatever the numbers say.
2. **Applied, no bucket loses it.** *High-tier code* and *other code* hold 4 and 16 such defects. *Records* holds none but has nine verdicts, one short. The margin is a bucketing choice (counting one mixed slice as records gives eleven verdicts and still no defect; counting another gives a behaviour defect), and its three FAILs were not cosmetic: two corrected how far an open credential residual reached. Thin evidence keeps the heavier rule. So every slice of a Medium or High task, documents included, gets a fresh verifier. Low tasks have none, as before: the baseline holds no verdict on one.
3. **The verifier probes; it does not rerun the slice's checks** (E1, E2). It reads the diff against `task.md`, probes, mutates, and fixes nothing.
4. **The conductor runs each slice's checks, once, in code**: `pnpm brain task check` runs the commands the slice's record names at its commit and writes the result to the ledger; a slice is not set done without it. The builder's own run is how it works, not evidence. E2 would let this run go as well; it stays, because it is the one run the record of a slice then rests on, and E2 shows a builder's test line can pass without testing.
5. **The first fix goes back to the builder's own session** where the tool can resume it. Where it cannot, and for the second fix, a fresh agent one tier up, as before; after two the slice is blocked. At Medium and High a fresh verifier still judges every fix, so who writes the first fix changes and who judges it does not. E3 shows the builder's model can fix its own slice. It holds no resumed session, and almost none at the builder's effort, so this is a trial, read on the scorecard's fix rounds against the baseline's 4 second rounds in 18.
6. **One review of the whole diff by area at the close-out** stays for every task, whatever the slices' verdicts (lessons 2026-12-22: the seams between slices are no slice's). Documents are graded by the mechanical checks as well: budgets, links, the website sync.
7. **The protected set.** `brain/protected.json` pins by SHA-256 the hard constraints and the process rules of `AGENTS.md` (the never-weaken-a-test rule among them), the stop list of `PROCESS.md`, the scorecard's definitions (`brain/README.md`) and its baseline, `.github/workflows/`, and its own list of pins. `pnpm run check-brain` fails on a mismatch; `pnpm brain protected --write` re-pins, so a change reaches the diff as two edits. It is a tripwire, not a lock: it shows a change was noticed, not who approved it.
8. **The stop list is unchanged: four items.** Whether a change to the protected set must wait for the owner was asked as Q8.1 of the task and had no answer when this was written, so its written default holds.
9. **How this is reversed.** Nothing here is automatic: a bucket that reaches ten verdicts keeps its verifier until a later ADR applies the rule to a later scorecard. Decisions 3 and 5 return to the heavier rule on the first regression (a task whose header names another under `Regression of`) that a rerun or a fresh fix agent would have caught, or when second fix rounds rise above the baseline's share.

### The mechanics ADR-0080 and ADR-0081 describe, as amended
- **A row carries a tier, not a model** (0080 §1, §2). `pnpm brain route` turns tier and role into a model and an effort from `brain/routing.json`, for any provider profile; the ceiling and the one-rank fallback are code. No model name is left in `PROCESS.md`, the task template or a playbook, the close-session playbook included: the session that closes a task runs on the model it has, and only its review is routed.
- **A task is a folder** (0080 §3, §4; 0081 §1): `task.md`, one record per slice, and a table and a ledger written through `pnpm brain task`. A parallel slice writes only its own record, so a fold is a plain merge. Saved state is that folder, committed on its branch.
- **Workflows are playbooks** in `brain/commands/`, written for any agent tool; tool folders hold generated shims. They replace the command files both records name. `AGENTS.md` is the one root instruction file.
- **Checks follow the change**: `pnpm test:affected`, from `brain/affected.json`.
- **ADR-0079 §8 is spent.** `architecture.md` and `next-steps.md` are indexes of at most 8 KiB over pages of at most 24 KiB; no legacy ceiling is left. Task folders are graded too.

## Alternatives considered
- **Drop the verifier for documents now.** Rejected: one verdict short, on a margin that depends on bucketing, in a bucket whose only failing slice misstated a credential risk three times.
- **One evaluator at the end, none per slice.** Anthropic's harness write-up did this ("I moved the evaluator to a single pass at the end of the run rather than grading per sprint") and says when an evaluator pays: "It is worth the cost when the task sits beyond what the current model does reliably solo." Rejected for now: 20 of the 24 FAILs were behaviour or test defects caught slice by slice, and the baseline cannot say whether one pass at the end would have found them. The same text says "every component in a harness encodes an assumption about what the model can't do on its own", so this is re-tested when the model changes, on part 2's replay set.
- **Keep the verifier's reruns.** Rejected: E1 and E2. They cost a suite per verdict and found nothing the conductor's run did not.
- **A fresh, stronger agent for every fix**, as before. Kept wherever a session cannot be resumed, and for the second round: E3 is too thin to drop it there.
- **A lock instead of a tripwire.** A stop-list item is the owner's to add (decision 8). A repository ruleset is outside this task, and a hash cannot tell who made the second edit.
- **Pin the scorecard's code and tests as well.** Rejected: every bug fix would trip it. The definitions and the baseline are pinned, and the never-weaken-a-test rule covers the tests.

## Consequences
- Verification gets lighter in two places only: the verifier's reruns and who writes a first fix. The loop's cost is cut mostly elsewhere, by bookkeeping that moved from prompts into code.
- `check-brain` runs in `pnpm test`, not in CI: workflows were out of this task's scope. Until part 2 wires it, the tripwire fires locally and at the close-out, not on the pull request.
- Only the first provider profile has run a slice. A live run on another needs part 2's runner.
- Sources, re-read 2026-12-31: [Harness design for long-running application development](https://www.anthropic.com/engineering/harness-design-long-running-apps) (the three quotes above); [Darwin Gödel Machine](https://arxiv.org/abs/2505.22954), whose abstract says the system "empirically validates each change using coding benchmarks" and that "All experiments were done with safety precautions (e.g., sandboxing, human oversight)". Keeping this repo's grader and rules out of the loop's silent reach is this task's inference from it, not that paper's claim.
