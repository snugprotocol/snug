// BuilderModelSelect.tsx — the build page's model selector (TASK-20260821 AC12).
//
// The owner's ask: the same control the app run header has, on the build page. Two
// states, one component:
//
//   THREAD ATTACHED TO AN APP — this IS the app's selector: the ordinary `ModelSelect`
//   over the attached app id, so a pick here and a pick on the run header are one row.
//
//   FRESH THREAD (no app yet) — a session-scoped pending pick (`state/builderModel.ts`)
//   that routes the build turns and becomes the new app's pin on install. Rendered for
//   byok and the ChatGPT plan (TASK-20261023-siwc-chatgpt-plan: the ACCOUNT's models, a
//   pick carrying `provider: 'chatgpt'` as its family — ADR-0078 §6): local mode's fresh
//   threads follow the global default (an Ollama pick is already a Settings concern),
//   subscription's provider lives hub-side, and the webllm/demo brains override the mode
//   entirely (rule 2 of ModelSelect).
//
// On the key option the groups are `ModelSelect`'s own (`byokModelGroup`, `byokInheritLabel`): the
// account's Claude models in its order, asked for when this picker first renders, a pick the list
// lacks kept visible and selected, and a list that could not be fetched named in the list itself by
// `failure.message` as page state holds it (TASK-20261221-claude-key-models, AC4/AC5).

import { useId } from 'react';
import type { ReactElement } from 'react';

import { useAnthropicModels } from '../state/anthropicModels.js';
import { setBuilderPick, useBuilderPick, type BuilderPick } from '../state/builderModel.js';
import { chatgptModelView, useChatgptPlan } from '../state/chatgptPlan.js';
import { CHATGPT_DEFAULT_CHOICE, ChatgptModelOptions } from '../ui/ChatgptModelOptions.js';
import {
  KEYED_PROVIDERS,
  useByokKeyPresence,
  useChatgptModel,
  useMode,
  useProvider,
  useProviderModels,
  type ByokProvider,
  type KeyedProvider,
} from '../state/mode.js';
import { useBrain } from '../state/webllm.js';
import { ByokGroupOptions, byokInheritLabel, byokListNote, byokModelGroup, ModelSelect } from './ModelSelect.js';

const INHERIT_CHOICE = '';

export interface BuilderModelSelectProps {
  /** The app this build thread is attached to, when one exists. */
  attachedAppId?: string;
}

export function BuilderModelSelect({ attachedAppId }: BuilderModelSelectProps): ReactElement | null {
  const brain = useBrain();
  const mode = useMode();
  const provider = useProvider();
  const pick = useBuilderPick();
  const plan = useChatgptPlan();
  const planDefault = useChatgptModel();

  if (attachedAppId !== undefined) return <ModelSelect appId={attachedAppId} />;

  if (brain.kind !== 'settings') return null;

  // ---- CHATGPT PLAN: the account's models (D6), the one option list (ST2); the pick's family is the plan's. ----
  if (mode === 'chatgpt') {
    const own = pick?.provider === 'chatgpt' ? pick.model : undefined;
    const view = chatgptModelView(plan, planDefault, own);
    if (view.models.length === 0) return null;
    return (
      <label className="app-model-select">
        <span className="visually-hidden">model for this build</span>
        <select
          data-testid="builder-model-select"
          value={own ?? CHATGPT_DEFAULT_CHOICE}
          title="which model builds this app on your ChatGPT plan — it becomes the app’s model when it installs"
          onChange={(event) => {
            const value = event.target.value;
            setBuilderPick(value === CHATGPT_DEFAULT_CHOICE ? undefined : { provider: 'chatgpt', model: value });
          }}
        >
          <ChatgptModelOptions view={view} value={own ?? CHATGPT_DEFAULT_CHOICE} />
        </select>
      </label>
    );
  }

  if (mode !== 'byok' || provider === 'mock') return null;
  // Its own component, so the Claude list is asked for only where this arm renders.
  return <ByokBuilderModelSelect provider={provider} pick={pick} />;
}

/** The key option's fresh-thread select: provider-labelled groups over every keyed provider. */
function ByokBuilderModelSelect({ provider, pick }: { provider: ByokProvider; pick: BuilderPick | undefined }): ReactElement | null {
  const keys = useByokKeyPresence();
  const providerModels = useProviderModels();
  // The account's Claude models, asked for on this picker's first render (the store's gate decides).
  const claude = useAnthropicModels();
  const noteId = useId();

  // A pick of another family (a chatgpt pick left from a mode switch) is not this thread's pick (ADR-0078 §6).
  const byokPick = pick !== undefined && pick.provider !== 'chatgpt' ? pick : undefined;

  const defaultProvider: KeyedProvider = provider === 'openai' ? 'openai' : 'anthropic';
  // A pick the offered list lacks (made before the account's list landed, or under an earlier key)
  // still routes, so it stays listed and selected in its own group — never shown as "default".
  const groups = KEYED_PROVIDERS.filter((p) => keys[p]).map((p) => byokModelGroup(p, claude, byokPick?.provider === p ? byokPick.model : undefined));
  if (groups.length === 0) return null;
  // Why the Claude list is not a fresh one from the account — the group's own last row says it too.
  const listNote = byokListNote(groups);

  return (
    <label className="app-model-select">
      <span className="visually-hidden">model for this build</span>
      <select
        data-testid="builder-model-select"
        value={byokPick === undefined ? INHERIT_CHOICE : `${byokPick.provider}:${byokPick.model}`}
        title="which model builds this app — it becomes the app’s model when it installs"
        {...(listNote !== undefined ? { 'aria-describedby': noteId } : {})}
        onChange={(event) => {
          const value = event.target.value;
          if (value === INHERIT_CHOICE) {
            setBuilderPick(undefined);
            return;
          }
          const split = value.indexOf(':');
          setBuilderPick({ provider: value.slice(0, split) as ByokProvider, model: value.slice(split + 1) });
        }}
      >
        <option value={INHERIT_CHOICE}>{byokInheritLabel(defaultProvider, providerModels[defaultProvider], claude)}</option>
        {groups.map((group) => (
          <ByokGroupOptions key={group.provider} group={group} />
        ))}
      </select>
      {listNote !== undefined ? (
        <span className="visually-hidden" role="status" id={noteId} data-testid="builder-model-list-note">
          {listNote}
        </span>
      ) : null}
    </label>
  );
}
