---
description: Record an architecture decision in docs/decisions/
---

Record an architecture decision: $ARGUMENTS

The only stops are the stop list: [`docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner`](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner). This command adds none; a draft needs no approval.

1. Read `docs/decisions/README.md` (conventions, template, next number; append-only).
2. Draft: Status/Date/Task, Context, Decision (as a rule future sessions can follow), Alternatives considered, Consequences. Under a page.
3. Write `docs/decisions/NNNN-<kebab-title>.md`, index it in README.md, and commit. If it supersedes or amends an ADR, update that ADR's status line in the same commit (ADR-0027). If it changes current architecture, update `docs/architecture.md` (and the package's page under `docs/code-map/`) in the same commit.
