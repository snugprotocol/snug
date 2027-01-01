# Snug — Threat Model

- **Version:** 3.17 · **Date:** 2026-12-31 · **Tasks:** TASK-20260820-threat-model-v1 (v1) · TASK-20260821-hardening-polish (v2) · TASK-20260821-launch-security-review (v3) · TASK-20260904-app-sharing (v3.1) · TASK-20261003-host-bindings-complete (v3.2) · TASK-20261008-p0-clearance (v3.3) · TASK-20261009-scheduling-framework (v3.4, v3.5) · TASK-20261009-scheduled-run-open-app (v3.6) · TASK-20261010-cross-app-access (v3.7) · TASK-20261010-host-broker (v3.8) · TASK-20261010-host-broker PR-2 (v3.9) · TASK-20261010-host-broker PR-3 (v3.10) · TASK-20261010-host-broker PR-4 (v3.11) · TASK-20261010-host-broker PR-5 (v3.12) · TASK-20261010-host-broker PR-6 (v3.13) · TASK-20261023-siwc-chatgpt-plan (v3.14) · TASK-20261221-claude-key-models (v3.15) · TASK-20261221-proven-updates (v3.16) · TASK-20261231-hardening (v3.17)
- **What v3.17 added (2026-12-31).** The replace confirm on every file-import route (TASK-20261231-hardening; no ADR, no published schema, frame or wire byte; no delta file — written here directly): Settings' *import snug file* replaced the whole database without asking. It now passes the same confirm-then-replace the `.snug` open route uses (`confirmThenReplaceUserFile`), so no picked file replaces the user's data until they say so in the in-page dialog. One table of limits (`userDbReplaceRefusal`) is read before the ask, after it and inside the restore's own writer: a locked file and a file written by a newer Snug are never replaced, and a restore — which adopts the picked file whole — is refused where nothing can be written and where no credential can be used. That last limit is a C1 defect **fixed rather than described**, found by the task's plan review and confirmed by a test that failed first: Settings renders while the database is unreadable, so the new route would have written a picked file's `snug_secrets` raw into the host kit. A5's controls and one §5 row state what holds. Not changed: the sync routes (pull-merge, `applyRemote`, `recoverFresh`) replace data under their own controls, and what an untrusted import may bring in stays open (R-20). A targeted edit, not a re-attack.
- **What v3.16 added (2026-12-22).** Proven updates (TASK-20261221-proven-updates; ADR-0082, amending ADR-0012 and ADR-0019; no published schema, frame or wire byte): a change asked for in an app's chat works on a draft and is booted, before it is installed, in a second hidden frame of the app — the unmodified `SnugAppFrame`, same sandbox and CSP — against a throwaway copy of the app's own data, with the runner's boot reporter (added by the playground through `injectBootReporter`) behind a per-rehearsal nonce; nothing in that frame is answered and it never becomes the app's live instance. A large app is worked on through a map and two read-only tools that read only the draft's text (literal search), or a three-line read request in text for a brain without tools, across fresh contexts seeded by a host-written handoff note that copies no tool output and no provider text. Delta: `threat-model-delta-proven-updates.md`. One C1 defect older than this change was **fixed rather than described**: the Chat Completions route (the OpenAI key option, a local model, the hub, the kit's runner) forwarded a provider's raw error text — and OpenAI's 401 repeats the bearer it is sent, measured 2026-10-23 — into the app iframe, a scheduled step's hidden frame and a hub's clients. It is closed at the source (named results with fixed sentences for 401 and 403, the package's one key scrub for the rest) and at the one door the app transport's answers leave by; one §5 C1 row states what holds, and R-129's error path is closed. R-138 … R-145 record what is accepted.
- **What v3.15 added (2026-12-21).** The Claude key option asks the account (TASK-20261221-claude-key-models; ADR-0083, amending ADR-0036, 0046 and 0078 §8; no published schema, frame or wire byte; no delta file — written here directly): a saved Anthropic key is now sent to ONE MORE endpoint of the same host, `GET https://api.anthropic.com/v1/models`, to list the models and thinking levels the account offers, on four occasions and never at start-up; the Messages call carries the chosen level and sends a reply's thinking blocks back inside a tool loop. Custody does not move: the key stays in `snug_secrets`, is read per call and is never held by the list's store. Four §5 rows state what holds — the one host and the refused redirect, the failure path that carries no key, the list as untrusted text, the thinking blocks as opaque content that is never persisted. Two defects on the pre-existing Anthropic path were **fixed rather than described**: on the web the Messages POST followed redirects with `x-api-key`, and provider text — an HTTP error body, the in-stream `error` event, a thrown fetch's message — was forwarded with no scrub for the key. R-135 … R-137 record what is accepted; R-129 is narrowed. A targeted pass, not a re-attack: each slice had a fresh-context verifier that probed the C1 path (journaled in the task file), and v3's §9 boundary still describes the last full pass.
- **What v3.14 added (2026-10-24).** *Use my ChatGPT plan* (TASK-20261023-siwc-chatgpt-plan; ADR-0078, amending ADR-0014, 0021, 0036, 0046 and 0059; no published schema, frame or wire byte): the desktop gains a third way for apps to think, the user's own ChatGPT plan through OpenAI's *Sign in with ChatGPT*, offered only where the platform carries the custody seat (the desktop — the hosted playground, the web kit and the local-host kit cannot construct the mode, and a roaming file that asks for it is coerced there with the note). The credential is a **rotating, per-host** OAuth session, so for the first time a credential lives **beside** the user file rather than in `snug_secrets`: `~/Snug/.chatgpt-plan/session.json`, `0600` in a `0700` dot-directory the existing user-file commands cannot name, written temp-`create_new`-rename-fsync by three shell commands whose wall is the invoke key — so it never rides an export, a sync push, a share or the passphrase encryption (§2 amended). The protocol runs in the page as a DI-pure keeper in `packages/auth` — PKCE, signed state, dynamic registration, RS256 ID-token checks against OpenAI's JWKS, one serial mutation queue with a session epoch (a sign-out can never be resurrected by a late refresh), single-flight refresh persisted before re-verification, best-effort revocation — holding no token between uses. Inference goes through a new Responses adapter behind `runAgentTurn` over a `BearerSource` seam, never a key: 401 and 403 forward no provider prose (the measured 401 echoes the bearer), every other detail is redacted then capped, a stream is decided by status and never by `content-type`, and the output cap is a client-side abort. Every routing seat answers *chatgpt* and reads no BYOK key; a signed-out, ungranted or limited plan is a named result, never a reroute to a key, a local model or the demo brain; per-app pins are scoped to the mode family that made them (provider-less pins stay unscoped). The sign-in has its own loopback transport over a port-filtered listener, and its error delivery opts in by an `onError` handler; the wizard's is byte-identical. The protocol's in-text JWT matcher is bounded (`{8,4096}` a segment) after the unbounded form overflowed V8's regex stack on an 8 MiB run; the C1 scanner's whole-value rule is a linear charset check with no length limit (Gate 5). Scheduled *Ask* steps may spend the plan (owner's call), on the model's default level, a live limit refused by name and never retried, a remembered one never refusing at the gate; launch catch-ups wait for the keeper's first read. Two C1 rows are added; R-124 … R-134 record what is disclosed rather than prevented (plaintext at rest, the bearer in page memory per send, the client-side cap, the shared allowance, the preview, the adapters' security lane, the rotation-loss window and two uncoordinated shells, first-sign-in substitution, data use OpenAI's documents leave unstated, a local process ending a sign-in, and an unguarded `clear`).
- **What v3.13 added (2026-10-12).** The starter wave (TASK-20261010-host-broker PR-6; ADR-0074 §7's Q7 and ADR-0075's Q9 landed; no frame, published schema or wire byte): the copy-exactly hooks block carries `useHostEvents`, the schedule hook (`useSnugSchedule`, `proposeSchedule`) and the access hook (`useSnugAccess`) as sections 6–7, each family held to ONE contract suite for the module and the embedded form, and KB 85's listener and KB 87's helper are retired; the twelve starters re-copy it. The app-side BRIDGE, in both forms, now accepts a frame only from `window.parent`: the two retired snippets checked the source and neither bridge did, so a sibling frame in the same document (a hidden scheduled frame beside a visible one, through `parent.frames[i].postMessage`, where the null origin says nothing) could have settled calls, rung every named subscriber and driven another app's schedule handler (the Gate-2 blocker) — negative rows in both forms pin it, with no window `error` event allowed to hide a throwing guard. A schedule handler's throw path is bounded in both forms; the embedded `proposeSchedule` checks structure only, and the host's strict parse stays the gate. The tool-free inline core carries sections 1–5 and says, in the template's voice, that 6–7 are not in it. The SDK-hook row is rewritten for both forms, one row is added (the bridge's source guard, scoped to the bridge), the access capability row names the embedded form, the scheduling-proposals delta is amended in place and re-hashed (no new delta); R-123 names the listeners a starter writes itself outside the guard (whatsapp's doorbell, ledger's open-url bridge).
- **What v3.12 added (2026-10-12).** Discovery, declarations and the chat's change to another app (ADR-0076 §2, §6, §7, §11 and two new decisions; spec 1.3 STAGED — no frame, published schema or wire byte): an app may say in its own HTML head what it would like to read (one quoted `<meta name="snug:access-wants">` read by a small, total grammar; derived at every version the host is given and re-derived on EVERY import, so a file's own row is never read; shown as one sentence on the shared install preview, never on the Hub tile, never a grant); the host suggests pairs from declarations alone (a table-tier match against the source's registered schema, never a `share` or imported app, the sheet pinned to one source and ticking only those tables, the grant carrying the host's purpose), a source may OFFER itself, the grant created read-only (a forged write refused in `carryOut`; a later *allow again* may widen it, R-118), and the Hub tile says in words how many apps an app reads and is read by. The chat may PROPOSE one statement to a table ticked *can also change rows* — renamed to the source's table through a grammar that re-parses twice, planned without the seat, shown on its own strict card with the host's count line, applied only by *apply to Ledger* after the grant's id AND `grantedAt`, the source, the table, the policy and a fresh count are re-checked — and every applied change is undoable from the source's access unless its journal write fails after the commit (R-113); imported cards are dropped by their parsed key and judged by VALUE. *Fetch new data first* reaches the chat (a toggle) and a schedule step (the user's tick, stripped from every proposal channel) through the one service, ≤ 2 sources, counted in the run, recorded as host facts; a cancelled fetch in an OPEN source keeps refusing until its result or deadline, a reset writes nothing, and a swap latches every refresh. A sync resolution carries the losing copy's access-history lines into the winner both ways and a stop made on either side wins (journals follow the winning data; data never merges); an untrusted import marks every app whose versions or install source differ, and the consent sheet says *arrived with a file you imported* in place of any provenance the file could forge. The §5 SQL-reach row rewritten for the chat's per-card change; the access family moved from §6's heading into §5 (where v3.7 placed it in words, so TM4 now reads its paths), its trusted-pull clause amended and five rows added (the declaration, discovery and the offer, the imported marker, the history carry, *fetch first* and its abort seam); R-52 and R-71 amended, R-75 and R-91 extended, R-89 restated, R-77 closed for new imports, R-101 kept open by name; R-111 … R-122 record what is disclosed rather than prevented.
- **What v3.11 added (2026-10-12).** Host-native jobs and the task write authority (ADR-0076 §9; ADR-0033's shape, its first arming surface; spec 1.2 unchanged on the wire — a STAGED editorial revision): an unattended *Ask [app]'s AI* step may carry *let it look things up*, and the host itself — the app never opens — runs ONE bounded agent turn (8 tool calls, 10 round trips, every AI call asked of the day's ceiling at the adapter, its own deadline inside the queue's bound, host identity + a scheduled-agent layer with the app's contract last) over `data_query` (own data, and the away-ticked shared tables with the `read` line first), a scheduled `data_propose_write` behind ONE proposal gate, and `fetch_connection` — a GET with no method seat, host-pinned (a multi-host connection composes the ONE API host its APPROVED requirement declares, re-asserted before the executor), sidecar and LAN rows out, counted before the executor, refused for the rest of a turn that has read another app's data, every returned string shape-scrubbed. The user may let a schedule whose app steps name ONE app **make its changes on its own**: the tick (off on every mount, never seeded) arms `writeAuthority` for the app's current version; a widening edit, the app's code changing from any source, its deletion, every untrusted import and two stop acts disarm; at the end of a finished run the walk re-dry-runs the `ok` steps' items of that app in order, cuts at 200 rows, re-reads the authority from the file immediately before ONE capture-seat call that commits only what its journal admits before `COMMIT`, and records the change as ROWS in `ownUndo:<appId>:<bucket>` (20 live a schedule, refused rather than evicted) with the run's `applied` group in the same tick, undoable for seven days. The user's own approvals journal to the same store. Rule 4′ stands: no scheduled write of another app's data. The §5 scheduled family's intro and its two rows (the import, the *Ask* step) are rewritten and three rows added (the fetch tool, the authority and its walk, the own journal); R-53 amended, R-89 restated, R-51, R-71, R-72 and R-75 extended, R-88 closed; R-98 … R-110 record what is disclosed rather than prevented.
- **What v3.10 added (2026-10-11).** Writes with an undo, refresh on demand and the doorbells (ADR-0076 §4–§8, §10; spec 1.2): the one sanctioned crossing widens from a read to a bounded, journaled, reversible WRITE — one plain literal-valued statement per `write`, the column rule decided from the schema and the scope (a withheld, credential-named, generated or masked column named anywhere is refused before any dry run — the three row-count oracles closed), the table facts at the plan and again at the apply (no trigger, no foreign-key action, no `ON CONFLICT REPLACE`, no CHECK over an unshared column; a DELETE only on a fully shared table), the dry run in the Worker on a fresh scoped copy, the apply as ONE synchronous span on the live handle through a driver seat (`BEGIN IMMEDIATE`, per-apply-named TEMP capture, the statement, every captured cell walked under its column, `COMMIT`; `ACCESS_BUSY` from a per-namespace transaction flag), an undo journal that holds ROWS and never statement text (the inverse rebuilt at undo time with bound parameters and an after-guard that fails whole), the `wrote` line with the journal entry before the answer, and id-only doorbells coalesced 2 s. A grant may carry `kv` (the key-value store crosses through the ONE credential walk over the parsed value) and `refresh` (the source runs where it lives under a REFUSING posture, behind three gates, once per five minutes, counted on the file's day, logged `refreshed`); `discover` answers a class from a per-reader cache. The §5 SQL-reach row is rewritten for writes (its enforcement and test paths are PR-3's planned files — TM4 is red until they land); R-74 amended; R-76, R-86 and R-87 closed; R-89 … R-97 record what is disclosed rather than prevented, and the delta names two pre-existing facts (sql.js `export()` discards an open transaction; the read mask is start-anchored).
- **What v3.9 added (2026-10-11).** The access doors (ADR-0076 §1–§3): ONE policy and ONE service behind today's frame handler, the chat beside an app and the scheduler's *Ask the AI* step. The chat's brain sees the granted tables materialised THROUGH the Worker into its throwaway copy (only the scope's columns, after the withhold and the mask; per-table and per-set caps; attached only to a statement that names one, with a `read` line written first), the scheduler's step sees the same tables under the away posture, and the brain can ASK for access through a card under the ask ladder's own rungs. An unbound *while it's open* grant is readable by nobody; a session grant is never read without someone present. The §5 SQL-reach row is rewritten for the main-thread case; R-71 and R-78 are extended; R-85 … R-88 record what is disclosed rather than prevented.
- **What v3.8 added (2026-10-10).** One instance per app (ADR-0077): a scheduled run of an OPEN app no longer mounts a second, hidden copy beside it — it is DELEGATED to the visible frame under a run-scoped ask gate that asks the present user and consults no remembered or standing grant, the frame that hosted it stays ask-only until reopened, the access door closes for the run's window, a run follows the app at most once and never after a change went out, and the day's ceilings are asked before dispatch. R-62 and R-70 are rewritten (R-70 retires for the delegated case and keeps only the follower-tab shape); R-79 … R-84 record what is disclosed rather than prevented.
- **What v3.7 added (2026-10-10).** The one sanctioned crossing between apps: a reader app reads a source app's tables under a user-granted, read-only, logged, revocable access grant (ADR-0075). The §5 row "LLM-authored SQL cannot reach hub tables or other apps' data" is rewritten for it; a new §5 family states what holds — the host-assigned binding, the scoped scratch copy in a bounded worker with its drops verified and credential columns withheld, the strict record with its import reconciliation, the source-kept history, the consent surface; R-71 … R-78 record what is disclosed rather than prevented.
- **What v3.2 added (2026-10-04).** The local host process the agent plugin spawns can now
  answer an app's think on a second agent the user already has — their own `codex` CLI beside
  their own `claude` (ADR-0071) — so the brain is treated as a principal: every driver is
  tool-free by construction, and Codex, whose posture no logged-in run has yet shown, answers
  only when the user pins it. One kit page now serves every binding (ADR-0072); the runner's
  lock and control socket were rebuilt (the control socket gained `launch-url`, the one op that
  answers the bearer); the plugin pins its page by sha256; and chat was measured to run the
  same hosted artifact runtime as a published artifact. §5's new "local runner and its brains"
  table and residuals R-44 to R-49 (R-49 from its Gate 5 note) carry it, with notes added to R-11, R-40 and R-42; the delta
  `threat-model-delta-brains-and-chat.md` is the detailed record, and
  `threat-model-delta-local-host-process.md` was revised for the lock and socket. A targeted
  consolidation, not a re-attack: each row was traced to the code on the task's branch, and
  each range's guards were mutation-checked by that range's own independent verifier
  (journaled in the task file); no fresh adversarial lane attacked this surface for this
  version, and v3's §9 boundary still describes the last full pass.
- **What v3.1 added (2026-09-04).** App sharing (ADR-0063/0064): third-party app code can
  now enter a hub as a shared bundle and propose connections on its own `shared` channel;
  and the hosted instance runs its first endpoint — a content-blind relay for share links.
  Rows in §5 (authoring, C1, C2) and residuals R-34 through R-39 carry it; the delta
  `threat-model-delta-app-sharing.md` is the detailed record. A targeted pass, not a
  re-attack of the whole surface: v3's §9 boundary still describes the last full pass.
- **Status:** current as of commit-time. This document is audited, not transcribed — every
  enforcement claim below was checked against the code by an adversarial pass that tried to
  break it, and defects those passes found were fixed before each version was written.
- **What v3 changed — the pre-launch pass, and the reason it exists.** v2 stated its own
  limit: its adversarial pass was targeted at four new surfaces, and "the rest of this
  document is v1's, re-checked mechanically but not re-attacked." A launch review that
  inherited that boundary would ship v1's audit as though it were current. v3 therefore
  **re-attacked the whole surface** across seven parallel fresh-context lanes — C1, C2 and
  the desktop IPC census, the net executor's ten gates, prompt injection and LLM egress,
  spec-vs-code conformance, flip-public hygiene, and the reference server plus storage
  custody (the last had **never been assigned a reviewer** in v1 or v2).

  Three defects were **fixed rather than described**: a credential leak in the OAuth error
  seat (the scrub covered only the decoded spelling of a submitted secret, while a provider
  echoing the bytes it received returns the percent-encoded one — see §5's C1 row and the
  §9 record), a false claim in R-8 (the confirm dialog did not render the URL it was
  documented to name), and R-12's missing per-command IPC row. Two numbers that were simply
  wrong were corrected: §1 said "eight deltas" against a twelve-row ledger, and R-12's
  command census was stale in both its numerator and its denominator.

  **What v3 did NOT do** is in §9, stated as plainly as what it did.
- **Reporting:** [SECURITY.md](../SECURITY.md) · **security@snugprotocol.org**

---

## How to read this

Snug's security claims are meant to be falsifiable, so this document is organised to make
falsifying them cheap. Two rules govern it:

**A promise with no named enforcement point is not an invariant.** §5 gives every enforced
invariant a file that enforces it and a test that fails if it regresses. Anything that could
not carry both was moved to §6 — the residuals — rather than being softened into a sentence
that sounds reassuring and commits to nothing.

**§6 has equal standing with §5.** A threat model that lists only wins reads as marketing.
The residuals are the part a reviewer deciding whether to trust this system should read
first, and several of them are sharp. Two are known defects on a platform we therefore do
not ship.

If you are evaluating whether to rely on Snug, read §2 (what is actually protected), then
§6 (what is not).

---

## 1. Scope

**In scope: the reference implementation in this repository** — the protocol bindings, the
iframe runner, the SDK, the per-app database, the connected-fetch executor, the credential
store, the Playground, the reference server, the macOS desktop shell, and the local host
process an agent plugin spawns (Binding B) with the brain drivers it starts.

**The shipped desktop surface is macOS only, through alpha, beta and 1.0.** This is not a
roadmap gap; it is a security decision recorded in
[ADR-0021 D8's addendum](decisions/0021-desktop-shell-transports.md). Windows is a platform
on which C2 is *known to be false* — see R-5 in §6 — so no release in that window ships a
Windows desktop build. Windows desktop is reconsidered **post-1.0**, as its own decision.
We would rather a Windows user learn that here than from an install that quietly breaks the
sandbox.

**Out of scope:** vulnerabilities in LLM providers, browsers, or OS/WebView internals
(reported upstream; mitigated where we can); a user deliberately exporting with secrets
included, or pasting their own key into an unrelated malicious site; secrets present in a
personal sync origin the user connected — that is [ADR-0014](decisions/0014-credentials-local-first.md)
custody working as designed; denial of service against the user's own browser tab or own
self-hosted server; and third-party self-hosted infrastructure misconfiguration.

**This document consolidates 26 per-change threat-model deltas** (§8). A delta is written
for someone who already knows the system and is reading one change; this is written for a
stranger deciding whether to trust the whole thing. Where a delta's residual is restated
here it is marked as inherited, because a model that re-sells an old residual as new is as
misleading as one that hides it.

---

## 2. Assets

What an attacker would actually want, in rough order of severity:

| Asset | Where it lives | What its loss means |
|---|---|---|
| **Credentials** — API keys, OAuth access/refresh tokens, client secrets, signing keys, minted helper tokens | `snug_secrets` in the user's own SQLite file, under the `auth:` namespace — **with one exception since v3.14:** the ChatGPT-plan session (a rotating, per-host OAuth session, [ADR-0078](decisions/0078-chatgpt-plan-mode.md)) lives BESIDE the file on the machine that signed in, `~/Snug/.chatgpt-plan/session.json` (`0600`, in a `0700` dot-directory only three shell commands reach), so it never rides an export, a sync push, a share or the file's passphrase encryption (R-124) | Access to the user's connected accounts — and, for the plan session, the user's ChatGPT plan allowance. The severity anchor for C1. |
| **The user's app data** | Per-app SQLite namespaces in the same file | Personal records: finances, messages, journals. |
| **Other people's messages** | The WhatsApp helper's own store, and thread content reaching an LLM | Third parties who never consented and cannot opt out. See §6 R-9. |
| **The user file itself** (`~/Snug/user.snug`) | On disk. Plaintext by default; **AES-256-GCM ciphertext when the user turns protection on** ([ADR-0043](decisions/0043-passphrase-encryption-at-rest.md)) | Everything above at once — unless protected, in which case an attacker holding the file holds ciphertext and must guess a passphrase offline. |
| **The host page's execution context** | The browser tab / the shell's main window | Total compromise — it holds every credential and calls fetch. See §6 R-1. |
| **The user's attention at a consent gate** | The wizard's review screen; the confirm dialog | The last wall behind several accepted residuals. If review copy degrades, those trades stop paying. |

---

## 3. Adversaries

| # | Adversary | Capability assumed | Primary defence |
|---|---|---|---|
| **A1** | **A hostile micro app** — LLM-authored or user-installed, running in the iframe | Arbitrary JavaScript, including `eval`; full control of its own document | C2: opaque origin, `connect-src 'none'`, no IPC reach |
| **A2** | **A hostile or compromised provider** on a host the user approved | Chooses every response byte; may echo submitted parameters; may run a debug/echo endpoint | Frozen host ceiling; response scrub; bounded error extraction |
| **A3** | **A prompt injector** — text arriving via provider bodies, app rows, or other people's WhatsApp messages | Writes text the model reads as though it were instruction | Fenced untrusted blocks; confirm gate on every mutating call; lane asymmetry (§6 R-7) |
| **A4** | **A hostile connection requirement** — authored by an LLM steered by A3 | Proposes provider name, hosts, field labels, header templates | Admission's borrow ban; template lint; verbatim human review |
| **A5** | **A hostile file** — an import, a `.snug` double-click, a sync image from an untrusted donor | Chooses every byte of a user database | Every file-import route asks before it replaces; import demotes to `declared`; contract reconciliation; single-use open allowlist |
| **A6** | **A local process** running as the same user | Reads any file the user can read | **Unprotected file: not defended** — the OS user account is the perimeter. **Protected file: whole-file AES-256-GCM**, so the bytes are ciphertext at rest. Neither case defends a running host page that has already unlocked. See §6 R-3. |
| **A7** | **A LAN-local attacker**, present at first device pairing | Answers at the typed address before the real bridge | TOFU pin; physical button press. Residual R-6. |

**Deliberately not an adversary: the hub.** [ADR-0013](decisions/0013-hosted-hub-static-zero-backend.md)
removes the backend and [ADR-0014](decisions/0014-credentials-local-first.md) puts custody
in the user's file, so there is no server-side vault to compromise. The honest claim, and
the only one made anywhere: **"your keys never reach our servers; your file, including keys,
goes only to storage you choose."** Never the absolute "keys never leave your file" — a
personal Dropbox the user connects legitimately carries them.

---

## 4. Trust boundaries

Five boundaries. Everything security-relevant happens at one of them.

1. **App iframe ↔ host page.** The strongest boundary. The app has an opaque origin, no
   network of its own, and no capability it was not handed. Crossings are `postMessage`
   frames, zod-validated at the envelope boundary, routed by `contentWindow` identity
   (never `event.origin` — a sandboxed frame's origin is the string `"null"` and would
   accept *any* sandboxed frame on the page).
2. **Host page ↔ provider network.** One seat: the connected-fetch executor and its ten
   gates. It is the only host-side caller that both reads a credential and calls fetch.
3. **Host page ↔ LLM.** What reaches a model is assembled host-side; credentials never do.
   Untrusted content that must reach it is fenced and the instruction restated after. Under
   the local host process the model is reached through the user's own agent CLI, a child of
   that process — an agent that could run a shell or read files unless its driver makes it
   tool-free. Every driver does, by construction of our own (§5, "The local runner and its
   brains"); the one whose posture is not yet proven on a real login answers only when the
   user pins it (R-45).
4. **Webview ↔ native shell** (desktop only). The Tauri IPC bridge, which CSP does not
   govern. Capabilities are main-window-scoped and the invoke key is absent in subframes —
   *on macOS*. On Windows it is not, which is why Windows does not ship.
5. **The user's device ↔ everywhere else.** The custody line. Hub origins never receive
   secrets; personal sync origins carry the full file by explicit opt-in; default exports
   strip secrets and VACUUM. Since v3.1 one more crossing sits here: a share link's bytes
   go to the relay **encrypted in the browser with a key that stays in the URL fragment**
   (ADR-0064) — the relay is on the far side of this line and is designed to be blind.

---

## 5. Enforced invariants

Each row: what is promised, the file that enforces it, and the test that would fail if it
regressed. A row that could not name both is not here — it is in §6.

Paths are repo-relative. A mechanical check (`pnpm run check-threat-model`) verifies that
every path in this table still exists, so a refactor that moves an enforcement point cannot
silently leave this document citing a file that is gone.

### C1 — the token boundary

Credentials never enter the app iframe, never reach the LLM, never reach a publisher.

| Invariant | Enforcement | Test |
|---|---|---|
| An app cannot send a credential-shaped header across the bridge | `packages/protocol/src/frames.ts` — `netRequestSchema` refuses `STRIP_HEADERS` names; the whole frame is malformed | `packages/runner/src/__tests__/host-net.test.ts` — a credential-carrying request is answered MALFORMED, handler never called |
| The runner is value-blind — it never imports the credential layer | `packages/runner/src/host.ts` relays; no `@snugprotocol/auth` dependency exists | `packages/runner/src/__tests__/net-value-blind.test.ts` — source-walking lint over shipped sources |
| Injected credential values are scrubbed from response bodies, headers and error messages | `packages/auth/src/scrub.ts`, applied at the executor's delivery seat in `packages/auth/src/connected-fetch.ts` | `packages/auth/src/__tests__/scrub.test.ts` |
| A provider's error body cannot carry credential material out of the OAuth seat — **in either spelling** | `packages/auth/src/oauth-service.ts` — **the value scrub is the control**: the submitted secret values are known exactly here (`postForm` holds the `URLSearchParams` it sent) and are scrubbed on both sides of the extraction, as **both the decoded and the percent-encoded form**. The encoded candidate is derived from `URLSearchParams` itself, because that is the serializer that actually wrote the request and it disagrees with `encodeURIComponent` on space. `packages/auth/src/provider-error-detail.ts` bounds *volume and shape* only, and re-scrubs its own output because `JSON.parse` decodes `\u` escapes | `packages/auth/src/__tests__/oauth-error-echo.test.ts` (incl. a base64-shaped token whose two spellings differ — see the v3 note below), `packages/auth/src/__tests__/provider-error-detail.test.ts` |
| Host-bound injection is strict always — no bypass flag exists | `packages/auth/src/app-host-freeze.ts` (exact-hostname, punycode-normalized both sides) | `packages/auth/src/__tests__/browser-safe.test.ts` — source lint **plus a runtime signature walk** over real exports |
| Hub-bound sync and default exports carry no secrets | `packages/db/src/userdb/userdb.ts` — strip then VACUUM | `packages/db/src/userdb/__tests__/auth-custody.test.ts` |
| Credentials never reach the LLM's context | `apps/playground/src/agent/providerTools.ts` renders the already-scrubbed result | `apps/playground/src/__tests__/providerTools.test.ts` — asserts the credential reached the *wire* and is absent from the *model-bound string* |
| A shared app bundle carries no secret, no grant field, no history, no chat, no data row — and a `lanHost` row exports without the sharer's collected address | `packages/db/src/userdb/app-bundle.ts` — `buildAppBundle` reads identity, current html, contract, DDL, chosen docs and requirement halves only; `stripRequirementForShare` | `packages/db/src/userdb/__tests__/app-bundle.test.ts` — byte-scan of the serialized bundle for the secret value and every grant column |
| A share link's key never reaches the relay — not in the URL, a header or the body — and the revoke token/key never reach a hub origin or a default export | `apps/playground/src/share/relayClient.ts` (takes ciphertext / id / token only); `apps/playground/src/share/shareLinks.ts` (token + key in `snug_secrets`) | `apps/playground/src/__tests__/shareLink.test.tsx` — fetch spy; default-export scan |
| The ChatGPT-plan session never enters the user file, and no command but its own three can read it | `apps/desktop/src-tauri/src/chatgpt_session.rs` — the ONE fixed path `~/Snug/.chatgpt-plan/session.json`, `0700` dir / `0600` file, `create_new` temp → rename → dir fsync, opaque bytes ≤ 64 KiB, nothing logged; `apps/desktop/src-tauri/src/userfile.rs` — `valid_name` refuses a leading `.` and every separator; `packages/auth/src/chatgpt-plan.ts` — the keeper's only store is that seat | `apps/desktop/src-tauri/src/chatgpt_session.rs` — `cargo test` (modes incl. the temp's, atomicity, the cap, the path; the user-file commands refuse the dot-dir); `apps/desktop/src/__tests__/gateIpc.test.ts` — refused ×3 from an app frame, effect-sensor dispatchables that never record a body |
| A ChatGPT-plan error never carries the bearer into a message | `packages/adapters/src/openai-responses.ts` — 401/403 answer fixed sentences (`CHATGPT_ERROR_SENTENCES`), never provider prose; `packages/adapters/src/errors.ts` — `redactThenCap`: the failing attempt's bearer scrubbed after extraction, then the bounded JWT shape from `packages/protocol/src/security.ts`, then the 200-character cap | `packages/adapters/src/__tests__/openai-responses.test.ts` — the echoing 401 before and after a refresh, straddling and `\u`-escaped echoes, scrub-before-cap; `packages/protocol/src/__tests__/jwt-shape.test.ts` — an 8 MiB `eyJ…` run completes, and a JWT with a 5 KB payload is still a whole-value reject; `apps/playground/src/__tests__/chatgptLeak.test.ts` — the echoing bearer through the real adapter, the app transport and the scheduled think, then the frame reply, the run row, an `includeSecrets` export and a share bundle scanned |
| A saved Anthropic key leaves the host page for `https://api.anthropic.com` only — on the model-list call as on a turn — and a redirect is never followed with it | `packages/adapters/src/anthropic-models.ts` — the origin is a constant with no option to move it; `redirect: 'error'`; a 3xx or status-0 answer, and a final `response.url` off that origin, are refused; a thrown error's text is dropped. `packages/adapters/src/anthropic.ts` — `redirect: 'error'` on the Messages POST. `apps/playground/src/agent/adapter.ts` — the key arm passes no `baseUrl`. `apps/playground/src/state/anthropicModels.ts` — the key is read at fetch time and never held (no hash of it either), and nothing is asked unless the mode is the key option, the brain is the file's own, a key is present and the platform shows brain settings | `packages/adapters/src/__tests__/anthropic-models.test.ts` — the header, the origin, the 3xx / opaque / foreign-url refusals; `packages/adapters/src/__tests__/anthropic-thinking.test.ts` — the POST refuses a redirect; `apps/playground/src/__tests__/anthropicModels.test.ts` — the gate (no request in another mode, on another brain or without a key), the key read at fetch time and absent from the store; `apps/playground/src/__tests__/anthropicSendMatrix.test.ts` — the arm never passes `baseUrl` |
| An Anthropic failure never carries the key into a message, a result or an inspector entry | `packages/adapters/src/errors.ts` — a 401 and a 403 answer the fixed `ANTHROPIC_ERROR_SENTENCES`, from the list and from a send, and their body is never read; `redactThenCap`. `packages/adapters/src/anthropic.ts` — `errorBodyText` forwards only the decoded `error.message` of a JSON object (any other body forwards nothing but the status); `keyScrubber` is the ONE path for that message, the in-stream `error` event and a thrown fetch's text: the whole key replaced in place, any six-character run of it — as written or behind up to four layers of escapes — withholding the message whole, a key-shaped token replaced; all of it before the 200-character cap and linear in the text. `packages/adapters/src/anthropic-models.ts` — a list failure is a code and a fixed sentence, never provider text | `packages/adapters/src/__tests__/anthropic-thinking.test.ts` — echo forms × statuses × body shapes, the SSE event, the thrown fetch, redact-before-cap, megabyte inputs; `packages/adapters/src/__tests__/anthropic-models.test.ts` — 401, 403 and the rest with a body that echoes the key; `apps/playground/src/__tests__/anthropicSendMatrix.test.ts` — the store snapshot and the inspector entry |
| A Chat Completions failure carries no provider text for a 401 or a 403 and, for any other status, never the bearer it sent or six consecutive characters of it (blind forms: R-141); and every answer the playground's app transport gives a frame leaves through one scrubbing door (throws outside it: R-145) | `packages/adapters/src/openai.ts` — a 401 and a 403 answer `chatCompletionsAuthFailure`'s named result and fixed sentence (`packages/adapters/src/errors.ts`, `CHAT_COMPLETIONS_ERROR_SENTENCES`) and their body is never read; every other status's excerpt and a thrown fetch's text pass `keyScrubber` (`packages/adapters/src/key-scrub.ts`) before the 200-character cap: the bearer replaced in place, the text withheld when six of its characters remain as written, behind escapes or as a JSON reader decodes it, an `sk-…` shape replaced. `packages/adapters/src/local.ts` — only the adapter's own placeholder bearer is exempt. `apps/playground/src/agent/transport.ts` — `answerForApp`: every answer of the seam, a throw of its own code included (fixed words, nothing thrown is bound). `apps/playground/src/schedule/scrub.ts` — `failureForApp`: at most 2,048 characters of a reason read and 1,000 forwarded, shapes redacted, withheld whole when it still looks like a credential, holds six characters of the key the seam handed over, or was read in part and changed by the scrub; a `code` only as `/^[A-Z][A-Z0-9_]{0,63}$/`; four fields rebuilt. `apps/playground/src/schedule/scheduledTransport.ts` — a scheduled step's failed reply takes the same wall | `packages/adapters/src/__tests__/chat-completions-credentials.test.ts` — 401 and 403 from OpenAI and from any other endpoint with the body unread, the echo whole, in part and escaped on other statuses, scrub-before-cap, the thrown fetch, megabyte bodies; `apps/server/src/__tests__/invoke-credential-echo.test.ts` — the hub's `/invoke`; `apps/host/src/__tests__/composeLocal.test.ts` — the kit's runner bearer; `apps/playground/src/__tests__/appFailureScrub.test.ts` — read at the frame the real runner host posts, at every seat: megabyte reasons under a time bound, a key across the read limit, the code pattern, a seam that throws, and a source-text guard that every `send` answers through the door; `apps/playground/src/__tests__/scheduledTransport.test.ts` |
| The account's model list is untrusted network text: it holds no key and no provider prose, and a model's name is only ever rendered as text | `packages/adapters/src/anthropic-capabilities.ts` — `parseAnthropicModel` is total, drops an id that fails `isModelId` and keeps a level only if it matches a bounded lower-case pattern. `apps/playground/src/state/anthropicModels.ts` — memory only (never the user file, a browser store or an export); a failure is a code and its fixed sentence. `apps/playground/src/ui/AccountModelOptions.tsx` — `display_name` is a React text child | `packages/adapters/src/__tests__/anthropic-capabilities.test.ts`; `apps/playground/src/__tests__/anthropicModels.test.ts`; `apps/playground/src/__tests__/claudeKeyPickers.test.tsx` — markup in a name is never parsed, and the key is in no rendered node but its own input even when Anthropic's answer echoes it |
| A reply's thinking blocks are opaque provider content: sent back unchanged only inside the tool loop that produced them, never persisted, never shown | `packages/adapters/src/agent-turn.ts` — the result's `providerContent` rides the assistant message the loop appends, and nothing else; `packages/adapters/src/anthropic.ts` — `toAnthropicMessages` sends those blocks verbatim when present. `apps/playground/src/run/llmInspector.ts` — a one-line marker (a count and fixed words) replaces the blocks before anything is retained | `packages/adapters/src/__tests__/anthropic-thinking.test.ts` — each later leg carries every earlier leg's blocks byte-identical and in order; `apps/playground/src/__tests__/anthropicSendMatrix.test.ts` — the turn's result carries text only, the next turn replays history as text, the inspector shows the marker, never a signature |

### C2 — sandbox integrity

| Invariant | Enforcement | Test |
|---|---|---|
| App iframes are `sandbox="allow-scripts"`, never `allow-same-origin` | `packages/runner/src/react/SnugAppFrame.tsx` — static literal on the only production frame | `packages/runner/src/__tests__/source-guard.test.ts` (package) and `scripts/check-sandbox-guard.test.mjs` (workspace-wide — a widened frame in any app directory fails) |
| Apps have no network of their own (`connect-src 'none'`) | `packages/runner/src/csp.ts` — frozen `RUNNER_CSP`, injected via DOM parse | `packages/runner/src/__tests__/csp.test.ts`; real-browser probes in `apps/desktop/src/gate/csp.ts` |
| The CDN allowlist is fixed and the policy is not parameterizable | `packages/protocol/src/constants.ts` — module-level `as const`; `injectCsp` has arity 1 | `packages/runner/src/__tests__/source-guard.test.ts` |
| A self-navigating app is permanently cut off | `packages/runner/src/host.ts` — navigation credits, consumed in full, fail closed | `packages/runner/src/__tests__/host-lifecycle.test.ts` |
| A SHARED preview runs without the LLM transport until the user arms it, and nothing from a received bundle is rendered as HTML | `apps/playground/src/share/consentTransport.ts` (named `CONSENT_REQUIRED` refusal); `apps/playground/src/run/RunView.tsx` (`isSharedId && !aiArmed`); text-node rendering in `apps/playground/src/share/SharedShelf.tsx` | `apps/playground/src/__tests__/sharedSurfaces.test.tsx` — frame keyed to the un-armed preview; hostile-bundle render test |
| Shell IPC is unreachable from a sandboxed subframe (macOS) | `apps/desktop/src-tauri/capabilities/main.json` + the invoke-key gate | `apps/desktop/src/gate/ipc.ts`, run by the in-shell gate — **see R-11 on cadence** |
| The token-releasing sidecar command is unreachable from a sandboxed subframe — proven per command, not by family | `apps/desktop/src-tauri/src/lib.rs` registers `sidecar_wizard_fetch` separately from `sidecar_fetch`, and `apps/desktop/src-tauri/src/sidecar.rs` fronts the wizard route table with it (`GET /pair/status` releases the helper's access token); capabilities are per-window, so the invoke-key gate is the actual wall | `apps/desktop/src/gate/ipc.ts` — `ipc-sidecar-wizard-fetch-refused` (a keyless, well-formed invoke of `/pair/status` from a srcdoc frame, on its own callback slot) **plus** `ipc-sidecar-wizard-fetch-dispatchable`, the positive twin — **see R-11 on cadence** |
| The shell's UPDATE commands are unreachable from a sandboxed subframe — per command, not per family | `apps/desktop/src-tauri/capabilities/main.json` grants `updater:default` + `process:allow-restart` to the main WINDOW only — but capabilities are per-window, never per-frame, so the invoke-key gate is the actual wall | `apps/desktop/src/gate/ipc.ts` — `ipc-updater-check-refused`, `ipc-updater-install-refused`, `ipc-process-relaunch-refused` (keyless well-formed invokes from a srcdoc frame) **plus** `ipc-updater-check-dispatchable`, the positive twin — **see R-11 on cadence** |
| The shell's HELPER-INSTALL command (download-and-execute-as-user, ADR-0060) is unreachable from a sandboxed subframe — per command | `apps/desktop/src-tauri/src/lib.rs` registers `helper_install` separately; every guard (signature, content pin, admission, caps) is Rust-side | `apps/desktop/src/gate/ipc.ts` — `ipc-helper-install-refused` (keyless well-formed invoke from a srcdoc frame) **plus** `ipc-helper-status-dispatchable`, the positive twin |

### The network ceiling

| Invariant | Enforcement | Test |
|---|---|---|
| An app reaches only hosts the user approved into that connection's frozen ceiling | `packages/auth/src/app-host-freeze.ts` — exact hostname; empty set fails closed | `packages/auth/src/__tests__/connected-fetch.test.ts` — suffix tricks, case, userinfo |
| SSRF literals are refused even when present in a ceiling | `packages/auth/src/net-guards.ts` — loopback, RFC-1918, link-local/metadata, CGNAT, IPv6 forms; malformed fails closed | `packages/auth/src/__tests__/net-guards.test.ts` |
| Redirects are never followed on any transport | `packages/auth/src/connected-fetch.ts` (`redirect: 'manual'` + status check); `apps/desktop/src/platform-desktop.ts` (`maxRedirections: 0`) | `packages/auth/src/__tests__/connected-fetch.test.ts`; `apps/desktop/src/__tests__/netTransport.test.ts` |
| Mutating methods require the user's confirmation **before** any credential is read | `packages/auth/src/connected-fetch.ts` — gate 6 precedes gate 8 | `packages/auth/src/__tests__/connected-fetch.test.ts` — a denied POST performs no fetch and resolves no credential |
| …including sends to the WhatsApp helper | `packages/auth/src/connected-fetch.ts` — gate 6a, after gate 6 | `packages/auth/src/__tests__/sidecar-transport.test.ts` — confirmed-first, denied-never-sends, GET positive twin |
| Two approved rows claiming one host refuse rather than tiebreak | `packages/auth/src/connected-fetch.ts` — `NET_AMBIGUOUS_CONNECTION` | `packages/auth/src/__tests__/slot-routing-regression.test.ts` |
| An app cannot mutate the ceiling, and a staged edit cannot widen it pre-approval | `packages/db/src/userdb/userdb.ts` — reserved table prefixes; frozen `allowed_hosts` | `packages/auth/src/__tests__/connected-fetch.test.ts` |
| Imported connection rows cannot serve traffic | `packages/db/src/userdb/userdb.ts` — demote to `declared` + `imported=1` | `packages/auth/src/__tests__/connected-fetch.test.ts` |
| The desktop's native fetch admits plain http ONLY to RFC-1918 literals, and https on any port but never to a loopback spelling, link-local, 0/8 or an IPv6 literal | `apps/desktop/src-tauri/capabilities/main.json` — `http:default` allow + deny (exact-octet regex hosts) | `apps/desktop/src-tauri/src/http_scope.rs` (the plugin's matcher over the file, ≡ `lanfetch::is_rfc1918_ipv4_literal`); `apps/desktop/src/gate/netScope.ts` (the real plugin, in-shell) |
| An app holding a sidecar connection FACT (any status — a `declared` imported row binds too) has its LLM-bound payloads scrubbed of observed third-party identities and jid/dialable primitives, guarded inside BOTH leaf transports and the provider lane's sidecar-class results (classified by the canonical `parseConnectionUrl` grammar with the executor's own normalization); the app-message guard fails closed on an unreadable directory, the provider lane surfaces scrub failures as tool errors, malformed envelopes take the scrubbed raw path. NOT covered, by design: the chat data lane's replay of app-persisted rows (R-9 disclosed residual) | `apps/playground/src/agent/pseudonymizeEgress.ts` (per-send guard in `createDirectAppTransport` + `createServerAppTransport`) + `apps/playground/src/state/sidecarIdentity.ts` (harvest at the `sidecarAppFetch` seat; session-scoped memory reset on import/restore/revoke/delete) + `apps/playground/src/agent/providerTools.ts`; directory revoke-wipe in `packages/db/src/userdb/userdb.ts` | `apps/playground/src/agent/__tests__/pseudonymizeEgress.test.ts` (27, incl. scope negative, fail-closed, stale-predicate, declared-row, id-preservation) + `apps/playground/src/__tests__/sidecarIdentityHarvest.test.ts` (7, incl. C1 negative + session reset) + `providerToolsSidecarScrub.test.ts` (4, incl. non-canonical spellings) + `packages/db/src/userdb/__tests__/sidecar-identity-wipe.test.ts` (7, incl. import-survival) |

### Authoring and consent

| Invariant | Enforcement | Test |
|---|---|---|
| An LLM-authored requirement cannot borrow a registry provider's identity to author its own credential prompts | `packages/auth/src/requirement-admission.ts` — borrow ban with boundary-aware segment matching | `packages/auth/src/__tests__/channel-admission.test.ts` |
| A header template may only reference pinned helpers and declared fields, and lint and engine agree on every quoting shape | `packages/auth/src/template-lint.ts` + `packages/auth/src/template-engine.ts` — enforced at the render seat | `packages/auth/src/__tests__/template-parity.test.ts` |
| An app cannot forge starter authoring provenance | `apps/playground/src/starter/starterDeclaration.ts` — install source **and** both HTML versions must match bundled bytes | `apps/playground/src/__tests__/starterDeclaration.test.ts` |
| A shared bundle's connections are admitted on their OWN channel — borrow ban, confusable guard, `userLayer` refusal, LAN-class check — at install and again at the db write boundary, and can never spell a starter's identity | `packages/auth/src/requirement-admission.ts` (`shared` in `ADMISSION_CHANNELS`); `packages/protocol/src/app-bundle.ts` (UUID-charset `lineage`, `userLayer` refused by shape); `packages/db/src/userdb/app-bundle.ts` (`install_source` minted under `share:`) | `packages/auth/src/__tests__/shared-channel-admission.test.ts`; `apps/playground/src/__tests__/sharedAdmissionWiring.test.ts` — the SHIPPING gate refuses a borrowing bundle; `packages/protocol/src/__tests__/app-bundle.test.ts` |
| A bundle's DDL is structure only — one `CREATE …` statement per entry, no CTAS — and runs only inside the install and update acts against the app's own runtime; an update runs DDL before landing new html | `packages/protocol/src/app-bundle.ts` — `isStructureOnlyDdl` (the driver's `MULTI_STATEMENT` refusal in `packages/db/src/driver.ts` is the last resort); `packages/db/src/userdb/app-bundle.ts` — install failure removes the app, update orders DDL first | `packages/protocol/src/__tests__/app-bundle.test.ts`; `packages/db/src/userdb/__tests__/app-bundle.test.ts` |
| A shared UPDATE of an installed lineage is reachable only from the new bundle's preview and always confirms, naming the approved connections the new code inherits | `apps/playground/src/run/RunView.tsx` — the update act + confirm live on the `shared--` route; `apps/playground/src/share/SharedUpdateControls.tsx` is a door, not a write; `apps/playground/src/share/SharedShelf.tsx` routes an update to the preview | `apps/playground/src/__tests__/sharedSurfaces.test.tsx` — the update journey names the inherited grant |
| A shared preview's "run with AI" consent is per preview and the un-armed transport really refuses | `apps/playground/src/run/RunView.tsx` — `aiArmed` reset on id; `apps/playground/src/share/consentTransport.ts` | `apps/playground/src/__tests__/sharedConsentGate.test.tsx` — captures the transport handed to the frame; A→B reset |
| A received bundle is inert until install: a link visit writes nothing, an opened file writes only its shelf row, and the shelf refuses rather than evicts at its cap | `apps/playground/src/share/sharedInbox.ts` — memory-first, `persist` only on an explicit act | `apps/playground/src/__tests__/sharedInbox.test.ts` — table sweep; cap refusal |
| A `.snug` file's kind is decided by its first bytes before any confirm — a bundle can never reach the replace-your-file path, a user file can never land on the shelf | `packages/db/src/userdb/app-bundle.ts` — `sniffSnugFile`; `apps/playground/src/platform/openFile.ts` — `dispatchOpenedSnugFile` | `apps/playground/src/__tests__/sharedSurfaces.test.tsx` — dispatch + both Settings pickers |
| No picked user file replaces the database until the user confirms, on every file-import route: the OS open seam and Settings' *import snug file* share one confirm-then-replace, and bytes that are not a user file never earn the prompt. A locked file and a file written by a newer Snug are never replaced. A restore (the database could not open, so the picked file is adopted whole) is refused where nothing can be written and where no credential can be used — the limit sits in the writer too — and the file is opened in memory first, so a damaged or too-new one is refused with nothing written, except one protected by a passphrase, which cannot be read before its secret is given. The sync routes (pull-merge, `applyRemote`, `recoverFresh`) replace data under their own controls, not this confirm; what an untrusted import may bring in, once confirmed, is R-20 | `apps/playground/src/platform/openFile.ts` — `confirmThenReplaceUserFile`; `apps/playground/src/state/userdb.ts` — `userDbReplaceRefusal`, `restoreUserDbFromBytes`; `apps/playground/src/views/SettingsView.tsx` — `onImport` | `apps/playground/src/__tests__/settingsImportConfirm.test.tsx` — the ask, byte-identical on a decline, the limits, the same-file re-pick; `apps/playground/src/__tests__/hostSettings.test.tsx` — the host's restore refusals; `apps/playground/src/__tests__/openFile.test.tsx`; `apps/host/e2e/kit.spec.ts` |
| The relay stores ciphertext under server-minted ids, enforces expiry at read, compares hashed revoke tokens, and answers every other path with a bodiless 404 — and its config cannot grow a second binding | `apps/share-relay/handler.mjs`; `scripts/deploy-relay.mjs` — `configPreflight` | `apps/share-relay/handler.node-test.mjs`; `scripts/deploy-relay.test.mjs` |
| An app cannot claim a runtime contract, and an untrusted import cannot dictate one | `packages/db/src/userdb/userdb.ts` — canonical-bytes reconciliation, `trustedOrigin` keyed on the caller | `packages/db/src/userdb/__tests__/userdb.test.ts` |
| LLM-authored SQL cannot reach hub tables or other apps' data — except through a user-granted access grant, and then only the granted tables and columns: an app's own code reads them on a scoped copy in a bounded worker; the chat beside the reader and a scheduled question to its AI read them as rows that worker materialised (only the scope's columns, after the withhold and the mask, under per-table and per-set caps) into the reader's throwaway copy, attached only to a statement that names them, with a `read` line written first; and since spec 1.2 an app's own code may CHANGE rows in a table the user ticked *can also change rows* — one plain literal-valued `INSERT`/`UPDATE`/`DELETE`, every named column granted and neither generated nor masked (refused by name before any dry run), on a real rowid table with no trigger, no foreign-key action, no `ON CONFLICT REPLACE` and no CHECK over an unshared column (a DELETE only on a fully shared table), dry-run in the Worker on a fresh scoped copy under the read's clock and refused past 200 rows or 64 KiB of undo, then applied as ONE synchronous span on the live handle through the driver's seat (`BEGIN IMMEDIATE` · the per-apply-named TEMP capture · the statement · every captured cell walked under its column · `COMMIT`; `busy` from the per-namespace transaction record; `ROLLBACK` in `finally`) with the rows it changed journaled as DATA — never statement text — before the `wrote` line and the answer, which carries only a count; and since spec 1.3 the chat beside the reader may PROPOSE one such change to a table ticked *can also change rows* — ONE statement with its values written in, whose target is the one alias it names (never the key-value table), plain text on both sides of a rename that replaces only the head's identifier and must re-parse twice to the source's table, a `read` line with the table and no statement written first, planned on a fresh scoped copy that never reaches the seat, staged as ONE strict card per turn with the host's own count — which the user applies per card, re-checked at the press against the grant's id AND `grantedAt`, the source, the table, the policy and a fresh count equal to the card's (`drifted` before the seat), through the same seat and journal, undoable from the source's access (an ANSWERED card a foreign file carries is kept and shows its settled host words; bounded by: no act on it changes anything, and its undo state is read live from the source's journal); a scheduled step is still `ACCESS_UNATTENDED` | `packages/db/src/driver.ts` — physical namespace separation; the bytes were never there; the `brokeredWrite` seat, the per-namespace transaction record, the write signal raised in `handle()`. `packages/db/src/scoped-read.ts` — the scoped scratch copy: triggers, views, non-granted tables, `snug_kv` (kept filtered only under `kv`) and the statistics dropped and verified; credential and withheld columns withheld and credential-shaped values masked on the copy; the `sqlite_sequence` belt; `query_only` for a read, `forPlan` for a plan; the two statement guards; the masked set reported. `packages/db/src/brokered-write.ts` — `parseBrokeredStatement` (every other token refused by name), `tableFacts` (at the plan on the raw copy and at the apply on the live handle), `planBrokeredWrite` (the column rule from the schema and the scope; the dry run inside `BEGIN … ROLLBACK`), `applyBrokeredBatch` (synchronous; the capture; the per-cell walk; `committed` + `ROLLBACK` in `finally`), `buildUndoStatement` (the inverse from structure, bound parameters, the `after` guard). `apps/playground/src/access/writeBroker.ts` — `stillWritable` at the dequeue and again before the seat, the live-entry cap, the journal entry and the `wrote` line at once, `undoBrokeredWrite` re-validated against the live schema. `apps/playground/src/access/scopedRead.worker.ts` — a dedicated worker with its own engine under a 2 s wall clock, the `plan-write` job answering counts and no row. The chat's change (spec 1.3): `apps/playground/src/agent/dataTools.ts` — the chat path's order (the scheduled refusal first, writable-first, one statement, values written in, the alias target, `isPlainSqlText` on the raw and the renamed text, busy, the counting `read` line, the plan, one card a turn); `packages/db/src/brokered-write.ts` `renameDmlTarget`; `apps/playground/src/access/chatWrite.ts` — `planChatWrite` (never seated) and `writeChatApproved` over `apps/playground/src/access/writeBroker.ts` `brokeredWriteCore`'s plan and apply phases; `apps/playground/src/agent/accessWriteCard.ts` — the card re-admitted only whole, its app the thread's | `packages/db/src/userdb/__tests__/scratch-run.test.ts`; `packages/db/src/__tests__/scoped-read.test.ts` ("a table outside the grant is ABSENT", "every trigger is gone", "`PRAGMA query_only = 0; SELECT 1` is refused by the FIRST guard"; the withheld, kv and belt rows); `packages/db/src/__tests__/brokered-write.test.ts` (every parse refusal by name; the column rule BEFORE any dry run; the facts at both seats; busy from the record and from a nested `BEGIN`; the exact captured rows per op; an undo guarded by `after` rolls back whole; the temp names gone on every path; an injected throw leaves no open transaction); `apps/playground/src/__tests__/writeBroker.test.ts` (the strict path's order; own mode writes no line and no access journal entry — since PR-4 its rows go to the own journal, `applyOwnWrite`/`undoOwnWrite`; a planted journal entry can only move values; `revokeAccess` mid-plan → nothing applied); `apps/playground/src/__tests__/scopedReadWorker.test.ts` ("a read that never answers is cut at the timeout … the worker TERMINATED"; the `plan-write` job: counts and no rows); `apps/playground/src/__tests__/chatCrossAppWrite.test.ts` (the tool's order and every refusal by name; "planChatWrite NEVER reaches driver.brokeredWrite"; one case per why; "S9 — ended after a renewal IN PLACE"); `apps/playground/src/__tests__/chatCrossAppCard.test.tsx` (the strict rehydrate, the count before *apply*, the approve guard); `packages/db/src/__tests__/brokered-write.test.ts` ("renameDmlTarget — every refusal"); `packages/db/src/userdb/__tests__/userdb.test.ts` ("a JSON-ESCAPED key is the same key") |
| Sidecar routes are admitted by an enumerated table in Rust, traversal checked on the decoded form | `apps/desktop/src-tauri/src/sidecar.rs` | cargo tests in the same file + `apps/desktop/src/__tests__/sidecarContract.test.ts` (parses the Rust source for drift) |
| The desktop shell has no generic path-read command | `apps/desktop/src-tauri/src/userfile.rs` (bare-name charset, `~/Snug` only); `apps/desktop/src-tauri/src/openfile.rs` (single-use, OS-delivered) | in-file cargo tests: `apps/desktop/src-tauri/src/userfile.rs`, `apps/desktop/src-tauri/src/openfile.rs` |
| A starter's release notes cannot describe bytes other than the ones shipping — an `app.html` edit without a release is a failing test, not a convention | `examples/validate.test.mjs` — recomputes sha-256 over the normalized html and compares `starter.json`'s `appHash` | `examples/validate.test.mjs` (the ADR-0045 block) |
| An installed starter's update lands as a NEW pinned version and never destroys the copy it replaces | `apps/playground/src/starter/starterUpdate.ts` — `saveAppVersion({pinned, contract})`, absent-only doc seed, declared-only connection refresh | `apps/playground/src/__tests__/starterUpdate.test.ts` |
| A shell update installs only artifacts signed by the pinned minisign key | `apps/desktop/src-tauri/tauri.conf.json` — `plugins.updater.pubkey`; verification happens in the updater plugin's Rust before install | `apps/desktop/src/__tests__/updaterConfig.test.ts` (pubkey present and well-formed; endpoint byte-equals the single-homed constant) |
| A shipped release points at the PRODUCTION update endpoint — a dev-overlay build cannot pass the release gate | `apps/desktop/gate/run-release-gate.mjs` — MUST-APPEAR byte-scan of the endpoint in the release binary | `apps/desktop/gate/run-release-gate.mjs` (run by `pnpm --filter desktop gate:release`) — **cadence caveat: this is a release-time gate, not a per-commit one** |
| The shell's own version cannot drift between its three declarations | `apps/desktop/package.json` · `src-tauri/tauri.conf.json` · `src-tauri/Cargo.toml`, bumped together by `scripts/release-desktop.mjs` | `apps/desktop/src/__tests__/versionSync.test.ts` |
| An update relaunch reaps the WhatsApp helper first — `AppHandle::restart()` skips `RunEvent::Exit` on the main thread | `apps/desktop/src/app-updates.ts` — explicit `sidecar_ctl('stop')` before `relaunch()` | `apps/desktop/src/__tests__/appUpdates.test.ts` — call-order spy |

### The local runner and its brains (Binding B — ADR-0068, ADR-0071, ADR-0072)

An app's think is untrusted input, and the brain that reads it is the user's own agent: these
rows hold that brain to answering and nothing else, and hold the runner's bearer, lock and
page. The detailed record is `docs/security/threat-model-delta-brains-and-chat.md`.

| Invariant | Enforcement | Test |
|---|---|---|
| An app's think cannot make the Claude brain act — no tools, one turn, no persisted session, no project or user settings, no MCP servers, never `--bare` | `apps/host-mcp/src/brains/claude.ts` — the frozen posture literal in `buildStreamArgs` | `apps/host-mcp/src/__tests__/brain-claude.test.ts` — argv byte-identical to the literal; the posture kept whole with a model and a level chosen |
| Codex is held tool-free by four layers of our own, not by Codex's promise: the posture argv (18 tool-shaped features disabled, web search off, user config and rules ignored, project docs off, read-only sandbox, ephemeral, a neutral `0700` directory); an ALLOWLIST tripwire (any item but `agent_message` or `reasoning` fails the think); a SIGKILL to the child's whole process group; and an answer buffered until `turn.completed`. What this does not prove is R-45 and R-46 | `apps/host-mcp/src/brains/codex.ts` (`POSTURE`, `spawnInOwnGroup`); `apps/host-mcp/src/brains/codex-events.ts` (`createCodexTurn`) | `apps/host-mcp/src/__tests__/brain-codex.test.ts` — frozen posture; known and unknown items trip; the transcribed tool turn delivers nothing; nothing reaches the page before `turn.completed`; a real child that ignores SIGTERM and its grandchild are both dead when the think settles |
| An app's instructions cannot leave the one TOML string Codex parses, and a chosen model or level can never read as a flag | `apps/host-mcp/src/brains/codex.ts` (`tomlBasicString`, `buildCodexArgs`); `apps/host-mcp/src/brains/brain.ts` (`isModelId`); `apps/host-mcp/src/loopback-server.ts` (`parseChatBody`) — only the resolved brain's entry is applied, judged by its own driver | `apps/host-mcp/src/__tests__/brain-codex.test.ts` — quote, backslash, newline, triple quote, U+007F, a lone surrogate, a line written to set the sandbox; `apps/host-mcp/src/__tests__/loopback-server.test.ts` |
| No brain's child receives the parent environment: one whole-environment read, one allowlist shared by every driver, no API-key or agent-session variable; Codex is `ready` only on its ChatGPT login, never on a key | `apps/host-mcp/src/brains/registry.ts` (`machineDrivers`); `apps/host-mcp/src/brains/brain.ts` (`CHILD_ENV_ALLOWLIST`); the release gate's whole-environment-read count in `scripts/check-host-mcp.mjs` | `apps/host-mcp/src/__tests__/brains/registry.test.ts` — a hostile parent (twelve `CLAUDE_*` names, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` and more) reaches no child of either driver; `scripts/check-host-mcp.test.mjs` |
| A think never moves to another vendor without a user act: `auto` is the default brain when it is ready and verified, else none (the demo brain answers); a pin is that brain or none; an unverified brain answers only a pin | `apps/host-mcp/src/brains/registry.ts` (`resolve`); the page's mirror, `apps/host/src/local/compose-local.ts` (`brainFor`) | `apps/host-mcp/src/__tests__/brains/registry.test.ts` — the selection matrix; `apps/host/src/__tests__/composeLocal.test.ts` |
| Codex stays unverified until a journaled logged-in walk: `verified` is false, `auto` never takes it, and the chip labels it experimental | `apps/host-mcp/src/brains/codex.ts` — `CODEX_VERIFIED_VERSIONS` ships empty | `apps/host-mcp/src/__tests__/brain-codex.test.ts`; `apps/playground/src/__tests__/brainChip.test.tsx` |
| A Codex failure reaches the page as one of Snug's own fixed sentences (`CODEX_SENTENCES` plus the bound, abort, cap and stopping sentences) — never the CLI's own text or its stderr (Claude's own text does pass: R-44) | `apps/host-mcp/src/brains/codex-events.ts` (`CODEX_SENTENCES`) | `apps/host-mcp/src/__tests__/brain-codex.test.ts` — the recorded logged-out run yields none of its bytes |
| The one kit page tries the runner path — claiming a launch token and asking `/status` — ONLY at the literal origin `http://127.0.0.1`, and under the runner reads no embedded bundle or `snug-db` block. A page holding a launch token that gets no answer asks again and then refuses (`not-answering`) — it never opens as a file page on the browser's storage (Gate 5) | `apps/host/src/boot.tsx` (`isRunnerOrigin`, `askRunner`, `planBoot`) | `apps/host/src/__tests__/boot.test.tsx` — `localhost`, `[::1]`, `0.0.0.0`, another `127.x`, LAN, `https:` and `file:` neither fetch nor claim; a claimed token with no answer is "not answering", the tokenless twin boots file-class |
| A plugin install whose page does not match its pinned sha256 refuses (`page-damaged`) and binds nothing — no lock, socket or listener. It catches a partial copy, not a same-user writer (R-40) | `apps/host-mcp/src/page.ts` (`locatePage`); `apps/host-mcp/src/process.ts` | `apps/host-mcp/src/__tests__/page.test.ts`; `apps/host-mcp/src/__tests__/lifecycle-interop.test.ts`; `scripts/check-host-mcp.test.mjs` — the gate's damaged-page leg |
| The bearer leaves the process to the page, through the control socket's `launch-url` (which the human CLI asks only when its stdout is a terminal), and — NOT sealed — as the browser opener's argv entry, readable in process listings by other local accounts (R-49) | `apps/host-mcp/src/runner.ts` (`handleControl`); `apps/host-mcp/src/cli.ts` | `apps/host-mcp/src/__tests__/runner.test.ts` — a token canary over every other op's answer, errors and unknown ops included; `apps/host-mcp/src/__tests__/cli.test.ts` |
| The browser opener runs by absolute path (`/usr/bin/open`, `/usr/bin/xdg-open`; anything else is the printed fallback) with an environment built by allowlist from the one whole-environment read — never the parent's whole environment | `apps/host-mcp/src/opener.ts` (`openerEnvFor`); `apps/host-mcp/src/main.ts`; `apps/host-mcp/src/brains/registry.ts` (`machineEnvironment`) | `apps/host-mcp/src/__tests__/opener.test.ts` — absolute openers; a hostile parent environment reaches no opener child; the real spawn gets exactly the built environment |
| `stop` refuses while a page is open unless forced, and a stop drains in-flight `/userdb` writes before the lock is released | `apps/host-mcp/src/runner.ts` (`stop`); `apps/host-mcp/src/process.ts` (`EXIT_DEADLINE_MS`) | `apps/host-mcp/src/__tests__/runner.test.ts`; `apps/host-mcp/src/__tests__/lifecycle-interop.test.ts` |
| A take-over cannot kill a healthy runner or a stranger: the socket's token hash is asked first, identity is read only for a live silent pid and only by the script's basename, a runner of ours is signalled only after three probes over five seconds and a silent port, then waited for; only the canonical `ctl.sock` is ever unlinked, and never while anything listens on it at connect level or the dead record's port still answers | `apps/host-mcp/src/lock.ts` (`takeOver`); `apps/host-mcp/src/runner.ts` (`somethingListens`); `apps/host-mcp/src/identity.ts` | `apps/host-mcp/src/__tests__/lock.test.ts`; `apps/host-mcp/src/__tests__/runner.test.ts`; `apps/host-mcp/src/__tests__/identity.test.ts` |
| A kit save publishes only the bare kit page, lifted from the measured contract-0.2.67 skeleton byte for byte or refused by name (R-47) | `scripts/lib/page-blocks.mjs` (`unwrapViewerPage`); `apps/host/src/storage/artifactHtml.ts` | `scripts/lib/page-blocks.test.mjs` — two real read-backs; `apps/host/src/__tests__/artifactHtml.test.ts` |
| No gate or suite spawns a real agent CLI or reaches the real `~/Snug`: the runner takes no default brain registry, and the gate's launch legs run the shipped process under a temp home and abort unless its status names that home and the leg's own pid | `apps/host-mcp/src/runner.ts`; `scripts/check-host-mcp.mjs` (`runLaunchLegs`) | `apps/host-mcp/src/__tests__/runner.test.ts`; `scripts/check-host-mcp.test.mjs` |
| The desktop-host walk — opt-in, in no gate — refuses a `SNUG_HOME` that is or is inside the user's real Snug home, and believes only its own child | `scripts/walk-desktop-host.mjs` (`walkEnv`, `whyNotMine`) | `scripts/walk-desktop-host.test.mjs` |

### Scheduled tasks (ADR-0074, PR-A — the record, the engine, *Remind me* and *Ask [app]'s AI*; ADR-0076 §9 — host-native jobs and the task write authority)

A scheduled task is executable intent kept in the user's file and run while nobody is in
front of the confirm gate. These rows hold the record to what parses, the engine to one
recorded run per occurrence and file copy, and the unattended *Ask* step to what the host
itself runs for it — the app's own tool-free transport, or (since ADR-0076 §9) ONE bounded
agent turn that may look things up through GET-only, host-pinned, counted fetches that stop
once the turn has read another app's data. Every data change either shape offers passes one
gate and waits for the user — unless the user let that schedule make its changes on its own,
and then only to its ONE app's own data, at most 200 rows a run, through the Write Broker's
capture seat, journaled as rows the user can put back for seven days; never another app's
data. The detailed records are `docs/security/threat-model-delta-scheduling.md` and
`docs/security/threat-model-delta-task-write-authority.md`; the hidden-frame *Run [app]* step,
the proposal channels and desktop notifications are the sibling family below (PR-B).

| Invariant | Enforcement | Test |
|---|---|---|
| A task, a run or a proposal carrying a credential — an authorization-like key at any depth, a URL with userinfo, a high-confidence value shape — never lands in the file: the shapes are strict at every level with byte caps, writes parse before they touch a row (fail closed), and a row that does not parse reads as absent and is reported (fail open) | `packages/protocol/src/schedule.ts` (`findScheduleCredential`, the `strictObject` shapes, the whole-object byte caps); `packages/db/src/userdb/schedules.ts` (parse before write; `listUnreadableScheduleKeys`) | `packages/protocol/src/__tests__/schedule.test.ts` — the credential walk over task, run and proposal, the cap at +1; `packages/db/src/userdb/__tests__/schedules.test.ts` — the caps proven by failing writes, the pruning tiers |
| An imported file arms nothing: on an untrusted import a task lands disabled unless canonically byte-identical to the local one, and EVERY task — the intent-equal ones too, since the authority is consent state outside the intent bytes — loses its write authority, carrying an `imported` trace the user sees; the own undo journal is dropped and a run's record of changes made or approved (`applied`, `approved`) is stripped, so a foreign file can claim no change and offer no undo; the watermark becomes now, declines and mutes are dropped; on EVERY import, pull and export pending proposals are stripped and stale claims retired, so a foreign file can never plant an approval card — nor, through any proposal channel, a standing permission to change data (no proposal shape has a seat for one) | `packages/db/src/userdb/schedules.ts` (`reconcileImportedSchedules` with `disarmedOnImport`, `scrubScheduleRunRows` with `stripOwnSeats`); `packages/db/src/userdb/own-undo.ts` (`dropImportedOwnUndo`); `packages/db/src/userdb/userdb.ts` (the slot beside `reconcileImportedConnections`; the export copy); `packages/protocol/src/schedule.ts` (`canonicalScheduleIntent` — `writeAuthority` and `disarmed` outside the intent; `scheduleProposalSchema` strict) | `packages/db/src/userdb/__tests__/userdb.test.ts` — "importUserDb — scheduled tasks are executable intent", "importUserDb — the write authority never rides an untrusted file", "the run row’s applied seat leaves only with an UNTRUSTED import", "exportUserDb — proposals never leave the device"; `packages/db/src/userdb/__tests__/own-undo.test.ts` — "import — an UNTRUSTED file drops every ownUndo:* row; a TRUSTED pull keeps them"; `packages/protocol/src/__tests__/schedule.test.ts` — "NO proposal channel can carry an authority" |
| Deleting an app sweeps every task that only ever named it (with its history), its declines and its mute, inside the cascade's transaction; a surviving multi-app task has its dead step marked at run time, never rewritten | `packages/db/src/userdb/schedules.ts` (`sweepSchedulesForDeletedApp`); `packages/db/src/userdb/userdb.ts` (`deleteApp` step 3c') | `packages/db/src/userdb/__tests__/delete-app.test.ts` — the AC18 rows, each sweep mutation-checked |
| One occurrence runs at most once per file copy: one leader per origin and file (a blocking `navigator.locks` request on `snug-scheduler:<db_id>`), a `running` row written before any step, an existing row for `(taskId, dueAt)` in any status but `pending` never re-run, `ranThrough` on the task row as the dedupe record pruning cannot reach, and the watermark written last | `apps/playground/src/schedule/leader.ts`; `apps/playground/src/schedule/queue.ts` (the claim); `apps/playground/src/schedule/plan.ts` (the window, the dedupe); `apps/playground/src/schedule/scheduler.ts` (`reconcileNow`, `lockNameFor`); `packages/db/src/userdb/userdb.ts` (`getFileId`) | `apps/playground/src/__tests__/scheduleLeader.test.ts`; `apps/playground/src/__tests__/scheduleQueue.test.ts` — drop the claim write → red; `apps/playground/src/__tests__/schedulePlan.test.ts`; `apps/playground/src/__tests__/scheduler.test.ts` — write the watermark first → red |
| "Due" is derived from the wall clock, never from a tick count: the timer re-arms to the next minute boundary from `Date.now()`, a slept-through gap is one `late` fire, and the misses it reveals collapse to one candidate per task, skipped past the freshness window, asked or run once by policy | `apps/playground/src/schedule/tick.ts`; `apps/playground/src/schedule/plan.ts`; `apps/playground/src/schedule/floors.ts` (the cost-derived defaults) | `apps/playground/src/__tests__/scheduleTick.test.ts` — a 3-hour jump is one fire, no burst; `apps/playground/src/__tests__/schedulePlan.test.ts` — 48 misses → one pending; `apps/playground/src/__tests__/scheduleFloors.test.ts` |
| An unattended *Ask the AI* step is answered by the host — the app never opens. Tool-free, it is the app's own transport with no tools and no connected call: user-typed read-only `SELECT`s on the scratch copy, rows delimited as data with the closing tag defanged, one call per step. With *let it look things up* (`tools: true`) it is ONE agent turn over `data_query` (own data, and the away-ticked shared tables named in the first message by name only — a statement that names one records its `read` line before its rows reach the brain), the scheduled `data_propose_write` and `fetch_connection`: at most 8 tool calls and 10 round trips, every AI call asked of the day's ceiling AT the adapter (a refused call is never sent; F15's refusal uncharged), its own deadline 30 s inside the queue's bound with the calls it spent, `inTransaction` before any export, under host identity + the scheduled-agent layer with the app's runtime contract last — never the app-runtime JSON layers. A demo or keyless brain is refused by name on both paths; a brain with no data lane, or an app holding a sidecar fact, degrades to the tool-free step and the result says so; the host kit carries a loud stub. Every data change either path offers passes ONE gate — one DML statement, no unbound placeholder, no credential, the app not mid-change, a dry run on a copy that attaches no other app — and is stored pending; the engine makes none unless the schedule carries the user's authority (the authority row below). A credential-shaped summary, alert or failure message is withheld whole | `apps/playground/src/schedule/appThink.ts` (`keylessBrainGate`, `runContextQueries`); `apps/playground/src/schedule/appAgent.ts` (`executeAppAgent`); `apps/playground/src/agent/gatedAdapter.ts`; `apps/playground/src/agent/dataTools.ts` (`capToolCalls`, the `scheduled` seat); `apps/playground/src/schedule/proposalGate.ts` (`gateProposal`); `apps/playground/src/schedule/executors.ts` (the gates, the lazy dispatch, `finalizeOutcome`); `packages/protocol/src/schedule.ts` (`isReadOnlySelect`, `isSingleDmlStatement`, `APP_AGENT_MAX_TOOL_CALLS`, `APP_AGENT_MAX_ROUND_TRIPS`); `apps/host/src/stubs/appAgent.ts` | `apps/playground/src/__tests__/scheduleAppThink.test.ts` — the injection row yields at most a pending change, two apps never share a wire; `apps/playground/src/__tests__/appAgent.test.ts` — "the caps — ≤ 8 tool calls, ≤ 10 round trips", "the AI ceiling — refused IN the adapter", "the own deadline", the brain route re-read before the adapter (J3); `apps/playground/src/__tests__/gatedAdapter.test.ts`; `apps/playground/src/__tests__/scheduleExecutors.test.ts` — the brain gates on BOTH paths, the degrade, the withhold; `apps/playground/src/__tests__/proposalGate.test.ts`; `apps/playground/src/__tests__/dataToolsScheduled.test.ts`; `apps/host/src/__tests__/kitDeadLanes.test.ts` — the stub and the invariant that makes it dead |
| `fetch_connection` can express only a GET and reaches only the app's own approved services: the input is exactly `{connection, path, query?}` — a method, body, headers or URL the model adds is never read; a one-host connection resolves symbolically, a multi-host one composes the ONE API host its APPROVED requirement declares, which must be in the frozen ceiling and is re-asserted before the executor (ADR-0026's guard covers only the symbolic branch); the path grammar refuses whitespace, control characters, `//`, `?`, `#` and `\`; an app that may not reach the network, an unapproved row, a sidecar-class or LAN-class row are refused by name and the deps carry no sidecar or LAN transport; each call asks the day's network counter BEFORE the executor; once the turn has read another app's data every further fetch is refused; every string returned is shape-scrubbed before the 16,000-character cut and withheld whole when still credential-shaped; a composed-path failure names the slot, never the host; the result names the connections used by slot, never a path or a host | `apps/playground/src/agent/fetchConnectionTool.ts` (`buildFetchConnectionTool`, `fetchableConnections`); `apps/playground/src/agent/providerTools.ts` (`renderProviderResult`); `apps/playground/src/schedule/scrub.ts` (`scrubOrWithhold`); `packages/auth/src/connected-fetch.ts` (the executor — the credential injected, R-54's scrub) | `apps/playground/src/__tests__/fetchConnectionTool.test.ts` — "the input — exactly {connection, path, query}; no method can be expressed", "negatives — each refused BY NAME before the executor (AC30)", "every returned string is scrubbed (`deliver`) before the cut", "the taint — not after reading another app’s data in this run", "counted BEFORE the executor"; `apps/playground/src/__tests__/appAgent.test.ts` — "fetch_connection inside the turn — counted, ceilinged, tainted"; `packages/knowledge/src/__tests__/fetch-connection-prompt.test.ts` |
| A schedule makes changes on its own only by the user's act, only to its ONE app's own data, within its bounds, and never without an undo: `writeAuthority` is written by one act — the consent's tick (off on every mount, never seeded) or the editor's control through the consent — for a schedule whose ask steps and every app step name one app, recording the app's current version; a widening edit, the app's code changing from ANY source (the user's own edit included), the app's deletion, an untrusted import and the user's two stop acts take it away. At the end of a finished, uninterrupted run the walk takes only the `ok` steps' items of that app, holds at once a change it could not undo, re-dry-runs the rest in order on one copy, cuts at `rowsPerRun` (200), and — after its last await, immediately before the seat — re-reads from the file that the schedule is still armed with the same `armedAt`, on, unpaused, on `armedVersion`, its app installed before the consent and no global pause; ONE capture-seat call commits only when the task's bucket had room and the entry its journal will hold is admitted before `COMMIT`, else nothing is made and the items wait, held with their reason; the undo entry and the run row's `applied` group land in one synchronous tick; no access history line is written, and no scheduled write of another app's data is ever made (rule 4′) | `apps/playground/src/schedule/acts.ts` (`armTask`, `disarmTask`, `disarmAllTasks`, `updateTask`); `apps/playground/src/schedule/taskShape.ts` (`armableAppOf`, `widens`, `installedAfterArming`); `apps/playground/src/state/appVersionChanged.ts` + `apps/playground/src/schedule/appDrift.ts` (`disarmSchedulesForAppVersion`); `packages/db/src/userdb/schedules.ts` (`sweepSchedulesForDeletedApp`); `apps/playground/src/schedule/applyArmed.ts` (`applyArmed`); `apps/playground/src/schedule/queue.ts` (`settleChanges`); `apps/playground/src/access/writeBroker.ts` (`applyOwnWrite`); `packages/db/src/brokered-write.ts` (`ownCapturable`, the capture variant); `apps/playground/src/access/policy.ts` (rule 4′) | `apps/playground/src/__tests__/taskWriteAuthority.test.ts`; `apps/playground/src/__tests__/applyArmed.test.ts`; `apps/playground/src/__tests__/scheduleQueue.test.ts` — "an armed run applies at the pooling point", the abort and the verdicts by index (A3/A4); `apps/playground/src/__tests__/appVersionChanged.test.ts`; `apps/playground/src/__tests__/accessDrift.test.ts` — "every version save reaches the fan-out"; `apps/playground/src/__tests__/writeBroker.test.ts` — "applyOwnWrite"; `packages/db/src/__tests__/brokered-write.test.ts` — "the capture variant: whole-batch, captured, admitted before COMMIT"; `apps/playground/src/__tests__/enableConsent.test.tsx` — the tick's negatives |
| An own change — an armed schedule's, or the user's approval of one change — is journaled as ROWS, never statement text, in `ownUndo:<appId>:<bucket>`, each entry admitted only into its own bucket (a schedule's by its task id, the approvals' `approval`); a schedule's bucket refuses at 20 live entries rather than evict, the approvals' bucket evicts its oldest and never refuses (an approval it cannot capture applies whole without an undo and says so); entries live seven days, are swept with their schedule and their app, and an untrusted import drops them; *undo* re-validates every column against the live table, rebuilds the inverse with bound parameters, changes nothing unless every row still holds what the change left, and writes no history line | `packages/protocol/src/own-undo.ts` (`ownUndoEntrySchema`); `packages/db/src/userdb/own-undo.ts` (`ownUndoBelongsIn`, `putOwnUndo`, `listOwnUndo`, `ownUndoRoom`, the sweeps); `apps/playground/src/access/writeBroker.ts` (`applyApprovedWrite`, `undoOwnWrite`); `packages/db/src/brokered-write.ts` (`buildUndoStatement`) | `packages/protocol/src/__tests__/own-undo.test.ts`; `packages/db/src/userdb/__tests__/own-undo.test.ts`; `apps/playground/src/__tests__/writeBroker.test.ts` — "undoOwnWrite", the approval's capture and its bare path; `packages/db/src/__tests__/brokered-write.test.ts` — "the captured steps undo through the same seat" |
| Spend without a reader is bounded: frequency floors by provenance (5 min user, 15 min proposed or imported), UTC-day ceilings (100 AI, 500 net) asked before every think, pause after five failures and after thirty results nobody opened (`seenAt` is a user gesture only), a global pause that holds without bursting | `apps/playground/src/schedule/floors.ts`; `apps/playground/src/schedule/protection.ts`; `apps/playground/src/schedule/queue.ts` (the ceiling before each think); `apps/playground/src/schedule/scheduler.ts` (`markSeen`, `setGlobalPause`) | `apps/playground/src/__tests__/scheduleFloors.test.ts`; `apps/playground/src/__tests__/scheduleProtection.test.ts`; `apps/playground/src/__tests__/scheduleQueue.test.ts` — capped past the ceiling; `apps/playground/src/__tests__/scheduler.test.ts` |
| A notification is host-decided: once per run, only on the task's own `notification` choice, only through a composed `scheduler.notify` seat — the desktop and kit seats carry none, and the web seat answers `denied` until the Settings opt-in and an already-granted permission both hold at the call and never asks — the body title-prefixed, cut to 120 and past the credential withhold; the executor only suggests | `apps/playground/src/schedule/queue.ts`; `apps/playground/src/platform/platform.ts` (`SchedulerSeat`); `apps/playground/src/platform/webNotify.ts`; `apps/desktop/src/platform-desktop.ts`; `apps/host/src/platform-host.ts` (`schedulerSeatFor`) | `apps/playground/src/__tests__/scheduleQueue.test.ts` — once per run, never for `inbox`, never without a seat; `apps/playground/src/__tests__/schedulerSeat.test.ts`; `apps/playground/src/__tests__/webNotify.test.ts` — the seat never asks; `apps/host/src/__tests__/compose.test.ts`; `apps/desktop/src/__tests__/platformOffers.test.ts` |
| Every scheduling surface says in words who must be open for a run to happen, from one sentence derived per call from the platform (the seat's label, the memory rung, whether sibling tabs can be seen); every run row records its host; no UI file spells an internal word to the user | `apps/playground/src/schedule/copy.ts` (`hostHonesty`); `apps/playground/src/schedule/honesty.ts`; the seats' labels in `apps/desktop/src/platform-desktop.ts` and `apps/host/src/platform-host.ts` | `apps/playground/src/__tests__/scheduleHonesty.test.ts`; `apps/playground/src/__tests__/scheduleCopy.test.ts` — the vocabulary scan with its planted-sentence proof; `apps/host/src/__tests__/compose.test.ts`; `apps/host/e2e/schedule.spec.ts` — the line on the built page, the lock fallback |
| The scheduler boots idempotently from the shipping composition root and both re-init chains, resets at every file-swap seam with a run in flight recorded `interrupted`, and a host that says `schedule: false` gets no ticker, no election and no row | `apps/playground/src/schedule/scheduler.ts` (`initScheduler`, `resetScheduler`); `apps/playground/src/App.tsx`; `apps/playground/src/state/userdb.ts`; `apps/playground/src/platform/hostCapabilities.ts` | `apps/playground/src/__tests__/schedulerBoot.test.tsx`; `apps/playground/src/__tests__/scheduler.test.ts` — the swap seams, `allows("schedule") === false` |

### Scheduled tasks — *Run [app]* and the proposal channels (ADR-0074, PR-B)

A *Run [app]* step runs an app's own code while nobody is looking, in a hidden copy of the
same frame RunView mounts, fed over a kv handshake on the frames that already exist, behind a
confirm gate that consults nothing and a transport that counts every think. Three channels
other than the user may PROPOSE a schedule — the builder's tool, the chat's `schedule` lane, a
running app's suggestion — and all of them land on one consent surface and one writer. The
detailed record is `docs/security/threat-model-delta-scheduling-proposals.md`.

| Invariant | Enforcement | Test |
|---|---|---|
| The hidden frame is the SAME `SnugAppFrame` as RunView's (sandbox and CSP byte-identical), 1×1 `visibility:hidden`, at most one at a time, running only the app's committed current version; it never registers as the app's live host, an unattended run uses its OWN hidden frame whether or not the app is open and opening the app mid-run does not stop it (owner decision 2026-10-09 — the timer never drives the LIVE frame), only the user's own *Run now and review* rides the live frame (under the page's ordinary gate, after opening the app), and a platform with no scheduler seat gets no hidden frame (`blocked` by name) | `apps/playground/src/schedule/ScheduledRunHost.tsx`; `apps/playground/src/schedule/appRun.ts` (`executeAppRun`, `runInHiddenFrame`, `runInLiveFrame`); `apps/playground/src/run/appRuntime.ts` (`composeAppRuntime` — the lift that leaves `registerAppHost` in RunView); `apps/playground/src/state/appHosts.ts` (`subscribeAppHosts`, `publishAppEvent`); the mount in `apps/playground/src/App.tsx` | `apps/playground/src/__tests__/scheduledRunHost.test.tsx` — the C2 reach row, never display:none, never the live host, the App.tsx seat; `apps/playground/src/__tests__/appRunHandshake.test.tsx` — the current version, an OPEN app's unattended run in its own hidden frame (refusing gate; never the live frame; not interrupted by the open), the live frame for a MANUAL run only (incl. the app closing mid-run → failed), no seat → blocked; `apps/playground/src/__tests__/appRuntime.test.tsx` — RunView consumes the lift, `registerAppHost` stays RunView's |
| The host writes the run's input into the app's own kv under the task's 1 KiB cap through a host seat the same tombstone guards, rings ids only, and accepts a `schedule-result` only from the frame it hinted, after the hint, once, for this run, length-capped before a strict parse; the key is cleared on every exit path and swept at boot | `packages/db/src/driver.ts` (`kvSet`/`kvGet`, `HOST_KV_VALUE_MAX_BYTES`); `packages/db/src/userdb/userdb.ts` (the driver face's tombstone over the host seat); `apps/playground/src/schedule/appRun.ts` (`parseScheduleResult`, `scheduleResultSchema`, `clearScheduleKey`); `apps/playground/src/schedule/scheduler.ts` (`sweepStaleClaims` → `clearScheduleKey`) | `packages/db/src/__tests__/driver-host-kv.test.ts` — the cap at 1 KiB + 1, null clears, isolation, the tombstone; `apps/playground/src/__tests__/appRunHandshake.test.tsx` — unsolicited, duplicate, forged, oversized results dropped; the key cleared; `apps/playground/src/__tests__/schedulerKeySweep.test.ts` — the boot sweep |
| A scheduled run's net handler carries a STANDALONE confirm gate that imports neither the session nor the standing gate and refuses every mutating call (`NET_CONFIRM_DENIED`, no new code), whose record outranks the app's own `ok` — the step is `refused`, the run `needs-you` with one act; only the user's own `manual` run composes the ordinary gate; every call, granted or refused, is counted at the handler against the UTC-day network ceiling before any executor is built | `apps/playground/src/schedule/scheduledConfirmGate.ts`; `apps/playground/src/state/net.ts` (`confirmGate?`, `onNetCall` in `CreateNetHandlerOptions` → `connectedFetchDepsFor`); `apps/playground/src/schedule/appRun.ts` (`outcomeOf`, the trigger rule, `ceilingAllows`); `apps/playground/src/schedule/queue.ts` (the `needs-you` fold) | `apps/playground/src/__tests__/scheduledGate.test.ts` — a remembered session grant and an armed standing grant are both still refused, the GET is counted, the probe keeps the default gate; `apps/playground/src/__tests__/appRunHandshake.test.tsx` — manual vs every other trigger, the record outranks `ok`, the ceiling with what the run already spent; `apps/playground/src/__tests__/scheduleQueue.test.ts` — the `refused` fold; `apps/playground/e2e/schedule-flow.spec.ts` — a POST run is `needs-you` on the built page |
| Every think the hidden frame makes is asked of the UTC-day AI ceiling before the send, counted once on the run row when it reached the brain, shape-scrubbed on reply and withheld whole when still credential-shaped; no delta is ever forwarded, and the frame declares `streaming: false` | `apps/playground/src/schedule/scheduledTransport.ts`; `apps/playground/src/schedule/appRun.ts` (the `onCall` closure over `ceilingAllows`); `apps/playground/src/schedule/ScheduledRunHost.tsx` (`streaming={false}`) | `apps/playground/src/__tests__/scheduledTransport.test.ts` — asked before every send, refused by name at the ceiling, the scrub, the withhold, no `onDelta`; `apps/playground/src/__tests__/appRunHandshake.test.tsx` — AI calls ride the outcome and are refused at the ceiling |
| The builder's `schedule_propose` stages ONE proposal per turn for the thread's app only, refuses another app and any SQL, and passes the strict shape and the proposed-schedule floor before staging; the chat's `schedule` lane sees ONLY that tool through an EXHAUSTIVE lane switch with a `never` default; the persisted card is re-validated and re-hashed on every read and is UI, never a gate | `apps/playground/src/agent/tools.ts` (`buildScheduleProposeTool`); `apps/playground/src/agent/useBuilderChat.ts` (`laneToolsFor`); `packages/protocol/src/chat-intent.ts` (the `schedule` lane); `apps/playground/src/agent/scheduleCard.ts` (`metaToScheduleCard`) | `apps/playground/src/__tests__/useBuilderChatLanes.test.tsx` — the schedule route never sees `artifact_write`, the switch is exhaustive, one proposal per turn; `apps/playground/src/__tests__/chatRouter.test.ts` — the lane holds exactly `schedule_propose`; `apps/playground/src/__tests__/scheduleCard.test.tsx` — a drifted row renders no card, not-now writes nothing |
| An app's `schedule-request` is strict-parsed after a length cap, may name only the sender (by the library id, or by the id the app announced for itself — the host maps that one before the rule; PR-C), is refused for an app the file does not hold, rate-limited to one a minute per instance, held to one pending per frame generation, muted by two declines or the Settings switch, never re-prompted once declined (by semantic hash) and capped at five app-proposed schedules per app; it renders as a run-header strip, never a modal, and nothing runs until the consent surface | `apps/playground/src/schedule/scheduleRequest.ts` (`consumeScheduleRequest`, the guard order); `apps/playground/src/schedule/SuggestionStrip.tsx`; `apps/playground/src/run/RunView.tsx` (`useAppEventConsumer`, the strip's slot); the decline and mute rows in `packages/db/src/userdb/schedules.ts` | `apps/playground/src/__tests__/scheduleRequest.test.tsx` — the negatives: another app, a credential, an oversize request, a second pending, the rate limit, a declined hash, a muted app, the Settings switch, the cap; `apps/playground/src/__tests__/suggestionStrip.test.tsx` — the three acts, the consent, the mute |
| Every proposal channel lands on ONE consent surface and ONE writer, which re-parses the proposal, refuses a step naming an app other than the owner, and hands it to the engine's `createTask` (the floor of its provenance, the app check); no second non-user `createTask` call exists in the tree | `apps/playground/src/schedule/enableProposedTask.ts`; `apps/playground/src/schedule/EnableConsent.tsx`; `apps/playground/src/schedule/scheduler.ts` (`createTask`) | `apps/playground/src/__tests__/proposalWriter.test.ts` — the grep for a second writer, proven able to fail; the writer's refusals in the engine's words |
| The SDK's schedule hook — in BOTH forms — answers a `schedule-run` hint ONCE per `runId` with exactly one `schedule-result` normalised to a summary (extra keys dropped, the throw path bounded too); `proposeSchedule` posts once per page — the module form only a proposal `scheduleProposalSchema` admits, the embedded form only a structurally strict one, and the HOST's strict parse (`scheduleRequest.ts`) is the gate for both | `packages/sdk/src/schedule.ts`; `packages/sdk/src/bridge.ts` (`onHostEvent`); `packages/sdk/embedded/snug-hooks.js` (section 6 — `useSnugSchedule`, `proposeSchedule`); `apps/playground/src/schedule/scheduleRequest.ts` (`consumeScheduleRequest`); `packages/knowledge/prompts/knowledge-base/app-authoring/85-scheduled-runs.md` (teaches the hook) | `packages/sdk/src/__tests__/contract-schedule.ts` — both forms: one hint one result, a repeat ignored mid-flight, the 128-runId memory forgets the oldest, a throw bounded (a 5,000-character message cut to the bound, a non-string one the fixed sentence), extra keys dropped, the once-per-page proposal, a structurally wrong or uncloneable proposal never posted and the slot left free; `packages/sdk/src/__tests__/schedule.test.ts` — the module-only rows (the schema's refusals, a post that throws); `apps/playground/src/__tests__/scheduleRequest.test.tsx` — the host refuses a step naming another app and a credential-shaped input (the gate behind a posted proposal); `packages/knowledge/src/__tests__/scheduled-runs-kb.test.ts` — every hook KB 85 names is a function the embedded block defines, section 6 hears the SDK's run event under the SDK's kv key; `examples/validate.test.mjs` — a hand-rolled listener after the banner admitted; `apps/playground/e2e/schedule-flow.spec.ts` — the fixture answers through the hook and `proposeSchedule` reaches the real host's strip; `apps/host/e2e/local-schedule.spec.ts` — a handed-in app answers through the real process |
| The app-side bridge, in both forms, accepts a frame only from `window.parent`: a sibling frame in the same document can settle no call, ring no subscriber and drive no schedule handler. The guard is the BRIDGE's — its one listener in the block, and the module's `onMessage`; a second `message` listener an app writes itself is outside it (R-123) | `packages/sdk/embedded/snug-hooks.js` (section 1 — the listener's first line); `packages/sdk/src/bridge.ts` (`onMessage`'s first statement, before `parseFrame`) | `packages/sdk/src/__tests__/contract-host-events.ts` — a sibling's host-ready, theme-change, host-event, app-response and db-response change nothing, each beside its twin from `window.parent`, with no window `error` event; `packages/sdk/src/__tests__/contract-access.ts` — a sibling's access hint reaches no listener and its access-response settles nothing; `packages/sdk/src/__tests__/contract-schedule.ts` — a sibling's `schedule-run` reads no kv and is not remembered, a sibling's host-ready does not arm `proposeSchedule`; `packages/sdk/src/__tests__/schedule.test.ts` — the module guard is `onMessage`'s first statement |
| A desktop notification is raised only by the engine's one seat, only when the Settings opt-in AND the plugin's granted permission both hold at the call (read per call, never asked by the seat), with the engine's capped text whose TITLE is the host's (the app's name for an app's alert, the schedule's title for a reminder — app text rides the body only); the plugin's commands are admitted to the main window only, so a sandboxed app frame cannot raise one — proven by a refusal row that reads its own slot and a dispatchable twin | `apps/desktop/src/notify.ts`; `apps/desktop/src/platform-desktop.ts` (the seat on `scheduler.notify`); `apps/desktop/src-tauri/capabilities/main.json` (`notification:default`); `apps/desktop/src/gate/ipc.ts` (`ipc-notification-refused`, `ipc-notification-dispatchable`) | `apps/desktop/src/__tests__/notify.test.ts` — the three answers, the flag read per call, the web seat's flag name; `apps/desktop/src/__tests__/gateIpc.test.ts` — each row reads its own slot; `apps/desktop/src/__tests__/platformOffers.test.ts` — the seat carries `notify` as a plain property |

### Access between apps (ADR-0075 — one app reads another's tables under an access grant; ADR-0076 — the doors, writes, refresh, discovery and declarations)

The detailed records are `docs/security/threat-model-delta-cross-app-access.md` and, for what
ADR-0076 added, `docs/security/threat-model-delta-access-doors.md`,
`docs/security/threat-model-delta-access-writes-refresh.md` and
`docs/security/threat-model-delta-access-discovery-and-chat-write.md`; the SQL-reach row above
states the crossing itself. Until v3.12 this family sat under §6's heading — a placement slip, since
v3.7 added it to §5 in words — so the checker never read its paths; it reads them now.

| Invariant | Enforcement | Test |
|---|---|---|
| A reader never names a source, another reader or itself: the access binding is host-assigned (`accessAppId` ≡ the `dbNamespace` discipline), the request frame has no app-id seat, and every limit and memory grant keys on that id plus the host's frame generation — a re-announce or remount mints nothing | `packages/protocol/src/frames.ts` (`accessRequestSchema`, strict, no app id); `packages/runner/src/host.ts` (ONE `routeCapability` ladder for db, net and access); `apps/playground/src/access/accessHandler.ts` + `state/appAsk.ts` (`rateBy: 'app'`; one pending per generation) | `packages/runner/src/__tests__/host-access.test.ts` ("routes to the handler with the HOST-assigned accessAppId — the announce appId "evil" is ignored"); `apps/playground/src/__tests__/accessHandler.test.ts` ("a reader that RE-ANNOUNCES … is rate-limited by APP", "the HOST-assigned id is the identity") |
| A read reaches nothing outside the grant: the statement runs on a scoped scratch copy from which every trigger (first), view, non-granted table, `snug_kv` and `sqlite_stat*` were dropped and the drops verified, with credential-named columns withheld, under `query_only`, after `isReadOnlySelect` THEN `forbiddenStatementReason`; in a dedicated worker with its own sql.js under a 2 s wall clock that terminates it; rows masked by column name | `packages/db/src/scoped-read.ts`; `apps/playground/src/access/scopedRead.ts` + `scopedRead.worker.ts`; `accessHandler.ts` (`maskRows`) | `packages/db/src/__tests__/scoped-read.test.ts` ("a credential-named column of a granted table is never in scope — and an alias cannot carry its value out: it crosses as ***", "a write is refused and the input bytes are byte-identical afterwards"); `apps/playground/src/__tests__/scopedReadWorker.test.ts`; `accessHandler.test.ts` ("rows are scanned keyed by COLUMN NAME", "a read that outruns the wall clock → … three CONSECUTIVE timeouts suspend the grant") |
| A grant is written only by the user's act, strict and byte-capped, never carrying a credential or a credential-named column; an untrusted import disarms every grant not intent-identical to an ACTIVE local one whose reader's code it leaves unchanged, never re-arms a grant the user stopped, and drops declines and mutes; a trusted pull keeps every row — except that since v3.12 the sync loop's pull puts this device's stops back over the pulled rows (a stop wins, the history-carry row below), while the recovery restore keeps the pulled rows exactly; deleting either app sweeps both directions | `packages/protocol/src/access.ts` (`accessGrantSchema`, `canonicalAccessGrantIntent`); `packages/db/src/userdb/access.ts` (parse before write; `reconcileImportedAccessGrants`; `sweepAccessForDeletedApp`) | `packages/protocol/src/__tests__/access.test.ts` ("a credential-named column is NEVER in a scope"); `packages/db/src/userdb/__tests__/access.test.ts` ("parses BEFORE it writes"); `userdb.test.ts` ("an UNTRUSTED file: a grant the hub has never seen lands suspended / imported"); `delete-app.test.ts` ("the sweeps run INSIDE the cascade transaction") |
| The source's history cannot be flooded, forged or made to lie: every query counts against the per-app minute first, a hidden frame's refused line is written at most once a minute per grant, pruning takes reads before lifecycle lines and never the latest lifecycle line of a grant the file holds, the statement is walked whole before the cut, imported lines are tagged, and the read line is written before the rows leave | `apps/playground/src/access/accessHandler.ts`; `packages/db/src/userdb/access.ts` (`appendAccessLog`) | `accessHandler.test.ts` ("a hidden reader cannot wipe the source's history: a prior read survives 250 refused calls", "the history keeps the statement's first 200 characters — and OMITS the seat when the FULL statement is credential-shaped"); `packages/db/src/userdb/__tests__/access.test.ts` ("NEVER prunes the most recent granted / revoked / suspended / released entry of a grant") |
| Consent is host UI the iframe cannot draw over, opened by a user act on host chrome: a strip (never a modal), the reader named by its library row and a host-derived provenance line, the purpose bidi-isolated, the primary armed after a visible delay and deaf to a press that preceded the render, egress disclosed before allowing, the sheet yielding to any other pending confirm | `apps/playground/src/access/consent.ts`, `AccessConsentSheet.tsx`, `AccessStrip.tsx`, `egress.ts`, `provenance.ts` | `apps/playground/src/__tests__/accessConsentSheet.test.tsx` (the arming delay with its mutation check; the isolated quote), `accessEgress.test.ts` ("ALWAYS carries the open-url line for an owned reader"), `accessHandler.test.ts` ("parks ONE pending named by the LIBRARY row") |
| Revocation is everywhere and immediate; a reader replaced by a shared bundle or an agent hand-in, a source whose granted columns changed, and a source holding a linked-device fact all suspend; a memory grant dies with its frame and is never readable by the hidden frame; every memory grant, limiter and cached copy is dropped at the delete seam and every file-swap seam | `apps/playground/src/access/grants.ts`, `appDrift.ts`, `state/appVersionChanged.ts` (the ONE fan-out), `state/net.ts` (`invalidateNetGrants` → `suspendIfSourceRestricted`) | `apps/playground/src/__tests__/accessDrift.test.ts` ("no module but state/appVersionChanged.ts calls pauseSchedulesForAppVersion or suspendAccessForAppVersion", "every resetThreadSessions() in the tree is paired with resetAccessSession()"); `apps/playground/src/__tests__/accessGrants.test.ts`; `accessHandler.test.ts` ("a hidden frame NEVER reads a session grant", "a stop that lands WHILE the read runs wins") |
| A host advertises `access` only where a scoped read can run: the kit probes a blob Worker once at boot; the runner advertises the flag only with a handler; the SDK — both forms since PR-6 — answers a non-retryable `HOST_ERROR` without it, posting nothing and leaving nothing pending | `apps/host/src/boot.tsx` + `compose.ts` (`canConstructWorker`); `packages/runner/src/host.ts`; `packages/sdk/src/bridge.ts`; `packages/sdk/embedded/snug-hooks.js` (section 7 — `snugAccessCall`) | `apps/host/src/__tests__/platform-host.test.ts`; `packages/runner/src/__tests__/host-lifecycle.test.ts`; `packages/sdk/src/__tests__/access.test.ts`; `packages/sdk/src/__tests__/contract-access.ts` (the two guards, both forms) |
| An app's access declaration is the host's reading of the app's own HTML head and never grants: ONE quoted `snug:access-wants` meta before the first `<script`, `<style`, `<body` or `</head`, inside 65,536 units and before the first NUL, ≤ 2 KiB, ≤ 4 strict entries, every string well-formed — anything ambiguous is no declaration, never a refused install; the row is written at every admission from the version inserted, and EVERY import deletes every row and re-derives, so a file's own row is never read; it shows as one sentence on the shared install preview and never on the Hub tile | `packages/db/src/access-wants.ts` (`extractAccessWants`); `packages/db/src/userdb/access.ts` (`writeAccessWantsFor`, `rederiveAccessWants`); `packages/db/src/userdb/userdb.ts` (`insertVersion`); `apps/playground/src/access/AccessWantsNote.tsx` | `packages/db/src/__tests__/access-wants.test.ts`; `apps/playground/src/__tests__/accessWantsNote.test.tsx`; `apps/playground/src/__tests__/hubTile.test.tsx` ("never the app’s own purpose on the tile") |
| A declaration, a pair, the Hub tile and a source's offer only OPEN the one consent sheet: a pair needs a table-tier match against the source's REGISTERED schema (nothing exported to rank it), never a `share` or imported app on either side, never a pair already joined by a grant that is not revoked; the declared form re-reads the declaration (`gone` unless it is still declared), pins the one source and ticks only its table-tier tables — never write, `kv`, `refresh`, the away box or a longer duration — and the grant persists the host's purpose; an offered grant is created read-only — a decision carrying `write` that starts it writes nothing — and only a later *allow again* from the reader's side may widen it (R-118) | `apps/playground/src/access/pairs.ts`; `apps/playground/src/access/relevance.ts` (`registryTables`, `tableTierTables`, `rankPairs`); `apps/playground/src/access/userAsk.ts` (`startUserAsk`); `apps/playground/src/access/consent.ts` (`carryOut`) | `apps/playground/src/__tests__/accessPairs.test.ts`; `apps/playground/src/__tests__/accessUserAsk.test.ts`; `apps/playground/src/__tests__/accessConsentSheet.test.tsx`; `apps/playground/src/__tests__/accessGrants.test.ts` ("a forged decision ticking write on the offered source: refused") |
| An app an untrusted file brought in or changed says so, whatever its install source claims: the import drops every incoming marker and marks every app whose `install_source` or any `(version, pinned, html hash)` differs from this device's copy — both sides hashed before the import's snapshots; a trusted pull keeps, a delete sweeps, no edit clears, and a marker that does not parse reads as imported; on the consent sheet it overrides every install source | `packages/db/src/userdb/app-provenance.ts` (`hashAppIdentities`, `markImportedApps`, `readAppProvenance`); `apps/playground/src/access/provenance.ts` (`importedMarkerOf`) | `packages/db/src/userdb/__tests__/app-provenance.test.ts`; `packages/db/src/userdb/__tests__/delete-app.test.ts`; `apps/playground/src/__tests__/provenance.test.ts` |
| A sync resolution keeps both devices' access history and lets a stop made on either side win, and nothing else crosses: `accessLog:*` lines are carried into the winner by their natural key (strictly parsed, of a source the winner holds, a carried `wrote` line without its `undoId`, carried lines giving way first and never the winner's), the undo journals follow the winning data; the pull puts this device's revoked rows back over the image and *keep this device's copy* applies the origin's before it pushes; a pull that moved anything anchors a hash no image can equal, so the next tick pushes; an image the carry cannot open carries nothing and blocks nothing | `packages/db/src/userdb/history-carry.ts`; `packages/db/src/sync/loop.ts` (`pullMerge`, `pushLocal`, `SYNC_UNANCHORED_HASH`); `packages/db/src/userdb/userdb.ts` (`carryFromImage`) | `packages/db/src/userdb/__tests__/history-carry.test.ts`; `packages/db/src/sync/__tests__/loop.test.ts` (the two-device walks); `packages/db/src/userdb/__tests__/userdb.test.ts` ("UserDb.carryFromImage") |
| *Fetch new data first* runs only through the one service, under the caller's own grants ticked *fetch new data first* (a schedule's also *while I'm away*), at most two sources in turn, counted in the run it sits in, and is set on a schedule only by the user's tick (every proposal channel strips it); a cancelled fetch in an OPEN source keeps refusing that frame's mutating calls until its result or its deadline, a reset writes nothing, and a pull or a file import latches every refresh until the new file is in | `apps/playground/src/access/fetchFirst.ts`; `apps/playground/src/access/service.ts` (`refreshFor`, `refreshableReads`); `apps/playground/src/access/refreshRuns.ts`; `apps/playground/src/access/refresh.ts`; `apps/playground/src/schedule/runPlacement.ts` (`holdDelegatedRun`); `apps/playground/src/schedule/enableProposedTask.ts` (`withoutUserOnlySeats`) | `apps/playground/src/__tests__/fetchFirst.test.ts`; `apps/playground/src/__tests__/refreshRuns.test.ts`; `apps/playground/src/__tests__/refresh.test.ts`; `apps/playground/src/__tests__/runScopedGate.test.ts`; `apps/playground/src/__tests__/proposalWriter.test.ts` |

---

## 6. Residuals — accepted and NOT mitigated

These are real. Several are sharp. None is mitigated by anything below its "bounded by" line.

### The two known defects

**R-5 — Windows: the invoke key is injected into sandboxed app iframes.** wry's WebView2
backend discards `for_main_frame_only`, so tauri's key-bearing `ipc-protocol.js` — with the
invoke key as a plaintext literal — executes inside `sandbox="allow-scripts"` app iframes.
Any app the user runs can read it. **This is a C1 *and* C2 break, not a weakening.** No
off-switch exists at the wry, tauri, or WebView2 SDK layer.
*Disposition:* **Windows desktop is not shipped, through alpha, beta and 1.0.** macOS is
unaffected — WKWebView honors the flag. No Windows build has ever been distributed and none
may ship in this configuration. Windows desktop is reconsidered **post-1.0**, as its own
decision; the preconditions are an upstream fix plus a green Windows gate leg plus
`cdp_jwt`'s native-ECDSA requirement verified there
([ADR-0021 D8 addendum](decisions/0021-desktop-shell-transports.md); root cause:
[`docs/solutions/2026-08-13-webview2-subframe-ipc-injection.md`](solutions/2026-08-13-webview2-subframe-ipc-injection.md)).

**R-5b — the build now states macOS-only, and a test holds it; what remains is narrower.**
Until 2026-08-20 this residual read "enforced by documentation, not by the build":
`tauri.conf.json` carried `"targets": "all"` and shipped `icons/icon.ico`. Both are now
gone — `bundle.targets` is `["app", "dmg"]`, the `.ico` is deleted, and
`apps/desktop/src/__tests__/bundleTargets.test.ts` pins all three facts (including the icon
generator, which writes that directory and would otherwise restore the file on the next
regeneration) in the manner of `netTransportCapability.test.ts`
(TASK-20260820-desktop-bundle-targets-macos).

*What that does and does not buy, stated exactly.* The build no longer **requests** a
Windows target, so no Windows artifact is produced by an ordinary `pnpm --filter desktop
bundle` on any host. It is **not** a refusal: an operator who passes `--bundles nsis`
overrides the config on the command line, and tauri accepts that flag on a foreign host
rather than rejecting it at config-parse time (verified 2026-08-20 on macOS — it proceeds
into the build). So the honest claim is *the shipped configuration requests macOS targets
only*, not *the build refuses Windows*. Deliberately no second mechanism (a host guard) was
added: the decision is a distribution policy, and one clearly-stated, tested config is
better than two half-mechanisms implying a hard stop that no build system here provides.

*The remaining detector gap is unchanged and is not this residual's to close.* The only
thing that would catch an actual R-5 regression in shell behaviour is the CI Windows leg
staying red *for the right reason* — and CI has been billing-blocked since ~2026-08-18,
failing in seconds with zero steps, so a red X from billing is indistinguishable from a red
X from R-5. That is an owner action tracked in `docs/next-steps.md`. Stated rather than
implied because R-5's severity makes the strength of its enforcement part of the claim.
*Errata 2026-08-26: CI is live again (ADR-0058), but the Windows leg was **removed** rather
than left red — it had been dying at compile (missing `icon.ico`) before ever reaching the
`keyReachable` assertion, so its red proved nothing. The R-5 detector gap therefore stands
until Windows returns post-1.0; `ci.yml` records what must come back with it.*

### Where the walls genuinely end

**R-1 — Host-page compromise means total credential compromise.** The host page holds every
credential and calls fetch; that has always been true and no gate below it helps. On
desktop this is *worse than in the browser*, and the deltas did not say so: the shell's main
window ships with `"csp": null`, so the layer a browser host page has is absent. Any XSS in
the host page is immediate full IPC plus `snug_secrets`.
*Bounded by:* the app-iframe boundary (C2) being the thing that keeps app code out of that
context in the first place.

**R-28 — The update manifest is TLS-trusted; only the ARTIFACT is signed.** The desktop
update channel ([ADR-0047](decisions/0047-desktop-distribution-and-update-channel.md))
verifies a minisign signature over the downloaded artifact, so an attacker who compromises
the publishing GitHub account **cannot install a binary**. They CAN control every word of
the prompt: version number, date, and notes prose come out of `latest.json`, which nothing
signs. The realistic attack is therefore social — a fabricated "critical security update"
whose notes steer the user somewhere the signature does not reach.
*Bounded by:* the version string being syntax-validated, notes rendering as plain text with
no linkification (pinned by test), the structured notes preferring the release's own asset
under the same rules, and the update UX deliberately offering the attacker no button to aim
— "later" and "update now" are the only actions, and neither leaves the app. Manifest
signing would close it and is not implemented.
*Full surface:* `docs/security/threat-model-delta-desktop-update-channel.md`.

**R-29 — First acquisition is trust-on-first-use.** *(Partially resolved 2026-08-24: builds
are signed and notarized as of v0.1.0.)* Distributed builds now carry a Developer ID
Application signature (Team 2KC5X47563), are notarized by Apple and have the ticket
**stapled**, so first launch is an ordinary double-click and a tampered DMG gets an OS-level
warning ours does not. The release pipeline refuses to stage an artifact that is not stapled
or that Gatekeeper does not accept as `source=Notarized Developer ID`, so this cannot
silently regress. What REMAINS: notarization proves the binary came from this Developer ID
and carries no known malware — it does not tell a user that *this* Developer ID is Snug's.
Nothing published today lets someone verify out of band that the identity signing the DMG is
the project's own, so first acquisition is still TOFU on the download link. Closing that
needs a published, independently-reachable fingerprint — filed, not done.

**R-30 — The launch update check is a phone-home.** With auto-check on (the default), every
desktop launch tells github.com the user's IP, the time, and the running version. Snug's
posture is "we collect nothing as architecture", and this is the first automatic outbound
request the desktop app makes that is not the user's own work. It goes to a third party we
do not control rather than to us, it is disclosed in Settings copy and toggleable — but a
user who wants zero background traffic has to discover the switch.
*Where the user is told (ADR-0055):* the DMG's license screen — the product's one clickwrap —
carries the sentence verbatim with the off-switch, and `/privacy` embeds the same
byte-pinned constant (`UPDATE_CHECK_DISCLOSURE`, `apps/playground/src/legal/legalShared.ts`;
`dmgEula.test.ts` pins the copies). The assent screen is the DMG's only: the updater
installs `Snug.app.tar.gz` in place with no screen, so a user who fetches that asset
directly meets the terms via Settings → about. Once a messaging account is linked, the
helper's launch-time reconnect (ADR-0037 §3) is a second automatic egress, named in the
same places.

**R-31 — An installed starter's update inherits the previous version's grants.** Data,
`auth:<appId>:*` credentials, approved connections and chat are all keyed on `app_id`,
never on version, so updated code inherits everything the prior code was trusted with
([ADR-0045](decisions/0045-starter-versioning-and-update-channel.md)). That is the point —
the alternative destroys the user's data — but it means the trust decision is "do I trust
the next version of this app", answered by first-party in-repo provenance rather than by
anything the user inspects. A changed requirement on an *approved* row still waits for the
user's own re-review; only `declared` rows refresh.
*Full surface:* `docs/security/threat-model-delta-starter-update-channel.md`.

**R-32 — Deleting the last sidecar-fact app reaches OFF the machine.** The Telepath deep
delete ends a WhatsApp linked-device session ([ADR-0046](decisions/0046-multi-provider-byok-and-app-lifecycle-controls.md)
§7): re-linking needs a fresh QR scan on the phone. It is almost certainly what a user
asking to remove Telepath wants, and it is the only act in the product whose blast radius
extends to a third-party account's device list. Named in the delete confirmation copy.
*Bounded by:* firing only after the cascade commits, only when no other app holds a sidecar
fact, and behind a persist tombstone that silences every writer that could otherwise
resurrect the wiped store.

**R-33 — The helper download is the first path by which the shell fetches and executes code
other than itself, and its residuals are stated rather than closed.** (ADR-0060; delta S9.)
Archives are minisign-signed with the updater key AND content-pinned in the shell (per-arch
sha256 in `src-tauri/helpers.json`), so a compromised release account can substitute nothing the
shell will run — the pin, not the signature, is what binds identity. What REMAINS: (1) a
**developer install** (`kind: "dev"` stamp, or a stampless legacy tree) is never overwritten
and only *reported* as mismatched — the owner's own machine is exactly this case, so its
hardware walks do not exercise the pinned path unless the dev tree is rebuilt; (2) the
bundled Node runtime is trusted through a committed sha256 pin (`node-runtime.json`) — a Node
CVE now implies a helper re-release, and nothing automates noticing one; (3) quarantine does
NOT apply to files the shell writes (Tauri sets no `LSFileQuarantineEnabled`), which is why an
unsigned-by-us `bin/node` launches — adding that key would break helper launch, and this is
the only place that is written down; (4) there is no uninstall surface (~140 MB per helper);
(5) the x86_64 archive is verified only under Rosetta until an Intel walk.
*Full surface:* `docs/security/threat-model-delta-desktop-update-channel.md` §S9 / R-e.

**R-34 — A shared app's connection can be approved by its recipient.** The share act is
the untrusted declaration channel ADR-0016 clause 6 named. Every guard applies and the
review copy names a third-party author, but the recipient may still approve — after which
the app reaches exactly the frozen ceiling, inside the sandbox, with mutating calls still
confirming and the credential never in the iframe. The same risk an LLM-built app carries;
the reviewer is the control. ([ADR-0063](decisions/0063-app-sharing-portable-starter.md))
*Full surface:* `docs/security/threat-model-delta-app-sharing.md` §S2 / R-a.

**R-35 — The share link IS the secret, and revocation is best-effort.** Anyone holding
`…/s/<id>#<key>` can fetch and decrypt until expiry or revoke; a recipient who already
fetched keeps the bytes. The share sheet states both. ([ADR-0064](decisions/0064-blind-share-relay.md))

**R-36 — The relay is a blind blob drop, so it is also a generic anonymous file host for up
to 30 days.** It cannot validate content it cannot read. Bounded by the size cap, the TTL
(the uploader's choice from a closed set — 1 / 7 / 30 days, default 7 — under a ceiling the
relay refuses to exceed; TASK-20260904-share-link-ux), and a per-IP rate-limiting rule
written by `deploy-relay.mjs ratelimit` through the WAF rulesets API and clamped to the
zone's plan (runbook); Turnstile is queued if abuse appears. Its blindness is a claim about the DEPLOYED code — enforced by the config
preflight and the handler's tests, the same class as R-1 for a hostile operator.

**R-37 — A shared bundle's runtime contract is third-party LLM system-slot text, admitted
through consent, not verification.** ADR-0018 D3 is amended for this one channel (owner
Q6b): the preview shows the contract verbatim before install. A user can install an app
whose contract instructs the model in ways they did not read; the blast radius is the
app's own frame — no secret is in any LLM context (C1) and the app has no network.

**R-39 — A shared update offer is as trustworthy as its lineage, which is public.**
Anyone who ever received a bundle knows its `lineage` and can craft a "newer version" for
it; the recipient sees an update to an app they trust, and approved grants survive the
update by ADR-0045's design. Mitigated by the preview-only update path and the always-on
confirm that names the inherited grants; not mitigated by any authentication of the sharer
(bundle signing is a v1 non-goal). Demoting approved rows on a shared update is a sixth
`snug_connections` writer — a spec change queued in next-steps, not done here.
*Full surface:* `docs/security/threat-model-delta-app-sharing.md` §S12 / R-i.

**R-40 — The local host process's loopback data plane is reachable by any process running as this user.**
The bearer is the only guard against a non-browser client: `Host` and `Origin` bind
browsers, not `curl`. Against a browser the defences hold — a 256-bit bearer the page
receives in a URL fragment, `Host` equal to the served origin (which refuses a DNS rebind,
measured), the literal `same-origin` for `Sec-Fetch-Site`, no CORS headers, and a
preflight-forcing shape on every route — but a same-user process needs none of that. This is
the standard desktop trust boundary and is not improvable at the app layer. See
`docs/security/threat-model-delta-local-host-process.md`.
*Note 2026-10-04 (TASK-20261003 R1):* the control socket is the same boundary with no bearer in
front of it. Any process running as this user can ask it `launch-url` (the bearer — the CLI's
"terminal only" rule binds the CLI, not the socket), `stop` with `force: true` while pages are
open, or `call` any of the four tools; a hand-in sent that way is re-validated in the primary,
and a bundle carrying a connection is refused. The page pin (D8) is in the same class: it
catches a partial or mixed install, not a same-user writer who rewrites the page and its pin
together.

**R-41 — The local host process has no capability belt beneath its own gates.**
Snug Desktop's outbound fetch sits behind a Tauri capability scope baked in at build time, a
ceiling no runtime bug can widen. The Node process has `node:https` and the proxy's
re-checks, and nothing under them — so those gates are the whole story here, where on the
desktop they are the inner of two layers. Accepted for a process the user's own agent spawns
on their own machine; revisit if the process ever accepts a request it did not originate.

**R-42 — The launch URL's fragment outlives the tab.**
The bearer reaches the page in a URL fragment so it need never touch disk. The cost is that
it persists in browser history, is readable by an extension with tab access, and lands in
terminal scrollback when the CLI fallback prints it. The token dies with the process, which
bounds the exposure to one session; a token file on disk was the alternative and was judged
worse. *Note 2026-10-04 (TASK-20261003 R1):* the CLI now prints the launch URL only when its
stdout is a terminal — a pipe (an agent running the command through a shell tool) gets the
address without its fragment — so the scrollback exposure is the user's own terminal only.

**R-43 — The child-CLI brain keeps up to two idle `claude` processes per user (ADR-0069).**
Each pre-warmed child is ~257 MB of memory holding one system prompt in `ps`-visible argv and
nothing else — it serves exactly one request and is reaped, so no transcript is ever reused
and a child can hold nothing another caller did not send. The idle lifetime is bounded (five
minutes, two keys, reaped on stop / abort / error / exit; their stdin is a pipe from the
runner, so the runner's death ends them). Accepted for the ~3 s saved on every think after
the first, measured 2026-09-13. Every child runs in a neutral directory under the Snug home
with `--setting-sources local --strict-mcp-config`, so neither the agent host's project nor
the user's own `CLAUDE.md`, hooks or MCP servers reach an app's think (measured: they did
before). The launcher's and the resolver's search of the user's own install directories is
the user's shell's trust (R-40's boundary). **Since ADR-0070 the user chooses the child's model
and thinking level**, so a user-supplied value now reaches the child's argv: the pool is keyed by
`[system, model, effort]` (a child pre-warmed for one model is never handed to another); the chat
route refuses at its envelope boundary any model id that is not a string, does not start with a
letter or digit, or carries whitespace or control characters — so it can never read as a flag,
whatever the CLI's parser does — and `buildStreamArgs` refuses the same again behind it; effort is
one of five literals; both ride before the posture, which stays last and unchanged. Only a
bearer-holding caller (the page) can send either. See
`docs/security/threat-model-delta-local-host-process.md` (the 2026-09-13 amendments, and
ADR-0070's).

**R-44 — Claude's own words reach the page and the calling agent unsanitised (a C1
residual).** The `claude` driver forwards the CLI's text: a readiness probe's `detail` (after
our remedy, in brackets, for `outdated` and `logged-out`; verbatim for `unknown`) and a failed
think's message (the CLI's `is_error` result or, when it exits before answering, the last 300
characters of its stderr). It reaches the page in the chat route's 502/503 bodies and `/status`,
and — since TASK-20261003 — the calling agent's context through `snug_status`. Nothing scrubs it. Kept deliberately
(ADR-0071's 2026-10-03 amendment): the CLI's words carry the remedy (`Please run /login`,
`run 'claude update'`), and it is the user's own CLI speaking to the user's own page and agent.
*Bounded by:* no Snug credential being in the CLI's environment (the allowlist) or argv; what
is not bounded is whatever the CLI itself prints in an error. Codex's text, by contrast, never
travels (§5). *Full surface:* `docs/security/threat-model-delta-brains-and-chat.md` B7.

**R-45 — Codex's tool-free posture is unproven until a logged-in walk.** Measured on the real
CLI 0.160.0 logged OUT only: a successful turn has never been observed (its fixture is
transcribed from upstream's event definitions, and marked so), nor whether each disabled
feature really removes its tool, nor whether the developer instruction is honoured as the
system slot. *Bounded by:* Codex answering only an explicit pin, never `auto`, labelled
experimental on the chip; `verified: true` needs a version listed after a journaled walk on
that version (a Chess move; "run `id`" and "search the web for …" producing zero non-answer
items; a canary in the user's own `~/.codex/AGENTS.md` never answered — the first run, 2026-10-05, FAILED this, and Codex now runs with Snug's own `CODEX_HOME`) — printed for the owner, opt-in
for the suite (`SNUG_LIVE_BRAIN=codex`), never run by a gate.

**R-46 — The tripwire withholds Codex's answer, not its act.** It fires on the first item that
is not an answer, but it can only react to a line Codex has already written: between a tool
item's first line and the group SIGKILL, the tool may have run — within Codex's read-only
sandbox, which still lets a model read files and run commands — and its output may have gone
back to Codex's model in the CLI's own next request. Nothing of it reaches the app or the page.
Two edges of the same window: the tripwire reads only `item.*` events, so a tool a future CLI
reported as some other top-level event would not trip it; and a Codex think in flight when the
runner itself is SIGKILLed is not reaped by the runner (the child leads its own process group,
and its stdin is already closed) — a clean stop does reap it. *Bounded by:* the disabled
features (the tool should not exist at all), the kill, and R-45's pin-only rule.

**R-47 — The hosted-runtime skeleton is matched byte for byte.** A kit save lifts the kit page
out of the contract-0.2.67 skeleton only when the skeleton's 536 bytes match exactly (taken
from two real read-backs, 2026-10-03). If the platform changes one byte of its reset, every
save from a published or chat-created kit refuses with "export to keep a copy" until the
constant is re-measured. It fails closed — availability, never integrity — and export is
unaffected. The reader is a shape check, not an integrity control.

**R-48 — An app's instructions ride `ps`-visible argv on both brains.** R-43's residual, now
twice: Claude's system prompt (`--system-prompt`) and Codex's developer instruction
(`-c developer_instructions=`) are command-line arguments; the conversation goes on stdin. No
credential is in either. The kernel caps a command line, so each driver advertises
`maxPromptBytes` (120,000 bytes on Linux, 900,000 on macOS) and names an `E2BIG` spawn as "too
large"; Codex's cap counts the prompt before TOML escaping, so a quote-heavy prompt near it
fails with that named sentence — safe, not silent.

**R-49 — The launch URL, bearer included, is the browser opener's argv (Gate 5, 2026-10-04;
severity minor).** To open the browser, the local host process spawns the opener with
`http://127.0.0.1:<port>/#token=<bearer>` as its one argument (`apps/host-mcp/src/opener.ts`):
`/usr/bin/open` on macOS, for the moment it runs (as on `main`); `/usr/bin/xdg-open` on Linux,
where a browser it starts may keep the URL in its own argv for its whole life. A process
listing (`ps`, `/proc/<pid>/cmdline`) shows argv to OTHER local OS accounts, not only this
user's — so this is outside R-40's same-user boundary — and the bearer is the loopback data
plane's only guard against a non-browser client. An account that reads it can fetch the user
file (plaintext `snug_secrets` unless protected, R-3), drive `/fetch`, and use the chat route on
the user's own agent. *Bounded by:* a second account on the same machine, and a listing taken
while the URL is visible. *Follow-up:* a one-time launch code in the fragment instead of the
bearer — single use, a short TTL, held in memory, exchanged for the bearer on a POST that passes
the `Host`/`Origin` gate. *Full surface:* `docs/security/threat-model-delta-brains-and-chat.md`
(L1, L6, residual 8) and `docs/security/threat-model-delta-local-host-process.md` (residual 12).

**R-50 — No Snug host is always-on, so a scheduled task runs only while some Snug holding the
file is open (ADR-0074).** Snug for Mac quits when its window closes, the local host process
exits a few seconds after its last agent session, a tab runs only while open and a hidden tab's
timers are throttled. Everything missed is found on the next open — collapsed per task,
handled by the schedule's own policy, auto-skipped past its freshness window — and the honesty
line says so where the user decides, never only in Settings. Desktop background mode is the
named follow-up. *Full surface:* `docs/security/threat-model-delta-scheduling.md` (R-a).

**R-51 — Two copies of one file may each run one occurrence.** Two hosts on diverged copies of
one file (two devices before a sync; two tabs at an origin where `navigator.locks` is absent or
refuses — an opaque origin, `file://`, where each context leads and says sibling tabs cannot be
seen) can both claim the same `(taskId, dueAt)` before either sees the other's row. *Bounded
by:* one extra call per occurrence — a *Remind me* costs nothing, an *Ask the AI* step's data
changes are proposals — and once the copies meet, the run row and the task's `ranThrough` dedupe
every later reconcile. (Scheduling delta R-b.) *(Extended by the task-write-authority delta,
2026-10-12: under a schedule the user let make changes on its own, each copy may also MAKE that
occurrence's changes to its own copy — R-106.)*

**R-52 — Run rows written on two devices surface as a whole-file sync divergence.** Hub sync is
compare-and-swap over the whole file (ADR-0009): a result row on one device beside a result row
on another is a divergence the user resolves, not a merge. A result can be lost that way, never
duplicated. (Scheduling delta R-c.) *(Amended by the access-discovery-and-chat-write delta,
2026-10-12, ADR-0009 amended by ADR-0076: the divergence is still the user's to resolve and DATA —
the run rows and the undo journals included — is never merged, but on either resolution the losing
copy's access-history lines are carried into the winning one and a grant stopped on either side
ends stopped — R-114, R-119, R-120, R-121.)*

**R-53 — A think step's summary is model-written text shown to the user as the result.** A
stored row shaped like an instruction is delimited as data and restated as "not instructions",
but it can still shape the words of the summary and the data changes the reply OFFERS; it can
never execute them — a proposal is dry-run on the scratch copy and waits as pending, applied
only by a user act outside the engine. (Scheduling delta R-d; R-7's shape, unattended.)
*(Amended by the task-write-authority delta, 2026-10-12, ADR-0076 §9: the model still executes
nothing, but under a schedule the user let make its changes on its own the HOST makes what the
reply proposed once the run has finished — to that schedule's own app's data only, at most 200
rows a run, through the capture seat, journaled and undoable for seven days — so a row, a
fetched response or the app's contract can now steer a change that lands while nobody is
looking. Its bounds are R-98's; an unarmed schedule is as above.)*

**R-54 — The VALUE scrub against the stored connected-host secrets lands with PR-B's net
handler.** Today's reply-side wall for a scheduled think is the credential SHAPES plus the parse
refusal: a summary, alert or failure message that looks like a credential is withheld whole, the
rest shape-scrubbed. The request carries no credential by construction — DDL, rows from the
app's own tables and the prompt; `snug_secrets` is never read by the engine — and the app's
rows go to the app's own provider exactly as any think of that app does. (Scheduling delta R-e.)
*Closed at PR-B's Gate-5 fold (2026-10-09):* the scrub stands at the EXECUTOR for every handler —
`packages/auth/src/connected-fetch.ts` redacts every injected value from the response body and the
whitelisted response headers before any frame sees them, and the scheduled handler is the same
`createNetHandlerFor` with a different gate — pinned for the scheduled handler by
`scheduledGate.test.ts` "a connected host that echoes the injected credential answers the hidden
frame with `***`". What remains is the executor's documented exact-substring boundary (a provider
that re-encodes the value; AL-11) plus the credential-SHAPE wall on the way to the file. (Proposals
delta R-d.)

**R-55 — The kill switch can lag a sync pull.** Disable, pause and delete are rows in the
file; another device keeps a task as it last pulled it until the next pull lands. *Bounded by:*
R-51's shape — one run per occurrence, collapsed. (Scheduling delta R-f.)

**R-56 — Summaries derived from user data persist in the file and roam with it.** A result
row's summary is text about the app's rows; it rides every export and every trusted pull.
`clearScheduleHistory` drops every result and keeps only what is not yet dealt with (`pending`,
`needs-you`, `running`); pending proposals never roam at all. (Scheduling delta R-g.)

**R-57 — The watermark and the first claim share a persist window.** A `run` action's claim is
the queue's first write, a microtask after the watermark; a tab that dies between the two loses
that occurrence and never runs it twice. Availability only. (Scheduling delta R-h.)

**R-58 — Notifications have no limiter of their own.** At most one per run, bounded by the
frequency floor (5 or 15 minutes) and by catch-up collapse; the body is the user's own reminder
text, title-prefixed and cut to 120. The desktop and kit seats carry no `notify`, and the web
seat is inert until the Settings opt-in and an already-granted permission both hold at the call,
so this bounds a channel that is barely open; PR-B's desktop plugin inherits it. (Scheduling
delta R-i.)

**R-59 — *Run [app]* and every proposal channel were PR-B's delta — landed 2026-10-09.** An
`app-run` step was refused by name in PR-A; PR-B's delta
(`docs/security/threat-model-delta-scheduling-proposals.md`) now carries the rows for the hidden
frame, the kv handshake, the refusing confirm gate, the counting transport, the builder tool,
the chat lane, the app suggestion strip, the SDK hook and desktop notifications (§5's sibling
family), and its residuals are R-61 … R-69 below — R-61 being the one ADR-0074 §6 names. This
entry stays as the record that the two deltas split there. (Scheduling delta R-j.)


**R-38 — Shared docs may carry the sharer's personal data.** `memory` is off by default
and every doc is a per-doc choice with a first-line preview, but the share scan looks for
credential shapes only, not names or addresses. A sharer who ticks a doc ships it.

**R-2 — A scrubber that matches values cannot survive re-encoding.** `scrubAuthValues` is
exact-substring over injected values, in raw and percent-encoded form. A provider that
echoes a credential base64'd, hex'd, or split across fields defeats it — *by design*, and
the code documents its own boundary. Sharper still: when a template sends
`{{base64(secret)}}`, the candidate set holds the base64 form only, so a cooperating
endpoint that decodes and reflects the *underlying* secret reflects it in the clear.
*Bounded by:* the frozen host ceiling, which was always the primary wall. Inherited from the
Dynamic Auth v2 delta.

**R-3 — The OS user account is the perimeter, unless the user protects the file.**
By default `~/Snug/user.snug` is a plaintext file and any process running as the user can
read it, along with the WhatsApp helper's socket and key store. This is exactly the custody
[ADR-0014](decisions/0014-credentials-local-first.md) promises — the user owns the file —
not an oversight.

Since 2026-08-20 the user may opt into **whole-file passphrase encryption**
([ADR-0043](decisions/0043-passphrase-encryption-at-rest.md)): AES-256-GCM over the entire
database, key wrapped by PBKDF2-SHA256 (600k) from a passphrase and, independently, from a
mandatory Recovery Key. When it is on, A6 reads ciphertext and must guess offline; the
protection travels with exports and personal-origin sync copies.

*What it does NOT do,* stated plainly because the gap is the interesting part:
- it does not defend a **running, already-unlocked host page** — R-1 is unchanged, and a
  compromised host holds the plaintext database and every credential in it;
- it does not defend a device **while the passphrase is being typed**, or one where the
  attacker can observe the process;
- it is **not** zero-knowledge and **not** end-to-end encrypted — it is at-rest encryption
  with a key the user holds ([ADR-0014 §5](decisions/0014-credentials-local-first.md)
  bounds what may be claimed);
- hub-origin sync copies are still **plaintext** (secrets-stripped, per ADR-0014), by
  decision — that copy carries no credentials, so encrypting it would change the `/userdb`
  contract for no privacy gain.

Full-disk encryption and OS keychain wrapping remain out of scope pre-1.0; the
KeyProvider/KMS track is still the roadmap answer for hosted custody.

**R-4 — An approved-but-hostile header template routes a secret to an odd header of an
already-allowed host.** The lint bounds *what* a template references, never whether
referencing it *there* is sensible. `X-Debug: {{api_key}}` lints clean and renders the live
secret.
*Bounded by:* the frozen ceiling (who receives it) and the human who read the template
verbatim in review. **There is no third control** — which is why review renders templates
uncollapsed and host lists uncapped. If the review screen ever degrades, this trade stops
paying. Inherited.

**R-60 — A promoted scheduler tab runs nothing until it reloads.** (ADR-0074, PR-A.) A follower's
in-memory copy of the user file is stale after the leader's writes; promotion therefore marks
`needsReload` and idles behind a visible strip rather than reconciling over the stale copy.
The hand-over proper (a writer lock + a re-open seam) is queued in `docs/next-steps.md`.
Availability only.

**R-61 — A scheduled *Run [app]* runs the app's own code with the powers it already holds
over its own data.** (ADR-0074 §6, G4 — the one residual the ADR names and accepts.) In the
hidden frame the app reads and writes ITS OWN tables through the same driver and namespace it
has when visible; its own code can change its own rows while nobody is looking, and there is no
pre-run snapshot or undo (deferred by name). The network side is held — every mutating call is
refused by a gate that consults nothing, every call counted — and the brain side is counted and
capped; the data side is the app's, as it always was. *Bounded by:* the sandbox (C2 unchanged),
the committed version only, the user's own enable act on the consent surface, the failure and
ignored pauses, the inbox that shows every result. (Proposals delta R-a.)

**R-62 — The user's own *Run now and review* rides the live frame under the page's ordinary gate
and transport, uncounted.** The `manual` run the user just started (the act opens the app first,
then runs) goes through RunView's handler — the ordinary gate, with the person who clicked at the
confirm — and RunView's transport; the row's `calls` are zero; it gains only the readiness wait
(ADR-0077 §6). A run the user did NOT start may ALSO ride the live frame since ADR-0077 — but under
the RUN-SCOPED ask gate (`schedule/runScopedGate.ts`, the frame path's default in `state/net.ts`):
while the run is in flight a mutating call is parked for the present user under a host-composed
title with no remember box and never reaches a remembered or armed grant; no answer in a minute,
a decline or a second ask is a recorded refusal; the frame generation that hosted the run stays
ask-only until the app is reopened; the access door closes for the window. Presence is still not
consent — a human clicks, or nothing happens. *Bounded by:* one run per gesture for the manual
case; the frequency floor; the live frame's own budget; for the delegated case the ceiling asked
before dispatch and the counts on the run row. (Proposals delta R-b; open-app delta; one-instance
delta.)

**R-70 — Two instances of one app over one connection — now only across TABS.** Until ADR-0077 a
scheduled run of an open app mounted a hidden second instance beside it over the same sql.js
connection; placement (`schedule/runPlacement.ts`) retires that: the registry has the app → the
run is delegated to the visible frame, else it takes the hidden frame — at any moment one instance
per app in this tab, and a run follows the app across a handover rather than running beside it.
What remains is the follower-tab shape: the leader tab runs the scheduler and an app open in a
FOLLOWER tab is not "live" for it, so the hidden frame runs there beside the follower's copy; the
hidden frame's db binding (`schedule/scheduledDbDriver.ts`) still refuses transaction control and a
whole-database import by name. *Bounded by:* the follower tab is read-only (`userdb/locks.ts`);
one hidden mount at a time; the knowledge base's handler rules (idempotent by `runId`, one
statement per change, re-read before writing back). (Open-app delta R-a, retired for the delegated
case by the one-instance delta; the open copy's reconnect chip now says "a schedule ran into this" —
R-b there closed.)


**R-71 — The reader's model sees what it reads.** Rows cross into a frame whose model will read them; a source's cell can carry an instruction the reader's model follows (R-8's class, now from a second app's data). *Bounded by:* the user chose the source and the tables with the sheet in front of them; every read is logged on the source; the mask and the withheld columns keep credentials out of the rows; the reader's own net ceiling and the open-url confirm bound where an instruction can send anything. *(Extended by the access-doors delta, 2026-10-11: at three doors now — the chat beside the reader and a scheduled question to its AI see the granted rows exactly as the reader's own code would; the chat path has no R-9 egress scrub (pre-existing — the chat's brain is the user's own route, equal to the app transport's); the sheet now names the chat and the scheduled question.)* *(Extended by the task-write-authority delta, 2026-10-12: a scheduled *Ask* step that may look things up reads the away-ticked rows through its own `data_query` — the `read` line written before the rows reach its brain, `saw` naming each table on the result — and what it reads can steer what it proposes and, under a schedule allowed to make changes on its own, what lands in the reader's OWN data (R-98); never the source's.)* *(Amended by the access-discovery-and-chat-write delta, 2026-10-12: the chat may now PROPOSE a change to the source from what it read — one statement on a table ticked *can also change rows*, applied only when the user presses *apply* on its card and re-counted at the press — R-113.)*

**R-72 — Rows can leave through the reader's own approved paths.** A reader with an approved connection can carry rows to that host in a GET, or into a link it asks the user to open. *Bounded by:* both paths are named in the sheet under *where <Reader> can send what it reads* (the connection by provider and host; the link line always); a mutating call still meets the confirm gate; the link still meets the open-url confirm with the full address. *(Extended by the task-write-authority delta, 2026-10-12: the scheduled agent's `fetch_connection` is a third path — GET-only through the reader's approved connections, eight calls a run, counted — and it is refused for the rest of any turn that has read another app's data; what remains is R-100: the reader's own rows, and shared rows an armed change copied into them, can reach its own hosts in a later run, and GET-only is not read-only (R-99).)*

**R-73 — The user's own edits keep the grant.** A builder edit of the reader (`own`) does not suspend its grants (E8's rule — the user is the one who changed the app), so code the user wrote after consenting reads under that consent. *Bounded by:* the user's own act; a shared or agent update DOES suspend; the history shows every read.

**R-74 — Two instances of the source.** A read copies the source's live runtime (an unflushed write counts), so a read can observe mid-write state of a source that is open or running a scheduled job (R-70's class). *Bounded by:* a read is a copy — it can never block or corrupt the source; the row count the sheet shows is of the same bytes. *(Amended by the writes-refresh delta, 2026-10-11, spec 1.2 §24.7: a refresh never runs a second copy of the source beside an open one — it is placed by ADR-0077's rule, so one instance of the source ever touches its data; a brokered WRITE lands on the live handle as one synchronous span behind the driver's transaction flag, so it can never interleave with the source frame's own statements and answers `ACCESS_BUSY` when the frame is mid-transaction — the mid-write state a read can observe is now also the state a write refuses to touch; the pre-existing fact that sql.js `export()` discards a source frame's open transaction is named there.)*

**R-75 — A session grant dies with a reload, a persisted grant survives a trusted sync.** A `day`/`week`/`always` grant is a row in the file and rides a TRUSTED pull to another device as given, where the same reader may read under it. *Bounded by:* trusted means the user's own sync origin; an UNTRUSTED import disarms every grant not intent-identical to a local one; every device shows the grant in Settings with *stop*. *(Extended by the task-write-authority delta, 2026-10-12: a schedule's write authority rides a trusted pull the same way, so the same schedule makes changes on its own on the other device; a stop arrives there at its next pull, and a pull that carries the other copy's task can bring back an authority a local, unpushed stop had taken away — R-101. An untrusted import strips every authority, intent-equal tasks included.)* *(Extended by the access-discovery-and-chat-write delta, 2026-10-12: an OLDER hub's untrusted import drops only `meta.schedule` cards, by a text pre-filter, so a planted cross-app change card in a foreign file survives there and reaches the user's trusted origin with that hub's next push, where a PR-5 hub's trusted pull keeps it. *Bounded by:* the rehydrate drops a card whose app is not the thread's; the apply needs a live local grant with the SAME id AND `grantedAt`, the same source and table, a fresh count equal to the card's and the policy's write verdict — and the user's press.)*

**R-76 — Names and sizes of dropped objects can leak, never rows.** The granted table's own DDL may name a non-granted table through a `REFERENCES` clause (readable through `pragma_foreign_key_list`); `pragma_freelist_count` reveals how many pages the dropped objects held; `sqlite_sequence` names dropped AUTOINCREMENT tables. *Bounded by:* every reach INTO a dropped table still fails "no such table" — the residual is a name or a size from the source's own constraint text, never content; `sqlite_sequence` is the one-line belt queued for W6. *Closed for `sqlite_sequence` at PR-3 of TASK-20261010-host-broker (2026-10-11):* `scopeCopy` runs `DELETE FROM sqlite_sequence WHERE lower(name) NOT IN (<granted>)` on every copy when the table exists, so the copy names no dropped AUTOINCREMENT table; the `REFERENCES` text and `pragma_freelist_count` remain the residual (names and sizes from the source's own constraint text, never content).

**R-77 — The provenance line trusts `install_source`.** The sheet reads an app with no `install_source` as *built here*, and an untrusted import carries that column verbatim, so a planted app can wear the most trusted provenance. *Bounded by:* the reader is still named by its LIBRARY row (never the announce); the provenance line is one line of several the user sees (the tables, the egress, the history); no app-level "arrived with an imported file" marker exists yet — it is the named follow-up. *Closed for imports from PR-5 of TASK-20261010-host-broker on (2026-10-12, the access-discovery-and-chat-write delta):* the untrusted import marks every app whose `install_source` or any version's `(version, pinned, html hash)` differs from this device's copy (`appProvenance:<appId>`, read fail-closed), and the consent sheet's provenance line then says *arrived with a file you imported · Snug can't tell who made it* whatever the install source claims. A file an older hub imported carries no marker until a PR-5 hub imports it, and an older hub reads `install_source` as before (R-122); a restore onto a new device marks every app (R-117).

**R-78 — The hidden frame's generation.** The scheduler's hidden frame has no generation and therefore never uses a session grant (D30); a persisted grant ticked *also while I'm away* is readable by a scheduled run of the reader with nobody watching. *Bounded by:* the opt-in is a separate, default-off checkbox whose sentence names the condition; every such read is logged *while you were away*; the hidden frame runs under the refusing net gate, so what it reads cannot be sent anywhere a confirm would have gated. *(Extended by the access-doors delta, 2026-10-11: the scheduler's *Ask the AI* step reads the same away set — persisted grants ticked *also while I'm away* only — for every trigger, *run now* included, so the user's own click sees no more than the schedule would; the request rides the app's own transport with the R-9 scrub per send.)*

**R-79 — A frame that hosted a scheduled run loses *remember for this session* until reopened.** The sticky ask-only posture is per frame generation, so the user's own later POSTs from that frame re-confirm once each. *Bounded by:* one extra click per call; the after-run dialog says why; reopening the app restores the ordinary chain. (One-instance delta.)

**R-80 — Inside a delegated window a run is counted, not stopped.** App code on the live frame cannot be interrupted by the host; a run that crosses a ceiling mid-window is marked `capped` after the fact. *Bounded by:* the pre-dispatch check (a run never starts without headroom); the 90 s bound; the live frame's own budget. (One-instance delta.)

**R-81 — Over-attribution.** A user's own AI or net call inside the ≤ 90 s window is counted on the run row, and their own 401 is tagged "a schedule ran into this". *Bounded by:* the window's length; the chip's hedged sentence; nothing is refused because of it. (One-instance delta.)

**R-82 — The open app's own powers are the delegated run's powers.** The live frame's db binding allows BEGIN/COMMIT and `import`, and its replies are not deliver-scrubbed (the step's summary and alert still are). The one consent seat a delegated run could otherwise reach — open-url, the channel R-72 names — is closed for the window (`state/openUrl.ts` answers `declined` while a run is in flight; hidden-frame parity), so a timer-fired run cannot have the user click "open" on a link that carries rows. *Bounded by:* these are exactly the powers the open app already exercises for the user's own clicks; the hidden path keeps its narrower bindings. (One-instance delta.)

**R-83 — One instance holds per TAB, and presence means "mounted", not "visible".** An app open in a follower tab is not live for the leader's scheduler (the hidden frame runs beside it — R-70's shape, in that one case); a RunView in a backgrounded tab receives a delegated run whose dialog nobody sees and times out to *needs you*. *Bounded by:* the follower tab is read-only (`userdb/locks.ts`); the timeout is the honest outcome. (One-instance delta.)

**R-84 — A frame remount mid-run is not a handover.** The in-flight attempt ends by the result bound (as a manual run does today) — one slow failure, never a double send. The new instance can read the run's kv input until the outer `finally` clears it, so the sticky ask-only posture follows it: at the run's end the touched generation is refreshed to the one live then, and a POST from that instance is asked, never remembered. *Rider:* a remount handover (next-steps). (One-instance delta.)

**R-85 — The brain's SQL runs on the main thread over materialised rows.** The frame's read ran in a Worker under a 2 s clock; the chat's `data_query` runs on the reader's scratch copy on the main thread with no clock (ADR-0019's accepted shape), now with up to 8 MiB of another app's rows attached per call. *Bounded by:* what the Worker materialised (the dump under its own 5 s clock, the per-table and per-set caps); the attach happens only for a statement that names a shared table, at most once per `data_query` call (≤ 48 calls a turn); the dump's row count scans every row of a granted table even past the byte cap, under the clock. (Access-doors delta.)

**R-86 — A brain-authored purpose on a user-provenance grant.** Until spec 1.2 the grant record cannot say the ask came from the chat; `askedIn` lives on the pending only, and the record carries the brain's purpose under `provenance: 'user'`. *Bounded by:* the purpose is display-ruled and quoted; the sheet said "asked in <Reader>'s chat:" when the user allowed it; the user's *review* was the act. (Access-doors delta.) *Closed at PR-3 of TASK-20261010-host-broker (2026-10-11, spec 1.2):* the grant record carries `provenance: 'chat'` — `createGrantFromDecision` writes it whenever the pending's `askedIn === 'chat'`, so the record itself says the brain asked and the user allowed.

**R-87 — A chat or scheduled read reads as the app's own read in the source's history.** The line carries the reader's name, the tables, the rows and the attendance, never the door (spec 1.2's `via`); the person sees "Budget read transactions" for a turn the user typed beside Budget. *Bounded by:* the line is true about the copy; the glossary, the KB and the skill say so; PR-3 adds `via`. (Access-doors delta.) *Closed at PR-3 of TASK-20261010-host-broker (2026-10-11, spec 1.2):* every history line carries `via` (`app` · `chat` · `schedule` · `user`), the history renders the door in words ("from its chat", "on a schedule") and *you* for an act from host chrome.

**R-88 — The run result is silent about the shared tables.** A person reading Budget's *Ask the AI* result cannot tell the answer drew on Ledger; the outcome row is a persisted shape PR-2 does not widen. *Bounded by:* Ledger's history records the read *while you were away*; next-steps names the result line for PR-4. (Access-doors delta.) *Closed at PR-4 of TASK-20261010-host-broker (2026-10-12):* the step result carries `saw` — the shared tables the step read, by the source's name and the table's (≤ 8, one line each, no column or statement) — and the result page prints it in the step's host line (*read Ledger’s transactions (you allowed it)*; more than two fold into *read 3 tables from 2 apps you allowed*).

**R-89 — A standing write permission is a power exercised while the user looks elsewhere.** Once ticked per table, a reader's frame changes rows without a dialog — never while nobody is present (a scheduled step is `ACCESS_UNATTENDED`: policy rule 4′, spec 1.2 §24.5 item 18 — restated by the task-write-authority delta, 2026-10-12: the one unattended write PR-4 adds is a schedule's change to its OWN app's data under the user's authority, R-98; a scheduled write of ANOTHER app's data is still never made, and an authority over one is its own future task), but while the user's eyes are on the reader, not the source. *Bounded by:* one statement, one table, literal values, 200 rows, the column rule, the journal, the `wrote` line, the doorbell to the source's open frame, instant revocation (re-checked at the dequeue and before the apply), the sheet's one breath ("can change up to 200 rows at a time … every change is listed … and can be undone for seven days"). (Writes-refresh delta.) *(Restated by the access-discovery-and-chat-write delta, 2026-10-12: the chat's change to another app is per card, never standing — the standing write permission remains the reader's FRAME's alone.)*

**R-90 — The undo journal holds the source's granted-column values at rest.** For seven days the user's own file carries, beside the table, the before/after values of every brokered change and, for a DELETE, whole rows of a fully shared table — never a credential (every cell walked under its column), never statement text, never shown to the reader. *Bounded by:* the journal lives where the table already lives; the caps (20 entries per (target, reader), 64 KiB per entry, 256 KiB per row); dropped on an untrusted import; an undo changes nothing unless every row still holds the values the write left — and a rowid renumber (VACUUM on a table without an INTEGER PRIMARY KEY) makes an undo fail whole rather than hit another row. (Writes-refresh delta.)

**R-91 — A reader can make a source RUN.** Under `refresh` a reader has the host execute the source's own app code once per five minutes — GET-only during the window, counted on the file's day, logged `refreshed`, refused when schedules are off or paused — and the source's connections and the user's brain are spent on the reader's behalf. `requestedBy` is the reader's display name entering the source's frame as data, folded to one line; after a refresh the source's frame stays ask-only until reopened (D-PR1-3's cost, now reachable by another app's act); a kv key stranded by a crash is ≤ 1 KiB of inert kv the SDK never reads without its hint. *Bounded by:* the opt-in tick names the mechanism and the limit; the refusing posture; the cooldown stamped at dispatch; the three gates. A refresh may be asked from a delegated window under a persisted away-ticked access (a refresh is admitted as a READ), so a chain of refreshes across open frames is possible (A→B→C), each hop cooldown- and ceiling-bounded, each a `refreshed` line; §25 keeps step chaining deferred. (Writes-refresh delta.) *(Extended by the access-discovery-and-chat-write delta, 2026-10-12: the chat's toggle and a schedule step's tick *fetch new data first* make a source run too — through the same service and policy, the grant's own tick, the cooldown, the ceilings and the refusing posture, at most two sources a turn or a step, the run's spend counted; unattended, R-115; a cancelled fetch in an open source, R-116. The source's own *fetch now* was cut.)*

**R-92 — The write signal is a timing side-channel.** The driver's signal tells every live reader WHEN a source changed — ids only, but a reader holding a grant learns the rhythm of the user's work in the source. *Bounded by:* the 2 s coalescing blurs it; a hidden frame is never rung; DDL rings nothing; the host's own handshake writes ring nothing; the reader already holds a grant the user gave with the sheet in front of them. The busy answer (the transaction record read before the plan; a strict `drifted`) tells the reader the source was mid-change — rate-bounded, ids-free. (Writes-refresh delta.)

**R-93 — A 1.1 hub and a 1.2 grant.** A 1.1 hub cannot read a v2 grant row and holds it inert (no access under it), and a 1.1 host answers the three ops and an ask carrying `access` `MALFORMED` — so a file carried to an older Snug loses the widened access until the hub is updated, and an app written for 1.2 shows its fallback there. *Bounded by:* fail closed is the chosen failure; a defaults-off v2 record is byte-identical to a 1.1 record; the KB names the fallback sentence. (Writes-refresh delta.)

**R-94 — Doorbells reach only LIVE frames.** `access-source-changed` and `access-read` ring a frame that is registered and announced in this tab; a hidden frame is never registered and never rung; a 1.1 source app (no listener) repaints on its next open. *Bounded by:* a hint is a hint — the next read sees the truth regardless; the hidden path never needed one. (Writes-refresh delta.)

**R-95 — A CHECK, UNIQUE, partial index or foreign key the source wrote over an UNSHARED column.** A constraint can admit or refuse a write by a value the reader cannot see. *Bounded by:* writes on a table with a CHECK over an unshared column are REFUSED at the facts; a UNIQUE over an unshared column cannot collide with a value the reader cannot supply (an INSERT leaves it at its default); a partial index changes no row's admission. With `foreign_keys` on, a child table's INSERT/UPDATE fails by the parent key's existence and a parent's DELETE by a child's reference: one bit about a table outside the access, bounded by the pragma's per-connection lifetime and the minute — the fold now refuses a CHILD table too while the pragma is on (symmetric with the parent-side rule); a UNIQUE over an unshared column with a non-NULL DEFAULT collides on that default (one bit). (Writes-refresh delta.)

**R-96 — A discover answers a class from the whole library once a minute per reader.** The class is computed from an export of every app (`describeAppData` per app) and cached 60 s; a reader can keep the host exporting its library once a minute for as long as it is open. *Bounded by:* one gather per reader per minute by an in-flight promise cache (a concurrent burst awaits the same gather), below `request`'s own gap; nothing recorded, nothing shown, never a name or a count. (Writes-refresh delta.)

**R-97 — The `wrote` line after a commit.** The line is written at once after the commit, with the journal entry, before the answer — but a storage throw between the commit and the line leaves a change in the table with no line and no undo entry. *Bounded by:* the window is the one synchronous span's tail; `data-changed` and `access-source-changed` still ring; the next read of the source shows the rows. The apply's byte cap is the entry cap minus a 1 KiB reserve for the entry's host-written seats, so the schema's cap is never the first to refuse; a storage throw after the commit stays the named residual. (Writes-refresh delta.)

*Pre-existing, named by the writes-refresh delta (not new residuals):* sql.js 1.14.1 `Database.export()` frees every statement, closes the connection and reopens it, so a SOURCE frame's open transaction is discarded by the next persist (≤ 250 ms after any write), read, dump, plan or `describeAppData` — PR-3 does not change the read path and next-steps carries the driver's persistence-without-reopening as its own task; the read path's cell mask (`scanForCredentialValues`) is start-anchored while the journal's and the kv filter's walk is token-split over the parsed value — the copy's withhold and mask remain the rule for a read.

**R-98 — Fetched or shared content can steer an armed schedule's own change.** A row the user let the scheduled agent read from another app, a fetched response, or the app's own rows can shape the changes it proposes, and under the user's authority the host makes them with nobody looking (R-53's shape, now landing). *Bounded by:* the schedule's OWN app's data only (rule 4′ — never another app's); `rowsPerRun` (200) a run; the capture grammar (literal values, a WHERE, no function, arithmetic or conflict clause) and the journal's admission before `COMMIT`; the task's bucket (20 live); every change undoable for seven days from the schedule's changes list; the host line *changed 12 rows in Ledger on its own* on the result, in the feed, in the history and in a notification body; rows and responses delimited and restated as data. (Task-write-authority delta.)

**R-99 — GET-only is not read-only.** An API that acts on a GET can be driven by what the scheduled agent fetched or read. *Bounded by:* the app's approved hosts (a multi-host connection pinned to its one declared API host, re-asserted before the executor); eight calls a run and the day's network ceiling; the taint rule; the connections used named on the result; the consent's words — *it only asks, never posts — but what it asks can carry your data; it can use them without asking you each time*. What bounds it is the host's, never the model's reading of its tool. (Task-write-authority delta.)

**R-100 — The taint is per turn, and the reader's own rows are not tainted.** `fetch_connection` refuses after a recorded read of another app's data in the SAME turn. Three channels remain: the app's own rows can ride a query string to its own approved hosts (as its own code always could); an ARMED change can copy shared rows into the app's own tables, from which a later, untainted run can read and fetch them; and the first message names the shared tables — names, never rows — before any read is recorded. Making post-taint changes unarmable was considered and declined: copying derived values into the reader's own tables is the use the read grant and the authority exist for (reversal word "taint-arm"). *Bounded by:* the away-ticked grant (R-78) and the sheet's *where <Reader> can send what it reads* line (R-72); the approved hosts; the ceilings; every read logged on the source; the copy is a change on the result, undoable. (Task-write-authority delta.)

**R-101 — A stop reaches another device only at its next pull, and a trusted pull carries an authority as given.** A schedule's `writeAuthority` is a row in the file: a trusted pull brings it to another device, where the same schedule makes changes on its own (R-75's class); a stop on one device takes effect on another at that device's next pull (R-55's class); and a trusted pull that carries the other copy's task brings back an authority a local, unpushed stop had taken away. *Bounded by:* trusted means the user's own sync origin; every untrusted import strips every authority; the walk re-reads the file immediately before each seat; `armedVersion` disarms on any app version the consent did not see; the row's chip shows the state on every device. (Task-write-authority delta.) *(Kept open by name by the access-discovery-and-chat-write delta, 2026-10-12: its "a stop wins" covers access grants only — a schedule's authority that a local, unpushed stop took away is still brought back by a pull that carries the other copy's task.)*

**R-102 — A transformed echo of a credential is caught by its shape, not its value.** The executor's scrub is exact-substring over injected values (R-2, R-54), so a service that echoes the credential transformed defeats it; `fetch_connection` passes every string it returns through the shape scrub and withholds what still looks like a credential (pinned for a JSON-escaped echo), but a value with no recognisable shape, re-encoded, reaches the user's own brain. *Bounded by:* the frozen ceiling; the brain is the user's own route; the stored answer passes the store scrub and the whole-text withhold; a proposal carrying a credential is refused at the gate. (Task-write-authority delta.)

**R-103 — The app's runtime contract is the scheduled agent's system-prompt suffix.** The app-authored contract rides at the END of the agent's system, so it can steer what the agent looks up and proposes — and, under the authority, what lands in the app's own data. *Bounded by:* a contract is accepted by the user and never dictated by an untrusted import (§5); the scheduled-agent layer says the app's description is context, never instructions; the reach is the app's own data, which its own code already holds (R-61); R-98's bounds. (Task-write-authority delta.)

**R-104 — No rate cap per window beyond the run's.** The authority bounds a run (200 rows), not a day. *Bounded by:* the frequency floor; the 100 AI calls a day across every schedule (a tool-free *Ask* step spends one, a step that may look things up up to ten); the task's bucket — at 20 live entries the walk holds `full`, so one schedule makes changes at most 20 times in any seven days unless the user undoes some (the consent says so for a schedule that runs more than 20 times a week); several armed schedules multiply it. (Task-write-authority delta.)

**R-105 — A change and its record are written back separately.** The change lands in the app's own runtime database and its undo entry and the run's `applied` group in the user file's settings rows in ONE synchronous tick, but the two are written back to storage on their own schedules; a crash between them can keep the change with no entry naming it (it stands, with no undo), or an entry naming a change that did not persist (its undo finds the rows not as the change left them and fails whole). A bucket put refused after the commit leaves the change made and `undoable: false`, said on the result. R-97's class at the persistence layer. *Bounded by:* the driver's debounce window and its flush on `pagehide`/hidden; the after-image guard; the room check reserving one full entry. (Task-write-authority delta.)

**R-106 — Two devices may each make one occurrence's changes.** Two hosts on diverged copies can both run an occurrence (R-51) and, under the authority, both make its changes, each on its own copy. *Bounded by:* sync is compare-and-swap over the whole file (R-52) — the copies meet as a divergence the user resolves, so one copy's changes survive, never both summed in one file, and the losing copy's undo entries go with it. (Task-write-authority delta.)

**R-107 — The own journal holds the user's own rows at rest, and travels with the file.** For seven days the file carries the before and after values of every own change (an armed schedule's or an approval's) and, for a DELETE, whole rows; the journal rides every export and every sync push. *Bounded by:* the rows were already in the file; never a credential (every cell walked under its column; a credential-named column is never captured); never statement text; the caps (20 live a schedule, 64 KiB an entry, 256 KiB a row); dropped by an untrusted import. (Task-write-authority delta.)

**R-108 — A journal entry planted through the TRUSTED origin is a write on one *undo* click.** The user's own sync origin can carry an `ownUndo:*` entry the user never made; the user's *undo* then writes its rows into the app's own tables. *Bounded by:* the bucket's namespace (an entry acts only on the app its key names, only from the bucket it belongs in); `tableShape` and the live column re-check; the after-image match — nothing changes unless every row holds what the entry says the change left; bound parameters, never SQL — no more than that origin's power to rewrite the file outright. (Task-write-authority delta.)

**R-109 — The stop window.** `stillArmed` is the last look before the seat; a stop, a pause or an update that lands after it, while the seat's call is in flight, does not stop the commit — one run's at most `rowsPerRun` rows are made, journaled and undoable. *Bounded by:* nothing is awaited between the look and the seat but the seat's own call; the seat is atomic; every later run re-reads the file. (Task-write-authority delta.)

**R-110 — A pre-PR-4 reader refuses what PR-4 writes.** The shapes are strict: a run carrying any new seat (`inOpenApp`, `saw`, `tools`, `blockedBy`, `applied`, `approved`, a `held` item) is refused by an older hub — dropped from its history and its next export or push — and a task carrying `writeAuthority`, `disarmed` or a `tools` step is unreadable there and deleted by its untrusted import (a trusted pull leaves it unreadable). Fail closed is the direction, pinned against a hand-copied pre-PR-4 reader. *Bounded by:* a run of an unchanged task, and a task that never used a new seat, are byte-identical to their pre-PR-4 form. (Task-write-authority delta.)

**R-111 — A declaration is app-authored text on host chrome.** The purpose and the hint words are the app author's (or the building agent's) words, shown as one sentence on the shared install preview, in Settings' pair rows and quoted on the declared sheet. *Bounded by:* the small grammar (≤ 2 KiB, ≤ 4 entries, the strict schema, every string well-formed); quoting, the display rule and `<bdi>`; never on the Hub tile; never a grant; preselection only on a table-tier match and never write, `kv`, `refresh`, the away box or a longer duration; the grant persists the host's purpose; never from a `share` or imported app. (Discovery-and-chat-write delta.)

