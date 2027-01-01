---
title: "TASK-20261231-hardening at its close: what supersedes the run's earlier learnings (zod caps, advisories, Settings import), and restoring a backup"
author: Jeetu
date: 2027-01-01
branch: fix/TASK-20261231-hardening
touches:
  - packages/protocol/src/instant.ts
  - packages/protocol/package.json
  - apps/playground/src/platform/openFile.ts
  - apps/playground/src/state/userdb.ts
  - apps/playground/src/agent/dataTools.ts
  - scripts/check-overrides.test.mjs
  - scripts/gate-local.mjs
  - brain/affected.json
---

## Decided
- Supersedes "the string caps cannot" and "a protocol change" in the learning of 2026-12-31 on zod above 4.4. What was established: zod 4.6.6 and 4.6.7 could not be taken inside that task's limits (only the datetime and URL call sites of `packages/protocol` were open to edits). With a UTF-16 check beside each string cap in `packages/protocol/src`, 4.6.7 showed 0 accept differences from 4.4.3 over 276,000 generated inputs to the exported protocol schemas: a sample, not a proof. It does not cover `apps/server/src/routes/invoke.ts` or `apps/playground/src/schedule/appRun.ts`, and the https URL seat in `connection-requirement.ts` needs its check before `z.url()`. GHSA-mrhx-c7xc-m3w5 stays open; zod stays at 4.4.3.
- Supersedes, in the learning on dependency advisories: zod is pinned to exactly `4.4.3`, no longer `^4`, and is not moved by a lockfile change; `zip` is gone from `Cargo.lock`; Settings' import and the open-file route both go through `confirmThenReplaceUserFile`, and `confirmViaDialog` is exported.
- Supersedes, in the learning on what to do next: Settings' import now asks before it replaces.
- A restore opens the backup over a memory backend before it writes it (`backupProblem` in `state/userdb.ts`). A backup that opens `locked` is a success: the unlock screen takes over.
- The replace prompt is asked again when the database changed state while it was open, because "overwritten" and "nothing to lose" are different questions.
- `check-overrides` is in root `pnpm test` and the `workspace` leg of `gate:local`, not in `ci.yml`: `.github/workflows` is in the protected set, which only the owner changes.

## Tried and ruled out
- A 6 MiB fixture for "too large": the import cap is `USERDB_LIMITS.MAX_USERDB_BYTES`, 64 MiB, so it only proved "not a database".

## Watch out
- `trail check` matches words, not meaning. On this branch it reported 20 conflicts and each one read was a keyword match; the zod pin is the decision of the learning it was said to break.
- Astro 7.4.14 refuses a Node older than 22.23.4, so `pnpm build` at the root does too.
