// model.ts — the webllm default model id (a LEAF module: imported by both the state
// layer and the engine, so it must import nothing).
//
// Decided by ADR-0015 (TASK-20260806-webllm-spike, umbrella Phase-0 decision 3): the
// spike ships ONE pinned default from @mlc-ai/web-llm@0.2.84's prebuilt list — the
// model picker is GA scope (roadmap 1.2-1). The id doubles as the wire model name the
// engine reports back, so the inspector shows exactly what ran.
//
// NOTE: this must be a `model_id` present in the PINNED web-llm version's
// `prebuiltAppConfig.model_list` — bumping the dep can invalidate it; the guard test
// in webllmModelId.test.ts pins that relationship.
export const WEBLLM_DEFAULT_MODEL = 'Llama-3.2-3B-Instruct-q4f16_1-MLC';

/**
 * The pinned model's context window, in tokens: its `overrides.context_window_size` in the pinned
 * web-llm version's prebuilt list (guarded by `webllmModelId.test.ts`, like the id above). The
 * in-browser model has no byte cap to budget against — this window is its seat
 * (TASK-20261221-proven-updates AC20; `webllmSeat` in `agent/promptBudget.ts`). A constant here,
 * not a read of the library's list: the engine library is never imported by the main bundle.
 */
export const WEBLLM_CONTEXT_WINDOW_TOKENS = 4096;
