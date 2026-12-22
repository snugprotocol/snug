# Lessons — Sandbox, credentials and cross-package seams (C1/C2)

Part of the [lessons index](../lessons.md).

### Credentials and scrubbing (C1)

- **Port the hardening, not the bugs; strictness is never a flag.** Carry the DB invariants and host-freeze, and the PKCE, refresh and scrubbing, from the source systems (C1). (2026-07-31)
- **When a delivery surface gets a new reader (app to LLM, UI to log, local to synced), re-derive what each scrub protects and scrub at the new reader's altitude.** The executor's body scrub let a device echo its LAN address only because delivery ended in the iframe. (2026-08-15)
- **An allowlist of shapes is not an allowlist of values; only a value scrub against a named candidate set bounds content.** A capped "recognized envelope field" still forwards `error_description` holding a token. Say whether a bound limits volume, shape or content. (2026-08-20)
- **A scrub added to one route is owed to every sibling route's same exit: list the exits (HTTP error, stream error, thrown fetch) per route and tick each.** The Chat Completions and Claude-key routes scrubbed a thrown fetch's text; the ChatGPT-plan route forwarded it raw until the whole-diff review (ADR-0082). (2026-12-22)
- **Scrub on both sides of any step that decodes, and fix it inside the decoding function.** `JSON.parse` in the extractor decoded `\u` escapes after the caller's scrub and rebuilt the secret. (2026-08-20)
- **Classify with the canonical parser and its owner's normalization, never a re-spelled grammar; a filter on a foreign file judges by the value its reader accepts, on the parsed key.** A `snug-connection://` regex missed spellings the executor served; `{outcome: null}` survived import. Single-home vocabularies (`chat-cards.ts`). (2026-08-20, 2026-10-12)
- **When redacting data someone downstream parses, enumerate its structural fields first and exempt them, pinned with real shapes.** The digit rule rewrote real `crypto.randomUUID()` request ids; each carve-out is a disclosed residual. (2026-08-20)
- **Single-home credential shapes in one list, but keep tolerance a per-consumer mode (`display`/`prose`), each pinned by its own suite.** The inspector over-masks; feedback prose must stay diagnostic. (2026-08-23)
- **Bound greedy quantifiers in any credential shape run over unbounded text, at its one home (`JWT_SHAPE_SOURCE`), and test an 8 MiB input — but bound the matcher, never the rule.** The whole-value check `isWholeJwtValue` stays linear and unbounded; test every deciding consumer past a new bound. (2026-10-24)
- **A column withheld by name can leave by value (`SELECT api_key AS harmless`); withhold it on the copy, mask as belt.** The scoped copy overwrites credential-named columns before `query_only`, failing closed. (2026-10-10)
- **A string that feeds a scrub must stay byte-identical to the scrubbed text; decorate at render.** A `~` baked into `nameByJid` defeated `redactIdentifiers`; carry bare values plus a typed fact (`nameKind`). (2026-08-18)
- **A module cache derived from a swappable store resets at every swap or wipe seam (import, pull-merge, restore, revoke, `deleteApp`), listed in the module doc, with a test that a wipe holds.** (2026-08-20)
- **Bind a render-time trust grant to the seat the credential flows through, never a provider name, and route it through the existing mechanism (`consoleUrlIsClickable`).** A mismatch falls back to copy-only rules. (2026-08-22)
- **Put a secret store where no generic name-taking command can spell it, and test that those commands refuse it.** `read_user_file` accepts any `valid_name` under `~/Snug`; grep every seam under the root first. (2026-10-23)
- **Pin the host you probed, not the brand alias, and walk every consumer when a pin moves.** `bridge.simplefin.org` 302s to `beta-bridge`; apps address `snug-connection://<slot>`, never a host. (2026-08-18)
- **Run a destructive act before its state transition when the pre-state is recoverable; pin the order with a call-order spy.** Token invalidation around `reapproveConnection`. (2026-08-15)
- **A change gate and its disclosure surface share one comparison semantics: decide once whether the value is a set or a sequence.** Scope drift compared arrays while the diff showed sets (RFC 6749 scopes are a set). (2026-08-15)
- **A guard that refuses and rewrites drives both from one resolution; assert the persisted shape, not "not refused".** `applyRegistryValues` rewrote what Guard 2b accepted. (2026-08-12)
- **Where an approval's signal is one number, refuse operations it cannot describe; absent local state is never consent.** `sqlite3_changes()` is 0 for DDL and sticky; trust needs a provenance-bearing caller (`trustedOrigin`). (2026-08-11)
- **A "does X reference Y" check over template data matches the token (`{{...field...}}`), never a substring.** `hue-application-key` matched `application_key`. (2026-08-14)
- **A preview of a bundle the user did not author gets a consent-gate transport (`CONSENT_REQUIRED`) until "run with AI", with the frame keyed on that flag.** RunView. (2026-09-04)

