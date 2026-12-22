# Lessons — Tests that can fail

Part of the [lessons index](../lessons.md).

### Prove the test can fail

- **A test never seen to fail tests nothing: run it against the code before the fix and watch it go red.** Distrust first-run passes, assertions behind optional calls (`backend.list?.()`) and subjects reachable only in modes the test never enters; freeze a fixture at the exact old state. (2026-08-04, 2026-08-19)
- **Mutate the rule AND its call site.** Deleting the Settings revoke button's call stayed green because tests only invoked the rule directly; "logic is correct" and "logic runs" are separate claims. (2026-08-08)
- **A refusal's test input must pass every sibling refusal and fail only the one under test.** `runLanPairing`'s approved-status check survived deletion because the fixtures never reached it; when a mutation stays green, suspect the fixture first. (2026-08-13)
- **Treat a surviving mutation as evidence and ask what its survival proves.** Once an environmental failure reproduces deterministically, re-run the whole file under that condition. (2026-08-13)
- **A comparison of two spellings of one contract must fail when they drift; break it on purpose.** `gate-local`'s ci.yml mapping passed a mutant under substring matching; use token-set equality and keep the mutants as evidence. (2026-08-20)
- **Restore the old state for a red check with `git show HEAD:<path> > <path>`, never `git stash`; if the file holds uncommitted work, commit first or undo the mutation by inverse edit, never `git checkout`.** A silent stash ran the fixed tree; a checkout wiped a session's work. (2026-08-20, 2026-08-21)
- **When a refactor or rebuild invalidates tests, migrate the claim and classify each removed test MIGRATED (cite the new assertion), OBSOLETE (prove the code is gone) or LOST.** Prefer rendered order (`compareDocumentPosition`) over source-string indices; a test-count drop is a prompt to audit. (2026-08-10, 2026-08-18)
- **Quarantine with `test.fail()`, never `test.skip()`.** It keeps the row running and fails the suite once the row starts passing, forcing a deliberate lift. (2026-08-20)

### Wiring, seams and fakes

- **Every injected dependency is an untested wire: at least one test must run with the seam off and assert the call the shipping composition root makes.** Missed: an unpassed sealer (`encrypted-sync.test.ts`), an un-`.manage()`d `SidecarState`, a misspelled `import.meta.glob` behind `__setDeclarationManifestsForTests`. (2026-08-08, 2026-08-17, 2026-08-20)
- **Make a gate collaborator a spy and assert it fired and what it received; never hardcode `confirm: () => true`.** A permissive stub made "never consulted" look like "granted" in the sidecar tests. (2026-08-20)
- **Test the hand-off between two halves, not each half: one registry per concept and one test that walks from the card's href into the editor's prefill.** Separate template tables were each green. (2026-10-09)
- **For a drop-in replacement, derive cases from the original's type map: one round-trip per declared variant.** `createFileAuthState` handled only objects while `lid-mapping` is a bare `string`; point one reviewer at what the code interoperates with. (2026-08-22)
- **A fence that restates its data cannot test it: drive the value through the code that consumes it, with fixtures hostile to the mechanism.** `hue.pairing.secretPath` was compared to a retyped copy of itself. (2026-08-13)
- **Repeat an operation kind in test matrices (write/write exposes what write/read hides); a guard comparing two values from the same function checks agreement, not correctness; neutralize the delimiter primitive, not one spelling.** (2026-08-11)
- **Make test doubles for one-shot resources (streams, iterators, `FormData`) factories.** One mocked SSE `Response` served to two turns gave a silent empty second turn. (2026-08-04)
- **A check's tests need the EMPTY case of whatever the check copies, and at least one end-to-end row with the check real, not mocked.** Every start-up-check row created a table first and every chat-level file mocked `rehearseUpdate`, so an app with no tables (a zero-byte export) was installed unchecked through every verification until a later slice measured it (ADR-0082). (2026-12-22)
- **When what a model must send changes, change every fake model with it — in the suites no gate runs too.** The kit's browser fake still answered a plain html fence after tool-free replies became framed; its first-build row failed unseen, because CI runs no browser suite and the task ran only the playground's (ADR-0082). (2026-12-22)
- **Derive a repair guard's expected set from the same source as its remedy; after fixing an always-on defect, check whether each new red was riding it.** `healMissingTables` expected the dropped `snug_auth_specs` and healed every open. (2026-08-22)

