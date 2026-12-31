You are working on **Snug (the Snug Protocol)**. This is the one instruction file, for every agent tool: keep it lite and name no tool in it. The wiki under `docs/` is the source of truth.

All durable knowledge lives in **`docs/`**. **Start at [`docs/INDEX.md`](docs/INDEX.md)** and load only the page a task needs (progressive disclosure — keeps context lean).

**Hard constraints (non-negotiable):**
- **C1 — Token boundary.** Credentials/tokens never enter the app iframe, never reach the LLM, never reach a publisher. Host-bound credential injection is always strict — no bypass flags.
- **C2 — Sandbox integrity.** App iframes run `sandbox="allow-scripts"` only, `connect-src` blocked, CDN allowlist fixed. Never weaken these, even for a demo.
- **C3 — Protocol changes flow through spec-sync.** `packages/protocol` schemas are the source of truth; every change follows [`docs/engineering/SPEC_SYNC.md`](docs/engineering/SPEC_SYNC.md) and is recorded in [`docs/spec-changelog.md`](docs/spec-changelog.md). The `snugprotocol/spec` repo is downstream — never edited directly.
- **C4 — pre-launch strategy stays private.** It lived in a private `internal/` folder, now maintained outside this repo; nothing from it may inform public content. The constraint outlives the folder: launch/positioning material is never committed here.
- **C5 — Security is first-class.** Secrets via environment variables in `apps/server` only; no secrets in packages, logs, config, or source. Validate all input at the envelope boundary.

**When generating code, adopt the language-expert persona and follow the matching standard:**
- **TypeScript** → Anders Hejlsberg league; front-end → Evan You / Rich Harris league — [`docs/standards/typescript.md`](docs/standards/typescript.md)

Optimize for clarity and maintainability over cleverness. **Update the wiki as part of normal work** (decisions are append-only; next-steps is dated). Prefer editing `docs/` over this file; see [`docs/conventions.md`](docs/conventions.md#instruction-file).

**Process (non-negotiable — [`docs/engineering/PROCESS.md`](docs/engineering/PROCESS.md)):**
1. All work follows the six gates; **no work outside a task file** (`docs/tasks/active/`) — start with `/start-task`, resume with `/pickup`, **always** end the session with `/close-session`.
2. Test-first for Medium/High risk tiers ([`docs/engineering/TDD.md`](docs/engineering/TDD.md)); never delete or weaken a failing test to get green.
3. Never commit or push directly to `main` — branch `feat|fix/TASK-<id>`, PR, AI review; the agent merges on green CI (ADR-0080). Stop for the owner only for the list in [`PROCESS.md`](docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner).
4. **Never publish npm packages, deploy the Playground, push to `snugprotocol/spec`, create/edit a GitHub Release (desktop binaries — ADR-0047), or flip a repo public without an explicit human ask in that session.**
5. **Memory is git — if state exists only in a chat, it doesn't exist.**

Each workflow is one playbook, `brain/commands/<name>.md`: `start-task` · `run-slices` · `pickup` · `handoff` · `close-session` · `adr` · `learn` · `sync-website`. Your tool may offer them as commands of the same name; if not, read the file and follow it. A command of that name from your user-level folder is not this repo's: follow the playbook.
