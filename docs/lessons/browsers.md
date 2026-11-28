# Lessons — Real browsers and rendered surfaces

Part of the [lessons index](../lessons.md).

### Prove rendered claims on the rendered page

- **Prove a claim about rendered output against the build, not the source: sweep `dist/**/*.html`, and before overriding a framework's head/meta/layout slot, list what it already emits and add only the difference.** Starlight emits its own OG tags and `target` links; check the markup shape of each shell. (2026-08-23, 2026-08-25)
- **Search the served bytes for the defect's shape (`[A-Za-z]<strong`), not the prose you expect; when a user reports something visible, their screenshot outranks your grep.** Astro injects class attributes that defeat naive patterns. (2026-08-24)
- **Astro 7 deletes whitespace between a text run and an adjacent inline element on the next line; use `{' '}` or break inside the tag.** Guarded by `architecturePage.test.ts` on the built html (skips `<a>`, `<span>`, `<script|style|svg>`). A defect class back a third time earns a detector, not a restated rule. (2026-08-24, 2026-08-26)
- **Close a geometry report ("shrinks", "overlaps", "cut off") only by measuring the rendered box in a real browser (`boundingBox()`, `getBoundingClientRect()`) before writing code.** jsdom rects are 0×0 and a test modelling assumed numbers only confirms the assumption; suspect the element before the mechanism. (2026-08-14, 2026-09-03)
- **Verify an icon or glyph change by looking at the rendered pixel; an emoji ignores `currentColor` and cannot be themed.** Reuse the codebase's existing glyph vocabulary. (2026-08-18)
- **Set generated-image text as explicit, measured lines, and view every generated image at its display size.** SVG text never wraps; a dimension check proves the frame, not the composition. (2026-08-25)
- **Never let CSS generated content carry a fact a checker must verify; put numbers in literal text and budget one visual pass.** A counter shifted every whitepaper section number. (2026-08-07)
- **When a print-rendered artifact's page count changes out of proportion to the edit, suspect Chrome's whole-document shrink-to-fit and fix the overflowing element.** Rebuild from `git show HEAD:`, never stash. See the whitepaper README. (2026-08-22)

### Responsive CSS and layout

- **A responsive rule that removes a destination is safe only if something else provides it at that width; assert mobile and desktop href sets are equal (`marketingNav.test.ts`).** Write the test to fail on the old layout. State the breakpoint once with complementary bounds (`min-width:N` / `max-width:N-0.02`); prefer native `<details>`. (2026-08-26)
- **Put one test in each width band, including the band between breakpoints; byte-pin a breakpoint duplicated in matchMedia and CSS (`mobileThinkBreakpoint.test.ts`).** Landscape phones and portrait iPads live there. (2026-08-23)
- **Co-locate a component's responsive rules with its base rules, or out-specify deliberately with a comment; an earlier or lower-specificity media-query hide loses the cascade.** Treat "no horizontal scroll at 375px" as a standing tripwire. (2026-08-23, 2026-10-09)
- **Write `minmax(min(24rem, 100%), 1fr)`, never a bare length floor that can exceed the viewport.** Measure `scrollWidth` vs `clientWidth` in a real browser; strip comments before a source-pattern scan. (2026-08-27)
- **When layout misbehaves, grep the stylesheet for the class before debugging flex, then ban a dead class with a source scan.** `className="row"` had no rule (`unstyledRowClass.test.ts`). (2026-08-22)
- **Any interactive element that overlaps another control needs a Playwright click-through spec; an href assertion proves a link exists, not that it can be clicked.** jsdom has no hit-testing (`e2e/desktop-badge.spec.ts`). (2026-08-22)

### Real-browser behaviour and capabilities

- **Gate a control on the act's own result, not a "can I?" API: try the act once in the real view and branch on the code it returns.** `canShare({ files })` said yes and `share` refused (so share the link); the runtime's `capability_disabled` fired on private artifacts too (docs are a sample, 2026-08-21). (2026-09-04, 2026-09-05)
- **Probe capabilities on a real origin, never `about:blank`; demand the working handle (adapter/device) and vary channel × headedness before believing an absence.** (2026-08-06)
- **Assert the enforcement signal (`securitypolicyviolation`, no network effect), never an API's return value.** Chromium's `sendBeacon` returns true when `connect-src` blocks it. (2026-07-31)
- **Enumerate everything a sandbox/CSP flag disables and encode each as a validator lint plus one real-browser probe per flow.** `allow-scripts` alone blocks form submission. (2026-08-06)
- **Record measured browser facts as test annotations rather than designing for assumed cases: `file://` grants `navigator.locks.request` in Chromium; the artifact's `about:srcdoc` frame refuses it.** (2026-10-09)
- **Treat each artifact view as its own store, and name which viewer any "X works in an artifact" claim covers.** In-chat and published views have separate storage and different CSPs; run the survive-a-relaunch walk once per view. (2026-09-05)

### Boot, persistence and real engines

- **Boot every starter once in a real browser against a stub host before it ships.** A typo'd property (`app.ready` for `isReady`) is `undefined`, not an error; read a sibling app for host-facing names. (2026-08-19)
- **Watch any app that fetches across a close and relaunch, with storage that outlives the iframe; no suite reloads the frame.** (2026-08-19)
- **Derive "is this the demo?" from row provenance (a `sample` column), not session phase, and never commit a zero-result sync over real data.** (2026-08-19)
- **Run an app's DDL against the real engine once before shipping, and screen identifiers against reserved words.** A mocked bridge accepted `DEFERRABLE`. (2026-08-15)
- **Never render a bridge error with `result.error || 'fallback'` — it prints "[object Object]"; guard with a source sweep over call sites.** A demo harness must reproduce the contract's guarantees (a terminal frame), and a multi-anchor scripted edit must fail loudly. (2026-08-19)
- **Test OPFS persistence across reload with `launchPersistentContext` on a disk-backed profile and a bytes-on-disk wait.** Ephemeral-context OPFS dies across navigations; `page.route` stalls vite. (2026-08-03)

### Tests, harnesses and shipped copies

- **Run Playwright e2e on a quiet tree, serially after lanes that rebuild a package's `dist/`.** Vite hot-reloads the page mid-spec. (2026-10-12)
- **Wait on `getAnimations({ subtree: true })` when screenshotting a component; scope to the element only when its own animation is guarded (`dockAtRest`).** (2026-10-04)
- **Keep a `useSyncExternalStore` snapshot cache with the store (a `WeakMap` keyed by it), not behind a getter that rebuilds it; pin that two reads return the identical snapshot.** (2026-09-22)
- **Query the document, not the mount container, for a component that portals to `<body>` (`ConfirmOverlay`); run vitest from the package directory.** (2026-09-04)
- **Own long-running work in a module store keyed by its subject, never in a component whose unmount cancels it; the only cancels are the user's explicit one and the store's swap seams (2026-08-20).** A test asserting `signal.aborted` after `unmount()` in an app with a nav bar is a cancel (`useBuilderChat`, ADR-0062). (2026-09-03)
- **Before renaming user-visible copy, grep the tests for it; update a render marker without weakening it (`protectOfferRender.test.tsx`).** (2026-08-27)
- **When a verified fix is reported still broken, diff the artifact the user runs against the one you edited; content copied at install time needs a named update path.** Installed starters are snapshots. (2026-08-19)
- **On a rename, grep every surface that derives a user-visible string from the identity key, and give the label its own declared field.** Starter tiles read the folder name. (2026-08-17)
- **Before adding a control to satisfy an invariant, check whether one the user already understands satisfies it; a prerequisite-shaped pair of buttons reads as a sequence.** (2026-09-04)
