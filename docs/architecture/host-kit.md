## Host kit — the third shell (TASK-20260905-host-kit, ADR-0065)

`apps/host` builds **`snug-host.html`** — one self-contained page over the SAME playground
source, the way the desktop is built (vite alias, a platform installed before React boots)
— for every skill-delivered binding. Since TASK-20261003 (ADR-0072 §1) it has ONE Vite
config, ONE html entry and ONE output: the same file is the Claude artifact page (published
by a tool or created in chat — one hosted runtime), the plain file, and the page the local
host process serves; `src/__tests__/oneKit.test.ts` fails on a second config or entry. What
differs from the playground is the OUTPUT and what the platform carries:

- **The boot** (`src/boot.tsx`, ADR-0072 §2): the binding is a runtime fact, decided once,
  in order. (1) `location.pathname === '/oauth/callback'` → the callback page ALONE — no
  token claim, no `/status`, no platform, no db (under the hash router that document used to
  render the hub, so a runner sign-in could never complete). (2) Only at the literal origin
  `http://127.0.0.1` (never `localhost`, another address, `https:` or `file:`): claim the
  launch token from the fragment, then `GET /status` to its own origin, bounded at 1.5 s — a
  tokenless page asks once; a page holding a token asks again (3 s, then 6 s) and, with no
  answer, renders "the Snug runner is not answering" (`LocalRefusal`'s `not-answering`)
  rather than open on this browser's storage (TASK-20261003 Gate 5) — a `200` in the runner's pinned shape composes the local platform
  (`src/local/compose-local.ts`); a `401`/`403` carrying `x-snug-runner: 1` renders "open
  it from your agent" (`src/local/LocalRefusal.tsx`); anything else falls through. (3) The
  probe and the hosted composition (`src/compose.ts`). Both compositions mount through one
  `mountKit`. The router is chosen by a guarded capability probe (`src/router.tsx`): the
  page replaces its own history entry with itself, and where that throws (an opaque-origin
  document) it mounts a `MemoryRouter` seeded from `location.hash`, else `HashRouter` as
  before. Every read of a storage global goes through `src/safeStorage.ts` (those getters
  throw at an opaque origin).
- **The probe** (`src/probe.ts`, before boot): when `window.claude.use` is a function the
  host namespaces are asked TOGETHER behind one guard (`sample`, `artifact`, `downloads` —
  `resolved` or `null`; `use()` and `limits()` prompt nothing and spend nothing); the
  binding decided purely from five facts (protocol, hostname, the `use` global, what the
  host answered, whether a runner answered — `artifact-static` when `use` exists but sample
  AND artifact are `null`: the page served top-level on the artifact host; a loopback page
  with no runner behind it is `file`); storage TRIED rung by rung with
  a real write/read round trip (OPFS → IndexedDB → memory — never presence-detected:
  `file://` exposes OPFS and rejects it; `getDirectory` invoked as a method, an unbound
  call is "Illegal invocation"); the brain PINNED from what resolved (TASK-20260905-binding-a-artifacts):
  `sample` → two adapters (`src/brains/sample.ts`: under `auto` app envelopes on `quick`, the
  builder and the inferrer on `default` — measured; since ADR-0067 the TIER is read at call
  time from `src/brains/tierStore.ts`, the one home of the user's thinking-level choice —
  `auto` | `quick` | `default` | `complex`, kept in this browser at the artifact origin, never
  the user file — which the brain chip renders through the platform's `TierSeat` and which
  records a substituted answer (`modelTierApplied`) so the chip disables and annotates the
  tier the plan lacks; the brain itself is still never chosen — D15 amended narrowly), the ONE shaper
  (`src/brains/prompt.ts`: system + messages as one user turn; `measurePrompt` = the bytes
  sent) as the seat's ruler, the cap from `limits()` (262,144 B measured on contract 0.2.67;
  `DEFAULT_MAX_PROMPT_BYTES` = 65,536 when `limits()` is missing, throws or never answers);
  nothing → the demo brain with every leg recorded. A chat artifact is this same hosted
  runtime (measured 2026-10-03: a real origin, `window.claude = { use }`); the September
  chat runtime (`window.claude.complete`, a per-view `window.storage`) is gone, and the kit's
  adapter, storage backend and binding for it were removed (TASK-20261003 R5 C2) — a
  page that meets only `complete` boots `file` with the demo brain and never touches it.
  The 19 `SampleErrorCode`s of 0.2.67 each map to a NAMED adapter error
  (`src/brains/errors.ts`), `retryable` only for `upstream_error` and only as a manual hint
  — the runner never loops on a host brain. Nothing asks the user anything (D15).
