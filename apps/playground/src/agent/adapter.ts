// adapter.ts — browser-direct adapter selection (ADR-0008). BYOK keys come from the
// user DB's snug_secrets (mode.ts) and go DIRECTLY to the provider from the page —
// never through the hub server. Local mode targets an OpenAI-compatible localhost
// endpoint. No key / mock provider? The demo brain is always available.
//
// The ChatGPT plan (TASK-20261023-siwc-chatgpt-plan, ADR-0078 §5) is the one mode that is NOT
// "a key the user pasted": its arm is built against the page's keeper through the adapters'
// `BearerSource` seam, never a key — `config.key` is not read there — and a missing session is
// a NAMED result from that adapter, never the demo brain standing in (the `hostBrainGone` pattern).

import {
  anthropicAdapter,
  localAdapter,
  mockAdapter,
  openaiAdapter,
  openaiResponsesAdapter,
  type AgentAdapter,
  type FetchLike,
  type MockTurn,
} from '@snugprotocol/adapters';
import { ERROR_CODES } from '@snugprotocol/protocol';

import { anthropicTurnOptions } from '../state/anthropicModels.js';
import { chatgptBearerSource, resolveChatgptModel, withChatgptLimitObserver } from '../state/chatgptPlan.js';
import type { ByokProvider, PlaygroundMode } from '../state/mode.js';
import { getPlatform } from '../platform/platform.js';
import { demoAuthChatScript, demoAuthVariant } from './demoAuth.js';
import { demoRequirementChatScript, demoRequirementVariant } from './demoRequirement.js';
import { DEMO_APP_HTML, DEMO_APP_REPLY, DEMO_APP_TITLE } from './demoApp.js';
import { turnLimits } from './modelLimitsSource.js';
import { ARTIFACT_WRITE_TOOL_NAME } from './tools.js';
import { webllmAdapter } from './webllm/webllmAdapter.js';
import { APP_BUILDER_TOOL_NAME } from '@snugprotocol/knowledge';

export type ByokPurpose = 'chat' | 'app';

/**
 * `'webllm'` is a DIRECT mode here but NOT a `PlaygroundMode`: it is reachable only
 * through the experimental `?webllm=1` brain override (state/webllm.ts) and must not
 * join the persisted mode union until GA (AL-07).
 */
export type DirectMode = Exclude<PlaygroundMode, 'subscription'> | 'webllm' | 'host';

export interface TurnAdapterConfig {
  mode: DirectMode;
  provider: ByokProvider;
  key?: string;
  model?: string;
  localUrl?: string;
  /**
   * The thinking level for THIS send, in the brain's own vocabulary (TASK-20261023-siwc-chatgpt-plan
   * D6, ADR-0070 §3): the callers read it per send through `effortForSend` (state/effort.ts — the
   * brain's own stored row, only when the model offers that level). The chatgpt arm sends it as
   * `reasoning.effort`, the anthropic arm as `output_config.effort` (TASK-20261221-claude-key-models);
   * the other arms ignore it. Never a mapped tier. An unattended scheduled step passes the plan
   * model's DEFAULT level and, on a Claude key, none at all — never a level picked for interactive use.
   */
  effort?: string;
  /**
   * Test override ONLY. Production never passes this — the default is the platform
   * fetch (TASK-20260812, P0 amendment 8), so desktop's native transport reaches every
   * provider adapter through this ONE choke point with zero per-call-site edits.
   */
  fetch?: FetchLike;
}

