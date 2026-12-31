# What the verifiers' FAILs were

The evidence for criterion 8 of TASK-20261230-engineering-brain: which kinds of work a fresh verifier per slice has caught real defects in. It covers every verdict in [`baseline.json`](baseline.json); `scripts/brain/scorecard.test.mjs` holds the tables to that file and to each other. Written once, by reading the verifier entries of the retired task files (`git show <retiring commit>^:docs/tasks/active/<id>.md`); it is a judgement, not a generated file.

**Class** is that of the finding that made the verdict a FAIL; where several did, the most serious one.

- *behaviour defect*: the product, or a command an agent executes, did or said the wrong thing.
- *test defect*: the behaviour was right and no test would have noticed it breaking.
- *record wording*: a document stated something untrue or stronger than its source.

**Bucket** is the slice's, by the riskiest path it changed.

- *High-tier code*: `packages/protocol`, `packages/runner`, `packages/auth`, release or CI configuration, or code that handles a credential (C1) or the sandbox (C2). The reason is given where the path alone does not show it.
- *other code*: any other source, and `.claude/commands/`, whose text is executed.
- *records*: documents only.

## Per bucket

| Bucket | Verdicts | PASS | FAIL | Behaviour defect | Test defect | Record wording |
|---|---|---|---|---|---|---|
| High-tier code | 11 | 7 | 4 | 4 | 0 | 0 |
| other code | 38 | 21 | 17 | 15 | 1 | 1 |
| records | 9 | 6 | 3 | 0 | 0 | 3 |

What to know before applying the ten-verdict rule to *records*:

- The bucket is one verdict short of ten, so by the rule it keeps its verifier. The margin is a bucketing choice. Slice 5 of TASK-20261221-claude-key-models was documents plus one line of interface copy; counted as records it adds two verdicts and one wording FAIL, and the bucket would qualify. Slice 1 of TASK-20261207-plan-then-fresh-session changed only command files; counted as records it adds a behaviour defect, and the bucket would not.
- All three FAILs are one slice (18), and none was cosmetic: its first two passes corrected how far an open credential residual reached. The code was then fixed in slice 20 of the same task.

## Every FAIL

| Task | Slice | Bucket | Class | Reason |
|---|---|---|---|---|
| TASK-20261207-plan-then-fresh-session | 1 | other code | behaviour defect | the branch lookup in `/run-slices` and `/pickup` matched nothing for a full task id, the form the start line prints |
| TASK-20261221-claude-key-models | 1 | High-tier code | behaviour defect | the parsed model dropped `max_input_tokens` |
| TASK-20261221-claude-key-models | 2 | High-tier code | behaviour defect | an error body that is not a JSON object was forwarded raw, so an escaped echo of the key passed the scrub |
| TASK-20261221-claude-key-models | 2 | High-tier code | behaviour defect | second pass: a rejected key came back as an unnamed error, and the scrub's pattern took quadratic time on a run of backslashes |
| TASK-20261221-claude-key-models | 3 | High-tier code | behaviour defect | a scheduled, unattended app run still sent the interactive thinking level |
| TASK-20261221-claude-key-models | 4 | other code | behaviour defect | Settings and the chip said a model was "not on your account" when no account list had been read |
| TASK-20261221-claude-key-models | 5 | other code | record wording | ADR-0083 gave a verdict stronger than one of its two sources |
| TASK-20261221-proven-updates | 2 | other code | behaviour defect | a block missing its end marker was applied as an edit; a tolerant match replaced the wrong span; a cut document was accepted |
| TASK-20261221-proven-updates | 2 | other code | behaviour defect | second pass: a block missing its opening line was dropped in silence and the others applied |
| TASK-20261221-proven-updates | 2 | other code | behaviour defect | third pass: a search text holding a divider line, or a page showing the grammar, installed a wrong change |
| TASK-20261221-proven-updates | 3 | other code | behaviour defect | blocked on code placed in another slice's file; the same entry found the overwrite guard could be cleared from another thread (borderline: the block itself was scope) |
| TASK-20261221-proven-updates | 4 | other code | behaviour defect | the running frame could stop following the file for the rest of the view's life |
| TASK-20261221-proven-updates | 6 | other code | behaviour defect | a turn whose file calls all failed was not counted as an attempt, so the reply could claim a change |
| TASK-20261221-proven-updates | 9 | other code | behaviour defect | the Responses adapter could run a cut tool call with empty arguments |
| TASK-20261221-proven-updates | 10 | other code | behaviour defect | the handoff prompt had no place for the thread history and told the model a false cause |
| TASK-20261221-proven-updates | 11 | other code | test defect | the choice made from the draft's current size was right, and no test failed when it was mutated |
| TASK-20261221-proven-updates | 12 | other code | behaviour defect | a change sent beside a read block was not counted as an attempt |
| TASK-20261221-proven-updates | 13 | other code | behaviour defect | Settings did not say that the declared limits apply to every local model (borderline: a missing sentence of interface copy) |
| TASK-20261221-proven-updates | 14 | other code | behaviour defect | a cut reply was replayed in the act's last segment |
| TASK-20261221-proven-updates | 15 | other code | behaviour defect | a framed reply holding two documents installed their concatenation |
| TASK-20261221-proven-updates | 15 | other code | behaviour defect | second pass: a block whose markers were wrapped was skipped in silence while its neighbours applied |
| TASK-20261221-proven-updates | 18 | records | record wording | six false or understated statements in the record, one of them the reach of an open credential residual |
| TASK-20261221-proven-updates | 18 | records | record wording | second pass: two security statements contradicted by the project's own measurements |
| TASK-20261221-proven-updates | 18 | records | record wording | third pass: one false clause in the code map |

