# Lessons — Storage, config and mechanical edits

Part of the [lessons index](../lessons.md).

### Storage and persisted data

- **Never `INSERT OR REPLACE` or upsert into a table you did not define without checking the uniqueness constraint the conflict clause needs; UPDATE-then-INSERT-if-zero is safe.** `sqlite_sequence` has none. Restoration tests must use state that diverges from what the system would re-derive (deleted-max rows). (2026-08-03)
- **Durable browser-storage writes go to a new fixed-name file (A/B slots plus pointer); an empty or magic-less read of a file that should exist is corrupt (quarantine), never fresh.** OPFS teardown truncates in-place writes and sql.js accepts zero bytes as a new DB; read with magic checks and brief retries. (2026-08-03)
- **Widening a persisted TEXT enum is a write-time change, not a `USERDB_SCHEMA_VERSION` bump.** A bump strands older hubs (desktop refuses the file, sync throws `BAD_IMPORT`). Append the literal, keep the exhaustive `switch` with a runtime fallback, record it in the spec-changelog. (2026-09-04)
- **A per-entity row in a shared key/value namespace (`appModel:<appId>` in `snug_settings`) owes a cascade: name the delete path in the same change and mutation-check it.** `deleteApp` cannot sweep it by `app_id`; prefer an equality delete over a `LIKE` prefix. (2026-08-18)
- **Inheriting a default is an absence, not a copy: store no row, and clearing a pick deletes the row rather than writing `''`.** A copied default freezes the entity and makes pinned and inherited indistinguishable. (2026-08-18)
- **Cache a negative only when the source states it, never when the attempt failed.** Avatar lookups cached "could not fetch" as "no picture" until restart. (2026-08-17)
- **Render a formatted identifier only for the address space that defines it, and resolve aliases before treating two spellings as two people.** WhatsApp LIDs (`123456@lid`) rendered as phone numbers; Baileys ships `lidPnMappings`. (2026-08-17)
- **Read the dependency's own `.d.ts` before designing around a remembered field.** Baileys' `unreadCount` is a sync snapshot only, and `downloadMediaMessage` needs `reuploadRequest` for expired media. (2026-08-17)
- **`z.toJSONSchema` drops `superRefine`, so an exported refined schema is weaker than the contract: state the gap in the artifact's home and pin surviving properties in both directions.** Strict files carry `additionalProperties: false`, tolerant files never do (ADR-0044). (2026-08-20)

### Releases, idempotency and artifacts

- **An "already current" or idempotency check compares every part a release can carry and every fact that makes the next run differ, with one test per part.** `applyStarterUpdate` compared html only and missed contract-only releases; `scripts/sync-starter-hooks.mjs --release` keys its marker on title and the mandatory `--date`. (2026-10-04, 2026-10-12)
- **A notarization ticket is keyed to one file's hash: submit the DMG and the `.app` separately, and rebuild the updater tarball from the stapled app and re-sign it.** `stapler staple` on an unsubmitted DMG fails "Record not found". Verify by re-running the platform validator on the shipped bytes. (2026-08-25)
- **When a script gains a step that writes artifacts, gitignore its output path in the same commit, and read `git status` before `git add -A` on its first run.** `apps/desktop/release-out/` binaries reached `main`. (2026-08-25)
- **Set an unset-vs-empty secret explicitly inside the script, and run cheap credential checks before slow irreversible steps.** With no TTY, an absent `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` prompts and dies after notarization; copy `appleSigningPlan`'s early refusal. (2026-08-25)
- **A credential guard must materialise the spelling the strict consumer reads, not accept a disjunction, and a CLI flag and its env var are the same argument.** `tauri build` reads only `TAURI_SIGNING_PRIVATE_KEY` contents; `tauri signer sign` refuses `-k`/`-f` however they arrive, so the child runs with the `_PATH` variable deleted. Read `--help` first. (2026-08-26)
- **Before re-running a pipeline over existing artifacts, ask what it overwrites and whether this run can reproduce it; refuse, don't warn.** `release-desktop.mjs` rebuilt a notarized DMG unsigned; `refuseUnsignedRebuildOverSignedBuild` now `spctl`s it first. (2026-08-26)
- **A success check accepts every wording the exact invoked command emits; capture its real output.** `stapler validate` says "The validate action worked!", not the `staple` wording. (2026-08-26)
- **A signature binds bytes, not identity: when one key signs several artifact families, pin content in the consumer.** Helpers are pinned by per-arch sha256 in `REQUIRED_HELPERS`. (2026-08-26)
- **"Newest file by mtime" picks a build's intermediate: filter by the artifact's naming grammar before ranking by time.** `stage-local-desktop` picked create-dmg's `rw.` scratch image. (2026-08-21)
- **`rename(2)` cannot replace a non-empty directory: swap a tree as old to `.old-<nonce>`, new to target, remove `.old`, and restore a stranded `.old-*` on every start.** Test the crash between renames (ADR-0060). (2026-08-26)
- **Pin tool binaries by path when variants disagree on flags.** GNU tar shadows bsdtar and rejects `--uid 0`; use `execFileSync('/usr/bin/tar', …)`. (2026-08-26)

### CI, gates and checks

