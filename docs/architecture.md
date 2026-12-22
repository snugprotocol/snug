# Snug — Architecture

> Status: **implemented (living-apps evolution + hub ops + hub polish + observability/caching + Dynamic Auth v2 + lean runtime turns & intent-routed data chat + desktop distribution/update channel, pre-launch)** — 2026-08-21 (TASK-20260821-hardening-polish added the shell update channel + `/download`, ADR-0047; **threat model is at v3.0** — TASK-20260821-launch-security-review re-attacked the whole surface pre-launch, fixed four defects incl. one C1 credential leak, and its §9 states what that pass did NOT check); prior baseline 2026-08-15 (post-08-11 merges, each with its own section or ADR: registry-authoritative auth + multi-option auth kind ADR-0020 · desktop shell ADR-0021 · desktop-aware auth/LAN providers ADR-0022/0023 · think-rail ADR-0024 · LAN verify-before-claim ADR-0025 · connection-relative addressing ADR-0026 · registry-pinned scopes + provider-reason auth banner + pinned-URL console links ADR-0028/0029), TASK-20260804-observability-caching (on TASK-20260804-hub-polish (on TASK-20260803-hub-ops (on living-apps, TASK-20260803-living-apps, on portable-hub, TASK-20260803-portable-hub). Hub ops added: long-run builds (48-iteration ceiling — there was never a timeout), 30-minute server lifetimes, a build step timeline, an in-memory LLM round-trip inspector (a SIBLING of the structural frame inspector, never an extension), cascade app delete with a terminal-delete tombstone, and the LLM-optional app doctrine (ADR-0011)). Hub polish added: a header identity menu with the Google avatar, the ember-niche brand mark, one merged "think" rail surface, round-trip observability in the build view AND the app-frame transport, explicit starter install (a starter is read-only until owned), build-thread continuity, and CAS conflicts that reach the divergence resolver instead of throwing. Observability/caching added: LIVE round-trip observation (calls and tools appear as they start, each timed), the wire model name, prompt caching on the stable tools+system prefix of BUILDER turns only (a per-TURN request flag — the app-frame envelopes are below the cacheable minimum and deliberately excluded) (ADR-0012), cache-hit reporting as a cached %, and a rotating status line replacing the duplicate step timeline. The inspector's memory bound moved from a per-field ingest cap to a total-bytes budget so expanded payloads can be shown whole.) Three-actor model: LLM providers · hub providers · the end user who owns ONE portable SQLite file. Apps are LIVING: LLM-designed native data schemas (ADR-0010), app-attached chat with compounding per-app wiki docs, factory-pinned versions. Wire protocol unchanged at v1; storage/hub behavior is internal-draft schema v6 (`docs/spec-drafts/SPEC.md` — Specification 1.1 since TASK-20261010-cross-app-access (ADR-0075, access between apps); 1.0 was promoted from the v0.3 release candidate, TASK-20260822-spec-10-final; `userdb-schema.ts` is the truth). Auth broker (hosted credential custody) is deliberately unbuilt — RFC at 1.6, GA at 2.0 (roadmap v2, owner decision 2026-08-05); hub LOGIN shipped separately in `apps/server`. **SimpleFIN token-claim + the Ledger starter + the open-url capability (2026-08-18, ADR-0038)**: see the section below. **Per-app model selection (2026-08-18, ADR-0036)**: each app may pin its own LLM model and every app-scoped call for it routes there; storage is a namespaced `snug_settings` key, so the wire protocol and userdb schema are both unchanged (see the section below).
>
> **TASK-20260811 (ADR-0018/0019) added two protocol-level USPs.** (1) **Lean runtime
> turns**: an installed app's own LLM turns are assembled from a compact, version-pinned
> **runtime contract** (`snug_app_versions.runtime_contract_json`, userdb v6) instead of
> the app-BUILDER system assembly that used to ride every move — measured ~1.26 KB/turn
> saved, which is what makes a small local brain a viable host. The contract is
> host-assigned at both call sites, copied forward on edits, restored from the TARGET
> version on revert, and DROPPED on import (including sync pulls) unless byte-identical to
> one the hub already holds. (2) **Intent-routed app data chat**: a message beside an
> installed app is classified first, and the intent picks both the context assembled and
> the tools offered — data questions run LLM-authored SQL on a throwaway copy of the app's
> own database (isolation is physical, not a name guard), and data CHANGES are proposed
> with verbatim SQL and row counts, executing only on the user's approval after a
> re-validation that halts on drift. Wire protocol still v1; storage is internal-draft v6.

## Components

```
┌────────────────────── hub client (static files — no backend REQUIRED) ───────────────────┐
│                                                                                          │
│  chat UI ──► AgentTransport seam ──┬─ byok:  in-page runAgentTurn ──► provider API       │
│      ▲                             ├─ local: in-page runAgentTurn ──► localhost LLM      │
│      │ envelopes (JSON, v1)        └─ subscription: /invoke SSE ──► hub's adapter        │
│  packages/runner ◄─┘   bridge: iframe postMessage ↔ transport (host page ONLY — C1/C2)   │
│      │ sandboxed iframe (allow-scripts, connect-src 'none', CDN allowlist)               │
│      ▼                                                                                   │
│  micro app (single-file HTML, authored by LLM via packages/knowledge)                    │
│      │ useSnugApp / usePersistedState / useAppDB / useConnectedFetch / useHostEvents /   │
│      │   useSnugSchedule / useSnugAccess   (packages/sdk: module + copy-exactly block)   │
│      │ net-request/net-response frames (AL-03, internal draft) ──► runner NetHandler ──► │
│      │   packages/auth connected-fetch executor (host-only fetch caller; injects creds,  │
│      │   scrubs responses; app iframe still has connect-src 'none' — C1/C2 intact)       │
│      ▼                                                                                   │
│  packages/db USER DB (ADR-0007/0010): ONE sql.js file/user — apps + versions (factory    │
│  pinned + 5 recent, revert/reset) + chats (bootstrap turn pinned) + per-app wiki docs +  │
│  schema registry + settings + secrets + per-app data as NATIVE app_<token>__* tables,    │
│  materialized into the app's own runtime DB at load (physical isolation preserved)       │
│      │  OPFS runtime copy (crash-safe A/B slots) · export/import (secrets stripped)      │
│      ▼                                                                                   │
│  packages/db sync (ADR-0009): SyncProvider → hub origin (/userdb CAS) | Dropbox | …      │
└──────────────────────────────────────────────────────────────────────────────────────────┘
   packages/protocol = envelope/frames (v1) + net-request/net-response (AL-03 internal
     draft, own size class, NOT in schemas/) + userdb-schema.ts (spec v0.2 storage
     surface; v6 internal draft — v5: snug_connections, snug_auth_specs dropped; v6: runtime_contract_json)
     + auth-schema.ts + connection-requirement.ts (internal)
   apps/server (OPTIONAL hub) = /invoke + artifact cache + Google OIDC + /userdb + static
   packages/auth (AL-02/AL-03, ADR-0014) = Dynamic Auth pure core + connected-fetch
     runtime, LOCAL-FIRST: browser-safe DI-pure OAuth service + CredentialStore over the
     user file's snug_secrets `auth:` keys — credentials live in the USER'S file, never a
     server vault; host ceiling always strict (C1, no knob). The connected-fetch executor
     is the ONLY host-side fetch caller; injection is always strict (audit bug 3 dead by
     construction). Wizard/UI shipped in AL-04 (`apps/playground/src/connections/`).
```

**The user file is named `.snug` and may be PROTECTED (2026-08-20, ADR-0042 + ADR-0043).**
`.snug` became canonical on every platform (it was already the desktop OS association and
half-shipped: web exported `.sqlite` and its import picker did not even list `.snug`).
Renaming is read-only — `user.sqlite`, its sync sidecar and the Dropbox path are all read
when the canonical name is absent and adopted forward on the next write, never renamed or
deleted, because the alternative is a fresh empty database opening silently over real data.
Encryption is OPT-IN whole-file AES-256-GCM in a `SNUGENC1` container at the ONE persistence
seam (`PersistenceBackend.load/save`), key-wrapped so the passphrase and a mandatory
≥128-bit Recovery Key are independent unlock paths and a passphrase change rewraps 48 bytes
instead of 64 MiB. A protected file opens as `locked` (never quarantined; damage still
reports `corrupt`, separated by a header checksum). Protection follows exports and
PERSONAL-origin sync; **hub origins keep receiving secrets-stripped plaintext**, so
`apps/server` and the `/userdb` contract are untouched. Threat-model R-3/A6 rewritten;
R-14 (losing both secrets loses the data) is a named, unmitigable residual.

Key invariants: the user DB is the single source of truth in EVERY mode (subscription
artifacts are fetched client-side and written into it — hub stores are transient
caches); LLM calls originate from the host page only; secrets never reach the hub
(stripped from sync pushes and default exports, VACUUMed).

## Who may propose a connection (the trust ladder — ADR-0016)

A connection is a credential grant, so the question "who is allowed to *ask* for one?"
is a protocol-level posture, not a UI detail. **An app may never propose a connection
at runtime** — there is no frame, no SDK call, and no announce field that can do it.
Exactly three proposers exist, and the review each one gets is fixed:

| Proposer | Channel | Review |
|---|---|---|
| the user | Settings / net-error CTA | manual entry |
| the builder LLM (already reviewed) | chat directive → `finalizeConnectionDeclaration` (post-turn, `connectionPipeline.ts`) | registry rung light · inference strong |
| the **install act** | starter's `examples/<folder>/connection.json` | **always strong** (field-by-field) |
| the **share act** (TASK-20260904, ADR-0063) | the `connections[]` of an app bundle another person shared | **always strong**; admitted on the `shared` channel (borrow ban, confusable guard, `userLayer` refusal) — never vouched |

The install-act rung (TASK-20260807-connection-reachability) exists because a chat-less
app — a starter, anything installed rather than built — otherwise had no reachable path
to a connection at all. Its declaration resolves only when TWO independent facts hold —
`install_source` maps to a bundled manifest, AND the installed HTML matches the bundled
starter's for **both** the newest pinned factory version and the version that actually
runs (ADR-0045: install pins v1 and each starter update pins the new release, so "the
factory" is the newest pin). Requiring the running version is the security property: the
iframe executes `current_version` and credential brokering keys on `appId`, so vouching
for bytes that never run would let an imported DB pair pristine code with an attacker's.
A mismatch withdraws the declaration with only a console warning today (the Settings
surface for it is still queued in next-steps).

The declaration rides in its own immutable wizard-session field, so it forces the strong
review unconditionally — no mid-session action (notably "infer from docs") can downgrade
it to the light path. **Every write still goes through an explicit user approval in the
wizard; connection rows are staged via `stagePendingRequirement` and written only on wizard
approval (`putAuthSpec` and `snug_auth_specs` died at userdb v5).** Manifests are trusted
only because they are first-party, in-repo, PR-reviewed content gated by the `examples`
validate suite. **Before any UNTRUSTED declaration channel can exist** (an app-import
flow above all), a `providerName` charset/confusable guard and a registry-borrow ban were
named hard prerequisites — both LANDED with TASK-20260812 (guard in
`packages/protocol/src/connection-requirement.ts`, borrow ban in
`packages/auth/src/requirement-admission.ts`).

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
  ([runbook](runbooks/publish-starters.md)). A change to the copy-exactly hooks block is a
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

## The local host process — Binding B (TASK-20260907-binding-b-plugin-host, ADR-0068)

`apps/host-mcp` builds **one `dist/snug-mcp.mjs`** that the agent's host (Claude Code — in
a terminal or Claude Desktop's Code tab — and Cowork) spawns over stdio when the `snug`
plugin is installed. It is Snug Desktop's
native side written in Node and reached over `127.0.0.1` — nothing more ambitious than that.
It has three jobs.

- **Serve the kit.** The ONE page (ADR-0072 §1 withdrew the second build ADR-0068 had): the
  plugin ships `snug-host.html` once, as the skill's asset
  (`skills/snug/assets/snug-host.html`), with its sha256 beside it (`<page>.sha256`, written
  by `scripts/build-plugin.mjs`). `src/page.ts` is the one locator — the plugin layout, the
  repo layout (`apps/host/dist/`), then a sibling of the bundle — and the process reads the
  page ONCE at boot and serves only bytes that match the pin; a mismatch is the
  `page-damaged` refusal, and that process takes no lock and binds nothing (D8: it catches a
  partial copy or a stale mix, not a same-user writer). What makes the page the runner's is
  the kit's runtime boot, not the build: there it composes `connections` on and `fetchImpl`.
- **Be the network side of the executor.** The page's `connected-fetch.ts` stays THE seat that
  reads a credential and calls fetch, with all ten gates. What crosses to the process is the
  platform's raw `fetchImpl` (`/fetch`), the user file (`/userdb/*`, `createFileBackend` over
  an HTTP `FileBackendFs`), and the OAuth callback route the wizard's WEB path already uses.
  `src/fetch-proxy.ts` re-runs the executor's own gates on the far side of a socket anything
  local can open: https-only, the IMPORTED `isForbiddenNetHost`, a 3xx returned as data,
  `Set-Cookie` dropped, the 1 MiB cap enforced while reading, and a 75 s clock — strictly
  above the executor's 60 s, so the executor's own self-naming timeout is what the user
  reads. It is **transit-only, not value-blind**: it handles injected values because
  forwarding them is the job, and never logs, persists, echoes or retains them.
- **Expose four control-plane tools.** `snug_status`, `snug_open`, `snug_hand_in`,
  `snug_list_apps`, frozen by an allowlist test. There is no data-plane tool, as a rule: an
  agent that could fetch with the user's credentials would be a network principal, which C1
  forbids. The bearer appears in no tool result — `snug_open` makes the process open the
  browser, and the CLI fallback prints the URL into the user's own terminal. `snug_hand_in`
  answers with what the page reported (`installed`, `updated` to vN, `current`, `offered`,
  `refused: <reason>`) or, past a 5 s bound, `sent … — not confirmed`; `snug_list_apps`
  still answers an empty list with a note (the page owns the database).

**Inbound trust.** `Host` must equal the served `127.0.0.1:<port>`. Measured: after a DNS
rebind an attacker's page is same-origin to the browser and sends no `Origin` and no
`Sec-Fetch-Site`, so `Host` is the only header naming it. `Sec-Fetch-Site` must be the
literal `same-origin` — a different loopback PORT reads as `same-site`. Every route but the
documents (`/`, and `/oauth/callback`, which a provider's redirect reaches with no bearer)
requires the bearer header, which forces a CORS preflight that is answered without CORS
headers.

**One process, one file — lead, attach, succession (TASK-20261003 R1).**
`~/Snug/host/lock.json` is created exclusively before anything binds — written whole to a temp
file and linked into place, so an existing lock fails the link and no reader sees it half-written —
and records the port,
the pid, the bearer's SHA-256 and the control socket. `acquireLock` (`src/lock.ts`) asks the
recorded control socket FIRST: an answer carrying the lock's token hash is the owner, and the
newcomer ATTACHES without reading any process table; silence and a dead pid is taken over
(replacing a record is one step under the `lock.takeover` mutex); silence and a LIVE pid is
the one place identity is read (`src/identity.ts`: `/bin/ps -ww -o command=`, or
`/proc/<pid>/cmdline`; the script argv token must be a file named on `BUNDLE_BASENAMES` —
`snug-mcp.mjs`, `snug-mcp.test.mjs`, `snug-local-host.mjs` — never a substring match). A
stranger is refused and never signalled; a wedged runner of ours is signalled only after
three socket probes over 5 s fail AND its recorded port is silent, then waited for (≤ 5 s)
before its lock is taken; only the canonical `<home>/host/ctl.sock` is ever unlinked. Two
agent windows are one Snug: an attached session holds ONE persistent `attach` connection,
and the primary exits, after a 3 s grace, only when its own session is gone AND no attached
session remains — re-decided on every change; transient ops (a status poll, a forwarded
hand-in) neither hold it nor reset the grace. **Succession:** an attached session whose
primary went re-runs the start on its agent's next tool call, becomes the primary, and its
`snug_status` carries a note to call `snug_open` again (a new runner is a new bearer). If
Snug Desktop holds the file the page **refuses to open** and names the holder rather than
running read-only, because both of `packages/db`'s save paths swallow a failed write.

**Handshake first; the refusal table.** No failure after Node is found precedes the MCP
handshake. A runner that can neither lead nor attach answers `initialize` and `tools/list`;
`snug_status` returns `{ running: false, refusal: { code, message, remedy } }` and every
other tool returns that sentence as an error; each tool call re-runs the start (at most once
a second), so a cause the user fixed clears without restarting the agent — except no home
and a damaged page, which cannot change inside a running process. The rows
(`src/refusals.ts`): `home-unresolved`, `home-unwritable`, `lock-held-by-stranger`,
`lock-contended`, `older-build`, `socket-path-too-long`, `socket-in-use`, `listen-failed`,
`page-damaged`. No Node at all is the launcher's sentence, not the process's. One
`startProcess({ hooks })` (`src/process.ts`) composes the release entry (`src/main.ts`: the
real home, browser and brains) and the test entry (`src/main.test-hooks.ts`), whose hooks
all share the `SNUG_MCP_TEST_` prefix `check-host-mcp` sweeps out of the release bundle.

**The control socket and `snug status | open | stop`.** A `0600` unix socket for attached
sessions and the human CLI (`src/control-socket.ts`), ops `hello`, `status`, `open`,
`launch-url`, `call`, `attach`, `stop`: every known op answers
an ack written by the socket after the handler — `{ ok: true, op }`, or `{ ok: false, op, error }` when the handler refuses (e.g. `stop` with a page open), an unknown one `{ error: 'unknown op' }`, and a `hello` without a
`build` is an older build — the `older-build` row, never a false success. `call` runs the
PRIMARY's own `callTool` (a forwarded bundle is re-validated there), so an attached session
and the primary cannot drift. `open` makes the primary open the browser (`src/opener.ts`:
`/usr/bin/open` on macOS, `/usr/bin/xdg-open` on Linux — absolute paths; the child's
environment an allowlist (`openerEnvFor`, from `machineEnvironment()` via `main.ts`); an
`error` listener for the child's whole life) and answers
`{ port }`; `launch-url` is the ONE op that answers the bearer, used only by the human CLI
(`src/cli.ts`), which prints it only when stdout is a terminal. `snug status` reports the
version, the build (`src/build.ts`: the first seven hex digits of the sha256 of the running
bundle, hashed as it loads), pid, platform, home, sessions, pages and brains. `snug stop`
refuses while a page is open unless `--force`, then reaps every brain child, emits
`shutdown`, drains in-flight `/userdb` writes (≤ 2 s), closes the control socket, releases
the lock and closes the listener — the process exits regardless at 5 s (`EXIT_DEADLINE_MS`); against an older build it sends SIGTERM only when the socket's hash matches the
lock AND the lock's pid has our command line. An unknown verb prints usage and exits 2. A
page whose runner went (`shutdown`, an event stream lost past 4 s, a refused `/userdb`
write) says "the runner stopped" and takes no further edits (K7).

Threat surface: `docs/security/threat-model-delta-local-host-process.md`; the brains, the one
page, the runner's lifecycle and the chat runtime: `docs/security/threat-model-delta-brains-and-chat.md`.

### Bindings and brains are two axes (TASK-20260913-binding-b-marketplace-plugin, ADR-0069)

A **binding** is where the body runs and how the host reaches it: **A** the kit as an
artifact page, **B** the kit served on loopback by the plugin-spawned local host process,
**C** a widget. A **brain** is what answers the apps' thinks: the viewer-billed `sample` (A
only — a chat-created artifact is the same hosted runtime; September's
`window.claude.complete` is gone), **the user's own agent CLI as a child process** (B —
through the brain registry below: `claude`, and `codex`, built and unverified; Hermes /
OpenClaw / Ollama are deferred), or the demo brain. MCP is B's spawn-and-control channel and
nothing else — never the brain (sampling is unsupported) and never the network path (the
page's executor calls the process over loopback). The process and its artefacts are being
renamed `local-host` in a follow-up PR so no name says "mcp" for a thing whose identity is
not MCP.

**Which runner a surface gets (ADR-0072 §7, as amended by TASK-20261003 C5/D6).** The skill
(`packages/knowledge/prompts/skills/snug/SKILL.md`) routes by surface: Claude Code in a
terminal or in Claude Desktop's Code tab, and the Cowork tab, run the local runner (B); a
surface that loads the plugin but shows no Snug tools is told "Snug needs Node.js 20 or
newer"; claude.ai chat and the Desktop chat tab take the ARTIFACT runner (A) — publish the
skill's own `assets/snug-host.html` with `{ sample, artifact, downloads }`, hand apps in with
`scripts/snug-embed.mjs` and a republish — because a chat-created artifact is the same
artifact system (measured 2026-10-03: the same stored skeleton, the same capabilities). No
separate chat delivery is built. Not yet walked: the Cowork tab, and whether chat-Claude can
reach and publish the skill's asset file.

**The child-CLI brain pre-warms its children; every child serves exactly one request.**
Measured 2026-09-13 on CLI 2.1.270: a cold `claude -p` costs ~3.5 s of process overhead on
top of the model's time; a `--input-format stream-json` child left idle for five seconds
answers its first message in 1.7 s wall — the CLI does its start-up before any input, at
~257 MB of idle memory. So `apps/host-mcp/src/brains/claude-child.ts` keeps a `ChildPool`
keyed by the sha256 of the system prompt, the model and the level (ADR-0070; an app's
runtime contract rides as the **system** prompt on this binding, so its key is stable across
thinks): a request takes the pre-warmed virgin child
for its key or spawns one, sends its whole rendered conversation as ONE stream-json user
message, and the child is reaped when the request ends while a replacement is pre-warmed.
No transcript is ever reused — on this binding the builder's system prompt carries the app's
html and changes every build, so "continue the conversation" would never fire (the plan
review's finding). Bounds: two pre-warmed keys (LRU), a five-minute idle TTL, a reap on
stop / parent death / abort / error, a cold-start bound to the first delta then an idle
bound between deltas. The shim `stream()`s each `text_delta` as its own SSE frame (one
`JSON.stringify` per frame, so a delta cannot forge a boundary); the chat route writes the
first chunk with the 200 and each later one as it arrives, answers a failure before any
delta with a 502 and ends a failure after one with no finish (the adapter reads that as a
dropped stream, never a complete answer). The `claude` driver's probe (`probeBrain()` in
`src/brains/claude.ts`, a real one-word think on the brain's own wire) names five states —
`ready | logged-out | outdated | absent | unknown` — and every agent CLI is found by
`src/brain-resolve.ts` from `install-roots.json` (PATH, then the installers' directories),
because a process a desktop host spawns has **no user PATH** (measured: empty on the
owner's Mac). The plugin's `.mcp.json` runs `/bin/sh scripts/snug`, a launcher generated
from the same list that finds a Node ≥ 20 the same way. The skill (`skills/snug/`) is built
from its prompt-store source by `scripts/lib/skill-build.mjs` into the gitignored plugin
tree, which `check-host-mcp` builds and validates on every run — and, since TASK-20261003,
STARTS under an isolation contract (a positive leg and a no-home leg, a second process
attaching), serves a copy with one page byte changed to prove the pin, writes
`dist/plugin/snug.zip` (`scripts/lib/zip.mjs`, byte-reproducible, re-read and CRC-checked —
the archive Claude's "Upload plugin" takes), holds the directory's install-blocking rules,
and prints the bundle's size against the 256 KiB reviewer-hold line.
`scripts/walk-desktop-host.mjs` is the opt-in desktop-host walk (never in a gate — it spends
the user's subscription): the shipped launcher under a GUI-shaped environment and a temp
`SNUG_HOME`, one Chess move on the real brain, then a leg with every brain hidden.

**The brain registry — one contract, two drivers (TASK-20261003, ADR-0071).** A brain is a
`BrainDriver` (`src/brains/brain.ts`: `id`, `name`, `via`, `verified`, `streaming`,
`maxPromptBytes?`, `probe()`, `catalog()` in the brain's own vocabulary,
`acceptsModel`/`acceptsEffort`, `create()` → the `Brain` the chat route streams from). The
registry (`src/brains/registry.ts`) is a REQUIRED, injected dependency of the runner: the
release entry passes `machineDrivers` — the one whole-environment read; the child
environment is built once by allowlist (`CHILD_ENV_ALLOWLIST`, this Node's directory
prepended to PATH) and handed to every driver — and the test entry passes fake drivers from
`SNUG_MCP_TEST_BRAINS`; nothing defaults to the real machine. Probes are LAZY: the first page
contact starts a round and waits at most 250 ms for a fast verdict; later rounds come when
the page asks (`POST /brain/recheck`, at most one per 30 s floor, an ask inside it owed
once); every round reaches the page as a `status` event. Selection never changes vendor
without a user act: `auto` is the default brain (`claude`) when it is ready and verified,
else NONE; a pin is that one brain while it is ready, else NONE; NONE answers `503
no-brain`. The page mirrors the rule and sends nothing while no brain resolves — its demo
brain answers, with the remedy shown — and a think the runner could not place is a named
error that makes the page look again (D4: never a 502, never a mid-turn substitution).
`/status` and the `status` event carry `brains[]` (state, detail, verified, streaming, each
model with its own levels, `maxPromptBytes`) and `active`; the chat body adds `brain` and
per-brain `prefs` (a top-level `model`/`effort` is the `claude` entry's legacy form); only
the resolved brain's entry is applied, validated by its own driver, and `x-snug-brain` names
the brain that answered. Both drivers report the argv limit as `maxPromptBytes` (120,000 B on
Linux, 900,000 B elsewhere; `E2BIG` is a named refusal). **`claude`** (`brains/claude.ts`,
`claude-child.ts`, `claude-catalog.ts`) is behaviour-identical to the shim above, `verified`
and streaming. **`codex`** (`brains/codex.ts`, `codex-events.ts`) is one child per think,
answering whole: the posture argv (every tool-shaped feature disabled, web search off, user
config and rules ignored, project docs off, `--sandbox read-only`, `--ephemeral`, a neutral
directory, and Snug's OWN `CODEX_HOME` — `<Snug home>/host/codex-home`, logged in once with
`CODEX_HOME=… codex login` — because Codex loads the global `AGENTS.md` of its home into every
think and the owner's B7 walk, 2026-10-05, found theirs in every answer), the system prompt as ONE TOML-escaped `-c developer_instructions=`, the
conversation on stdin; readiness from `codex login status` (ready only on the ChatGPT login),
the catalogue from `codex debug models --bundled`; an ALLOWLIST tripwire — `agent_message` is
the answer, `reasoning` is dropped, any other item kills the detached child's process group
and fails the think; failures reach the page only as fixed sentences; at most four live
children. It is `verified: false` — `CODEX_VERIFIED_VERSIONS` stays empty until a logged-in
walk is journaled — so it answers only when pinned and is labelled experimental. Ollama,
Hermes and OpenClaw are deferred; ADR-0071 §2 records the rule they must meet. On the
page, `apps/host/src/local/compose-local.ts` derives `platform.brain` (a live getter: the
host arm while the choice resolves to a ready brain, the demo arm otherwise;
`brainRevision` tells the UI to re-read) and the `brainSwitch` seat the chip renders as a
switcher (`apps/playground/src/views/BrainChip.tsx`): every brain with its state and
remedy, `auto` first, the chosen brain's model and level from ITS catalogue, and what
ANSWERED. The choice is per machine and per brain
(`apps/host/src/brains/brainChoiceStore.ts`, `localStorage`, `{ v: 2, … }` migrated from
the single-brain shape) and never enters the user file.

## Desktop shell (TASK-20260812-desktop-hub-scaffold, ADR-0021)

`apps/desktop` wraps the SAME playground source (vite alias, `HashRouter`, desktop entry)
in a Tauri 2 shell — BYOK, local AND the user's own ChatGPT plan (Sign in with ChatGPT,
ADR-0078 — the third brain mode; see *The ChatGPT plan* below), no subscription surface. The playground gained ONE
seam: `src/platform/platform.ts` (`SnugPlatform`, set-once before boot; web default =
prior behavior byte-for-byte). Desktop supplies: native fetch (`tauri-plugin-http`,
CORS-free) through the connected-fetch `fetchImpl` seam AND the LLM adapters; a `'file'`
`PersistenceBackend` persisting `~/Snug/user.snug` via atomic Rust commands (userdb +
sync sidecar share it); loopback OAuth (`RedirectUriProvider`/`CallbackSink` seams,
`tauri-plugin-oauth`, fixed port 41420 for exact-match providers, system browser only per
RFC 8252); Ollama autodetect; `.snug` file association through a single-use Rust
allowlist → confirm dialog → `importUserFile` (F15 arms). Registry entries carry
human-authored `desktopRedirectPosture` + `browserCallable` seats, plus web-surface
`webRedirectPosture: 'origin-callback'` + `webRegistration` (ADR-0049; gmail first) that
the wizard's register screen resolves at render time on the web runtime (registry-level
data, NOT requirement seats — no protocol change); unsupported postures refuse at wizard
entry, and `pkce:false` + loopback is structurally refused (auth-code injection). The connected-
fetch executor gained a desktop-only `transportPolicy` admitting `http` to user-approved
RFC-1918 IPv4 literals (Hue-class LAN; browser profile unchanged). C2's in-shell proof =
the 14 browser CSP checks + IPC-unreachability-from-iframe checks + one wizard e2e
journey, run by the shell-gate harness (`pnpm --filter desktop gate`): macOS GREEN
2026-08-12; Windows RAN 2026-08-13 and FAILED deliberately — wry's WebView2 backend
ignores `for_main_frame_only`, so `__TAURI_INTERNALS__` reaches app iframes: ADR-0021 D8
trigger MET. **Resolved 2026-08-20 — the shell ships macOS-only through alpha, beta and
1.0 (ADR-0021 D8 addendum); Windows desktop is reconsidered post-1.0. The Windows leg
stays RED by design for that whole run and must not be softened.** Since 2026-08-20 the
BUILD states it too: `bundle.targets` is `["app","dmg"]` and `icon.ico` is gone, pinned by
`apps/desktop/src/__tests__/bundleTargets.test.ts` (config + tree + icon generator). Note
the exact strength — the shipped config *requests* macOS targets only; an explicit
`--bundles nsis` still overrides it, so this is not a build-level refusal (threat-model
R-5b carries the wording).
Threat surface: `docs/security/threat-model-delta-desktop-shell.md`.

### Distribution and the shell update channel (TASK-20260821, ADR-0047)

The shell is downloaded from the web hub (`/download`) and **updates itself in place,
by offer** — the first supply-chain surface in the product, and the first time anything
Snug ships can replace Snug. Hosting is GitHub Releases; the artifacts are a DMG for
humans plus `.app.tar.gz`+`.sig` for the updater, all static (ADR-0013-compatible).

**One endpoint, one home.** `apps/playground/src/desktop/releaseChannel.ts` owns the
URLs and the desktop config is BYTE-COMPARED against it — `tauri.conf.json` cannot
import TS, so the compare *is* the single-homing. The dependency direction stays
desktop→playground (the `@playground` alias); the playground never imports from
`apps/desktop`.

**The trust split is the design constraint.** minisign covers the downloaded ARTIFACT;
`latest.json`'s version, date, notes and URL are TLS-trusted only. A compromised
publishing account therefore cannot install a binary but CAN author the update prompt —
so fetched notes render as plain text with no linkification, the version is
syntax-validated, and the UX offers no button pointing outside the flow (threat-model
R-28).

**Offered, never automatic** (ADR-0045's doctrine, inherited): a toggleable launch
check that is quiet on failure (this mattered pre-flip, when the private repo 404s for everyone; the repos went public 2026-08-26, so silence
is the designed state, and the Settings button is where a failure gets NAMED), a
non-blocking header chip, and a Tesla-style notes sheet. **`relaunch()` reaps the
sidecar first** — `AppHandle::restart()` skips `RunEvent::Exit` on the main thread, so
the shell's exit-time reap cannot be assumed and an orphaned helper would wedge the
linked-device session. C2 gains three per-command keyless-refusal gate rows plus a
positive twin: capabilities are per-WINDOW, so placement proves nothing about iframes.

Threat surface: `docs/security/threat-model-delta-desktop-update-channel.md`.

### Desktop-aware dynamic auth (TASK-20260812-desktop-auth-awareness, ADR-0022 + ADR-0023)

The shell shipped those transports; the auth intelligence layer did not know it. Four
additions close that, and all four are additive to C1 — the registry stays the only
reviewed authority for where a credential goes, and the frozen per-connection ceiling
stays the wall.

**Platform truth reaches the model.** `HostSystemPromptOptions` gained a `platform`
(`'web' | 'desktop'`) seat; on desktop the assembly appends KB layer `95-platform-desktop`
LAST, and the recovery inferrer's **user** slot (system slot stays static by design)
carries platform facts. Web assemblies are byte-identical without it, so there is no web
variant to keep in sync. Admission and persistence stay platform-BLIND — user files roam
between web and desktop, so platform-conditional behavior lives only in prompts, wizard
and executor; a desktop-minted LAN row opened on web is *disclosed* as desktop-only,
never refused.

**The registry pins where credentials go.** Entries (and auth options) carry optional
`request` (`headerTemplate` + the new `queryTemplate`) and `testRequest` seats, emitted by
the one `requirementFromRegistryEntry` emitter and substituted on every channel's borrow
hit by `applyRegistryValues` — with refusal and substitution driven by the SAME
matched-option handle. The template grammar gained a fifth helper and second signing
family, `{{cdp_jwt(api_key, ed25519_private_key)}}`: a host-side EdDSA mint
(`ed25519-key.ts` canonicalizes every CDP secret shape — PKCS#8 PEM, base64 64-byte
seed‖pubkey, bare seed — to the seed and re-wraps it in the fixed PKCS#8 prefix
WebCrypto requires; ES256 was v1, dropped by ADR-0030 when Coinbase's portal moved to
Ed25519-by-default) whose `uri` claim binds the
signature to the live outbound request, `exp` at +120 s. `queryTemplate` renders into the
URL **after** every gate, suppresses the kind default so a query credential is never also
a header, and joins an enumerated scrub site list. Rows are admitted once and never re-read
the registry, so the wizard's open path runs `migrateConnectionRegistryDrift` — seat drift
re-substitutes and re-persists without re-crediting; field-set drift routes to
re-credential.

**Silent auth failures surface.** A credentialed 401/403 still reaches the app unchanged
(`ok:true`, status as-is — the app contract is not broken to gain visibility), and a
host-only `onAuthShapedFailure` observer fires on the FINAL delivered result. Since
TASK-20260819 the DIAGNOSIS lives in the wizard's derived attention gate (Step 0) and the
run surface carries only `AuthRepairChip` in the app header: the chip hands the failure off
to the wizard session on a real open (never on a refused one), and a staged re-approval
diff OUTRANKS the gate — the diff is the cure for the failure it would otherwise explain.

**LAN-class providers.** `connectionRequirementSchema` gained an optional `lanHost` seat
with `declaredApiHosts` **required-XOR-`lanHost`**: a device whose address the user's
router assigns is pinnable by nobody, so the wizard COLLECTS it (RFC-1918 IPv4 literal
only) and it freezes into the ceiling like any other host. The binding order is collect →
approve → freeze → pair, because a pre-collection row derives an EMPTY ceiling that refuses
everything. Pairing and pinned traffic ride ONE Rust command, `lan_fetch`
(`src-tauri/src/lanfetch.rs`), in two explicit modes: `pair` captures the leaf certificate's
fingerprint+CN **inside** a rustls verifier (reqwest never exposes the peer cert to
callers) and `pinned` refuses any other leaf. Host class, `Policy::none()`, the 1 MiB cap
and a fresh client per call are all enforced in Rust before a socket opens. The pin lives
in the connection's `auth:<appId>:<slot>:_connection` KV (ADR-0014 custody, not a db
column). The platform seam gained TWO seats, and their asymmetry is the guard:
`connectedFetchDepsFor` threads `lanFetch` alone, so a request-time path to
accept-and-capture does not exist. Threat surface:
`docs/security/threat-model-delta-desktop-auth.md`.

### The ChatGPT plan — the desktop's third brain mode (TASK-20261023-siwc-chatgpt-plan, ADR-0078)

Beside a key (BYOK) and a local model, the desktop runs apps on **the user's own ChatGPT
plan** through OpenAI's *Sign in with ChatGPT* (its open-source / locally-run track: a
public PKCE client registered dynamically on first sign-in, no secret, no partner key).
`PlaygroundMode` gains `'chatgpt'`; `availableModes()` offers it only where the platform
carries the custody seat (`SnugPlatform.chatgptPlan` — static on the desktop, absent on
web and in the host kit), and a roaming file that asks for it elsewhere is coerced with the
divergence note (`coercedFromModeStore` picks the copy), the stored row untouched.

**One derivation, every seat.** The mode rides the one routing derivation and each of its
copies: `adapterKindFor` (`agent/adapter.ts`) answers `'chatgpt'` after the host/webllm arms
and BEFORE any provider or key check; `resolveActiveBrainFrom`, `appBrainKind`
(`schedule/editorModel.ts`), `readerBrainRoute`/`chatDoorOpen` (`access/egress.ts` — a real
brain with the data lane, its egress line the data-use sentence), `decideWire`
(`agent/inferrerAdapter.ts`), the scheduled gate and `appAgent.configFrom` do the same, and
none reads a `byok:` key (a behavioural matrix with a live key spy pins it,
`chatgptRouting.test.ts`). `createTurnAdapter`'s chatgpt arm builds
`openaiResponsesAdapter` (`packages/adapters/src/openai-responses.ts` + `responses-wire.ts`)
behind `runAgentTurn` over a `BearerSource` (`get` / `refresh(stale)` / `redact`) — never a
key, never a `TurnAdapterConfig` field. A signed-out, ungranted or limited plan is a NAMED
result (`CHATGPT_SIGN_IN_NEEDED`, `CHATGPT_PLAN_NOT_GRANTED`, `CHATGPT_USAGE_LIMIT`,
`CHATGPT_USAGE_UNAVAILABLE`, one sentence each), never a reroute to a key, a local model or
the demo brain — unlike BYOK's keyless → demo fall-through, because the user chose this
brain as the mode. The chip reads *ChatGPT plan*; its popover and Settings say *Using
ChatGPT plan* with **Manage usage**; the usage-limit message's primary action is Manage
usage wherever it renders (`ui/UsageLimitMessage.tsx`).

**The keeper and its custody.** The session is a rotating, per-host credential, so it lives
BESIDE the user file, not in `snug_secrets` (a scoped ADR-0014 exception — portability is
its defect): `~/Snug/.chatgpt-plan/session.json`, `0600` in a `0700` dot-directory that
`userfile.rs`'s `valid_name` cannot name, written by three Rust commands
(`src-tauri/src/chatgpt_session.rs` — `chatgpt_session_read | write | clear`, temp
`create_new` → rename → dir fsync, ≤ 64 KiB opaque bytes, no serde, nothing logged). The
protocol runs in the page: `packages/auth/src/chatgpt-plan.ts` (`createChatgptPlanSession`
— PKCE + signed state, dynamic registration persisted only after the exchange and `aud`
agree, RS256 ID-token checks in `jwks.ts`, ONE serial mutation queue with a session epoch,
single-flight refresh persisted before re-verification, best-effort revocation, the model
list from `/v1/models` in OpenAI's own words). It holds no token between uses — every use
reads the file inside the queue (its types and total file parser live in
`chatgpt-plan-types.ts`, its wire constants and pure helpers in `chatgpt-plan-wire.ts`). The page has ONE keeper (`apps/playground/src/state/chatgptPlan.ts`,
built at boot from the seat; `'unknown'` means WAIT — bounded: every chain awaits
`chatgptPlanReadyBounded()`, 3 s at most, and a failed first read settles the keeper as
signed out, so no session-file failure can stall the desktop), and the desktop's close-requested
flush awaits `chatgptPlanFlush()` — the keeper's `flush()` (an in-flight refresh between its
POST and its write, a sign-in's persist) and the seat's `flush?()` (the shell's own IPC) —
inside its 2 s budget. Every post-POST persist and every clear compare-and-swaps on the
refresh token the POST spent, so a re-consent landing mid-refresh, or a second shell on the
same file, is never overwritten or wiped; a 401 that survives refresh-and-retry reaches the
keeper (`BearerSource.invalidate?` → `reportRejected`), which clears the tokens and keeps the
registration. The sign-in has its OWN loopback transport (`apps/desktop/src/chatgpt-plan.ts`,
redirect `http://127.0.0.1:<port>/auth/callback`) over a port-filtered listener
(`apps/desktop/src/oauth.ts`), so it never consumes a connection wizard's callback; its
`?error=` callbacks end the flow because it passes an `onError` handler.

**Models and pins.** Models and thinking levels come from the account
(`visibility:'list'` entries, server order, `supported_reasoning_levels`), never a
hardcoded catalogue; the defaults are settings rows `providerModel:chatgpt` and
`providerEffort:chatgpt` (a person's preference travels with the file; the list and the
credential stay per machine). Per-app pins are scoped to the mode family that made them
(`pinFamilyApplies`, `state/appModel.ts`): a chatgpt pin (`appProvider:<appId> =
'chatgpt'`) routes only in chatgpt mode, a provider pin only in byok, a provider-less pin
(today's local shape, and every BYOK pin from before ADR-0046) in byok and local; a pin
from another family is shown as "pinned for <mode> — not used here", never routed. The
model choice has one home (`chatgptModelView` in `state/chatgptPlan.ts`, rendered by
`ui/ChatgptModelOptions.tsx` in every select), and a level is sent only when the resolved
model offers it.

**The scheduler.** A signed-in, granted plan is a real brain for *Ask [app]'s AI* steps
(the owner's call): every unattended path (the hidden frame and a delegated run
included — ADR-0083) runs on the resolved model's DEFAULT level; a
live `CHATGPT_USAGE_LIMIT` refuses the step by name and is not retried; `…_UNAVAILABLE`
gets one bounded retry — one policy for the tool-free and agent paths
(`schedule/chatgptOutcome.ts`), and a keeper refusal that never left the page is not charged
as an AI call; a signed-out or ungranted plan refuses by name; a *remembered*
limit never refuses at the gate (the live result decides); and every `initScheduler()`
chain awaits `chatgptPlanReadyBounded()` so a launch catch-up never reads a loading session as
signed out. A step's limit message keys on the single-homed sentence — `StepResult` has no
`code` (C3). The remembered limit is a page-side overlay (`chatgptLimitStore`, set by
`withChatgptLimitObserver` on the chatgpt arm from a turn's `CHATGPT_USAGE_LIMIT` /
`…_UNAVAILABLE`, cleared by the next ok result) that the chip's *limit reached* and the
Settings card read; **Manage usage** is one component (`ui/ManageUsageLink.tsx`), primary
while a limit stands. In the host kit the plan's modules are kit-dead stubs (below). Threat
surface: `docs/security/threat-model-delta-chatgpt-plan.md` (R-124 … R-134).

## Linked-device helpers and the host live pump (ADR-0032 / ADR-0034)

Some providers authenticate a DEVICE, not a request. Personal WhatsApp links a companion
device by QR scan and then keeps a live session that neither the sandboxed iframe (C2) nor
the request/response connected-fetch executor can host. That session lives in a local helper
process — `apps/whatsapp-sidecar` (Node + Baileys) — which is a **capability, not a host**:
it listens on a unix socket (`~/Snug/whatsapp-sidecar.sock`, 0600) that only the Rust side
can name, and is reached by purpose-built commands (`sidecar_ctl`, `sidecar_fetch`, and the
wizard-only `sidecar_wizard_fetch`), never by widening the frozen connection ceiling. The
helper is LLM-free by construction: every analysis or compose turn runs in the governed host.

**Reads flow app → bridge → executor → Rust → socket.** The app addresses
`snug-connection://<slot>/<path>`; the executor resolves the symbolic host
(`whatsapp.sidecar.localhost` — RFC 6761 reserved, never dialled) to the sidecar transport,
injects the minted helper token, and applies the same gates as any other connected request.
The app holds no token, no address, and no socket path.

**Live updates are a HOST PUMP forwarding invalidations** (ADR-0034). While RunView has an
app mounted whose connection is approved with the symbolic host in its frozen ceiling,
`state/sidecarLive.ts` long-polls the helper's `GET /events` **through that same executor
assembly** and forwards lean hints (`{seq, jid, kind, ts}`) into the frame via
`RunnerHost.notifyEvent('connection-event', …)`. Two verified facts force the hint shape and
are worth restating because they generalize to any future push channel: `hostEvent` frames
ride the ordinary `MAX_FRAME_BYTES` (256 KB) class and the runner's `post()` drops an
oversized frame **silently**, so content-bearing batches could vanish undetectably; and
`hostEvent` frames carry no `instanceId`, so a hand-rolled app listener cannot distinguish a
stale sender. With hints, the frame cannot outgrow its class and a stale event costs at most
one redundant *governed* refetch — it can never inject state. The pump is epoch-tokened
against StrictMode's double-mount, and no new iframe capability exists: the app still cannot
open a connection, only hear a doorbell on the channel that already existed.

**Honesty seats travel with the data.** History sync is PUSHED in chunks and its completion
is sometimes only INFERRED (`explicit:false`), and a scan that started an identity but never
completed pairing is WEDGED — indistinguishable from a slow first sync unless it is named.
Both ride `WaHistoryState` on every read, `needsRelink` included, and `GET /chats` carries
that state too because an empty list is precisely where the ambiguity bites.

**The wedge predicate reads session MATERIAL, never `creds.registered`** (TASK-20260818).
That flag is set by a single site in Baileys — the phone-number-code pairing flow — so a
QR-paired session, which is the only kind this helper creates, keeps it `false` permanently.
Reading it as "broken" fired on every healthy session, and because the remedy it triggers is
destructive (re-pairing clears the auth store) it deleted working sessions in a loop. The
predicate now asks what a session needs to RESUME — `account` plus a non-empty
`signalIdentities` — which is the same answer for both pairing flows.

**The helper is reaped on exit** (`RunEvent::Exit` → `sidecar::shutdown`, TASK-20260818).

### On-demand helper distribution (TASK-20260826, ADR-0060)

Helpers are **not** in the `.app`. Each is its own GitHub **pre-release**
(`helper-whatsapp-sidecar-v0.1.0`: two per-arch `tar.gz` + `.sig` + `helper.json`), self-contained
— the built helper, a production `node_modules` without sharp, and the official Node 22
binary pinned by sha256 in `apps/whatsapp-sidecar/node-runtime.json` — and minisign-signed
with the updater key. The shell **pins by content** (`src-tauri/helpers.json`, written by the release script and
`include_str!`'d by `helper_install.rs`: tag, version, per-arch sha256/sizes; `check-helper-pin`
in the root gate; `release-desktop.mjs` requires the published `helper.json` to equal it). On a user click —
the install landing, the pairing screen, or the header chip when a linked session is on disk
(`HelperInstallCard`, `helperInstall.ts`) — `helper_install` downloads from the pinned tag
with manual host-allowlisted redirects, verifies signature then pin, unpacks under admission
rules with an inflated-bytes cap into `<name>.partial-*`, two-rename-swaps it into
`~/Snug/helpers/<name>`, stamps `helper.json { kind: "downloaded" }` and starts it via its own
`bin/node`. A `kind: "dev"` tree (`install:helper`) is never overwritten and spawns the system
`node`. A version mismatch is *offered*, never refused. Staging + the printed
`gh release create --prerelease --latest=false` line: `scripts/release-helper.mjs`;
`release-desktop.mjs` refuses to stage a shell whose pinned helper tag is unpublished.
Spawning without reaping orphaned the child on every quit, so the next launch raced a rival
against the same auth store — a second, independent path to the same wedge.

Threat surface: `docs/security/threat-model-delta-whatsapp-sidecar.md` (+ its surface-v2
addendum). Desktop-only by construction — a browser tab cannot open a unix socket.

## Per-app model selection (TASK-20260817, ADR-0036)

An app may PIN its own model, and every app-scoped LLM call for it routes there — runtime
turns, the builder lane, app-attached chat, and the two inference call sites that have an
app id. All resolve through `resolveModelForApp(appId)`
(`playground/src/state/appModel.ts`): **pick → Settings default → `undefined`**; the tail
is contract — the adapters apply their own `*_DEFAULT_MODEL` when `model` is absent (on a
Claude key: the account list's first model when the list lacks that default).

**Inheriting is an ABSENCE, not a copy**: an app never picked-for stores no row, so it
FOLLOWS a later change to the default. Resolution happens **per send, never at
construction** — RunView memoizes its transport and `useBuilderChat` its agent, so a value read once would
freeze the app.

Storage is a namespaced key in the existing `snug_settings` KV (`appModel:<appId>`, shape
single-homed in `packages/db/src/userdb/app-settings-keys.ts`): **no
`USERDB_SCHEMA_VERSION` bump, no migration, no spec-changelog entry** — a host-side
preference, deliberately NOT a `RuntimeContract` field (ADR-0036 D1). `deleteApp` cascades
to the key explicitly (step 3c). Under the webllm/demo brain the pick is ignored and the control renders nothing (ADR-0015).

**Multi-provider BYOK (ADR-0046).** Keys for Anthropic AND OpenAI are saved side by side; the DEFAULT provider resolves — an explicit `providerChoice` row (absence =
derived) → anthropic-if-keyed → openai-if-keyed → the demo brain — into the one
`providerStore`. Default models are per provider (`providerModel:<provider>`;
local/subscription keep the global `model`), and a per-app pick stores provider AND model
(`appProvider:<appId>` beside `appModel:`, both deleteApp-swept). Provider resolution is
PER SEND at every adapter-construction site (transport, builder, the inference ladder).
The build page carries the same selector; a fresh thread's pick is session-scoped and
becomes the new app's pin on install. Legacy rows (`provider`, `model`) adopt forward once
at hydrate and are never deleted. The run header name prefers the DB-backed app-meta
store over the announce frame, so a USER RENAME (`appRenamed:<appId>` marker, unique
display names, announce-clobber guard at both altitudes) survives every run. Deleting the
LAST sidecar-fact app also performs the full device unlink (`POST /session/forget`,
nonce-only + persist tombstone; `sidecar_ctl("forget")` as the Rust disk backstop) —
ADR-0046 §7.

**The Claude key's models and levels are the account's (ADR-0083).** With an Anthropic
key saved, every picker offers what `GET /v1/models` answers for it and each model's own
`capabilities.effort` levels, plus "model default" (nothing sent).
`state/anthropicModels.ts` holds the list in page memory per key generation — the key read
per fetch, never held — and asks on a saved key, Settings or a model menu opening, or an
attended send; never at boot. `anthropicRequestParams` shapes the request by capability;
thinking blocks ride `providerContent` through the tool loop, never persisted;
`state/effort.ts` reads the level once per send, and a turn nobody chose sends none. A
failed list is named and the labelled catalogue offered; the chosen model still routes.

## Token-claim connections, Ledger, and the open-url capability (TASK-20260818, ADR-0038)

**A third pairing family.** The registry's `WellKnownPairing` union gained `token-claim`
(beside Hue's `exchange` and WhatsApp's `device-link`): a claim-once provider's setup
token — base64 of a claim URL the user pastes — is decoded by the WIZARD, checked against
the row's frozen ceiling (https, exact host, default port, no userinfo, `redirect:'error'`
on every request), POSTed once, and the returned access URL (path checked against the
entry's pinned `accessPath`) is parsed into the entry's two `basic_auth` fields — written
TOGETHER with `claimVerifiedAt` (the third verify-marker sibling) only after an ADR-0025
verify read. Registry data only, zero protocol bytes; `performTokenClaim` is the third
NAMED network seat in `packages/auth` (a mint, oauth-service's class). SimpleFIN is the
first occupant — pinned to `beta-bridge.simplefin.org` (the apex `bridge.` is a 302
alias; owner-found on the first real walk), `browserCallable: true` (probed), executor
wall clock raised to a named, self-describing 60 s for aggregate first pulls. The drift
migration's gate now detects a MOVED REGISTRY HOST (it was fields/seats/scopes-blind) and
stages it to the reapproval diff — a ceiling move never promotes silently.

**Ledger** (`examples/ledger/`) is the seventh connected starter: sample mode seeds a
deterministic household (planted subscription leaks) evicted wholesale by the first real
sync; deterministic radar/time-machine/cash-flow analytics (extracted-core tested); five
agent lanes over one discriminated schema; SimpleFIN addressed connection-relatively
(`snug-connection://simplefin/...` — an installed starter receives a rebuild only when
the user takes an offered update (ADR-0045), which can lag a registry move by any amount
of time, so an app must never name a host it didn't need to know).

**The open-url capability** (ADR-0038 D5): an app may REQUEST the host open an https URL
— internal-draft `snug:open-url-request`/`-result` frames (strict, https-only,
userinfo-free, URL-only), a value-blind runner seam (named refusal when absent,
single-pending per instance), and a host confirm dialog (provenance copy, punycode host,
synchronous `window.open('noopener,noreferrer')` inside the gesture; desktop rides the
system opener). The published half is host-ready's optional `openUrl` capability flag
(gen:schemas + spec-changelog). C2 untouched; popup-blocker escape proven in a real
browser on production runner bytes.

## Feedback channel + the hubAuth gate (TASK-20260822, ADR-0052)

**There is no hosted feedback receiver, and that is the decision, not a gap.** ADR-0013's
zero-endpoint claim keeps its strongest form through launch: in-product feedback is
**prefilled GitHub deep-links** — inline "report this" affordances inside the error
surfaces that already render (build failure, wizard connect-error, run install/export
failures, boot load-failure), one quiet header menu + a Settings card (bug / feature /
open feedback), all assembling issue-form field-id prefills or a Discussions composer
(`src/feedback/`, URLs single-homed in `config/site.ts`). Because a prefilled URL
transmits its query string ON OPEN, every path shows an in-product preview of the exact
fields first and navigates only on confirm (desktop rides the system opener); error text
passes a pattern-based credential-shape scrub BEFORE assembly (patterns, deliberately not
credential-store knowledge — a new reader of `snug_secrets` for a non-custody purpose was
refused), and the required `repro` form field is left empty on purpose so GitHub's own
validation asks the reporter for the reproduction. A hosted anonymous channel (Worker+D1
design, first ADR-0052 draft in git history) is parked to 1.1, evidence-gated. Ratings
(👍/👎) were cut with it.

**Sign-in is hidden structurally.** `capabilities.hubAuth` (optional platform seat,
absence = off) gates the `/auth/me` probe itself — the default build never fires it and
pins `unavailable`, so a static host answering 401 can no longer conjure the sign-in
button; web builds opt in with `VITE_SNUG_HUB_AUTH=1` (runbook updated, incl. the
measured caveat that server login gates `/auth/*` + `/userdb` only, never `/invoke`).

## App sharing — a shared app is a starter that travels (TASK-20260904, ADR-0063 / ADR-0064)

An owned app's run header carries a **share** control (between the connections door and the theme toggle). It opens a sheet that builds a `snug-app-bundle/1` — strict JSON, still a `.snug` file: the app's identity, the **current** version's html, its runtime contract, the registered schema as `CREATE …` DDL (structure, never rows), the wiki docs the sharer ticks (each with size and first line; `memory` off by default — it is what the app learned about the user), and every non-revoked connection's **requirement half** (a registry-known provider travels as the bare borrower so the recipient's registry substitutes its own pinned seats; a `lanHost` row exports without the sharer's collected address). Nothing personal has a seat: no secrets, grants, versions, chat, data rows or settings — the C1 test is a byte scan. A credential-shaped literal raises a named warning with "share anyway" (the sharer owns the code; the share scan is a third mode of the single-homed `credentialShapes`, digit-guarded so the shipped starters pass).

**Two transports, one bundle.** The attachment path has no server: download through the one `downloadBlob` dispatch (or the OS share sheet where `navigator.canShare` allows — AirDrop on a Mac), receive by double-click (the desktop's one Rust delivery is unchanged; the platform seat is now `onOpenSnugFile` and a TS dispatcher sniffs the FIRST BYTES — SQLite / `SNUGENC1` / `{` — so a bundle can never reach the replace-your-file confirm and a user file can never land on the shelf) or by Settings → **add shared app** (both pickers sniff and point at each other). The link path (phase 2) encrypts the same bytes in the browser (AES-256-GCM), uploads the ciphertext to the **blind relay** — `apps/share-relay`, a Cloudflare Worker + R2 bucket, the one hosted endpoint since ADR-0013, deployed only by `scripts/deploy-relay.mjs --deploy` on an explicit ask (runbook `docs/runbooks/deploy-share-relay.md`) — and puts the key in the URL fragment: `https://playground.snugprotocol.org/s/<id>#<key>`. The `/s/:id` page strips the fragment, fetches, decrypts and opens the preview FROM MEMORY; on a macOS browser it offers **open in Snug for Mac** (the `snug://s/<id>#<key>` scheme, delivered through `tauri-plugin-deep-link`'s own seats — a URL is data, not a read capability, so there is no allowlist command). The sharer's link records split by sensitivity: `shareLink:<appId>:<id>` in settings, the revoke token + key in `snug_secrets` under `share:<id>`.

**The receiving side reuses the starter machinery.** A received bundle sits on the **"shared with you"** shelf between "your apps" and "starter apps" (`share/sharedInbox.ts`: memory-first — persisted as `sharedApp:<bundleId>` only on an explicit act, an opened file or "keep"; the 13th is refused with a note, never evicted; `bundleId` is recomputed from the bytes). Its card opens `/run/shared--<bundleId>` — read-only like `starter--<folder>` (`isUnownedId` is the one predicate for the branches both share), opening on a docs tab that shows the bundle's docs and "what this app tells the AI" as text, and running **without the LLM transport** until "run with AI" is armed (a consent-gate transport answers `CONSENT_REQUIRED`; a starter keeps the real transport). **Install** is the starter chain under the `shared` provenance — `installAppFromBundle` in packages/db: `installApp` on `share:<lineage>` (a UUID-charset field, so a bundle can never spell `starter:<folder>` and `starterDeclaration`'s vouch is unreachable), v1 pinned, contract, DDL replay (a failure removes the half-made app), docs absent-only through the same `seedDocsAbsentOnly` starters use, and every connection through `putDeclaredConnection(…, 'shared')`, where the composition root's injected gate runs the borrow ban; a refused slot is dropped with a note, never the install. A later bundle of an installed lineage is detected by **identity** (`sharedBundle:<appId>`), and the installed app's header offers "update · keeps your data" — ADR-0045's act with a bundle as source. `CONNECTION_PROVENANCES`/`ADMISSION_CHANNELS` gained `shared` with **no `USERDB_SCHEMA_VERSION` bump** (a write-time enum widening; a bump would have stranded every fielded v6 hub). Threat surface: `docs/security/threat-model-delta-app-sharing.md` (model v3.1, R-34..R-38).

## Scheduled tasks — one scheduler in every runner, kept in the user's file (TASK-20261009, ADR-0074)

A Snug app thinks only while someone is looking. ADR-0074 adds the one timer the knowledge base now sanctions — the host's scheduler, never an app's own — and keeps its whole record in the user's file. Scheduling is a host feature, not protocol: nothing enters `packages/protocol/schemas/`, the envelope or the runtime contract; a host that never schedules is still conforming, and the spec is touched only in §8.1's transparency list of settings keys. **The storage rows** are five namespaced `snug_settings` key families (SPEC §8.1's own rule — no table, no v7 stamp that would strand every fielded v6 hub): `schedule:<taskId>` (the task — `title`, `enabled`, `provenance` user|builder|chat|app|imported, `steps[1..5]` of `notify` | `app-run` | `app-think`, the intuitive `spec` AND the compiled 5-field `cron` persisted together so the editor never reverse-parses cron, `missedPolicy` ask|run-once|skip, `staleAfterMs`, `alert` inbox|notification, `appVersions` recorded at enable, `ranThrough`, the pause reason and the failure/unseen counters), `scheduleRuns:<taskId>` (ONE bounded JSON array per task, newest first, each entry keyed `(taskId, dueAt)`: trigger due|late|catch-up|manual, status, `collapsedCount`, per-step results, `host {kind, binding}`, `calls {ai, net}`, pending `proposals` with one `expiresAt`, `seenAt`), `schedulerState` (the reconcile watermark, the global pause, the UTC-day counters — deliberately NO leader seat: leadership is runtime), and the per-app `scheduleDeclined:<appId>:<hash>` / `scheduleMuted:<appId>` (the user's answers to an app's suggestions, read in PR-B). The shapes live in `packages/protocol/src/schedule.ts` (an internal draft like `chat-intent.ts`, OUT of `json-schemas.ts` SOURCES; `strictObject` at every level; per-seat caps and whole-object byte caps — 16 KiB per task, 8 KiB per run; a credential-shaped string, a URL with userinfo or an authorization-like key ANYWHERE in a task, a run or a proposal is a parse refusal; tolerant readers answer `undefined`, never throw). The accessors live in `packages/db/src/userdb/schedules.ts` beside `userdb.ts` and are spread into the factory: writes fail closed (parse before any row), reads fail open (an unreadable row is "no such task" and is reported through `listUnreadableScheduleKeys`); the caps are enforced by refusing or pruning — ≤ 200 tasks, ≤ 50 entries and ≤ 64 KiB per task's history, 2 MiB across — and pruning takes `ok`/`skipped` first, failures second, never a `pending`, `needs-you` or `running` row. `deleteApp` sweeps the rows as step 3c' (a task whose every step names the app goes with its history; a multi-app task is left byte-identical and the engine marks the dead step at run time; declines by escaped prefix, the mute by equality). `reconcileImportedSchedules` sits at the exact slot `reconcileImportedConnections` occupies, so every path inherits it: on EVERY import, pull and export the `proposals` leave every run row (a foreign file can never plant an approval card) and a stale `running`/`pending` claim retires to `interrupted`; an UNTRUSTED import lands every task not canonically byte-identical to a local one `enabled:false, provenance:'imported'`, resets the watermark to now and drops declines and mutes; a TRUSTED pull keeps tasks and takes `max(local, imported)` for the watermark. `UserDb.getFileId()` exposes the `db_id` row `seedMeta` writes, which the engine keys its leader lock on.

**The engine** is `apps/playground/src/schedule/`, one source inherited by Snug for Mac and the host kit through the existing aliases, composed in `scheduler.ts` — a module store on the `threadSessions` discipline (ADR-0062): `initScheduler()` is IDEMPOTENT (the same promise for StrictMode's doubled effect, the `App.tsx` boot chain after `initSettings`, and both re-init chains — recover-fresh and `restoreUserDbFromBytes` — pinned by a composition-root spy test), and it resets wherever the thread sessions reset (it subscribes to `registryEpochStore`; a run in flight is recorded `interrupted`, reason `file swap`, and the engine re-inits from a microtask once the user db reports `ready`). Boot creates `schedulerState` with `watermark = now` when there is none (a first open never fabricates a backlog), sweeps `running` claims older than their bound to `interrupted` (`stale claim`), elects a leader, starts the ticker and reconciles once. The pure pieces each own one rule. `leader.ts` (written fresh, because `packages/db`'s `locks.ts` hangs at an opaque origin): a bounded 2 s `navigator.locks` probe, then a BLOCKING request on `snug-scheduler:<db_id>` so a follower is promoted the moment the leader tab closes; where locks are absent or refuse (an opaque origin, `file://`) this context leads and the honesty line says sibling tabs cannot be seen; only the leader reconciles and runs, a follower re-reads. `tick.ts`: a timer re-armed to the next minute boundary FROM `Date.now()` after each fire — ticks are hints, the clock is the truth — a fire ≥ 120 s late is one `late` tick, and `visibilitychange`→visible, `focus` and `online` each wake the engine. `plan.ts` (pure, the occurrence engine injectable): the window is `(max(watermark, enabledAt ?? createdAt, startsAt, ranThrough), now]` — `enabledAt` so a task created after a three-day closure inherits no misses, `ranThrough` so a file another device already reconciled is not re-planned; an occurrence already holding a run row in ANY status is deduped; within the 15-minute grace everything collapses to one `late` run for the latest; older occurrences are MISSED and collapse per task to ONE candidate (`dueAt` = the latest, `collapsedCount`); a candidate older than the task's freshness window is `skipped` (`stale`) with no card; the rest follow the policy — `ask` → a PERSISTED `pending` row the missed card reads, `run-once` → a `catch-up` run, `skip` → a history line; a one-off is always asked; a newer candidate supersedes an older pending; occurrences past `endsAt` become one `skip{ended}`. **Policy defaults derive from cost** (`floors.ts`): a reminder-only schedule catches up silently (`run-once`), anything that spends the brain or the network asks; the freshness window is one period clamped to [1 minute, 7 days] (a one-off keeps a day); the frequency floor is 5 minutes for the user's own schedule and 15 for anything the builder, the chat or an app proposed — and for `imported`. `queue.ts` claims BEFORE it runs: the row for `(taskId, dueAt)` is written `running` with `startedAt` before any step; an existing row in any status but `pending` means recorded — claimed by a sibling, finished here, carried in by a pull — and the item is dropped without a call; a refused claim write runs nothing; one item at a time, FIFO, under 120 s (300 s when a step asks the AI) with an `AbortController`; the finalise writes the result row, charges the day's counters, folds the outcome into the task and advances `ranThrough` — the dedupe record that lives on the task row, where pruning cannot reach it. `reconcileNow` applies the planner's actions in order and writes the **watermark last**, only when it moved; a throw before it leaves it where it was, so the next reconcile finds the same misses and the rows already written dedupe them (mutation-checked: write the watermark first → red). `protection.ts` holds the self-protection rules as pure values: five consecutive failures pause a task (`failures`), thirty results nobody opened pause it (`ignored` — `seenAt` is set only by a user gesture), the daily ceilings `ai: 100` / `net: 500` are counted on the UTC date of the file (a roaming file cannot earn a second day at another device's midnight) with an 80 % warning, and a global pause holds the queue without bursting. `cron.ts` is the hand-rolled 5-field cron and occurrence search (day-stepped in the task's IANA zone through one cached `Intl.DateTimeFormat` per zone; DST gap skipped, overlap once; a 400-day search bound; `compileSpec` / `specFromCron` / `describeSpec`), `parseScheduleText.ts` the deterministic English grammar behind the plain-language box and the chat offer (`scheduleOffer` answers only when a time expression and a verb of intent are both present — never a brain call).

***Ask [app]'s AI* runs on the app's own transport** (`appThink.ts`, `executors.ts`) — the tool-free step, which since TASK-20261010-host-broker PR-4 is every *ask* step except one that carries `tools: true` on a brain that runs the data lane (that one is the host-native agent — *Host-native jobs* in the access section below): `createAppTransport` for the step's app — its runtime contract, its per-app model/provider pin, the R-9 egress scrub per send, resolved PER CALL so a brain change binds the next question — with a host-assembled request and NO tools: the app's overview, its DDL (≤ 8 KiB), the step's user-typed `SELECT`s run on the scratch copy (read-only by construction, ADR-0019; `runContextQueries` asks `inTransaction` once first, and an app mid-change answers each query with the busy sentence) with the rows rendered as data inside the data lane's `<query_result>` delimiter, and the prompt; action `scheduled-think`. The reply is text; a `proposals` array in it passes the ONE proposal gate both executors share (`proposalGate.ts` `gateProposal`: the item schema, no unbound placeholder, no credential, `inTransaction`, a dry run on a throwaway copy for its count), at most three kept, and is stored on the run row as *changes waiting for your OK*. The engine executes none of them UNLESS the schedule carries the user's write authority (*make changes on its own*, PR-4): then the changes its `ok` steps proposed to its own app's data are made at the pooling point through the capture seat, and the rest keep waiting — one the walk could not make carrying its `held` reason; the response schema tells the model which rule applies (`responseSchemaFor(armed)`). Multi-app schedules are independent steps — no step's content enters another step's prompt or another app's vendor. On both paths the demo brain, or a BYOK brain with no key in the file, is `refused` before anything is read (`keylessBrainGate`, `blockedBy: 'brain'`, the result's one act *open Settings*); the deleted app is `blocked` (`appMissing`). `finalizeOutcome` is the one place result text is made safe to store: a credential-shaped summary, alert or failure message is WITHHELD whole, the rest shape-scrubbed and capped. *Remind me* (`notify`) is an inbox result plus an alert the executor only SUGGESTS — the queue decides, once per run, only when the task's `alert` is `notification` and the platform's seat has `notify`.

**The honesty seat.** `SnugPlatform.scheduler?: SchedulerSeat` (`{ notify?, wakeMode: 'page' | 'background', hostLabel }`) is the ONE optional seat hosts differ through. Snug for Mac composes `{ wakeMode: 'page', hostLabel: 'Snug for Mac', notify }` — `notify` is the `tauri-plugin-notification` seat (`apps/desktop/src/notify.ts`, PR-B; below); the host kit composes `schedulerSeatFor(binding)` (`apps/host/src/platform-host.ts`) — "this artifact" under either artifact arm, "this page" for a plain file and for the local runner's page, page-bound, no `notify`, because a page inside a viewer or opened from disk cannot raise one; the web shell's seat is `platform/webNotify.ts` (`webSchedulerSeat`: "this tab", `notify` only where the `Notification` API exists, answering `denied` unless the Settings card's opt-in and an already-granted permission both hold at the call — it never asks; `requestPermission()` is the Settings card's click), composed into `WEB_DEFAULT` (`platform.ts`) and inert until both hold. `hostCapabilities().schedule` is `true` and `allows('schedule')` gates the engine (`false` → no ticker, no election, no row); `signals.ts` adds `scheduleRevisionStore`, bumped after every write so every view re-reads the file. `copy.ts` single-homes every user-facing sentence — the vocabulary is *schedule* (the item), *result* (one execution), *missed*, *suggestion*, *changes waiting for your OK* and, since PR-4, *changes it made* and *make changes on its own*; "run" is the app verb only, and a test scans the tree for an internal word spelled to the user (since PR-4 by the TypeScript parser — JSX text and type-position literals included — over `schedule/`, `views/Schedule*`, `access/refresh.ts` and `agent/copy.dataWrite.ts`, the walker `__tests__/literalsIn.ts` shared with the access scan) — and `honesty.ts` derives `hostHonesty`'s input per call from the platform (the seat's label, `wakeMode`, the custody store's memory rung, whether sibling tabs can be seen), so every surface that shows the line — the editor, the empty page, the consent surface, not only Settings — shows the same one; every run row records which host ran it. **The UI (R2)** is the same source: `/schedule` (`views/ScheduleView.tsx` — the create bar, the results list, the schedules), the editor as a ROUTE (`/schedule/new`, `/schedule/:id`) and a result route (`/schedule/:id/result/:dueAt`), each behind `ScheduleGate`, the one reader of `allows('schedule')` for routes; a header nav item (`ScheduleNavItem`) and the running whisper (`RunningChip`); on the hub the missed card (`MissedCard`, reading the persisted `pending` rows) and a schedule section (`ScheduleHubSection`); in Settings `ScheduleSettingsCard` (the global pause, the browser-notification opt-in asked for on the click, the honesty line, clear history). Threat surface: `docs/security/threat-model-delta-scheduling.md` (model v3.4, R-50..R-60) and, for PR-B, `docs/security/threat-model-delta-scheduling-proposals.md` (model v3.5, R-61..R-69).

***Run [app]* runs the app's own code in the ONE instance of the app (PR-B, R4; ADR-0077).** `run/appRuntime.ts` LIFTS one app's runtime composition out of `RunView` — the app's own transport (`createAppTransport`: the runtime contract, the per-app pin, the R-9 scrub per send), the value-blind net handler bound to the HOST-assigned id, the db driver and namespace, the frame's capability bindings — and both mounts consume it; NOT lifted: the shared preview's consent gate, `openUrl` (a visible user act) and `registerAppHost`, which stays RunView's because the hidden frame must never register as the app's live host. The ONE difference a caller may inject is the confirm gate (`CreateNetHandlerOptions.confirmGate?`, threaded into `connectedFetchDepsFor` as the one seat where the decision differs; absent → the frame path's default, the **run-scoped ask gate** over the page's standing-over-session chain — `connectedFetchDepsFor`'s own default stays the standing gate, so the wizard probe, the provider tools and the sidecar pump are untouched) plus `onNetCall`, the counting seam asked before every request (the attended composition defaults it to counting on a delegated run's record, never refusing; it also wraps the app's transport in `createRunCountingTransport` and tells the handler `scheduledVia` ('scheduled-run' | 'refresh') so an auth-shaped failure inside a run is tagged for the reconnect chip — the PR-1 `scheduledRun?` seam survives only as a test pin). `schedule/ScheduledRunHost.tsx` is mounted once in `App.tsx` beside `ConnectionWizardNote` and renders whatever `hiddenMountStore` holds: ONE `SnugAppFrame` — the same component as RunView, so the same `sandbox="allow-scripts"` and injected CSP — 1×1 `visibility:hidden` (never `display:none`: rAF stalls), `streaming:false`, no `openUrl`, keyed by `runId`. `schedule/appRun.ts` is the executor and **the kv handshake** (ADR-0074 §3; ADR-0077): at any moment an app has at most ONE running instance in this tab — the visible frame when the app is open, the hidden frame otherwise — and **placement** (`schedule/runPlacement.ts`, a leaf: the registry HAS the app → `live`, else `hidden`) decides where every unattended run (`due` · `late` · `catch-up`) executes; a run of an OPEN app is **delegated** (`dispatchLive`) — the hint through the registry's `notifyAppHost` once the frame is READY, the result through the app-events RunView forwards with `publishAppEvent` at the hinted generation only — and a run of a closed app takes the ONE hidden frame (`dispatchHidden`); the user's own *Run now and review* (`manual`) opens the app first and rides the live frame under the page's ordinary gate, uncounted, settling `failed` if the app closes mid-run (a manual run of an app that is not open is refused: "open <app> and run it again"); a hidden frame mounts the app's COMMITTED CURRENT html, and once it announces the host writes `snug:schedule:<runId>` = `{ taskId, runId, input? }` into the app's OWN kv through the driver's new host-side `kvSet/kvGet` (`packages/db/src/driver.ts`: ≤ 1 KiB — the task schema's app-input cap — `null` a DELETE, errors as data; the user db's driver face puts it behind the same tombstone as a frame and keys the write-back), rings `notifyEvent('schedule-run', { taskId, runId })` — ids only, R7 — and reads ONE `app-event 'schedule-result'` `{ ok, summary?, notify?, runId?, taskId? }` bound to the mount's closure, after the hint, once, for this `runId`, length-capped at 8 KiB before the strict parse; the key is written per dispatch and cleared ONCE in the executor's outer `finally`, and `sweepStaleClaims` clears a dead tab's key at boot. No announce in 10 s → `no-handler`; no result in 90 s → `failed`; the hidden frame's db binding (`schedule/scheduledDbDriver.ts`) still refuses a transaction or a whole-database import by name (a cheap defence against a crash-stranded transaction — two frames of one app never share the connection any more); a platform with no `scheduler` seat gets no hidden frame (`blocked` by name). **Readiness** (`state/appHosts.ts`): a registry entry carries `{ generation, announced }` — RunView registers on `[id]` (a `frameEpoch` remount NEVER reads as a retraction), sets the generation from its own effect (`setAppHostGeneration`, clearing `announced`) and marks `announced` from the frame's announce (`markAppHostAnnounced`); every hint — `manual` too — waits for `awaitAppHostReady` (≤ the announce bound, else `no-handler`), which closes the *run now* race. **The run-scoped ask gate** (`schedule/runScopedGate.ts`, ADR-0077 §3 — "presence is not consent"): the live frame's handler is composed once, so its default gate consults the placement store PER REQUEST; while a delegated run is in flight for the app (`beginDelegatedRun` … `endDelegatedRun`, the record in `delegatedRunStore`) a mutating call never reaches a remembered or armed grant — it is parked on the one confirm queue tagged `scheduled`, under the host-composed title `DELEGATED_CONFIRM.title` with the schedule quoted in the body and NO remember box (`rememberSession` is structurally unwritable there); one outstanding ask per run (a second call while one is parked, or any call after a refusal, is refused at once, `already-asked`); no answer in 60 s withdraws the dialog (`timed-out`); a parked scheduled confirm is withdrawn whenever its run ends. **Sticky posture:** the frame generation that hosted a delegated run stays ask-only afterwards (`touchedGeneration`, matched to the registration token, so a retraction kills it by itself; the `afterRun` dialog variant says why) until the app is reopened. The access handler closes the same way for the window (D-PR1-8: an app ask is `ACCESS_UNATTENDED`, a read needs the grant's *also while I'm away*, the history line says `attended: false`). **The refusing gate** (`schedule/scheduledConfirmGate.ts`, §6) is the hidden frame's: a STANDALONE gate that imports neither the session nor the standing gate, answers `false` to every mutating call and RECORDS `{ host, method }`; the app reads the existing `NET_CONFIRM_DENIED`. Either gate's record outranks the app's own `ok` — the step is `refused` with the sentence that says what happened: `copy.needsYou` for the hidden frame ("Ledger needs your OK — Snug doesn't post to api.github.com while you're away"), `needsYouDeclined` / `needsYouUnanswered` / `needsYouAlreadyAsked` for a delegated run (the first DECISIVE refusal outranks an `already-asked` one) — and the queue folds the run to `needs-you` with one act, *run now and review*. **Handover** (ADR-0077 §5, `MAX_HANDOVERS = 1`): opening the app mid-hidden-run cuts that attempt and re-dispatches the SAME `runId` to the live frame once the hidden frame has reported unmounted (`HiddenMount.onUnmounted`, the host component's cleanup keyed by `runId`, awaited ≤ 1 s) and the live one is ready; closing the app mid-delegated-run re-dispatches hidden; a second handover ends the step `failed` (`handedOverTwice`); a delegated attempt in which the user ALLOWED a change is never handed over — a retraction after that ends the step `failed` (`closedAfterChange`), never a re-run of a handler whose POST went out; one deadline per step (fixed at the first dispatch — a re-dispatch waits only what it has left, inside the queue's 120 s bound); a remount mid-run is not a handover (the attempt ends by the result bound — a next-steps rider). **Counting** (ADR-0077 §4): the hidden frame's transport is wrapped by `createScheduledTransport` (`schedule/scheduledTransport.ts`, the `consentTransport` pattern: `onCall()` asked before every send against the UTC-day AI ceiling plus what this run already spent, one `calls.ai` per send that reached the brain, the reply shape-scrubbed and withheld whole when still credential-shaped, no delta ever forwarded) and its net handler's `onNetCall` asks the network ceiling the same way; the live frame counts on the run's record instead (`createRunCountingTransport` forwards the options whole — the open app streams — and `noteDelegatedCall`) and never refuses mid-window: the ceiling is asked BEFORE a delegated dispatch (either counter without headroom for one more call → `refused`, `capped: true`, `copy.capped('AI call' | 'network call')`, nothing dispatched) and a tally that crosses a ceiling inside the window marks the outcome `capped` without stopping app code; tallies are SUMMED across a handover; `StepOutcome.capped` is in-memory only — the queue folds the run `capped` with the step's summary as the reason (since TASK-20261010-host-broker PR-4 a step that names WHICH limit, `capped: 'ai' | 'net'`, gives the host's sentence for it instead) — and `handed-over` is a word in a summary, never a status; where a run executed was never written until PR-4, which records `inOpenApp: true` on the step result of every attempt the live frame settled (an *ask* step is host-native by kind). The header's `RunningChip` reads `delegatedRunStore` and says *running in <app>* while a run is on the open app. **A refresh is a run** (TASK-20261010-host-broker PR-3, ADR-0076 §6): `access/refresh.ts` places a SOURCE's run by the same rule under `taskId: 'access-refresh'` (a real `runId`, no task row, no run row) with `posture: 'refresh'` — the run-scoped gate REFUSES a mutating call on the live frame (nothing asked, nothing remembered; `ScheduledRefusal.why: 'refused'`), `beginDelegatedRun` records the sticky generation for BOTH postures, the attempt's calls fold into the file's day (`protection.ts` `countersSoFar` + `foldDailyCalls`, shared with the queue), and `RunningChip` reads a `posture: 'refresh'` entry as *fetching new data in <source> — <reader> asked* while the scheduler has nothing running; `appRun.ts` exports `Dispatch` · `dispatchLive` · `dispatchHidden` · `defaultAppRunDeps` in place so the engine rides the PR-1 dispatchers and their handover loop.

**The proposal ladder in its final form (PR-B, R5; ADR-0074 §4).** Nothing but the user's act sets `enabled`, and every channel lands on ONE consent surface (`EnableConsent` — what will run, verbatim, before the first enable) and ONE writer (`schedule/enableProposedTask.ts`, which re-parses the proposal with the strict schema, refuses a step naming an app other than the owner, stamps the channel as `provenance` and the app as `ownerAppId`, and hands it to the engine's `createTask` — the floor of that provenance, the app check; `proposalWriter.test.ts` greps the tree for a second non-user writer). The builder LLM: `schedule_propose` (`agent/tools.ts`, prompt `packages/knowledge/prompts/tools/schedule-propose.md`) stages ONE proposal per turn on the message's `meta.schedule` (the `DataWriteCardState` pattern, never `present_card`) — the sink pins the thread's app, refuses another app, refuses SQL on an `app-think` step, reads the `when` sentence with the host's own grammar, and runs the strict shape and the 15-minute floor before staging; the rail renders a **schedule card** (`agent/scheduleCard.ts`: staged / scheduled with *open* / declined / stale, persisted on the row and RE-VALIDATED with the hash recomputed on every read, so a drifted row renders no card; *edit…* opens the editor route with `?suggestion=<JSON>` + `?back=`). The app-attached chat: a `schedule` intent and lane (`packages/protocol/src/chat-intent.ts`), chosen by `laneToolsFor` (`agent/useBuilderChat.ts`) — an EXHAUSTIVE `switch (route.lane)` with a `never` default, so no lane can fall through to the builder's set — which hands the `schedule` lane ONLY `schedule_propose` (`[]` where the host does not schedule); under host brains the deterministic offer is the route and the line says so. Running app code: `app-event 'schedule-request'` reaches `schedule/scheduleRequest.ts` through RunView's one-line `useAppEventConsumer` (the runner untouched) and runs the guards in order — another event ignored; ≤ 1 a minute per instance (`appId:frameEpoch`, counted readable or not); length-capped then strict-parsed; the app must be in the file; every step names the SENDER; the Settings switch or the app's mute; the semantic `proposalHash` among the app's declines; five app-proposed schedules already; one pending per frame generation — then renders as the run header's **suggestion strip** (`schedule/SuggestionStrip.tsx`, `.connection-note.is-strip`, never a modal) with *schedule it* (the consent surface inside the strip), *not now* (`addScheduleDecline`; the second decline writes `scheduleMuted:<appId>`) and *stop suggestions from this app*. The app side is the SDK's `useSnugSchedule(handler)` / `proposeSchedule` in BOTH forms — the module (`packages/sdk/src/schedule.ts` over the named `onHostEvent` subscription in `bridge.ts`) and, since TASK-20261010-host-broker PR-6, section 6 of the copy-exactly embedded block (`packages/sdk/embedded/snug-hooks.js`), held to one contract suite (`packages/sdk/src/__tests__/contract-schedule.ts`, registered for each form): the handler runs once per `runId`, the result is normalised to a summary, a throw is contained and bounded, one request per page — the embedded `proposeSchedule` checks the proposal's structure only, and the host's strict parse (`scheduleRequest.ts`) is the gate for both. Both forms' bridges accept a frame only from `window.parent` (PR-6, D-PR6-2): a sibling frame in the same document — the hidden scheduled frame beside a visible one — settles no call, rings no subscriber and drives no schedule handler; a listener an app writes itself, outside the block, carries its own guard or none (threat model R-123). The knowledge base's `85-scheduled-runs.md` teaches the hook (one component fence; the "never think on a timer" rule amended in 10 and 80; the skill's Schedules section). Until PR-6 the embedded block was unchanged (Q7) and KB 85 shipped the same shape as a second filtered `message` listener beside it.

**The desktop notification seat (PR-B, R6).** `apps/desktop/src/notify.ts` is `platform.scheduler.notify` over `tauri-plugin-notification` (`notification:default` in `capabilities/main.json`, main window only), the web seat's rule mirrored exactly: it never asks — `requestPermission` is the Settings card's click — and answers `denied` until the Settings opt-in (`'1'` under `snug:schedule-notify`, ONE flag for web and desktop; the plugin polyfills `window.Notification`, so the playground's card works on the desktop unchanged) and the plugin's granted permission both hold AT THE CALL, read per call; `shown` / `denied` / `unavailable`, never a throw. Two in-shell gate rows pin that a sandboxed app frame cannot reach `plugin:notification|notify`: `ipc-notification-refused` (its own `notificationCallbackFired` slot) and the positive twin `ipc-notification-dispatchable`. Measured: an unbundled `tauri dev` binary shows no notification on macOS (delivery is keyed on the bundle identifier) — the owner's walk needs the bundled app. Threat surface for PR-B: `docs/security/threat-model-delta-scheduling-proposals.md` (model v3.5, R-61..R-69; R-54 still open — the stored-secret value scrub did not land at the scheduled handler). PR-C (owner-timed) is the weather starter's own suggestion.

## Access between apps — one app reads another's tables under an access grant (TASK-20261010, ADR-0075)

Every Snug app's data is physically its own (ADR-0010: `app_<token>__*` tables materialised into the app's own runtime database, a host-assigned `dbNamespace`). ADR-0075 adds the one sanctioned crossing: a **reader** app reads a **source** app's tables only under an **access grant** the user gives on host chrome — per table with the columns disclosed and frozen (read-only at 1.1; since TASK-20261010-host-broker PR-3, ADR-0076 §4–§8, the user may also tick *can also change rows* per table — one plain statement at a time, journaled, undoable from the source's history — and, per grant, *settings & notes* and *fetch new data first*), for a duration, revocable from anywhere, every read and every change logged on the source. Unlike scheduling, access is protocol: spec 1.1, widened at 1.2 (`docs/spec-drafts/SPEC.md`, Part VI). **The frames** (`packages/protocol/src/frames.ts`; their field pieces, the constants, the error codes and the two records in `access.ts`, which never imports `frames.ts`): `snug:access-request` is strict (`op` ∈ `request` | `query` | `list` | `release` at 1.1; `write` · `refresh` · `discover` join at 1.2 — seven in `ACCESS_OPS` order — and no app-id seat), `snug:access-response` is tolerant (the db-response shape, so the growth seat 1.2 used — `access: 'write'`, a table's `write`, `kv`, `refresh` in a `list` answer — reaches a 1.1 SDK as ignored keys, never a MAJOR bump); both ride the 256 KiB class; `host-ready.capabilities.access?` is optional; `schemas/` holds sixteen files. `packages/protocol/src/record-guards.ts` is the ONE home of the SQL statement rules (`isReadOnlySelect`), the credential walk `findRecordCredential` that scheduling now shares (`schedule.ts` re-exports `findScheduleCredential`, `ScheduleCredentialIssue` and `isReadOnlySelect` unchanged) and the canonical-JSON / FNV-1a helpers. **The storage rows** are four namespaced `snug_settings` key families (six since PR-3: `accessUndo:<targetAppId>`, the target's undo journal, and `accessWants:<appId>`, the access declaration — written since PR-5, *Discovery, declarations and the chat's change* below; PR-5's imported marker `appProvenance:<appId>` is host-internal), single-homed in `app-settings-keys.ts` — spec §8.1's carve-out makes them normative for a hub implementing Part VI, and there is still no table and no v7: `accessGrant:<id>` (`accessGrantSchema` — `strictObject` at every level, ≤ 16 KiB, a credential anywhere a parse refusal, a credential-named column never in a scope; `canonicalAccessGrantIntent` is the import guard's identity), `accessLog:<sourceAppId>` (the source's history), and the reader's `accessDeclined:<readerAppId>:<hash>` / `accessMuted:<readerAppId>`. The accessors live in `packages/db/src/userdb/access.ts` (the `schedules.ts` shape): writes fail closed (parse before any row; ≤ 100 live grants; ended grants older than 30 days pruned on write; a grant or a history line for an app the file does not hold is refused `NOT_FOUND`), reads fail open; `appendAccessLog` keeps ≤ 200 entries / 64 KiB per source and 1 MiB across, coalesces only identical `(grantId, sql)` reads within a minute, and prunes reads before lifecycle lines — never the latest `granted` / `revoked` / `suspended` / `released` line of a grant the file holds. `deleteApp` sweeps both directions, the deleted app's history, its declines and its mute inside the cascade transaction (`sweepAccessForDeletedApp`); `reconcileImportedAccessGrants` runs on the import candidate beside `reconcileImportedSchedules`: an UNTRUSTED import lands every grant not intent-identical to a local one `suspended / imported` (a `revoked` one stays revoked), removes a row that does not parse, drops declines and mutes and tags every history entry `imported: true`; a TRUSTED pull keeps every row, an unparseable one included (since PR-5 the sync loop's pull carries this device's newer history lines in and puts its stops back over the pulled rows — below). `userdb.ts` adds `exportAppRuntime(appId)` (the source's live runtime bytes behind the `getApp` guard and the deleted-app tombstone) and `describeAppData(appId)` (flushes, then the registered tables with their columns — credential-named ones flagged `sensitive` — and row counts read from the same exported bytes).

**The scoped read** is `packages/db/src/scoped-read.ts`, pure (no DOM, no Worker, no userdb): `scopedScratchRead(SQL, bytes, scope, statement, caps)` opens a fresh database on the bytes, DROPs every trigger FIRST, then every view, then every table outside the grant, `snug_kv` and the `sqlite_stat*` statistics, and VERIFIES the drops against `sqlite_master`; withholds every credential-named column of a granted table on the copy (`'***'`, else NULL, else a random value — fail closed) so an alias cannot carry its value out; sets `PRAGMA query_only = 1`; reports column drift against the recorded set without running the statement; applies `isReadOnlySelect` THEN `forbiddenStatementReason`; and runs the one statement through `userdb/scratch-statement.ts` — the ONE per-statement runner it shares with `scratchRun`, which weighs a kept row in JSON characters there and in UTF-8 bytes here — under the 500-row and 192 KiB caps with `truncated` / `totalRows`. A non-granted table is therefore physically absent: there is no name guard to get wrong.

**The engine** is `apps/playground/src/access/`, one source inherited by Snug for Mac and the host kit through the existing aliases. `scopedRead.worker.ts` (Vite `?worker&inline`, so the single-file kit carries it as a Blob URL) owns its OWN sql.js instance and answers the pure function's result — sql.js has no interrupt, so a read on the main thread could hang every shell; `scopedRead.ts` is the host side: one lazy worker per page, reads serialised, the 2 s wall clock (`ACCESS_QUERY_TIMEOUT_MS`) that TERMINATES the worker and builds a fresh one for the next read, the source's bytes cached per grant for 10 s (each entry evicted by its own timer, and by every read), a queued read re-checked against its grant when it dequeues, a worker whose engine failed to start retired so the next read starts afresh, and `canConstructWorker` for the kit's probe. `accessHandler.ts` is `createAccessHandlerFor(appId, frame)` — composed for the visible frame (`{ attended: true, generation }`) and the scheduler's hidden frame (`{ attended: false }`), keyed on the HOST-assigned id plus the host's frame generation, never the app-rolled `instanceId`: `request` answers a hidden frame `ACCESS_UNATTENDED`, runs the shared ladder, answers `ACCESS_NO_SOURCES` when nothing is eligible, else parks ONE pending and holds the answer until the user's act; `query` counts against the per-app minute FIRST, then requires the grant to be this reader's (a session grant this visible frame's), live, usable while away when the frame is hidden (else one `refused` line at most per minute per grant), and its source free of a WhatsApp fact at that moment (else `source-restricted`); anything but one read-only `SELECT` is refused before any export (`ACCESS_QUERY_REFUSED`), a source over 16 MiB is refused, three consecutive timeouts suspend `reader-misbehaved`, a column change suspends `source-changed`, credential-shaped VALUES are masked on the copy itself (so no transform in the reader's SQL carries one out) and cells are masked again by COLUMN NAME (`maskRows`), a copy that cannot be scoped answers a typed `copy-failed` whose message never reaches the app, and the `read` line is written on the source BEFORE the rows leave; `list` and `release` touch only this reader's grants. `state/appAsk.ts` is the intake ladder EXTRACTED from `schedule/scheduleRequest.ts` — the rate limit keyed on the host-assigned id, the per-browser switch and the app's mute, declines by semantic hash, one pending per frame generation — and both consume it (the access ask's window is per APP, `rateBy: 'app'`; the schedule's stays per generation). `grants.ts` holds the two kinds of grant in one shape — *for a day*, *for a week* and *until I stop it* persist; *while it's open*, the default, is a MEMORY grant bound to the reader's visible frame generation and never readable by the hidden frame — and every host-side change (`createGrantFromDecision`, `revokeAccess`, `releaseAccess`, `suspendAccess`, the once-only `expired` mark), each of which writes one line on the SOURCE's history, drops the cached bytes and bumps `accessRevisionStore`; a stop, a release and a pause also ring the reader's live frame `host-event 'access-changed' { grantId }` (ids only, ADR-0034); `resetAccessSession` drops memory grants, limiters, pending asks and the cache at the delete seam (`state/library.ts`) and at every file-swap seam (`state/userdb.ts`, `state/sync.ts`). `consent.ts` is the per-app pending store and the review (`openReview`, the yield rule: no sheet over a net or open-url confirm; the ONE consent writer, which also stops a renewed access an allow replaced); `relevance.ts` ranks the user's apps by a deterministic lexical match (no brain call); `egress.ts` DERIVES *where Budget can send what it reads* from the same stores the transport and the connections read (`readerAdapterKind` pinned equal to the transport's routing); `provenance.ts` derives the reader's line from `installSource` (*built here* only when it is absent) with the name-collision note; `copy.ts` single-homes every user-facing sentence, and its test's vocabulary scan refuses *grant*, *reader*, *scope* and *log* in any other string under `access/` — the user reads *access* and *history*; `outcome.ts` is the strip↔sheet seam; `userAsk.ts` is the ONE recipe for the user's own asks (the creation act, *allow again*, *allow…* on a declined ask).

**The consent surface** is host UI the iframe cannot draw over. `AccessStrip.tsx` renders a running app's ask above its frame in RunView (`.connection-note.is-strip`, `role="status"`, never a modal): *review* · *not now* · *stop asking*, then one outcome line. *Review* opens `AccessConsentSheet.tsx`, mounted once in `App.tsx` beside `NetConfirmDialog` (with `SourcePicker`, `TableChooser`, `DurationControl` and `EgressNote`): the reader's library name and tile with the provenance line, the purpose in a bidi-isolated quote, the ranked sources with their tables, columns (*never shared* on a credential-named one) and row counts, the four durations with the session grant the default, *also while I'm away*, the egress block; the primary names the choice, arms after 600 ms and ignores a press that began before the sheet rendered, through `ui/ConfirmOverlay.tsx`'s opt-in accessibility (`onDismiss`, `labelledBy`, initial focus, the Tab trap). The run header's `⋈` (`run/RunHeaderActions.tsx`, between the schedule control and share, on an owned app where `allows('access')`, when the app has access state — and since TASK-20261010-host-broker PR-5 whenever the file holds another app that may use access, so the door exists before anything is behind it; a one-app file shows none) opens `AccessSheet.tsx` — since PR-5 grouped under two direction headings, *Budget reads* (its rows, the reader's best pair act, *let Budget read another app…*) and *what reads Budget* (its rows and the source's offer, `AccessOffer.tsx`), both directions through the ONE `GrantRow.tsx` — the source's history (`AccessHistory.tsx`, imported entries under their own heading) and the declined asks; Settings carries `AccessSettingsCard.tsx` (every grant, since PR-5 *apps that could work together*, the per-browser *never let apps ask* switch, unmutes, *clear history*, the creation act). `run/UpdatePausesNote.tsx` names the access an update will pause, and `run/OpenUrlConfirmDialog.tsx` adds one line when the app holds live access. **The composition**: `run/appRuntime.ts` requires `attended` (RunView passes `true`, `schedule/appRun.ts` `false`) and binds the third capability pair — `access` + `accessAppId` — only for an owned app where `allows('access')` (`appMayUseAccess`, homed with `appMayReachNetwork` in the leaf `run/appCapabilityRules.ts` to break the egress → appRuntime import cycle); the runner routes it through the ONE `routeCapability` ladder db and net now share (`packages/runner/src/host.ts`, a `CapabilitySeat` per capability), advertises `capabilities.access` only with a handler, and stays value-blind (`net-value-blind.test.ts` refuses a db, sql.js or Worker import); `SnugAppFrame` forwards the pair. `HostSurface` gains `'access'` and `hostCapabilities().access` is `true`.

**The drift fan-out.** `state/appVersionChanged.ts` `onAppVersionChanged(db, appId, version, source, now)` is the ONE call every path that writes a new version of an app makes — `share/installShared.ts`, both call expressions in `apps/host/src/handin.ts`, `schedule/acts.ts noteAppVersion` and, since TASK-20261010-host-broker PR-4, the builder's artifact write on an existing app (`agent/artifactSink.ts`), the versions panel's revert and reset to factory (`run/VersionsPanel.tsx`) and the starter update (`starter/starterUpdate.ts`) — and it pauses the schedules and, through `access/appDrift.ts` `suspendAccessForAppVersion`, every live access the app holds as a READER (`reader-updated`), on E8's rule: a `shared` or `agent` update pauses, the user's own edit and a starter update do not. FIRST, on every source, it disarms each schedule the user let make changes to that app's data on its own (`schedule/appDrift.ts` `disarmSchedulesForAppVersion` — only when the version differs from the one armed, trace `app-updated`, a refused row warned and never thrown at the update). `accessDrift.test.ts` scans the tree for a second caller of either pause, and every `saveAppVersion(` / `revertApp(` / `resetToFactory(` site for a call of the fan-out. The connection-approve and import seam (`state/net.ts` `invalidateNetGrants`) re-checks every source for a WhatsApp fact (`suspendIfSourceRestricted`). Beside the fan-out, since PR-5 the db's private `insertVersion` — the one seam every admission of an app's HTML passes, the fan-out's sources and the plain install alike — derives the access declaration from the version it inserts (`writeAccessWantsFor`). **The kit probe**: `apps/host/src/boot.tsx` `planBoot` asks `canConstructWorker` ONCE before either composition, and a page that cannot construct a blob Worker is composed `access: false` (`compose.ts` / `local/compose-local.ts` → `platform-host.ts` → `hostCapabilities({ access: false })`) — capability truth, ADR-0072 §4; the desktop inherits `access` through absence-means-enabled. The app side is the SDK's `useSnugAccess()` in both forms — the module (`packages/sdk/src/access.ts` over `bridge.accessRequest`) and, since TASK-20261010-host-broker PR-6, section 7 of the copy-exactly embedded block (`snugAccessCall` and the settlers in `packages/sdk/embedded/snug-hooks.js`; section 7 needs section 6) — held to one contract suite (`packages/sdk/src/__tests__/contract-access.ts`): every call resolves, errors as data, and answers a non-retryable `HOST_ERROR` where `capabilities.access !== true`; the knowledge base's `87-cross-app-access.md` teaches the hook (until PR-6, the same exchange as a helper snippet beside the then-unchanged block). Threat surface: `docs/security/threat-model-delta-cross-app-access.md` (model v3.7, R-71..R-78).

**The doors (TASK-20261010-host-broker PR-2, ADR-0076 §1–§3).** The engine above now has ONE policy and ONE service with three callers. `access/policy.ts` is pure: `authorise(ctx, caller, act)` over `{ kind: 'frame', generation?, present }` (today's handler — its generation and whether anyone is present, read per op), `{ kind: 'chat', threadId, liveGeneration? }` (the data lane) and `{ kind: 'schedule', taskId, runId }` (the *Ask the AI* step), in today's `query` order — ownership and the session rule (an UNBOUND *while it's open* grant is readable by nobody; the chat owns one only while the reader's view is open in this tab at the same generation; the schedule never), status, expiry, attendance (a session grant is never read without someone present, whatever *also while I'm away* says), the WhatsApp fact, the statement guard — naming an effect (`refused-line` · `mark-expired` · `suspend-source-restricted`) that `access/service.ts` performs only on a frame's `read`; `access/grantFacts.ts` is the leaf the policy and `grants.ts` share. The service holds `read` (the frame's `query`, byte-identical), `list`, `release`, `materialise` and `recordRead`; `accessHandler.ts` is a thin mapper that keeps only `request`'s own flow (the ladder, the gather, the park) with the presence decision through the policy. **Materialisation** (`access/materialise.ts` over `scopedRead.ts`'s `scopedDump` and the Worker's `dump` job → `packages/db/src/scoped-read.ts` `scopedScratchDump`): every live grant the caller may read is dumped THROUGH the Worker — the same drops, withheld columns, masked values and drift check as a read, then only the scope's recorded columns, under the `ACCESS_MATERIALISE_*` caps (5,000 rows / 2 MiB per table, 8 MiB per set in grant order, a 5 s clock — `access/limits.ts`'s until PR-3, the protocol's since) with a declared type kept only from `DUMP_TYPE_ALLOW` — into `<alias>__<table>` tables (`aliasFor`, de-collided against the reader's full object names — the registry's and every runtime object through `listAppObjectNames`) and cached for the bytes' own 10 s window per grant; every source name a prompt or a tool answer carries is folded to one line first (`oneLine`); the dump writes NO history line. **The chat door** (`agent/useBuilderChat.ts` → `agent/intentContext.ts` + `agent/laneTools.ts` → `agent/dataTools.ts`): on a routed data-lane turn with an owned app attached under a keyed BYOK or local brain (`chatDoorOpen(chatBrainRoute(db, app))`), the set is materialised ONCE; `renderSharedDdl` (`agent/sharedDdl.ts`) lists the tables for the brain under *From <Source> (read-only · access until …)* with the rule once; `data_query` attaches a grant's tables ONLY when its statement names one (`namesTable`, whole identifiers), after `recordRead` wrote the `read` line with the real statement (a grant that ended meanwhile answers the brain `CHAT_DOOR.ended`); `scratchRun(appId, statements, { attach })` creates them UNTYPED on the throwaway copy; `data_propose_write` never dry-runs a shared name on the reader's copy and nothing ever attaches to a dry run (since PR-5 a batch naming one takes the chat's cross-app path — below). The host kit's page swaps the chat door's modules and the data lane out (`apps/host/vite.config.ts` → `src/stubs/`: `chatRouter`, `laneTools`, `accessProposeTool`, `accessCard`, `AccessCard`, and since PR-5 the cross-app card's `accessWriteCard` and `AccessWriteCard`) — no kit brain can open the door, since every kit binding pins the host brain tool-free or the demo brain; the scheduler door, the Worker's dump job and the materialisation stay. **The scheduler door** (`schedule/appThink.ts` `sharedFor`, composed in `executors.ts`): persisted *also while I'm away* grants only, recorded once per step (the tool-free step; since PR-4 the host-native agent records a grant only when a `data_query` names its table — *Host-native jobs* below), rendered after the `Schema:` block (the host's lines outside the delimiter) and inside the one delimiter after the step's own fences under ONE `maxRows` budget. **The brain's ask**: `agent/accessProposeTool.ts` (`access_propose {purpose, hints?, access?}` — since PR-5 `access: 'write'` asks to change rows, hashed with the hints at both sites, offered on the data and answer lanes and in the builder set under the ask ladder's rungs, answered at the call — a preview app (`appMayUseAccess`), the Settings switch, the mute, a decline by hash, one pending, one per turn) stages `agent/accessCard.ts`'s card on `meta.access` (re-validated on read, dropped when its app is not the thread's); `access/AccessCard.tsx` (*the agent asks:* · the sheet's own title · the quoted purpose · *review* / *not now*) calls `startUserAsk(threadApp, { ask })`, which parks anew with the ask's hash and `askedIn: 'chat'` (the sheet reads "asked in <Reader>'s chat:" and offers *don't allow*), seeds *for a day* when the reader is closed, and answers *answer the open question first* under the yield rule. **The disclosure**: `egress.ts` exports `chatBrainRoute` (pinned equal to the real `createDirectBuilder` route) and `chatDoorOpen`; the sheet's egress block gains the chat line where the door can open and the away line names the scheduled *ask <Reader>'s AI*. Threat surface: `docs/security/threat-model-delta-access-doors.md` (model v3.9; R-71/R-78 extended, R-85..R-88). *(2026-10-13, TASK-20261013-rail-chat-access: the chat door opens only on a data-lane turn, so the router's classifier is now told what other apps share with the reader — one *Shared with this app* line from `sharedSourceSummaries` (the same `materialise` admission, names and granted columns only, every authored name folded to one line), filled only where the door itself would open; before it, a granted question was answered with a clarification and the door never opened.)*

**The wire (TASK-20261010-host-broker PR-3, ADR-0076 §4–§8, §10; spec 1.1 → 1.2).** The access request gains three ops — `write {grantId, sql, params?}` · `refresh {grantId}` · `discover {hints?}` — and the ask gains `access?: 'read' | 'write'`; the response gains `write {changes}` · `refresh {fresh, reason?}` · `discover {candidates}` and the view's `tables[].write?`, `kv?`, `refresh?` written only when set; the grant record is v2 (`columns` the GRANTED columns, `withheld` the unticked ones, `write` per table, `kv` and `refresh` per grant, `access` derived, `provenance: 'chat'`; every default omitted, `canonicalAccessGrantIntent` reads absent ≡ default; a 1.1 hub holds a v2 row unreadable — fail closed); the log entry gains `wrote` · `undone` · `refreshed` with `via`, `authority` (`permission` · `approval` · `task`), `changes`, `undoId` and `ACCESS_REFRESH_REASONS`; the undo journal `accessUndo:<targetAppId>` holds ROWS, never SQL (`accessUndoEntrySchema`); feature detection is the 1.1 fallback — a 1.1 host answers the three ops `MALFORMED` with the `requestId` recovered, no host-ready key is added; fifteen codes (`ACCESS_WRITE_REFUSED` · `ACCESS_BUSY` · `ACCESS_REFRESH_FAILED`); the `ACCESS_MATERIALISE_*` caps move into the protocol and `access/limits.ts` goes. **The Write Broker** has a pure half, `packages/db/src/brokered-write.ts` — `parseBrokeredStatement` (a small tokenizer: ONE plain `INSERT INTO t (cols) VALUES …` / `UPDATE t SET … WHERE …` / `DELETE FROM t WHERE …`, literal or placeholder values, simple WHERE terms; any other token refused BY NAME), `tableFacts` (a real rowid table with no trigger — TEMP ones included — no TEMP object shadowing its name, no column named `rowid`/`oid`/`_rowid_`, no `ON CONFLICT REPLACE`, no foreign-key action, no CHECK over an unshared column; a DELETE only on a fully shared table), `planBrokeredWrite` (in the Worker on a FRESH export: every named column ⊆ the granted columns minus generated minus masked — the three oracles closed from the schema, never a row's value; every literal through `findRecordCredential`; a `forPlan` scoped copy; a dry run inside `BEGIN … ROLLBACK` whose captured rows meet the apply's cell rule early; counts out, no row), `applyBrokeredBatch` (SYNCHRONOUS on the live handle: `tableFacts` again, `BEGIN IMMEDIATE`, per-apply-named TEMP capture trigger + table, the statement, the captured rows walked under their columns, the drop, `COMMIT`; a `committed` flag with `ROLLBACK` in `finally`) and `buildUndoStatement` (the inverse REBUILT from the structure with bound parameters and the `after` guard) — and an engine half, `access/writeBroker.ts`: `brokeredWrite` (strict mode — `stillWritable` at the dequeue and again after the plan, the live-entry cap, the seat, `putAccessUndo`, the `wrote` line at once, the cache clear, the doorbells; the refusal map to `ACCESS_WRITE_REFUSED` / `ACCESS_BUSY` / `ACCESS_NOT_GRANTED` / the read's drift), `applyApprovedWrite` (own mode for `executeApprovedWrite`'s two callers — the seat's `own` variant: the DML belts only, no facts, no capture, NO journal and NO line in PR-3, `data-changed` to the app's own frame; since PR-4 it captures and journals for an undo — *The task write authority and own writes* below) and `undoBrokeredWrite` (`via: 'user'` — the steps re-validated against the live `table_xinfo`, reverse order, any statement ≠ 1 row rolls the whole undo back, `markAccessUndone`, the `undone` line, every live reader rung). **The driver seat** (`packages/db/src/driver.ts`): `brokeredWrite(namespace, input)` is the ONLY way onto the handle for a brokered write; a per-namespace transaction record (the frames an app's own `BEGIN`/`SAVEPOINT` opened; `COMMIT`/`END`/`ROLLBACK` close every frame, `RELEASE` down to its savepoint; cleared whenever the connection reopens — `persist`, the `export` frame, `runImport` — and on a commit or rollback SQLite answers "no transaction is active") answers `busy` before the handle is touched, and `inTransaction(namespace)` READS it without touching the handle — the broker asks it before the plan's fresh export, since sql.js `export()` would discard the app's open transaction and clear the record (the seat's `BEGIN IMMEDIATE` stays the belt); the db index no longer exports the raw-handle seats — the apply is the driver's seat; `onNamespaceWrite`/`subscribeWrites` is the write signal, raised in `handle()` after a row-modifying `exec` with changes, a frame's `kvSet`, an `import` and a brokered write — never from the host's own `kvSet`/`kvGet` seat, a read or `markDirty`; the userdb FACADE forwards the seat under the tombstone and re-subscribes its listeners across `importUserDb`'s inner swap; `scheduledDbDriver` answers `FORBIDDEN_STATEMENT` as data; the `instanceId` mechanism is retired. **The copy** (`scoped-read.ts`): `withheld` columns withheld like credential-named ones, `driftOf` over `columns ∪ withheld`, `snug_kv` kept under `kv` and filtered row by row through the ONE credential walk over the PARSED value (credential-named and `snug:` keys, non-JSON values dropped), the `sqlite_sequence` belt, `scopeCopy` answering `ScopeCopyReport { ok: true, masked }`. **The refresh engine** (`access/refresh.ts`, the scheduling clause above): three gates (`allows('schedule')`, a `schedulerState` row, not paused), the cooldown stamped AT DISPATCH, the pre-dispatch ceiling check over the file's day, `requestedBy` folded to one line, the `refreshed` line with a reason from the fixed set BEFORE the answer, no `summary` on the wire; the service's `refresh` reaches it through ONE lazy edge (no top-level cycle). **The doorbells** (`access/doorbell.ts`): `armDoorbell()` once per open file turns the driver's signal into `access-source-changed { grantId }` to every live reader (per-namespace 2 s coalescing; a `kv` signal only to `kv` grants), the service rings `access-read { grantId }` to the source's live frame after every recorded read, the broker rings `data-changed { table }` to the target and `access-source-changed` to the other live readers (every reader after an undo) — ids only, never a row, a value, a name or a count. **Discover** answers a class (`none` · `one` · `several`) from the same gather `request` uses, cached per reader 60 s, nothing recorded. **The consent sheet v2**: the chips stay on the default path; *choose columns…* swaps them for pre-ticked per-column boxes (a sensitive column a disabled *never shared* box); the write toggle `access-write-<app>-<t>` and the `SourceOptions` row (`access-kv` *settings & notes*, `access-refresh` *fetch new data first*) under one *more options…* disclosure that opens by itself when the ask carries `access: 'write'` or a renewal carries a seat; the undo note under a ticked write; no egress line for write or refresh; `createGrantFromDecision` writes v2 with defaults omitted and `provenance: 'chat'` for a chat ask. **The history**: `wrote` / `undone` / `refreshed` rows with the who rule (*you* for `via: 'user'`), *what it changed* behind the disclosure, *undo* behind the inline armed confirm (`undoArm`: "put 3 rows in transactions back as they were before this change? (if Ledger changed them since, nothing happens)"); `GrantRow` gains a write badge and NO second act (MUST 17); the SDK gains `write` · `refresh` · `discover` · `onSourceChanged` · `onDataChanged` · `onRead` (the embedded hooks block untouched at PR-3; PR-6 carried all eleven into its section 7); KB 87 v2 and KB 85's *a fetch another app asked for*. The chat door stayed READ-ONLY in PR-3 and PR-4 (D-PR4-1 moved its cross-app write through the card and the *fetch* affordances to PR-5, which landed the write and *fetch new data first* for the chat and the scheduler and cut the source's *fetch now* — below); the kit page's ceiling was settled by a cut (D-PR3-28: the dead prompt files out of the kit, `apps/host/src/plugins/drop-prompt-files.ts`). Threat surface: `docs/security/threat-model-delta-access-writes-refresh.md` (model v3.10; R-74 amended, R-76/R-86/R-87 closed, R-89..R-97).

**Host-native jobs (TASK-20261010-host-broker PR-4, ADR-0076 §9).** An *Ask [app]'s AI* step that carries `tools: true` (*let it look things up*; an internal `app-think` seat, absent ≡ tool-free) is ONE agent turn the host runs itself — the app never opens. `schedule/executors.ts` runs the gates first, in the production composition (`brainRouteFor: chatBrainRoute`): the demo brain or a keyless BYOK brain → `refused` with `blockedBy: 'brain'`; for a tools step, a route with no data lane (`!chatDoorOpen` — the host, subscription and WebLLM brains) or an app holding a sidecar fact (`appHasSidecarFact` — the tool loop has no R-9 egress scrub) DEGRADES to the tool-free step with `tools.unavailable: 'brain' | 'sidecar'`; otherwise `schedule/appAgent.ts` `executeAppAgent`, reached through a LAZY import — the host kit swaps the module for a stub that rejects loudly (`apps/host/src/stubs/appAgent.ts`; `kitDeadLanes.test.ts` pins the swap and the invariant that every kit brain is refused or degraded first). The agent reads the route once more immediately before it builds its adapter (the keyless gate, the data lane, F15's endpoint confirm; a config `adapterKindFor` would route anywhere else throws), then makes the fifth `runAgentTurn` call: over `agent/gatedAdapter.ts` `gatedAdapter(createTurnAdapter(config, 'app'), …)`, which asks the day's AI ceiling on EVERY `complete()` and answers `CAPPED` without calling the brain (a call counts only when it is delegated; F15's `CONSENT_REQUIRED` is un-counted); `maxIterations = APP_AGENT_MAX_ROUND_TRIPS` (10); `capToolCalls(…, APP_AGENT_MAX_TOOL_CALLS)` (8 — one counter over the three tools, `agent/dataTools.ts`); `cache: true`; `onEvent` read only for its own accounting (a scheduled run has no inspector — its spend is the run's `calls`). Its system is `buildHostSystemPrompt({ scheduledAgent: true })` — `10-host-identity` + `50-scheduled-agent` (+ `95-platform-desktop` on the desktop, read through `agent/transport.ts` `promptPlatform()`) — with the app's runtime contract as the END suffix, never layers 45 or 40; its first message is the tool-free step's context with the shared tables by NAME only (`renderThinkContext(…, withSharedRows: false)`), the connections it can fetch through by slot, and the question. **The tools**: `data_query` (the app's own data; a shared table is attached, and its `read` line written, through a lazy `SharedTablesSeat` only when a statement names it — the chat door's rule — and the first recorded read TAINTS the turn); the scheduled `data_propose_write` (its own definition, `prompts/tools/data-propose-write-scheduled.md`: one statement, values written in, no `params` seat; admitted through `gateProposal`; at most three on the RUN, counting what earlier steps pooled — `StepContext.proposalsSoFar`; shared tables refused; under an armed schedule an item `ownCapturable` refuses is answered as waiting for the user's OK); and `fetch_connection` (`agent/fetchConnectionTool.ts`, prompt `prompts/tools/fetch-connection.md`): the input is exactly `{connection, path, query?}` and no method can be expressed — every call is a GET with no body; a connection whose frozen ceiling is one host resolves symbolically (ADR-0026), a multi-host (OAuth) one composes `https://<apiHost><path>` from the ONE API host its APPROVED requirement declares, and the tool asserts `isHostAllowed` itself before the executor, whose ADR-0026 guard covers only symbolic URLs (ADR-0026 is amended by ADR-0076 §9 for this tool alone); refused by name before the executor — a network-barred app, an unapproved row, a sidecar or LAN-class row (the deps carry no `sidecarFetch`, `lanFetch` or private-http policy at all), a row with no single address, a `path` outside `^/(?!/)[!-~]*$` or holding `?`, `#` or `\`; refused for the rest of a tainted turn; the day's NETWORK counter asked before each call (`onNetCall`, never through the AI-first `wouldExceedCeiling`); a 20 s request bound, the turn's signal on the request; every returned string through `scrubOrWithhold(…, 'deliver')`, the answer framed by `renderProviderResult` within `FETCH_CONNECTION_MAX_CHARS` (16,000). GET-only is not read-only — an API that acts on a GET can be driven by what was fetched or shared; the reach is the app's approved hosts, eight calls and the network ceiling, and every connection used is named on the result (`tools.fetched`). The agent stops itself `APP_AGENT_DEADLINE_MARGIN_MS` (30 s) before the queue's bound (`StepContext.boundAt`) and answers WITH what it spent; a step that still loses the race has its calls folded into the day when it settles. The stored answer is the final round's text, `store`-scrubbed; the step's host facts ride the run row (`tools {used, fetched?}`, `saw`; `capped: 'ai' | 'net'` is in memory only and names the run's capped reason). The surfaces say it before a result has to: `schedule/askBrain.ts` `askBrainFor` (`tools` · `no-tools` · `blocked`, by the executors' own gates) drives the editor's brain line and the consent's `blockedApps`; the consent names the connections (`fetchableConnections` — approved, not sidecar or LAN, with one address) and the cost (a look-up step costs `{ai: 10, net: 8}` in `floors.ts`, the daily bound and the weekly estimate). Every proposal channel may carry `tools: true` (`schedule_propose` passes it through; `prompts/tools/schedule-propose.md` describes both shapes), never an authority.

**The task write authority and own writes (TASK-20261010-host-broker PR-4, ADR-0076 §9 — ADR-0033's shape, its first arming surface).** A schedule the user lets *make changes on its own* carries `writeAuthority: {rowsPerRun, armedAt, armedVersion}` on its task row (internal, strict, outside `canonicalScheduleIntent` like `enabled`; every surface writes `rowsPerRun: 200`), and the changes its *ask* steps propose to its OWN app's data are made without an OK — never another app's (rule 4′ and spec 1.2 §24.5 item 18 stand: a cross-app item only waits), never a connected call. **Arming** is the user's tick alone: offered only when a step asks an app's AI and every non-reminder step names that ONE app (`schedule/taskShape.ts` `armableAppOf`), off on every mount and seeded from nothing but the editor's own *changes it suggests:* choice; the four consent hosts (the editor, the sheet, the chat's schedule card, the suggestion strip) arm through `EnableConsent.tsx` `armIfTicked` → `schedule/acts.ts` `armTask`, only after the one writer created the schedule, and a refused arming is said (`NOT_ONE_APP`; `RESERVED_ID` for a task id that spells the approvals' bucket; an app whose install time is ahead of the device's clock). An existing schedule's save goes through the consent when it moves to *make them on its own* or when an armed one WIDENS (`taskShape.ts` `widens`: its steps by schema-parsed canonical JSON, its owner app, a shorter minimum interval) — else that save disarms it. **Disarmed** also by the app's version changing from any source (the fan-out above, and the walk's `armedVersion` belt for a version that arrives by a trusted pull), every untrusted import (`disarmed: {reason: 'imported'}`, counted in the import report's `disarmedTasks`), deleting the app, the row's act *stop making changes on its own* (`disarmTask`) and Settings' *stop every schedule making changes on its own* (`disarmAllTasks`); a disarm the user did not perform leaves the `disarmed` trace and the attention line *no longer makes changes on its own — …* with *review*. Kept across pause and off/on — nothing is made meanwhile. **The walk** (`schedule/applyArmed.ts`) runs at the queue's pooling point — after every step, BEFORE the run row is written — for a schedule that was armed when the run was claimed, on a run that ended with no abort, over the items of `ok` steps only: the authority re-read (`stillArmed`) → the items partitioned by `ownCapturable` (a function, arithmetic, a conflict clause or no WHERE → held `cannot-undo`) → `inTransaction` (`busy`) → the capturable items re-dry-run IN ORDER on one scratch copy (those fresh counts are the truth) → the longest prefix within `rowsPerRun` (the rest `over-limit`; a prefix whose fresh counts are all zero never reaches the seat) → ONE `applyOwnWrite` call, its `stillArmed` read from the FILE after the last await, immediately before the seat (the run not aborted; the task present, on and unpaused; the same `armedAt`; the app at `armedVersion` and installed before the consent; no global pause) → the claim row rewritten with the run's `applied` group in the same tick as its undo entry (`onCommitted`). One verdict per item, by index; the held reasons are ONE table (`SCHEDULE_HELD_REASONS`: `busy` · `changed` · `cannot-undo` · `full` · `failed` · `over-limit` · `stopped`), each worded on the result page (`HELD_WHY`); the pre-seat awaits race the run's signal, whose abort seat stays live until the walk is done (an abort holds every armed item `stopped` and the run folds `interrupted`). The model never sees a change made. **The own writes** (`access/writeBroker.ts`): `applyOwnWrite` asks `inTransaction` first, the bucket rule (`ownUndoBelongsIn`) before any seat, room in the bucket before the seat (a schedule's full bucket holds the change `full`) and `stillArmed`, then makes ONE call of the driver seat's CAPTURE variant (`packages/db/src/brokered-write.ts`, `{ own, capture: true, caps, expectChanges, requireUndo, admit }`: plannability decided for the whole batch before any transaction under `tableShape` and an own column rule — never `tableFacts`, whose rules are reader oracles; `sum(changes) ≤ caps.maxChanges` over the call; `admit` — the bucket rule ∧ `ownUndoEntrySchema.safeParse` of the exact entry — asked before `COMMIT`, and under `requireUndo` a no rolls back `cannot-undo`); after the commit the entry, the caller's record, the read caches cleared, `data-changed` to the app's own frame and `access-source-changed` to every live reader of its data — never a history line — and nothing after an ok seat turns it into a refusal. `applyApprovedWrite(db, proposal, {via})` is now `executeApprovedWrite`'s path for the chat card (`via: 'chat'`) and the result page (`via: 'user'`): the class guard, `inTransaction`, the drift halt, then the same engine under the approval bucket with `requireUndo: false` (a no commits `undoable: false`; a batch the capture cannot plan, or one previewed over 200 rows, runs whole through the bare `{ own }` seat — an approval is never refused for its size). `undoOwnWrite` reverses an entry through the core the strict undo shares (`reverseEntry`). **The own journal** (`packages/protocol/src/own-undo.ts`, internal; `packages/db/src/userdb/own-undo.ts`): `ownUndo:<appId>:<taskId>` per armed schedule — ≤ 20 live entries, it refuses rather than evicts — and `ownUndo:<appId>:approval` for the user's approvals — never refuses, its oldest live entry gives way; ≤ 256 KiB a row, the access journal's step schema and 64 KiB entry cap reused, rows never SQL, seven days; swept with the schedule and with the app, dropped by an untrusted import, kept on a trusted pull and in every export and push; `clearScheduleHistory` keeps a run whose changes still wait or whose undo is still live. **The run row** gains internal, omit-default seats — `applied` (the schedule's one group a run), `approved` (≤ 3 changes the user applied from the result page), a waiting item's `held`, a step's `inOpenApp` · `saw` · `tools` · `blockedBy`; `fitRunRow` and the M17 row never drop `applied` or `approved`, and only the untrusted import strips them; a pre-PR-4 reader refuses a row carrying a new seat (fail closed). **The surfaces**: the chip *makes changes on its own* on the schedule's row; the result page's *changes it made* section above *changes waiting for your OK*, one host line per step (`stepFacts`: where it ran, what it read with access, what it looked up) and *stop* once under the header; the schedule's changes list (`schedule/ScheduleChanges.tsx`, read from the journal — never the runs — at the top of the schedule's history, reached by `/schedule?history=<id>`); `resultFacts` after the AI's words in the feed, the history and the notification; one undo act for every own change (`access/OwnUndoAct.tsx`, its words `access/copy.ts` `OWN_UNDO`); and the chat card's undo (`agent/copy.dataWrite.ts` `DATA_WRITE_CARD`; `metaToDataWrite` re-admits `outcome` and `undoId` only from their shapes, and a card naming an app other than the thread's is dropped on rehydrate). Threat surface: `docs/security/threat-model-delta-task-write-authority.md` (model v3.11; R-88 closed, R-98..R-110).

**Discovery, declarations and the chat's change to another app (TASK-20261010-host-broker PR-5, ADR-0076 §2, §6, §7, §11 and two decisions §1–§12 did not make; spec 1.3, STAGED for the owner's push after the merge).** **The access declaration** (`packages/db/src/access-wants.ts`, pure and total — no DOM, no throw): `extractAccessWants(html)` reads ONE quoted `<meta name="snug:access-wants" content='[{"purpose": …, "hints": …}]'>` — at most `ACCESS_WANTS_SCAN_MAX_UNITS` (65,536) UTF-16 units from offset 0, ending at the first U+0000 and at the first `<script`, `<style`, `<body` or `</head` outside a comment, five entities decoded, ≤ `ACCESS_WANTS_MAX_BYTES` (2 KiB), `accessWantsSchema` (≤ 4 entries), every string well-formed; anything ambiguous is none, never a refused install. `userdb/access.ts` `writeAccessWantsFor` — called by `insertVersion` with the version it inserts, reading only a TEXT cell — writes `accessWants:<appId>` as canonical JSON or deletes it, and `rederiveAccessWants` runs on EVERY import, whatever its origin (every row deleted, then re-derived), so a file's own row is never read; `getAccessWants`/`listAccessWants` are the reads. The shared install preview mounts `access/AccessWantsNote.tsx` over the bundle's HTML in memory (one sentence, `ACCESS_WANTS.preview`, then the first purpose quoted after *what Budget says it's for:*, every name in `<bdi>`); KB 87's *Saying what your app would like to read* teaches it (declare AND ask, with the same purpose and hints). **Discovery** (`access/pairs.ts` `listPairSuggestions(db, now, {readerAppId?, found?})` over `relevance.ts`'s `registryTables`, `tableTierTables` and `rankPairs`): from declarations only — a reader that may use access, not muted, with asks on, never a `share` or imported app; a source with a registered table (the registry DDL parsed totally, each app in its own try/catch — no runtime exported, no `describeAppData`), no WhatsApp fact, never `share` or imported; admitted only on a TABLE-tier match (an exact hint table, or a hint word equal to a whole `_`-token of ≥ 3 characters); excluded when any grant that is not revoked joins the pair, for a declined want, and for a pair answered *not offered* this session (a memory cleared on the library revision); deterministic. Three surfaces read it: Settings' *apps that could work together* (≤ `PAIRS_MAX`, 5), the Hub tile's *could read Ledger's data — review…* sibling and the reader's ⋈ pair act. A tap calls `startUserAsk(reader, {declared, source})` (`access/userAsk.ts`): it re-reads the declaration (deep-equal, else `{kind: 'not-offered', reason: 'gone'}` and `CONSENT_UI.changedSince`), describes only the pinned source (`consent.ts` `collectSource`), dismisses an older pending ask of that reader, answers `{kind: 'answer-other-first'}` without parking under the yield rule, and parks `askedIn: 'declared'` with `tableTierOnly` and the want's hints — the sheet quotes the purpose after *what Budget says it's for:*, ticks only table-tier tables, offers *don't allow* only when the want had hints (recording its `accessRequestHash`), and the grant persists `ACCESS_SHEET.declaredPurpose` with provenance `user`. Every ask started from host chrome settles visibly on `access/AccessActLine.tsx` (`role="status"`; the state held by the surface's `useAccessAct`, so it outlives an act an allow removes). **The source's offer** (`access/AccessOffer.tsx`): *let Budget read Ledger…* → `startUserAsk(reader, {source, offer: true})` → the one sheet pinned to the source, titled *let Budget read Ledger's data*, `canChange={false}` through `SourcePicker` and `TableChooser`; `carryOut` refuses a decision carrying `write` on a pending marked `offeredBy: 'source'` and writes nothing. **The Hub tile** (`access/AccessTileBadge.tsx` `useHubAccess`; `grants.ts` `foundGrants` + `accessCountsByApp`): visible host words after `.tile-sub` in both tile branches — *reads 1 other app · read by 2 apps*, distinct apps by live grants either way — re-read on the access and library revisions and by one timer at the nearest expiry (≤ 24 h); otherwise the *could read* sibling. **The imported marker** (`packages/db/src/userdb/app-provenance.ts`; the strict internal `appProvenanceSchema` in `packages/protocol/src/app-provenance.ts`, outside `json-schemas.ts`): an UNTRUSTED import drops every incoming `appProvenance:<appId>` row and marks `{imported: true, at}` on every app whose identity — `install_source` plus every `(version, pinned, sha256(storage-class-tagged html))` — differs from this hub's copy (`hashAppIdentities` runs before the import's snapshots, `markImportedApps` after the reconcilers); `readAppProvenance` fails closed; `deleteApp` sweeps; a trusted pull keeps. `access/provenance.ts` `importedMarkerOf` gives the `'imported'` kind, which overrides every install source on the consent sheet (*arrived with a file you imported on 3 Oct · Snug can't tell who made it*). **The history carry** (`packages/db/src/userdb/history-carry.ts`; the prune core `userdb/access-log-prune.ts` `pruneToFit`, shared with `appendAccessLog`): `importUserDb(bytes, {trustedOrigin, carryHistorySince})` carries the snapshot of this device's `accessLog:*` lines into the candidate (`carryAccessHistory` — the natural key `(at, kind, grantId, readerAppId)`, strict, a source the winner holds, a carried `wrote` line without its `undoId`, the max count on a match, carried lines giving way first) and puts this device's revoked rows back over it (`applyTombstones`), answering `report.history {carried, dropped, restopped, rewritten}` only when asked; `UserDb.carryFromImage(bytes, {since})` does the reverse onto the live file in one transaction and never throws. `sync/loop.ts`: `pullMerge` passes `lastSyncAt` — stamped at the instant of the image both sides agreed on, a push's export, a pull's pre-import — and anchors `SYNC_UNANCHORED_HASH` (keeping the previous `lastSyncAt`) when the history moved, so the next tick pushes; `pushLocal` carries the origin's lines with `since: null` before it builds the payload; an optional `beforeSwap` runs before every pull's import. The undo journals follow the winning image; `state/sync.ts` bumps the access revision after *keep this device's copy*'s carry. **The chat's change to another app** (§2, §5): `materialise.ts` marks `MaterialisedTable.write` only for the chat caller on a `write` table (never `snug_kv`); `sharedDdl.ts` `renderSharedDdlParts(set, now, {changes})` — only a `data_write` turn passes `changes` — appends *· can be changed* and swaps the closing rule for `CHAT_DOOR.changes`, and `intentContext` never lets the table block's cap cut the closing. `dataTools.ts`'s chat path, in order: the scheduled refusal, writable-first (today's read-only sentence byte-identical), one statement, values written in, the alias as the DML target, `isPlainSqlText` on the raw text, `renameDmlTarget` (`packages/db/src/brokered-write.ts` — the head's identifier only, refused forms by rule, the output re-parsed twice; a parser rule answered in the app's words), `isPlainSqlText` on the renamed text, busy, the counting `recordRead` line with no statement, the seat's `planWrite`, no card for 0 rows or a change too large to undo, ONE card a turn through `onAccessWriteProposal`. `access/chatWrite.ts` — imported only by `agent/laneTools.ts` and `agent/accessWriteCard.ts`, so outside the kit graph — holds `planChatWrite` and `writeChatApproved` over `writeBroker.ts`'s `brokeredWriteCore` (plan and apply phases; the frame's `write` maps it through `wireRefusal`, its wire bytes unchanged), answering one `why` of `busy · drifted · ended · not-allowed · refused · waiting · gone · failed`. The card: `agent/accessWriteCard.ts` (`meta.accessWrite` — `metaToAccessWrite` re-admits it only whole; `approveCrossAppWrite`) and `access/AccessWriteCard.tsx`, rendered by `views/ChatLog.tsx` — the host's lead, *would change 3 rows in Ledger*, the AI's summary quoted, the statement in `<code dir="ltr">`, *apply to Ledger* / *cancel*; once applied *changed 3 rows in Ledger* with the live undo state from `listAllAccessUndo` and *open Ledger's access*, which opens `<AccessSheet focus="history">` in place. `metaToDataWrite` is allow-list strict; `useBuilderChat` applies under `approvalsInFlight`, reads the thread through a ref, re-reads the message before persisting, and rehydrates cross-app cards in a second pass only for threads holding one. The untrusted import drops every unanswered `schedule`, `dataWrite`, `accessWrite` and `access` card by its PARSED key, judged by the answer vocabularies of `packages/protocol/src/chat-cards.ts` (`dropImportedCards`), clears a meta that does not parse and drops the host-voiced fetch facts. ***Fetch new data first*** (§6): `access/fetchFirst.ts` — one function, lazily imported at both call sites — lists the caller's admitted grants with `refresh` (`service.ts` `refreshableReads`; a schedule's also `unattended`), one per source, at most `REFRESH_FIRST_MAX_SOURCES` (2), and asks each in turn through the service's host-only `refreshFor` — never `refreshSource` directly. `refresh.ts` gains the doors' options (a signal, the run's spend, no fold), one flight per source that every door joins, and the abort seam; `access/refreshRuns.ts` is its leaf store (one entry per refresh across its handovers, `cancelRefresh`, `abortAllRefreshes('reset')`, `abortRefreshesFor`, the reset epoch and the swap latch). A cancelled LIVE dispatch is HELD (`schedule/runPlacement.ts` `holdDelegatedRun`/`releaseDelegatedRun`, `DelegatedRun.cancelled`) — refusing, counting, the access door closed — until its result or its original deadline. `RunningChip.tsx` draws one fetching chip (`data-testid="fetching-chip"`, *fetching in Ledger*, *+N*, *cancel* out of sight or *stop waiting* in the open app), and `DELEGATED_CONFIRM.afterFetchBody` words the sticky ask after a fetch. The scheduler: `app-think` gains `refreshFirst?: true` (internal, inside `canonicalScheduleIntent`, stripped by every proposal channel through `enableProposedTask.ts` `withoutUserOnlySeats`); `executors.ts` fetches after the brain gates and before both branches under a two-clock budget, re-asks the AI ceiling after any fetch, merges the fetch's calls into every outcome and records the step's `fetched` facts, which `stepFacts` (`copy.result.ts`) words; the editor's tick (`STEPS.fetchFirst`), the consent's row (from `schedule/fetchFirstFacts.ts`) and `floors.ts` (the step counted as `REFRESH_FIRST_MAX_SOURCES` × an app-run). The chat: `run/ChatFetchToggle.tsx` in RailChat's composer row (shown where the chat door is open and a chat-usable grant carries `refresh`), `send(text, wire, {fetchFirst: true})` consumed only when the turn opens the data door (`agent/chatFetch.ts`), the outcome persisted as STRUCTURED facts on the user's row (`meta.fetched`, `chatFetchFactsSchema`) and worded on read (`FETCH_FACTS`), with one host line for the brain; *stop* during the fetch stops the whole turn. **The kit**: ten modules swapped (the cross-app card's two join PR-4's eight), and the scheduled agent's three prompt files dropped from the page (`KIT_DEAD_PROMPTS.exact`, D-PR5-16) — 2,692,408 B against the 2,750,000 B ceiling. Threat surface: `docs/security/threat-model-delta-access-discovery-and-chat-write.md` (model v3.12; R-77 closed for new imports, R-111..R-122).

## Build thread sessions — a turn belongs to its thread, not the view (TASK-20260903, ADR-0062)

Before 2026-09-03 a turn lived in `useBuilderChat`'s component state and a route change's unmount aborted it.

**Now:** `apps/playground/src/agent/threadSessions.ts` is a module-level registry of per-thread sessions (one `createStore` each, the same hand-rolled store the theme/mode/rail use). `useBuilderChat(threadId, …)` keeps its public API but resolves the thread's session and writes to it **by reference** from the `send()` closure, so the turn keeps streaming after every view is gone and a re-mounted view finds the live turn (hydration from the DB runs once per session, never over a streaming one). **The only abort is the user's explicit stop** (`stopThread`) or a user-DB swap seam (`resetThreadSessions` — called at import/pull, backup restore, recover-fresh, app delete and thread delete; the module doc lists them, per lesson 2026-08-20). The run view's think panel merges the session's builder round trips with its own per-mount app-frame transport trips (`mergeLlmInspectorStates`, after reduction), so a chat turn that kept running while the user was elsewhere is still fully inspectable on return. The inspector state lives on the session too: still **in memory only** (AC14 re-asserted at the byte level across a navigation round trip), still redacted, still bounded per session, and idle sessions are evicted LRU beyond `MAX_IDLE_SESSIONS` (a busy one never is). Several threads may be in flight at once — the busy guard is per thread; the hub server's per-thread 409 lock is unchanged and unaffected.

**Surface:** `state/buildThread.ts` is the per-tab active build thread (same `snug:thread` sessionStorage key, so an existing tab keeps its thread). The hub's create bar **mints a fresh thread** before handing the idea over — before this, an idea typed on "your apps" continued whatever thread the tab held and silently became an *edit* of the app it was pinned to. `views/ThreadSidebar.tsx` lists every thread in the user file (build and run-view threads alike; label = title → pinned app's name), badges the ones in flight, and offers switch / `+ new` / rename (`upsertThread` title) / delete (`db.deleteThread`: the thread row and its messages, pinned rows included, **never the app** — `resolveMainThread` then falls back per its own rules). Below 760px the list is a collapsed `<details>` above the chat. The header's **build** link opens a NEW conversation unless the current one still has a turn in flight (`openBuildMenu`): a finished build is history, one click away in the sidebar. The inspector renders **newest round trip first** on both surfaces — the latest progress is always in view, and nothing auto-scrolls.

## A change asked for in chat is a transaction (TASK-20261221-proven-updates, ADR-0082)

A turn on an existing app edits a DRAFT (`agent/artifactSink.ts` `beginDraft`); at its end `commit()` runs the static checks, the start-up check and ONE `saveAppVersion`, serialised per app. The check (`run/rehearse.ts`) boots the candidate in the page's one hidden `SnugAppFrame` (`run/RehearsalHost.tsx`, mounted beside `ScheduledRunHost`; same sandbox and CSP, the runner's boot reporter added by the playground through `injectBootReporter`, nothing answered, no live-host registration) on a throwaway copy of the app's data, and holds it only for a start-up failure the current version does not also show. `BuildResult.outcome` says `changed` or `unchanged` with a reason; a held draft gets repair rounds; the chat shows a stored not-changed notice with retry. `RunView` follows `state/appVersionChanged.ts`'s per-app revision: the user's own chat swaps in place when idle, other sources keep ADR-0045's offer. Each call sends the app whole or works through a map with `app_read`/`app_search` (`agent/contextBudget.ts` from `modelLimits`; tool-free brains in text, `agent/workspaceText.ts`), and `agent/turnHarness.ts` runs the turn as segments with a host-written handoff note under one per-act allowance: a conversation ends when its next request would not fit, or, after two round trips, is past the handoff line and past its own first request by a margin (`endsSegment`), and a provider's refusal for size lowers the budget or ends the turn by name. A failed think's reason leaves the app transport only through `agent/transport.ts` `answerForApp`, scrubbed (ADR-0082 §13). Proven in a browser by `apps/playground/e2e/proven-updates.spec.ts`. Modules: [code-map/playground-agent.md](code-map/playground-agent.md).

## Dependency graph (who depends on whom → whose tests also run)

- `protocol` ← `runner`, `sdk`, `server`, `adapters`, `db`, `knowledge`, `playground` (change protocol → run everything)
- `db` ← `sdk`, `playground` (userdb schema constants come FROM protocol)
- `playground/src/schedule/` (the scheduler, ADR-0074) consumes `protocol` (the shapes) + `db` (the accessors, `getFileId`); `desktop` and `host` inherit it through the source alias — change the engine, the shapes or the accessors → run `playground`, `desktop` and `host`. Since TASK-20261010-host-broker PR-4 it also reaches, through `schedule/appAgent.ts` and the `agent/` modules it composes, `adapters` (`runAgentTurn`), `knowledge` (`buildHostSystemPrompt({ scheduledAgent })` and three prompt files: `system/50-scheduled-agent.md`, `tools/fetch-connection.md`, `tools/data-propose-write-scheduled.md`) and `auth` (`fetch_connection` over `createConnectedFetch`), and the own-write engine in `access/writeBroker.ts` over `db`'s capture seat and own journal (`brokered-write.ts`, `userdb/own-undo.ts`) and `protocol`'s `own-undo.ts` — the package arrows below already hold; the host kit swaps `schedule/appAgent.ts` for a stub, so a change there also runs `host` (`kitDeadLanes.test.ts`); since PR-5 those three prompt files are also dropped from the kit page (`kitDeadPrompts.test.ts`). Since PR-5 `executors.ts` also reaches `access/fetchFirst.ts` (lazily) for a step's *fetch new data first*, and `protocol`'s `schedule.ts` carries its internal `refreshFirst` and `fetched` seats.
- `playground/src/access/` (access between apps, ADR-0075) consumes `protocol` (the frames, the records, `record-guards.ts`; since PR-5 the internal `chat-cards.ts` and `app-provenance.ts`), `db` (the accessors, `exportAppRuntime`/`describeAppData`, the pure `scopedScratchRead` its worker bundles; since PR-5 `extractAccessWants` for the preview, `appProvenanceKey` + `readAppProvenance` for the provenance line, and the `getAccessWants`/`listAccessWants` accessors; `agent/dataTools.ts` takes `renameDmlTarget` from `db` beside it, and `state/sync.ts` the loop's history carry) and `runner` (the `AccessHandler` seat); `desktop` and `host` inherit it through the source alias, and the kit's boot imports its `canConstructWorker`. Cross-package impact as TASK-20261010 states it: `protocol` → everything rebuilds; `runner` → playground, server, host, desktop; `sdk` → knowledge's KB≡SDK suites; `db` → sdk, playground, host, host-mcp; playground source → desktop + host (+ the kit e2e on the rebuilt page); the website derives from the spec draft, the schemas, product-vision and `packages/sdk/src/types.ts`. TASK-20261010-host-broker PR-5 adds no published schema byte — its protocol shapes are internal (`chat-cards.ts`, `app-provenance.ts`, `schedule.ts`'s seats) — but its db seams (`access-wants.ts`, `userdb/app-provenance.ts`, `userdb/history-carry.ts`, `sync/loop.ts`, `brokered-write.ts` `renameDmlTarget`, the import's card drops) run `db` → playground, host, desktop, and its kit swaps run `host` (`kitDeadLanes.test.ts`, `check-host-kit`).
- `knowledge` ← `server`, `playground`, `desktop`; `sdk` dev-depends on it (the KB≡SDK sync suite)
- `adapters` ← `server`, `playground`, `desktop`, `host` (browser-direct byok/local and the Responses route on the user's ChatGPT plan; `desktop` and `host` carry the playground source that constructs them) — change `adapters` → run all four
- `runner` ← `playground`, `server`; `adapters`/`db`/`sdk` dev-depend on it (their suites exercise it)
- `auth` depends on `protocol` + `db` (CredentialStore seats on the user DB); `playground` now consumes it (AL-03 wires the connected-fetch executor into the runner's NetHandler seam) — change `auth` → run `auth` + `playground`. `runner` does NOT depend on `auth` (value-blind by lint, R4).
- `desktop` (apps/desktop) consumes the playground SOURCE (vite alias) + ALL seven @snugprotocol packages (protocol/runner/sdk/db/knowledge/adapters/auth per its package.json) — change any of those → run `desktop` too (`pnpm --filter desktop test`, plus `test:rust` and the `gate` script for shell-level changes).
- `host-mcp` (apps/host-mcp, TASK-20260907-binding-b-plugin-host) consumes `@snugprotocol/auth` (DEEP-imported: `dist/net-guards.js` + `dist/scrub.js`, because the barrel reaches `db` and drags in sql.js and the provider registry — 4,368 B against 329,902 B measured) and `@snugprotocol/protocol` (the bundle parser). It serves `apps/host`'s ONE page (`snug-host.html`, ADR-0072 §1) — turbo runs `host-mcp#test` after `host#build` → change either package, or the kit page, and run `host-mcp` too (`pnpm --filter host-mcp test`, then `pnpm --filter host-mcp build`); root `check-host-mcp` sweeps the release bundle for the `SNUG_MCP_TEST_` prefix, builds the plugin tree and starts it.
- `host` (apps/host) consumes the playground SOURCE (vite alias; eighteen modules swapped by resolved path — the starter source, the sql.js locator, the chat's data lane (five modules), the scheduled agent and the chat's cross-app card (two modules), the Claude key's account list `state/anthropicModels` (ADR-0083), and the ChatGPT plan's seven: the keeper `state/chatgptPlan`, `views/ChatgptPlanRows`, `views/ChatgptPlanNotice`, `desktop/ChatgptButton` (with OpenAI's two SVGs), `desktop/ChatgptSignInWait`, `ui/UsageLimitMessage`, and the adapters package's `dist/openai-responses.js` — dead for a different reason than the lanes: no kit platform carries the custody seat, so the mode is never offered there (ADR-0078 §1) and the stubs give the no-seat answers inertly rather than throwing, since boot and the scheduler do reach the keeper; `kitDeadLanes.test.ts` pins all eighteen; a kit size claim is measured with `pnpm --filter host build`, because turbo's host inputs do not cover `apps/playground/src` and a root build can replay a stale page — and the knowledge content module rewritten without the prompt files nothing shipped reads: `skills/` and the store's README, and the scheduled agent's three) + ALL seven @snugprotocol packages, like `desktop` — change any of those, or playground source, → run `host` too (`pnpm --filter host test`, then `pnpm --filter host build` + `test:e2e` on the built page); root `check-host-kit` rebuilds the page twice and reads the runner's built `dist/csp.js` in the e2e.
- `share-relay` (apps/share-relay, ADR-0064) is a standalone Worker with NO workspace dependencies — plain `.mjs`, tested with `node:test`; its only contract with the playground is the HTTP shape in `handler.mjs` and the id/key grammar restated in `apps/playground/src/share/relayClient.ts` (a change to either → run both).
- `website` (apps/website, ADR-0048) is the public marketing + docs/spec site — a static Astro build OUTSIDE the runtime product. It reads the playground source read-only via the same `@playground` alias (`releaseChannel.ts` constants, theme tokens) and derives its docs pages from `docs/spec-drafts/` + `packages/protocol/schemas/` + the whitepaper; drift is gated by root `check-website-sync` (manifest `apps/website/docs-sync.json`, remedy `/sync-website`). Change `releaseChannel.ts`, the spec draft, the schemas, `docs/product-vision.md`, or the whitepaper → the gate names the website pages owed an update. Both the website and the playground deploy to Cloudflare Pages as static direct uploads via `scripts/deploy-web.mjs` (ADR-0054; runbook `docs/runbooks/deploy-web.md`) — production only from merged `main`, hosted-posture invariants (ADR-0013) enforced by the script. **Live since 2026-08-24**: `snugprotocol.org` (project `snug-website`, whose `pages.dev` subdomain is `snug-website-c7z.pages.dev` — Cloudflare suffixed it) and `playground.snugprotocol.org` (project `snug-playground`). The zone's script-injecting features are OFF and read back from the API, which is how ADR-0013's no-telemetry claim is actually falsified — the `cdn-cgi` response grep alone does not prove it.

## External dependencies
LLM providers: Anthropic + OpenAI via `adapters` — browser-direct in byok mode (CORS opt-in header), any OpenAI-compatible localhost endpoint in local mode (Ollama), hub-side in subscription mode, and — desktop only — OpenAI's Responses route on the user's own ChatGPT plan (`POST https://api.openai.com/v1/responses`, `store:false`, `stream:true`, a bearer from OpenAI's *Sign in with ChatGPT* at `auth.openai.com`, never `backend-api`; ADR-0078). Experimental: `@mlc-ai/web-llm` (pinned, playground-only, code-split) runs a small model in-page on WebGPU behind the `?webllm=1` flag — same AgentAdapter contract via a brain OVERRIDE of the configured mode, tool-free build path read through the framed reply (ADR-0082 §6), demo-brain fallback when WebGPU is absent (ADR-0015; GA at 1.2). sql.js (WASM SQLite), OPFS (browser). Hub server: better-sqlite3 stores, openid-client (Google OIDC), @fastify/{cookie,static,cors}. Dropbox HTTP API (example personal sync origin, PKCE public client). No cloud services required for OSS usage.

## North-star (aspirational, clearly not current)
Multi-implementation protocol (non-JS SDKs), true network-offline app runtime (vendored-runtime template — apps currently load React from the CDN allowlist), desktop local hub, OneDrive/Drive/S3 SyncProviders, CRDT multi-device merge, KeyProvider/KMS for cryptographic host-blindness, CI-enforced spec-sync.