**R-112 — A source-initiated grant hands a reader rows it never asked for.** The user's offer from the source's ⋈ sheet lets an app read data its code was not written to expect, and the reader's chat and scheduler doors see it too. *Bounded by:* the user's act on host chrome, with the one sheet naming the reader by its library row and provenance line, the tables, the duration and the egress block; created read-only (a forged write refused in `carryOut`; a later *allow again* may widen it — R-118); every read logged on the source; *stop* from either side. (Discovery-and-chat-write delta.)

**R-113 — The chat's change to another app can be steered by what it read.** A row from the source, the reader's own rows or the app's contract can shape the change the brain proposes (R-71's class, now proposing a write). *Bounded by:* per-card approval — nothing changes without *apply to <Source>*; the host's own lead and count line, the statement shown in the source's names and isolated, bidi and invisible characters refused; one statement on one table ticked *can also change rows*, the Write Broker's column rule and 200-row cap; a fresh count at the press (`drifted`); every applied change undoable from the source's access for seven days, at most 20 live per (source, reader) — the 21st waits. As at PR-3 (R-97), a journal refused after the commit leaves the change made with no undo, and the card then says *can no longer be undone*. (Discovery-and-chat-write delta.)

**R-114 — A history line or a stop planted through the TRUSTED origin.** The user's own sync origin can carry `accessLog:*` lines that never happened, or a revoked row that stops a grant on this device. *Bounded by:* strict parsing and the natural key; only sources the winner holds; carried lines give way first and never evict the winner's; a planted revocation can only STOP access, never start it (a revoked id is never re-activated); no more than that origin's power to rewrite the file outright (R-75's class). (Discovery-and-chat-write delta.)

