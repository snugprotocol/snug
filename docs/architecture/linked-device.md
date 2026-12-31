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
