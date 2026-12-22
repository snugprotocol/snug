// model-limits.ts — what a model can take in and give out, and the ONE rule that keeps a
// request's output cap under it (TASK-20261221-proven-updates S9, AC12). Pure: no I/O, no key.
//
// `modelLimits` answers from the first tier that HAS the model, and that tier answers alone:
//   1. `known`   — a list the caller supplies: the account's own (an `AnthropicModel` from
//                  `GET /v1/models` fits as it stands), or limits a person declared for a local
//                  model. A listed model that states no ceiling answers no number.
//   2. `table`   — the fixed table below. Every number has the page it was read from and the
//                  date it was read; nothing in it is inferred.
//   3. `default` — the kind's own output ceiling: what its adapter sends when nothing is known.
//                  It is NOT a fact about the model, and it says nothing about the context
//                  window — an unknown model's context is `undefined`, never a guess.
//
// The table is a fallback for callers that budget context. It never changes a request on its
// own: an adapter clamps only by what its caller passed it (`maxTokens`, or the Anthropic
// adapter's `modelInfo`), so a default request is the one it always was.

/** The adapters of this package that have limits to speak of. */
export type ModelLimitsKind = 'anthropic' | 'openai' | 'chatgpt' | 'local';

/** One entry of a caller-supplied list. `AnthropicModel` is assignable to it. */
export interface KnownModelLimits {
  readonly id: string;
  /** The model's context window in tokens. */
  readonly maxInputTokens?: number;
  /** The model's output cap in tokens. */
  readonly maxTokens?: number;
}

export interface ModelLimits {
  /** Context window in tokens; absent when no tier states one. */
  inputTokens?: number;
  /** Output cap in tokens; absent only when the caller's list has the model and states none. */
  outputTokens?: number;
  /** Which tier answered. */
  source: 'known' | 'table' | 'default';
}

/** One row of the fixed table: the two numbers, where they were read, and when. */
export interface ModelLimitsRow {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** The page the numbers were read from. */
  readonly source: string;
  /** The date they were read, ISO `yyyy-mm-dd`. */
  readonly read: string;
}

/**
 * Anthropic's models overview: "Context window" and "Max output" per model, the latter being
 * the "Synchronous Messages API limit". The page writes "1M tokens" / "128K tokens" /
 * "200K tokens" / "64K tokens"; they are entered as 1,000,000 / 128,000 / 200,000 / 64,000.
 * The page names API ids only for its latest models; the other ids are the aliases the
 * Claude API reference lists for the same model names (its table of 2026-11-03).
 */
const ANTHROPIC_PAGE = { source: 'https://platform.claude.com/docs/en/about-claude/models/overview', read: '2026-12-21' } as const;
const CLAUDE_1M_128K: ModelLimitsRow = { inputTokens: 1_000_000, outputTokens: 128_000, ...ANTHROPIC_PAGE };
const CLAUDE_200K_64K: ModelLimitsRow = { inputTokens: 200_000, outputTokens: 64_000, ...ANTHROPIC_PAGE };

/** OpenAI's per-model pages: "128,000 context window", "16,384 max output tokens" (4,096 for GPT-4 Turbo). */
const openaiRow = (model: string, outputTokens: number): ModelLimitsRow => ({
  inputTokens: 128_000,
  outputTokens,
  source: `https://developers.openai.com/api/docs/models/${model}`,
  read: '2026-12-21',
});

/**
 * The fixed table. A model that is not here is UNKNOWN — it is not matched by prefix, by date
 * suffix or by family. `chatgpt` (the plan route) and `local` have no rows: the plan's model
 * ids are the account's, and a local model is whatever the user's server calls it.
 */
export const MODEL_LIMITS_TABLE: Readonly<Record<ModelLimitsKind, Readonly<Record<string, ModelLimitsRow>>>> = {
  anthropic: {
    'claude-fable-5-2': CLAUDE_1M_128K,
    'claude-fable-5-1': CLAUDE_1M_128K,
    'claude-fable-5': CLAUDE_1M_128K,
    'claude-opus-5-6': CLAUDE_1M_128K,
    'claude-opus-5-5': CLAUDE_1M_128K,
    'claude-opus-5': CLAUDE_1M_128K,
    'claude-opus-4-8': CLAUDE_1M_128K,
    'claude-opus-4-7': CLAUDE_1M_128K,
    'claude-opus-4-6': CLAUDE_1M_128K,
    'claude-sonnet-5-6': CLAUDE_1M_128K,
    'claude-sonnet-5-5': CLAUDE_1M_128K,
    'claude-sonnet-5': CLAUDE_1M_128K,
    'claude-sonnet-4-6': CLAUDE_1M_128K,
    'claude-haiku-5-5': CLAUDE_1M_128K,
    'claude-haiku-4-5': CLAUDE_200K_64K,
  },
  openai: {
    'gpt-4o': openaiRow('gpt-4o', 16_384),
    'gpt-4o-mini': openaiRow('gpt-4o-mini', 16_384),
    'gpt-4-turbo': openaiRow('gpt-4-turbo', 4096),
  },
  chatgpt: {},
  local: {},
};

/**
 * The stated default per kind: the output ceiling its adapter sends when nothing is known
 * about the model (pinned equal to each adapter's own constant by `model-limits.test.ts`).
 * The local brain's is 8,192 — some OpenAI-compatible servers answer 400 to a cap above the
 * model's context (`local.ts`), so the only honest raise is a value the user declared, which
 * arrives as a `known` entry.
 */
export const DEFAULT_OUTPUT_TOKENS: Readonly<Record<ModelLimitsKind, number>> = {
  anthropic: 128_000,
  openai: 128_000,
  chatgpt: 128_000,
  local: 8192,
};

/** A token ceiling counts only when it is a positive safe integer; anything else is unknown. */
const tokenCeiling = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * The limits of `model` on `kind`. See the tiers at the top of the file: the caller's list,
 * else the fixed table, else the kind's stated default. Total — never throws.
 */
export function modelLimits(kind: ModelLimitsKind, model: string, known?: readonly KnownModelLimits[]): ModelLimits {
  const listed = known?.find((entry) => entry.id === model);
  if (listed !== undefined) {
    const inputTokens = tokenCeiling(listed.maxInputTokens);
    const outputTokens = tokenCeiling(listed.maxTokens);
    return {
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      source: 'known',
    };
  }
  const table = MODEL_LIMITS_TABLE[kind];
  // `Object.hasOwn`: a model called `constructor` is not a row.
  const row = Object.hasOwn(table, model) ? table[model] : undefined;
  if (row !== undefined) return { inputTokens: row.inputTokens, outputTokens: row.outputTokens, source: 'table' };
  return { outputTokens: DEFAULT_OUTPUT_TOKENS[kind], source: 'default' };
}

/**
 * THE rule for a request's output cap, used by every adapter: `own`, narrowed — never raised
 * — by the model's output limit when the caller's list states one, and by the per-turn cap
 * when the turn sets one (ADR-0018 D4). `own` is whatever the adapter was built with: its
 * default (128,000; 8,192 for the local brain), or the ceiling its builder passed — so an account-listed ceiling above
 * 128,000, passed as the adapter's own, is asked in full.
 */
export function outputCeiling(own: number, modelLimit?: number, perTurn?: number): number {
  let ceiling = own;
  if (modelLimit !== undefined && modelLimit < ceiling) ceiling = modelLimit;
  if (perTurn !== undefined && perTurn < ceiling) ceiling = perTurn;
  return ceiling;
}
