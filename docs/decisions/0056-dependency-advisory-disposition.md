# 0056 — Dependency advisories: classify by reachability, fix or dismiss with a recorded reason, gate locally

- **Status:** accepted (owner plan approval 2026-08-24)
- **Date:** 2026-08-24
- **Task:** TASK-20260824-dependabot-triage

## Context

Enabling Dependabot for the flip (ADR-0053 hardening) surfaced 36 open alerts on `main` — 11 distinct advisories, multiply counted per manifest. The repo goes public with its Security tab visible, CI is billing-dormant (ADR-0041) so no automated gate reads alerts, and Snug's shipped surfaces are unusual for a JS monorepo: a **static** website (no server code at request time), a **static** playground SPA, and a **local** desktop app. Most "runtime" advisories (SSR XSS, dev-server file reads, UI-server RCE) describe code paths that never execute in those surfaces. Without a written policy each alert becomes a fresh argument, and "3 critical" sits on the public tab.

## Decision

1. **Classify by reachability in Snug's shipped surfaces, not by GitHub severity.** Four classes: *runtime-reachable* (code that runs in a shipped artifact on a path an outsider can influence), *runtime-unreachable* (shipped, but the vulnerable API is provably unused — evidence = grep/`pnpm why` recorded in the task file), *build/dev-only* (dev server, test runner, image pipeline over our own assets, static-site generators), *not-a-shipped-target* (e.g. Linux-only Cargo deps while only the macOS DMG ships).
2. **Fix when the patch is a cheap in-range or single-major bump and the surface has tests; otherwise dismiss with a reason that names the task and the evidence.** A dismissal is never "we'll get to it" — it is `not_used` / `tolerable_risk` / `no fix available` plus the evidence, so an outside reader of the public tab sees why. Multi-major upgrades of a runtime dependency (react-router 6→7 here) are their own task with a walk, never a side effect of triage.
3. **Static-site build-time advisories are dev-class.** For `apps/website` (no adapter, direct-upload static output, ADR-0054) an Astro request-path advisory cannot be exploited by a visitor; it is fixed when the upgrade is routine and dismissed as build-only otherwise.
4. **A local audit gate, separate from the offline root test.** `pnpm audit:deps` (`scripts/audit-deps.mjs`) reds on any un-allowlisted ≥high advisory; accepted dismissals live in `scripts/audit-allowlist.json` with a `reason`, `task`, and a `reviewBy` date whose lapse reds the gate — so an accepted risk cannot silently become permanent. It is NOT part of root `pnpm test` (which must stay offline-runnable) and IS a pre-flip runbook check.
5. **Dependabot version-update PRs are not auto-merged** (memory rule since PR #121): a two-major bump gets a task, a plan, and the surface's walk.

## Alternatives considered

- **Fix everything to latest** — rejected: vite 8 / vitest 4 / react-router 7 across every package right before flip trades a visible-but-explained count for invisible regression risk.
- **Dismiss everything as "dev tooling"** — rejected: three dismissals (sharp/libvips, react-router, glib) need actual evidence, and leaving 18 dismissed Astro alerts + an unmergeable Dependabot PR is worse optics than a routine upgrade the site's tests cover.
- **Audit inside root `pnpm test`** — rejected: makes the root gate network-dependent and flaky offline (owner call).

## Consequences

- The Security tab at flip shows zero open alerts, every closed one with a disposition.
- Four accepted risks carry a `reviewBy` of 2026-11-30 (react-router v7 migration window; Tauri gtk-0.20 re-check).
- Future Dependabot alerts have a classification ladder and a one-command local check.

## Outcome (2026-08-24)

All 36 alerts dispositioned: **32 fixed** by upgrade (vite 5→6.4.3, vitest 2→3.2.7, nanoid ≥3.3.18 via overrides, astro 5.18→7.2.5 + Starlight 0.35→0.41.7, which also dropped sharp 0.34.5), **4 dismissed** with evidence (3× react-router `not_used`, glib `tolerable_risk`). PR #121 closed as superseded — it bumped `astro` alone, which could never merge against Starlight 0.35's `astro ^5.5` peer.

Two decisions were corrected by contact with the tree, and both are recorded in [lessons.md](../lessons.md): nanoid comes from **postcss**, not vitest (so the "belt-and-braces" override was in fact required), and a `>=` override target resolves to the newest **major** — `">=3.3.18"` installed nanoid 6.0.1 before being pinned to `"^3.3.18"`.

The upgrade's real verification was the rendered output, not the exit code: all 26 built pages were confirmed **byte-identical in prose** against the Astro 5 baseline, with the differences isolated to CSS ordering, scoped-style hashes, and `compressHTML: 'jsx'` whitespace between flex/grid children that space via `gap`.

## Outcome (2026-12-31)

Task: TASK-20261231-hardening. 138 alerts were open on the default branch: 6 critical, 42 high, 90 medium or low (the last group was out of scope). Of the 48 critical and high ones, **43 are fixed in the tree and 5 are open with a time-boxed entry** in `scripts/audit-allowlist.json`. `pnpm audit:deps` went from 47 blocking findings to none.

**Where each fact comes from.** The alert list is GitHub's, read on 2026-12-31. It describes the lockfiles of `main` and cannot see the task's branch, so a "fixed" alert closes only when the branch is merged. The resolved versions are the branch's `pnpm-lock.yaml` and `Cargo.lock`; the gate reads the same `pnpm-lock.yaml`. The gate does not see Cargo.

**"Fixed in the tree" is not "fixed for users".** A row that names a delivery is about code in something Snug ships; users get it only from that release or deploy, and none was part of the task.

| Alert | Severity | Package | Advisory | Class | Result |
|---|---|---|---|---|---|
| #199 | critical | cross-spawn | GHSA-ghv9-86vm-4v8m | build/dev-only | fixed, 7.1.2 |
| #94 | critical | tinypool | GHSA-85c8-ppgw-ccpr | build/dev-only | **open**, 1.1.1; accepted until 2027-02-28 |
| #95 | critical | tinypool | GHSA-5gmw-xhrv-c9v3 | build/dev-only | **open**, 1.1.1; accepted until 2027-02-28 |
| #188 | critical | vite | GHSA-p4f5-76q4-ffq7 | build/dev-only | fixed, 8.4.6 |
| #191 | critical | vite | GHSA-p4f5-76q4-ffq7 | build/dev-only | fixed, 6.4.6 |
| #159 | critical | zip | GHSA-m665-v7pm-7grj | not-a-shipped-target | fixed in the tree: the crate is gone from `Cargo.lock` |
| #109 | high | @modelcontextprotocol/sdk | GHSA-22jm-h49p-29qw | build/dev-only | fixed, 1.32.0 |
| #110 | high | @modelcontextprotocol/sdk | GHSA-22jm-h49p-29qw | build/dev-only | fixed, 1.32.0 |
| #115 | high | @modelcontextprotocol/sdk | GHSA-46jr-4wx8-v453 | build/dev-only | fixed, 1.32.0 |
| #131 | high | body-parser | GHSA-27r3-jxmh-p828 | build/dev-only | fixed, 2.4.0 |
| #75 | high | brace-expansion | GHSA-6j4f-fj2g-mc7p | runtime-unreachable | fixed in the tree, 5.1.6; delivered by a build of `apps/server` |
| #85 | high | brace-expansion | GHSA-qhr7-859c-m2p7 | runtime-unreachable | fixed in the tree, 5.1.6; delivered by a build of `apps/server` |
| #180 | high | cross-spawn | GHSA-m6qr-m48x-3xhh | build/dev-only | fixed, 7.1.2 |
| #185 | high | cross-spawn | GHSA-w3gc-668g-rf8f | build/dev-only | fixed, 7.1.2 |
| #81 | high | devalue | GHSA-x5rw-q4pp-hg5g | build/dev-only | fixed, 6.0.4 |
| #82 | high | devalue | GHSA-j22f-vq7h-c4qm | build/dev-only | fixed, 6.0.4 |
| #91 | high | devalue | GHSA-mcm9-63f2-9j32 | build/dev-only | fixed, 6.0.4 |
| #105 | high | devalue | GHSA-r9w8-h9r3-54w4 | build/dev-only | fixed, 6.0.4 |
| #196 | high | domutils | GHSA-67qx-9g9r-35qr | build/dev-only | **open**, 3.2.2; accepted until 2027-02-28 |
| #205 | high | domutils | GHSA-42h4-gpjh-8xhf | build/dev-only | **open**, 3.2.2; accepted until 2027-02-28 |
| #195 | high | http-cache-semantics | GHSA-f27v-pv5m-c5g6 | build/dev-only | fixed, 4.3.0 |
| #51 | high | js-yaml | GHSA-2883-xcg3-v3hh | build/dev-only | fixed, 4.3.3 |
| #206 | high | js-yaml | GHSA-2xrw-5p2q-h55j | build/dev-only | fixed, 4.3.3 |
| #193 | high | parse5 | GHSA-wp8c-jm64-5g84 | build/dev-only | fixed, 8.1.1 |
| #197 | high | react-router | GHSA-qhgm-jj2j-75wj | runtime-unreachable | fixed in the tree, 7.18.8; delivered by a Playground deploy, a desktop release and a host kit release |
| #198 | high | react-router | GHSA-2rq8-3rm6-2w8f | runtime-unreachable | fixed in the tree, 7.18.8; delivered by a Playground deploy, a desktop release and a host kit release |
| #50 | high | sharp | GHSA-rgj7-g3m4-5g8c | build/dev-only | fixed, 0.35.5 and 0.35.6 |
| #100 | high | sharp | GHSA-wq5f-xc86-pv6w | build/dev-only | fixed, 0.35.5 and 0.35.6 |
| #98 | high | source-map-js | GHSA-68fv-2mgg-jv7q | build/dev-only | fixed, 1.3.0 |
| #56 | high | undici | GHSA-w293-vg96-wgc3 | build/dev-only | fixed, 8.13.1 and 8.14.1 |
| #65 | high | undici | GHSA-w293-vg96-wgc3 | build/dev-only | fixed: no 7.x copy is left |
| #144 | high | undici | GHSA-xjj6-f33q-929c | build/dev-only | fixed: no 7.x copy is left |
| #145 | high | undici | GHSA-xjj6-f33q-929c | build/dev-only | fixed, 8.13.1 and 8.14.1 |
| #149 | high | undici | GHSA-2m5v-pch6-74hx | build/dev-only | fixed, 8.13.1 and 8.14.1 |
| #152 | high | undici | GHSA-4w7w-5xrc-9h26 | build/dev-only | fixed, 8.13.1 and 8.14.1 |
| #153 | high | undici | GHSA-qrxm-fqhp-jwvm | build/dev-only | fixed, 8.13.1 and 8.14.1 |
| #155 | high | undici | GHSA-4w7w-5xrc-9h26 | build/dev-only | fixed: no 7.x copy is left |
| #156 | high | undici | GHSA-qrxm-fqhp-jwvm | build/dev-only | fixed: no 7.x copy is left |
| #158 | high | undici | GHSA-2m5v-pch6-74hx | build/dev-only | fixed: no 7.x copy is left |
| #107 | high | vite | GHSA-587h-7wmj-h5pm | build/dev-only | fixed, 8.4.6 |
| #121 | high | vite | GHSA-587h-7wmj-h5pm | build/dev-only | fixed, 6.4.6 |
| #179 | high | ws | GHSA-37g9-w4hg-h9qr | runtime-reachable | fixed in the tree, 8.23.4; delivered by a WhatsApp helper release, then a desktop release that pins it |
| #207 | high | ws | GHSA-rx28-c24h-x234 | runtime-reachable | fixed in the tree, 8.23.4; delivered by a WhatsApp helper release, then a desktop release that pins it |
| #208 | high | ws | GHSA-w7p6-25gg-jppr | runtime-reachable | fixed in the tree, 8.23.4; delivered by a WhatsApp helper release, then a desktop release that pins it |
| #210 | high | ws | GHSA-25qv-j4h4-x525 | runtime-reachable | fixed in the tree, 8.23.4; delivered by a WhatsApp helper release, then a desktop release that pins it |
| #211 | high | ws | GHSA-8862-65x6-997w | runtime-reachable | fixed in the tree, 8.23.4; delivered by a WhatsApp helper release, then a desktop release that pins it |
| #160 | high | zip | GHSA-q7v9-x93c-xqv3 | not-a-shipped-target | fixed in the tree: the crate is gone from `Cargo.lock` |
| #130 | high | zod | GHSA-mrhx-c7xc-m3w5 | runtime-reachable | **open**, 4.4.3; accepted until 2027-02-28 |

### Evidence by package

- **Build/dev-only, fixed.** Parents, from `pnpm why <pkg> -r --json`: vite 6, the four apps' direct dev dependency and vitest's; vite 8, devalue, js-yaml and http-cache-semantics, astro and Starlight; parse5, jsdom and Astro's markdown packages; source-map-js, postcss and jsdom's css-tree; undici, wrangler, jsdom and astro's unifont; the MCP SDK, with cross-spawn and body-parser under it, a dev dependency of `apps/host-mcp`, used only by `mcp-interop.test.ts`; sharp, astro, wrangler's miniflare and baileys. The website ships as static files. None of the seven built apps (`apps/*/dist`) names undici.
- **sharp and the WhatsApp helper.** baileys declares sharp as a peer, and the release build of the helper leaves peers out. Neither published helper archive holds sharp.
- **react-router** ships in the Playground, the desktop app and the host kit. Both advisories are in its server-side code. The apps import only from `react-router`; `SingleFetchRedirect` and `__manifest` are in the package's own `dist` and in none of the three built apps.
- **brace-expansion** comes from `@fastify/static` in `apps/server`, which calls glob only with `wildcard: false`; `apps/server/src/app.ts` passes `root` alone.
- **ws is reachable, and the released helper still has the vulnerable version.** baileys opens a WebSocket to WhatsApp's servers, so an attacker must be WhatsApp or sit inside its TLS. Both published archives of `helper-whatsapp-sidecar-v0.1.0` (sha256 equal to the pins in `apps/desktop/src-tauri/helpers.json`) hold ws 8.21.3. The helper is not built from the lockfile but by a fresh `npm install` (`apps/whatsapp-sidecar/helper-tree.mjs`); a tree built that way on 2026-12-31 holds ws 8.23.4.
- **zip** was the Windows-only dependency of `tauri-plugin-updater`, behind a default feature that is now off. `cargo tree --locked -i zip` finds no such package for the two macOS targets or for `all`. The macOS DMG never had it, so there is nothing to deliver. Alert #161 (medium) goes with it.

### The five that stay open

Each entry lapses on 2027-02-28, and the gate is red from the day after.

- **tinypool (#94, #95): build/dev-only.** One parent, vitest 3.2.7, the newest vitest 3; it asks for `^1.1.1`, and the fixes are 2.1.1 and 2.1.2. Both advisories turn a prototype pollution that already exists in the process using the pool into code execution: here the test runner, on a developer machine or in CI. vitest 4 does not use tinypool. It is not taken here because it changes the test runner that the rest of the task relied on for its evidence.
- **domutils (#196, #205): build/dev-only.** astro 7.4.14 > svgo 4.1.0 > css-select 6.0.0 > domutils 3.2.2. The fix is in 4.1.0; svgo 4.1.0 is the newest and asks for css-select `^6`. astro imports svgo only inside `svgoOptimizer`, which the website does not configure. svgo also passes css-select its own `removeSubsets`, and neither of them calls `getFeed`.
- **zod (#130): runtime-reachable, not fixed.** See below.

### zod: reachable, and why it stays at 4.4.3

`packages/protocol`, `apps/playground` and `apps/server` are pinned to 4.4.3 exactly. The transitive copies are on 4.6.6 and 4.6.7, which are fixed; the one allowlist entry covers them too, because the gate matches by GHSA.

There is **no fix inside the task's limits**, which were: the wire unchanged, and only the datetime and URL call sites of `packages/protocol` open to edits. Measured:

- **String caps.** 4.6.6 and 4.6.7 count a string's `.max(n)` in code points, 4.4.3 in UTF-16 units. `parseFrame` refuses an announce whose `iconEmoji` is a family emoji (11 units, 7 code points, cap 8) on 4.4.3 and accepts it on 4.6.6 and 4.6.7. The 16 files of `packages/protocol/schemas` are identical either way (with the shared instant schema of `packages/protocol/src/instant.ts`), so they do not show it.
- **URL output.** On 4.6.6 and 4.6.7 `z.url()` returns its text without tab, CR and LF; 4.4.3 returns it as written.
- **A way to hold the caps, as far as it was measured.** With a UTF-16 check beside each of the 91 string caps in `packages/protocol/src`, 4.6.7 showed 0 accept differences from 4.4.3 over 276,000 generated inputs to 69 exported schemas (20,000 without the checks). That is a sample, not a proof. It did not cover the caps in `apps/server/src/routes/invoke.ts` and `apps/playground/src/schedule/appRun.ts`. At one seat, the https URL in `connection-requirement.ts`, a check beside the cap does not hold: it must run before `z.url()` and count the trimmed text.

What the zod fix covers: it stops an array that is over its own `.max()`. `array.max(3)` over 100,000 bad elements gave 100,001 issues on 4.4.3 and 1 on 4.6.7; without a `.max()`, 100,000 on both. On 4.4.3 an array's `.max()` runs after every element is parsed, so it is not a bound. The size cap before the parse is what limits the input today:

| Outside input | Parsed in | Cap before the parse |
|---|---|---|
| Frame from an app iframe, untrusted | `packages/runner/src/host.ts` | **None.** See the next section |
| Frame from the host, in the app | `packages/sdk/src/bridge.ts` | None on receipt; a Snug host sends inside the frame limits |
| App event: schedule request, result | `apps/playground/src/schedule/` | 16 KiB; 8,192 characters |
| App bundle: Settings, opened file, share link, kept rows, host kit, `snug_hand_in`, control socket | `packages/protocol/src/app-bundle.ts` | 1 MiB; `apps/host-mcp` reads a 4 MiB line first |
| User file: import, sync pull, restore from origin | `packages/db/src/userdb/` | 64 MiB for the whole file; none per row |
| Raw restore of a broken file; own file at boot; chat `meta` on thread load | the same readers; `apps/playground/src/agent/useBuilderChat.ts` | None found |
| Access wants in an app's html | `packages/db/src/access-wants.ts` | 2 KiB |
| Model reply | `apps/playground/src/agent/`, `packages/auth/src/connection-requirement-inferrer.ts` | None here; the token limit sent (128,000), or 512,000 characters on the ChatGPT-plan route |
| `apps/server` invoke body, no sign-in | `apps/server/src/routes/invoke.ts` | 1 MiB, after a rate limit |
| `apps/server` cookies | `apps/server/src/auth/session.ts`, `routes/auth.ts` | HMAC checked first |

### App frames: a separate problem that no zod version closes

Not an advisory; found while the zod boundaries were listed. The runner parses an app's frame (`parseFrame`, called in `packages/runner/src/host.ts`) and checks the frame size limits only afterwards, and some arrays in the frame schemas have no `.max()`.

Heap growth of `parseFrame` on a `snug:access-response` with N empty grants (one run each; a second run at the close gave about 700 and 440 MB at 100,000, and 1,193 MB at 300,000 on 4.4.3):

| N | zod 4.4.3 | zod 4.6.7 |
|---|---|---|
| 100,000 | +720 MB | +443 MB |
| 300,000 | +2,111 MB | +1,076 MB |
| 400,000 (a 1.2 MB frame) | throws `RangeError` | +1,672 MB |

`parseFrame`'s own comment says it never throws, and the runner's message handler does not catch it. `main` has the same source and the same zod, so this is not a regression.

**Disposition: accepted for now, and queued as its own task.** Every frame is still validated; it is the size check that comes late. The threat model puts denial of service against the user's own browser tab out of scope. The runner is also in the desktop app and the host kit, which that line does not name; the owner may overrule this. The fix is a size cap before the parse; it needs no zod move.

### What follows

Queued in [next-steps/process-and-tests.md](../next-steps/process-and-tests.md), 2026-12-31: vitest 4, zod 4.6, the cap before `parseFrame`, and the first svgo on css-select 7. No alert was dismissed and no release was made by the task; both are the owner's.
