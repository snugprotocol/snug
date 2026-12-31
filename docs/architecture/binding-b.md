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