### Untrusted model output

- **When a reader of model output keeps failing review on new disguises, stop recognising and make the sender declare: a per-call token on every marker line and a count on the end line, any mismatch refused whole.** The tool-free reply reader failed five verifications on wrapped, embedded and cut markers before the counted frame (ADR-0082). (2026-12-21)

### Sandbox, IPC and frames (C2)

- **Every new IPC command gets its own keyless srcdoc probe plus a positive twin; every "X cannot reach Y" check needs "the legitimate caller still can".** Capabilities are per window and the main window holds the iframes (`gate/ipc.ts`); an unregistered command passes any refusal check. Probe `download_and_install` with a nonexistent resource id. (2026-08-17, 2026-08-21)
- **When adding a guard, test that the legitimate user of the guarded thing still works; split by command identity, never a caller-supplied parameter.** `/pair/*` blocked the wizard too. (2026-08-17)
- **Push invalidation, not data, on host-to-app channels.** `hostEvent` frames drop silently when oversized and carry no `instanceId`; doorbells trigger a governed refetch (ADR-0034). (2026-08-17)
- **Reach a local helper by a purpose-built unix-socket command, never by widening the host ceiling; route on its symbolic host, never dial it.** `isHostAllowed` drops ports (ADR-0032). (2026-08-17)
- **Bridge listeners check `event.source === window.parent` first; a copy-exactly block's first guard is the strictest its absorbed snippets had.** App-written listeners are residual R-123. (2026-10-12)
- **A listener on a shared event filters by its own handle; audit the first consumer when adding a second.** `oauth://url`: subscribe after the port binds, drop other ports (`apps/desktop/src/oauth.ts`). (2026-10-24)
- **Presence is not consent: a run the user did not start never rides the open app's ordinary gate.** It gets a run-scoped gate that asks once, uses no stored grant, and is tied to the hosting frame generation, which the app cannot end (ADR-0077). (2026-10-09, 2026-10-10)
- **A new seat rides every surface the old one does (schema, lint, admission, executor, scrub, review copy, migration) or the task says why not; a hidden frame closes each consent seat it lacks, named: net, access, open-url.** (2026-08-13, 2026-10-10)
- **A notification's title is the host's sentence (app or schedule name); app text goes only in the capped body.** Pin "an app-run alert never sets the notification title". (2026-10-09)
- **Bound app-authored work on a thread you can kill, never a flag.** sql.js has no interrupt, so scoped reads run in a Worker terminated at 2 s; no blob Worker means `access: false`. (2026-10-10)
- **Run a rate limiter before the line it protects is written, counting refused and unknown ops; write at most one refused line per window per grant.** The query limiter ran after the hidden frame's `refused` history line. (2026-10-10)
- **A parked confirm dies with whatever parked it (deny by reference); a dialog resolves the entry it rendered (`pending.resolve`), never the queue head (`store.get()?.resolve`).** (2026-10-10)
- **Pin a URL scope by running the runtime's own matcher on positive and negative addresses, never by grepping config; measure the compiled pattern.** `192.168.*.*` never matched (urlpattern IPv4-parses fixed host parts); `src-tauri/src/http_scope.rs` checks `main.json`. A scope entry nothing exercises can be dead. (2026-09-05)

### Seams across packages and transports

