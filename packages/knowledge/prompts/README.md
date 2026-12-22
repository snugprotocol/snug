# `prompts/` — the central layered prompt store (ADR-0004)

Every LLM-bound prompt in the Snug repo lives here. Nothing prompt-shaped may exist
anywhere else — a repo-level centralization lint enforces it. Loaders in
`packages/knowledge/src` expose each layer as a TYPED export (no generic string-keyed
loader); protocol constants are injected at load time and never retyped in prompt text.

## Tree

```
prompts/
├── README.md                        ← this map
├── system/                          ← host system prompt blocks, numbered by injection order
│   ├── 10-host-identity.md          ← always on
│   ├── 20-capability-file-creation.md  ← iff artifacts capability
│   ├── 30-app-builder-summary.md    ← iff app-builder capability, knowledge 'tool' (default) — KB summary appended below it
│   ├── 35-app-builder-inline.md     ← iff app-builder capability, knowledge 'inline' (ADR-0066) — the 30-slot's tool-free twin; the five core KB files follow as blocks
│   ├── 36-app-builder-unaided.md    ← iff app-builder capability, knowledge 'none' (ADR-0066) — the honest layer for a brain that can carry neither (webllm)
│   ├── 40-app-response-format.md    ← iff app-builder capability
│   ├── 45-app-runtime.md            ← runtime branch only (ADR-0018 D1) — replaces 30 on an installed app's turn
│   ├── 50-scheduled-agent.md        ← scheduled-agent branch only (ADR-0076 §9, D-PR4-15) — identity + this, never 45 or 40; wins over every other seat
│   └── 95-platform-desktop.md       ← iff platform 'desktop' (TASK-20260812 P2) — appended LAST on both branches
├── knowledge-base/
│   └── app-authoring/               ← the app-builder KB, section-searchable
│       ├── 00-summary.md            ← ~600-char blurb injected into the system prompt; NOT part
│       │                               of the searchable KB/search corpus (it duplicates content)
│       ├── 10-overview-and-contract.md      ★
│       ├── 20-html-template.md      ← mandatory skeleton + copy-exactly SDK hooks   ★
│       ├── 30-bridge-protocol.md                                                    ★
│       ├── 40-persistence-and-db.md                                                 ★
│       ├── 50-app-catalog.md        ← app types + worked chess example
│       ├── 60-design-quality.md
│       ├── 70-defensive-coding.md
│       ├── 80-cdn-compatibility.md  ← incl. pinned known-good CDN table (DATA section)      ★
│       │                               ★ = the INLINE CORE (ADR-0066): these five, and only these, ride whole as
│       │                                   system blocks to a tool-free brain (knowledge 'inline'; pinned by name in
│       │                                   `INLINE_KNOWLEDGE_CORE_FILES`) — except 20's hooks block, cut after
│       │                                   section 5 to one line by `inlineTemplate` (layers.ts; the measured budget)
│       ├── 85-scheduled-runs.md     ← the host's scheduler as the one timer: the kv + host-event run handshake, the schedule
│       │                               hook (section 6 of the copy-exactly block), suggesting a schedule once (TASK-20261009,
│       │                               ADR-0074 §3/§4); NOT in the inline core — headings are retrieval-tested
│       └── 90-auth-and-connected-apis.md  ← connected APIs: useConnectedFetch design + the connection_requirement directive contract, completeness bar, edit skip-rules (AL-05, rewritten by Dynamic Auth v2 P2; headings are retrieval-tested)
├── tools/                           ← tool + parameter descriptions
│   ├── app-builder.md
│   ├── app-doc-write.md
│   ├── app-read.md                  ← the app WORKSPACE (TASK-20261221-proven-updates, AC14–AC20): how a brain works on an
│   ├── app-search.md                   app too large to send whole. `app-read` / `app-search` are the two tool descriptions
│   ├── app-workspace.md                (a bounded read, a LITERAL search — this app's code and nothing else); `app-workspace`
│   ├── app-workspace-text.md           is the per-turn instruction for a tooled brain and `app-workspace-text` its sibling for
│   │                                   a tool-free one (names no tool; teaches only the read-request grammar — the format of
│   │                                   the change itself is the turn's own text). Both carry the app map in an <app_map> data
│   │                                   block ({{{appMap}}}); the text one also {{{readFence}}} / {{{maxRequests}}}, the code
│   │                                   the brain asked to see so far in <code_read> ({{{reads}}}) and {{{roundsLeft}}}
│   ├── builder-follow-up.md         ← the ONE extra message a turn is sent when it ended without changing the app although a
│   │                                   change was asked for (AC5): "make that change now, or say why not"; {{{lastError}}} (what
│   │                                   the host found) alone inside its data block, left out when empty; names no tool
│   ├── builder-handoff.md           ← the note a fresh context is seeded with when a change continues past a handoff (AC5,
│   │                                   AC17, AC18): ONE `[cause]` paragraph of four (budget · overflow · cut · held), then
│   │                                   {{{history}}} {{{request}}} {{{plan}}} {{{changes}}} {{{effects}}} {{{appMap}}}
│   │                                   {{{reads}}} {{{lastError}}}, each alone inside its own data block ({{{appMap}}} is passed
│   │                                   empty today — the per-turn block carries the map); names no tool.
│   │                                   Filled by the playground (`fillWorkspacePrompt` in `agent/workspaceTools.ts`), which
│   │                                   defangs every block tag and leaves an empty block out
│   ├── artifact-write.md
│   ├── auth-spec-inferrer.md        ← D8 inference prompt, v3 hints (few-shot outputs contract-tested; retired by P4)
│   ├── connection-requirement-inferrer.md  ← Dynamic Auth v2: FULL-requirement inference (few-shot outputs contract-tested)
│   ├── data-propose-write-scheduled.md  ← the scheduled agent's own data_propose_write: one statement, values written in (D-PR4-16)
│   ├── fetch-connection.md          ← the scheduled agent's GET-only, host-pinned look-up (ADR-0076 §9, D-PR4-13)
│   ├── request-app-change.md        ← the hand-over tool on the data, provider and answer lanes (ADR-0082 §7): a change
│   │                                   request routed away from the builder is handed to it, once per act
│   └── schema-apply.md
├── skills/                          ← skill-builder prompts (workstream B)
│   ├── skill-creator/               ← VENDORED Anthropic skill-creator — verbatim, commit-pinned,
│   │                                   Apache-2.0 (LICENSE.txt + NOTICE.md); NO header comments here
│   ├── snug/SKILL.md                ← the Snug plugin's skill SOURCE (ADR-0069 §7): store header, then
│   │                                   the frontmatter; EXCLUDED from content.ts (gen-content's
│   │                                   EXCLUDED_FROM_CONTENT) — read only by scripts/lib/skill-build.mjs,
│   │                                   which strips the header, inserts the launch protocol from
│   │                                   apps/host-mcp/src/instructions.md and renders the KB as references/
│   ├── builder-preamble.md
│   └── modes/
├── templates/
│   └── user-identity.md             ← tenant template; runtime {{{triple-brace}}} placeholders only
└── ui/
    └── build-app-prompt.md          ← Playground user-message templates, one per knowledge delivery (tool / inline / unaided, ADR-0066) + suggestion chips
```

