// claudeKeyCopy.ts — the words the Claude key option's pickers add, in ONE home
// (TASK-20261221-claude-key-models, plan §9). Settings' Anthropic rows, the brain chip's popover, the
// per-app model pin and the builder's model select all say these, so a model the account does not
// list, a list that is not the account's and the level that sends nothing read the same everywhere.
// Pinned per key in `claudeKeyCopy.test.ts`.
//
// WHAT IS NOT HERE: why a list failed. That sentence is page state — the adapter's fixed sentence for
// what Anthropic answered, or the page's own for a key it never sent (`state/anthropicModels.ts`) —
// and every surface shows `failure.message` as it stands, deciding anything else by `failure.code`.
// Nothing here restates one, and nothing anywhere matches on its text.

import type { AnthropicModelView } from '../state/anthropicModels.js';

export const CLAUDE_KEY_COPY = {
  /** After a chosen model id the offered list does not have. It stays selectable and still routes. */
  unlisted: '(not on your account)',
  /** Beside the reviewed catalogue, offered because the account's list could not be fetched. */
  catalogue: 'showing Snug’s standard Claude models — not from your account.',
  /** Beside this session's last list, kept after a refresh failed. */
  stale: 'showing the models your account listed earlier in this session — not refreshed.',
  /** The same two facts in a select's group label, where a sentence does not fit. */
  catalogueGroup: 'not from your account',
  staleGroup: 'listed earlier',
  /** While the first answer is on its way. */
  loading: 'asking Anthropic for your models…',
  /** The act beside a list Anthropic could not be reached for. */
  retry: 'try again',
  /** The level that sends nothing: the model's own default applies, and the API names none. */
  levelDefault: 'model default',
} as const;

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