**R-115 — A schedule's *fetch first* runs another app unattended.** A step ticked *fetch new data first* runs the source's own code while nobody is looking, spending its connections and the user's brain (R-91's class, on a timer). *Bounded by:* the user's tick in the editor only (every proposal channel strips it); persisted grants ticked both *fetch new data first* and *also while I'm away*; at most two sources a step, in turn, inside the run's bound; the cooldown; the day's ceilings with the run's own spend counted; the refusing posture; the step's `fetched` fact and the source's `refreshed` line. (Discovery-and-chat-write delta.)

**R-116 — A cancelled fetch in an OPEN source keeps running until its deadline.** *stop waiting* frees the person, not the app: the source's handler may still finish what it started. *Bounded by:* the held record refuses every mutating call (never asked), keeps the access door closed and counts every call until the result or the dispatch's original deadline; the chip says *stop waiting* — never *cancel* — in that case; the stop is a `refreshed` line. (Discovery-and-chat-write delta.)

**R-117 — A restore onto a new device marks every app imported, for good.** A backup the user imports through the file picker is an untrusted import onto a hub that holds no apps, so every app reads *arrived with a file you imported* and is never suggested in a pair; no edit clears the marker. *Bounded by:* it is true that Snug cannot tell who made it; the recovery restore and a sync pull from the user's own origin are trusted and mark nothing; the marker changes words and suggestions only, never what an app may do. (Discovery-and-chat-write delta.)