- **One contract never lives in two artifacts by convention: inject from one source, byte-compare in CI, or derive it with a fast local test; put shared literals in one constants module before fan-out.** `gate/run-gate.mjs` fails loud on unknown ids. (2026-07-31, 2026-08-03)
- **Assert a cross-package seam's identity from the integrating side (`platform.lanFetch toBe lanFetch`) and mutate the wiring.** Each side's suite stays green with the wire deleted. (2026-08-13)
- **`packages/db`'s `defaultAdmissionGate` is Guard 1 only; any new `snug_connections` writer needs a playground test through `openUserDb({ admissionGate })` that refuses a borrowing row.** The ban lives in `packages/auth`, injected in `state/userdb.ts`. (2026-09-04)
- **A guard set as a request option (`redirect`, `signal`, TLS) is voided by a new transport by default; read its option parsing and test the option arrives.** tauri's shim ignored `init.redirect`, disabling `NET_REDIRECT_BLOCKED`. (2026-08-12)
- **Never reuse a purpose-named seam as its generic version; mint the plain seat.** `oauth.openExternal` binds an OAuth loopback port; plain links use `platform.openExternalUrl`. (2026-08-23)
- **On Binding B, `client.fetchImpl` is the connected-apps network proxy (`POST /fetch`, refuses loopback); reach the page's own runner with `globalThis.fetch` and the bearer.** Read what a client member does before reusing it. (2026-10-02)
- **Keep the kit's Worker modules zod-free; spell bounds as local literals pinned to the protocol constant, and measure the kit after every lane.** Importing `accessParamSchema` (or even a constant) from a zod module pulled the whole module and zod: +79 KB. (2026-10-11)
- **sql.js `Database.export()` reopens the connection, killing open transactions, TEMP objects and PRAGMAs; measure a library's reads before guarding on its state.** (2026-10-11)
- **A comment asserting an ordering is a claim; pin a position-dependent branch with a test.** A sidecar branch bypassed the mutating-confirm gate (ADR-0033). (2026-08-20)
- **A new writer of a state re-opens every consumer that assumed the old starting state; re-walk each flow that reads it.** Autostart made "helper already linked" common and the QR poll spun to its deadline (ADR-0037). (2026-08-18)
- **A bound the code arms names itself when it fires and is sized to the slowest legitimate call, measured.** Check `signal.aborted` in the catch and say "did not answer within Ns"; grep the transport's source for a raw error literal first. (2026-08-18)
- **When a guard blocks a test fixture, never loosen it or add a bypass; make the fixture look allowed (`stub.snug.test` via host-resolver-rules), scoped so it cannot leak.** `Failed to fetch` is usually CORS, not TLS. (2026-08-06)

### Runtime hosts, CLIs and tests

- **A desktop-spawned process has no user PATH: resolve binaries from PATH and the installers' directories, from one list, and launch via `/bin/sh` by absolute path.** `command: node` fails under Claude Desktop with nvm; check `launchctl getenv PATH`. (2026-09-13)
- **When a dependency's failure text carries its own remedy (`claude update`), make it a named state that shows the remedy, not an `unknown` bucket.** A pinned CLI broke when its default model moved. (2026-09-13)
- **A stream-json `claude` child starts before any input and emits `system/init` only on the first message; pre-warming saves about 3 s per think, so measure idle-then-send before designing a pool.** (2026-09-13)
- **Pin behaviour, not identity, on composed objects.** `expect(runtime.transport).toBe(probe)` forbade ever wrapping the transport. (2026-10-10)
- **A React effect's dependency list is a retraction policy; keep lifetime effects on `[id]` and give a per-generation fact its own effect that fires no listener.** `[id, frameEpoch]` retracted the live host on every remount. (2026-10-10)
- **After editing anything under `prompts/`, run `gen:content` before trusting any KB test.** KB suites read `src/generated/content.ts`; only the drift test sees stale text. (2026-10-10)
- **Size a fake's real-time bound by the poll that observes it, with headroom for slow CI.** A 60 ms bound against `vi.waitFor`'s 50 ms poll flaked; harness defaults are 2 s / 5 s and timeout tests set their own short bound. (2026-10-10)
- **Hand work between model lanes through one task-file contract section; each question becomes a numbered note.** (2026-10-10)
