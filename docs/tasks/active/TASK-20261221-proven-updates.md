# TASK-20261221-proven-updates: a change asked for in an app's chat always lands in the running app — or says exactly why not

- **Status**: planned
- **Owner**: Jeetu (conductor session: Fable 5.2)
- **Risk tier**: high (`packages/runner` is touched — a second sandboxed frame and a host-injected boot reporter; C2 negative tests required)
- **Branch**: `feat/TASK-20261221-proven-updates` (worktree `/Users/jeetu/SnugProtocol/snug-proven-updates`, off `origin/main` @ `d02e433`)
- **Packages touched**: `packages/runner`, `packages/knowledge` (two tool prompts + goldens), `apps/playground` (agent, run, state, views), `apps/host` (stubs / kit-dead lanes only if the kit gate asks), `docs/`
- **Spec impact**: none — no `packages/protocol` schema or frame changes. The boot reporter is host-injected into rehearsal frames only and speaks a runner-internal message, never an app-facing frame. If a slice finds it cannot avoid a protocol change, it stops and records why (C3).
- **Related**: ADR-0006 (runner CSP), ADR-0019 (intent-routed chat — amended here), ADR-0045 (pinned versions, offered updates — unchanged), ADR-0062 (thread sessions), ADR-0066 (tool-free delivery), ADR-0077 (one instance per app; hidden frame); lessons data-loss 2026-09-06 (whole html or refuse); next-steps :86, :136–139

## Spec (what & why)

**The problem.** In the chat beside a running app, "change this app" sometimes does nothing, or leaves the screen on the old version, or swaps in a broken app. Tracing the path (2026-12-21) found four structural gaps, not one bug: (1) nothing checks that a change request ended in a new version — a prose-only or cut-off reply counts as success and the user sees no error; (2) nothing proves new code runs before it replaces the running app — a syntax error becomes the current version and a blank frame; (3) the frame reloads only when one React effect in `RunView` happens to observe the right thread's `lastArtifact`, so an edit from another thread or view leaves the old code on screen; (4) routing and extraction fail quietly — a classifier error becomes a canned question, a tool-free brain must re-emit the whole file and loses it to the output cap, and the demo brain can overwrite a real app.

**The change — an update is a transaction with a proven outcome.** Every change request beside an app ends in exactly one of two states, and the user is told which:

- **Applied**: a new version exists, it was *rehearsed* — booted in a hidden sandboxed frame against a throwaway copy of the app's data — and found to start at least as well as the version it replaces, and the running frame now shows it.
- **Not applied, by name**: the app on screen and in the file is untouched, and the chat says why in one sentence a person can act on.

The rehearsal verdict is returned to the model *inside the tool call that proposed the version*, so the builder's own loop is the repair loop: a candidate that throws at start-up comes back as "not installed — `TypeError: x is undefined` (line 233)" and the model fixes it in the same turn. This closes the loop between the builder and the runtime, which today are blind to each other.

**Acceptance criteria** (each becomes at least one test):