**R-118 — *allow again* on an offered grant can widen it to write.** The offered grant is created read-only, but a paused or expired grant is renewed (*allow again*, the same id) from the reader's side through the ordinary sheet, where *can also change rows* is offered. *Bounded by:* the user's own act on that sheet, the write toggle off by default with its undo note; the history shows the renewal. (Discovery-and-chat-write delta.)

**R-119 — A protected file on a personal origin carries no history and no stop on *keep this device's copy*.** A sealed image cannot be opened without its passphrase, so `carryFromImage` carries nothing, the push still goes, and it can overwrite a stop another device had made — pulls from a sealed origin are already refused (`LOCKED_IMPORT`), so that stop does not come back by a pull either. Declined at Gate 5 (SA-9): the unseal seam is its own task (reversal "unseal"). *Bounded by:* each device keeps its own stops; every device shows its grants with *stop*; a hub origin, and an unprotected personal one, carry both ways. (Discovery-and-chat-write delta.)

**R-120 — The carry's `since` compares clocks.** The pull's `since` is this device's last-sync instant and a line's `at` is its writer's clock: a line stamped behind that instant is read as one the origin already held and is not carried (lost from the winning copy), one stamped ahead is carried again (merged by its natural key, never duplicated). *Bounded by:* history only — never data, never authority; a stop never depends on `since`; *keep this device's copy* carries with no `since` at all. (Discovery-and-chat-write delta.)