## Layers

| Layer | Reaches the LLM as | Typed loader |
|---|---|---|
| `system` | Blocks of the host system prompt, in numeric order, capability-gated | `buildHostSystemPrompt({appBuilder, artifacts, knowledge?})` |
| `knowledge-base` | Tool results from `{{appBuilderToolName}}`; `00-summary.md` inline in the system prompt (excluded from search); the five-file core inline as system blocks for a tool-free brain (ADR-0066) | `searchKnowledge(query)` / `getKnowledgeSummary()` / `getInlineKnowledgeCore()` |
| `tool` | Tool + parameter descriptions in the request's tool list | per-tool exports |
| `skill` | Skill-builder prompts and the vendored skill-creator | `buildSkillBuilderPrompt(mode, ctx?)` |
| `template` | Tenant-rendered blocks (runtime data filled by the host) | template export + runtime render |
| `ui` | Client-composed USER messages (Playground) | ui exports |

## Assembly order (host system prompt)

1. `system/10-host-identity.md` — always.
2. `system/20-capability-file-creation.md` — iff artifacts enabled.
3. The 30-slot — iff app-builder enabled; ONE occupant per `knowledge` delivery (ADR-0066):
   - `'tool'` (default, byte-identical to before the seat): `system/30-app-builder-summary.md`
     + `knowledge-base/app-authoring/00-summary.md` (appended directly below, same block).
     `00-summary.md` is served ONLY here: it is excluded from `getKnowledgeBase()` and the
     `searchKnowledge` corpus because it duplicates KB content and would pollute retrieval.
   - `'inline'` (a pinned host brain that cannot call tools): `system/35-app-builder-inline.md`,
     then the five core KB files (`INLINE_KNOWLEDGE_CORE_FILES`: 10, 20, 30, 40, 80) each as
     its own block through the same separator. The WHOLE inline assembly plus the builder's
     fenced-HTML suffix (not just the core) must measure under `HOST_BUILDER_SYSTEM_MAX_BYTES`
     (44 KiB) on the host kit's own ruler — its `brains.test.ts` pins that and prints the
     measured bytes; the current figures live in `packages/knowledge/src/layers.ts`.
   - `'none'` (webllm — a 4,096-token window): `system/36-app-builder-unaided.md` alone.
   Neither tool-free layer names a tool; a test asserts it against the tool-name constants.
