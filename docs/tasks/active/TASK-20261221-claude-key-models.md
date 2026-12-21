# TASK-20261221-claude-key-models: with a Claude key, pick any model and thinking level your account offers

- **Status**: draft
- **Owner**: Jeetu (conductor session: Fable 5.2)
- **Risk tier**: medium (`packages/adapters`, playground logic; a key is used on one more endpoint, so C1 negative tests apply — auto-escalate to High if the plan must touch `packages/auth`, `packages/protocol` or `packages/runner`)
- **Branch**: `feat/TASK-20261221-claude-key-models` (worktree `/Users/jeetu/SnugProtocol/snug-claude-key-models`, off `origin/main` @ `d02e433`)
- **Packages touched**: TBD at Gate 2 — expected `packages/adapters`, `apps/playground`, `apps/host` (kit stubs only if its gates ask), `docs/`
- **Spec impact**: expected none (no `packages/protocol` schema change) — confirmed at Gate 2
- **Related**: `TASK-20261024-claude-plan` (branch `feat/TASK-20261024-claude-plan`, local only: the route evidence r1–r4 and the owner's answer); ADR-0036/0046 (per-app pins), ADR-0059 (the brain that answered is disclosed), ADR-0067/0070 (model and thinking level in the brain's own words; no fixed catalogue), ADR-0071 §3–§4, ADR-0074 (scheduled steps), ADR-0078 (the ChatGPT plan mode — the UX this mirrors); `TASK-20261221-proven-updates` (in flight on its own branch; both edit `apps/playground/src/agent/{builder,useBuilderChat}.ts` and the docs indexes — the second to merge rebases)

## Spec (what & why)

**The ask and what it became.** The owner asked (2026-12-21) for "Sign in with Anthropic" like "Use my ChatGPT plan": sign in, then pick any model and thinking level the plan supports, on every surface. The documents read that day (evidence r4 in `TASK-20261024-claude-plan`) show Anthropic's new *Sign in with Claude* is identity only — no model access, no plan tier, no model list — and that spending a Pro/Max plan from a third-party app stays forbidden. The owner chose option (c): *"the improved key-based Claude option (account-fetched model list plus thinking levels for the existing Anthropic key option)"*.

**What this delivers.** The Claude half of the experience the ChatGPT plan has, on the credential Anthropic does sanction for third-party apps — the user's own API key (which is also how Max and Team subscribers spend their plan's monthly API credits). After a key is saved, Snug asks the account which models it may use and what thinking levels each one offers, and the user picks a model and a level in the same places the ChatGPT plan offers them. Today the key option shows a fixed catalogue and sends no thinking level at all.

**Facts the plan rests on** (from the Claude API reference bundled with this session, 2026-11 cache; re-verify against the live docs at Gate 2 — lesson 2026-10-23):
- `GET https://api.anthropic.com/v1/models` (and `/v1/models/{id}`) with `x-api-key` and `anthropic-version` lists the models a key may use; each has `id`, `display_name`, `created_at`, `max_input_tokens`, `max_tokens` and a `capabilities` tree with `supported` at every leaf — including `capabilities.thinking.types.{adaptive,enabled}` and `capabilities.effort.{low,medium,high,xhigh,max}`. The list is paginated.
- The thinking level is `output_config.effort`; thinking itself is `thinking: {type: "adaptive"}` on every current model except Haiku 4.5 (manual `budget_tokens`, no effort). `budget_tokens`, `thinking: {type: "disabled"}`, sampling parameters, assistant prefill and forced `tool_choice` each return a 400 on some current models — so "any model" means the adapter sends only what the chosen model's capabilities admit.
- With thinking on (the default on current models), a tool loop must pass the assistant's `thinking` blocks back unchanged with the tool results; several models also check that replayed history was not edited.
- `stop_reason: "refusal"` (HTTP 200) can end a turn on current models and must be read before `content`.

**Acceptance criteria** (each becomes at least one test):

