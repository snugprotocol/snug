### 2026-12-21 — slice 3 (opus/high)
- **Changed**: `routeChatMessage` answers `{ lane: 'unrouted', cause }` (`provider_error` | `unparseable` | `exception`) for a classifier error. Clarifications still ask. `useBuilderChat` maps `unrouted` to no route after the abort check. The host stub mirrors the types. `request_app_change` (`agent/requestAppChangeTool.ts`, prompt `tools/request-app-change.md`) is now on the data, provider and answer lanes. It reaches an optional `LaneToolDeps.onAppChangeRequest`, which slice 6 wires. Unwired, it answers truthfully: not handed over, app not changed. The classifier rule that preferred the data lane is gone: a change to what the app does or shows is `app_change`, a real ambiguity asks; one new example; golden updated. AC10: `refuseDemoOverwrite` (in `artifactSink.ts`) wraps the direct agents' sink and is keyed on the builder's per-send `onBrain` stamp. A refused turn's reply is `DEMO_OVERWRITE_REFUSAL`.
- **Tests**: `pnpm --filter playground test` · tree 461df08 · exit 0
- **Tests**: `pnpm --filter @snugprotocol/knowledge test` · tree 461df08 · exit 0
- **Tests**: `pnpm --filter host test` · tree ff27fe9 · exit 0
- **Deviations**:
  - The demo guard covers the keyless fall-through as well as the demo arm. Hence the stamp. The refusal replaces the script's "done" reply.
  - `request_app_change` is not on the schedule lane (ADR-0074 §4, one tool). New tool file and prompt. `content.ts` is regenerated here, and S2 regenerates it too.
  - Deliberate test changes: `chatRouter.test.ts` "AC-F2-1 fail closed" now expects unrouted; `chatRouterLifecycle.test.tsx` F-M4c now expects the builder to run; `useBuilderChatLanes.test.tsx` lane pins gained `request_app_change`; `kitDeadPromptsSmoke.test.ts` lists the new prompt.
  - The machine's load average was about 400. Playground ran as 4 shards with `--testTimeout=30000` after `pnpm --filter playground build`, because `socialMeta.test.ts` needs `dist`. At the default 5 s timeout, 9 tests timed out, and all of them pass alone. Host: `localBrainEvent` timed out once and passes at 60 s.

### 2026-12-21 — verify slice 3 (fable/high)
- **Verdict**: FAIL
- **Blocking (the only one)** — `apps/playground/src/agent/artifactSink.ts:114-153`: S3 added `DEMO_OVERWRITE_REFUSAL`, `DemoOverwriteGuard` and `refuseDemoOverwrite` to a file outside its Plan paths (S5 owns it; the verify brief names it as not to be edited). The plan puts the wrapper "where the demo agent is built in `useBuilderChat.ts`". The edit is append-only (+41/−0, no existing line changed) and no parallel slice edits the file, but it is not listed under Deviations. Importers: `useBuilderChat.ts:81`, `demoOverwriteGuard.test.tsx:21`, `chatRouterLifecycle.test.tsx:25`.
- Not blocking — `useBuilderChat.ts:631,884,1232,1252`: the demo stamp is one ref per HOOK, reset at every send, while turns are per thread session and neither `RunView.tsx:252` nor `BuilderView.tsx:36` remounts on a thread switch. A send in thread B while a demo turn in thread A is between its stamp and its write clears the stamp, so A's write passes the guard; the `refused` flag can also land on the wrong turn's reply. Found by reading, not reproduced; the unpaced demo script leaves a window of milliseconds.
- Not blocking — `chatRouter.ts:58`: `cause` is "named for the inspector", but `useBuilderChat.ts:995` drops it; nothing shows why a turn ran unrouted.
- Not blocking — `chat-intent-classifier.md:73`: "sort the entries newest first" is given as `app_change` and can also read as a question. The `data_read` rule (:55-56) and its tests are unchanged, so no material bias found.
- Not blocking — the journal's playground Tests line names `pnpm --filter playground test`; what ran was 4 shards at a 30 s timeout (disclosed).
- Checked and met:
  - AC9: every classifier error exit is `unrouted` (`chatRouter.ts:144,147,177`); the canned question remains only below the floor (`:155`) and an explicit clarification still asks (`:151`). The abort check (`useBuilderChat.ts:981`) precedes the `unrouted` mapping (`:995`); with the check disabled, R-M3 in `chatRouterLifecycle.test.tsx` fails. No other reader of `ChatRoute`; `unrouted` never reaches `route.intent` or `laneToolsFor`.
  - `request_app_change`: unwired it answers "Not handed over … the app was not changed" (`requestAppChangeTool.ts:38`); absent from the feature lane, an unrouted turn and the schedule lane (ADR-0074 §4, pinned at `useBuilderChatLanes.test.tsx:263`); tool-free brains get no tools (`builder.ts:316`).
  - AC10: a first build passes (`ensureTargetId` creates no row); a write to an existing app throws by name, saves nothing, and the reply and the persisted row are the refusal. Every e2e use of `?demoauth=` / `?demoreq=` is a first build on `/build`.
  - Tests that pinned the old rule were rewritten, none deleted. `gen-content.mjs` reproduces `content.ts` with no diff; the snapshot matches without `-u`. Host stubs: `kitDeadLanes.test.ts` 70/70.
  - Run at tree 610c6b4: `tsc -p tsconfig.test.json` in `apps/playground` and `apps/host` exit 0; playground `chatRouter`, `chatRouterLifecycle`, `demoOverwriteGuard`, `requestAppChangeTool`, `useBuilderChatLanes` 111/111; knowledge suite 489/489; host `kitDeadLanes`, `kitDeadPrompts`, `kitDeadPromptsSmoke` 99/99. The full playground suite was not run.

