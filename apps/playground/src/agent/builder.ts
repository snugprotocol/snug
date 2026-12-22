// builder.ts — the Builder chat seam. One interface, two implementations:
//   server → POST /invoke + SSE (delta/artifact/done/error events, heartbeats
//            tolerated, 409/429 surfaced as typed errors)
//   byok   → runAgentTurn in-browser with the KB + artifact tools; SSE-shaped events
//            are SYNTHESIZED from the turn callbacks so the view code is identical.

import { parseSse, runAgentTurn, tryParseJsonRecord, type AdapterMessage, type AdapterResult, type AgentTool, type AgentTurnEvent, type AgentTurnResult } from '@snugprotocol/adapters';
import { ARTIFACT_EDIT_TOOL_NAME, buildHostSystemPrompt } from '@snugprotocol/knowledge';
import { ERROR_CODES } from '@snugprotocol/protocol';

import { getPlatform } from '../platform/platform.js';
import { byokProviderPinFor, resolveModelForApp } from '../state/appModel.js';
import { endpointsNeedConfirm, getByokKey, type ByokProvider } from '../state/mode.js';
import { effortForSend } from '../state/effort.js';
import { adapterKindFor, createTurnAdapter, routeOf, type AdapterKind, type DirectMode } from './adapter.js';
import { APP_HTML_TOO_LARGE_CODE, renderAppContextBlock, renderAppWorkspaceBlock, type AppContextSource } from './appContext.js';
import { buildAppMap, renderAppMap } from './appMap.js';
import { REPAIRABLE_HOLD_KINDS, type AppDraft, type ArtifactSink, type DraftCommitResult, type DraftHold } from './artifactSink.js';
import { appViewFor, contextBudgetFor, fitHistory, messagesChars, workspaceRoomChars, type TurnLimits } from './contextBudget.js';
import { describeReplyFault, mintFrameToken, parseEditBlocks, type FrameToken } from './edits.js';
import { turnLimits } from './modelLimitsSource.js';
import { ARTIFACT_WRITE_TOOL_NAME, buildByokTools, type ByokToolHooks } from './tools.js';
import type { ActAllowance } from './turnHarness.js';
import { knowledgeDeliveryFor } from './knowledgeDelivery.js';
import { PROMPT_TOO_LARGE_CODE, fitHostTurn, promptTooLargeMessage } from './promptBudget.js';
import { CHECKING_UPDATE_ACTIVITY, attemptedChange, unchangedOutcome, type ActTried, type BuildOutcome, type BuildStopReason, type UnchangedReason } from './turnOutcome.js';
import { extractAppChange, renderReplyFrame, WEBLLM_BUILD_SUFFIX, type AppChange, type ReplyFrameForm } from './webllm/appHtml.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME, WORKSPACE_CAPS, fillWorkspacePrompt } from './workspaceTools.js';

export { CHECKING_UPDATE_ACTIVITY, type BuildOutcome, type BuildStopReason } from './turnOutcome.js';

export interface ArtifactEvent {
  artifactId: string;
  displayName: string;
  /** User-DB version number — set on direct-mode writes; subscription mode fills it after the client-side fetch+write. */
  version?: number;
}

export interface TurnHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * One chat turn with its app-attached context (child 3, AC4). Direct mode appends
 * `contextBlock` to the system prompt and replays `history` as real turns;
 * subscription mode prepends the block to the wire message (server unchanged, which
 * keeps its own history — `history` is ignored there).
 */
export interface BuilderTurn {
  message: string;
  contextBlock?: string;
  history?: TurnHistoryMessage[];
  /**
   * Replace the turn's tool set (ADR-0019 D9).
   *
   * The DATA lane passes the two data tools here, which is the second half of intent
   * scoping: the context assembler decides what the turn can SEE and this decides what
   * it can DO. An empty array is a legitimate value — the `app_question`/`other` lanes
   * answer tool-free — so the check is `!== undefined`, never truthiness.
   */
  tools?: AgentTool[];
  /**
   * The block's parts (`buildAppTurnContext`'s `app`): `contextBlock` IS `renderAppContextBlock`
   * of them. With them the builder can show the app another way — around the turn's DRAFT on a
   * repair round (TASK-20261221-proven-updates AC5), or as its MAP when the file is over the
   * resolved model's whole-file share (AC13). Absent → the block is sent as given, and a held
   * draft earns no repair round: the pre-turn file's code is never sent as if it were the draft's.
   */
  app?: AppContextSource;
  /**
   * The classifier routed this message to the feature lane, or another lane handed it over: it
   * IS a change request (AC5). Only such a turn gets the follow-up call when it ends with no
   * version — a turn nobody classified cannot tell a question from a change request.
   */
  changeRequested?: boolean;
  /**
   * The allowance of the USER ACT this turn belongs to (AC17): one pool of segments, round trips
   * and prompt tokens that every model call of the act draws from. A surface that sends two turns
   * for one user act — a lane's turn, then the hand-over to the builder — passes the SAME allowance
   * to both. Absent → this turn is an act of its own.
   */
  allowance?: ActAllowance;
  /**
   * Read the block's parts again from the database (AC17: "a per-turn block rebuilt from the
   * database") — asked at a segment boundary, so a fresh context sees the schema and docs as this
   * act has left them. Absent → the parts the turn was given are used throughout.
   */
  refreshApp?: () => Promise<AppContextSource | undefined>;
}

/**
 * One entry in the build step timeline. A tool STARTS and later ENDS; the view keeps
 * every step in order rather than collapsing them into one label (task AC9/AC10).
 * Carries the tool NAME and phase only — never its inputs or outputs.
 */
export interface BuildStep {
  tool: string;
  phase: 'start' | 'end';
}

