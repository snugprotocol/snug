// modelLimitsSource.ts — the ONE place the playground answers "what are this turn's model
// limits" (TASK-20261221-proven-updates S11; AC12, the playground half). It is the caller side of
// the adapters' `modelLimits(kind, model, known?)`: it resolves the model id the turn will really
// run on, and supplies the `known` list from what this page ALREADY HOLDS.
//
//   anthropic  the account's own list for the key (`state/anthropicModels.ts`, page memory),
//              then the adapters' table, then the stated default.
//   openai     the table, then the stated default (no list is fetched for an OpenAI key).
//   chatgpt    the stated default: the plan's models are the account's and no ceiling is listed.
//   local      the stated default — 8,192 out and NO window — unless a person declared limits for
//              their local model in Settings (slice 13): `knownLimitsFor` below answers them.
//   webllm, host, demo → undefined: no limits seam. Slice 12 budgets the tool-free brains from
//              their own seats (the in-browser model's `context_window_size`, the host's byte cap).
//
// Two readers, one answer: `createTurnAdapter` passes `limits.outputTokens` to the adapter as its
// one output cap, and the builder derives the turn's context budget from the same `limits`
// (`contextBudget.ts`). Both call this with the same kind and model, so they cannot disagree.
//
// C1. A lookup is a read of page memory and a pure function. It takes a kind and a model id —
// never a key — makes no request, and writes nothing to a log or a store.

import { OPENAI_DEFAULT_MODEL, modelLimits, type KnownModelLimits } from '@snugprotocol/adapters';

import { anthropicModelInfo, resolveAnthropicModel } from '../state/anthropicModels.js';
import { resolveChatgptModel } from '../state/chatgptPlan.js';
import { declaredLocalLimits } from '../state/mode.js';
// Type-only: `adapter.ts` imports this module at run time.
import type { AdapterKind } from './adapter.js';
import type { TurnLimits } from './contextBudget.js';

export type { TurnLimits } from './contextBudget.js';

/**
 * What this page knows about `model` beyond the adapters' table — the first tier `modelLimits`
 * consults. Slice 13 answers the user-declared limits of the local model here, as
 * `[{ id: model, maxInputTokens, maxTokens }]`.
 */
function knownLimitsFor(kind: TurnLimits['kind'], model: string | undefined): readonly KnownModelLimits[] | undefined {
  if (kind === 'anthropic') {
    const listed = anthropicModelInfo(model);
    return listed !== undefined ? [listed] : undefined;
  }
  if (kind === 'local') {
    // What the person DECLARED for their local model (Settings; validated where typed, held behind
    // the endpoint-confirm guard by `declaredLocalLimits`). It is for whichever model the local
    // endpoint serves, so the entry carries the id this lookup was asked for.
    const declared = declaredLocalLimits();
    return declared !== undefined ? [{ id: model ?? '', maxInputTokens: declared.contextTokens, maxTokens: declared.maxOutputTokens }] : undefined;
  }
  return undefined;
}

/**
 * The limits of the model a turn of this `kind` runs on. `model` is the turn's own choice (a
 * per-app pin, an explicit option) or `undefined`; each kind's fallback is the ONE its adapter
 * arm uses in `createTurnAdapter`. `undefined` for a kind with no limits seam.
 */
export function turnLimits(kind: AdapterKind, model: string | undefined): TurnLimits | undefined {
  switch (kind) {
    case 'anthropic': {
      const id = resolveAnthropicModel(model);
      return { kind, model: id, limits: modelLimits(kind, id, knownLimitsFor(kind, id)) };
    }
    case 'openai': {
      const id = model ?? OPENAI_DEFAULT_MODEL;
      return { kind, model: id, limits: modelLimits(kind, id, knownLimitsFor(kind, id)) };
    }
    case 'chatgpt': {
      const id = resolveChatgptModel(model);
      return { kind, model: id, limits: modelLimits(kind, id ?? '', knownLimitsFor(kind, id)) };
    }
    case 'local':
      return { kind, model, limits: modelLimits(kind, model ?? '', knownLimitsFor(kind, model)) };
    case 'webllm':
    case 'host':
    case 'demo':
      return undefined;
  }
}
