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