- **The platform** (`src/platform-host.ts`, composed by `src/compose.ts`): `kind:'host'`,
  the binding, the pinned brain, the engine as bytes, the backend that WORKED (or the
  record composed over it — below), the capability block from the ONE table every host
  binding composes from (`hostCapabilities()` in `apps/playground/src/platform/hostCapabilities.ts`,
  ADR-0072 §3 — a lint refuses a capability literal anywhere else under the kit or the
  runner): the four launch booleans explicit, every surface flag off except `appExport`
  (the download-only share sheet — how a kit-edited app goes back to the agent; the LINK
  acts stay off), plus three seats the playground renders from:
  `custody` (the "your file" chip — state and acts), `saveFile` (`src/exportSeat.ts`: a user
  file leaves as the `snug-user-file/1` wrapper `snug-user.snug.json` through `downloads.save`,
  or copied where the host has no downloads; every code owned, one prompt at a time) and
  `agentHandIns` (the run header's offered update). No transport seat a host cannot honour
  (no fetch, LAN, sidecar, helper, OAuth, update seats — the local composition alone adds
  `fetchImpl` and turns `connections` on, below). The playground's own readers do the
  rest: `allows()`, `secretsUsable()`, `resolveBrain()` — the kit is a clone of the
  playground / Snug Desktop minus the brain, model/provider and account controls, builder
  included (A5). Under a capped host brain the builder BUDGETS OR REFUSES a turn on the
  seat's own ruler (`agent/promptBudget.ts`: history dropped oldest-first, the app's html
  never cut — whole, then the text workspace of ADR-0082, then a named refusal with zero
  calls) and skips the router classifier (one viewer-
  billed call per app-attached message). **A tool-free brain carries the authoring
  knowledge IN the prompt (ADR-0066):** `knowledgeDeliveryFor(brain)`
  (`agent/knowledgeDelivery.ts`) is the one derivation both slots of a build turn consume —
  the system prompt's `knowledge` delivery (`'inline'` = the 35 layer + the five-file KB
  core — KB 20 rendered through `inlineTemplate` (`packages/knowledge/src/layers.ts`), which
  cuts sections 6–7 of the hooks block to ONE visible comment line while the served template
  stays whole (TASK-20261010-host-broker PR-6: 44,911 B on the wire, 145 B under the 44 KiB
  ceiling) — inside even the 65,536-byte fallback cap, pinned under that ceiling on
  the kit's own ruler; `'none'` = the honest unaided layer for webllm or a brain whose
  declared cap cannot hold the core) and the matching user-message template; the edit
  turn's context block follows it too. The cost is room: ~23 KB beside the system text on
  an edit turn, so at September's 65,536-byte cap a starter-sized app could not be edited
  under the host brain while the template rode whole on edit turns (ADR-0066 A8 — an open
  owner decision); no edit turn has been measured under 0.2.67's 262,144 B.
- **Binding A — the artifact record, one file** (`src/storage/`): inside a hosted artifact
  (published or chat-created) the browser bucket stays the WORKING copy and the page's own
  `<script type="text/plain" id="snug-db">` block is the DURABLE copy (`artifactHtml.ts`, a
  record OVER the bucket: seed-on-empty with one counted save and a magic-prefixed custody
  sidecar; a divergence with a direction from the block's save counter, resolved only by an
  explicit act; "save to this artifact" fetches the page's canonical source — never the
  live DOM, which carries the viewer's injected runtime — LIFTS THE KIT DOCUMENT OUT OF THE
  PLATFORM'S WRAPPER (`unwrapViewerPage` in the one grammar reads exactly two measured
  wrappers: the contract-0.2.67 skeleton — 536 bytes of charset, viewport and reset through
  `<body>`, no injected script in the stored source, byte-matched against two real
  read-backs in `scripts/fixtures/readback-0.2.67/` — and the September viewer's, which put
  two injected scripts ahead of the kit's whole document (measured 2026-09-06); a fragment,
  a skeleton inside a skeleton, trailing content and any other head are refused by name),
  verifies the kit document with the shared tokenizer, republishes the BARE page — 0.2.67's
  `artifact.d.ts` requires a complete document starting with `<!doctype html>`, and the
  platform wraps it again — refuses a projected
  page over the cap naming its three parts, maps every runtime code, stashes the conflict
  note across the reload — and only across a conflict; "load the page's copy" is TERMINAL
  and reloads, since the open db would otherwise flush the browser copy straight back). The
  seed TRUSTS the block's bytes (sha-verified for self-consistency only): the page is the
  publisher's output, and `verifyKitPage` is a SHAPE check on the fetched source, not a
  security control. `artifact-html` is a `PersistenceKind` appended without a version bump;
  `packages/db` still lists `window-storage` beside it (a persisted enum is append-only),
  which nothing in the kit reaches since the September chat backend was removed. Under a
  viewer that denies third-party storage the working copy is memory only, and the chip
  says so.
