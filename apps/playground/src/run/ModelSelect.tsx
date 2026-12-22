// ModelSelect.tsx — the per-app model picker in the run header (TASK-20260817), grown
// multi-provider for TASK-20260821: with keys for both Anthropic and OpenAI saved, the
// selector lists BOTH catalogs in provider-labelled groups, and picking a model
// implicitly picks its provider for this app (owner decision 2026-08-21).
//
// Three rules shape everything below (unchanged from the original):
//
// 1. INHERITING IS A VISIBLE STATE, not a blank. The first option is always the resolved
//    default — provider AND model — labelled as inherited, and it is what an un-picked
//    app shows. It is also the only way back after pinning.
//
// 2. IT RENDERS NOTHING WHERE A CHOICE WOULD BE A LIE. Under the webllm/demo brain the
//    configured mode is overridden entirely (ADR-0015); `mock` is the demo brain and
//    names no model at all.
//
// 3. IT NEVER HIDES WHAT THE APP IS ACTUALLY RUNNING. A stored model absent from the
//    catalog is still listed and selected; a pinned provider whose KEY is gone renders
//    with a "key missing" mark instead of being silently re-routed — the pin is honored
//    by routing, so the screen must say so (appModel.ts states the honesty rationale).
//
// VALUE ENCODING: byok options carry `provider:model` (model ids contain no colon in
// either catalog); local, subscription and the ChatGPT plan keep bare model ids — local has
// no provider concept, subscription's provider lives hub-side, and the plan has one provider,
// written as the pin's family (`provider: 'chatgpt'`).
//
// A PIN HAS A FAMILY (TASK-20261023-siwc-chatgpt-plan, ADR-0078 §6): a pin routes only in a mode
// of the family that made it (appModel.ts states the rule once). A pin from another family is
// ignored for routing and SAID here — "pinned for <mode> — not used here" — while the select
// shows what actually routes, the inherited default, and never offers the foreign pin as if it
// applied (Rule 3 kept honest in the other direction).
//
// THE CLAUDE KEY'S MODELS ARE THE ACCOUNT'S (TASK-20261221-claude-key-models, AC4/AC5): the Anthropic
// group lists what the account's own list says, in its order, by `display_name` (text from a network
// response — rendered as text), and the inherit label names the model a turn would really run on. The
// list is asked for when THIS picker first renders — the keyed arm is its own component, so a picker
// that renders nothing (another mode, the demo brain) mounts no ask. A list that could not be fetched
// is named IN the list it is about: `failure.message`, as page state holds it, is the Claude group's
// last row (a row that cannot be chosen) and the select's description for a screen reader. Not a
// note beside the control: this select sits in the run header's action cluster, where a standing
// sentence widened its label by 34 px and squeezed the next control at 375 px (measured in a real
// browser, 2026-12-21), on every app page for as long as the failure stood — for instance offline.
// In the list, the header's geometry is the same with and without a failure (pinned by
// `e2e/claude-key-models.spec.ts`). This session's earlier list or else the reviewed
// catalogue is offered, its group labelled as what it is; a pinned model the list lacks stays listed,
// selected and routed — marked "(not on your account)" only over the account's own list for a key
// that is there, and "(not listed)" over the catalogue (`claudeUnlistedSuffix`, the one rule: nobody
// knows what an account has until it has answered). OpenAI keeps the catalogue.

import { useId } from 'react';
import type { ReactElement } from 'react';

import { ANTHROPIC_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL, popularModelsFor } from '@snugprotocol/adapters';

import { anthropicModelView, byokModelOptions, useAnthropicModels, type AnthropicModelsState } from '../state/anthropicModels.js';
import { appPinFamily, pinFamilyApplies, setAppModel, setAppPin, useAppModel, useAppProvider } from '../state/appModel.js';
import { chatgptModelView, useChatgptPlan } from '../state/chatgptPlan.js';
import { CHATGPT_DEFAULT_CHOICE, ChatgptModelOptions } from '../ui/ChatgptModelOptions.js';
import { claudeGroupNote, claudeUnlistedSuffix } from '../ui/claudeKeyCopy.js';
import {
  KEYED_PROVIDERS,
  MODE_LABELS,
  useByokKeyPresence,
  useChatgptModel,
  useMode,
  useModel,
  useProvider,
  useProviderModels,
  type ByokProvider,
  type KeyedProvider,
} from '../state/mode.js';
import { useOllama } from '../state/ollama.js';
import { useBrain } from '../state/webllm.js';