1. **Rehearsal exists and is sandbox-identical.** `packages/runner` exports a rehearsal that boots candidate HTML in a hidden frame with `sandbox="allow-scripts"` only and the unmodified `RUNNER_CSP`, and answers a verdict: `boots` | `fails` with clamped reasons (uncaught error with line, CSP violation with directive and blocked origin, no announce when the baseline announced) | `unverified` (the rehearsal itself could not run or timed out). Negative tests: the rehearsal frame never carries `allow-same-origin`; the CSP string is byte-identical to the live frame's; the workspace sandbox guard still passes.
2. **A rehearsal has no side effects.** During a rehearsal no think, net, access, open-url or schedule call is executed for real and no row of the user's real app data changes; database calls run against a throwaway copy. Capabilities are advertised as in the live frame so the app takes the same code paths.
3. **The rule is relative, never absolute.** A candidate is refused only when it boots *worse* than the current version (the baseline is rehearsed once per app version and cached in memory). An app whose current version already fails the same check is never blocked by it; a rehearsal that cannot run answers `unverified` and the version is committed.
4. **Only proven versions replace an existing app.** In the sink, an update to an existing app runs static checks (a complete document; every external script/style origin on `CDN_ALLOWLIST`), then the rehearsal, then `saveAppVersion`. On `fails` nothing is saved, the running app is untouched, and the tool result names the reasons so the model can repair in-loop. A first build (no current version) is committed and gets the verdict as feedback only.
5. **Every change request has a stated outcome.** `BuildResult` carries the turn's outcome (`changed` with the version | `unchanged` with a reason) and the adapter's `stopReason`. A feature-lane turn that ends without a version gets one automatic follow-up asking the model to apply the change or say why not; if it still ends without one, the chat shows a named "your app was not changed" notice with the reason (cut off by the output limit / no change was produced / held by the start-up check) and a retry action. A failed sink write on the tool-free path is surfaced, never swallowed.
6. **The running frame follows the file, not a thread.** `RunView` reconciles from one app-version signal fed by every writer (chat sink, revert, update taken). A chat edit from any thread or view reaches the open frame. The swap waits for the app to be idle (no in-flight think) and, while it waits, a strip says the update is ready and offers "apply now". Agent hand-ins keep their offer-and-click rule (ADR-0045 unchanged).
7. **Edits are small and forgiving for every brain.** One edit engine serves `artifact_edit` and the tool-free path: unique-match-or-fail, atomic, with a matching ladder (exact, then line-ending/trailing-whitespace-insensitive, then indentation-insensitive — unique at the level that matches, never a guess) and failures that quote the nearest candidate lines. Tool-free brains (host, webllm) may answer an edit with search/replace blocks instead of the whole file; a whole document is still accepted. The extractor takes a document through its *last* `</html>`.
8. **The file is sent whole or the edit is refused.** A direct-mode edit turn never sends a truncated file together with a whole-file instruction: the html rides whole, or the turn is refused by name before any model call.
9. **Routing fails toward the builder, not toward a question.** A classifier *error* (provider error, unparseable reply, exception) routes the turn as unrouted with the full builder set — what every brain without a classifier already does — instead of the canned clarifying question; a genuine low-confidence or explicit clarification still asks. A non-feature lane can hand a turn to the feature lane once through a named tool when the user is asking for a change. The classifier prompt no longer prefers the data lane for change requests; goldens updated.
10. **The demo brain never overwrites an app.** Attached to an existing app, the demo brain's write is refused by name and the chat says to connect a brain.
11. **Proven end to end in a real browser.** Playwright: (a) a rail-chat edit changes what the running frame renders without leaving the page; (b) a candidate that throws at start-up is not installed, the old app keeps running, and the chat names the error; (c) an edit made from the build view reaches an already-open run view.

**Out of scope** (each gets a next-steps line at close-out): keeping scroll position and form input across a swap (a cooperative snapshot/restore); transactional schema changes (`schema_apply` still applies immediately); the hand-in path's offer rule and its interaction with chat-edited copies; the host brain's prompt budget and making it tooled (next-steps :136–139); cross-tab reconciliation; the server (`apps/server`) tool set.

## Plan

**Shape.** Four independent increments first (disjoint paths, run in parallel), then the one that joins them, then the browser proof and the docs.

