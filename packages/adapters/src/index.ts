// @snugprotocol/adapters — provider adapters (anthropic/openai/mock), the shared agent
// loop (the single choke point through which providers are called), the tolerant SSE
// parser, and the runner AgentTransport HTTP client. Browser-safe: fetch + Web Streams
// only — the BYOK playground imports this directly.

export type {
  AdapterError,
  AdapterMessage,
  AdapterRequest,
  AdapterResult,
  AgentAdapter,
  FetchLike,
  LimitHit,
  LimitKind,
  ProviderContent,
  TokenUsage,
  ToolCall,
  ToolDef,
  Truncation,
} from './types.js';

export { mockAdapter, type MockAdapterOptions, type MockScriptEntry, type MockTurn } from './mock.js';

export { ANTHROPIC_DEFAULT_MODEL, anthropicAdapter, type AnthropicAdapterOptions } from './anthropic.js';

export { OPENAI_DEFAULT_MODEL, openaiAdapter, type OpenAiAdapterOptions } from './openai.js';

export {
  POPULAR_MODELS,
  popularModelsFor,
  type CatalogProvider,
  type PopularModel,
} from './model-catalog.js';

export { LOCAL_DEFAULT_BASE_URL, localAdapter, type LocalAdapterOptions } from './local.js';

export { parseSse, tryParseJsonRecord, type SseEvent } from './sse.js';

export {
  createHttpTransport,
  type HttpTransport,
  type HttpTransportOptions,
  type HttpTransportResult,
  type HttpTransportSendOptions,
} from './http-transport.js';

export {
  DEFAULT_MAX_ITERATIONS,
  runAgentTurn,
  type AgentRoundTrip,
  type AgentRoundTripStart,
  type AgentTool,
  type AgentTurnEvent,
  type AgentTurnResult,
  type AgentTurnUsage,
  type AgentYieldState,
  type RunAgentTurnOptions,
  type YieldingAgentTurnResult,
} from './agent-turn.js';

// The limits seam (TASK-20261221-proven-updates S9, AC12): what a model can take in and give
// out — from the caller's list, else a sourced table, else the kind's stated default — and the
// one rule every adapter's output cap goes through.
export {
  DEFAULT_OUTPUT_TOKENS,
  MODEL_LIMITS_TABLE,
  modelLimits,
  outputCeiling,
  type KnownModelLimits,
  type ModelLimits,
  type ModelLimitsKind,
  type ModelLimitsRow,
} from './model-limits.js';

export { STREAM_DROPPED_CODE } from './errors.js';

// The ChatGPT-plan seam (TASK-20261023-siwc-chatgpt-plan, ADR-0078 §3/§5, plan §2): the
// Responses adapter is built against `BearerSource`, never a key — adapters cannot depend on
// auth, so the keeper is adapted to this shape in the playground; the four host-level codes
// are the named results apps classify as HOST_ERROR honouring `retryable` (R5). `isModelId`
// lives here rather than in the host runner so the playground's settings boundary can
// validate a model id (C5) without a Node-only import.
export {
  CHATGPT_ERROR_CODES,
  type BearerFailureCode,
  type BearerResult,
  type BearerSource,
  type ChatgptErrorCode,
} from './bearer-source.js';

export { MODEL_ID_PATTERN, isModelId } from './model-id.js';

// The Responses adapter on the ChatGPT plan (TASK-20261023-siwc-chatgpt-plan D3): built against
// `BearerSource`, base pinned, a stream decided by status, named results with fixed sentences,
// and a client-side output ceiling because the route rejects `max_output_tokens`.
export {
  RESPONSES_DEFAULT_BASE_URL,
  RESPONSES_DEFAULT_MAX_TOKENS,
  openaiResponsesAdapter,
  type OpenAiResponsesAdapterOptions,
} from './openai-responses.js';

export { CHATGPT_ERROR_SENTENCES, ERROR_DETAIL_CAP, redactThenCap } from './errors.js';

// The Claude key route (TASK-20261221-claude-key-models, plan §1–§2): the account's model list
// over the user's own key (base pinned, redirects refused, failures named with fixed sentences),
// and the pure capability → request mapping (levels in Anthropic's own words, ADR-0070; only
// what the chosen model admits is ever sent). The codes are adapter strings apps classify as
// HOST_ERROR honouring `retryable` (R5).
export {
  ANTHROPIC_MODELS_API_VERSION,
  listAnthropicModels,
  type AnthropicModelsResult,
  type ListAnthropicModelsOptions,
} from './anthropic-models.js';

export {
  anthropicRequestParams,
  parseAnthropicModel,
  type AnthropicModel,
  type AnthropicRequestParams,
} from './anthropic-capabilities.js';

export { ANTHROPIC_ERROR_CODES, ANTHROPIC_ERROR_SENTENCES, type AnthropicErrorCode } from './errors.js';

// The Chat Completions route's named results (TASK-20261221-proven-updates S20): a 401 and a 403
// from OpenAI or from any other OpenAI-compatible endpoint, each with its one fixed sentence and
// no provider text. `echoesKey` is the package's key-fragment rule for a caller that holds a key
// and a text — the seam that answers an app asks it of every failure it is about to hand over.
export {
  CHAT_COMPLETIONS_ERROR_CODES,
  CHAT_COMPLETIONS_ERROR_SENTENCES,
  type ChatCompletionsErrorCode,
} from './errors.js';

export { KEY_FRAGMENT_MIN, echoesKey } from './key-scrub.js';