4. `system/40-app-response-format.md` — iff app-builder enabled.
5. `system/95-platform-desktop.md` — iff the caller passes `platform: 'desktop'`
   (TASK-20260812 P2). Appended LAST so a web assembly is a strict prefix of its desktop
   sibling; absent or `'web'` assembles byte-identically to the pre-seat shape (ADR-0012:
   a client's platform never changes mid-session, so the cached prefix stays stable).
6. Tenant blocks rendered from `templates/` (e.g. user identity) — runtime, optional.

The SCHEDULED-AGENT branch (`scheduledAgent: true`, TASK-20261010-host-broker PR-4) is checked
before every other seat and is exactly 1 + `system/50-scheduled-agent.md` (+ 5 on desktop): an
unattended *Ask <App>'s AI* turn that may look things up carries neither 45/40's JSON doctrine
nor an authoring layer. The caller appends the app's runtime contract as the END suffix.

Golden snapshots cover the gating matrix (the four capability combinations, the runtime
branch, and the two tool-free deliveries); any edit to these files shows up in the golden
diff — that diff IS the blast radius review.

## Editing safely

**Mandatory header.** Every file here (EXCEPT vendored `skills/skill-creator/**`) starts
with the header comment — `layer` / `destination` / `blast-radius` / `source`. A walking
test fails on violations. Update `destination` when you move where the text is injected.

**Headings are retrieval-load-bearing.** `##`/`###` headings in `knowledge-base/` are split
points and keyword targets for `searchKnowledge`. Renaming, merging, or demoting a heading
changes what the LLM retrieves. Do not reformat casually; a test asserts heading stability.

**Placeholders — never retype wire literals.** The strict renderer resolves double-brace
placeholders from `packages/protocol` at load time; an unknown placeholder is an error, and
tests assert sources contain placeholders rather than literals:

| Placeholder | Renders to |
|---|---|
| `{{envelopeTag}}` | the app-request chat-envelope tag (`SNUG_APP_REQUEST_TAG`) |
| `{{appBuilderToolName}}` | the app-builder tool name (underscore form — MCP hosts reject dots) |
| `{{cdnAllowlist}}` | the fixed `CDN_ALLOWLIST`, joined |
| `{{protocolVersion}}` | `PROTOCOL_VERSION` (the wire `v` value) |
| `{{maxArtifactBytes}}` | `LIMITS.MAX_ARTIFACT_BYTES`, human-readable (e.g. `5 MB`) |
| `{{maxFrameKiB}}` | `LIMITS.MAX_FRAME_BYTES`, human-readable (e.g. `256 KiB`) |
| `{{maxParseFailures}}` | `LIMITS.MAX_PARSE_FAILURES` |
| `{{rawExcerptChars}}` | `LIMITS.RAW_EXCERPT_CHARS` |
| `{{frameType:<key>}}` | a `FRAME_TYPES` literal, e.g. `{{frameType:appMessage}}` |

**Untrusted text rides inside a named block.** A prompt that carries text the host did not
write — the app's code or map, a tool's output, the user's words — puts each such placeholder
alone on its own line inside a tag pair (`<app_map>`, `<user_request>`, …) and says, in the
prompt, that the block is data. Whoever fills it replaces a `<` that would open or close ANY of
the prompt's blocks, so a value can neither end its block nor forge another.

**A block is a paragraph, and so is its lead-in.** In a prompt the playground fills
(`fillWorkspacePrompt`: `app-workspace`, `app-workspace-text`, `builder-handoff`, `builder-follow-up`) a data block
is a paragraph of its own — the tag, the placeholder, the closing tag — and the paragraph
directly above it says what the block holds. When there is nothing to put in a slot, both are
left out: an empty slot renders nothing, never a heading over "(none)". So a lead-in carries no
placeholder and nothing the rest of the prompt needs, and two blocks never share one.

**A `[key] ` paragraph is kept for that key alone.** Where the host must say ONE of several
things — why a handoff happened — each wording is a paragraph that opens with its key in square
brackets (`[cut] Why: …`). The filler keeps the paragraph whose key the caller names, without
the key, and drops the others; a key with no paragraph is an error. The wordings stay here, in
the store, and the caller passes only the key.

**Runtime placeholders are triple-brace.** `{{{userName}}}`-style placeholders (see
`templates/user-identity.md`, `ui/build-app-prompt.md`) are IGNORED by the strict renderer
and substituted at runtime by the host/client with instance data. Repo files carry only the
template; real names/tones/ideas never enter the repo (ADR-0004).

**Copy-exactly code is contract.** The hook code in
`knowledge-base/app-authoring/20-html-template.md` is the SDK reference implementation — a
sync test locks it to `packages/sdk`. Never edit one side alone.

**How goldens catch you.** Content edits re-render into golden assembly snapshots and KB
section snapshots. A failing golden is not an obstacle — read the diff, confirm the blast
radius is intended, then update the snapshot in the same PR.

## Evals (next phase)

The prompt-eval harness will address prompts by their stable paths in this tree — keep file
paths stable; prefer editing content over renaming files. If a rename is unavoidable,
update loaders, goldens, and this README in the same change.

## External references

Read before authoring or restructuring anything in this tree — these are upstream guidance,
not Snug rules, so where they conflict with a hard constraint (C1–C5) or ADR-0004, this repo
wins. Treat them as the default technique unless there is a recorded reason to deviate.

| Reference | Use it for |
|---|---|
| [Anthropic — Best practices for prompt engineering](https://claude.com/blog/best-practices-for-prompt-engineering) | Authoring or revising any prompt layer here: system blocks, tool + parameter descriptions, KB sections, skill prompts. The canonical technique reference for this repo. |

Anything added to this table should be durable guidance a future session would want at
Gate 2 — not a one-off article. Version-specific or model-specific advice belongs in the
prompt file it applies to, next to the text it explains.