export interface BuildHandlers {
  /** Streamed DELTA (not cumulative) — callers accumulate. */
  onDelta?: (delta: string) => void;
  /** An artifact landed (SSE `artifact` event / byok artifact_write). */
  onArtifact?: (artifact: ArtifactEvent) => void;
  /**
   * Ordered tool progress for the step timeline. Both modes emit it: direct mode from
   * the turn's tool_call/tool_result events, subscription mode from the hub's `step`
   * SSE event (added server-side in the same task).
   */
  onStep?: (step: BuildStep) => void;
  /** Tool activity for the reasoning pill ("consulting the knowledge base…"). */
  onActivity?: (label: string) => void;
  /**
   * The step a label named has ENDED (TASK-20261221-proven-updates, slice 6 ruling 4): a surface
   * still showing that label takes it down. Fired for the start-up check's label as each commit
   * settles — what follows (a repair round, the surface's own post-turn steps) is not the check.
   */
  onActivityEnd?: (label: string) => void;
  /** The app's schema or wiki docs changed (direct-mode tools) — refresh panels. */
  onKnowledge?: () => void;
  /**
   * The LLM inspector's only feed. Carries the WHOLE agent-turn event union, not just
   * completed round trips: the surface renders calls and tools as they START, with a
   * live timer, and settles them on completion. Direct mode only — subscription-mode
   * round trips happen on the hub and are never serialized to the client, by design.
   */
  onLlmEvent?: (event: AgentTurnEvent) => void;
  /**
   * What this turn actually runs on (TASK-20260826, ADR-0059 rule 3), reported once
   * per send from the SAME resolved config the adapter is constructed from — and
   * BEFORE the provider is called, because provenance is a property of the route,
   * not of a successful response. Direct mode only: the server builder never fires
   * it (subscription turns are the hub's story and are never scripted).
   */
  onBrain?: (kind: AdapterKind) => void;
  /**
   * A `schedule_propose` call staged a suggestion (TASK-20261009 P1, ADR-0074 §4). Direct
   * mode only; `false` tells the tool the surface declined to stage it (one card per turn).
   */
  onScheduleProposal?: ByokToolHooks['onScheduleProposal'];
  /**
   * An `access_propose` call staged an ask to read another app's data (TASK-20261010-host-broker
   * PR-2, D-PR2-11). Direct mode only; `false` tells the tool the surface declined to stage it
   * (one card per turn).
   */
  onAccessProposal?: ByokToolHooks['onAccessProposal'];
}

/**
 * What a turn returns. Direct mode ALWAYS states the outcome and the stop reason (AC5), on both
 * arms: a turn the provider failed may still have committed its draft, or had it held, and says
 * which. Subscription mode states neither — the hub has answered and the client-authoritative
 * write (and its outcome) is the hook's.
 */
export type BuildResult =
  | { ok: true; text: string; outcome?: BuildOutcome; stopReason?: BuildStopReason }
  | { ok: false; code: string; message: string; retryable: boolean; outcome?: BuildOutcome; stopReason?: BuildStopReason };

/**
 * What ONE user act may spend beyond its first call, as this slice sets it (AC5; slice 14 folds
 * these into AC17's single per-act allowance): a tooled brain's repair rounds on a held draft; a
 * tool-free brain's ONE extra call — for a reply its frame could not read OR a held draft, never
 * both; and the one follow-up of a classified change request that ended with no version.
 */
export const ACT_ALLOWANCE = { repairRounds: 2, toolFreeExtraCalls: 1, followUps: 1 } as const;

/**
 * The outcome of a draft's commit, in the turn's vocabulary — the hook uses it for the hub's draft
 * too. `edits` is what LANDED in the draft; `tried` is what the act tried, whatever became of it,
 * and is all `attempted` is computed from (`attemptedChange`).
 */
export function outcomeOfCommit(committed: DraftCommitResult, act: { edits: number; tried: ActTried; stoppedEarly?: 'failed' | 'cut-off' }): BuildOutcome {
  if (committed.status === 'committed') {
    const { id, displayName, version } = committed.artifact;
    return { status: 'changed', appId: id, displayName, version, edits: act.edits, ...(act.stoppedEarly !== undefined ? { stoppedEarly: act.stoppedEarly } : {}) };
  }
  const schemaChanged = act.tried.schemaChanged === true;
  if (committed.status === 'held') {
    return committed.hold.kind === 'stopped'
      ? unchangedOutcome({ reason: 'stopped', attempted: attemptedChange(act.tried), existing: true })
      : // A hold is the checks' answer to something the act asked to save: by itself the mark of an attempt.
        unchangedOutcome({ reason: 'held', attempted: true, existing: true, hold: committed.hold, schemaChanged });
  }
  return unchangedOutcome({ reason: 'no-change', attempted: attemptedChange(act.tried), existing: true, schemaChanged });
}

/** The file tools: a call to either is the act trying to change the app's code — in this page, or on the hub. */
export const isFileTool = (name: string): boolean => name === ARTIFACT_WRITE_TOOL_NAME || name === ARTIFACT_EDIT_TOOL_NAME;

/**
 * How many file calls one reply holds. EVERY one counts (slice 6, ruling 1) — one that will be
 * applied, one that will fail, one a limit cut, one that never runs because an earlier call was
 * cut. A cut call an adapter names without listing it is counted too.
 */
function fileCallsIn(response: AdapterResult): number {
  if (!response.ok) return 0;
  const cut = response.truncated?.cutCall;
  const cutUnlisted = cut !== undefined && isFileTool(cut.name) && !response.toolCalls.some((call) => call.id === cut.id);
  return response.toolCalls.filter((call) => isFileTool(call.name)).length + (cutUnlisted ? 1 : 0);
}

export interface BuilderAgent {
  send(turn: string | BuilderTurn, handlers: BuildHandlers, signal: AbortSignal): Promise<BuildResult>;
}

const asTurn = (turn: string | BuilderTurn): BuilderTurn => (typeof turn === 'string' ? { message: turn } : turn);

/** `(line 12)`, `(line 12, column 3)` — a position the start-up check reported. */
const REPORTED_POSITION = /[ \t]*\((?:line|col(?:umn)?)\b[^)\n]{0,40}\)/gi;

/**
 * What a repair round is told of a hold: the checks' own report, fenced as data by the sink's
 * `verify` (never re-derived here), else the hold's sentence. Reported line numbers are LEFT OUT:
 * they are the rehearsal frame document's, not the file's, and would point the model at the wrong
 * line.
 */
function heldWordsForModel(hold: DraftHold): string {
  return (hold.report ?? hold.message).replace(REPORTED_POSITION, '');
}

const CONTEXT_SEPARATOR = '\n\n---\n\n';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function isAbort(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (err instanceof DOMException && err.name === 'AbortError');
}