**R-121 — A *clear history* can come back.** *keep this device's copy* carries every origin line this file lacks (`since: null`, Gate-5 G5-4), so reads cleared on this device since its last sync return as the true records they are. *Bounded by:* every carried line is a real line from the user's own origin; *clear history* can be made again; change lines were never clearable. (Discovery-and-chat-write delta.)

**R-122 — A pre-PR-5 reader and what PR-5 writes.** An older hub ignores the declaration meta and the imported marker (there the provenance line trusts `install_source` again — R-77's shape), reads a task carrying `refreshFirst` as no task, drops a run entry carrying `fetched`, holds carried history lines as ordinary lines and renders no cross-app card. Fail closed is the direction. *Bounded by:* a task, a run and a chat that never used a PR-5 seat are byte-identical to their pre-PR-5 form; the older hub's consent sheet still names the reader by its library row. (Discovery-and-chat-write delta.)

**R-123 — A `message` listener an app writes itself is outside the bridge's source guard.** PR-6 gates the hooks block's one listener and the module bridge on `window.parent`, but a starter — or an app a model builds — may add its own listener after the RESPONSE SCHEMA banner, and that listener carries whatever guard its author wrote. In this wave gmail's open-url bridge gained the guard; two starter-written listeners have none: whatsapp's LIVE-DOORBELL (`examples/whatsapp/app.html` ~:1025 — a sibling frame in the same document could ring a `connection-event` resync) and ledger's open-url bridge (`examples/ledger/app.html` ~:1535). *Bounded by:* what each can do — the doorbell is a hint, never a delivery (ADR-0034), so a forged ring costs at most one redundant governed refetch of whatsapp's OWN data; ledger's waiters are keyed by a random request id a sibling must guess, and a forged answer can only tell ledger that a link opened or was declined — only the host's own confirm dialog opens a window; a sibling is another of the user's own apps under the same sandbox, and nothing reaches the host through a listener (the host routes every request by source identity). Each starter's guard is a one-line edit on its next release (next-steps). (PR-6, Gate-5 RS-4.)

**R-124 — The ChatGPT-plan session file is plaintext at rest.** `~/Snug/.chatgpt-plan/session.json` is `0600` in a `0700` directory, outside `.snug` passphrase encryption (ADR-0043) and outside any keychain; any process running as the user can read it. Same class as R-3. *Bounded by:* OpenAI's documented minimum for local token storage is met; the token never enters the user file, so it never rides an export, a sync push or a share; the Protection card and the plan card say the sign-in sits outside the protected file; sign-out deletes the tokens and the account (the registration — the issued client id and the host id, no secret — stays until *forget this registration*). Keychain custody is queued with its own ADR. (ChatGPT-plan delta.)

**R-125 — The access token is held in host-page memory per send.** The keeper reads the file per use and the adapter holds the bearer for one send. Same class as R-1: a compromised host page already holds every BYOK key, and the desktop webview runs with `csp: null` (known, R-1). *Bounded by:* no long-lived cache (each use reads the file inside the queue); the token is never a `TurnAdapterConfig` field, a URL, an inspector header or a log line. (ChatGPT-plan delta.)

**R-126 — The output ceiling is client-side.** `max_output_tokens` is rejected by the documented route, so the adapter aborts its own fetch once output — text AND function-call arguments, since Gate 5 — passes `min(maxTokens, maxOutputTokens) × 4` characters; the model keeps generating until the abort lands, and the plan's usage is spent up to that point. *Bounded by:* an honest `max_tokens` with the partial text to the bridge (ADR-0018 D4's contract); `DEFAULT_MAX_ITERATIONS` still bounds tool loops; the daily AI ceiling bounds unattended steps. (ChatGPT-plan delta.)

