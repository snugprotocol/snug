// effort.ts — the ONE read of the thinking level a send carries (TASK-20261221-claude-key-models,
// plan §7; ADR-0070: each brain's level in that brain's own words, never mapped between them).
//
// Two brains have a level a person can choose: the ChatGPT plan (`providerEffort:chatgpt`, OpenAI's
// words) and the Claude key option (`providerEffort:anthropic`, Anthropic's). Every send path — the
// app transport, the builder, the connection inferrer — reads it HERE, per send, by the route the turn
// is about to take, instead of each spelling its own mode test. Every other route (an OpenAI key, a
// local model, WebLLM, a host brain, the demo brain) carries no level.
//
// ASYNC FOR ONE REASON: a key turn on Anthropic first waits, bounded, for the account's model list
// (`anthropicModelsForSend`) — the level is sent only when the chosen model lists it, and the adapter
// arm reads the model's ceiling from the same list right after this returns. An ATTENDED turn that
// finds nothing asked yet for the key asks for the list itself, once per key generation — the first
// send after a reload must not drop a stored level because no picker happened to render — and the
// wait never outlasts its bound: a list that fails or never answers lets the turn go without a level.
// An UNATTENDED turn starts no list; it waits only for one already on its way (for the ceiling), and
// then carries no level.

import type { DirectMode } from '../agent/adapter.js';
import { anthropicEffortFor, anthropicModelsForSend } from './anthropicModels.js';
import { chatgptEffortFor } from './chatgptPlan.js';
import type { ByokProvider } from './mode.js';

/** The route a send is about to take, as its caller already knows it — the adapter config's own two fields. */
export interface EffortRoute {
  mode: DirectMode;
  provider: ByokProvider;
}

/**
 * The level for THIS send on `route`, for `model` (a per-app pin or `undefined` for the brain's
 * default — each brain resolves it its own way). `unattended` is a turn nobody is watching (a
 * scheduled step): the plan runs it on the model's default level, the Claude key option sends none.
 * `undefined` means no level is sent.
 */
export async function effortForSend(route: EffortRoute, model: string | undefined, unattended: boolean): Promise<string | undefined> {
  if (route.mode === 'chatgpt') return chatgptEffortFor(model, unattended);
  if (route.mode === 'byok' && route.provider === 'anthropic') {
    await anthropicModelsForSend(unattended);
    return anthropicEffortFor(model, unattended);
  }
  return undefined;
}