export interface ModelSelectProps {
  /** The library id of the app whose header this is. */
  appId: string;
}

/** Sentinel for "use my default" — empty string, so it can never collide with a value. */
const INHERIT_CHOICE = '';

export const PROVIDER_LABELS: Record<KeyedProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI' };
export const ADAPTER_DEFAULTS: Record<KeyedProvider, string> = {
  anthropic: ANTHROPIC_DEFAULT_MODEL,
  openai: OPENAI_DEFAULT_MODEL,
};

const isKeyed = (value: string | undefined): value is KeyedProvider =>
  value === 'anthropic' || value === 'openai';

/**
 * The human label for an id — the account's `display_name` for a Claude model this page has a list
 * for, the catalog's label otherwise — or the id itself for anything unlisted. A surface that must
 * re-render when the list lands passes the `claude` state it subscribed to.
 */
export function labelFor(provider: KeyedProvider, id: string, claude?: AnthropicModelsState): string {
  return byokModelOptions(provider, claude).find((m) => m.id === id)?.label ?? id;
}

/** One `<optgroup>` of a keyed select: a provider's models under the provider's name. */
export interface ByokModelGroup {
  provider: KeyedProvider;
  label: string;
  options: { id: string; label: string }[];
  /** Why the Claude list is not a fresh one from the account — `failure.message`, shown as it stands. */
  note: string | undefined;
}

/** The rows of one group: its models, then — when its list failed — the sentence that says why, which cannot be chosen. */
export function ByokGroupOptions({ group }: { group: ByokModelGroup }): ReactElement {
  return (
    <optgroup label={group.label}>
      {group.options.map((option) => (
        <option key={option.id} value={`${group.provider}:${option.id}`}>
          {option.label}
        </option>
      ))}
      {group.note !== undefined ? <option disabled>{group.note}</option> : null}
    </optgroup>
  );
}

/**
 * A keyed provider's group for the per-app pin and the builder's select — ONE derivation, so the two
 * cannot list different models. The Anthropic group is the account's list when this page has it; a
 * `chosen` id the list lacks is appended (Rule 3), marked as not on the account ONLY when the list is
 * the account's own for a key that is there, and as not listed otherwise (the catalogue, a provider
 * whose key is gone, OpenAI); the group's label says when the provider's key is missing and when the
 * Claude list is not a fresh one from the account — and `note` then carries why.
 */
export function byokModelGroup(provider: KeyedProvider, claude: AnthropicModelsState, chosen: string | undefined, missingKey = false): ByokModelGroup {
  const options = byokModelOptions(provider, claude).map((m) => ({ id: m.id, label: m.label }));
  if (chosen !== undefined && !options.some((o) => o.id === chosen)) {
    const fromAccount = provider === 'anthropic' && !missingKey && claude.models !== undefined;
    options.push({ id: chosen, label: `${chosen} ${claudeUnlistedSuffix({ fromAccount })}` });
  }
  // A missing key is the group's own mark: no list was asked for, so there is no failure to name.
  const failure = provider === 'anthropic' && !missingKey ? claude.failure : undefined;
  const mark = missingKey ? 'key missing' : provider === 'anthropic' ? claudeGroupNote(anthropicModelView(claude, undefined)) : undefined;
  return { provider, label: mark === undefined ? PROVIDER_LABELS[provider] : `${PROVIDER_LABELS[provider]} (${mark})`, options, note: failure?.message };
}

/** The sentence a keyed select is described by while the Claude list it shows has failed — the group's own `note`. */
export function byokListNote(groups: readonly ByokModelGroup[]): string | undefined {
  return groups.find((group) => group.note !== undefined)?.note;
}

/**
 * The inherit option's label on the key option: the default provider and the model a turn would run
 * on there. For Claude that is the ONE derivation the adapter arm uses (the stored row, else the
 * catalogue's default when the account lists it, else the list's first), by the account's name for it.
 */