## Every verified slice

| Task | Slice | Bucket | PASS | FAIL | Why High |
|---|---|---|---|---|---|
| TASK-20261207-slice-loop | 1 | records | 1 | 0 | |
| TASK-20261207-slice-loop | 2 | other code | 1 | 0 | |
| TASK-20261207-slice-loop | 3 | other code | 1 | 0 | |
| TASK-20261207-slice-loop | 4 | records | 1 | 0 | |
| TASK-20261207-slice-loop | 5 | records | 1 | 0 | |
| TASK-20261207-plan-then-fresh-session | 1 | other code | 1 | 1 | |
| TASK-20261207-plan-then-fresh-session | 2 | records | 2 | 0 | |
| TASK-20261207-plan-then-fresh-session | 3 | records | 1 | 0 | |
| TASK-20261221-claude-key-models | 1 | High-tier code | 1 | 1 | C1: the client that sends the key |
| TASK-20261221-claude-key-models | 2 | High-tier code | 1 | 2 | C1: the key scrub |
| TASK-20261221-claude-key-models | 3 | High-tier code | 1 | 1 | C1: the key's own model list |
| TASK-20261221-claude-key-models | 4 | other code | 1 | 1 | |
| TASK-20261221-claude-key-models | 5 | other code | 1 | 1 | mostly documents, one line of interface copy |
| TASK-20261221-proven-updates | 1 | High-tier code | 1 | 0 | `packages/runner` |
| TASK-20261221-proven-updates | 2 | other code | 0 | 3 | |
| TASK-20261221-proven-updates | 3 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 4 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 5 | High-tier code | 1 | 0 | C2: a second sandboxed frame |
| TASK-20261221-proven-updates | 6 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 7 | other code | 1 | 0 | |
| TASK-20261221-proven-updates | 9 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 10 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 11 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 12 | other code | 2 | 1 | |
| TASK-20261221-proven-updates | 13 | other code | 2 | 1 | |
| TASK-20261221-proven-updates | 14 | other code | 1 | 1 | |
| TASK-20261221-proven-updates | 15 | other code | 1 | 2 | |
| TASK-20261221-proven-updates | 16 | other code | 1 | 0 | |
| TASK-20261221-proven-updates | 17 | other code | 1 | 0 | |
| TASK-20261221-proven-updates | 18 | records | 0 | 3 | |
| TASK-20261221-proven-updates | 19 | other code | 1 | 0 | |
| TASK-20261221-proven-updates | 20 | High-tier code | 2 | 0 | C1: provider error text into an app |