- **A required status check matches the check-run name as produced: read it from the commits check-runs API, pin `integration_id`, then prove it blocks on a throwaway PR.** `desktop-shell (macos-latest)` is generated from the matrix. (2026-08-26)
- **Before copying an enforcement rule across repos or branches, verify its producer exists on each.** `spec` has no workflows, so a required check would deadlock it. (2026-08-26)
- **When a gate waits rather than fails, check the platform status before its config, and ask which producer should report.** A green run counts only if from the event the gate names (`pull_request`, not `workflow_dispatch`). (2026-08-26)
- **An expected-failure gate must assert which failure it expects, or park the leg and record restore preconditions.** The Windows leg died at compile on a missing `icons/icon.ico`, never reaching `keyReachable`. (2026-08-26)
- **Classify a timeout before raising it: a bigger `testTimeout` fixes only straight-line CPU-bound tests, never ones awaiting wall-clock.** `no-ancestor-tokens` and `KDF_ITERATIONS` suites run 12–16x slower on CI; `apps/playground/vitest.config.ts` records the raise that did not help. (2026-08-26)
- **Design a gate so its passing state is reachable, and assert only against that list; keep ambiguous terms on a review-only list.** The flip-public term gate buried real findings; `sk-ant-api03-` became a length-anchored pattern (`{90,}`). (2026-08-24)
- **Test a matcher's contract, not a convenient sample.** A prefilter narrowed to `/[a-z]/` passed every planted-token test; the fix reads `TOKEN_CHAR` from source and differential-tests against a naive scan. (2026-08-24)
- **A guard over a derived artifact needs a freshness tripwire (dist mtime versus newest source).** A slug guard over a stale `dist/` stayed green while the site errored. (2026-08-22)
- **A background command ending `; echo "exit $?" >> log` always reports exit 0; read the log's last line or let the exit propagate.** (2026-08-26)
- **`vitest` collects any `*.test.mjs`, including `node --test` files; name node:test files `*.node-test.mjs`.** `apps/whatsapp-sidecar`. (2026-08-26)
- **After `pnpm run check-host-mcp`, run `pnpm --filter host-mcp build` again before `pnpm --filter host test:e2e`.** It leaves `dist` production-only ("snug-mcp.test.mjs missing"). (2026-09-22)

### Mechanical edits and scrubs

- **Prose inside a delimited region must not contain that region's terminator.** `*/` in a glob ends a block comment; a backtick in a comment closes a template literal (`gate/ipc.ts`'s `PROBE_HTML`); `</script>` in a JS string closes the live script. Composers of srcdoc or republished html (host kit, `snug-embed`) refuse or escape `</script` and `<!--`, pinned by a test. (2026-08-21, 2026-09-05)
- **Anchor an inserted edit on the full declaration line including modifiers (`export function X`), and re-emit any heading an edit consumes, then grep headings in append-only files.** An insert split `export function`; a spec-changelog insert orphaned an entry. A failed Python patch assert writes nothing; re-run it whole. (2026-08-14, 2026-09-04)
- **A scripted extract-helper replacement must exclude the helper's own definition.** It rewrote the body into self-recursion. (2026-08-14)
- **For "remove X, record X elsewhere", stage explicitly (`git add -A`) and check `git status --short` for both paths.** `git rm` stages; a scripted rewrite does not. A post-merge dirty tree means an incomplete merge. (2026-09-04)
- **Before a tree-wide string scrub, split hits into references and enforcement, and allowlist enforcement by file with a reason.** The C4 guards (`check-website-sync.mjs`, `navIntegrity.test.ts`) name the private path on purpose. (2026-08-24)
- **After a scrub removes names doing referential work, re-read each rewritten sentence without the removed word.** "The other's" dangled and "the ancestor system" implied one. (2026-08-24)
- **Break a cycle by homing "may this app…" rules in a leaf module the root re-exports.** `run/appCapabilityRules.ts` broke `egress.ts` importing `run/appRuntime.ts`. (2026-10-10)

### Config, env and tooling

- **Config readers treat `''` as unset for any env var with a fallback; env templates comment optional vars out.** `SNUG_MODEL=` defeats `??`. (2026-08-02)
- **Before adding a credential to a dotfile a CLI also reads, check which auth it will prefer and what that identity can do.** wrangler reads root `.env`; a token there outranks the OAuth session and `env -u` does not help (ADR-0054). (2026-08-25)
- **Read a config's measured-ineffective note before copying a knob; both vitest configs cross-reference why.** (2026-08-26)
- **When a runbook says "dashboard", run the tool's `--help` first and mark genuinely UI-only steps; print ordering preconditions in the output.** `wrangler r2 bucket lifecycle add` exists (`deploy-share-relay.md`). A mutation check reverts source alone. (2026-09-04)
- **An interrupted build cache is a third state whose symptoms blame your code: kill stray dev servers, delete `node_modules/.vite`, restart.** Only `deps_temp_*` gave `504 Outdated Optimize Dep`; root `pnpm dev` (`scripts/dev.mjs`) tears down both servers (the 2026-08-08 journal rule). (2026-08-22)
- **Delete a derived cache whenever the config that stamps it changes.** Astro's `data-store.json` predated a schema, so `draft === false` dropped every entry: dev green, build red. (2026-08-21)
- **Make a dev tool's "don't touch tracked files" flag durable where its background path reads it, and read what an installer wrote, not its dry run.** trail hooks re-added `/graft/` until `GRAFT_NO_GITIGNORE` was set in `.claude/settings.local.json`. (2026-10-14)
- **Overlays opened from the header `createPortal` to `<body>`; pin "not a descendant of the mount point".** `backdrop-filter`, `transform` and `filter` contain `position: fixed` children. (2026-08-26)
- **Read `$?` on the line right after the command itself: assign first (`out=$(cmd); code=$?`), then use it.** After `echo "$(cmd)"`, `local out=$(cmd)` or `for f in $(cmd)` it is the outer command's status, so a rerun loop reported every file green. (2026-12-21)
- **A unix socket path is capped near 104 bytes; keep smoke sockets under `mktemp -d` in `$TMPDIR`, not a session scratchpad.** (2026-08-26)
