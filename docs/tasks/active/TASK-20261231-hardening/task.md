# TASK-20261231-hardening: Clear the critical and high dependency advisories; confirm before a Settings import replaces the file

- **Status**: in-progress
- **Owner**: Jeetu
- **Risk tier**: high (see [PROCESS.md](../../../engineering/PROCESS.md#risk-tiers)). Why: the zod fix changes the library that runs every `packages/protocol` schema and, unhandled, changes one published schema (C3); the lockfile moves under `packages/auth` and `packages/runner`; the Cargo lockfile of the desktop shell is a release input. Part B reaches C1: a restore from Settings must not bring credentials into a host where none can be used (plan review, finding 1).
- **Branch**: `fix/TASK-20261231-hardening` (worktree `/Users/ji/SnugProtocol/snug-hardening`)
- **Packages touched**: root `package.json` + `pnpm-lock.yaml`; `apps/playground`, `apps/host` (e2e), `apps/host-mcp`, `apps/desktop` (+ `src-tauri/Cargo.lock`), `apps/server`, `apps/website`, `apps/whatsapp-sidecar`; `packages/protocol` (datetime and URL call sites only); `scripts/audit-allowlist.json`; docs
- **Spec impact**: none planned. The wire and `packages/protocol/schemas/` stay byte-identical (S3). If that cannot hold, S3 does not regenerate the schemas: see its fallback.
- **Regression of**: none
- **Related**: [ADR-0056](../../../decisions/0056-dependency-advisory-disposition.md); [next-steps/security.md](../../../next-steps/security.md) 2026-08-21 review item 2; [next-steps/process-and-tests.md](../../../next-steps/process-and-tests.md) 2026-10-09 audit item; Dependabot PRs #232 #227 #224 #223 #222 #220 #219 #213 #212 #180; the planned `TASK-20261008-vitest-4-upgrade`

## Spec (what & why)

Two repairs. **Part A:** the public Security tab shows 6 critical and 42 high Dependabot alerts and the local gate `pnpm audit:deps` is red on 47 findings. Each one is fixed by an upgrade or given a written disposition by reachability in what Snug ships (ADR-0056), so the gate is green and every remaining alert has a reason a reader can check. **Part B:** Settings' "import snug file" replaces the user's whole database without asking. The desktop open-file route already asks; Settings goes through the same confirm.

**Acceptance criteria** (each becomes at least one test or a recorded check):

Part A
1. `pnpm audit:deps` exits 0 at the branch head. The gate's own 17 tests pass unchanged.
2. Every critical or high Dependabot alert open at the slice's re-measure (48 on 2026-12-31, Cargo included) has a row in a dated outcome section of ADR-0056: fixed (resolved version, lockfile evidence) or dispositioned (class, evidence, `reviewBy`). A row for a runtime-reachable package says "fixed in the tree" and names what delivers it to users (helper release, desktop release, Playground deploy): none of those is part of this task.
3. Every `pnpm.overrides` target starts with `^`, pinned by a test in `scripts/`, and the lockfile shows no major jump for an overridden package.
4. zod resolves to 4.6.6 or later everywhere, the transitive copies included (astro, `@astrojs/sitemap` and the MCP SDK sit on 4.6.4). `git diff main -- packages/protocol/schemas` is empty, `schemas-stable.test.ts` is untouched and green, and a table test written first shows (a) the five datetime call sites accept and refuse exactly what they do on zod 4.4.3 (`2026-01-01T10:00Z` accepted, an offset refused) and (b) every `z.url()` site in `packages/protocol/src` returns the same parse output as on 4.4.3 for URLs carrying a tab, CR or LF, or the difference is a recorded decision with the auth and db negative suites green.
5. No runtime dependency moves more than one major, and vitest stays on 3.x.
6. What ships still builds and behaves: the website's rendered prose is identical to the pre-change build; the playground, host kit, desktop and server builds and their tests pass with `turbo --force` on Node 22; `cargo test` passes if `Cargo.lock` moves.

Part B
7. No Settings import replaces data until the user confirms in the existing dialog; "keep my current data" changes nothing (database bytes equal before and after).
8. Both a plain user file and a `snug-user-file/1` wrapper are covered.
9. A shared app bundle picked in "import snug file" still goes to the shelf with no replace prompt.
10. A locked database and a failed-to-open database behave as on the open-file route: locked says "unlock first" and never prompts; `corrupt` and `load-failed` prompt as a restore and restore. Three limits, each with a negative test: where `secretsUsable()` is false (the host kit), a restore leaves no `snug_secrets` row live (it strips or refuses: C1); `unsupported` (a healthy file from a newer Snug) refuses on both routes with no prompt; where there is no backend to write to (web), the refusal is said and nothing hangs.
11. Picking the same file again after a cancel prompts again: the input's `value` is `''` after a cancel, a confirm and a refusal (a synthetic change event fires for a repeated file either way, so the prompt alone proves nothing).
12. A file that is not a user file (`sniffSnugFile` says `unknown`, or a wrapper that does not unwrap) is refused in Settings' own note with no replace prompt. A failure after the confirm (too large, too new, a restore that still cannot open) reaches the app-level banner, because the Settings card may be gone by then. Nothing is silent, and the endpoint re-confirmation (F15) is armed after a confirmed Settings import.
13. The tests for 7 to 12 are written first and fail on today's code. The host kit's e2e specs confirm in the dialog.
14. `docs/next-steps/security.md` item 2 of the 2026-08-21 review and the matching threat-model text say the confirm exists on every file-import route, that the sync routes (pull-merge, `applyRemote`, `recoverFresh`) replace data under their own controls, and that what an untrusted import may bring in is still open.

**Out of scope**: vitest 4 (its own planned task); moderate and low alerts unless the same bump fixes them; merging #223 fastify, #224 cookie and #219 rustls (no critical or high alert); dismissing alerts or closing Dependabot PRs (listed for the owner); what an untrusted import may bring in (item 2's other half, R-20); narrowing the spec's datetime; npm publish, Playground deploy, desktop release, spec push; the intermittent `textWorkspaceKit.test.ts` AC20 timeout on `main`.

## Plan

### Measured 2026-12-31 (each slice re-measures what it fixes)

`gh api --paginate 'repos/snugprotocol/snug/dependabot/alerts?state=open&per_page=100'`: 138 open, 6 critical, 42 high. `pnpm audit:deps`: exit 1, 47 blocking. Parents from `pnpm why <pkg> -r --json`:

| Package (advisories) | Installed | Comes from | First read of the class | Slice |
|---|---|---|---|---|
| vite 6 (critical + high) | 6.4.3 | direct dev: desktop, host, host-mcp, playground | build/dev-only; in-range 6.4.6 (#227 green) | 1 |
| react-router (2 high) | 7.18.4 | direct: desktop, host, playground | SSR paths, SPA only; in-range 7.18.5 (#232 green) | 1 |
| @modelcontextprotocol/sdk (3 high), cross-spawn (critical + 2 high), body-parser | 1.31.0, 7.0.6, 2.3.0 | host-mcp devDependency, imported only by `mcp-interop.test.ts` | build/dev-only; 1.32.0 (#212, red from a date bomb since fixed on main) | 1 |
| ws (5 high) | 8.21.3, 8.21.0 | baileys (`whatsapp-sidecar`, shipped); wrangler (dev) | runtime-reachable in the helper, which the lockfile does not build (see S1) | 1 (baileys), 2 (wrangler) |
| sharp (2 high) | 0.35.4, 0.35.2 | astro, baileys; wrangler/miniflare | not in the helper (`pack-helper.mjs` leaves sharp out); build/dev elsewhere, to verify | 1 (baileys), 2 |
| brace-expansion (2 high) | 5.0.9 | `@fastify/static` (`apps/server`) | to verify (glob only with `wildcard: false`) | 1 |
| undici (10 high) | 7.29.0, 8.10.2, 8.9.0 | wrangler; astro; jsdom, vitest | build/dev-only: no shipped path resolves npm undici (prove it) | 2 |
| devalue (4), domutils (2), js-yaml (2), http-cache-semantics, parse5, source-map-js, vite 8 (critical + high) | see lockfile | astro 7.2.8 + Starlight 0.41.7; jsdom; vite | static-site build and test tooling (ADR-0056 §3) | 2 |
| zod (1 high) | 4.4.3 | direct `^4`: protocol, playground, server | runtime-reachable at the envelope boundary | 3 |
| tinypool (2 critical) | 1.1.1 | vitest 3.2.7 only | build/dev-only; no fix inside vitest 3 | 6 |
| zip (Cargo: critical + high) | 4.6.1 | `tauri-plugin-updater` 2.10.1 only; `cargo tree -i zip` on macOS prints nothing | not-a-shipped-target (macOS DMG only) | 4 |

Dependabot PRs (diagnosed 2026-12-31): #222 zod fails by its own bump (`schemas-stable.test.ts:36`, `access-response.json` drifted). #180 vitest 4 fails by its own bump (protocol build: no `@types/node`). #212 and #220 failed on date-dependent tests fixed on main since (caeddd17, 569a41c1). #213 duplicates #212 for a directory with no lockfile and can never install. They are input: take their manifest diffs, never merge them.

### Rules for every Part A slice

- Classify by reachability with evidence (`pnpm why`, grep of the import, the built bundle), not by the severity label. The evidence goes in the slice record under `## For later slices`.
- Upgrade the direct parent first. An override only when the parent cannot move in-range, keyed by the vulnerable range and pinned with `^` (`"ws@>=8.0.0 <8.23.4": "^8.23.4"`). Check the lockfile for what resolved ([lessons/process.md](../../../lessons/process.md)).
- The red test is the gate: record `pnpm audit:deps`' count before and after. Run gates on Node 22, `pnpm install --frozen-lockfile` after the change, `turbo --force` after a resolution change ([lessons/green-runs.md](../../../lessons/green-runs.md)).
- S1 to S4 do not write `scripts/audit-allowlist.json` or ADR-0056; S6 does, from their records.
- Never a multi-major runtime bump. If a fix needs one, record it for S6 as a disposition and a queued task.

### Slices

- **S1. Shipped apps and server.** vite `^6.4.6` (4 manifests), react-router `^7.18.5` (3), MCP SDK `1.32.0`; bump `@fastify/static` or override brace-expansion; ws and sharp under baileys (pinned `7.0.0-rc14`: override, for the lockfile and the gate). The WhatsApp helper that ships is not built from the lockfile: `apps/whatsapp-sidecar/helper-tree.mjs` runs a fresh `npm install baileys@… zod@<protocol's range>` and the result is released and pinned by hash in `apps/desktop/src-tauri/helpers.json` (`helper-whatsapp-sidecar-v0.1.0`, 2026-08-26). So an override never reaches a user. Build a helper tree into a temp folder, record the `ws` and `zod` it resolves, and record for S6 that the fix ships only with a new helper release. Tests: add the `^`-only override test to `scripts/` first (red if any target lacks `^`; today's one passes, so prove it with a failing fixture). Verify: builds and tests of desktop, host, host-mcp, playground, server, whatsapp-sidecar; the gate legs `pnpm test:affected` names.
- **S2. Website and tooling.** astro and Starlight in-range (7.4.x per #220), then wrangler and jsdom in-range; override what is left. Prove no shipped artifact resolves npm undici (C1: two of its advisories are TLS-validation bypasses). Verify: `pnpm --filter website build` before and after, prose of every built page identical (ADR-0056's method); website tests; root scripts' tests.
- **S3. zod 4.6.6, wire and behaviour unchanged.** zod 4.5 made seconds mandatory in `z.iso.datetime()`, which changes `access-response.json` and refuses `…T10:00Z`, accepted today. Tests first: a table test over the five call sites (`access.ts:382`, `app-provenance.ts:18`, `own-undo.ts:74`, `schedule.ts:207`, `apps/playground/src/agent/accessWriteCard.ts:79`) pinning today's accepted and refused instants. The same table pins the parse output of the `z.url()` sites (`auth-schema.ts:103-277`, `connection-requirement.ts:310`): from 4.5 zod deletes tab, CR and LF from a URL it used to return unchanged, and those values feed host binding and the byte-identical reconciliation at `connection-requirement.ts:657`. Then raise the floor to `^4.6.6` in the three manifests, move the transitive copies, and make the datetime call sites share one instant schema that keeps today's accepted set and emits today's schema bytes (lead from the plan review, tried on 4.6.4 only: `z.stringFormat('datetime', <today's pattern>)` does both, and only `access-response.json` drifts without it). For URLs keep today's output unless it is the unsafe one; record the choice. 4.6.0 also changed `toJSONSchema` for chained checks: run all sixteen schemas, not the first mismatch. Run every package's tests (PR #222 stopped at the first failure; db, auth, sdk, host, playground, desktop never ran under 4.6). **Fallback** if byte-identical schemas cannot be kept: revert the bump, leave zod at 4.4.3, and record for S6 every boundary where zod parses outside input (frames, imports, bundles, model replies, server requests) with the byte cap that applies before the parse. Without that list the fallback is not available and the slice blocks. One allowlist entry is keyed by GHSA and would also cover the transitive copies: say so in the entry. Never run `gen:schemas` in this task. If any accepted set does change, that is a protocol change: stop and follow SPEC_SYNC.
- **S4. Cargo `zip`.** Confirm with `cargo tree -i zip --target all` which targets compile it. Try `cargo update -p tauri-plugin-updater --dry-run`: this slice changes `Cargo.lock` only for a release inside the same major.minor that moves `zip` to 9.0.5 or later, with `cargo test` and the desktop gate legs green. `apps/desktop/src/__tests__/tauriPluginSync.test.ts` requires the crate and `@tauri-apps/plugin-updater` to agree on major.minor, so a minor bump needs `pnpm-lock.yaml` too: leave that as a row to add after S3, with both lockfiles in its paths. Otherwise leave `Cargo.lock` alone and record the evidence for S6.
- **S5. Settings import confirms.** Design: `openFile.ts` keeps its untrusted gates for OS input. The part after them (locked check, `needsRestore`, confirm, restore-or-import) becomes one exported function that `handleOpenedUserFile` and Settings both call; `confirmViaDialog` is exported for Settings. `DataCard.onImport` sniffs as today (bundle to the shelf), unwraps a wrapper with `unwrapOpenedWrapper`, applies the magic check (`isUserFilePayload`) so junk gets a refusal and never a prompt, then calls the shared function with the picked file's name. A refusal before the confirm lands in Settings' own note; a failure after it goes to `openUserFileErrorStore`. The input's value is cleared on every outcome. Settings renders while the database is `corrupt` or `unsupported` (`App.tsx:175`), and the host kit has a backend to write to, so this slice makes the restore path reachable where it only hung before: `restoreUserDbFromBytes` writes the picked bytes raw (`state/userdb.ts:234`), with none of `importUserFile`'s secret stripping (`state/sync.ts:350`). AC 10's three limits close that, in the shared function, for both routes. No test pins a restore from `unsupported` (`openFileRecovery.test.ts:147` covers `load-failed` and `corrupt`), and the db package's own message for it is "do not overwrite the file". Not a native `confirm()`: the host kit runs in a sandboxed frame. Tests first, in a new `apps/playground/src/__tests__/settingsImportConfirm.test.tsx` (AC 7 to 12, through the rendered Settings view and the real dialog; function-level tests for `locked` and `load-failed`, which render no Settings; the C1 negative tests under the host platform beside `hostSettings.test.tsx`); keep `sharedSurfaces.test.tsx` (N) and the `openFile*.test` files green and unweakened. Then `apps/host/e2e/kit.spec.ts` and `artifact.spec.ts` click "replace". Docs in the same slice: security.md item 2, `docs/threat-model.md` (the A5 row and the row on a `.snug` file's kind; R-20 stays), `docs/runbooks/owner-walks-host-bindings.md` step 7.
- **S6. Dispositions and the gate.** From the records of S1 to S4: allowlist entries (class, evidence, task, `reviewBy` 2027-02-28) for tinypool ×2, zip ×2 if unfixed, and anything a slice could not fix; a dated outcome section appended to ADR-0056 with one row per critical or high alert; the 2026-10-09 item in `next-steps/process-and-tests.md` rewritten to what is left, with vitest 4 queued there by name (its plan is on no shared branch); a lesson if one was learned. `pnpm audit:deps` exits 0. Write the final owner list (below) into this file.
- **Close-out.** Also states in its record why no spec-changelog entry is due (S3 edits `packages/protocol/src`, the schemas and every accepted set unchanged), or that S3 stopped for SPEC_SYNC.

S1, S4 and S5 start together (disjoint paths). S2 and S3 follow S1 because all three write `pnpm-lock.yaml`; S3 also waits for S5, since both add tests under `apps/playground/src/__tests__/`.

### For the owner to approve (nothing here is done by the run)

Final list (S6, 2026-12-31), for after the merge. Evidence: ADR-0056, outcome of 2026-12-31.
- **Close #222 zod, never merge it**: it changes what the protocol accepts; the queued zod task replaces it. **Close #213**: a duplicate of #212 for a directory with no lockfile.
- **#232, #227, #212, #220**: superseded. Dependabot closes each when `main` reaches its version; close by hand any it leaves.
- **#180 vitest 4**: keep open for its own task.
- **#223 fastify, #224 cookie, #219 rustls**: checks green, no critical or high alert; merge on their own. #219 moves the desktop shell's TLS library, so read its desktop-shell leg.
- **Releases**: a WhatsApp helper release (ws 8.23.4; both published archives hold the vulnerable 8.21.3), then a desktop release that pins it. react-router goes out with any Playground deploy, desktop or host kit release; the vulnerable code is in none of those bundles. No release delivers a zod fix.
- **Dismiss**: tinypool #94 #95 (tolerable risk, until vitest 4); domutils #196 #205 (not used).
- **Leave open**: zod #130. It is reachable at runtime and not fixed.
- **Accepted by the run, yours to overrule**: (a) the five open advisories (tinypool ×2, domutils ×2, zod) until 2027-02-28; `pnpm audit:deps` is red from the day after. (b) App frames, for now, with no date: the runner parses an untrusted app's frame before it checks the size, so one frame can cost about 720 MB, and a 1.2 MB one throws uncaught. The ground is that the threat model excludes denial of service on the user's own browser tab; the runner is also in the desktop app and the host kit.
- **Four tasks queued** (`next-steps/process-and-tests.md`, 2026-12-31), to approve: vitest 4, zod 4.6 and svgo on css-select 7, which end the entries in (a), so before 2027-02-28; and a size cap before `parseFrame`, which ends (b).

## Owner questions

None. Three choices were decided instead of asked (tinypool, the zod wire, `unsupported`); all are under Decisions and any can be overruled before the run.

## Decisions & surprises

- **tinypool: a time-boxed allowlist entry, not vitest 4 here.** tinypool 1.1.1 has one parent, vitest 3.2.7; the fixes are 2.1.1 and 2.1.2, so an override would push a new major under vitest 3, and vitest 4 drops tinypool. But vitest 4 is not a bump: the plan filed 2026-10-08 (`TASK-20261008-vitest-4-upgrade`, on the `macbook` remote only, 36 commits behind) counts 89 `vi.restoreAllMocks` and about 570 `vi.fn`/`vi.spyOn` sites whose meaning changes, and rates itself High. Changing the test runner in the task whose other slices rely on it for their evidence (a protocol library bump, a data-loss fix) weakens that evidence. The advisory needs attacker-controlled options inside the test runner process, on a developer machine or CI, never in a shipped artifact: build/dev-only. `reviewBy` 2027-02-28, the glib entry's date; run the vitest 4 task next (take 4.1.12 or later: it also fixes a `@vitest/mocker` alert).
- **zod: keep the wire, do not tighten the spec.** `isoInstant` is documented as the `toISOString()` shape, so zod's new strictness matches the intent, but it is still a change to a published schema and refuses stored values that are valid today. That is a spec decision with its own task (C3), not a side effect of an advisory fix.
- **The task's public name says "hardening" only** (C4: nothing about timing or positioning is committed).
- **Two learnings are committed on this branch with `git add -f`**: `.trail/` is in `.git/info/exclude`, at the owner's ask for the first and by the session hook for the second.
- **`main` is intermittently red**: `apps/host/src/__tests__/textWorkspaceKit.test.ts` AC20 times out at 5000 ms (runs 53033581794 and 51203837382). Rerun alone per Gate 5; do not raise a timeout to pass.
- **`unsupported` refuses a restore, on both routes.** The open-file route offers "restore, nothing to lose" for a file written by a newer Snug, which is healthy. Once Settings shares the function that would be reachable from a visible button. Fixed in the shared function with a test; it narrows the owner's "behave as the open-file route" and can be struck before the run.
- **Plan review (High tier, fresh agent, 2026-12-31): PASS WITH CHANGES, 12 findings, all folded in.** (1, blocker) Settings would reach the raw restore path with no secret stripping: AC 10's limits, S5 raised to critical, `state/userdb.ts` in its paths. (2) An override does not reach the shipped WhatsApp helper: S1 evidence from a built tree, delivery named in AC 2 and the owner list. (3) `z.url()` output changes too: AC 4 (b). (4) The zod fallback needs the list of parse boundaries and covers transitive copies: S3. (5) The same-file test could not fail: AC 11. (6) Settings had no magic check: AC 12. (7) A post-confirm failure could land on an unmounted card: AC 12. (8) S4 is tied to `pnpm-lock.yaml` by the tauri pair test: S4. (9) "every replace route" overclaimed: AC 14. (10) S2 and S4 raised to deep. (11) vitest 4 queued by name: S6. (12) The close-out says why no spec-changelog entry is due.
- **The review did not verify**: zod 4.6.6 itself (4.4.3 and 4.6.4 were installed), the `ws` inside the released helper, `cargo tree --target all` (offline), finding 1 by running it. No suite was run. Each is a first step of its slice.

**From slice 4**

Cargo `zip` (alerts #159 critical GHSA-m665-v7pm-7grj, fixed in 9.0.5; #160 high GHSA-q7v9-x93c-xqv3 and #161 medium GHSA-8hxf-qr8p-62x4, fixed in 9.0.0), measured 2026-12-31:

- **Class: not-a-shipped-target.** `zip` 4.6.1 has one parent, `tauri-plugin-updater` 2.10.1, which declares it under `cfg(target_os = "windows")` behind its default feature `zip`. `cargo tree --locked -i zip --target <t>` prints it for `all` and `x86_64-pc-windows-msvc`, and nothing for `aarch64-apple-darwin`, `x86_64-apple-darwin` (the two halves of the universal DMG) or `x86_64-unknown-linux-gnu`. Snug bundles `app` and `dmg` only (`bundleTargets.test.ts`).
- **No fix by an in-range release.** 2.10.1 is the last 2.10.x. Releases 2.8.0 to 2.14.0 ask for `zip ^4`; 2.14.1 is the first to ask for `^9`.
- **Fix without a release: row a.** With the updater's `zip` feature off, `zip` leaves `Cargo.lock`. S6: if row a is done, #159 to #161 are "fixed in the tree" (package gone; nothing to deliver, the DMG never had it) and need no allowlist entry and no dismissal. If it is not, they are not-a-shipped-target, `tool: "cargo"`.

**From slice 8**

- **S6**: alerts #159, #160 and #161 are fixed in the tree: `zip` is gone from `Cargo.lock` (3fb16894). Nothing to deliver, as the DMG never had it. No allowlist entry and no dismissal. The updater's minor bump (2.14.1, rust 1.90) is not needed for these alerts.
- **The desktop gate needs port 43120 to itself.** `SNUG_GATE_STUB_PORT` does not help: the shell's HTTP scope refuses any other port, and `stub-saw-signed-headers` fails. Another process on the port gives `EADDRINUSE`. Do not run it in two worktrees at once.

**From slice 1**

**S2**
- Already done by the two overrides: wrangler/miniflare's ws (8.21.0 to 8.23.4) and sharp (0.35.2 to 0.35.6), and astro's sharp (0.35.4 to 0.35.6). Take the website's "before" build from `main`, not from this branch.
- `pnpm update --depth Infinity <pkg>` changed nothing in pnpm 9.0.0. What worked for an in-range transitive: add a temporary override, install, remove it, `pnpm install --no-frozen-lockfile`; the lockfile keeps the version.
- `check-overrides` refuses a target in another major than the key's bounds. parse5 (`>=7.0.0 <8.1.1`) has no fix in major 7, so a 7.x consumer needs its parent moved or a disposition. Write one override per major (undici 7 and 8).
- `better-sqlite3` in a worktree is built for the Node that installed it (24 here). For Node 22, run its `prebuild-install` under 22, and put the old file back afterwards.

**S3**
- A helper tree built today resolves **zod 4.6.7**: `helper-tree.mjs` passes the protocol's `^4` range to a fresh npm install. The next helper release has zod's new datetime behaviour whatever the lockfile says, so the fallback (stay on 4.4.3) would also have to narrow that range.

**S6, evidence per advisory** (48 alerts re-measured 2026-12-31, the same set as the plan's)

| Alerts | Package | Class and evidence | Result |
|---|---|---|---|
| #191 #121 | vite 6 | build/dev-only: direct dev dependency of four apps, and under vitest | fixed, 6.4.6 |
| #197 #198 | react-router | runtime-unreachable: app source uses only the browser, hash and memory routers; `SingleFetchRedirect` and `/__manifest` are in react-router's dist and in none of the playground, host and desktop bundles | fixed in the tree, 7.18.8; reaches users by a Playground deploy, a desktop release and a host kit/plugin release |
| #109 #110 #115 | MCP SDK | build/dev-only: imported only by `apps/host-mcp/src/__tests__/mcp-interop.test.ts`; not in `dist/snug-mcp.mjs` | fixed, 1.32.0 |
| #199 #185 #180, #131 | cross-spawn, body-parser | build/dev-only: only under the MCP SDK | fixed, 7.1.2 and 2.4.0 |
| #75 #85 | brace-expansion | runtime-unreachable: `@fastify/static` calls glob only with `wildcard: false`; `apps/server/src/app.ts` passes `root` alone | fixed, 5.1.6 |
| #179 #207 #208 #210 #211 | ws | runtime-reachable in the WhatsApp helper: baileys opens a ws client to WhatsApp's servers, so the other end must be WhatsApp or sit inside its TLS. Dev-only under wrangler | fixed in the tree, 8.23.4; **not in what users have** |
| #50 #100 | sharp | not in the helper (absent from a built tree and from the released archive); build/dev-only under astro and wrangler | fixed, 0.35.6 |

- **The released helper is still vulnerable.** The published aarch64 archive of `helper-whatsapp-sidecar-v0.1.0` (sha256 equal to the pin in `helpers.json`) holds ws 8.21.3, zod 4.4.3, baileys 7.0.0-rc14. The x86_64 archive was not opened. A tree built today with `buildHelperTree(…, { omitPeers: true })` holds ws 8.23.4, zod 4.6.7 and no sharp. No lockfile change reaches users: it takes a new helper release, then a desktop release that pins it.
- Left in the gate: js-yaml, undici, devalue, source-map-js, vite 8, http-cache-semantics, parse5, domutils (S2); zod (S3); tinypool ×2 (S6).

**Close-out**
- `docs/code-map/tooling.md` has no row for `check-overrides` yet.

**From slice 5**

- **One function replaces the file from a pick**: `confirmThenReplaceUserFile(bytes, name, confirm)` in `apps/playground/src/platform/openFile.ts`. `handleOpenedUserFile` (after its silent gates) and Settings' `DataCard.onImport` both call it. It returns `replaced`, `declined` or `refused` with a sentence; a failure after a confirmed ask is thrown, and the caller sends it to `openUserFileErrorStore`.
- **One table of limits**: `userDbReplaceRefusal()` in `state/userdb.ts`, read before the ask, after it, and at the top of `restoreUserDbFromBytes`. `userDbNeedsRestore()` no longer counts `unsupported`: only `corrupt` and `load-failed`.
- **Host restore is refused, not stripped** (AC 10 allowed either). A strip needs a second open of the candidate and cannot reach inside a protected file. The way in on the kit is "start fresh", then the ordinary import, which reconciles and strips. The local runner can use credentials (`connections` on), so it restores like the desktop.
- **Plan-review finding 1, confirmed by running it**: before the change, under the host platform `restoreUserDbFromBytes` resolved and wrote a file's `snug_secrets` raw (the host row in `hostSettings.test.tsx` failed first with "promise resolved").
- **Open, not changed (item 2's other half)**: a restore adopts the picked file whole. No reconciliation, no F15. That is the desktop open route's behaviour since before this task; it is now also reachable from Settings while the file is `corrupt`, on the desktop and the local runner. F15 is pinned for the import route only. `docs/next-steps/security.md` item 2 says so. A candidate for its own task with R-20.
- **Seen, left alone**: the banner's fixed sentence "Nothing was changed" is untrue after a restore that failed to open (the backend was already written); "add shared app" does not clear its input, so the same bundle cannot be re-picked after a refusal.
- **For S3**: `apps/playground/src/__tests__/settingsImportConfirm.test.tsx` is new; it renders the whole `App` and mocks `../run/wasm.js`. It must stay green under zod 4.6.6.
- **For the close-out**: the threat model is now v3.17 (header, one "What v3.17 added" bullet, the A5 row, one new §5 row); `pnpm run check-threat-model` passes (734). This machine has Node 24.16.0 only: every run below was on it, none on Node 22. The host e2e needs `pnpm --filter host build` first; the playground's e2e has no import step.
- **Tests first**: commit `b28b539a` holds the 23 new tests alone, and all 23 failed on that tree (19 in `settingsImportConfirm.test.tsx`, 4 host rows in `hostSettings.test.tsx`). Afterwards that file changed in its harness only (named wait deadlines, the `load-failed` backend, `sql.js` typing); no assertion changed.
- **Also green on this code**: `pnpm --filter playground test` (372 files, 9223 passed, 3 skipped), `pnpm --filter host test` (814), `pnpm --filter desktop test` (328), `pnpm run check-context-budget`.

**From slice 2**

- **S3**: transitive zod moved 4.6.4 to 4.6.6 (miniflare pins it) and 4.6.7 (astro asks `^4.6.7`); the three direct `^4` importers stay on 4.4.3.
- **S6**: 28 blocking before, 5 left: tinypool ×2, zod, domutils ×2. Every other S2 alert is fixed, all build/dev-only; the table per alert is in `s2.md`, Notes.
- **S6, domutils 3.2.2** (#196 GHSA-67qx-9g9r-35qr, #205 GHSA-42h4-gpjh-8xhf): allowlist as build/dev-only. Fixed in 4.1.0, but svgo 4.1.0 (newest) > css-select 6.0.0 asks `^3.2.2`. Not reached: astro loads svgo only in `svgoOptimizer`, which the site does not configure. Queue: the first svgo on css-select 7.
- **Close-out**: lru-cache moved 11.5.2 to 11.6.6 in what `apps/server` and `apps/whatsapp-sidecar` run (in range; 140 and 177 tests pass).
- **Close-out**: astro needs Node 22.23.4, jsdom 22.22.2; `engines.node` (`>=20`) and `docs/lessons/green-runs.md` (`v22.13.1`) are too old.

**From slice 3**

- **S6, zod**: GHSA-mrhx-c7xc-m3w5 is not fixed: the three importers are pinned to 4.4.3. Class runtime-reachable; write "no fix inside this task's limits". 4.6.7 counts string caps in code points (admits more) and changes URL output: queue both as one task. For caps: SPEC_SYNC, or a UTF-16 check beside each (0 differences in 276,000 generated inputs, protocol schemas only; `connection-requirement.ts:310` needs its check before `z.url()`). Say the entry also covers the fixed transitive copies. #222 must not be merged; no release delivers zod.
- **S6, app frames**: `packages/runner/src/host.ts:787` parses an app's frame with no size cap before it, and zod 4.6.7 does not close that. Record a disposition; queue the cap as a separate task. All boundaries: `s3.md`, Notes.
- **Close-out**: no spec-changelog entry is due. No non-frozen install: it drops `@astrojs/sitemap`'s zod to 4.4.3.

**From slice 6**

- **Close-out**: `pnpm run check-brain` is red, from slice 3, so root `pnpm test` is too: `instants-and-urls-stable.test.ts:45` reads the manifests of `apps/playground` and `apps/server`. Declare both edges and a `dynamic` line in `brain/affected.json`.
