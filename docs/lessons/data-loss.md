# Lessons — Security features that can lose data

Part of the [lessons index](../lessons.md).

### Never lose the user's copy

- **Renaming a file the product looks for is a data-loss operation: read-and-adopt-forward, and move every derived name (sync sidecar, remote path) with it; never rename, copy or delete the user's only copy.** The open path otherwise mints an empty database. (2026-08-20)
- **Make a dangerous target (the live `~/Snug`) require an explicit opt-in checked at runtime as well as in the type; a safe default only fixes the callers that exist.** A test overwrote the owner's real user file. (2026-09-08)
- **Re-seal an encrypted container into the EXISTING header and slots with a fresh nonce; never rebuild it from the secrets this session holds.** A passphrase-only session silently dropped the Recovery Key slot (`SNUGENC1`). (2026-08-20)
- **Keep "wrong secret" and "damaged file" distinguishable (an unkeyed header checksum), so the user hears the honest sentence.** Both fail the same AEAD unwrap. (2026-08-20)
- **An erasure needs a write tombstone: set a `forgotten` flag every writer checks before the wipe, and test by calling the real registered handler (`process.listeners('exit')`).** Letting timers elapse never reaches an exit handler; distinct from the 2026-08-18 rule on whether a flush handler runs at all. (2026-08-21)
- **Re-derive a carry or merge rule for each direction of a symmetric operation, and stamp a sync's "since" at the instant both sides agreed (the export), not when the network answered.** Walk both directions with two devices and a mid-flight write. (2026-10-12)
- **Under an input cap, send the html whole or refuse the edit turn by name; never send a cut context with "write the ENTIRE file".** Only read-only context may truncate; measure on the exact string the adapter sends. (2026-09-06)
- **Before you refuse a state, list every way into it, your own rescue included; and try a backup in memory before you write it.** Refusing to replace a file from a newer Snug was right, but a restore wrote the picked file first, so a too-new backup put the user in that state with no way out. Found by the close-out review, not by the slice's tests. (2026-12-31)

### Write gates, caps and refusals

- **Decide a bucket or ownership rule before the seat, inside the transaction; a check after `COMMIT` is a diary (`ownUndoBelongsIn`).** (2026-10-12)
- **Keep a run's abort handle live until its last write is done (after `settleChanges`), and re-check the signal right before the seat.** (2026-10-12)
- **Measure one cap at one place: when two seats bound the same thing, derive one from the other (schema cap − a named reserve) and pin the edge.** The Write Broker measured `steps`, the schema the whole entry. (2026-10-11)
- **Name the artifact a signature covers, then design the UX for a hostile version of every field it does not reach.** Tauri's updater signs the binary; `latest.json` notes render as plain text. (2026-08-21)
- **Hide a gate by the same rule that hides its clearing control (`endpointsNeedConfirm()`), and assert the error code, never the reply's shape.** (2026-09-05)
- **Give every refusal a user can provoke a sentence they can act on; audit sibling components for the refusals nobody wrote copy for.** The runner lock surfaced as a bare pid in a stdio pipe. (2026-09-22)
- **Test a router's or classifier's INPUT for a capability gated behind its choice, not only the path after a forced classification.** The chat door's classifier never saw granted tables. (2026-10-13)
- **Where every model call bills the viewer, count calls per user act, drop those that only served a hidden control, and pin the count.** (2026-09-06)

### Pages, seams and runtimes

- **When a runtime says not to serialize the live DOM, fetch the canonical source (`location.href`) and verify it with the build gate's tokenizer before republishing; no DOM fallback.** (2026-09-06)
- **Locate data blocks with the tokenizer (`readDbBlock()`), never a regex; the page's own code contains block literals.** (2026-09-06)
- **Do a boot-time install before `createRoot`, raced against a short timer, so a hub that reads its list at mount sees it.** (2026-09-06)
- **A stream that promises only future events must replay the present on open; an emit before any subscriber is lost.** (2026-09-08)
- **Check what a "set once" seam does with a second call; respect the guard with a live getter over a small mutable holder.** No unit test installed the object (`setPlatform`). (2026-09-08)
- **`position: sticky` sticks to the nearest scroll box; check each breakpoint's overflow ancestor and prove it with `toBeInViewport` in a real browser.** `.mobile-think` scrolls with the page. (2026-10-13)