const cancelled = (): BuildResult => ({
  ok: false,
  code: ERROR_CODES.CANCELLED,
  message: 'stopped',
  retryable: false,
});

// ---------------------------------------------------------------- server mode

export function createServerBuilder(threadId: string, fetchImpl?: FetchLike, model?: string): BuilderAgent {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  return {
    async send(turn, handlers, signal) {
      const { message, contextBlock } = asTurn(turn);
      // Subscription mode: the context rides inside the wire message (the hub server
      // and its thread store stay unchanged; it keeps its own text history).
      const wireMessage = contextBlock !== undefined ? `${contextBlock}${CONTEXT_SEPARATOR}${message}` : message;
      let response: Response;
      try {
        response = await doFetch('/invoke', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify({ message: wireMessage, threadId, ...(model !== undefined ? { model } : {}) }),
          signal,
        });
      } catch (err) {
        return isAbort(err, signal)
          ? cancelled()
          : { ok: false, code: ERROR_CODES.NETWORK_ERROR, message: 'could not reach the server', retryable: true };
      }
      if (!response.ok) {
        const body = tryParseJsonRecord(await response.text().catch(() => ''));
        return {
          ok: false,
          code: typeof body?.code === 'string' ? body.code : ERROR_CODES.HOST_ERROR,
          message: typeof body?.message === 'string' ? body.message : `server answered ${response.status}`,
          retryable: body?.retryable === true,
        };
      }
      try {
        for await (const event of parseSse(response.body)) {
          const data = tryParseJsonRecord(event.data);
          if (data === null) continue; // one malformed block never kills the stream
          if (event.event === 'delta' && typeof data.text === 'string') {
            handlers.onDelta?.(data.text);
          } else if (event.event === 'artifact') {
            if (typeof data.artifactId === 'string') {
              handlers.onArtifact?.({
                artifactId: data.artifactId,
                displayName: typeof data.displayName === 'string' ? data.displayName : 'your app',
              });
            }
          } else if (event.event === 'step') {
            // Tool name + phase only (the server sends nothing else). A malformed step
            // is skipped like any other bad block — one bad event never kills a build.
            if (typeof data.tool === 'string' && (data.phase === 'start' || data.phase === 'end')) {
              handlers.onStep?.({ tool: data.tool, phase: data.phase });
            }
          } else if (event.event === 'done') {
            return { ok: true, text: typeof data.text === 'string' ? data.text : '' };
          } else if (event.event === 'error') {
            return {
              ok: false,
              code: typeof data.code === 'string' ? data.code : ERROR_CODES.HOST_ERROR,
              message: typeof data.message === 'string' ? data.message : 'server error',
              retryable: data.retryable === true,
            };
          }
        }
      } catch (err) {
        if (isAbort(err, signal)) return cancelled();
        return { ok: false, code: 'STREAM_DROPPED', message: 'the stream dropped mid-reply', retryable: true };
      }
      return { ok: false, code: 'STREAM_DROPPED', message: 'the stream ended without a reply', retryable: true };
    },
  };
}

// ------------------------------------------------- direct mode (byok / local)

export interface DirectBuilderOptions {
  /** byok/local, or the experimental 'webllm' brain (never a persisted mode — AL-07). */
  mode: DirectMode;
  provider: ByokProvider;
  /** Where artifact_write lands — the sink pins the target app host-side (F9). */
  sink: ArtifactSink;
  /** Injectable for tests; defaults to the user-DB secret for the provider. */
  getKey?: (provider: ByokProvider) => Promise<string | undefined>;
  /**
   * An EXPLICIT model override. When absent the model is resolved PER SEND from
   * `appId` + the Settings default (ADR-0036) — so leave it unset in production and
   * pass `appId` instead; this seat exists for the callers that already had one and for
   * tests that want to pin a literal.
   */
  model?: string;
  /**
   * The app this thread is attached to, if any (TASK-20260817). Its per-app model pick
   * routes BOTH the app-attached data-chat lane and the builder lane, which share this
   * one agent — resolved per send so switching model mid-thread takes effect on the next
   * turn rather than after a remount.
   */
  appId?: string;
  localUrl?: string;
  /** Injectable for tests; default reads the F15 confirm-guard store. */
  needsConfirm?: () => boolean;
  /**
   * The limits of the model a turn runs on (TASK-20261221-proven-updates AC12, AC13), from which
   * the turn's context budget is derived. Injectable for tests; the default is the one limits
   * source the adapter's output cap also reads (`modelLimitsSource.ts`) — which is where a
   * person's declared local limits arrive (slice 13), never here.
   */
  limits?: (kind: AdapterKind, model: string | undefined) => TurnLimits | undefined;
}

const formatCount = (n: number): string => n.toLocaleString('en-US');

/** What a turn's tool list costs the context: the definitions as they are serialised into a request. */
const toolDefsChars = (tools: readonly AgentTool[]): number => JSON.stringify(tools.map((tool) => tool.def)).length;

