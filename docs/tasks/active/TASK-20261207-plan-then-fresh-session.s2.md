### 2026-12-07 — slice 2 (sonnet/low)
- **Changed**: `docs/engineering/PROCESS.md` Gate 2 now sets Status `planned`, pushes, prints the plan and start line, and ends the session (no run, no stop); `## The slice loop` says the run starts only from saved state in a fresh session via `/pickup` or `/run-slices`, which set `in-progress`. `docs/engineering/PROMPT_TEMPLATES.md` manual start prompt ends after commit + push + printing; the run-the-slices section says to use a fresh session. The "run the slice loop at once" wording is gone from both files.
- **Tests**: `node scripts/check-context-budget.mjs` · exit 0
- **Tests**: `grep -q 'Status\*\* to `planned`' docs/engineering/PROCESS.md && grep -q 'never in the session that planned it' docs/engineering/PROCESS.md && ! grep -q 'to `in-progress`, and run' docs/engineering/PROCESS.md` · exit 0
- **Tests**: `grep -q 'END. Do not start the run' docs/engineering/PROMPT_TEMPLATES.md && grep -q 'fresh session' docs/engineering/PROMPT_TEMPLATES.md` · exit 0
- **Deviations**: none
