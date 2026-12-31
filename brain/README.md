# brain/

The data of this repo's engineering process; its code is in `scripts/brain/`, one file per command. `pnpm brain` lists the commands, `pnpm run check-brain` runs their tests (part of `pnpm test`).

## The scorecard

`pnpm brain scorecard` measures each task the slice loop ran, from git alone. `--json` prints the data, `--out <file>` writes it, `--fetch` gets the pull-request commits a clone lacks. `scorecard/baseline.json` is the state before the process changes of TASK-20261230-engineering-brain; do not regenerate it. `scorecard/verifier-fails.md` says what each FAIL in it was.

A task counts when it was merged by a pull request at or after the one that added ADR-0080 and its task file has slices. Pull requests that do not qualify are listed as not counted.

| Number | Definition |
|---|---|
| hours | first commit written on the branch, to the last merge |
| commits by kind | read from the commit subject, first match wins: `verify` (a verifier's entry), `fold` (a merge or fold), `conductor` (rows started, slices verified or folded, rulings, owner questions), `journal` (journal, row and side-file updates), `fix` (`slice <k> fix <n>`); anything else is `work`, planning and close-out included |
| pass, fail | verdicts in the verifier entries of the task's record. `unread` is a verifier entry that states neither; it should be 0 |
| fix rounds | entries headed `slice <k> fix <n>` |
| peak bytes | the largest the task's file, or folder, was at any commit of the branch |
| regressions | other tasks, merged or active, whose header names this one under `Regression of` |
| context | bytes at `HEAD` of the root agent files, the docs read when planning (index and pages apart), and the largest active task |

The entry headings are a contract with whatever writes the journal: `### <date> — verify slice <k>…` with a `- **Verdict**: PASS` or `FAIL` line, and `### <date> — slice <k> fix <n>…` (`scripts/brain/lib/journal.mjs`).

## Routing

`pnpm brain route --tier <tier> --role <role>` picks a model and an effort from `routing.json`. `providers` there is the one setting: the first does the work, a second, when there is one, verifies. Only the first profile has run a slice. The others are defined and their resolution is tested, nothing more: a live run on another provider needs a runner with an adapter for that provider's agent tool, which is part 2 of the program. Until then a slice runs in the tool its conductor runs in.

## Verification

[ADR-0084](../docs/decisions/0084-verification-from-evidence.md) sets who verifies what from `scorecard/verifier-fails.md`; what an agent follows is Gate 5 of [`PROCESS.md`](../docs/engineering/PROCESS.md) and [`commands/run-slices.md`](commands/run-slices.md). The numbers that would change it are the scorecard's: pass and fail, fix rounds, regressions.

## The protected set

`protected.json` pins by SHA-256 what only the owner changes. `pnpm brain protected` compares the tree with it, and so does `pnpm run check-brain`.

| Pinned | Where |
|---|---|
| the hard constraints, C1 to C5 | `AGENTS.md`, the block under "Hard constraints" |
| the rules of the process: never weaken a test, never commit to `main`, never publish unasked | `AGENTS.md`, the block under "Process" |
| the one instruction file, every byte: a line beside the two blocks has a rule's force too | `AGENTS.md` |
| the stop list | `docs/engineering/PROCESS.md`, "When the agent stops for the owner" |
| what each number of the scorecard means | this file, "The scorecard" |
| the baseline | `scorecard/baseline.json` |
| the CI workflows | `.github/workflows/`, every file |
| the list above | `protected.json`, `list` |

A pin is a file, a folder, or one section of a file: from the one line that starts with `section` to the next heading of its level or above, or, under a bold lead line, to the next blank line.

A change to a pinned thing turns the check red until `pnpm brain protected --write` re-pins it, so it reaches the diff as two edits; name it in the task's plan and in the pull request. Never re-pin to get a check green. It is a tripwire, not a lock: it shows a change was noticed, not who approved it, and the stop list has no item for it (ADR-0084, decision 8). `check-brain` also fails on a second instruction file: an `AGENTS.override.md`, or an `AGENTS.md` anywhere but the root.

Not pinned, so a change there passes and is for the review of the diff to read: the scorecard's code and its tests, which the never-weaken-a-test rule covers; the check's own code, `scripts/brain/commands/protected.mjs`, where one edit can skip a pin (a test changes what each pin of this repo covers and fails if the check stays quiet); text added to `PROCESS.md` outside the stop list, a section of exceptions to it included; what the workflows run, as against how they are defined: the scripts of `package.json`, and a new `.github/actions/`, which does nothing until a workflow, which is pinned, uses it; a file of any other name that one tool loads as instructions.