export function createDirectBuilder(options: DirectBuilderOptions): BuilderAgent {
  const readKey = options.getKey ?? getByokKey;
  const needsConfirm = options.needsConfirm ?? endpointsNeedConfirm;
  const readLimits = options.limits ?? turnLimits;
  const isWebllm = options.mode === 'webllm';
  // A platform-pinned host brain that cannot call tools builds tool-free too — the
  // webllm arm generalised (TASK-20260905-host-kit P2 / A5: `PlatformBrain.tools`).
  // THE one derivation (ADR-0066, `knowledgeDelivery.ts`): the same function the build
  // view uses to pick the user-message template, so the two slots cannot disagree.
  const pinnedBrain = getPlatform().brain;
  const knowledge = knowledgeDeliveryFor(
    isWebllm ? { kind: 'webllm' } : options.mode === 'host' && pinnedBrain !== undefined ? pinnedBrain : { kind: 'settings' },
  );
  const toolFree = knowledge !== 'tool';
  // webllm builds run TOOL-FREE (web-llm 0.2.84 function calling is 8B-Hermes-only and
  // forbids custom system prompts — see webllmAdapter.ts): the file-creation layer is
  // replaced by the fenced-HTML instruction, and the artifact is extracted from the
  // reply text after the turn. Blast radius (no KB consult round trip, no
  // schema_apply/app_doc_write) is documented in the task file.
  //
  // TASK-20260906-tool-free-kb-inlining (ADR-0066): the suffix replaces the WRITE
  // mechanism, never the KNOWLEDGE consult — see `KnowledgeDelivery` in the knowledge
  // package for the three deliveries and `knowledgeDeliveryFor` for who gets which.
  //
  // TASK-20260812-desktop-auth-awareness P2 (AC1): the assembly is told which shell it
  // serves — on desktop the 95-platform-desktop layer is appended LAST; on web (or with
  // no platform set) the bytes are identical to before the seat existed. ADR-0012 cache
  // note: the system prefix now differs per PLATFORM, but a client's platform never
  // changes mid-session (setPlatform is set-once, before boot), so within any one client
  // the cached prefix stays byte-stable and the per-turn caching discipline holds. The
  // app-chat lanes ride this same assembly (useBuilderChat builds its agent only here),
  // so this is their platform decision altitude too.
  const platform = getPlatform().kind;
  const system = toolFree
    ? `${buildHostSystemPrompt({ appBuilder: true, artifacts: false, platform, knowledge })}${CONTEXT_SEPARATOR}${WEBLLM_BUILD_SUFFIX}`
    : buildHostSystemPrompt({ appBuilder: true, artifacts: true, platform });
  return {
    async send(turn, handlers, signal) {
      const { message, contextBlock, history: priorTurns, tools: toolOverride, app, changeRequested } = asTurn(turn);
      // F15: an imported/pulled DB is executable config — its endpoint/provider
      // settings must be re-confirmed before ANY direct turn, builder included. A
      // platform-pinned host brain never reads them (TASK-20260905-host-kit P3).
      if (options.mode !== 'host' && needsConfirm()) {
        return {
          ok: false,
          code: ERROR_CODES.CONSENT_REQUIRED,
          message: 'endpoint settings came from an imported or synced file — confirm them in Settings before building',
          retryable: false,
          // THE CONTRACT HOLDS ON EVERY DIRECT-MODE RETURN (AC5; slice 6, ruling 2): nothing ran —
          // no draft was opened, no model was called — so nothing was tried. The error line names
          // the refusal. (No draft yet, so "an app exists" is read from the thread's attached app.)
          stopReason: 'not-run',
          outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: options.appId !== undefined, detail: 'the endpoint settings have to be confirmed first', retryable: false }),
        };
      }
      // The attached app's PROVIDER pin resolves per send too (TASK-20260821, review
      // finding 7 — same stale-capture class as the model): this memoized agent would
      // otherwise keep routing a mid-thread cross-provider pin to the provider captured
      // at construction. The demo arm's explicit `provider: 'mock'` and every test's
      // explicit construction stay untouched — the pin only overrides byok with an app.
      const provider =
        options.mode === 'byok' && options.provider !== 'mock' && options.appId !== undefined
          ? (byokProviderPinFor(options.appId) ?? options.provider)
          : options.provider;
      // PER SEND, never at construction — useBuilderChat memoizes this agent, so a model
      // captured here at creation would freeze the thread on whatever was chosen when the
      // view mounted. An explicit `options.model` still wins (test pins, existing callers).
      const model = options.model ?? resolveModelForApp(options.appId);
      // The plan's thinking level rides per send too; a builder turn is always attended.
      const effort = await effortForSend({ mode: options.mode, provider }, model, false);
      // local talks to an unauthenticated endpoint; webllm runs IN the page; the host
      // brain is the host's own; the ChatGPT plan is the keeper's session — none reads a
      // provider key. Read LAST: the level's read above can wait for the account's model list,
      // and the turn must go out on the key the file holds now, never one replaced meanwhile.
      const key = options.mode === 'local' || isWebllm || options.mode === 'host' || options.mode === 'chatgpt' ? undefined : await readKey(provider);
      // ONE config object feeds both the provenance stamp and the constructor
      // (ADR-0059 rule 2): building them from separate spreads is how a stamp
      // starts lying about the route.
      const adapterConfig = {
        mode: options.mode,
        provider,
        ...(key !== undefined ? { key } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(options.localUrl !== undefined ? { localUrl: options.localUrl } : {}),
        ...(effort !== undefined ? { effort } : {}),
      };
      const brainKind = adapterKindFor(routeOf(adapterConfig));
      handlers.onBrain?.(brainKind);
      const adapter = createTurnAdapter(adapterConfig, 'chat');
      // THE TURN'S BUDGET (AC13, AC19), from the limits of the model resolved above — the same
      // answer the adapter's output cap was just built from. Every share below follows it: how
      // much of the app may ride whole, how much history is replayed, how large one read may be.
      const budget = contextBudgetFor(readLimits(brainKind, model));
      // History follows the model's share: the thread hands over up to the table's ceiling, and
      // the newest turns that fit are replayed (the same walk the thread's own gather makes).
      const history: readonly AdapterMessage[] = fitHistory<AdapterMessage>(priorTurns ?? [], budget.historyChars);
      // ONE REQUEST, ONE PROVEN VERSION (AC4): an app that exists before the turn is changed on a
      // draft, opened here — after the brain is stamped, before any tool can run — and committed
      // below. No app yet → no draft: that turn writes as before. A lane's own tool set
      // writes no file, so it opens none.
      const draft = toolFree || toolOverride === undefined ? await options.sink.beginDraft?.() : undefined;
      const existing = draft !== undefined;
      // For the outcome's SENTENCE ("your app was not changed" / "no app was saved"): a lane turn
      // opens no draft, but a lane's tool set is only ever sent beside an installed app — the
      // classifier that routes to a lane runs nowhere else — so its app is there to be unchanged.
      const appThere = existing || (!toolFree && toolOverride !== undefined);
      // WHAT THE ACT DID (AC5), counted where it happens: every write and edit that reached the
      // draft or the file (`edits`), a schema statement applied, the version a creating turn wrote.
      // And WHAT IT TRIED (`fileCalls`; slice 6, ruling 1): every change to the file it SENT,
      // whatever became of it — counted where a reply is received (`callModel` for a brain with
      // tools, `readReply` for one without), never where a change lands.
      const act: { edits: number; fileCalls: number; schemaChanged: boolean; created?: ArtifactEvent; roundTrips: number } = { edits: 0, fileCalls: 0, schemaChanged: false, roundTrips: 0 };
      const tracked: AppDraft | undefined =
        draft === undefined
          ? undefined
          : {
              ...draft,
              apply(next, step) {
                draft.apply(next, step);
                act.edits += 1;
              },
            };
      const noteWritten = (written: { id: string; displayName: string; version: number }): void => {
        act.created = { artifactId: written.id, displayName: written.displayName, version: written.version };
        act.edits += 1;
        handlers.onArtifact?.(act.created);
      };
      const toolHooks: ByokToolHooks = {
        onArtifact: noteWritten,
        onSchemaApplied: () => {
          act.schemaChanged = true;
          handlers.onKnowledge?.();
        },
        onDocWritten: () => handlers.onKnowledge?.(),
        ...(handlers.onScheduleProposal !== undefined ? { onScheduleProposal: handlers.onScheduleProposal } : {}),
        ...(handlers.onAccessProposal !== undefined ? { onAccessProposal: handlers.onAccessProposal } : {}),
      };
      const builderTools = (workspace: boolean): AgentTool[] =>
        buildByokTools(options.sink, toolHooks, {
          ...(tracked !== undefined ? { draft: tracked } : {}),
          ...(workspace ? { workspace: { maxResultChars: budget.toolResultChars } } : {}),
        });
      // Tool-free in webllm mode: `runAgentTurn` treats an empty list as JSON-only
      // mode and offers the adapter NO tools (which would refuse them anyway).
      const tools: AgentTool[] = toolFree ? [] : toolOverride !== undefined ? toolOverride : builderTools(false);
      // The WORKSPACE list (AC14): read and search where the whole-file write stood. Built once
      // per act, on first use, so every workspace call of the act sends the same bytes.
      let workspaceList: AgentTool[] | undefined;
      const workspaceTools = (): AgentTool[] => (workspaceList ??= builderTools(true));
      const activityLabels: Record<string, string> = {
        artifact_write: 'writing the app file…',
        schema_apply: 'designing the app’s database…',
        app_doc_write: 'updating the app’s docs…',
        [APP_READ_TOOL_NAME]: 'reading the app…',
        [APP_SEARCH_TOOL_NAME]: 'searching the app…',
      };
      const hostBudget =
        options.mode === 'host' && pinnedBrain?.kind === 'host' && pinnedBrain.maxPromptBytes !== undefined && pinnedBrain.promptBytes !== undefined
          ? { maxPromptBytes: pinnedBrain.maxPromptBytes, promptBytes: pinnedBrain.promptBytes }
          : undefined;

      /** The reply texts of the act's calls, in order — one message for the user (AC17). */
      const texts: string[] = [];

      // ONE MODEL CALL of the act: a conversation run to its end by `runAgentTurn`. The first
      // call, a follow-up and a repair round all go through here, so each is framed, budgeted
      // and observed the same way.
      interface ModelCall {
        /** The per-turn context block: the app-attached context, as given or rebuilt from the draft. */
        context: string | undefined;
        /** The turns before this call's last message. */
        history: readonly AdapterMessage[];
        /** The last (user) message. `seed` is its text before any word about the frame — what the token is minted against. */
        seed: string;
        compose?: (token: FrameToken) => string;
        /** Tool-free only: which kind of unit this call's reply may send. */
        form?: ReplyFrameForm;
        /** The call works through the app's map: it is sent the workspace tool list (AC14). Fixed for the whole call. */
        workspace?: boolean;
      }
      type Called =
        | { sent: true; result: AgentTurnResult; stop: BuildStopReason; token?: FrameToken; form?: ReplyFrameForm }
        | { sent: false; bytes: number; maxPromptBytes: number };

      const callModel = async (call: ModelCall): Promise<Called> => {
        // The app-attached context (code, schema, docs) rides as a per-turn system
        // suffix; the base layers stay byte-stable for the golden assembly tests.
        let block = call.context;
        let lastMessage = call.seed;
        let token: FrameToken | undefined;
        const form: ReplyFrameForm = call.form ?? 'either';
        if (toolFree) {
          // EVERY TOOL-FREE CALL IS FRAMED (AC7): its own token, absent from everything else this
          // call sends — the system layers, the code shown, the history, the message — so no line
          // the model copies from any of it is a marker line of this call. The frame closes the
          // per-turn block, after the code; it never enters a cached layer.
          token = mintFrameToken([system, call.context ?? '', ...call.history.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))), call.seed].join('\n'));
          const frame = renderReplyFrame(token, form);
          block = call.context !== undefined ? `${call.context}\n\n${frame}` : frame;
          if (call.compose !== undefined) lastMessage = call.compose(token);
        }
        const turnSystem = block !== undefined ? `${system}${CONTEXT_SEPARATOR}${block}` : system;
        // Budget or refuse under a capped host brain (TASK-20260905-binding-a-artifacts
        // AC3): measured on the identical string the host adapter sends (the seat's own
        // ruler), history dropped oldest-first, the app's html never cut — a named refusal
        // with zero adapter calls when nothing fits. No ruler on the seat → no budget.
        const fitted = hostBudget !== undefined ? fitHostTurn({ system: turnSystem, history: call.history, message: lastMessage }, hostBudget) : undefined;
        if (fitted !== undefined && !fitted.ok) return { sent: false, bytes: fitted.bytes, maxPromptBytes: fitted.maxPromptBytes };
        // Round trips are numbered through the ACT, not per call: the inspector nests a tool
        // under the trip that asked for it, by index.
        const offset = act.roundTrips;
        let lead = texts.length > 0 ? '\n\n' : '';
        const result = await runAgentTurn({
          adapter,
          system: turnSystem,
          messages: fitted !== undefined ? fitted.messages : [...call.history, { role: 'user', content: lastMessage }],
          // One list for the whole call: a tool list never changes inside a conversation.
          tools: call.workspace === true ? workspaceTools() : tools,
          // AC12's direct-mode half: this is the BUILDER turn — a large system prompt plus
          // a fixed tool list, repeated across a build. The app-frame transport (the other
          // runAgentTurn call site) deliberately does not opt in (D0/Q2).
          //
          // Note the per-turn context suffix above lands at the END of `system`, after the
          // byte-stable base layers, so the cached prefix survives it.
          cache: true,
          signal,
          onDelta: (delta) => {
            // A later call's text continues the SAME message, a paragraph below the earlier one.
            handlers.onDelta?.(lead + delta);
            lead = '';
          },
          onEvent: (event) => {
            if (event.type === 'tool_call') {
              handlers.onActivity?.(activityLabels[event.call.name] ?? 'consulting the knowledge base…');
              handlers.onStep?.({ tool: event.call.name, phase: 'start' });
            } else if (event.type === 'tool_result') {
              // Previously received and dropped — completion is what makes the timeline
              // a timeline rather than a list of things that merely started (AC10).
              handlers.onStep?.({ tool: event.call.name, phase: 'end' });
            } else {
              act.roundTrips = Math.max(act.roundTrips, event.index + offset + 1);
              // The reply as it ARRIVED: its file calls are attempts before any of them is run.
              if (event.type === 'round_trip') act.fileCalls += fileCallsIn(event.response);
            }
            // Every event reaches the inspector, including the tool ones above: tools
            // nest under the round trip that requested them, each with its own time (AC5).
            handlers.onLlmEvent?.(
              offset === 0
                ? event
                : event.type === 'tool_call' || event.type === 'tool_result'
                  ? { ...event, roundTripIndex: event.roundTripIndex + offset }
                  : { ...event, index: event.index + offset },
            );
          },
        });
        const stop: BuildStopReason = signal.aborted
          ? 'aborted'
          : !result.ok
            ? 'error'
            : result.truncated?.kind === 'context'
              ? 'context_window'
              : result.stopReason === 'max_tokens'
                ? 'max_tokens'
                : 'end';
        return { sent: true, result, stop, ...(token !== undefined ? { token, form } : {}) };
      };

      /** Why the latest tool-free reply is not a change. `retry` carries the miss a second call can be told about. */
      interface Unread {
        reason: UnchangedReason;
        detail?: string;
        retry?: { miss: Extract<AppChange, { kind: 'miss' }>; token: FrameToken; form: ReplyFrameForm };
      }
      let last: Extract<Called, { sent: true }> | undefined;
      let failure: Extract<AgentTurnResult, { ok: false }> | undefined;
      let unread: Unread | undefined;

      // THE TOOL-FREE "artifact_write": the reply's framed document or edit blocks ARE the change
      // (see appHtml.ts), read with the call's own token and form. ONLY A NATURAL STOP INSTALLS:
      // a reply the output limit ended can read as whole — a cut between two blocks, or inside
      // the END line's digits, leaves no trace in the text — so it is a miss, never a change.
      const readReply = async (called: Extract<Called, { sent: true }>): Promise<Unread | undefined> => {
        if (!called.result.ok || called.token === undefined || called.form === undefined) return undefined;
        const { token, form } = called;
        const change = extractAppChange(called.result.text, tracked?.html(), token, form);
        const natural = called.stop === 'end';
        if (change.kind === 'miss' && change.reason === 'none') return undefined; // a plain answer: no change was sent
        // The reply SENT a change — this brain's file call (ruling 1), whether or not it can be read or lands.
        act.fileCalls += 1;
        if (change.kind === 'miss') {
          if (change.reason === 'unchanged') return { reason: 'no-change' };
          // What the text shows of a cut is also what a model does on its own: the stop reason decides the name.
          return natural ? { reason: 'incomplete-reply', retry: { miss: change, token, form } } : { reason: 'cut-off' };
        }
        if (!natural) return { reason: 'cut-off' };
        try {
          if (tracked !== undefined) {
            tracked.apply(change.html, change.kind === 'edits' ? { edits: parseEditBlocks(called.result.text, token, form).edits } : { title: change.title });
          } else {
            noteWritten(await options.sink.write(change.html, change.title));
          }
        } catch (err) {
          // A FAILED SINK WRITE IS SURFACED (AC5): the reply text survives — the user keeps the
          // code in chat — and the turn says, by name, that nothing was saved.
          return { reason: 'failed', detail: `the new version could not be saved: ${err instanceof Error ? err.message : String(err)}` };
        }
        return undefined;
      };

      const absorb = async (called: Extract<Called, { sent: true }>): Promise<void> => {
        last = called;
        unread = undefined;
        if (!called.result.ok) {
          failure = called.result;
          return;
        }
        if (called.result.text !== '') texts.push(called.result.text);
        if (toolFree && called.stop !== 'aborted') unread = await readReply(called);
      };

      /**
       * What the act TRIED, as it stands now — the ONE record `attempted` is computed from, on every
       * outcome of a turn that ran. A classified change request counts once the model has ANSWERED
       * it: a turn the provider failed answered nothing, and its error line is its statement.
       */
      const tried = (): ActTried => ({ fileCalls: act.fileCalls, schemaChanged: act.schemaChanged, changeRequested: changeRequested === true && failure === undefined });
      // A stopped turn shows no notice — stopping is the user's own act — but says truly whether it had tried.
      const stoppedResult = (): BuildResult => ({ ...cancelled(), stopReason: 'aborted', outcome: unchangedOutcome({ reason: 'stopped', attempted: attemptedChange(tried()), existing: appThere }) });

      // ---- WHOLE OR WORKSPACE, NEVER TRUNCATED (AC13). Each call of the act shows the app one of
      // two ways, chosen when the call is built — from the DRAFT as it stands and the budget of the
      // model resolved above — and fixed for that call (a conversation's system text and tool list
      // never move; a later call is a fresh conversation and may choose again):
      //   whole      the code rides in the context block. For the turn's first call that block is
      //              the one the surface built — today's bytes — and the tool list is today's.
      //   workspace  the block carries the app's MAP instead; the model reads bounded windows of
      //              the draft, edits it in small edits, and is offered no whole-file write.
      // The choice exists only where the builder can show the app both ways: its own tool set, an
      // app that existed before the turn, and the block's parts. A lane's turn, a turn that
      // creates the app and a block with no parts are sent as given. Two brains are not held to a
      // share at all: a host's own brain is judged by the host's ruler (`fitHostTurn`, below) —
      // slice 12 gives it its rungs — and the demo brain is a fixed script that reads nothing it
      // is sent, whose one answer to a change of an existing app is its sink's named refusal (AC10).
      const wholeFileChars = options.mode === 'host' || brainKind === 'demo' ? Number.POSITIVE_INFINITY : budget.wholeFileChars;
      const canWorkspace = !toolFree && toolOverride === undefined;
      /** How one call shows the app; `undefined` when it cannot be shown at all (first call: a named refusal). */
      type Shown = { context: string | undefined; workspace: boolean };
      /** `replayed` and `lastMessage` are the call's own messages: the ones before its last, and its last. */
      const showApp = (when: 'first' | 'later' | 'repair', lastMessage: string, replayed: readonly AdapterMessage[]): Shown | undefined => {
        if (tracked === undefined || app === undefined) return { context: contextBlock, workspace: false };
        const html = tracked.html();
        const view = appViewFor(html.length, wholeFileChars, canWorkspace);
        if (view === 'workspace') {
          // The map takes its share of the window — or, on a window that is KNOWN to be small,
          // what is left once EVERYTHING ELSE this request holds and one read window are set
          // aside: the system layers, the tool definitions, the app's head, and every message of
          // the call — the replayed ones too, which are up to a tenth of the window (the history
          // share) and would otherwise take the request past it.
          const room = workspaceRoomChars(budget, {
            fixedChars: system.length + toolDefsChars(workspaceTools()) + app.head.length + messagesChars(replayed) + lastMessage.length,
            windowChars: WORKSPACE_CAPS.minResultChars,
          });
          const mapText = renderAppMap(buildAppMap(html), room === undefined ? budget.mapChars : Math.min(budget.mapChars, room));
          if (mapText === '') return undefined;
          return { context: renderAppWorkspaceBlock(app, html, mapText, { draft: when === 'repair' || act.edits > 0 }), workspace: true };
        }
        if (view === 'refuse' && when === 'first') return undefined;
        // Whole. (A draft that grew past the share under a brain with no tools is still sent
        // whole on a later call, as before this slice: its first call fitted.)
        if (when === 'repair') return { context: renderAppContextBlock(app, html, { toolFree, draft: true }), workspace: false };
        // Once the act has changed the draft, a later call's block is rebuilt from it.
        return { context: when === 'later' && act.edits > 0 ? renderAppContextBlock(app, html, { toolFree, draft: true }) : contextBlock, workspace: false };
      };

      // ---- the turn's first call
      const shown = showApp('first', message, history);
      if (shown === undefined) {
        // NOTHING CAN BE SENT THAT IS NOT A CUT FILE (AC8): refused by name, before any model call.
        // Two ways here, and no other: a brain with no tools cannot read the file in parts; or the
        // model's stated window has no room for the head, the map and one read window beside the
        // instructions and the conversation this call replays.
        const chars = tracked?.html().length ?? 0;
        draft?.discard();
        return {
          ok: false,
          code: APP_HTML_TOO_LARGE_CODE,
          message: canWorkspace
            ? `this model’s context window${budget.inputTokens !== undefined ? ` (${formatCount(budget.inputTokens)} tokens for a request)` : ''} has no room for this app’s outline and one part of its code beside the builder’s own instructions and this conversation — nothing was asked of the model and the app is unchanged. Choose a model with a larger context window`
            : `this app’s code is ${formatCount(chars)} characters — more than the ${formatCount(wholeFileChars)} this brain can be sent whole, and it is never sent cut — so nothing was asked of the model and the app is unchanged`,
          retryable: false,
          stopReason: 'not-run',
          // The error line names this refusal; the outcome only records that nothing was attempted.
          outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
        };
      }
      const first = await callModel({ context: shown.context, workspace: shown.workspace, history, seed: message, form: existing ? 'either' : 'document' });
      if (!first.sent) {
        draft?.discard();
        return {
          ok: false,
          code: PROMPT_TOO_LARGE_CODE,
          message: promptTooLargeMessage(first.bytes, first.maxPromptBytes),
          retryable: false,
          stopReason: 'not-run',
          // The error line names this refusal; the outcome only records that nothing was attempted.
          outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
        };
      }
      await absorb(first);
      if (signal.aborted) {
        draft?.discard(); // a stopped turn installs nothing
        return stoppedResult();
      }

      let extraCalls = 0;

      // ---- a tool-free reply the frame could not read: ONE more call, fresh and framed. It is
      // told what was wrong in the words of ITS OWN token (the old one named the old frame), and
      // does not carry the failed reply — the code it must change is in its context.
      const missed: Unread | undefined = unread;
      if (missed?.retry !== undefined && extraCalls < ACT_ALLOWANCE.toolFreeExtraCalls) {
        extraCalls += 1;
        const { miss, token: oldToken, form } = missed.retry;
        const retry = await callModel({
          // A call AFTER the first: its block is rebuilt from the draft once the act has changed it.
          context: showApp('later', message, history)?.context ?? contextBlock,
          history,
          seed: message,
          form,
          compose: (token) => {
            const words = miss.fault !== undefined ? describeReplyFault(miss.fault, token, form) : miss.message.split(oldToken).join(token);
            return `${message}\n\n${fillWorkspacePrompt('builder-follow-up', { lastError: words }).trim()}`;
          },
        });
        if (retry.sent) await absorb(retry);
      }

      // ---- THE FOLLOW-UP (AC5): a classified change request that ended, naturally, with nothing
      // written gets exactly one more call — "make that change now, or say why not" — after the
      // model's own reply. The follow-up text is this call's and no one else's: it is never
      // persisted as a user message. A turn nobody classified gets none.
      const reply = last as Extract<Called, { sent: true }> | undefined;
      if (!toolFree && toolOverride === undefined && changeRequested === true && reply?.stop === 'end' && reply.result.ok && act.edits === 0 && !signal.aborted) {
        const note = fillWorkspacePrompt('builder-follow-up', { lastError: '' }).trim();
        const said = reply.result.text;
        // The follow-up's own messages: the note after the model's reply — or, when nothing was
        // said, joined to the user's own message, so the roles still alternate.
        const asked: Pick<ModelCall, 'history' | 'seed'> =
          said !== ''
            ? { history: [...history, { role: 'user', content: message }, { role: 'assistant', content: said }], seed: note }
            : { history, seed: `${message}\n\n${note}` };
        // The same view the first call had (nothing has been edited): the code whole, or its map —
        // chosen from the draft, and with room for the messages THIS call replays.
        const again = showApp('later', asked.seed, asked.history);
        if (again !== undefined) {
          const followUp = await callModel({ context: again.context, workspace: again.workspace, ...asked });
          if (followUp.sent) await absorb(followUp);
        }
      }
      if (signal.aborted) {
        draft?.discard();
        return stoppedResult();
      }

      // ---- THE COMMIT: static checks, the start-up check, then ONE version — the artifact card
      // fires from here and nowhere else. A turn the provider failed mid-way still commits what
      // its draft holds (before the draft, those edits were already versions); its error is the
      // turn's, and the outcome says what became of the draft.
      //
      // A HELD DRAFT EARNS REPAIR ROUNDS (AC5): the checks' reasons go back to the model in a
      // FRESH conversation — the handoff note, cause `held`, alone — under a context block rebuilt
      // from the DRAFT, never a continuation of a transcript the adapter no longer has. At most
      // `ACT_ALLOWANCE.repairRounds` for a tooled brain; for a tool-free brain the act's one extra
      // call, if it is still unspent. None after a provider error or a cut reply, none for a hold
      // the model cannot repair, and a round that edits nothing ends the rounds.
      let committed: DraftCommitResult | undefined;
      let repairs = 0;
      while (draft !== undefined && tracked !== undefined) {
        const checking = act.edits > 0;
        if (checking) handlers.onActivity?.(CHECKING_UPDATE_ACTIVITY);
        committed = await draft.commit({ signal });
        // THE LABEL ENDS WITH THE CHECK (ruling 4): a repair round, and the surface's own steps
        // after the turn (the connection scan, the contract), are not the check.
        if (checking) handlers.onActivityEnd?.(CHECKING_UPDATE_ACTIVITY);
        if (committed.status === 'committed') {
          const { id, displayName, version } = committed.artifact;
          handlers.onArtifact?.({ artifactId: id, displayName, version });
        }
        if (committed.status !== 'held') break;
        const hold = committed.hold;
        const left = toolFree ? extraCalls < ACT_ALLOWANCE.toolFreeExtraCalls : repairs < ACT_ALLOWANCE.repairRounds;
        const said = last as Extract<Called, { sent: true }> | undefined;
        if (!REPAIRABLE_HOLD_KINDS.includes(hold.kind) || !left || app === undefined || failure !== undefined || said?.stop !== 'end') break;
        if (toolFree) extraCalls += 1;
        else repairs += 1;
        const before = act.edits;
        const note = (withHistory: boolean): string =>
          fillWorkspacePrompt('builder-handoff', {
            cause: 'held',
            history: withHistory ? history.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${typeof m.content === 'string' ? m.content : ''}`).join('\n\n') : '',
            request: message,
            plan: texts[texts.length - 1] ?? '',
            changes: '',
            effects: act.schemaChanged ? 'A change to the app’s database schema was applied. It is in effect now, whatever becomes of the code.' : '',
            appMap: '',
            reads: '',
            lastError: heldWordsForModel(hold),
          }).trim();
        // The draft WHOLE in the block where it fits the model's share; else its map, rebuilt from
        // the draft — the note carries none (`appMap: ''`), so the map is sent once.
        // (A repair replays no messages: the thread's history rides inside the note itself.)
        const view = showApp('repair', note(true), []);
        if (view === undefined) break;
        let repair = await callModel({ context: view.context, workspace: view.workspace, history: [], seed: note(true) });
        // Under a capped host the thread history is the one part the note can shed.
        if (!repair.sent) repair = await callModel({ context: view.context, workspace: view.workspace, history: [], seed: note(false) });
        if (!repair.sent) break;
        await absorb(repair);
        if (signal.aborted || failure !== undefined || act.edits === before) break;
      }

      // ---- THE OUTCOME (AC5): one of two states, stated on both arms of the result.
      const ended = last as Extract<Called, { sent: true }> | undefined;
      const stopReason: BuildStopReason = ended?.stop ?? 'not-run';
      if (signal.aborted && committed?.status !== 'committed') {
        draft?.discard();
        return stoppedResult();
      }
      const cut = stopReason === 'max_tokens' || stopReason === 'context_window';
      const stoppedEarly = failure !== undefined ? ('failed' as const) : cut ? ('cut-off' as const) : undefined;
      const notRead = unread as Unread | undefined;
      let outcome: BuildOutcome;
      if (committed?.status === 'committed' || committed?.status === 'held') {
        outcome = outcomeOfCommit(committed, { edits: act.edits, tried: tried(), ...(stoppedEarly !== undefined ? { stoppedEarly } : {}) });
      } else if (act.created !== undefined) {
        // A turn that CREATED the app (no draft): the version its last write installed.
        const { artifactId, displayName, version } = act.created;
        outcome = { status: 'changed', appId: artifactId, displayName, version: version ?? 1, edits: act.edits, ...(stoppedEarly !== undefined ? { stoppedEarly } : {}) };
      } else {
        // NOTHING LANDED. Whether that is worth a notice is ONE question with one answer: did the
        // act TRY (ruling 1)? A file call that failed, was cut, or never ran is an attempt like one
        // that was applied — the reply may claim the change either way.
        const schemaChanged = act.schemaChanged;
        const attempted = attemptedChange(tried());
        outcome =
          failure !== undefined
            ? unchangedOutcome({ reason: 'failed', attempted, existing: appThere, schemaChanged })
            : notRead !== undefined
              ? unchangedOutcome({ reason: notRead.reason, attempted, existing: appThere, schemaChanged, ...(notRead.detail !== undefined ? { detail: notRead.detail } : {}) })
              : cut
                ? // "Cut off" is said because the stop reason says so.
                  unchangedOutcome({ reason: 'cut-off', attempted, existing: appThere, schemaChanged })
                : // A SCHEMA-ONLY TURN IS NOT A FAILURE (ruling 3): the database changed and no file
                  // call was made at all, beside code that exists and was left alone.
                  unchangedOutcome({ reason: 'no-change', attempted, existing: appThere, schemaChanged, schemaOnly: schemaChanged && act.fileCalls === 0 && existing });
      }
      const text = texts.join('\n\n');
      return failure === undefined
        ? { ok: true, text, stopReason, outcome }
        : { ok: false, code: failure.code, message: failure.message, retryable: failure.retryable, stopReason, outcome };
    },
  };
}
