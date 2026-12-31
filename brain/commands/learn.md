---
description: Learn an area of the codebase and correct its written map
---

Argument: the area.

1. Start from the map: what `docs/architecture.md`, `docs/code-map.md` and `docs/lessons.md` name for the area, `docs/glossary.md` for the terms, and the decisions and solutions that concern it. Leave the other pages closed.
2. Read the code itself. Where the docs and the code disagree, the code is right: note each place.
3. Explain: entry points, the way the data goes, the key files with `file:line`, what must always hold (C1 and C2 first), known defects, what the tests cover and what they do not.
4. Correct the docs in a commit of their own, on a branch: drift where it stands, a trap on its page under `docs/lessons/`, a new term in the glossary. Then `pnpm run check-context-budget`.
