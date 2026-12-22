# 0083 — With a Claude key, the models and thinking levels are the account's own; the route verdicts as of 2026-12-21

- **Status:** accepted
- **Date:** 2026-12-21
- **Task:** TASK-20261221-claude-key-models
- **Amends:** [0036](0036-per-app-model-selection.md) (with an Anthropic key the pickers offer the account's list; the pinned catalogue is the fallback) · [0046](0046-multi-provider-byok-and-app-lifecycle-controls.md) §2 (a `providerEffort:anthropic` row beside `providerModel:anthropic`) · [0078](0078-chatgpt-plan-mode.md) §8 (the unattended rule also holds at the hidden frame and at a run delegated to the open app)
- **Relates to:** ADR-0014 (custody — unchanged), ADR-0059 (the brain that answered is disclosed), ADR-0067/0070 (each brain's level in its own words, never mapped), ADR-0071 §3–§4 (nothing switches vendor or mode on its own), ADR-0074 (scheduled steps), ADR-0077 (delegated runs)

## Context

The owner asked (2026-12-21) for a Claude sign-in like *Use my ChatGPT plan* (ADR-0078): sign in, then pick any model and thinking level the plan supports. What a third-party app may do with a Claude account is set by Anthropic's published pages, so they were read first. The working notes are `TASK-20261024-claude-plan` and its evidence files r1–r4 (a local branch, not merged). Every sentence quoted below was read again on the live page on **2026-12-21** for this record. This ADR records what those pages said on that date and what was built. It is not legal advice and makes no claim about why Anthropic wrote them.

**The verdicts.**

| Route | Verdict on 2026-12-21 | Anthropic's sentences |
|---|---|---|
| **Sign in with Claude** | Identity only. It gives an app a name and an email address — no use of Claude, no plan tier, no model list. | "You receive the name and email address that they approve, never their Claude credentials." · "Approving the sign-in doesn’t let your app use Claude on the user’s behalf or bill them." — https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude · "Linked Identity is an authentication method only." — https://www.anthropic.com/legal/linked-identity-terms · its scopes-and-claims page names no plan, subscription or model claim, and says of the access token "Sign-in doesn’t use it: the ID token carries the person’s details." — https://platform.claude.com/docs/en/manage-claude/oauth-apps/sign-in-with-claude-scopes-tokens-and-claims |
| **Linked billing** | Pays from the customer's Claude API organization, through the app's back end. Never a subscription, and never the plans' monthly credits. | "Linked billing lets your customers pay for the Claude usage in your product through their own Claude organization." · "A customer can be billed this way only if their Claude organization pays Anthropic directly for its API usage, through prepaid credits or invoiced billing." · "An organization that has only a Claude subscription can’t link your app." · "From then on, your back end sends Acme’s Claude API requests as your app’s operator service account, a non-human account in your Claude organization." — https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing · the terms exclude "any Claude.ai, Claude for Work, or other subscription or plan account" — https://www.anthropic.com/legal/linked-billing-terms · the monthly credits "don’t apply to" "Claude usage in third-party apps that’s billed through linked billing" — https://support.claude.com/en/articles/17154008 |
| **Plan credentials in a third-party app** (an app holding or routing through a Claude.ai or Claude Code sign-in) | Not permitted unless Anthropic has approved it beforehand. The legal page's first two sentences carry no condition; the Agent SDK page's begins "Unless previously approved". Neither page says how approval is obtained; the legal page names one contact, for questions: "contact sales". | "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." · "Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow." · "For questions about permitted authentication methods for your use case, please contact sales." — https://code.claude.com/docs/en/legal-and-compliance · "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." — https://code.claude.com/docs/en/agent-sdk/overview |
| **The user's own API key** | The sanctioned path. A key from the organization a Max, Ultra or Team subscriber linked to their plan also draws from that plan's monthly credits. | "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider." · "This does not restrict how customers provision and manage their own API keys or third-party inference provider credentials" — https://code.claude.com/docs/en/legal-and-compliance · "Max, Ultra, and Team plans include monthly credits for the Claude Platform." · "Everyone with an API key in the linked organization draws from the same balance." — https://support.claude.com/en/articles/17154008 |

The Sign in with Claude and Linked billing pages both carry a Beta Service warning. A fifth route — the user's own Claude Code CLI as the desktop's brain — is not built: the evidence (r1, r2) found no sentence that clearly admits it, and the owner's written inquiry to Anthropic has not been sent. "Sign in with Anthropic" is not among the button phrases Anthropic lists (they name Claude; evidence r4).

So the premise of the ask — sign in, and the plan's models follow — does not hold on any route these pages admit without Anthropic's prior approval.

## Decision

1. **No sign-in is built. The key is the Claude option, improved.** The owner's ruling (2026-12-21, verbatim): "Answer to task 1 Q1: option (c), the improved key-based Claude option (account-fetched model list plus thinking levels for the existing Anthropic key option), as you recommended." No OAuth client, no token custody and no sign-in button for Claude exist in this repo. Linked billing and the Claude Code route stay the owner's open decisions (`docs/next-steps.md`).

2. **What reopens the question.** Any one of: (a) Anthropic publishes a way for a third-party app to spend a user's plan, or Sign in with Claude gains a scope or claim that carries a plan, its tier or its models; (b) Anthropic answers the owner's inquiry about the Claude Code route in writing; (c) a sentence quoted above changes — re-read the pages before any design that rests on them; (d) Linked billing admits an app with no back end, or the owner decides Snug operates one (that changes the custody statement of ADR-0014 and ADR-0078 §2 and needs its own ADR); (e) help article 17154008 stops saying that a key in the linked organization draws from the monthly credits — then decision 11's line is removed.

3. **The model list comes from the account.** `GET https://api.anthropic.com/v1/models`, every page, in the API's order, labelled by `display_name` (`listAnthropicModels`, `packages/adapters`). The page keeps the list in memory only, under a generation counter that every saved Anthropic key and every file swap bumps; the key is read at fetch time and never held, and no hash of it is kept (`state/anthropicModels.ts`). A person's choice of model and level travels with their file (`providerModel:anthropic`, `providerEffort:anthropic`); the list does not (ADR-0078 §6's line between a preference and an account fact).

4. **No egress at boot.** Anthropic is asked for the list on four occasions and no other: a saved key (debounced), Settings opening, a model menu being opened (the chip's popover, an app's run page, the build page), and an attended send that finds nothing asked yet for the key. The hub and the chip at rest ask nothing; a page reloaded onto a model menu asks once, because the user opened that surface. The gate is in the store: no request unless the mode is the key option, the brain is the file's own, an Anthropic key is present and the platform shows brain settings.

5. **Thinking levels in Anthropic's words.** The choices are the `capabilities.effort` levels the chosen model marks supported, plus "model default", which sends nothing. A model with no supported level has no control. No level is mapped to or from another brain's vocabulary (ADR-0070).

6. **Request parameters follow the model's capabilities, never its id.** One pure function (`anthropicRequestParams`) turns a model and a level into `output_config.effort`, plus `thinking: {type: "adaptive"}` only where the model marks adaptive thinking supported. It never produces `budget_tokens`, `enabled`, `disabled`, sampling parameters, prefill or a forced `tool_choice`. `max_tokens` is clamped to the model's own ceiling from the list. The list call sends API version `2026-10-21`; the Messages call stays on `2023-06-01` (moving it is its own task).

7. **Thinking blocks are replayed inside a tool loop.** The reply's `thinking` and `redacted_thinking` blocks go back unchanged and in order with the tool results, for every Anthropic turn, level chosen or not. They are opaque provider content: carried only by the loop that produced them, never persisted, never replayed from history or to another model, and shown in the inspector as a one-line marker. Consequence for later work: inside a running loop the earlier messages must be sent back as they were — a harness that trims or rewrites them mid-loop must drop that loop's blocks whole.

8. **A refusal is a named result, and nothing answers in its place.** `stop_reason: "refusal"` is `MODEL_REFUSED`, with one sentence, the partial text kept, not retried. The owner's ruling (2026-12-21, relayed verbatim, on two open points): "Keep both as is" — (i) Anthropic's server-side refusal fallback stays off for the key option, so a declined turn is never answered by a model the user did not pick (ADR-0071); (ii) decision 11's line stays.

9. **Key failures have one vocabulary.** From the list and from a send alike: 401 is `ANTHROPIC_KEY_REJECTED`, 403 is `ANTHROPIC_KEY_NOT_PERMITTED`, each with one fixed sentence and no provider text; a list that fails any other way is `ANTHROPIC_MODELS_UNAVAILABLE`; any other failing status of a send stays `HOST_ERROR` with the scrubbed, capped message. A key no transport can carry is the page's own `ANTHROPIC_KEY_UNSENDABLE` — Anthropic did not reject what it never saw. Surfaces switch on the code and show the sentence as it stands. A failed list is named where the user is looking, with this session's earlier list or else the reviewed catalogue offered and labelled; the chosen model still routes, and nothing switches vendor or mode.

10. **Unattended turns send no level.** A level a person picked is for the turns that person is waiting on. Four seats send none on a key (the model's own default): the scheduled step without tools, the scheduled agent, the hidden frame — always, including a fetch the chat asked of it — and the visible frame for the window of a run the user did not start (ADR-0077 §2). An unattended send starts no list either. **The same fix for the ChatGPT plan:** its last two seats did not yet run on the model's default level, as ADR-0078 §8 (amended 2026-10-24: "for EVERY unattended path") says they must; they do now.

11. **One line for Max, Ultra and Team subscribers**, under the Anthropic key field, worded from help article 17154008 as read on 2026-12-21 and pinned by test: "Max, Ultra and Team plans include monthly credits for the Claude Platform. once you link a Claude Console organization to your plan, a key from that organization draws from them." It rests on the two sentences quoted in the table and on "To claim your credit, you link a Claude Console organization to your plan." It names no amount, no eligibility rule and nothing about a plan's own limits; the article says the credits are "Separate from your plan limits."

12. **The key's boundary is unchanged, on one more endpoint (C1).** The key goes to `https://api.anthropic.com` only, from the host page; the list call has no base-URL option; a redirect is refused on both calls and both transports; every provider string passes one scrub before it can reach a failure. The security record is threat model v3.15 (R-135 … R-137).

## Accepted and not mitigated

- **The fixtures are transcribed from the documentation, not recorded** — recording needs a real key in an agent's hands, which C1 forbids. Three things are confirmed only by the owner's walk with a real key: the browser's cross-origin call to the models endpoint, which API versions return `capabilities`, and `output_config` on the Messages call under `2023-06-01`. A failure of any of them is the named `ANTHROPIC_MODELS_UNAVAILABLE` with the labelled catalogue, or a turn sent with no level.
- **The key scrub is a value scrub with known blind forms** (R-135), including an upper-cased echo of a key with no run of six characters free of lower-case letters.
- **An organisation-level 401 or 403 reads as a key failure.** Telling them apart would mean forwarding provider text.
- **A user's own click inside a delegated run's window is sent with no level** — the over-attribution ADR-0077 §4 already accepts.
- **The list is per page.** Two windows ask separately; a reload asks again when a picker opens or an attended turn is sent.

## Alternatives considered

- **Sign in with Claude as identity only.** Rejected: it would add an account and a consent screen and change nothing an app can do.
- **Linked billing now.** Not taken: it needs a back end holding customers' tokens, which the custody statement excludes today; it serves API organizations, not subscriptions. Open, the owner's.
- **Drive the user's own Claude Code CLI.** Not built without a written answer. Open, the owner's.
- **Hold a Claude.ai or Claude Code token.** Forbidden by the sentences above.
- **Keep the pinned catalogue and add a free-text level.** Rejected: the catalogue goes stale (ADR-0036's own consequence), and a level or parameter a model rejects is a 400.
- **Decide parameters per model id.** Rejected: a table of ids is the catalogue again; the capability tree is what the API publishes.
- **Persist the list in the user file.** Rejected: it is a fact about an account on a day, not a preference.
- **Turn on Anthropic's server-side refusal fallback.** Rejected by the owner; it also cannot be detected from the Models API.
- **`@anthropic-ai/sdk`.** Rejected: the adapters are dependency-free over an injected fetch (dependency policy).
- **Record fixtures with a real key.** Rejected: C1.
- **Leave the monthly-credits line out.** Rejected by the owner; it stays while the article says what it says.

## Consequences

- The Claude key option and the ChatGPT plan now offer the same two controls in the same places — Settings, the brain chip, the per-app pin, the builder's select — each from its own account, in its own vendor's words.
- Every Anthropic tool loop keeps its reasoning between legs, where it was silently dropped before on models that think by default.
- The hub's `/invoke` builds the same adapter, so it gains the replay, the refusal result and the scrub with no server change.
- A saved Anthropic key is sent to Anthropic on one more occasion than a turn; the privacy table says when.
- Two documents now need re-reading at each release that ships this option: the Models API's field set and help article 17154008.
