---
description: Codebase learning session — understand an area and improve the written map
---

Learning session on: $ARGUMENTS

1. Start from the written map for the area being learned: its section of `docs/architecture.md`, its page under `docs/code-map/` (index: `docs/code-map.md`), the matching theme pages under `docs/lessons/` (index: `docs/lessons.md`), `docs/glossary.md` terms as you meet them, relevant `docs/decisions/` + `docs/solutions/`.
2. Read the **actual code**. Where docs and code disagree, **code is truth** — note every drift.
3. Explain: entry points, data flow, key files with `file:line`, invariants (especially C1/C2 hard constraints), known defects, test coverage.
4. Close the loop: fix doc drift in a **docs-only commit**; landmines → the matching page under `docs/lessons/`; new terms → glossary.
