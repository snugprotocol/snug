# Snug — Test-First Policy (TDD)

**Red** (test fails for the right reason) → **Green** (minimum implementation; run the full package suite) → **Refactor** → **commit**. Extends [conventions.md](../conventions.md#testing).

## Rules
1. New feature = tests shown failing first, one per acceptance criterion.
2. Bug fix = failing regression test first.
3. High-tier = negative tests too (C1: injected credentials never appear in envelope payloads/responses; C2: sandbox attributes locked by test).
4. Never delete or weaken a failing test to get green.
5. Ratchet rule: coverage only goes up in files you touch.
6. Refactoring battle-tested logic = characterization tests first.

## Test commands

| Package / area | Location | Command |
|---|---|---|
| **What your change needs** | repo root | `pnpm test:affected` (`-- --no-legs` leaves out the gate legs; `pnpm brain affected` only prints the list) |
| **Everything** | repo root | `pnpm test` |
| One package | `packages/<name>` | `pnpm --filter @snugprotocol/<name> test` |
| Playground | `apps/playground` | `pnpm --filter playground test` |
| Server | `apps/server` | `pnpm --filter server test` |
| Local host (Binding B) | `apps/host-mcp` | `pnpm --filter host-mcp test` (tsc against `tsconfig.test.json` — stricter than vitest alone — then vitest: the child pool, the brain, the loopback gates, and an MCP interop suite that spawns the BUILT bundle) |
| Host kit | `apps/host` | `pnpm --filter host test` (tsc + vitest: probe, platform, loader, plugins); `pnpm --filter host build` then `pnpm --filter host test:e2e` (Playwright on the BUILT page); root `pnpm run check-host-kit` (structural gate + two-build reproducibility) |

Dependents rule (Gate 5): `pnpm test:affected` runs the changed packages and their dependents, the root checks the changed paths trigger, and the gate legs, against `origin/main` (or `--base <ref>`), uncommitted work included. It prints one line per check; the log it names holds the rest. What the workspace graph cannot see (the desktop, the kit and the website build from playground source, a test reads another package's file) is declared in [`brain/affected.json`](../../brain/affected.json). `check-brain` fails on a path that leaves a package and is not declared there: add the edge, or a `notEdges` entry with the reason. A path nothing maps runs everything.

## Testing the hard-to-test parts
- **LLM round-trips**: use the `mock` adapter in `packages/adapters` (scripted JSON replies) — never hit real APIs in tests.
- **iframe/postMessage**: jsdom + a bridge harness (to be built in `packages/runner/test-utils`); characterize envelope ordering, retry/backoff, parse-failure budget.
- **OPFS/sql.js**: in-memory sql.js in tests; OPFS behind an injected storage interface.
- Grow this section at Gate 6 as seams are discovered.