export function byokInheritLabel(provider: KeyedProvider, stored: string | undefined, claude: AnthropicModelsState): string {
  const model = provider === 'anthropic' ? anthropicModelView(claude, stored).defaultName : labelFor(provider, stored ?? ADAPTER_DEFAULTS[provider]);
  return `default (${PROVIDER_LABELS[provider]} · ${model})`;
}

export function ModelSelect({ appId }: ModelSelectProps): ReactElement | null {
  const brain = useBrain();
  const mode = useMode();
  const provider = useProvider();
  const globalModel = useModel();
  const ollama = useOllama();
  const storedModel = useAppModel(appId);
  const pinnedProvider = useAppProvider(appId);
  const plan = useChatgptPlan();
  const planDefault = useChatgptModel();

  // Rule 2. `brain.kind === 'settings'` is the only state where the configured
  // mode/provider actually decide the model (webllm and demo both override it).
  if (brain.kind !== 'settings') return null;
  if (mode === 'byok' && provider === 'mock') return null;

  // The pin's family against the mode (ADR-0078 §6; the stores this reads are the ones subscribed
  // above). A foreign pin is not THIS mode's pin: the arms below see no pin and say why.
  const family = appPinFamily(appId);
  const foreign = family !== undefined && !pinFamilyApplies(family, mode) ? family : undefined;
  const pinnedModel = foreign === undefined ? storedModel : undefined;
  // The UNSCOPED family (a pin with no provider row — a legacy BYOK pin, or a local one) belongs to no
  // one mode, so it is not called "local" here (G5-C10): the note names it neutrally.
  const foreignNote =
    foreign !== undefined ? (
      <span className="hint app-model-pin-note" data-testid="app-model-pin-note">
        {foreign === 'local' ? 'pinned for another mode — not used here' : `pinned for ${MODE_LABELS[foreign]} — not used here`}
      </span>
    ) : null;

  // ---- CHATGPT PLAN: the ACCOUNT's models, server order, display names (D6) — the one option list (ST2). ----
  if (mode === 'chatgpt') {
    const view = chatgptModelView(plan, planDefault, pinnedModel);
    return (
      <label className="app-model-select">
        <span className="visually-hidden">model for this app</span>
        <select
          data-testid="app-model-select"
          value={pinnedModel ?? CHATGPT_DEFAULT_CHOICE}
          title="which model this app thinks with on your ChatGPT plan — remembered for this app"
          onChange={(event) => {
            const value = event.target.value;
            setAppPin(appId, value === CHATGPT_DEFAULT_CHOICE ? undefined : { provider: 'chatgpt', model: value });
          }}
        >
          <ChatgptModelOptions view={view} value={pinnedModel ?? CHATGPT_DEFAULT_CHOICE} />
        </select>
        {foreignNote}
      </label>
    );
  }

  // ---- LOCAL: the Ollama list, bare values, model row only (unchanged behavior). ----
  if (mode === 'local') {
    const detected = ollama !== 'unknown' && ollama.running ? ollama.models : [];
    const known = detected.some((id) => id === pinnedModel);
    const shown =
      pinnedModel !== undefined && !known
        ? [...detected.map((id) => ({ id, label: id })), { id: pinnedModel, label: `${pinnedModel} (not listed)` }]
        : detected.map((id) => ({ id, label: id }));
    if (shown.length === 0) {
      return (
        <>
          <span className="hint" data-testid="app-model-empty">
            no local models — try <code>ollama pull llama3.2</code>
          </span>
          {foreignNote}
        </>
      );
    }
    const inheritLabel = globalModel === undefined ? 'default (endpoint’s choice)' : `default (${globalModel})`;
    return (
      <label className="app-model-select">
        <span className="visually-hidden">model for this app</span>
        <select
          data-testid="app-model-select"
          value={pinnedModel ?? INHERIT_CHOICE}
          title="which model this app’s LLM calls use — remembered for this app"
          onChange={(event) => {
            const value = event.target.value;
            setAppModel(appId, value === INHERIT_CHOICE ? undefined : value);
          }}
        >
          <option value={INHERIT_CHOICE}>{inheritLabel}</option>
          {shown.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        {foreignNote}
      </label>
    );
  }

  // ---- SUBSCRIPTION: single list for the active provider, bare values (unchanged) —
  //      the hub owns the provider, so a per-app provider row would claim a routing the
  //      /invoke body cannot express. ----
  if (mode === 'subscription') {
    const options = popularModelsFor(provider).map((m) => ({ id: m.id, label: m.label }));
    const known = options.some((o) => o.id === pinnedModel);
    const shown =
      pinnedModel !== undefined && !known ? [...options, { id: pinnedModel, label: `${pinnedModel} (not listed)` }] : options;
    const inherited = globalModel;
    const inheritLabel = inherited === undefined ? 'default (provider’s choice)' : `default (${inherited})`;
    return (
      <label className="app-model-select">
        <span className="visually-hidden">model for this app</span>
        <select
          data-testid="app-model-select"
          value={pinnedModel ?? INHERIT_CHOICE}
          title="which model this app’s LLM calls use — remembered for this app"
          onChange={(event) => {
            const value = event.target.value;
            setAppModel(appId, value === INHERIT_CHOICE ? undefined : value);
          }}
        >
          <option value={INHERIT_CHOICE}>{inheritLabel}</option>
          {shown.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        {foreignNote}
      </label>
    );
  }

  // ---- BYOK: its own component, so the Claude list is asked for only where this arm renders. ----
  return <ByokModelSelect appId={appId} provider={provider} pinnedModel={pinnedModel} pinnedProvider={pinnedProvider} foreignNote={foreignNote} />;
}

interface ByokModelSelectProps {
  appId: string;
  /** The resolved default provider — anthropic|openai here (`mock` rendered nothing). */
  provider: ByokProvider;
  /** This mode's pin, when the app has one. */
  pinnedModel: string | undefined;
  pinnedProvider: string | undefined;
  foreignNote: ReactElement | null;
}

/** BYOK: provider-labelled groups over every KEYED provider (AC13). */
function ByokModelSelect({ appId, provider, pinnedModel, pinnedProvider, foreignNote }: ByokModelSelectProps): ReactElement {
  const keys = useByokKeyPresence();
  const providerModels = useProviderModels();
  // The account's Claude models, asked for on this picker's first render (the store's gate decides).
  const claude = useAnthropicModels();

  const defaultProvider: KeyedProvider = isKeyed(provider) ? provider : 'anthropic';
  // The provider a legacy model-only pin (ADR-0036 era, no provider row) displays under:
  // the resolved default — which is exactly where its sends route.
  const pinProvider: KeyedProvider | undefined =
    pinnedModel === undefined ? undefined : isKeyed(pinnedProvider) ? pinnedProvider : defaultProvider;

  // Rule 3: a stored id outside the list still shows, inside its own provider group; a pinned
  // provider whose key is gone is still rendered, marked.
  const groups = KEYED_PROVIDERS.filter((p) => keys[p] || p === pinProvider).map((p) =>
    byokModelGroup(p, claude, p === pinProvider ? pinnedModel : undefined, !keys[p]),
  );
  const noteId = useId();
  const listNote = byokListNote(groups);

  return (
    <label className="app-model-select">
      <span className="visually-hidden">model for this app</span>
      <select
        data-testid="app-model-select"
        value={pinProvider === undefined || pinnedModel === undefined ? INHERIT_CHOICE : `${pinProvider}:${pinnedModel}`}
        title="which model this app’s LLM calls use — remembered for this app"
        {...(listNote !== undefined ? { 'aria-describedby': noteId } : {})}
        onChange={(event) => {
          const value = event.target.value;
          if (value === INHERIT_CHOICE) {
            setAppPin(appId, undefined);
            return;
          }
          const split = value.indexOf(':');
          const pickProvider = value.slice(0, split) as ByokProvider;
          setAppPin(appId, { provider: pickProvider, model: value.slice(split + 1) });
        }}
      >
        <option value={INHERIT_CHOICE}>{byokInheritLabel(defaultProvider, providerModels[defaultProvider], claude)}</option>
        {groups.map((group) => (
          <ByokGroupOptions key={group.provider} group={group} />
        ))}
      </select>
      {/* The same sentence for a screen reader, without opening the list: the select's description. */}
      {listNote !== undefined ? (
        <span className="visually-hidden" role="status" id={noteId} data-testid="app-model-list-note">
          {listNote}
        </span>
      ) : null}
      {foreignNote}
    </label>
  );
}
