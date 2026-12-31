---
description: Record an architecture decision in docs/decisions/
---

Argument: the decision, in a line. A draft needs no approval; the only stops are the [stop list](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner).

1. Read `docs/decisions/README.md`: the conventions, the template, the next number. Records are append-only.
2. Write `docs/decisions/<NNNN>-<short-title>.md`, under a page: status, date and task; the context; the decision, as a rule a later session can follow; the alternatives and why not; the consequences. Quote a source for each claim about something outside this repo.
3. In the same commit: its line in the README's index; the status line of any record it amends or supersedes (ADR-0027); and, if the architecture changes, `docs/architecture.md` or the page it names, and the package's page under `docs/code-map/`.