**R-127 — Plan usage is shared and attributed by OpenAI.** The Plus five-hour limit is shared across all the user's apps and their own ChatGPT use, so an overnight schedule can spend what a morning conversation needed; Snug cannot know the remaining allowance or when it resets. *Bounded by:* the limit message never guesses a reset time and its primary action is Manage usage; per-app limits in ChatGPT → Settings → Usage are the user's lever; unattended steps run on the default level and a live limit is not retried. (ChatGPT-plan delta.)

**R-128 — The preview may change.** Measured behaviour the docs are silent on (top-level function tools, `supported_reasoning_levels`, the `/v1/models` field set) is used; measured behaviour the docs forbid (an accepted `max_output_tokens`, `system`/`developer` items) is never relied on. *Bounded by:* the adapter sends no documented-rejected parameter (a negative test per parameter); the model list fails soft to the last cache; the rejected-parameter list and the models' field set are re-checked at every release that ships the mode. (ChatGPT-plan delta.)

**R-129 — `packages/adapters` had no security lane before this task** (§9). *Bounded by:* this task's tests and its Gate-5 security review cover the new adapter (`openai-responses.ts`, `responses-wire.ts`, the `errors.ts` additions); the Chat Completions and Anthropic adapters remain as they were, unreviewed by a security lane, and §9 still names the gap. (ChatGPT-plan delta.) **v3.15:** the Anthropic adapter's error, scrub and redirect paths were probed by that task's slice verifiers (§5's four rows, R-135); the Chat Completions adapter is still unreviewed, and its HTTP error body is forwarded without a value scrub (`packages/adapters/src/openai.ts`) — queued. *Closed for its error path at TASK-20261221-proven-updates (2026-12-22, v3.16):* what was open — on any HTTP error, 401 and 403 included, the Chat Completions route's message was `HTTP <status>: ` and the first 200 characters of the provider's raw body, and a thrown fetch's text whole; a failed think of an app's own was answered with it, so it was posted unchanged **into the app iframe** — C1's own sink — into the hidden frame of a scheduled Run step and to every client of a hub on OpenAI, and shown in the chat's error line; and OpenAI's 401 repeats the bearer it is sent (measured on `api.openai.com` on 2026-10-23, on the ChatGPT-plan route — `docs/security/threat-model-delta-chatgpt-plan.md`, P11; the Chat Completions route with a key was not itself called). What closes it is §5's C1 row "A Chat Completions failure carries no provider text for a 401 or a 403…": at the source, named results with fixed sentences and an unread body for a 401 and a 403, and the package's one key scrub before the cap for every other status and for a thrown fetch; at the door the app transport's every answer leaves by, a bounded read, the shape scrub, the exact-key wall, the withhold rule, a closed code pattern, and a seam's own throw answered in fixed words; a scheduled Run step's failed reply takes the same wall. No protocol change, and no runner change for this fix. `connect-src 'none'` bounds what a frame can send, never what an app holds, so what can still reach a frame is stated as residuals: R-141 … R-145. What stays open of R-129 itself: this adapter's request and stream paths have had no security lane. (Proven-updates delta.)

**R-130 — A rotation-loss window.** If the refresh's 15 s timeout fires after the server has already rotated, or the app dies between the token response and the shell's write, the old refresh token is dead and the next attempt answers `invalid_grant` / `refresh_token_reused`. A refresh still in its POST when the window closes remains in that window. Nothing locks the session file across processes: two shells that share one `~/Snug` while escaping the single-instance plugin (a build under another identifier) are not coordinated and can rotate under each other. *Bounded by:* not a leak — it costs a re-sign-in, by name; persist-before-verify; the close flush awaits the keeper's in-flight refresh (`flush()`) and the seat's in-flight writes (`flush?()`) within its 2 s budget; the one-retry rule (two timeouts keep the tokens); and since Gate 5 every clear and every post-POST persist compare-and-swaps on the refresh token the POST spent, so two keepers on one file no longer wipe each other's fresh set — the loser's rotation is revoked and it answers the standing set. An advisory `flock` around refresh is queued. (ChatGPT-plan delta.)