1. **The model list comes from the account.** With an Anthropic key saved, the model choices are what `GET /v1/models` answers for that key (all pages), in the API's order, labelled with `display_name`; no fixed catalogue is consulted while a fetched list is available. The list refreshes when the key changes and when Settings opens.
2. **Thinking levels come from the model, in Anthropic's words.** For the chosen model the level choices are exactly the `capabilities.effort` levels marked supported, plus "model default" (nothing sent). A model with no supported level shows no level control. No level name is mapped to or from another brain's vocabulary (ADR-0070).
3. **The choice is sent correctly for every listed model.** A chosen level is sent as `output_config.effort` together with the thinking configuration that model's capabilities admit; a parameter a model rejects is never sent to it (pinned per capability shape with recorded fixtures, not per model id). A tooled turn with thinking on completes a tool round trip — thinking blocks are passed back unchanged. A turn that ends in `refusal` is a named result, not an empty reply.
4. **It appears wherever the ChatGPT plan's pickers do.** Settings (the key's own rows), the brain chip, the per-app model pin and the builder's model select offer the fetched models, and a level where one applies — on the web playground and on the desktop. A per-app pin keeps working within the key family (ADR-0078 §6's pin rule unchanged).
5. **Failure is honest and never reroutes.** A models fetch that fails (offline, a rejected key, a provider error) is named in the place the user is looking, the last fetched list (this session) or else the existing catalogue is offered labelled as not from the account, and a turn still routes to the model the user chose. A model id that is no longer in the account's list is shown as such and still routes. Nothing ever switches vendor or mode on its own (ADR-0071).
6. **The key stays where it is (C1).** The key is sent only to `api.anthropic.com`, from the host page, as today; it never appears in an error message, the inspector, a log, a settings row other than its own secret, an export or an app frame. Negative tests: a provider error body that echoes the key is scrubbed; the models fetch refuses a redirect.
7. **Unattended steps are modest.** A scheduled "ask the AI" step runs on the chosen model at the model's default level, never a level the user picked for interactive use (ADR-0078 §6's rule, generalised).
8. **The first-run path is one act.** Saving a valid key shows the account's models at once — no second step, no reload — with the model that was already configured (or the catalogue's default if it is in the list) selected; an invalid key says so before any chat turn does.
9. **The record is written.** An ADR records the route verdicts as of 2026-12-21 (Sign in with Claude is identity only; Linked billing needs a Snug back end and pays from an API organization; plan credentials stay forbidden; the key option is the sanctioned path) with the triggers that would reopen it, and one plain line in the key flow tells Max and Team subscribers that their plan's monthly API credits work here — worded from Anthropic's own help article re-read at build time, or left out and recorded if it cannot be re-verified.

**Out of scope**: any sign-in button, OAuth client or token custody for Claude; Linked billing (Route E) and a Claude-Code-driven desktop brain (Route B) — both remain the owner's open decisions in `TASK-20261024-claude-plan`; the hub server's (`apps/server`) environment-key adapter; the OpenAI key option; server-side refusal fallbacks unless the Models API lets them be capability-detected (else a next-steps line); a desktop release (its own explicit ask, ADR-0047).

## Plan

*(Gate 2 — written by the planning lane)*

## Slices

*(Gate 2)*

## Owner questions

Only [stop-list](../../engineering/PROCESS.md#when-the-agent-stops-for-the-owner) questions, one per line: `Q<k>.<n> (slice <k>): question | options | recommendation`. The owner's answer goes word for word under it. Every other choice is decided and recorded under Decisions.

## Decisions & surprises

- **Raw HTTP stays.** `packages/adapters` is DI-pure over an injected fetch (the desktop's native fetch, the browser's) and has no SDK dependency; this task extends that adapter rather than adding `@anthropic-ai/sdk` (deps policy in `docs/conventions.md`).
- **"Sign in with Anthropic" is not a label Anthropic permits** (the allowed button phrases name Claude), and no sign-in is built here at all.
- **Run in the planning session (owner's instruction, 2026-12-21)** — as recorded in `TASK-20261221-proven-updates`: this session plans and conducts; every slice runs in a fresh agent from saved state.

## Session journal (append-only, newest last)

### 2026-12-21 — conductor (fable) — spec
- Done: the owner's answer to Q1 of `TASK-20261024-claude-plan` recorded there; this task opened for option (c); spec written from the route evidence, the ChatGPT-plan map and the Claude API reference.
- State: draft. Gate 2 (plan + slices) is the next step, by a planning lane that reads the code.
- Next step: plan, then slices.
- Open questions: none for the owner.
