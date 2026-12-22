// claudeKeyCopy.ts — the words the Claude key option's pickers add, in ONE home
// (TASK-20261221-claude-key-models, plan §9). Settings' Anthropic rows, the brain chip's popover, the
// per-app model pin and the builder's model select all say these, so a model the account does not
// list, a list that is not the account's and the level that sends nothing read the same everywhere.
// Pinned per key in `claudeKeyCopy.test.ts`.
//
// ONE RULE LIVES HERE TOO (`claudeUnlistedSuffix`): "(not on your account)" is a claim about what an
// ACCOUNT offers, so it is made only over the account's own list for the key the file holds now.
// Over the reviewed catalogue nobody knows what the account has, and the same id is only "(not
// listed)". Every surface asks the rule; none says the claim on its own (pinned by a source scan).
//
// WHAT IS NOT HERE: why a list failed. That sentence is page state — the adapter's fixed sentence for
// what Anthropic answered, or the page's own for a key it never sent (`state/anthropicModels.ts`) —
// and every surface shows `failure.message` as it stands, deciding anything else by `failure.code`.
// Nothing here restates one, and nothing anywhere matches on its text.

import type { AnthropicModelView } from '../state/anthropicModels.js';

export const CLAUDE_KEY_COPY = {
  /**
   * After a chosen model id the ACCOUNT's own list does not have. A claim about the account: said only
   * over that list — see `claudeUnlistedSuffix`. The model stays selectable and still routes.
   */
  unlisted: '(not on your account)',
  /**
   * After a chosen model id the list on screen lacks while that list is NOT the account's (the
   * reviewed catalogue): a fact about the list, and no word about the account. The run header's own
   * words for the same thing in every other mode. The model stays selectable and still routes.
   */
  notListed: '(not listed)',
  /** Beside the reviewed catalogue, offered because the account's list could not be fetched. */
  catalogue: 'showing Snug’s standard Claude models — not from your account.',
  /** Beside this session's last list, kept after a refresh failed. */
  stale: 'showing the models your account listed earlier in this session — not refreshed.',
  /** The same two facts in a select's group label, where a sentence does not fit. */
  catalogueGroup: 'not from your account',
  staleGroup: 'listed earlier',
  /** While the first answer for a key is on its way, and through a retry the user asked for. */
  loading: 'asking Anthropic for your models…',
  /** The act beside a list Anthropic could not be reached for. */
  retry: 'try again',
  /** The level that sends nothing: the model's own default applies, and the API names none. */
  levelDefault: 'model default',
  /**
   * Under the Anthropic key field (AC9; ADR-0083 quotes the sentences this rests on). Worded from
   * Anthropic's own help article — "Monthly API credits for Max, Ultra, and Team plans",
   * support.claude.com/en/articles/17154008 — as re-read on 2026-12-21, in its terms, and promising
   * nothing it does not: no amount, no eligibility, no word about a plan's own limits. Before
   * rewording, re-read the article; if it no longer says this, the line goes.
   */
  planCredits:
    'Max, Ultra and Team plans include monthly credits for the Claude Platform. once you link a Claude Console organization to your plan, a key from that organization draws from them.',
} as const;

/**
 * What follows a chosen model id the list on screen does not have. "(not on your account)" only when
 * that list IS the account's own for the key the file holds now — the list this page fetched this
 * session: fresh, being refreshed, or kept after a refresh failed (`fromAccount`; the store drops the
 * list the moment the key changes, so a previous key's list is never the one on screen). While the
 * catalogue is on screen — no key, no answer yet, a first fetch that failed — nobody knows whether
 * the account has the model: it is "(not listed)", and nothing is said about the account.
 */
export function claudeUnlistedSuffix(view: Pick<AnthropicModelView, 'fromAccount'>): string {
  return view.fromAccount ? CLAUDE_KEY_COPY.unlisted : CLAUDE_KEY_COPY.notListed;
}

type ListStanding = Pick<AnthropicModelView, 'failure' | 'stale'>;

/**
 * What to say about WHICH list is offered while a fetch has failed (`failure.message` says why):
 * this session's earlier list, or else the catalogue. Nothing while no fetch has failed.
 */
export function claudeListNote(view: ListStanding): string | undefined {
  if (view.failure === undefined) return undefined;
  return view.stale ? CLAUDE_KEY_COPY.stale : CLAUDE_KEY_COPY.catalogue;
}

/** The same, short — for the Anthropic group's label inside a select. */
export function claudeGroupNote(view: ListStanding): string | undefined {
  if (view.failure === undefined) return undefined;
  return view.stale ? CLAUDE_KEY_COPY.staleGroup : CLAUDE_KEY_COPY.catalogueGroup;
}