/** The demo brain's chat script: consult the KB, write the artifact, sign off. */
function demoChatScript(): MockTurn[] {
  // AL-04 e2e seam (`?demoauth=<variant>`, the ?webllm=1 URL-flag precedent):
  // a deterministic auth-directive script; zero footprint when the flag is absent.
  const authVariant = demoAuthVariant();
  if (authVariant !== null) return demoAuthChatScript(authVariant);
  // P3 e2e seam (`?demoreq=<variant>`): the v4 `connection_requirement` script. Separate
  // from `?demoauth=` so the v3 variants keep working untouched.
  const requirementVariant = demoRequirementVariant();
  if (requirementVariant !== null) return demoRequirementChatScript(requirementVariant);
  return [
    {
      deltas: ['let me check the app template first…'],
      text: 'let me check the app template first…',
      toolCalls: [{ name: APP_BUILDER_TOOL_NAME, input: { query: 'mandatory html template bridge hooks' } }],
    },
    {
      deltas: ['\n\nwriting your app now.'],
      text: '\n\nwriting your app now.',
      toolCalls: [{ name: ARTIFACT_WRITE_TOOL_NAME, input: { content: DEMO_APP_HTML, title: DEMO_APP_TITLE } }],
    },
    {
      deltas: ['\n\ndone — I built you a tiny oracle. run it and ask it something.'],
      text: '\n\ndone — I built you a tiny oracle. run it and ask it something.',
    },
  ];
}

/** The demo brain's app-mode script: one JSON-only reply per request. */
function demoAppScript(): MockTurn[] {
  return [{ deltas: [DEMO_APP_REPLY], text: DEMO_APP_REPLY }];
}

/**
 * What a turn with this config actually runs on (TASK-20260826, ADR-0059 rule 2).
 *
 * THE routing decision, extracted so disclosure surfaces (the brain chip, the
 * per-turn provenance tag) consume the SAME derivation the constructor dispatches
 * on — a parallel re-derivation would lie exactly where it matters most: a keyed
 * provider with NO key falls through to the demo brain, silently by design here,
 * loudly on the surfaces that consume this.
 *
 * The kind VOCABULARY is single-homed here (Gate-5 review): the type derives from
 * the runtime list, so the meta reader's validation (`useBuilderChat`'s
 * metaToBrainKind) can never silently strip a newly-added kind.
 */
export const ADAPTER_KINDS = ['webllm', 'local', 'anthropic', 'openai', 'demo', 'host', 'chatgpt'] as const;
export type AdapterKind = (typeof ADAPTER_KINDS)[number];

/**
 * The derivation's input carries key PRESENCE only — a type fact, so a consumer
 * that knows presence but must never touch values (the brain chip) needs no
 * sentinel, and a future key-shape-aware edit cannot creep into the routing
 * decision unnoticed (it would have to change this type).
 */
export interface AdapterRoute {
  mode: DirectMode;
  provider: ByokProvider;
  hasKey: boolean;
}

/**
 * The code a turn answers with when it was routed to the platform's host brain and that
 * brain is no longer there (TASK-20261003 D4). Not a protocol code — the wire takes any
 * string and an app renders an unknown one as HOST_ERROR, honouring `retryable`.
 */
export const HOST_BRAIN_GONE_CODE = 'BRAIN_UNAVAILABLE';

/**
 * The host arm's answer when the pin is gone. A RESULT, never a throw, and never the demo
 * script standing in: on the local runner the brain is the user's own CLI, which can log
 * out or disappear between the moment a turn was routed (`mode: 'host'`) and the moment its
 * adapter is built here. This used to be "loud on drift" — a throw, which at exactly that
 * moment surfaced as a crashed turn. The turn says what happened and may be retried; the
 * NEXT one is routed by a platform that already answers `demo`. No mid-turn substitution:
 * a reply must come from the brain the turn was sent to, or from none.
 */
const hostBrainGone: AgentAdapter = {
  complete: async () => ({
    ok: false,
    code: HOST_BRAIN_GONE_CODE,
    message: 'the brain this turn was sent to went away before it could answer — try again',
    retryable: true,
  }),
};

/**
 * The chatgpt arm's answer when no model is known anywhere — not in the config, not in the
 * `providerModel:chatgpt` row, not in the account's cached list (signed out, or the plan not
 * granted). A RESULT the surfaces can act on, never a throw and never another adapter: the user
 * chose the plan, and a request with no model would only be refused by the route.
 */
