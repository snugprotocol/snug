// anthropic-capabilities.ts — what one model in the account's list admits, and the request
// parameters that follow from it (TASK-20261221-claude-key-models, plan §2; ADR-0070: levels in
// Anthropic's own words, no fixed catalogue). Pure: no I/O, no key.
//
// "Any model" holds only if the adapter sends a model nothing it rejects. `budget_tokens`,
// thinking `enabled`/`disabled`/`between_tools`, sampling parameters, assistant prefill and a
// forced `tool_choice` each 400 on some current model (plan F4), so none of them is ever
// produced here. Decisions are made per capability SHAPE, never per model id.

import { modelLimits } from './model-limits.js';
import { isModelId } from './model-id.js';

/** One model from `GET /v1/models`, reduced to what Snug reads. */
export interface AnthropicModel {
  /** The id sent as `model` — validated by `isModelId` (ADR-0078 §6's settings boundary). */
  readonly id: string;
  /** The label a person sees: the API's `display_name`, else the id. */
  readonly name: string;
  /** The effort levels marked supported, in the API's key order; empty → no level control. */
  readonly levels: readonly string[];
  /**
   * Whether `{type: "adaptive"}` may be sent: `capabilities.thinking.supported` AND
   * `capabilities.thinking.types.adaptive.supported`, both literally `true`.
   */
  readonly adaptive: boolean;
  /** The model's own `max_tokens` ceiling, when the API states a positive integer. */
  readonly maxTokens?: number;
  /**
   * The model's input ceiling (`max_input_tokens`), when the API states a positive integer.
   * Read by callers that budget context; never sent on a request.
   */
  readonly maxInputTokens?: number;
}

/** The request fields a chosen model and level produce. `maxTokensCap` clamps, never raises. */
export interface AnthropicRequestParams {
  thinking?: { type: 'adaptive' };
  output_config?: { effort: string };
  maxTokensCap?: number;
}

/** A level name reaches a `<select>` and a request body: a plain lowercase token, nothing else. */
const LEVEL_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A capability leaf counts only when it is literally `{ supported: true }`. */
const isSupported = (leaf: unknown): boolean => isRecord(leaf) && leaf['supported'] === true;

/** A token ceiling counts only when it is a positive safe integer; anything else is unknown. */
const isTokenCeiling = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function levelsOf(capabilities: Record<string, unknown>): string[] {
  const effort = capabilities['effort'];
  if (!isRecord(effort) || effort['supported'] !== true) return [];
  return Object.keys(effort).filter((key) => key !== 'supported' && LEVEL_PATTERN.test(key) && isSupported(effort[key]));
}

/**
 * Gated on the branch as `levelsOf` is: a `thinking` that is not itself supported admits no
 * thinking type, whatever a leaf under it says. Errs toward sending less — a level works
 * without thinking (plan F3).
 */
function adaptiveOf(capabilities: Record<string, unknown>): boolean {
  const thinking = capabilities['thinking'];
  if (!isRecord(thinking) || thinking['supported'] !== true) return false;
  const types = thinking['types'];
  return isRecord(types) && isSupported(types['adaptive']);
}

/**
 * One entry of a `GET /v1/models` page → an `AnthropicModel`, or `undefined` when its id is not
 * one Snug would store or send. Total: never throws. `capabilities` is nullable (plan F2) —
 * `null` or absent means no level control and nothing thinking-related is ever sent.
 */
export function parseAnthropicModel(raw: unknown): AnthropicModel | undefined {
  if (!isRecord(raw) || !isModelId(raw['id'])) return undefined;
  const id = raw['id'];
  const displayName = raw['display_name'];
  const capabilities = isRecord(raw['capabilities']) ? raw['capabilities'] : undefined;
  const maxTokens = raw['max_tokens'];
  const maxInputTokens = raw['max_input_tokens'];
  return {
    id,
    name: typeof displayName === 'string' && displayName.trim() !== '' ? displayName : id,
    levels: capabilities === undefined ? [] : levelsOf(capabilities),
    adaptive: capabilities === undefined ? false : adaptiveOf(capabilities),
    ...(isTokenCeiling(maxTokens) ? { maxTokens } : {}),
    ...(isTokenCeiling(maxInputTokens) ? { maxInputTokens } : {}),
  };
}

/**
 * The request fields for `model` at `effort`. No effort, or one the model does not list → no
 * `thinking` and no `output_config`: the model's own default applies (plan F3). A listed level →
 * `output_config.effort`, plus `thinking: {type: "adaptive"}` only when the model admits it (a
 * model with effort but no adaptive thinking takes the level alone). No model info — no list
 * was fetched — sends nothing, because nothing is known to be admitted. `maxInputTokens` is
 * never read here: it is a fact about the model, not a request field.
 */
export function anthropicRequestParams(model?: AnthropicModel, effort?: string): AnthropicRequestParams {
  if (model === undefined) return {};
  // The model's output limit has ONE reader, `modelLimits` — the same answer a caller that
  // budgets a turn gets for this model from this list (TASK-20261221-proven-updates S9).
  const outputLimit = modelLimits('anthropic', model.id, [model]).outputTokens;
  const cap = outputLimit !== undefined ? { maxTokensCap: outputLimit } : {};
  if (effort === undefined || !model.levels.includes(effort)) return cap;
  return {
    ...(model.adaptive ? { thinking: { type: 'adaptive' as const } } : {}),
    output_config: { effort },
    ...cap,
  };
}
