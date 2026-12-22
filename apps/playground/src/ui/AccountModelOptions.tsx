// AccountModelOptions — the `<option>`s of a model `<select>` over an ACCOUNT's own list, rendered
// once for every brain that has one (TASK-20261221-claude-key-models, plan §8). The ChatGPT plan's
// list (`ChatgptModelOptions`, now a wrapper over this) and the Claude key option's list are the same
// shape: the inherit option first with the caller's one default label, the account's models in the
// order the account gave them, by display name, and a chosen id the list does not have kept visible
// and selected, marked with the caller's words (ModelSelect's Rule 3: never silently "default").
//
// A NAME IS TEXT. A display name comes from a network response; it is rendered as a text child and
// never as markup.

import type { ReactElement } from 'react';

/** The inherit option's value — empty, so it can never collide with a model id. */
export const ACCOUNT_DEFAULT_CHOICE = '';

export interface AccountModelOptionsProps {
  /** The models offered, in the order to list them. */
  models: readonly { id: string; name: string }[];
  /** The inherit option's whole label. */
  defaultLabel: string;
  /** What follows a chosen id the list lacks, e.g. "(not on your plan)". */
  unlistedSuffix: string;
  /** The select's current value: a model id, or `ACCOUNT_DEFAULT_CHOICE` when inheriting. */
  value: string;
}

export function AccountModelOptions({ models, defaultLabel, unlistedSuffix, value }: AccountModelOptionsProps): ReactElement {
  const unlisted = value !== ACCOUNT_DEFAULT_CHOICE && !models.some((model) => model.id === value) ? value : undefined;
  return (
    <>
      <option value={ACCOUNT_DEFAULT_CHOICE}>{defaultLabel}</option>
      {models.map((model) => (
        <option key={model.id} value={model.id}>
          {model.name}
        </option>
      ))}
      {unlisted !== undefined ? (
        <option value={unlisted}>
          {unlisted}
          {` ${unlistedSuffix}`}
        </option>
      ) : null}
    </>
  );
}