### Tests, fakes and reviews

- **When N tests each stub the same seat, none proves it is filled — run the real browser.** A page shipped without the sql.js engine bytes. (2026-09-07)
- **A fake wrapping a host API must check `this`; a closure fake cannot catch an unbound DOM method ("Illegal invocation").** (2026-09-05)
- **A persistence fake must persist exactly what the real API does (back it with localStorage) and be checked through a real reload.** (2026-09-06)
- **When a shape check guards a round trip through a foreign runtime, capture its real output once and make the fake serve that.** The real viewer wraps a published page; the bare fake passed. (2026-09-06)
- **Make a fake model follow the prompt's own conditional rules, and say so in the fake, so its call count is the product's.** (2026-09-06)
- **Test the prompt text a brain receives, in BOTH slots, against the package's constants; for a tool-free brain, grep every slot for tool names.** (ADR-0066) (2026-09-06)
- **Put the lazy route in the smoke; a landing route can render while `React.lazy` routes break.** (2026-09-05)
- **Reintroduce the defect and watch a "does it crash?" test go red; drive an unforceable race where ordering is controllable and say which half the e2e covers.** (2026-09-08)
- **An AC with no test is false: when resuming, diff ACs against specs by name.** (2026-09-08)
- **When production precedence makes a path untestable, say so in the test; never bend production for a fixture.** (2026-09-08)
- **Bound test waits by the wall clock (`Date.now()`, not faked), never by `setImmediate` turn counts; keep the bound generous.** (2026-10-24)
- **Playwright's `toBeDisabled()` ignores `<option>`; assert `toHaveJSProperty('disabled', true)`, and read a matcher's scope when it contradicts the element.** (2026-09-06)
- **In the list reporter a `test.fail()` row prints ✘ but counts as passed: grep the spec for `test.fail(` and trust the summary line.** (`starters-connect.spec.ts`) (2026-10-13)
- **Review the diff and the plan's own claims against the code with fresh context; it finds what a green suite cannot.** (2026-09-05)
- **Give reviewers a `base..head` range for a stacked branch, never one commit, and check the first prompt names it.** (2026-09-06)

### Gates, CI and builds

- **Before blaming a branch for a red, run the same command on a clean base worktree; state a flake as a rate over ≥ 6 runs, against the base.** Test a theory (load) when it predicts something. (2026-09-07)
- **Before reading a red or a silent pass, check for your own and the owner's processes on the resource: `ps` for orphans, `lsof -iTCP:<port> -sTCP:LISTEN`, `pgrep -fl 'snug-desktop|Snug.app'`.** Never kill the owner's process; move a port-bound gate (`SNUG_SERVER_PORT=8797`). The desktop gate cannot be moved: with Snug.app or `tauri dev` running it hands them its argv and exits 0 with no results — run it only with both closed. (2026-09-22, 2026-10-10, 2026-10-24)
- **When the deliverable is a process, the gate must start it and complete one real handshake.** `check-host-mcp` validated manifests only. (2026-09-22)
- **Probe the real path (`-p`), not a cheaper proxy (`--version`); keep "logged out" distinct from "not installed".** (2026-09-08)
- **When readers take a collection wholesale (`process.env`), count the wholesale reads and pin the number; a by-name sweep proves nothing.** (2026-09-08)
- **Give the vitest worker a macrotask turn after each synchronous test (`yield-between-tests.ts`) or CI hits the 60 s `onTaskUpdate` RPC timeout.** Find blockers with a `setInterval` watchdog. (2026-10-11)
- **Give each restatement of a contract its own equivalence pin plus one positive admission test per new entry.** `WIZARD_ROUTES` escaped the `APP_ROUTES` pin. (2026-08-21)
- **A plugin that must see the finished chunk sets `order: 'post'` on the hook; `enforce: 'post'` still runs before `vite:build-import-analysis`.** (2026-09-05)
- **esbuild escapes `</script` by default; `supported['inline-script']=false` turns that off. Pin the property (refuse a surviving `</script`).** (2026-09-05)
- **Check what a package's barrel reaches before importing from it; deep-import and pin identity against the barrel export.** A barrel cost 75×. (2026-09-07)
- **Probe and look at a delivered video (`cropdetect`) before shipping; re-encode rather than loosen a size guard.** Container dims are not content dims; macOS screenshot names carry U+202F. (2026-08-22)