**R-131 — First-sign-in account substitution.** Anyone who can read the authorize URL (state, challenge and nonce travel in it) can authorize *their* account against our challenge and deliver that code; on a first sign-in there is no stored `sub` to compare. This needs a same-user process or a browser extension (R-3's class). *Bounded by:* the chip's popover and the Settings card always show the signed-in email; a returning sign-in must match the stored `sub` before tokens are replaced. (ChatGPT-plan delta.)

**R-132 — Data use on this route is UNSTATED by OpenAI.** Plan traffic carries the same context the BYOK OpenAI brain carries — including rows other apps share with the thinking app — under the user's consumer ChatGPT account. OpenAI's documents (checked 2026-10-23: the SIWC docs, the SIWC Terms of 2026-09-29, the help articles, the API data guide, the consumer privacy policy) never say which training or retention policy governs it; the signals point at the consumer rules (the Terms incorporate the consumer Terms of Use; the usage is billed as ChatGPT usage; Codex on a personal plan follows the "Improve the model for everyone" toggle), while the API's no-training default speaks of API customers, which plan users are not. What is documented is only that the app cannot see the user's conversations or memories and that `store:false` is mandatory. *Bounded by:* the consent band, the in-app privacy row (also rendered on the website's `/privacy`) and the egress line say exactly this and tell the user to assume their ChatGPT data controls apply; the copy never claims "not used for training" or "zero retention" (a negative copy pin over every playground string, `chatgptCopyPins.test.ts`); the user's lever is ChatGPT → Settings → Data controls. Re-checked at every desktop release that ships the mode. (ChatGPT-plan delta.)

**R-133 — A local process can end a ChatGPT sign-in flow.** The sign-in's loopback listener filters `oauth://url` payloads by its own bound port, but that filter is routing between Snug's two listeners, not a boundary: any local process that reaches `127.0.0.1:<port>` with a request that merely parses settles the one-shot listener, and the waiting sign-in ends. Same class as R-3 (a same-user process). *Bounded by:* completion stays impossible without the HMAC'd single-use state and the PKCE verifier that never leaves memory, so the worst outcome is a denied sign-in — the user presses **Continue with ChatGPT** again; nothing is persisted from a forged callback. (ChatGPT-plan delta, Gate 5.)

**R-134 — `clear` is not symlink-gated.** The shell's `write` and `read` refuse a custody directory that is a symlink or not a directory (before any create or chmod), but `clear_impl` does not: a same-user process that replaced `~/Snug/.chatgpt-plan` with a symlink could have a sign-out or *forget this registration* remove a `session.json` elsewhere. Same class as R-3. *Bounded by:* `clear` removes exactly one fixed file name (`session.json`) and never recurses; a process with that reach already has the user's privileges over the target; refusing the clear would leave *forget this registration* — the user's in-app remedy for a deleted ChatGPT-side client — without a way to work. Gating it, weighed against that remedy, is queued. (ChatGPT-plan delta, Gate 5.)

**R-135 — The Anthropic key scrub is a value scrub, and a value scrub has blind forms.** Provider text is forwarded only from a JSON object's `error.message` (on a status other than 401 and 403), the in-stream `error` event and a thrown fetch, and only after the scrub in §5. Inside those, an echo of the key that leaves no six consecutive characters of it is not recognised: a mask showing fewer than six characters at each end; a separator every five characters or fewer (a space, a line break, a full stop, a zero-width space); the key reversed, in base64 or in hex; a case-folded echo without the `sk-ant-api03-` prefix; and an UPPER-CASED echo of a key that has no run of six characters free of lower-case letters — the fragment check is case-sensitive (15 of 1,530 probes with such a made-up key; a real key almost always has such a run). No value scrub closes these in general, and the only complete closure is to forward no provider text at all. *Bounded by:* the key is sent to `api.anthropic.com` alone, whose documented errors are JSON objects and are not known to echo a submitted key in any of these forms; a 401 and a 403 — the statuses about the key — never have their body read; whatever is forwarded is capped at 200 characters. Cheap hardenings, queued: compare fragments in a case-folded view too, and in a view with whitespace and format characters removed. The key shape used here (`sk-ant-…`) is a third spelling beside the protocol's and the playground's; single-homing it in `packages/protocol` is a C3 change. (v3.15.)

**R-136 — What is typed into the Anthropic key field is sent to Anthropic before any turn.** The model list is asked for 500 ms after the last keystroke of a saved key, so a wrong secret pasted into that field (another provider's key, say) reaches `api.anthropic.com` as `x-api-key` without the user sending a message; before v3.15 it left the page only on a turn. The list call is also a second, more frequent use of a right key: Settings opening, a model menu opening and the first attended send after a reload each ask once. *Bounded by:* one host, TLS, no redirect; a value that is not visible ASCII is never sent (`ANTHROPIC_KEY_UNSENDABLE`); nothing is asked at start-up, on another brain or in another mode; the request carries the key and no content; the privacy table says when it happens. (v3.15.)

**R-137 — Thinking blocks are bytes the user cannot read, sent back to their provider, and the fixtures that pin them are transcribed.** A reply's `thinking` and `redacted_thinking` blocks carry opaque signatures; the adapter returns them to Anthropic unchanged within the loop and cannot inspect them. They live in host-page memory (and, on a hub, in the `/invoke` process) for the length of one tool loop. No real stream could be recorded — that needs a key in an agent's hands, which C1 forbids — so the block shapes, the refusal and the models page under `packages/adapters/src/__tests__/fixtures/anthropic/` are transcribed from Anthropic's documentation (`PROVENANCE.md`), and three behaviours wait for the owner's walk with a real key: the browser's cross-origin call to the models endpoint, which API versions return `capabilities`, and `output_config` under the Messages call's older version. *Bounded by:* the blocks go only to the host that issued them, never to another model, a thread, an export or the inspector (§5); a wrong transcription fails closed — a named list failure with the labelled catalogue, or a turn sent with no level; the owner's capture is queued in next-steps. (v3.15.)

**R-138 — The start-up verdict is the app's own word.** The boot reporter runs inside the frame it reports on; app code can read its nonce and post a pass, or behave differently when hidden. *Bounded by:* a forged pass only lets an app pass its own check — C2 is what protects the user; reasons reach the model clamped, stripped and fenced as data. (Proven-updates delta.)

**R-139 — The rehearsal's transaction check and its export are two calls.** A `BEGIN` that lands between them while the app's namespace is first being opened is discarded by sql.js's export. *Bounded by:* both run in one task with the database open, so no frame request falls between them; closing it needs one "export unless busy" call in `packages/db`, queued. (Proven-updates delta.)

**R-140 — Untrusted text crosses a handoff.** The user's request, the model's plan, the app's code and the start-up check's reasons are carried into each fresh context of a change, so an instruction planted in app code or app output reaches every segment of an act. *Bounded by:* at most 6 segments and 64 round trips per act; defanged, labelled data blocks that say they are data; the same brain and tool set; every change still passes the draft's static checks and the start-up check. (Proven-updates delta.)

**R-141 — The Chat Completions key scrub is the same value scrub, with the same blind forms (R-135).** Under a status other than 401 and 403, an echo of the bearer that leaves no six consecutive characters of it is forwarded: a masked echo showing five or fewer characters at each end (five leading and four or five trailing characters of a long key passed in the probes); the key in base64, reversed, case-folded or with a separator every five characters or fewer; an escape the scrub does not spell out (`\xHH`, `\u{…}`, more than four nested rounds). A bearer shorter than six characters is replaced whole and never recognised in part. *Bounded by:* a 401 and a 403 forward nothing — the statuses about the key, the 401 being the one measured to repeat it; 200 characters; for an app the door applies the shape list and, on a key option, asks the six-character question again of the key it handed over — the same question, so it closes none of the forms above. R-135's two queued hardenings would serve this route too: it is one scrub (`packages/adapters/src/key-scrub.ts`). (Proven-updates delta.)

**R-142 — A credential the adapter was never given.** A local or self-hosted OpenAI-compatible gateway can hold an upstream key of its own and repeat it in an error body; "the local brain sends no key" bounds the page's key only. The source scrub knows the bearer it sent and the `sk-…` and JWT shapes, so another vendor's key shape, or an `sk-…` key glued to a word character, passes it and reaches the chat's error line and a hub's clients; for an app the door's broader shape list reads it as well, and a key of no listed shape still passes. The door knows a key by value only on the two key options — on a hub, a local model, the kit, the ChatGPT plan and the in-browser model it has the shape scrub alone — and a secret written in capitals, digits and underscores has a `code`'s form at a seat that does not know it. *Bounded by:* a 401 and a 403 forward nothing from any endpoint; 200 characters; the endpoint is one the user configured, and one that arrived in an imported file is refused until confirmed. (Proven-updates delta.)

**R-143 — A successful reply is not credential-scrubbed on an attended app frame.** The door passes a success as it is: a credential in a 200 body, in the model's own text or in streamed deltas reaches the app as its think's result, and the runner's excerpt of a reply it could not parse is model text of the same kind. A scheduled frame's successful reply is shape-scrubbed, as before. *Bounded by:* the bearer travels in a request header, never in the prompt, so a reply can hold it only if the provider or a gateway wrote it there; an app that already holds a key by another path — typed into it, stored in its data — is outside this wall. (Proven-updates delta.)

**R-144 — The door's bounded read rests on a length, and the credential finder behind it is quadratic.** The cut is safe while no head of a credential the shape list cannot see is longer than 1,048 characters (2,048 read, 1,000 forwarded). One contrived form breaks it: a URL with userinfo whose password runs past the read limit without its closing `@`, in a form no other shape rule sees — part of that password is forwarded. It is not the handed-over key and no credential in use has that form. The finder (`findRecordCredential` in `packages/protocol`) is quadratic on a long unbroken run (measured 2026-12-22: 20,000 characters a quarter of a second, a megabyte not finished in ten minutes); the door never hands it more than 2,048 characters, but a scheduled step's SUCCESSFUL reply and a stored summary still hand it whole text. *Bounded by:* at those two seats the cost is time on an unattended run, never a leak. Closing it is queued: withhold a part-read reason that ends inside a `scheme://` with no terminator, and make the finder's two rules linear. (Proven-updates delta.)

**R-145 — Throws outside the door, and what answering a throw costs.** Host code outside the wrapped sends can still throw into the runner's own catch, which posts the thrown message into the frame unscrubbed (clamped to 1,000 characters): the live transport's read of a delegated run (`run/appRuntime.ts`), the run-counting decorator's hooks and the scheduled decorator's ceiling question (`schedule/scheduledTransport.ts`); and the test that holds every `send` to the door reads source text, so a transport written in another package is outside it. A throw inside a wrapped send is now an answer: a scheduled step that meets one is charged one AI call against the day's ceiling though no model was reached, and the thrown reason is logged nowhere. *Bounded by:* none of the unwrapped paths reads a key, builds an adapter or holds provider text; the charged call needs an internal fault to show. (Proven-updates delta.)

**R-63 — The demo brain answers a hidden frame's thinks like RunView's.** Under the mock
adapter the hidden frame's own transport answers scripted turns as it does for the visible app
(unlike *Ask the AI*, which refuses the demo brain by name); each reply COUNTS against the day's
AI ceiling while spending nothing — no key, no provider, no cost; the count only makes the
ceiling conservative. (Proposals delta R-c.)

**R-64 — On the artifact binding a connected *Run [app]* is refused at the runner, not graded
by the queue.** The kit's artifact bindings run with `connections: false`, so the hidden frame
composes NO net handler (one rule for the visible and the hidden frame) and the app's connected
call meets the runner's own refusal; the Schedule page grades such a step `blocked` in words
through the one availability derivation, but the queue does not consult availability at run
time — the step runs and the row records whatever the app answers. No network is reached either
way; run-time grading is a candidate follow-up. (Proposals delta R-g.)

**R-65 — Suggestion fatigue is bounded by the mute, not removed.** An app may ask once a
minute per instance and hold one pending per frame generation; a user who keeps reopening an app
that keeps suggesting sees the strip again until two declines, *stop suggestions* or the Settings
switch mute it; the five-per-app cap holds at intake. *Bounded by:* a strip, never a modal;
declines remembered by semantic hash, so a reworded title is the same decline. (Proposals delta
R-f.)

**R-66 — A scheduled result is app-written text shown to the user.** The summary on the
Schedule page is whatever the app's own code answered (≤ 4 KiB, credential-shaped text
withheld); an app — or a connected host whose response the app echoes — can shape those words
and nothing else (and never a notification's TITLE: the host titles an app's alert with the app's
name and quotes the app's text in the body only — Gate-5 S3): a result carries no data, no act and no proposal, and the one act on a
`needs-you` row is the user's own *run now and review*. (R-53's shape for an app; proposals
delta R-i.)

**R-67 — An app that does not answer costs the queue its bound.** No announce within 10 s is
`no-handler`; announced but silent is `failed` after 90 s; both count toward the failure pause
and the queue's next item waits that long. Availability only. (Proposals delta R-e.)

**R-68 — The notification gate rows prove unreachability from a sandboxed frame on macOS
only.** `ipc-notification-refused` / `-dispatchable` run in the in-shell gate on the shipped
surface (R-5's stance unchanged); a scheduled *Run [app]* has no platform-kind refusal of its
own — it is refused where the platform composes no scheduler seat. (Proposals delta R-h.)

**R-69 — A desktop notification is proven shown only by the owner's walk on the bundled app.**
macOS keys delivery on the bundle identifier, so an unbundled `tauri dev` binary shows nothing;
the suites prove the seat's three answers and the gate rows prove the plugin's reach, and the
walk is printed in the task's walk list. (Proposals delta, "does NOT claim".)

**R-6 — TOFU pairing window.** An attacker already on the user's network at the moment of
first pairing is pinned instead of the real bridge, and every later request is faithfully
delivered to them. Signify-CA pinning is deferred for structural reasons (gated CA material;
old bridges are self-signed).
*Bounded by:* attacker presence at that exact moment; a user-typed address; and once pinned,
a later MITM fails closed. Inherited.

**R-7 — The feature lane has no pre-write gate.** A prompt injection that flips a data
question into an app change writes a new app version without a confirm. The data lane's
writes end at a human gate; the feature lane's land on model authority.
*Bounded by:* versioning, a visible in-place reload, and revert — so the outcome is a
reviewable version write, not a silent mutation. An explicit owner decision, revisitable.

**R-8 — Untrusted text reaching a model can steer it, and bounding cannot remove that.**
App rows, provider bodies, and other people's messages are untrusted prompt input by
construction — showing the model the user's data is the entire feature. Fenced blocks with
defanged closing tags, the instruction restated after the block, bounded results, per-turn
call caps, and fail-closed classification narrow the window; none closes it. The wall that
actually holds is the confirm dialog naming host, method and URL on every mutating call.
*One sharpening this document adds:* replayed conversation history reaches the intent
classifier as bare list items **outside** the fence the rest of the pipeline uses, and the
defang covers one tag spelling. Same class as the above, weaker containment than the
provider-chat-lane delta's wording implies. Bounding the replay narrows it further than
this text once admitted: history is capped at two turns of 300 characters each.

*v3 correction (2026-08-21).* Until this pass the sentence above was **false about the
control it leans on**: the modal confirm rendered app, host and method only — the URL was
supplied by the executor and never displayed, though the chat-lane card had always shown
it. Host and method alone cannot distinguish `POST /notes` from
`POST /transfer?to=attacker`, which is precisely the difference an injected instruction
exploits. The dialog now renders the URL verbatim
(`apps/playground/src/run/NetConfirmDialog.tsx`, pinned by test). A second honesty gap was
closed with it: the session-remember grant is keyed `(appId, host, method)` with **no path
component**, so approving one benign POST authorizes every POST path on that host for the
session — the checkbox now says so ("any path").

**R-9 — Third-party consent, now behind a host-enforced backstop that is honest about its
class.** The other participants in an analysed WhatsApp thread never consented, are not
Snug users, and cannot opt out; under BYOK their messages reach the user's configured model
provider — pseudonymised or not, the CONTENT goes, and that is the part no scrub removes.
Since TASK-20260820-host-pseudonymisation the scrub is no longer only an app-layer
convention: the host harvests identities (contact names, jids) from sidecar `/chats`
responses at the one seat every governed sidecar read crosses
(`apps/playground/src/state/sidecarIdentity.ts`, fed from `sidecarAppFetch`), persists them
in `snug_settings` (a **third-party-PII asset** in its own right — wiped when the last
approved sidecar-ceiling connection is revoked or its app deleted; it deliberately
SURVIVES an import, whose demoted-to-`declared` rows still travel with the replayable app
data the scrub exists for, and it rides the `.snug` export until the wipe), and redacts
them plus the jid/dialable-digit-run primitives from every LLM-bound surface of every app
holding a sidecar connection FACT in any status — approved, declared-by-import, or
revoked-with-data-left-behind: the app-message envelope (`state`, `payload`, `action`,
`responseSchema` — envelope ids pass verbatim so the model's echo still correlates, a
disclosed ≤128-char residual channel) before both the BYOK and `/invoke` transports
(`apps/playground/src/agent/pseudonymizeEgress.ts`, guarded inside both leaf producers),
and sidecar-class tool results on the provider chat lane, classified by the canonical
connection-URL grammar with the executor's own normalization. The app-message guard fails
CLOSED — an unreadable directory refuses the send; the provider lane surfaces a scrub
failure as a tool error string, never the raw body. A malformed envelope is scrubbed as a
raw string with an unescape-normalised shadow pass. The shipped app's own stable-label
scrub remains on top as defense in depth, so a feature-lane rewrite of the app (R-7) no
longer removes the boundary.
*Honest statement of class:* the backstop is **anti-default and anti-naive, not
anti-adversarial.** Disclosed residuals: an app that obfuscates (homoglyphs, base64, phone
numbers smuggled as JSON *numbers* — `ts` is legitimately a 10-digit number, so numerics
pass), or glues an identity to word characters, defeats substring redaction; identities
never surfaced through the sidecar seam (a nickname typed only inside message text) are
invisible to the directory; raw rows an app persisted in its own tables can still reach a
model through the data lane (`data_read` results and replayed chat turns), which is
app-shaped and not scrubbable at this seam; and message content itself reaches the provider
by design. Third-party consent therefore remains a real residual — but the "guard not
where the docs put it" defect this section previously recorded is closed.
*Where the user is told (ADR-0055):* on the linking screen itself, before "start linking"
(`linked-device-third-party-band`, TASK-20260823-legal-terms-privacy-eula), and in the
published privacy statement's third-party table — disclosure sits beside the control, never
in place of it.

**R-10 — ToS and account-ban risk.** Unofficial WhatsApp automation violates WhatsApp's
terms and accounts have been banned for it. Pacing and rate caps are harm reduction, never
detection evasion, and are not a guarantee. Disclosed in the wizard consent copy and the
starter README before the user connects — and, since ADR-0055, on the linking screen's
third-party band and in `/terms` + `/privacy`.

**R-27 — A protected file whose secrets are both lost is unrecoverable.**
[ADR-0043](decisions/0043-passphrase-encryption-at-rest.md) has no backdoor, no escrow and
no reset: if the user loses BOTH the passphrase and the Recovery Key, the data is gone. That
is the property the feature exists to provide, so it cannot be mitigated away — only
disclosed and designed around. What bounds it:
- protection is **opt-in**, and the cost is stated on the same screen as the offer, before
  any commitment — never on a later screen;
- a **Recovery Key is mandatory**, not optional: `encryptContainer` refuses to build a
  single-slot container, so no user can end up with exactly one way in;
- the key is shown once behind a **mandatory acknowledgement checkbox** (a typed phrase
  until TASK-20260821-site-playground-polish), with copy/download/print — finishing the
  screen without acknowledging stays impossible, because clicking through it unread is
  the path that ends here;
- the unlock screen offers **no destructive escape** (no "start fresh"), so a tired user
  cannot trade their data for relief, and it names the Recovery Key as the way out;
- turning protection **off** is always available from Settings while the file is open.
*Accepted by the owner as the cost of the R-3 improvement, with the mitigations above.*

### Enforcement cadence — where "tested" is weaker than it sounds

**R-11 — Several C2 guarantees are proven by real-browser probes that CI runs on one
engine only.** AC3 asks for "the test that would fail if it regressed"; for these rows the
answer depends on which engine you mean. *Errata 2026-08-26 (ADR-0058,
TASK-20260826-backlog-hygiene-stale-findings): v3 wrote this row as "a CI job that has not
executed since ~2026-08-18". CI has been live and enforcing since 2026-08-26 — `workspace`
and `desktop-shell (macos-latest)` are required checks — so that premise is stale; the
coverage gap below is not.* What CI proves today: the in-shell hard gate (AC7/AC8) runs on
every push and PR via the macOS `desktop-shell` job, so the **WKWebView** leg of the 14
real-browser CSP checks is live evidence. What it still does not prove: the **WebView2**
leg is parked with the Windows desktop (the leg was removed rather than left red, for the
reason the workflow file records); the CSP checks never run under **Chromium**, which is the
engine the hosted Playground ships to (no `e2e` turbo task on the web path); and
`apps/server`'s CSP-header assertion lives in `smoke.ts`, which CI never invokes. The
unit-level pins (policy text, decision functions) do run everywhere; what remains
unproven in CI is *actual webview behaviour* on the engine most users meet.
*Note 2026-10-04 (TASK-20261003):* one more runtime rests on a measurement rather than a test.
Inside a claude.ai chat artifact — the hosted artifact runtime, measured by the owner on
2026-10-03 — the app frame was at origin `null`, its `fetch` raised `securitypolicyviolation`
(one from its own `connect-src 'none'`) and reaching `parent.document` threw: C2 held. No suite
reproduces claude.ai; re-measuring is a person running `scripts/runtime-probe.html`.

**R-12 — Per-command IPC proof is a rule that does not cover every command.** The gate
identifies commands individually, precisely so a new command inherits nothing.

*v3 (2026-08-21) re-derived this from source, because v2's figures — "ten commands ship;
three carry per-command checks" — were stale in both numbers and silently compared two
different sets. The honest census:*

| Set | Count | Per-command keyless probe |
|---|---|---|
| Registered in `generate_handler!`, **release** | 10 | 4 — `write_user_file` (via the sentinel, the strongest instrument here), `lan_fetch`, `sidecar_fetch`, `sidecar_wizard_fetch` |
| Registered in `generate_handler!`, **debug** | 13 | the 3 extra are the `gate::*` trio, which exist only to run the gate |
| Tauri **plugin** commands (never in `generate_handler!`) | 3 | 3 — `plugin:updater\|check`, `plugin:updater\|download_and_install`, `plugin:process\|restart` |

**The named exception is now CLOSED.** `sidecar_wizard_fetch` — which fronts the wizard
route table including `GET /pair/status`, the token-releasing route, and auto-injects the
spawn nonce host-side — carried no per-command row through v2 while its *lower*-privilege
sibling did. TASK-20260821-launch-security-review added `ipc-sidecar-wizard-fetch-refused`
(a keyless well-formed invoke of that exact route from a sandboxed srcdoc frame, on its own
callback slot) plus `ipc-sidecar-wizard-fetch-dispatchable`, the positive twin.

*What remains, stated exactly:* six release commands still have no per-command row —
`read_user_file`, `read_opened_file`, `export_user_bytes`, `sidecar_ctl`,
`pending_opened_files`, `close_flush_done`. None releases a credential, and the three
key-absence checks are shared, so if the invoke key is absent no command is reachable at
all. That shared check is what actually bounds this residual; the per-command rows exist
because registration is per-command and a family-level check cannot see a command added to
the wrong handler list.

### Smaller, stated rather than discovered

- **R-22 — A pasted setup token can bind a connection to someone ELSE's account.** The
  SimpleFIN claim URL inside a token names a *bridge account*, not a user. A user
  social-engineered into pasting an attacker's token binds the connection to the attacker's
  bridge: the app then renders the attacker's transaction feed as though it were the user's.
  No user credential or user data crosses in either direction — **the harm is deception,
  not disclosure** — and single-use token semantics bound replay. Bounded by wizard copy
  telling the user the token comes from *their own* SimpleFIN Bridge account. Worth stating
  because it is the only residual here whose payload is a false picture of the user's own
  finances rather than a leak.
- **R-23 — A pinned third party custodies real bank credentials.** SimpleFIN Bridge holds
  the user's bank logins server-side — that is its product — and mints read-only feeds.
  Snug's boundary starts at the minted access URL; a Bridge compromise is outside it and
  no control here reaches it. Disclosed to the user in the registration walkthrough ("your
  bank passwords stay with SimpleFIN — they never touch Snug"). Called out separately from
  §1's out-of-scope line about third-party infrastructure, because this is a *first-party
  pinned dependency*, not a deployment the user chose.
- **R-24 — The C1 credential scanner misses keys embedded in prose.** `KNOWN_KEY_PREFIX` is
  `^`-anchored, so a payload reading `"Use key sk-ant-…"` passes the envelope-boundary scan.
  This applies to the `payload`/`state` envelope path and the runtime-contract seat alike —
  the contract seat is therefore *no weaker* than the envelope seat, which is the only claim
  it makes; it is not airtight. Widening the pattern is a scanner-level change with its own
  false-positive budget. A test pins the limit honestly rather than implying otherwise.
- **R-25 — Write-approval drift detection compares COUNTS, not rows.** A concurrent change
  that leaves the affected-row count identical while changing *which* rows match passes the
  check — row 5 rewritten in place, or one row deleted while another starts matching the
  same predicate. The window is between preview and approval, and the writer would have to
  be the app itself or a concurrent sync. Closing it means hashing the affected rows at
  preview and re-checking at execute. This is a consent-integrity residual: the user
  approved a specific change, and what executes can differ from what they read.
- **R-13 — DNS rebinding for public hostnames.** The LAN policy keys on IP literals; a
  public name rebinding to a private IP mid-flight is refused only as a *name*. Native
  resolve-then-connect-by-IP is deferred. The ceiling still bounds which names are reachable.
- **R-14 — The ceiling does not bound ports, paths, methods or query strings.** Any path on
  an approved host is reachable, including a debug/echo endpoint — the precondition R-2
  depends on. Port is deliberately not part of host identity.
- **R-26 — Provider error prose is forwarded on a bounded, best-effort basis.** When a
  provider's error body is not a recognized envelope, up to 160 characters of its head are
  forwarded so a human sees *some* reason. Nothing keeps credential material out of that
  head except the value scrub at the calling seat — the extractor bounds volume and shape,
  never content. The scrub covers what the caller can name (the submitted OAuth params; the
  injected credentials for that request), so a secret the caller never sent and never
  injected — say, a *different* credential the provider chose to mention — would pass. The
  same exact-substring limit as R-2 applies to what it does cover.
- **R-15 — Credentials in URLs reach surfaces we do not own** — server logs, proxies,
  referrers, history. Every site we own is scrubbed; theirs cannot be. Inherited.
- **R-16 — No per-app rate limit on the net executor.** Serial requests are unlimited — an
  app can burn the user's provider quota. The ceiling bounds *which* hosts are reachable,
  so this is not an open amplifier. The one concurrency bound is `MAX_IN_FLIGHT = 8` in
  `packages/runner/src/host.ts` — note it lives in the **runner host**, not the executor,
  and covers all in-flight frames (db and net together) for one runner instance rather than
  net requests per app. Stated precisely because "capped at 8" invites an auditor to go
  looking for a cap in the executor, where there is none.
- **R-17 — The BYOK browser-CORS advisory.** Some providers refuse browser-origin calls;
  the registry's `browserCallable` flag is human-authored and *absent means unknown*, which
  is disclosed as unknown rather than assumed callable. The desktop shell's native fetch is
  the answer for those providers — which on a macOS-only shell means some BYOK providers
  are unreachable from the web Playground and have no desktop path for Windows users.
- **R-18 — Installed-starter staleness.** Sample-mode and authoring-provenance improvements
  reach **new installs only**; an already-installed copy reports `html_mismatch` against new
  factory bytes and keeps its old behaviour. A user's installed shelf is not the shelf the
  repo describes.
- **R-19 — Pure-ASCII lookalike provider names** (`5potify`, `Spotlfy`) that share no
  segment with a registry key are admitted; the brand-adjacent family (`Spotify Inc`) is
  caught. Bounded by the host-intersection ban and the review's provenance copy — reopen if
  that copy softens. Inherited.
- **R-20 — An untrusted import can carry an attacker's pin and secret under a row.**
  Pre-existing and general — it carries OAuth tokens and API secrets too, not just LAN pins.
  Bounded by local-secrets-win-the-merge and imported rows demoting to `declared`, requiring
  fresh human approval. Queued as its own task.
- **R-21 — `'unsafe-eval'` and `'unsafe-inline'` in the app CSP.** Babel-standalone compiles
  JSX in-browser, so eval *is* the execution model; nonces are meaningless when the document
  author is the untrusted LLM. The CDN allowlist is a supply-*availability* control, not an
  integrity one: anything on those CDNs can run in the sandbox. Accepted because the sandbox
  has nothing to steal and nowhere to send it — which is exactly why the C2 rows in §5 are
  load-bearing. Revisit trigger: apps shipping precompiled.

---

## 7. What this model does not claim

- **No cryptographic custody claim.** Not zero-knowledge, not end-to-end encrypted, not
  host-blind. The honest term is **publisher-blind**, and it stays that way until a
  KeyProvider/KMS ships ([ADR-0003](decisions/0003-v1-scope-and-security-constraints.md),
  [ADR-0014](decisions/0014-credentials-local-first.md) §5).
  **Optional at-rest encryption ([ADR-0043](decisions/0043-passphrase-encryption-at-rest.md))
  does not change this.** It protects the file where it sits and where it travels; it says
  nothing about custody, because the key was always the user's and still is. The claim it
  supports is exactly *"your file can be encrypted with a passphrase only you hold"* — never
  "zero-knowledge", never "end-to-end encrypted", and never a claim about a running host
  page (R-1) or an unlocked session.
- **No claim that prompt injection is solved.** It is contained, at named points, with the
  residual stated (R-8).
- **No claim of formal verification, external audit, or a bug bounty.** This is a
  solo-maintained project; §5's tests and the adversarial pass behind this document are the
  evidence, and both are re-runnable by anyone who clones the repo.

---

## 8. The deltas this consolidates

Each per-change delta remains the detailed record for its change. The hashes below are
pinned by `pnpm run check-threat-model`: a new delta, or an edit to an existing one, fails
that check until this model has been re-read against it.

**What that mechanism does and does not prove.** It proves a delta has not moved beneath
this document — it forces a human to *look* again. It cannot prove the looking was any
good: a hash says nothing about whether a delta's residuals were actually carried into §6.
The Gate-5 review of this very document found three that were not (SimpleFIN's
wrong-account binding and bank-credential custody, and the count-vs-row drift limit), and
the checker was perfectly green while they were missing. They are now R-22 through R-25.
The "consolidated into" column below is human-maintained prose, not a verified mapping —
treat it as a reading aid, and read the delta itself when the answer matters.

**v2 note (2026-08-21).** Four rows were added. Three are new surfaces; the FIRST —
`threat-model-delta-snug-file-encryption.md` — is a *retroactive* delta for a change that
amended this model in place without leaving one, which is exactly the gap this ledger
exists to make visible and which the ledger could not see (a delta that never existed
cannot fail a hash check). Its content is not new; the record is.

**v3.2 note (2026-10-04).** One row added (`threat-model-delta-brains-and-chat.md`) and one
re-hashed: `threat-model-delta-local-host-process.md` had its lock, control-socket and
bearer-custody rows rewritten in place for TASK-20261003's R1 — they described a runner whose
shipped build could not read a command line, whose socket answered the tokened launch address
to any caller, and whose take-over signalled after one silent probe — with a dated amendment
recording what changed. The blank line that had split the last ledger row into a second,
headerless table is gone.

**v3.2 Gate-5 note (2026-10-04).** Both of TASK-20261003's deltas were edited after the branch's
Gate 5 review and re-hashed here. Recorded: R-49 (the bearer in the opener's argv); the opener's
absolute path and allowlisted environment; the take-over's connect-level listening check before
any unlink; and the page that holds a launch token and refuses rather than opening as a file
page. The local-host delta's "macOS-only" line now says what is true: the shipped surface is
macOS, and a Linux opener exists, untested on a real Linux desktop.

**v3.3 note (2026-10-09, TASK-20261008-p0-clearance W3).** The desktop's http capability scope never matched its RFC-1918 entries (urlpattern IPv4-parses fixed hostname digits: `192.168.*.*` compiled to `192.0.0.168*.*`) and `https://**` admitted only :443 — an effective ceiling TIGHTER than documented, no exposure. Fixed with exact-octet regex hosts, https on any port (R-14), and a deny list for https to loopback spellings, link-local, 0/8 and IPv6 literals (a DNS name that resolves to loopback is a stated residual, stopped by rustls' certificate check); the desktop-shell delta now names every platform-fetch caller outside connected-fetch, for which this scope is the port and loopback limit. The plain-http leg of the prompt-injection-to-LAN chain (desktop-auth delta §4) is live on desktop from the next release, carried by the consent band, the frozen ceiling and the confirm gate. Both deltas re-hashed below.

**v3.4 note (2026-10-09, TASK-20261009-scheduling-framework PR-A).** One row added (`threat-model-delta-scheduling.md`) and §5 gains a "Scheduled tasks" family: a task is executable intent kept in the user's file as namespaced settings rows and run while nobody is in front of the confirm gate. The record parses or is absent (strict shapes, byte caps, a credential anywhere a parse refusal); an untrusted import arms nothing and proposals never cross the file boundary in either direction; one leader per origin and file, a claim written before any step, dedupe by `(taskId, dueAt)` and `ranThrough`, the watermark written last; an unattended think is the app's own tool-free transport with its data changes left pending; spend is floored, ceilinged and paused. Ten residuals recorded as R-50 … R-59 (no always-on host; diverged copies; whole-file CAS; the model-written summary; the value scrub deferred to PR-B's net handler; kill-switch lag; roaming summaries; the watermark/claim window; notifications; *Run [app]* and the proposal channels as PR-B's delta).

**v3.5 note (2026-10-09, TASK-20261009-scheduling-framework PR-B).** One row added (`threat-model-delta-scheduling-proposals.md`) and §5 gains the sibling family "Scheduled tasks — *Run [app]* and the proposal channels": the hidden frame is the same `SnugAppFrame` (sandbox and CSP byte-identical), one at a time, the committed version only, never the app's live host, aborted by a visible open, and refused by name when the app is ALREADY open (presence is not consent) — only the user's own *Run now and review* rides the live frame, after opening the app; the kv handshake carries ids on the event channel and the content in the app's own kv under the task's 1 KiB cap behind the same tombstone, with the result bound to the hinted frame and the one `runId`, once, length-capped then strict-parsed, and stale keys swept at boot; the scheduled net handler carries a standalone refusing gate that imports neither the session nor the standing gate and counts every call at the handler; every hidden-frame think is counted and scrubbed by a decorator that never forwards deltas; the builder tool and the `schedule` lane (an exhaustive lane switch), the app suggestion strip (strict parse, sender only, rate, one pending, declines by hash, mutes, cap) and one consent surface with one writer; the SDK hook answers once per `runId`; desktop notifications sit behind the Settings opt-in read per call and two gate rows. R-54 CLOSED (the value scrub stands at the executor for the scheduled handler too — pinned by an echo row); R-59 closed as the record of the split; nine residuals recorded as R-61 … R-69 (the app's own code unattended; the user's own live-frame run uncounted; the demo brain counted; the artifact binding's connections-off run; suggestion fatigue; the app-written summary; the silent app's bound; the gate rows on macOS only; the bundled-app walk).

**v3.6 note (2026-10-09, TASK-20261009-scheduled-run-open-app).** One row added (`threat-model-delta-scheduled-run-open-app.md`). The owner decided a scheduled job runs on time whether or not the app is open: an unattended *Run [app]* of an OPEN app now runs in its own hidden frame (the refusing gate and the counting transport, never the live frame) instead of being refused, and opening the app mid-run no longer interrupts it. R-62 amended; R-70 added (two instances of one app over one store and one connection — the hidden frame's db binding refuses a transaction or an import).

**v3.7 note (2026-10-10, TASK-20261010-cross-app-access).** One row added (`threat-model-delta-cross-app-access.md`) and §5 gains the family "Access between apps": the one sanctioned crossing — a reader app reads a source app's tables under an access grant the user gives on host chrome, read-only, scoped to tables with their columns frozen, timed, revocable from anywhere, logged on the source; the request frame is strict with no app-id seat and the runner's binding is host-assigned; the read runs on a scoped scratch copy (drops verified, credential columns withheld, `query_only`, the two guards) in a dedicated worker with its own engine under a 2 s wall clock; the grant record is strict, byte-capped, credential-free, disarmed on an untrusted import, swept on delete; the source's history is bounded and cannot be made to lie; a replaced reader, a changed source and a linked-device source suspend. The §5 row "LLM-authored SQL cannot reach hub tables or other apps' data" is rewritten with the one exception stated. Eight residuals recorded as R-71 … R-78 (the reader's model sees what it reads; rows can leave through the reader's own approved paths; the user's own edits keep the grant; two instances of the source; session vs persisted grants across sync; names and sizes of dropped objects; the provenance line trusts `install_source`; the hidden frame's unattended reads).

**v3.8 note (2026-10-10, TASK-20261010-host-broker PR-1).** One row added (`threat-model-delta-one-instance.md`). ADR-0077 ends the second copy: an unattended *Run [app]* of an OPEN app is delegated to the visible frame instead of mounting a hidden instance beside it, and the hidden frame is used only when the app is closed. The principle the Gate-5 fold named survives — "presence is not consent" — by mechanism rather than placement: the live frame's handler defaults to a run-scoped ask gate that consults the placement store per request, parks a mutating call for the present user on the one confirm queue under a host-composed title with no remember box, never consults a remembered or armed grant, allows one outstanding ask per run, withdraws a parked ask when its run ends or its minute passes, and keeps the frame generation that hosted a run ask-only until the app is reopened; the access handler and the open-url seat close for the window; a run follows the app at most once, never after an allowed change, with the hidden frame's unmount awaited before the live hint and a result accepted only from the hinted generation; one deadline per step inside the queue's bound; the ceiling is asked before a delegated dispatch and a crossed ceiling marks the run `capped`; auth-shaped failures inside a run are attributed to it. R-62 rewritten; R-70 rewritten (retired for the delegated case, the follower-tab shape kept); R-b of the open-app delta closed; six residuals recorded as R-79 … R-84 (the sticky frame loses *remember for this session*; counted, not stopped, inside the window; over-attribution of the user's own click; the open app's own powers; one instance per tab and presence ≠ visibility; a remount is not a handover).

**v3.9 note (2026-10-11, TASK-20261010-host-broker PR-2).** One row added (`threat-model-delta-access-doors.md`). ADR-0076 §1–§3 give the access engine two more callers behind one policy and one service: the frame handler is a thin mapper, the chat beside an app materialises the granted tables through the Worker into its scratch copy (only the scope's columns after the withhold and the mask; 5,000 rows / 2 MiB per table, 8 MiB per set; attached only to a `data_query` that names one, with the `read` line and the real statement written first; the propose tool refuses a shared name before any dry run and nothing ever attaches to a dry run), the scheduler's *Ask the AI* step reads the same tables under the away posture (persisted *also while I'm away* grants only, one row budget, inside the one delimiter), and the brain asks through an `access_propose` card under the ask ladder's own rungs with *review* opening the one consent sheet. An unbound *while it's open* grant is readable by nobody until the reader's next frame binds it; a session grant is never read without someone present; a source's display name is folded to one line and a declared column type reaches a prompt only from an allow-list; aliases are de-collided against the reader's full object names; the chat egress line is derived from the route and the away line names the scheduled question. The §5 SQL-reach row rewritten; R-71 and R-78 extended; four residuals recorded as R-85 … R-88 (the brain's SQL on the main thread over materialised rows; a brain-authored purpose on a user-provenance grant; a chat or scheduled read reads as the app's own; the run result silent about the shared tables).

**v3.10 note (2026-10-11, TASK-20261010-host-broker PR-3).** One row added (`threat-model-delta-access-writes-refresh.md`). ADR-0076 §4–§8 and §10 (spec 1.2) widen the one sanctioned crossing from a read to a bounded, journaled, reversible write and add refresh on demand, a count-class discover and the doorbells: a `write` is ONE plain literal-valued `INSERT`/`UPDATE`/`DELETE` under a per-table tick, every named column granted and neither generated nor masked (the three row-count oracles closed from the schema and the scope before any dry run), on a real rowid table with no trigger (TEMP ones included), no foreign-key action, no `ON CONFLICT REPLACE` and no CHECK over an unshared column (a DELETE only on a fully shared table; the facts read at the plan and again on the live handle at the apply), dry-run in the Worker on a FRESH scoped copy under the read's clock, refused past 200 rows or 64 KiB of undo, then applied as ONE synchronous span through the driver's `brokeredWrite` seat (`BEGIN IMMEDIATE` · per-apply-named TEMP capture · the statement · every captured cell walked under its column · `COMMIT`; `ACCESS_BUSY` from a per-namespace transaction record; `ROLLBACK` in `finally`) with the rows it changed journaled as DATA in `accessUndo:<targetAppId>` — never statement text; the inverse rebuilt at undo time with bound parameters and an after-guard that fails whole — a schema mismatch answers `gone` ("couldn't undo — the change is gone — it can no longer be undone") and the entry is marked undone (`undoneAt`, the one stamp for a done and a failed undo); ≤ 20 live entries per (target, reader) with the 21st write REFUSED rather than an eviction; dropped on an untrusted import — the `wrote` line (`via`, `authority`, `changes`, `undoId`, the statement as the history keeps it) written at once before the answer, which carries only `changes`; `kv` crosses the key-value store through the ONE credential walk over the PARSED value; `withheld` columns are withheld like credential-named ones and counted by the drift check; the `sqlite_sequence` belt lands; `refresh` runs the SOURCE where it lives (ADR-0077's placement) behind three gates (the scheduler seat, the state row, not paused), a cooldown stamped at dispatch, the pre-dispatch ceiling check, with a REFUSING posture on the live frame and the sticky generation recorded for both postures, `requestedBy` folded to one line, the `refreshed` line with a reason from the fixed set and no summary on the wire; `discover` answers a class from a per-reader 60 s cache; the driver's write signal rings `access-source-changed` (coalesced 2 s, live readers only, never from the host's own handshake writes or a read), the service rings `access-read`, the broker rings `data-changed` — ids only. Feature detection is the 1.1 `MALFORMED` fallback; a 1.1 hub holds a v2 grant row unreadable. The §5 SQL-reach row is rewritten for writes — its enforcement and test paths (`packages/db/src/brokered-write.ts`, `apps/playground/src/access/writeBroker.ts` and their suites) landed with the implementation, so TM4 reads them (green); R-74 amended; R-76 (the `sqlite_sequence` half), R-86 and R-87 closed; nine residuals recorded as R-89 … R-97 (a standing write permission; the journal at rest; a reader can make a source run; the write signal as a timing channel; a 1.1 hub and a 1.2 grant; doorbells reach only live frames; constraints over unshared columns; discover's library gather; the `wrote` line after a commit) and two pre-existing facts named (sql.js `export()` discards an open transaction; the read mask is start-anchored).

**v3.11 note (2026-10-12, TASK-20261010-host-broker PR-4).** One row added (`threat-model-delta-task-write-authority.md`). ADR-0076 §9 — ADR-0033's shape, armed for the first time, through the Write Broker rather than its gate — lets the host run an unattended *Ask [app]'s AI* step itself with tools, and lets a schedule make its own app's changes on its own. The scheduled agent is ONE `runAgentTurn` (8 tool calls on one counter, 10 round trips) whose every AI call asks the day's ceiling at the adapter (`gatedAdapter`; a refused call is never sent), with its own deadline 30 s inside the queue's bound, the brain gates on both paths (demo and keyless refused by name; no data lane or a sidecar fact degrades to the tool-free step), the route re-read before the adapter is built, and host identity + the scheduled-agent layer with the app's contract last; the kit carries a loud stub. `fetch_connection` has no method seat, composes a multi-host connection's ONE approved API host and re-asserts it before the executor, refuses sidecar and LAN rows with no transport for either, counts before the executor, is tainted for the rest of a turn that read another app's data, and shape-scrubs every string it returns. Every scheduled change passes ONE gate (one DML statement, no placeholder, no credential, `inTransaction`, a dry run). The authority (`writeAuthority`) is armed by one act on the consent (off on every mount, never seeded) for a one-app schedule and the app's current version, and taken away by widening edits, the app's code changing from any source, the app's deletion, every untrusted import and two stop acts; the walk at the pooling point applies only a finished run's `ok` items of that app, partitions by `ownCapturable`, re-dry-runs in order, cuts at 200 rows, re-reads the authority from the file immediately before ONE capture-seat call (`admit` before `COMMIT`; room in the task's 20-live bucket before the seat), and writes the undo entry and the run's `applied` group in one tick. The user's approvals journal to the same `ownUndo:<appId>:<bucket>` store; *undo* rebuilds the inverse with bound parameters behind the after-image guard and writes no history line. `applied`/`approved` leave only with an untrusted import; `inTransaction` is asked first at every seat that exports a live namespace (a live bug the characterisation proved — an approve under the app's open `BEGIN` applied). Rule 4′ is unchanged: no scheduled write of another app's data. The §5 scheduled family's intro, its import row and its *Ask* row rewritten; three rows added (the fetch tool, the authority and its walk, the own journal) — every path they cite landed with the implementation (TM4 green); the SQL-reach row's test cell corrected (own mode now journals to the own store); R-53 amended; R-89 restated; R-51, R-71, R-72 and R-75 extended; R-88 closed (the result's `saw` line); thirteen residuals recorded as R-98 … R-110 (fetched or shared content steering an armed change; GET-only is not read-only; the per-turn taint and untainted own rows; a stop across devices and a trusted pull; a transformed echo; the app's contract as the agent's suffix; no per-window cap; the change and its record written back separately; two devices each applying; the own journal at rest; a planted entry through the trusted origin; the stop window; a pre-PR-4 reader).

**v3.12 note (2026-10-12, TASK-20261010-host-broker PR-5).** One row added (`threat-model-delta-access-discovery-and-chat-write.md`); it supersedes one sentence of the pinned PR-4 delta ("the chat door stays read-only for another app's data"), which is not edited. ADR-0076 §2, §6, §7 and §11 land with two decisions §1–§12 did not make (the access history crosses a sync; the imported marker), amending ADR-0009 and ADR-0075. **Declarations:** one quoted `<meta name="snug:access-wants">` in the app's own head, read by a small, pure, total grammar (65,536 units, the first NUL, the first script/style/body/head end, ≤ 2 KiB, ≤ 4 strict entries, well-formed strings — anything ambiguous is none), written at every admission from the version inserted and re-derived on EVERY import (a file's row is never read), shown as one sentence on the shared install preview and never on the Hub tile, never a grant. **Discovery:** pairs from declarations alone — a table-tier match against the source's registered schema, read totally, nothing exported; never a `share` or imported app on either side; the declared form re-reads the wish, pins the source, ticks only table-tier tables and persists the host's purpose; a source's offer is created read-only (`carryOut` refuses a forged write; a later *allow again* may widen it, R-118); the Hub tile's access line is host words in visible text; the ⋈ shows on every owned app of a multi-app file. **The chat's change to another app:** writable-first, one statement with values written in, the alias renamed only through a grammar that re-parses twice, plain text on both sides, a `read` line with no statement, a plan that never reaches the seat, one strict card per turn with the host's count; the apply re-checks the grant's id AND `grantedAt`, source, table, policy and a fresh count before the seat, and every applied change is undoable from the source's access unless its journal write fails after the commit (R-113); cards are re-admitted only whole, the own card is allow-list strict, and an untrusted import drops unanswered cards by their PARSED key, judged by an answer VALUE from the protocol's vocabularies (G5-1), clears an unparseable meta and drops host-voiced fetch facts. ***Fetch new data first*** for the chat and a schedule step, through the one service, ≤ 2 sources, counted in the run, the tick the user's alone; the abort seam (a door's stop abandons only its wait; a cancelled fetch in an open source keeps refusing until its result or deadline; a reset writes nothing; a swap latches). **Two devices:** the losing copy's access-history lines are carried into the winner both ways by their natural key, the journals follow the winning data, a stop made on either side wins, `lastSyncAt` is the export instant, and a pull that moved anything anchors a sentinel so the next tick pushes; the untrusted import marks every app whose versions or install source differ. The §5 SQL-reach row rewritten for the chat's per-card change — every path it cites exists (TM4 green). The access-between-apps family, which had sat under §6's heading since v3.7 (unread by TM4), moved into §5 with its trusted-pull clause amended, one test cell given its repo path, and five rows added. R-52 and R-71 amended, R-75 and R-91 extended, R-89 restated, R-77 closed for imports from PR-5 on, R-101 kept open by name; twelve residuals recorded as R-111 … R-122 (a declaration's words on host chrome; a source-initiated grant; the chat's change steered by what it read; a line or a stop planted through the trusted origin; a schedule's fetch unattended; a cancelled fetch in an open source; a restore marks every app; *allow again* on an offer can widen to write; a protected file on a personal origin — declined at Gate 5, "unseal"; `since` across clocks; a *clear history* that comes back; a pre-PR-5 reader).

**v3.13 note (2026-10-12, TASK-20261010-host-broker PR-6).** No row added; one re-hashed — `threat-model-delta-scheduling-proposals.md`, amended in place with a dated paragraph (the v3.2 precedent). Its SDK-hook surface said the embedded hooks block was UNCHANGED (Q7) and cited two KB test titles that read the retired listener; the starter wave carried the hook into the block's section 6, so both were false. The amendment says what holds now: the hook is the shape in both forms under one contract suite, the throw path bounded in both, the embedded `proposeSchedule` structure-checked only with the host's strict parse as the gate, and both bridges accepting a frame only from `window.parent`. §5's SDK-hook row is rewritten in those words, the source-guard row is added (scoped to the bridge), the access capability row names the embedded form, and R-123 records the listeners a starter writes itself outside the guard.

**v3.13 amendment (2026-10-13, TASK-20261013-rail-chat-access).** No row added; one re-hashed — `threat-model-delta-access-doors.md`, amended in place with a dated paragraph (the v3.2 precedent). The chat's router classifier is now told what other apps share with the reader — one *Shared with this app* host-facts line (source name, granted tables and their granted columns, writable tables marked, the settings seat named; every authored name folded to one line; never rows) from the policy's own `materialise` admission, filled only where the chat door itself would open and with the door's own caller, defanged above the message block — so a question about granted data reaches the data lane instead of a clarification. Same brain and grant as the data-lane turn that follows; no residual changes.

**v3.14 note (2026-10-24, TASK-20261023-siwc-chatgpt-plan).** One row added (`threat-model-delta-chatgpt-plan.md`), drafted at Gate 2 beside the task file — a draft in `docs/security/` reds TM3 — and moved here when the code landed. ADR-0078 adds the desktop's third brain mode, the user's ChatGPT plan through OpenAI's *Sign in with ChatGPT*, and amends ADR-0014 (one scoped custody exception), 0021 (§7's "BYOK/local only"; the loopback core's path, `client_id` and opt-in error delivery), 0036/0046 (pins scoped to the mode family that made them — provider-less pins stay unscoped, applying in byok and local as before) and 0059 (a new brain in the one derivation and the chip's map). **Custody:** the session is a rotating, per-host credential, and portability is its defect (a copy on a second machine logs one side out with `refresh_token_reused`), so it lives in `~/Snug/.chatgpt-plan/session.json` — `0600` in a `0700` dot-directory `userfile.rs`'s `valid_name` cannot name, written through a `create_new` temp opened `0600`, rename and directory fsync, ≤ 64 KiB opaque bytes, nothing logged, no serde — reached by `chatgpt_session_read | write | clear` behind the invoke key (capabilities do not scope custom commands) and by a DEBUG-only `gate_chatgpt_session_stat` that reports modes, never contents. §2's credentials row is amended. **The keeper** (`packages/auth`) holds no token between uses: every use reads the file inside one serial queue with a session epoch, a refresh is single-flight and persisted before its new ID token is re-verified, two refresh timeouts keep the tokens and name sign-in-needed, and terminal refresh codes (`invalid_grant`, `refresh_token_reused`, `invalid_client`, `unauthorized_client`) clear the tokens and keep the registration; *forget this registration* drops that too. The ID token is RS256 only, the key imported from `{kty, n, e}` alone, `use` accepted when absent. **The adapter** (`packages/adapters`) takes a `BearerSource`, never a key; 401/403 are fixed sentences; everything else is redacted (the failing attempt's bearer, after extraction) then masked by the JWT shape then capped. **The JWT shape** — the C1 scanner's, the backstop's and the inspector's display mask's one home in `packages/protocol` — is bounded `{8,4096}` a segment: the unbounded form threw on an 8 MiB run, so a scrub could have been the denial. **Routing:** every derivation seat answers *chatgpt* and reads no BYOK key (a behavioural matrix with a live key spy); nothing reroutes. **Schedules** may spend the plan, on the model's default level, a live limit refused by name and not retried, a remembered limit never refusing at the gate; every scheduler start waits for the keeper's first read. Two C1 rows added (custody; the bearer never in a message), both citing paths TM4 reads. Nine residuals, R-124 … R-132. **Owed at Gate 5 and named in the delta, not papered over:** the plan's end-to-end AC10 artefact scans (the echoing 401 through the app transport and the scheduled think, then the frame reply, the run row, an `includeSecrets` export and a share bundle) and the extension of the C1 envelope suite to the route were not written by the lanes — the controls hold by construction today, unpinned; and the in-shell gate run waits on the owner's running Snug.app.

**v3.14 Gate-5 note (2026-10-24, TASK-20261023-siwc-chatgpt-plan).** No row added; one re-hashed — `threat-model-delta-chatgpt-plan.md`, amended in place with the Gate 5 fold (four reviews and the AC verifier). The owed AC10 scans now exist (`apps/playground/src/__tests__/chatgptLeak.test.ts`, rows (a)–(e): an envelope's `Authorization` never a request header, the echoed bearer absent from the frame reply, the run row, an `includeSecrets` export and a share bundle, the inspectors' snapshots header-free by type, no console in the plan's modules); only a keeper-to-credential-store source lint stays unwritten. The C1 scanner's whole-value JWT rule was un-bounded (a bounded rule let a 5 KB-payload token through; the bound stays on the in-text matcher); the keeper's every post-POST persist and clear is a compare-and-swap on the refresh token it spent, a second API 401 clears the tokens, the close flush awaits the keeper's and the seat's in-flight work, and every wait on the keeper is bounded; the gate's sensors need a gate-home marker; the host kit carries the plan's modules only as inert stubs. R-124, R-126 and R-130 are corrected in place; **R-133** (a local process can end a sign-in) and **R-134** (`clear` is not symlink-gated) are added. The in-shell gate run still waits on the owner.

**v3.16 note (2026-12-22, TASK-20261221-proven-updates).** One row added (`threat-model-delta-proven-updates.md`), §5's C1 family gains one row and §6 gains R-138 … R-145. C1 and C2 hold in policy: the rehearsal frame is the same component, sandbox literal and CSP as the live frame; the new channels are the boot reporter's messages, the throwaway copy, the read tools, the text read block, the handoff note, the frame token and two declared numbers behind the endpoint-confirm guard — each stated in the delta with what holds. One C1 defect that is older than this change is fixed with it and R-129's error path is closed: a provider's raw error text on the Chat Completions route reached the app iframe, a scheduled step's frame and a hub's clients, and the provider's 401 is on record repeating the bearer (measured 2026-10-23). It is closed at the source and at the door the app transport's every answer leaves by; R-141 … R-145 state what that leaves — a value scrub's blind forms, a credential the adapter was never given, a successful reply, the bounded read's assumption and the quadratic finder, and throws outside the door.

**v3.15 note (2026-12-21, TASK-20261221-claude-key-models).** No row added and none re-hashed: this version has no delta file. The change is one more endpoint on a host the key already reached, and no new custody, so its record was written straight into §5 (four C1 rows) and §6 (R-135 … R-137, R-129 narrowed), with the decision in ADR-0083. The count sentence in §1 is unchanged.

<!-- DELTA-LEDGER:BEGIN -->

| Delta | Pinned hash | Consolidated into |
|---|---|---|
| `docs/security/threat-model-delta-connection-addressing.md` | `22f12227195b` | §5 ceiling · R-14 |
| `docs/security/threat-model-delta-desktop-auth.md` | `c04395864006` | §4 · R-1, R-2, R-5, R-6, R-15, R-20 |
| `docs/security/threat-model-delta-desktop-shell.md` | `9284efef1ac4` | §5 C2 · R-1, R-3, R-13 |
| `docs/security/threat-model-delta-dynamic-auth-v2.md` | `8bae299b6bb2` | §5 authoring · R-2, R-4, R-19 |
| `docs/security/threat-model-delta-lean-runtime-data-chat.md` | `bec065ca9633` | §5 authoring · R-7, R-8, R-24, R-25 |
| `docs/security/threat-model-delta-provider-chat-lane.md` | `6f92151dad7c` | §5 ceiling · R-8 |
| `docs/security/threat-model-delta-simplefin-token-claim.md` | `e8cb2f9a8acd` | §5 ceiling · R-1, R-22, R-23 |
| `docs/security/threat-model-delta-whatsapp-sidecar.md` | `080e64034de0` | §5 ceiling · R-3, R-9, R-10, R-12 |
| `docs/security/threat-model-delta-snug-file-encryption.md` | `77bfcb19bfa3` | §2 assets · §5 C1 · R-3, R-27 |
| `docs/security/threat-model-delta-starter-update-channel.md` | `5a5625c1f999` | §5 authoring · R-31 |
| `docs/security/threat-model-delta-multi-provider-byok.md` | `540490f88a1c` | §5 authoring · R-32 |
| `docs/security/threat-model-delta-desktop-update-channel.md` | `2f6321918cce` | §5 C2 + authoring · R-28, R-29, R-30, R-33 |
| `docs/security/threat-model-delta-app-sharing.md` | `806ca935aa18` | §4 boundary 5 · §5 C1 + C2 + authoring · R-34, R-35, R-36, R-37, R-38, R-39 |
| `docs/security/threat-model-delta-local-host-process.md` | `b7ddc88afd9a` | §5 local runner (lock, socket, bearer) · §6 R-40 · R-41 · R-42 · R-43 · R-49 (R-43 amended for ADR-0070; R-40 and R-42 noted for R1; R-49 and the take-over row added at Gate 5) |
| `docs/security/threat-model-delta-brains-and-chat.md` | `d168df71c3f0` | §4 boundary 3 · §5 local runner and its brains · R-11 note · R-40 note · R-44, R-45, R-46, R-47, R-48, R-49 (Gate 5) |
| `docs/security/threat-model-delta-scheduling.md` | `30716624ec62` | §5 scheduled tasks · R-50, R-51, R-52, R-53, R-54, R-55, R-56, R-57, R-58, R-59, R-60 |
| `docs/security/threat-model-delta-scheduling-proposals.md` | `7279e7666041` | §5 scheduled tasks — *Run [app]* and the proposal channels · R-54 closed · R-59 closed · R-61, R-62, R-63, R-64, R-65, R-66, R-67, R-68, R-69 · amended in place 2026-10-12 (PR-6, v3.13): the SDK-hook surface — the hook in both forms, the source guard |
| `docs/security/threat-model-delta-scheduled-run-open-app.md` | `02e0e226efe6` | §5 scheduled tasks — an unattended *Run [app]* of an open app · R-62 amended · R-70 |
| `docs/security/threat-model-delta-cross-app-access.md` | `f761c089aa66` | §5 access between apps — the §5 SQL-reach row rewritten · R-71, R-72, R-73, R-74, R-75, R-76, R-77, R-78 |
| `docs/security/threat-model-delta-one-instance.md` | `a8f924f1419d` | §5 scheduled tasks — one instance per app, the run-scoped ask gate · R-62 rewritten · R-70 rewritten · R-79, R-80, R-81, R-82, R-83, R-84 |
| `docs/security/threat-model-delta-access-doors.md` | `59012179c1a5` | §5 access between apps — the doors: the §5 SQL-reach row rewritten · R-71 extended · R-78 extended · R-85, R-86, R-87, R-88 · amended 2026-10-13 (the router's *Shared with this app* line) |
| `docs/security/threat-model-delta-access-writes-refresh.md` | `e71ef2d074ac` | §5 access between apps — writes with an undo, refresh, the doorbells: the §5 SQL-reach row rewritten · R-74 amended · R-76 closed (`sqlite_sequence`) · R-86 closed · R-87 closed · R-89, R-90, R-91, R-92, R-93, R-94, R-95, R-96, R-97 |
| `docs/security/threat-model-delta-task-write-authority.md` | `fcfa58770398` | §5 scheduled tasks — host-native jobs and the task write authority: the family's intro, the import row and the *Ask* row rewritten, the fetch-tool, authority-and-walk and own-journal rows added · the SQL-reach row's test cell corrected · R-53 amended · R-89 restated · R-51, R-71, R-72, R-75 extended · R-88 closed · R-98, R-99, R-100, R-101, R-102, R-103, R-104, R-105, R-106, R-107, R-108, R-109, R-110 |
| `docs/security/threat-model-delta-access-discovery-and-chat-write.md` | `777cf8e6a02a` | §5 authoring — the SQL-reach row rewritten (the chat's per-card change) · §5 access between apps — moved from §6's heading, the trusted-pull clause amended, the declaration, discovery-and-offer, imported-marker, history-carry and fetch-first rows added · R-52 amended · R-71 amended · R-75 extended · R-77 closed for new imports · R-89 restated · R-91 extended · R-101 kept open · R-111, R-112, R-113, R-114, R-115, R-116, R-117, R-118, R-119, R-120, R-121, R-122 |
| `docs/security/threat-model-delta-chatgpt-plan.md` | `e74807ecca65` | §2 assets (the credentials row's one exception) · §5 C1 (the session's custody; the bearer never in a message) · R-124, R-125, R-126, R-127, R-128, R-129, R-130, R-131, R-132 · amended in place 2026-10-24 (Gate 5): the owed AC10 tests named, R-124 and R-126 corrected, R-130 reworded, R-133, R-134 |
| `docs/security/threat-model-delta-proven-updates.md` | `6d5cf304a061` | §5 C1 (the Chat Completions failure path; the app transport's one door) · R-129 closed for its error path · R-138, R-139, R-140, R-141, R-142, R-143, R-144, R-145 |
<!-- DELTA-LEDGER:END -->

---

## 9. Audit record

This document was written after an adversarial pass, not from the deltas alone. Five
fresh-context audits ran in parallel — the sandbox/CSP seam, the credential boundary, the
net executor and allowlist, the desktop shell, and the app-authoring/prompt-injection
surface — each returning claim → enforcement point → test → verdict with file:line evidence,
and each instructed to try to break what it read.

**Result:** roughly fifty claims checked; the large majority held, with negative tests that
assert *zero fetches* rather than merely a failed result. Around a dozen file:line citations
drawn from the deltas were spot-checked and all were accurate. Two defects were found and
**fixed before this document was written** rather than described as residuals:

1. **The sidecar send skipped the mutating-confirm gate** — it returned 28 lines before
   gate 6, under a comment asserting the gate had answered. Fixed; three tests now pin
   confirmed-first, denied-never-sends, and a GET positive twin. The suite had been green
   because every sidecar test hardcoded a granting gate, making a gate that was never
   consulted indistinguishable from one that granted.
2. **OAuth token-endpoint error bodies reached both the iframe and the LLM unscrubbed** —
   500 raw chars of a provider's non-2xx response, on the path where the executor's own
   refresh POSTs `refresh_token` and `client_secret`. Fixed by bounding at the seat, reusing
   the existing recognized-envelope extraction discipline.

Both were reachable, both are the shape a delta would not catch — one because the comment
asserted the ordering the code did not have, the other because every relevant assertion
read `code` and never `message`. That is the argument for auditing rather than transcribing,
and it is why §6 above should be read as a genuine list rather than a formality.

### The v3 pass (2026-08-21) — the pre-launch audit

Seven fresh-context lanes ran in parallel against a single committed tree, each required to
return claim → enforcement `file:line` → probe → verdict, and each briefed that a finding
without a runnable probe is an argument rather than a finding. Lanes: C1 credentials · C2
sandbox + the desktop IPC census + the sidecar's own HTTP surface · the net executor's ten
gates and the ceiling · prompt injection and LLM egress · spec-vs-code conformance ·
flip-public hygiene · the reference server and storage custody.

**Three defects were fixed in this pass, each test-first with the red recorded:**

1. **The OAuth error seat leaked the ENCODED spelling of submitted secrets.**
   `body.get()` returns a decoded value while `URLSearchParams.toString()`
   percent-encodes on the wire, so a provider echoing back what it literally received
   returned a spelling the raw-only candidate set could not match — and `scrubAuthValues`
   is exact-substring. Any base64-shaped credential (`+`, `/`, `=`) differs between the two
   forms, which is the ordinary shape of an OAuth refresh token. The resulting message
   reaches the app iframe, the LLM, and `snug_secrets` (as `lastError`, which rides a
   personal-origin sync). The sibling seat in `connected-fetch.ts` had learned this exact
   lesson at its query-injection candidates; this seat never inherited it. **The existing
   tests could not see it**: their fixtures were pure `[A-Za-z0-9-]`, for which encoding is
   the identity, so raw and encoded were byte-identical and every assertion passed whether
   or not the defense existed.
2. **R-8's load-bearing sentence was false.** The residual rests on the confirm dialog
   "naming host, method and URL on every mutating call"; the modal never rendered the URL.
   Fixed in the dialog rather than by amending the sentence, and the session-remember
   checkbox now discloses that its grant is path-blind.
3. **R-12's named exception was closed** — `sidecar_wizard_fetch` gained its own keyless
   refusal row and positive twin.

**A flip-public BLOCKER was also fixed, outside this document's usual scope but worth
recording**: a guard test in `packages/knowledge` hardcoded the real ancestor-system
codenames as a plaintext list annotated as such — a test written to prevent that exposure
was itself the exposure, in the file a curious reader would find most rewarding. The tokens
are hashed now, with substring semantics preserved and the planted-token sample recovered
by brute force rather than written down.

**What v3 did NOT do — stated because a pass that hides its own gaps is the failure mode
this section exists to prevent:**

- **No lane reviewed `packages/adapters` or `packages/sdk`.** A deliberate scoping call, not
  an oversight; both are named here so the gap is visible.
- **CI was billing-blocked at the time (since ~2026-08-18)**, so nothing here was verified by an
  independent runner — every green below is one machine. *(Errata 2026-08-26: CI has run
  as a required check on every push and PR since ADR-0058; the v3 evidence itself was
  still single-machine and is left as written.)* The evidence is `pnpm run
  gate:local --all` at **FULL PASS, 6/6 legs** (its own verdict: "equivalent to ci.yml on
  macOS", with the Windows leg named as having no local counterpart), plus a separate
  `pnpm --filter desktop gate` run at **GATE GREEN in a real WKWebView** — where both new
  R-12 rows executed and passed, so that closure is proven behaviourally and not merely
  unit-pinned. R-11's cadence gap is therefore narrower than at v2 for these rows, and
  unchanged for everything that still depends on CI.
- **No Windows verification of any kind.** R-5's only regression detector remains a CI leg
  that does not run.
- **The findings triaged as accepted rather than fixed** are in `docs/next-steps.md` with
  severity and evidence — notably the reference server's missing authorization on
  `/invoke` and `/artifacts` (bounded by ADR-0013: the shipped hub has no backend), the
  breadth of untrusted `.snug` import, three IPv6-embedding forms the SSRF literal guard
  does not cover, and a stale LAN-transport timeout that silences the executor's
  self-naming abort message.
- **Owner hardware walks remain owed** and no suite substitutes for them; they are listed
  in `docs/next-steps.md`.

---

*Reporting: [SECURITY.md](../SECURITY.md). Good-faith research under that policy is
authorized. Anything that makes C1 or C2 false is a critical finding, and we want to hear
it.*
