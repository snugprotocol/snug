// ChatgptModelOptions — the `<option>`s of every model `<select>` on the ChatGPT plan, rendered ONCE
// (TASK-20261023-siwc-chatgpt-plan D6, AC8; Gate 5 ST2). Settings' default-model select, the brain
// chip's popover, the run header's per-app selector and the build page's selector all list the same
// thing — the ACCOUNT's models in the server's order by display name (never a catalogue of ours), the
// inherit option first with the ONE default label, and a chosen id the plan no longer lists kept
// visible and selected as "<id> (not on your plan)" (Rule 3: never silently "default") — and used to
// build it four times with three drifting default labels. The view comes from `chatgptModelView`; the
// `value` is the select's own, so the unlisted option appears only for the id that is actually selected.
//
// The markup itself is `AccountModelOptions` — the provider-neutral list the Claude key option renders
// too (TASK-20261221-claude-key-models) — given the plan's own default label and its own words for an
// unlisted id. What this renders is byte for byte what it rendered before (`accountModelOptions.test.tsx`).

import type { ReactElement } from 'react';

import { chatgptDefaultLabel, type ChatgptModelView } from '../state/chatgptPlan.js';
import { ACCOUNT_DEFAULT_CHOICE, AccountModelOptions } from './AccountModelOptions.js';

/** The inherit option's value — empty, so it can never collide with a model id. */
export const CHATGPT_DEFAULT_CHOICE = ACCOUNT_DEFAULT_CHOICE;

export interface ChatgptModelOptionsProps {
  view: ChatgptModelView;
  /** The select's current value: a model id, or `CHATGPT_DEFAULT_CHOICE` when inheriting. */
  value: string;
}

export function ChatgptModelOptions({ view, value }: ChatgptModelOptionsProps): ReactElement {
  return <AccountModelOptions models={view.models} defaultLabel={chatgptDefaultLabel(view)} unlistedSuffix="(not on your plan)" value={value} />;
}
