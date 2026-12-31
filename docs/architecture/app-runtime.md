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

## Build thread sessions — a turn belongs to its thread, not the view (TASK-20260903, ADR-0062)

Before 2026-09-03 a turn lived in `useBuilderChat`'s component state and a route change's unmount aborted it.

**Now:** `apps/playground/src/agent/threadSessions.ts` is a module-level registry of per-thread sessions (one `createStore` each, the same hand-rolled store the theme/mode/rail use). `useBuilderChat(threadId, …)` keeps its public API but resolves the thread's session and writes to it **by reference** from the `send()` closure, so the turn keeps streaming after every view is gone and a re-mounted view finds the live turn (hydration from the DB runs once per session, never over a streaming one). **The only abort is the user's explicit stop** (`stopThread`) or a user-DB swap seam (`resetThreadSessions` — called at import/pull, backup restore, recover-fresh, app delete and thread delete; the module doc lists them, per lesson 2026-08-20). The run view's think panel merges the session's builder round trips with its own per-mount app-frame transport trips (`mergeLlmInspectorStates`, after reduction), so a chat turn that kept running while the user was elsewhere is still fully inspectable on return. The inspector state lives on the session too: still **in memory only** (AC14 re-asserted at the byte level across a navigation round trip), still redacted, still bounded per session, and idle sessions are evicted LRU beyond `MAX_IDLE_SESSIONS` (a busy one never is). Several threads may be in flight at once — the busy guard is per thread; the hub server's per-thread 409 lock is unchanged and unaffected.

**Surface:** `state/buildThread.ts` is the per-tab active build thread (same `snug:thread` sessionStorage key, so an existing tab keeps its thread). The hub's create bar **mints a fresh thread** before handing the idea over — before this, an idea typed on "your apps" continued whatever thread the tab held and silently became an *edit* of the app it was pinned to. `views/ThreadSidebar.tsx` lists every thread in the user file (build and run-view threads alike; label = title → pinned app's name), badges the ones in flight, and offers switch / `+ new` / rename (`upsertThread` title) / delete (`db.deleteThread`: the thread row and its messages, pinned rows included, **never the app** — `resolveMainThread` then falls back per its own rules). Below 760px the list is a collapsed `<details>` above the chat. The header's **build** link opens a NEW conversation unless the current one still has a turn in flight (`openBuildMenu`): a finished build is history, one click away in the sidebar. The inspector renders **newest round trip first** on both surfaces — the latest progress is always in view, and nothing auto-scrolls.

## A change asked for in chat is a transaction (TASK-20261221-proven-updates, ADR-0082)

A turn on an existing app edits a DRAFT (`agent/artifactSink.ts` `openDraft`); at its end `commit()` runs the static checks, the start-up check and ONE `saveAppVersion`, serialised per app. The check (`run/rehearse.ts`) boots the candidate in the page's one hidden `SnugAppFrame` (`run/RehearsalHost.tsx`, mounted beside `ScheduledRunHost`; same sandbox and CSP, the runner's boot reporter added by the playground through `injectBootReporter`, nothing answered, no live-host registration) on a throwaway copy of the app's data, and holds it only for a start-up failure the current version does not also show. `BuildResult.outcome` says `changed` or `unchanged` with a reason; a held draft gets repair rounds; the chat shows a stored not-changed notice with retry. `RunView` follows `state/appVersionChanged.ts`'s per-app revision: the user's own chat swaps in place when idle, other sources keep ADR-0045's offer. Each call sends the app whole or works through a map with `app_read`/`app_search` (`agent/contextBudget.ts` from `modelLimits`; tool-free brains in text, `agent/workspaceText.ts`), and `agent/turnHarness.ts` runs the turn as segments with a host-written handoff note under one per-act allowance: a conversation ends when its next request would not fit, or, after two round trips, is past the handoff line and past its own first request by a margin (`endsSegment`), and a provider's refusal for size lowers the budget or ends the turn by name. A failed think's reason leaves the app transport only through `agent/transport.ts` `answerForApp`, scrubbed (ADR-0082 §13). Proven in a browser by `apps/playground/e2e/proven-updates.spec.ts`. Modules: [code-map/playground-agent.md](../code-map/playground-agent.md).