- **The hand-in** (`src/handin.ts`, ADR-0065 §6; one core since ADR-0072 §3): the page's
  `snug-app-bundle+json` blocks (written by `scripts/snug-embed.mjs` through the ONE grammar
  `scripts/lib/page-blocks.mjs`, which also owns the top-level tokenizer every reader uses)
  resolve at boot — before the first paint when the db opens promptly — through
  `applyAgentBundles` to an `agent:<lineage>` app, the app the bundle was lifted from, or a
  new OWNED install; an unedited copy takes the update, an edited copy is OFFERED in the
  run header (`AgentUpdateControls`, ADR-0045 §7's confirm), a deleted app stays deleted
  (`agentDismissed:` tombstone), a bundle with connections is refused (D4) at the boundary,
  before any pending offer. Under the local runner the same core takes the runner's
  `hand-in` events while the page is up (`src/local/handinEvents.ts`): the hub refreshes in
  place (`libraryRevision`), a running app whose version changed offers a reload, an
  explicit runner hand-in clears the tombstone (the one rule the bindings do not share),
  and the page reports each outcome to `POST /hand-in/outcome`; the page reads no embedded
  block there at all. A `share:` copy is never a
  lifted-from target (its id is the sharer's lineage). The trust boundary is the artifact's
  write permission — a page writer could replace the kit's own script — so the guards that
  hold are the ones inside it. One residual is the viewer's own bridge: an app frame can
  `postMessage` a runtime-shaped message to `top`; the kit page never answers one (e2e), and
  whether the viewer does is answerable only by the hosted walk.
- **One file** (`vite.config.ts` — the only config — + `src/plugins/`):
  `inlineDynamicImports`, every asset a data URL, the sql.js engine through `?inline` (Vite
  6 must be told `.wasm` is an asset), the entry script and stylesheet folded into the html
  by `inline-single-file` with its refusals (a surviving `</script`, an UNCLOSED `<!--`,
  `</style`, Vite's unresolved `__VITE_PRELOAD__` marker — which is why the hook is
  `order:'post'`, after Vite's own generateBundle — any other emitted file, any leftover
  `./assets/` reference), and the build stamp `<version> <sha>[-dirty]`. Eighteen modules are
  swapped by RESOLVED path (`swap-resolved`, a dead swap fails the build), listed under
  *Dependency graph* below; the update check (`run/rehearse`, `run/RehearsalHost`) is
  reached by kit turns and is NOT swapped (ADR-0082). WebLLM is aliased to a stub. The prompt files no code reads
  (`skills/` and the store README) are filtered out of the knowledge content module by
  `drop-prompt-files` (a dead rule fails the build; TASK-20261010-host-broker PR-3, −253 KB). Measured 2,885,375 B
  when the ceiling was set (2026-12-22; 2,219,519 B on 2026-09-05); sha-identical across clean builds.
- **Starters on demand** (AC14, A3): `src/starterSource.ts` implements the playground's
  `StarterSource` over the index the build bakes in (`starters-pkg/index.json`, emitted by
  `scripts/build-starters-pkg.mjs` from `examples/`) — the catalogue, release meta,
  contracts and manifests inline (≈ 30 KB), each starter's html + docs loaded on click
  through ONE `<script src="https://cdn.jsdelivr.net/npm/@snugprotocol/starters@<pinned>/<id>.js"
  integrity="sha384-…" crossorigin="anonymous">`, a page hook the wrapper registers into,
  and NAMED refusals (offline, timeout, bad payload, wrong version) the run view renders —
  never a dead control. Publishing the package is an owner act; the version pin lives in
  `examples/starters-package.json` and every version's wrapper hashes in
  `examples/starters-lock.json` (ADR-0073): `check-starters-pin` (root `check-host-kit`)
  reds when `examples/` drifts from the lock — re-stage before publication, bump the pin
  after — and `scripts/publish-starters.mjs` stages, dry-runs and publishes
  ([runbook](../runbooks/publish-starters.md)). A change to the copy-exactly hooks block is a
  WAVE: `scripts/sync-starter-hooks.mjs` splices `packages/sdk/embedded/snug-hooks.js` into
  every starter (between the babel script's opening line and the `// ====` rule above the
  RESPONSE SCHEMA banner, at the page's own indent), renumbers the two authored banners after
  the block's last section, and with `--release --date=YYYY-MM-DD` releases each page that
  changed — `version` + 1, the wave's changelog entry, the recomputed `appHash` (ADR-0045) —
  under a new pin (TASK-20261010-host-broker PR-6: twelve releases staged as `0.2.0`; the
  owner publishes it in the same sitting as the merge).
- **A host offers only what it can run** (`apps/playground/src/platform/availability.ts`,
  ADR-0072 §4 — every shell, not only the kit): one pure derivation. An app's NEEDS
  (`network`, `native-fetch` — the registry says its provider refuses browsers — `oauth`,
  `lan`, `helper`) come from a starter's `connection.json`, read synchronously at first
  paint through `StarterSource.requirement(folder)` (`starter/starterRequirement.ts`), or
  from an installed app's connection rows (`declared` and `approved` count, `revoked` does
  not), fetched with ONE `listConnections()`. A host's OFFERS are read from seats its
  platform already carries (`offersOf`: `connections` → network, `fetchImpl` → native-fetch,
  `lanFetch` + `lanPair` → lan, the three sidecar seats → helper, `connections` and
  `capabilities.oauthRedirect !== false` → oauth), never from `kind`; each shell's test
  feeds its REAL platform object through it. A blocked app is disabled on the shelf with its
  reason as visible text (`views/AvailabilityNote.tsx`) and on its run route, which replaces
  the app frame with the reason and keeps the header, so a blocked app can still be exported
  (a blocked starter offers no `install`). The web shelf keeps its `desktop` badge; the
  wizard's walls read the same offers, and a source lint keeps capability decisions off
  `kind !== 'desktop'`. The host passport (`views/HostPassport.tsx`) says the same table in
  words beside the chips on host platforms. Under the runner the `oauth` offer follows
  `/status`'s `oauthRedirect`, false when the process fell back from its fixed port.
- **Gates**: `scripts/check-host-kit.mjs` (a top-level DOM tokenizer that never scans
  script/style bodies; AC1's rules, the 16 MiB cap and a 3,400,000-byte ceiling (re-baselined by the owner, ADR-0082 §12), the stamp,
  exactly one file in `dist/`, two clean builds sha-compared) in root `test`, gate-local's
  workspace leg and ci.yml — its tokenizer now lives in `scripts/lib/page-blocks.mjs`, and
  the root chain also runs `page-blocks.test.mjs` and `snug-embed.test.mjs`;
  `apps/host/e2e/kit.spec.ts` on the BUILT page — served by a loopback static server
  (file-class since K2) and from `file://` — with every request aborted except jsDelivr `/npm/` and the
  intercepted starters package (gate-local's e2e leg; a missing dist is CANNOT RUN by name);
  `apps/host/e2e/artifact.spec.ts` — the hosted runtime FAKED on the built page
  (`window.claude.use` with recording `sample` / `artifact` / `downloads`), spliced pages
  served through `page.route`: no call on load, one call per move, the save round trip and
  the seed in a fresh browser — inside the September wrapper and inside the 0.2.67 skeleton
  cut from a real read-back — read-only after the first refusal, the wrapper export, the
  hand-in (install, update, idempotence), `artifact-static`, a page that meets only the
  September chat runtime booting with the demo brain and touching neither `complete` nor
  `storage`, and the C2 reach test (the app frame's `parent`/`top` are opaque);
  `kit-boot.spec.ts` (K2 — a loopback page with no runner asks `/status` once and boots
  `file`; `file://` asks nothing) and `kit-availability.spec.ts` (the blocked shelf, the run
  route, the host passport, the 375 px fit, screenshots in both themes at 1280 and 375).
  The local-host Playwright project (`local*.spec.ts`) runs the same built page served by
  the process's TEST build. The REAL runtimes are the owner's walk, journaled with the
  artifact URL; `scripts/runtime-probe.html` (`snug-chat-probe/3`, in the `check-host-kit`
  chain) is the maintained diagnostic that measured this one.

Steps 1–4 of the task landed the seams the kit needs in the packages and the playground,
all additive and all "absence = today's behavior": `kind:'host'`, `binding`, a pinned
**`brain`** honoured by the one brain derivation ahead of the webllm flag and the user
file (apps AND the builder), `sqlJsWasmBinary` (`packages/db` makes bytes win over the
locator at both `initSqlJs` sites), five optional surface flags read through `allows()`
plus `secretsUsable()` (hides the secrets export AND strips `snug_secrets` from an imported
file before adoption — C1), the runner's `host-ready` advertising `streaming` truthfully,
`starter/starterSource.ts` owning the five `examples/` globs, a storage disclosure in the
"your file" card under host, and a named reason on a failed app load.
