# Lessons — index

Rules learned the hard way, one page per theme under [`lessons/`](lessons/). **At Gate 2, read this index, then only the pages whose "load when" line matches the task.** Do not read them all (ADR-0079).

| Page | Load when the task… | Covers |
|---|---|---|
| [tests.md](lessons/tests.md) | writes or reviews tests, fixtures, mocks or assertions | mutation checks, seams and fakes, assertion targets, clocks, walking the product |
| [green-runs.md](lessons/green-runs.md) | runs a gate, reads CI or local results, or measures a budget | exit codes, the turbo cache, Node and zsh traps, flakes, what a green proves |
| [browsers.md](lessons/browsers.md) | changes UI, CSS, layout, or anything proven in a real browser or WebView | rendered-page proof, responsive layout, browser capabilities, boot and persistence |
| [security-seams.md](lessons/security-seams.md) | touches credentials, scrubbing, iframes or IPC, consent gates, wiring across packages, or a reader of model output | the C1 token boundary, untrusted model output, C2 sandbox frames, seam identity and guards |
| [data-loss.md](lessons/data-loss.md) | changes how the user's file is opened, saved, encrypted, synced, imported or renamed, or adds a write gate, cap or refusal | never losing the user's copy, write gates and caps, honest fakes for them, gate hygiene |
| [storage-config.md](lessons/storage-config.md) | changes persisted data, release or deploy scripts, CI gates, env config, or runs scripted edits | storage invariants, the signing pipeline, gates, tooling traps |
| [diagnosis.md](lessons/diagnosis.md) | debugs a failure, a stream, a process lifecycle or a model's output | reproduce before theorising, failure classes, stream and prompt forensics |
| [process.md](lessons/process.md) | plans multi-agent work, reviews, publishes or Gate 6 records | lane isolation, review discipline, verifying claims, memory hygiene, dependency traps |

Most tasks need two or three pages. A task in `packages/protocol`, `packages/runner` or `packages/auth` always loads `security-seams.md`.

## Adding a lesson (Gate 6)

- One bullet on the matching page: **the rule in bold, imperative and self-contained.** One clause on where it bit. `(YYYY-MM-DD)`
- Look for the rule on the page first. If it is there, sharpen that bullet and add the date; do not add a second.
- Source comments cite lessons by date (`lessons 2026-08-10`). A merged bullet keeps every date it merges; a rule whose date is cited from code is never dropped.
- Each page has a byte budget enforced by `pnpm run check-context-budget`. When a page is full, merge or drop a rule that later work superseded before adding. The story of the incident belongs in the PR and in `docs/solutions/`; git history keeps the rest.

History: this file was a single 256 KB page until 2026-11-28. The pre-split text is in any commit before TASK-20261128-context-budgets (`git log -- docs/lessons.md`).
