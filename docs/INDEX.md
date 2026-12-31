# Snug — Wiki Index

> **This is the hub.** `AGENTS.md`, the one instruction file, points here. All durable project knowledge lives under `docs/`. Load only the page a task needs — that keeps the context window lean (progressive disclosure).

---

## ⛔ Always read first — Hard Constraints

- **C1 — Token boundary.** Credentials/tokens never enter the app iframe, never reach the LLM, never reach a publisher. Host-bound injection always strict.
- **C2 — Sandbox integrity.** `allow-scripts` only, `connect-src` blocked, fixed CDN allowlist. Never weakened.
- **C3 — Protocol changes flow through spec-sync.** `packages/protocol` schemas are source of truth; `snugprotocol/spec` is downstream. See [engineering/SPEC_SYNC.md](engineering/SPEC_SYNC.md).
- **C4 — pre-launch strategy stays private.** It lived in a private folder, now maintained outside this repo; nothing from it may inform public content.
- **C5 — Security is first-class.** Secrets via env in `apps/server` only; validate all input at the envelope boundary.

## 🧠 Always read first — Code-generation personas

| Language | Embody | Standard |
|----------|--------|----------|
| **TypeScript** | Anders Hejlsberg league; front-end: Evan You / Rich Harris | [standards/typescript.md](standards/typescript.md) |

Optimize for **clarity and maintainability** over cleverness.

---

## Start here

| Page | What it is | Load when |
|------|-----------|-----------|
| [product-vision.md](product-vision.md) | What Snug is, differentiators, v1 scope, roadmap | Any product/scope call |
| [architecture.md](architecture.md) | Current architecture + dependency graph — an index of pages under [architecture/](architecture/) | Designing or changing structure — read the index, then Components, Dependency graph and the page for the area touched |
| [code-map.md](code-map.md) | "Where does X live" — an index of one page per package under [code-map/](code-map/) | Finding the right file to touch — read the index, then only the page for the package touched |

## Working agreements

| Page | What it is | Load when |
|------|-----------|-----------|
| [conventions.md](conventions.md) | Hard constraints, code style, deps policy, security, testing, memory hygiene | Before writing or reviewing any code |
| [engineering/PROCESS.md](engineering/PROCESS.md) | **The six-gate process** — task files, the owner stop list, the slice loop (ADR-0080), risk tiers, release rules, Definition of Done | Starting, resuming, or closing any work |
| [engineering/TDD.md](engineering/TDD.md) | Test-first policy + test command table | Before writing tests/implementation |
| [engineering/SPEC_SYNC.md](engineering/SPEC_SYNC.md) | **How this repo drives the `spec` repo** | Any protocol/schema change |
| [engineering/PROMPT_TEMPLATES.md](engineering/PROMPT_TEMPLATES.md) | Where the workflow playbooks are (`brain/commands/`) and how to run one in any tool | Steering an agent by hand |
| [`packages/knowledge/prompts/README.md`](../packages/knowledge/prompts/README.md) | **The layered prompt store** (ADR-0004): tree, layers, placeholder rules, goldens — plus the external prompt-engineering references | Authoring or changing any LLM-bound prompt |
| [tasks/](tasks/README.md) | **Task registry** — one folder per work item | Any work session (`/start-task`, `/pickup`) |

## Living state

| Page | What it is | Load when |
|------|-----------|-----------|
| [next-steps.md](next-steps.md) | Dated backlog: an index over one page per area | Picking up work / checking what's next |
| [spec-changelog.md](spec-changelog.md) | Every change pushed to `snugprotocol/spec`, with task id | Any protocol change; preparing a spec release |
| [whitepaper/](whitepaper/README.md) | The protocol whitepaper (PDF) — source, build, and the spec-conformance checker | Explaining *why* the protocol is shaped this way; any edit to the paper |
| [decisions/](decisions/README.md) | Append-only ADRs | Understanding *why* |
| [lessons.md](lessons.md) | Rules learned the hard way — an index of theme pages under [lessons/](lessons/) | **At Gate 2:** read the index, then only the pages its "load when" lines select; add or merge a rule at Gate 6 |
| [glossary.md](glossary.md) | Domain terms (envelope, bridge, micro app…) | Meeting an unfamiliar term |
| [good-first-issues.md](good-first-issues.md) | Curated contributor entry points, mirrored on the `good first issue` label | Community/contributor work; keep true when fixing a listed item |
| [security/](security/) | Threat models and security deltas — what each change added to the attack surface, and what is **accepted and not mitigated** | Any auth/credential/sandbox change; before shipping a security-bearing rewrite |
| [solutions/](solutions/) · [runbooks/](runbooks/) | Root-cause write-ups · ops how-tos | As needed |

## Pre-launch strategy (private)

Pre-launch strategy, market audits and launch operations are maintained **outside this repo** (C4) and are not part of a public clone. Launch/positioning/priority calls draw on the owner's private notes.

---

## Memory hygiene

- **Edit the wiki, not the root file** ([conventions.md](conventions.md#instruction-file)).
- **Decisions are append-only** — new ADR per decision; a superseding ADR updates the old one's status line in the same change.
- **Distill, don't only append (ADR-0027).** Working tree = currently-true memory; git history = archive. Done tasks compact to one line in `tasks/done/INDEX.md`; lessons merge/drop when superseded; next-steps prunes shipped/superseded items on every touch.
- **Budgets are a gate (ADR-0079).** `pnpm run check-context-budget` caps the docs loaded at planning time. A red budget is fixed by distilling or paging, never by raising the number.
- **Amend conventions/standards in the same change** that motivates them.