### 2026-12-21 — slice 3 fix 1 (fable/high)
- **Changed**: `artifactSink.ts` is back to its base bytes (no diff against `d02e433`); the demo guard and its refusal text live in `useBuilderChat.ts`. The demo stamp is per turn, seated per thread session in a module `WeakMap`. An unrouted turn writes one console line naming the cause. The classifier rule quotes "always list the newest entries first".
- **Tests**: `pnpm --filter playground exec tsc -p tsconfig.test.json` · tree ba251be · exit 0
- **Tests**: `pnpm --filter playground exec vitest run src/__tests__/demoOverwriteGuard.test.tsx src/__tests__/chatRouterLifecycle.test.tsx src/__tests__/chatRouter.test.ts src/__tests__/requestAppChangeTool.test.ts src/__tests__/useBuilderChatLanes.test.tsx` · tree ba251be · exit 0
- **Tests**: `pnpm --filter playground exec vitest run src/__tests__/demoTurnProvenance.test.tsx src/__tests__/artifactSink.test.ts src/__tests__/webllmWiring.test.ts src/__tests__/buildSteps.test.tsx` · tree ba251be · exit 0
- **Tests**: `pnpm --filter @snugprotocol/knowledge test` · tree ba251be · exit 0
- **Tests**: `pnpm --filter host exec vitest run src/__tests__/kitDeadLanes.test.ts src/__tests__/kitDeadPrompts.test.ts src/__tests__/kitDeadPromptsSmoke.test.ts` · tree ba251be · exit 0
- **Findings**:
  - Blocking, guard in `artifactSink.ts`: fixed — moved to the plan's seat.
  - Stamp per hook: fixed — reproduced first: a test parks thread A's demo turn on the `?demoslow=` timer and sends in thread B; before the fix the app was overwritten.
  - `cause` dropped: fixed in part, disputed in part. The console line names it. "Nothing shows why" was inexact: the failed classifier call was already the LLM inspector's first round trip (now pinned). No view renders the cause; `ChatLog.tsx` is slice 6's.
  - Ambiguous example: fixed — each quoted message must name a lasting change (test); golden and `content.ts` regenerated.
  - Journal Tests line: fixed here — each line above is the command as run; the earlier entry is append-only.
- **Deviations**:
  - Not run: the full playground suite, `pnpm --filter host test` (no stub touched).
  - Existing unrouted tests now silence the expected `console.warn`.

### 2026-12-21 — verify slice 3, second pass (opus/high)
- **Verdict**: PASS
- Blocking finding, fixed: `artifactSink.ts` has no diff over the slice (`git diff 3e5b54e..e609e79`); the guard sits at `useBuilderChat.ts:565-622`, wrapping every direct agent's sink (`:692-702`).
- Per-hook stamp, fixed: the stamp is per turn, seated on the session (`:946-947`, read `:695`), set after the busy check (`:884`). The new test (`demoOverwriteGuard.test.tsx:244`) fails on the old code: thread B's send reset the hook's ref and its local turn stamped `demo:false`, so A's write saved v2.
- `cause`, fixed in part; the dispute holds. The finding was not blocking, and the inspector test (`chatRouterLifecycle.test.tsx:346`) pins the failed call as the first round trip. `:361` is named "a ROUTED turn" yet sends only a clarification.
- Ambiguous example, fixed: the test `chat-intent-prompt.test.ts:233` fails on the old quote. Its `always|each|every` regex is a word check only. The `data_read` rule is unchanged. `content.ts` decodes byte-equal to both prompts, and the snapshot matches without `-u`.
- AC9/AC10 hold:
  - Errors are `unrouted` (`chatRouter.ts:148,151,181`); low confidence and explicit clarifications still ask.
  - The abort check (`useBuilderChat.ts:1044`) comes before the mapping (`:1058`). `route.intent` (`:1149`) and `laneToolsFor` are reached only by routed lanes.
  - `request_app_change` is on data, provider and answer only, and is not wired: it answers "not handed over … not changed".
  - A first demo build and the `?demoauth=`/`?demoreq=`/`?demoslow=` seams are unchanged, as are the stubs' runtime names.
- Scope: nothing under protocol, runner, `tools`, `edits`, `appContext`, `builder`, `artifactSink`, `RunView` or the task file changed. `requestAppChangeTool.ts`, `request-app-change.md`, `layers.ts` and the host smoke test are needed for the tool and are disclosed.
- Tests: rewritten, none deleted, and named as deliberate.
- Run at e609e79: the five playground files 115/115; knowledge `chat-intent-prompt` and `request-app-change-prompt` 34/34. tsc and full suites not run.