export const CHATGPT_NO_MODEL_MESSAGE = 'no ChatGPT model is chosen — pick one in Settings';

const chatgptNoModel: AgentAdapter = {
  complete: async () => ({ ok: false, code: ERROR_CODES.HOST_ERROR, message: CHATGPT_NO_MODEL_MESSAGE, retryable: false }),
};

/** The ONE config→route mapping — both the constructor and the stamp go through it. */
export function routeOf(config: Pick<TurnAdapterConfig, 'mode' | 'provider' | 'key'>): AdapterRoute {
  return { mode: config.mode, provider: config.provider, hasKey: config.key !== undefined };
}

export function adapterKindFor(route: AdapterRoute): AdapterKind {
  // The platform-pinned brain (TASK-20260905-host-kit P2): named first because it
  // outranks every setting below it — the one derivation, at its one entry.
  if (route.mode === 'host') return 'host';
  if (route.mode === 'webllm') return 'webllm';
  if (route.mode === 'local') return 'local';
  // The user's ChatGPT plan, BEFORE any provider or key check (TASK-20261023 D5): the mode is
  // the user's explicit choice, so a BYOK key sitting in the file is irrelevant here, and so is
  // its absence — a missing session is the adapter's named result, not a fall-through.
  if (route.mode === 'chatgpt') return 'chatgpt';
  if (route.provider === 'anthropic' && route.hasKey) return 'anthropic';
  if (route.provider === 'openai' && route.hasKey) return 'openai';
  return 'demo';
}

/**
 * A FRESH adapter per turn (the mock adapter consumes its script sequentially).
 * local mode ignores provider/key; byok needs a key for anthropic/openai — keyless
 * falls through to the demo brain (see `adapterKindFor`, which every disclosure
 * surface reads so this fall-through is never silent to the user).
 */
