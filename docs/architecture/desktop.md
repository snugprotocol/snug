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
