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