### Assert the right thing

- **Assert the requirement's outcome, never a correlating proxy; if broken and fixed artifacts both pass, the test measured nothing.** (2026-08-04)
- **Assert the state, structure and count the feature promises, not return values, copy or shape.** A returned token was never stored; a "label absent" check passed on the wrong screen; an emoji regex needed `{emoji:'😂', count:3}`. (2026-08-17)
- **Count the writes, do not trust the status: assert a `backend.save` call count.** A seal threw inside `persist`'s catch-all while the status stayed `ready`. (2026-08-20)
- **Assert the field that would carry a leak, not only the verdict field.** `NET_AUTH_FAILED` tests in `packages/auth` checked `code` and never read `message`, which forwarded a credential. (2026-08-20)
- **Test at the altitude where the decision is made: per-request switches belong on the call, the test on the caller.** `cache_control` was asserted at the adapter while callers cached the wrong turns (ADR-0012). (2026-08-05)
- **Pin each key a copy contract names; never `toEqual` a whole copy object that can grow.** Exhaustiveness checks only where a new key is a defect (a vocabulary, a refusal table); bit `accessCopy.test.ts`, `scheduleCopy.test.ts`. (2026-10-12)
- **Write a word-ban pin with word boundaries (`/\bhosts?\b/i`) and run it against the contract's exact text first.** `/host/i` matched `useHostEvents` in `tool-free-assembly.test.ts`. (2026-10-12)
- **Code that needs a banned internal word imports the type or constant that names it; never spell it.** The parser-walking scan (`__tests__/literalsIn.ts`) reads literals in type positions too. (2026-10-12)
- **Scope a "must not appear" source assertion to the construct it governs (a list, a handler, a config key), never the whole file.** Otherwise the comment documenting the removal becomes a violation (the icon `SHIP` array). (2026-08-20)
- **In jsdom a throwing `message` listener becomes a window `error` event, so an "ignored input" row must also assert no `error` event fired.** Bit the bridge contract files. (2026-10-12)
- **A matcher's subject is the token its extractor hands over: test positive twins against the real extractor output, and fix an over-broad marker rather than innocent prose.** `TEMPLATE_LITERAL` keeps backticks, so a `^` anchor on `PROMPT_MARKER` missed `` `You are… ``; never leave a tripwire permanently red. (2026-08-24)
- **Run the platform's own parser on a committed config file before byte-pinning it, and pin CLI output parsers to a captured real sample kept in the test.** Wrangler skipped a host-bearing `_redirects` rule; `wrangler --version` differs from its banner. (2026-08-24)
- **Before reusing a selector found only in negative assertions (`toHaveCount(0)`, `.not`), grep the source for a renderer.** `run-connect` was never rendered; the real CTA is `net-auth-cta`. (2026-08-22)
- **Before deleting user-visible text, grep the repo (e2e included) for it; keep it as a pinned `aria-label` (`title` is not an accessible name).** `e2e/starters.spec.ts` finds export by its label. (2026-08-18)
- **A probe's headline verdict answers only the question it was sent to answer.** Label inherited restrictions and list them uncounted; carry the probe's own errors on a separate channel (`errors[]`). (2026-09-05)
- **A gate whose coverage is user-selectable reports PASS / FAIL / DESELECTED and names the legs it did not check.** `gate:local` denies ci.yml equivalence unless `--all` ran; carry that line into the PR body. (2026-08-20)

### Time, environment and isolation