export function createTurnAdapter(config: TurnAdapterConfig, purpose: ByokPurpose): AgentAdapter {
  // The platform seam at the LLM choke point: desktop supplies its native fetch here,
  // web supplies nothing and the adapters keep their own `globalThis.fetch` default.
  const fetchImpl = config.fetch ?? getPlatform().fetchImpl;
  const fetchDep = fetchImpl !== undefined ? { fetch: fetchImpl } : {};
  const modelDep = config.model !== undefined ? { model: config.model } : {};
  const kind = adapterKindFor(routeOf(config));
  // THE ONE OUTPUT CAP (TASK-20261221-proven-updates AC12): the resolved model's own output limit,
  // from the one limits source — the account's list, else the adapters' table, else the kind's
  // stated default, which IS its adapter's own ceiling (so a model nobody knows is asked for
  // exactly what it was before, and the local brain stays at 8,192 until a person declares
  // more). Each adapter applies it through `outputCeiling`, the only clamp there is; on the
  // Claude arm `modelInfo` carries the same number from the same function, so nothing clamps
  // twice. A listed model that states no ceiling passes nothing.
  const outputTokens = turnLimits(kind, config.model)?.limits.outputTokens;
  const capDep = outputTokens !== undefined ? { maxTokens: outputTokens } : {};
  switch (kind) {
    case 'host': {
      // The adapter the HOST supplied (TASK-20260905-host-kit P2) — reached only through
      // the brain seat, never constructed here, never given a key. `resolveBrain` names
      // 'host' only when the seat answered a host brain, but the seat may be a getter and
      // is read again here: a pin that changed in between is a named result (above).
      const pinned = getPlatform().brain;
      if (pinned === undefined || pinned.kind !== 'host') return hostBrainGone;
      // One adapter per PURPOSE (TASK-20260905-binding-a-artifacts AC1): the builder and
      // the inferrer ('chat') take the host's chat adapter when it carries one; app
      // envelopes ('app') and a host with a single adapter take `adapter`.
      return purpose === 'chat' ? (pinned.chatAdapter ?? pinned.adapter) : pinned.adapter;
    }
    case 'webllm':
      // The shared `model` setting holds byok/local wire ids (e.g. "llama3.2") — a
      // different namespace from web-llm prebuilt ids, so it is deliberately IGNORED:
      // the spike always loads the ADR-0015 default; the model picker is GA scope.
      return webllmAdapter();
    case 'local':
      return localAdapter({
        ...(config.localUrl !== undefined ? { baseUrl: config.localUrl } : {}),
        ...modelDep,
        ...capDep,
        ...fetchDep,
      });
    case 'anthropic':
    case 'openai': {
      const { key } = config;
      if (key === undefined) {
        // Unreachable by construction — adapterKindFor names a keyed provider only
        // when its key exists. Loud on purpose: if the derivation ever drifts from
        // this dispatch, a throw beats silently routing the user's turn elsewhere.
        throw new Error(`adapterKindFor said '${kind}' without a key`);
      }
      return kind === 'anthropic'
        ? anthropicAdapter({ apiKey: key, ...anthropicTurnOptions(config.model, config.effort), ...capDep, ...fetchDep })
        : openaiAdapter({ apiKey: key, ...modelDep, ...capDep, ...fetchDep });
    }
    case 'chatgpt': {
      // The page's keeper as the adapter's bearer seam (D2, D3): a token is asked for per attempt
      // and lives only for that send. `config.key` is deliberately not read — a BYOK OpenAI key in
      // the file is a different credential for a different route (ADR-0078 §5). The model is the
      // ONE derivation in state/chatgptPlan.ts (ST2); every result is observed for the plan's limit
      // so the chip and Settings can say *limit reached* (G5-C3).
      const model = resolveChatgptModel(config.model);
      if (model === undefined) return chatgptNoModel;
      return withChatgptLimitObserver(
        openaiResponsesAdapter({
          bearer: chatgptBearerSource(),
          model,
          ...(config.effort !== undefined ? { effort: config.effort } : {}),
          // The plan's route takes no server cap: this stays the adapter's client-side ceiling.
          ...capDep,
          ...fetchDep,
        }),
      );
    }
    case 'demo':
      return paced(mockAdapter(purpose === 'chat' ? demoChatScript() : demoAppScript()), demoSlowMs());
  }
}

/**
 * E2E seam (`?demoslow=<ms>`, the same family as `?demoreq` / `?webllm=1`): pace each
 * demo round trip so a real browser can observe a build IN FLIGHT. The scripted turns
 * otherwise settle in ~15 ms — faster than any navigation — which makes "the build kept
 * running while I was on another page" unprovable in Playwright (TASK-20260903 AC10).
 * Read ONCE when the adapter is built, so a turn started on `/build?demoslow=…` keeps its
 * pace after the page navigates away (the flag is not in the URL any more by then).
 * Capped so a typo cannot park the demo forever; absent or invalid → no pacing at all.
 */
export const DEMO_SLOW_MAX_MS = 10_000;

export function demoSlowMs(search: string = typeof window === 'undefined' ? '' : window.location.search): number {
  try {
    const raw = new URLSearchParams(search).get('demoslow');
    if (raw === null) return 0;
    const ms = Number(raw);
    return Number.isFinite(ms) && ms > 0 ? Math.min(Math.round(ms), DEMO_SLOW_MAX_MS) : 0;
  } catch {
    return 0;
  }
}

export function paced(adapter: AgentAdapter, ms: number): AgentAdapter {
  if (ms <= 0) return adapter;
  return {
    async complete(request) {
      // The wait honours the turn's abort: a stopped or deleted paced demo build must
      // not go on executing scripted tool calls for seconds after the user said stop.
      await new Promise<void>((resolve, reject) => {
        const signal = request.signal;
        if (signal?.aborted === true) {
          reject(new DOMException('aborted', 'AbortError'));
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        function onAbort(): void {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        }
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      return adapter.complete(request);
    },
  };
}