- **S1** — rehearsal in the runner: `packages/runner/src/rehearsal.ts`, `packages/runner/src/boot-reporter.ts`, `packages/runner/src/index.ts`, `packages/runner/src/__tests__/`, `packages/runner/src/browser-csp.spec.template.ts`
  - `injectBootReporter(html, nonce)`: DOM-parsed like `injectCsp`, a first-in-head inline script that listens for `error`, `unhandledrejection` and `securitypolicyviolation` and posts `{ snugBoot, nonce, kind, message, line, col, directive, blocked }` to the parent. Injected ONLY by the rehearsal; `injectCsp` and the live frame are untouched.
  - `rehearseApp({ html, db?, baseline?, timeoutMs, mount })` → `RehearsalVerdict`. Creates its own hidden iframe (1×1, `visibility:hidden`, never `display:none` — ScheduledRunHost's rule), `sandbox="allow-scripts"`, `srcdoc = injectBootReporter(injectCsp(html))`, a `createRunnerHost` with a transport that never answers and capability handlers that stay pending, an optional throwaway `DbDriver`. Listens only to messages whose `source` is its own frame and whose nonce matches; clamps text, caps the count; always destroys the frame and host.
  - The verdict is a quality signal, never a security decision: app code can read the nonce and forge a pass, which only lets an app pass its own check. Reporter text is untrusted — clamped here, defanged by the caller before it reaches a model.
  - Tests first: reporter injection (position, DOM-parsed, CSP byte-identical), message validation (wrong source, wrong nonce, oversize, flood), the verdict reducer (error → fails; baseline also fails the same check → boots-as-well; timeout → unverified), C2 negatives; a real-browser spec in the runner's Playwright template for a throwing app and a blocked CDN.
- **S2** — the edit engine: `apps/playground/src/agent/edits.ts` (new), `apps/playground/src/agent/tools.ts`, `apps/playground/src/agent/webllm/appHtml.ts`, `apps/playground/src/agent/appContext.ts`, `packages/knowledge/prompts/tools/artifact-edit.md` (+ its goldens), tests under `apps/playground/src/__tests__/`
  - `applyEdits(current, edits)` → `{ ok, html }` | `{ ok: false, index, reason, nearest }` with the ladder of AC7; `artifact_edit` calls it. `parseEditBlocks(reply)` for the tool-free grammar; `extractAppChange(reply, currentHtml)` answers a whole document, applied edits, or a named miss (no change found / cut off). `WEBLLM_BUILD_SUFFIX` teaches the block grammar within `HOST_BUILDER_SYSTEM_MAX_BYTES` (measure; the pinned ceiling is not raised).
  - AC8 in `appContext.ts`: html never truncated in direct mode; over a hard limit the context builder answers a named refusal that S5 surfaces.
  - This slice does NOT change `builder.ts` or `useBuilderChat.ts`; it exports what S5 wires.
- **S3** — routing and the demo guard: `apps/playground/src/agent/chatRouter.ts`, `apps/playground/src/agent/laneTools.ts`, `apps/playground/src/agent/adapter.ts`, `packages/knowledge/prompts/tools/chat-intent-classifier.md` (+ goldens), tests
  - `routeChatMessage` answers a new `{ lane: 'unrouted', cause }` for classifier errors; `useBuilderChat` already has an unrouted path — the one-line dispatch change there belongs to S5, so S3 exports the route and keeps the old behaviour behind the existing call until S5 switches it (S3 touches no file S5's parallel peers touch).
  - A `request_app_change` tool definition for non-feature lanes (the hand-over itself is wired in S5). Demo brain: refuse the write when the sink's target already exists.
- **S4** — the frame follows the file: `apps/playground/src/state/appVersions.ts` (new), `apps/playground/src/agent/artifactSink.ts`, `apps/playground/src/run/RunView.tsx`, `apps/playground/src/run/VersionsPanel.tsx` (revert feeds the signal), tests
  - One store: `noteAppVersion(appId, version, cause)` / `useAppVersion(appId)`. The sink, revert and "update taken" call it. `RunView` drops the `chat.lastArtifact` effect and reconciles mounted-vs-current; own changes swap when `inspector.inFlight === 0`, with the "update ready — apply now" strip while waiting. The hand-in strip logic stays.
- **S5** — proven commit and the outcome contract (after S1–S4): `apps/playground/src/agent/artifactSink.ts`, `apps/playground/src/agent/builder.ts`, `apps/playground/src/agent/useBuilderChat.ts`, `apps/playground/src/agent/tools.ts`, `apps/playground/src/run/rehearse.ts` (new — the browser wiring: throwaway db copy, baseline cache, defanging), `apps/playground/src/views/ChatLog.tsx` (+ a notice component), `apps/host/src/stubs/` if the kit gate requires, tests
  - Sink gains an injected `verify` seam (absent in tests and non-DOM callers → commit, unverified). Write path for an existing app: static checks → rehearsal vs baseline → commit or a typed `held` result. `artifact_write` / `artifact_edit` turn `held` into a tool result the model can act on.
  - Tool-free path: `extractAppChange` → verify → on `held` or a named miss, ONE automatic repair turn carrying the reasons; then the notice.
  - `BuildResult.outcome` + `stopReason`; the feature-lane follow-up of AC5; the `unrouted` route and `request_app_change` hand-over from S3; the AC8 refusal surfaced; the "not changed" notice with retry.
- **S6** — browser proof and the record (after S5): `apps/playground/e2e/proven-updates.spec.ts` (AC11, using the scripted mock/demo seams the existing specs use), `docs/decisions/0082-proven-updates.md` (+ README line; ADR-0019 status line amended), `docs/architecture.md` (the run/update subsection only), `docs/code-map/{runner,playground-agent}.md`, `docs/security/` delta (the rehearsal frame and the reporter: what was added to the attack surface, what is accepted), lessons (one rule per page touched, within budget).
- **S7** — close-out.

**Cross-package impact.** `runner` gains exports only (no changed signatures); `knowledge` changes two tool prompts (goldens move with them); `playground` source changes → `desktop` and `host` suites also run (both alias it in). No `protocol`, `db`, `auth`, `sdk` or `server` change.

**Test plan.** Tests first in every slice (TDD.md). Targeted: `pnpm --filter @snugprotocol/runner test`, `pnpm --filter @snugprotocol/knowledge test`, `pnpm --filter playground test`; S6 adds `pnpm --filter playground test:e2e -- proven-updates` (confirm the script name in `apps/playground/package.json`). Close-out: `pnpm test` at the root, `pnpm run check-sandbox-guard`, `pnpm run check-host-kit`, `pnpm run check-context-budget`.

**Parallel slices.** S1–S4 run in parallel on `-s<k>` sub-branches; their paths above are disjoint (S2 and S3 edit different files under `packages/knowledge/prompts/tools/`; if a shared golden file moves in both, the conductor's fold resolves it and the later slice re-runs the knowledge suite). Each parallel worktree needs `pnpm install --frozen-lockfile` before its first test run.

## Slices

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | S1 — runner rehearsal: boot reporter + `rehearseApp` + verdict, C2 negatives, real-browser spec (AC1, AC2 runner half, AC3 reducer) | — | fable | high | open | |
| 2 | S2 — one edit engine: tolerant unique-match ladder, tool-free edit blocks, last-`</html>` extraction, whole-or-refuse html context (AC7, AC8 context half) | — | opus | high | open | |
| 3 | S3 — routing fails toward the builder: `unrouted` route for classifier errors, `request_app_change` tool, classifier prompt + goldens, demo brain never overwrites (AC9 router half, AC10) | — | opus | high | open | |
| 4 | S4 — the frame follows the file: app-version signal, RunView reconcile, idle-gated swap with the ready strip (AC6) | — | opus | high | open | |
| 5 | S5 — proven commit + outcome contract: sink verify seam, held results to the model, tool-free repair turn, outcome/stopReason, feature follow-up, notice with retry, wire S2/S3 exports (AC2 playground half, AC3, AC4, AC5, AC8, AC9) | 1,2,3,4 | fable | high | open | |
| 6 | S6 — Playwright proof (AC11) + ADR-0082, architecture, code map, security delta, lessons | 5 | opus | high | open | |
| 7 | CLOSE-OUT: full test suite; AI review, findings fixed; then on the branch this row done, the task file retired (`done/INDEX.md` line, file deleted), docs and next-steps updated, a closing journal entry; push, open the PR. The conductor merges. | 1,2,3,4,5,6 | opus | high | open | |

## Owner questions

Only [stop-list](../../engineering/PROCESS.md#when-the-agent-stops-for-the-owner) questions, one per line: `Q<k>.<n> (slice <k>): question | options | recommendation`. The owner's answer goes word for word under it. Every other choice is decided and recorded under Decisions.

## Decisions & surprises

- **Rehearse, then commit — not commit, then watch.** A watch-and-roll-back design would let a broken version become current and flash a blank app before reverting, and would double-fire the app's start-up thinks. A rehearsal with a pending transport spends no think and never shows the user a broken frame.
- **The gate is relative (AC3).** A brand-new absolute gate could block every update of an app whose current version already trips it. "No update may make the app start worse" needs no user override and cannot strand an app.
- **The verdict is not a security control.** The reporter runs inside the frame it reports on. C2 is unchanged and is what protects the user; the rehearsal only protects the update.
- **Classifier errors route to the builder (amends ADR-0019's "fails closed to a clarifying question").** Fail-closed stays for genuine ambiguity. An *error* is not ambiguity, and the unrouted builder path is already what every host-brain and server turn takes.
- **Hand-ins keep ADR-0045's rule.** Auto-swapping an agent's hand-in is a policy change the owner has not asked for; recorded for next-steps.
- **Run in the planning session (owner's instruction, 2026-12-21).** ADR-0081 has the run start in a fresh session. The owner's message for this task said "plan and implement" and "you are the conductor session", so this session conducts the run; every slice still runs in a fresh agent from saved state.
- **A learning rides with this branch.** `.trail/learnings/2026-12-21-sign-in-with-claude-cannot-back-jeetu.md` was saved in the main checkout the same day (the Claude sign-in research); the close-out commits it here.

## Session journal (append-only, newest last)

### 2026-12-21 — conductor (fable) — plan
- Done: traced the chat-lane update path end to end (a read-only mapping agent, then the conductor read the sink, the tool-free builder arm, the extractor, the RunView swap effects, `SnugAppFrame`, `csp.ts`, the router fallbacks and the hidden-frame precedent); wrote the spec, plan and slices.
- State: planned. No code written.
- Next step: plan review (High tier), then slices 1–4 in parallel.
- Open questions: none for the owner.

### 2026-12-21 — plan review (opus/high)
- **Verdict**: APPROVE WITH CHANGES
- **Blockers**:
  - `packages/db/src/driver.ts:533-541`: the copy must come from the `export` op, which drops the LIVE app's open transaction (`state.transaction = []`) and refuses over 5 MiB. That is data loss beside a running app. Change: `rehearse.ts` checks `driver.inTransaction(appId)` first (true → `unverified`), `TOO_LARGE` → `unverified`, one `exportAppRuntime` snapshot per write.
  - `runner/src/__tests__/source-guard.test.ts:42-49`, `csp.test.ts:66-70`: the runner bans `setAttribute('sandbox'…)` (`.sandbox.value=` would slip past the guard unseen). `injectBootReporter(injectCsp(html))` inserted first-in-head puts the reporter BEFORE the CSP meta. Change: mount the unmodified `SnugAppFrame` with `html = injectBootReporter(html)` (meta first, reporter second; ScheduledRunHost pattern: a mount store plus a host component in `App.tsx` and the kit). Otherwise, if the frame is imperative, the runner guard takes the workspace guard's literal-argument rule and bans `.sandbox.value`/`.add`.
  - AC10 refuses the demo brain on existing apps, yet AC11 relies on "the demo seams". No in-page scripted brain can then edit an app. The guard also cannot live in `adapter.ts` (no sink); it belongs where the demo agent is built (`useBuilderChat.ts:647`, a refusing sink wrapper). Change: S6 owns an e2e-only scripted brain (a stubbed `local` OpenAI-compatible endpoint, `net-stub.mjs` precedent), and the guard moves to a slice that owns `useBuilderChat.ts`.
- **Should-fix**:
  - Adding `unrouted` to `ChatRoute` breaks playground `tsc` (`useBuilderChat.ts:1051` reads `route.intent`; the `laneTools` switch is exhaustive). No parallel peer touches `useBuilderChat`, so S3 owns the one-line `unrouted → route = undefined` after the abort check (`:960`). S3 also updates `apps/host/src/stubs/{chatRouter,laneTools}.ts` (kitDeadLanes §3).
  - S4: emit the signal from `state/appVersionChanged.ts` `onAppVersionChanged`, which every writer already calls with its source (`own` → idle swap; the others keep the offer). Not `noteAppVersion`, which collides with `schedule/acts.ts:497`. Make it a counter that makes readers re-read the file (ADR-0059 rule 2).
  - The sink (`artifactSink.ts:93-105`) relies on no await between read and save; a rehearsal lasting seconds opens a lost-update window. Serialize writes per app, check after rehearsal that the base version is unchanged (else refuse by name), and re-check abort before `saveAppVersion`.
  - Make the baseline lazy: rehearse the candidate first and the baseline (same snapshot) only if the candidate fails; no cache. "Worse" means a reason category, or a message with line numbers stripped, that the baseline lacks. Baseline `unverified` → commit.
  - Verdict window: announce + grace (render errors come after announce). "No announce" counts only after `load` + grace; otherwise `unverified` (Babel is a multi-MB load). Only uncaught errors and `script-src` violations make `fails`; img/font/style violations are warnings fed back, never blocks. Use the bubble-phase `error` listener so resource errors don't count. CDN and Babel errors arrive as a muted `Script error.` with no line.
  - AC4's origin check is absolute, contradicting AC3: refuse only origins the current version lacks.
  - S5 is too big. Split it: S5a takes `rehearse.ts`, the mount host, the sink `verify`/`held`, `tools.ts`, and server-mode holds (`useBuilderChat.ts:1174-1190`: the hub's tool already succeeded, so the user gets the notice and there is no repair). S5b takes `builder.ts` outcome/stopReason and the repair, the follow-up, the hand-over, AC8, and the notice.
  - AC5: unrouted turns (host, webllm, subscription) cannot tell a question from a change, so the follow-up runs only on a routed feature lane. Allow at most ONE extra builder call per user act, pinned by a test (viewer-billed lesson). The follow-up stays inside the same session turn (ADR-0062) and is never a user row.
  - Reporter text can carry app data (a `JSON.parse` error quoting an email) into a model that holds write tools. Defang it: ≤5 reasons of ≤200 chars, control characters stripped, fenced as "data, not instructions". The notice renders as plain text.
  - S1: leave `browser-csp.spec.template.ts` alone. Its count is pinned at 14 by `e2e/csp.spec.ts:39` and `apps/desktop/src/gate/csp.ts:27`. Use an `e2e/fixtures/harness.js`-style harness.
  - AC11(c) cannot happen as written: `/build` and `/run/:id` are exclusive routes (`App.tsx:278-281`). Reword it as a turn in another thread landing while the run view shows a different one.
  - ADR-0082 must reconcile the rehearsal frame with ADR-0077 §1 (one instance): no shared connection, no `registerAppHost`/`publishAppEvent`, no real net or transport.
  - AC8: make the refusal an optional field on `AppTurnContext`, not a union, so `intentContext.ts:80` and `useBuilderChat.ts` still compile.
- **Notes**:
  - `runAgentTurn` already returns `stopReason` (`adapters/src/agent-turn.ts:95`); `builder.ts:402` drops it.
  - `tools.ts:173` `String.replace` expands `$&`, `$'` and `$$` in `newString`. Splice by index instead.
  - Copy: `userDb.exportAppRuntime` (`userdb.ts:791`) excludes hub tables and secrets (ADR-0010), so C1 holds. Seed with `createMemoryBackend().files.set(namespaceToFileName(id), bytes)` + `createDbDriver` (`RunView.tsx:390`), then close it. Consider clearing the `snug:schedule:*` kv in the copy.
  - The host has no timeout and strikes only on parse failures (`host.ts:413-423`), so a pending transport is free. Resolve CANCELLED on abort. Pass no `budgetStore` and no `onFrame`.
  - Add a source scan proving `rehearse.ts` never imports `state/net.ts`.
  - `parseFrame` ignores non-`snug:` messages, so the reporter needs no protocol type. Never `preventDefault`. Listen for `securitypolicyviolation` on `document`.
  - Reuse `idle` (`RunView.tsx:710`).
  - Commands: `pnpm --filter @snugprotocol/runner test`, `pnpm --filter playground test` (runs tsc), `pnpm --filter host test`. `pnpm --filter @snugprotocol/knowledge gen:content` regenerates `src/generated/content.ts`, which S2 and S3 both change.
  - The kit does not stub `artifactSink`/`builder`, so its host brain reaches the rehearsal. Watch `check-host-kit` and the size ceiling.
  - Suffix headroom is about 3.7 KB (`promptBudget.ts:30-38`). The edit grammar names no tool (ADR-0066).