- **When a test pins an instant, fake every clock the code reads, or plant instants relative to the clock the check uses.** Seams that call `new Date()` or `seams.now()` let fixtures expire for real (`accessDrift.test.ts`, the write-broker undo tests under `ACCESS_UNDO_TTL_MS`, db `access.test.ts` under `ACCESS_ENDED_RETENTION_MS` — red on `main` from day 31); `vi.useFakeTimers({ toFake: ['Date'] })` helps, one injected clock per seam is better. A fixed date beside a retention or TTL constant is the smell to grep for. (2026-10-11, 2026-10-24, 2026-11-28)
- **A literal dynamic import of a module that does not exist yet fails the whole suite at transform time.** Parallel lanes report it as "waits for X"; isolate one row with `import(/* @vite-ignore */ spec)`. (2026-10-11)
- **Characterise an extraction with one hand-written table and two drivers: the old code's driver green before the new module exists.** A cell where the drivers disagree is a wrong table (`accessPolicyTable.ts`). (2026-10-11)
- **Before believing a red, run it serially (`--no-file-parallelism`); a varying failure set signals contention. Capture the failing run before theorising, and do not patch an unreproducible symptom.** Bit the playground suite. (2026-08-19, 2026-08-20)
- **Verify a timing fix by failure rate before and after, and check the enclosing budget.** A 10 s `vi.waitFor` inside the 5 s test timeout is dead code; "every added log makes it pass" means ordering. (2026-08-13)
- **When an assertion fails on a missing element, suspect the step that should have produced it; wait on an act's completion signal (`onUpdated`), never its first observable write.** (2026-08-20, 2026-08-21)
- **`vi.resetModules()` cannot refresh an externalized `node_modules` memo (sql.js `initSqlJs`): make the first case the real boot and prove later callers through a `vi.mock` wrapper that the option arrived.** (2026-09-05)
- **Every test that touches a user-data path injects an isolated directory; a default never points at real user data (`~/Snug`).** (2026-09-07)
- **Carry binary as a `Buffer`, never a JS string, and pin it by a round trip over all 256 byte values.** `toString('binary')` corrupts a userdb while its SQLite header survives. (2026-09-07)
- **Name the shell by absolute path (`/bin/sh`) in `spawnSync` under a controlled env, and isolate fixture roots under the temp dir.** The command resolves against the child's PATH; real dirs like `/opt/homebrew/bin` reach the real machine. (2026-09-13)
- **Realpath a macOS temp dir before spawning a script there, and check the script's output exists.** `/var` is a symlink, so the `main` guard skips silently (`publish-starters.mjs` `realBuild`). (2026-10-09)
- **Rebuild before believing a page-level e2e: it reads the last `dist/` build, not the source — and a fresh worktree has none.** There, install, build the packages AND the app before any suite's result means anything (the host's e2e also needs `pnpm --filter host-mcp build`). (2026-09-13, 2026-12-21)
- **`vi.useFakeTimers()` is a no-op while timers are already faked: a row that needs a different `toFake` set calls `vi.useRealTimers()` first.** `materialise.test.ts`'s timeout row silently kept the file-wide `Date`-only fake and its `advanceTimersByTimeAsync` advanced nothing. (2026-11-28)

### Walk the product

- **Run and walk the assembled product before claiming a UI feature works; a green suite proves nothing about a path no test walks.** An unrendered `ProtectSetupFlow` and an unmounting unlock screen passed every test; deep write-up `docs/solutions/2026-08-17-eight-seam-defects-in-one-feature.md`. (2026-08-17, 2026-08-20)
- **Treat a new screen that gates the app as a product decision, and run the assembled-product e2e before merging it.** A full-screen protection offer blocked the hub. (2026-08-20)
- **When a permanent failure and a normal wait render identically, detect the permanent state and name it in the copy.** (2026-08-17)
- **Check what a failing signal enforces; if it enforces nothing, silence it rather than merge past it.** A billing-blocked CI red blocked nothing. (2026-08-20)
- **Check a disclosure against the code's automatic egress (launch path, boot effects, every `setInterval`), and write only what the code can vouch for.** (2026-08-23)
- **For a deploy target, find the field the platform keys "production" on, test the mutant that flips it, and give every input the repo does not control a refusal.** Pages keys on `branch === production_branch`; turbo restores cached `dist/**`. (2026-08-24)
- **Before shipping a new release or message kind, grep its consumers for stated invariants ("can only…") it may be first to violate.** A docs-only release hid the offer in `starterUpdate.ts`. (2026-08-21)
- **Hash intent in an import-time identity check, never engine state (`ranThrough`, counters, `updatedAt`).** (2026-10-09)
- **Filter every "act on this" list by the state that authorises the act (`enabled`).** An imported disabled task's catch-up row stayed runnable. (2026-10-09)
