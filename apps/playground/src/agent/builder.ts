// builder.ts — the Builder chat seam. One interface, two implementations:
//   server → POST /invoke + SSE (delta/artifact/done/error events, heartbeats
//            tolerated, 409/429 surfaced as typed errors)
//   byok   → runAgentTurn in-browser with the KB + artifact tools; SSE-shaped events
//            are SYNTHESIZED from the turn callbacks so the view code is identical.

import { parseSse, tryParseJsonRecord, type AdapterMessage, type AdapterResult, type AgentTool, type AgentTurnEvent, type AgentTurnResult, type LimitHit } from '@snugprotocol/adapters';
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
import {
  BUDGET_TABLE,
  appViewFor,
  calibrateCharsPerToken,
  contextBudgetFor,
  estimateTokens,
  fitHistory,
  messagesChars,
  refusalCharsPerToken,
  segmentLimitsFor,
  workspaceRoomChars,
  type TurnLimits,
} from './contextBudget.js';
import { describeReplyFault, mintFrameToken, parseEditBlocks, readFramedReply, type EditOp, type FrameToken } from './edits.js';
import { turnLimits } from './modelLimitsSource.js';
import { ARTIFACT_WRITE_TOOL_NAME, buildByokTools, type ByokToolHooks } from './tools.js';
import { HARNESS_LIMITS, LANE_SEGMENT_ROUND_TRIPS, createActAllowance, createActLedger, failingWindow, loweredTokens, renderHandoffNote, runBuilderTurn, type ActAllowance, type Handoff, type TurnSegment } from './turnHarness.js';
import { knowledgeDeliveryFor } from './knowledgeDelivery.js';
import { PROMPT_TOO_LARGE_CODE, appTooLargeForSeatMessage, fitHostTurn, promptTooLargeMessage, webllmSeat, type HostBudget, type HostTurnRung } from './promptBudget.js';
import {
  REPORTED_POSITION,
  CHECKING_UPDATE_ACTIVITY,
  FRESH_CONTEXT_ACTIVITY,
  READING_APP_ACTIVITY,
  SEARCHING_APP_ACTIVITY,
  attemptedChange,
  unchangedOutcome,
  type ActTried,
  type BuildOutcome,
  type BuildStopReason,
  type UnchangedReason,
} from './turnOutcome.js';
import { extractAppChange, renderReplyFrame, WEBLLM_BUILD_SUFFIX, type AppChange, type ReplyFrameForm } from './webllm/appHtml.js';
import { TEXT_WORKSPACE, answerReadRequests, holdsPage, isPromptExample, parseReadRequests, roundsLeftFor, textWorkspaceRungs, withoutReadRequests, type ReadRequests } from './workspaceText.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME, WORKSPACE_CAPS, fillWorkspacePrompt, type HandoffCause } from './workspaceTools.js';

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
 * What ONE user act may spend on each KIND of extra call (AC5): a tooled brain's repair rounds on
 * a held draft; a tool-free brain's ONE extra call — for a reply its frame could not read, a
 * request to read made with no round left or with the prompt's own example for a block (AC20), OR
 * a held draft: one of them, never two; and the one follow-up of a classified change request that
 * ended with no version. These are caps INSIDE the act's one pool (AC17, `ACT_PINS` in `turnHarness.ts`): every
 * one of these calls is a segment drawn from it, as a handoff and an overflow retry are, so a turn
 * that has spent its segments on handoffs has none left for a repair — the bounds never stack.
 */
export const ACT_ALLOWANCE = { repairRounds: 2, toolFreeExtraCalls: 1, followUps: 1 } as const;

/**
 * The outcome of a draft's commit, in the turn's vocabulary — the hook uses it for the hub's draft
 * too. `edits` is what LANDED in the draft; `tried` is what the act tried, whatever became of it,
 * and is all `attempted` is computed from (`attemptedChange`).
 */
export function outcomeOfCommit(committed: DraftCommitResult, act: { edits: number; tried: ActTried; stoppedEarly?: 'failed' | 'cut-off' | 'allowance' }): BuildOutcome {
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
  /**
   * The SEAT a brain's prompts are measured on (AC20): the most one prompt may measure, and the
   * ruler. Injectable for tests; the default is the brain's own — a host brain's cap and ruler
   * from the platform seat, the in-browser model's context window (`webllmSeat`), and none for
   * every brain that has a limits seam instead.
   */
  seat?: HostBudget;
}

const formatCount = (n: number): string => n.toLocaleString('en-US');

/** A direct turn that was asked for after its act had spent everything one act may spend (AC17). */
export const ACT_ALLOWANCE_SPENT_CODE = 'ACT_ALLOWANCE_SPENT';

/**
 * A direct turn that ENDED because the provider refused a request as too large for the model's
 * context window and the builder could not make one small enough to send (AC18; slice 19, rule
 * 4). The message beside it is the host's own — the window the provider named, and what the
 * builder needs — never the provider's error body.
 */
export const CONTEXT_WINDOW_TOO_SMALL_CODE = 'CONTEXT_WINDOW_TOO_SMALL';

/** A count said to a person as "about": to the nearest thousand. */
const aboutCount = (n: number): string => formatCount(Math.max(1_000, Math.round(n / 1_000) * 1_000));

/** What a tool-free brain is told when it asks to see more of the app and no round of requests is left (AC20). */
const NO_ROUNDS_LEFT = 'Your reply asked to see more of the app, and this turn has no rounds of requests left: nothing more can be shown. Make the change now with what you were shown, in this turn’s reply frame — or say plainly why it cannot be made.';
/** …and what the turn says when it ends there. */
const STILL_ASKING = 'the model was still asking to see parts of the app when this request had used the model calls it may make';
/**
 * A PARROTED EXAMPLE IS ANSWERED WITH A REMINDER (slice 12 fix 2, ruling 1) — what a tool-free
 * brain is told when the read block it sent is the prompt's own example, copied: what the block
 * was, how to ask, or to send the change. Host words, in code like the sentence for a request made
 * with no round left, and carried the same way (the follow-up's own block): they hold no tag a
 * prompt's block would defang, and nothing of the app. They are worded to be true wherever they
 * are sent: with a round left or none (they ask for a request only "if a round is left", and the
 * block states the number); again on the call rebuilt after a round ("your earlier reply"); and of
 * a block that asked, in earnest, for exactly what the example asks — it is told why it was not
 * answered, and can ask in another way. And they are SHORT: on the in-browser model's seat every
 * character said here is taken from the window a request made next is shown in (at twice this
 * length that request was answered "there is no room left").
 */
const PARROTED_EXAMPLE =
  'The read block in your earlier reply was the instructions’ own example, so it was not answered and used no round. If a round is left, ask in your own block, by a name the app’s map shows or by line numbers; otherwise send the change now.';
/**
 * …and what joins those words to the frame's own, where the same reply was also read as sending a
 * change. It claims nothing of its own: what follows it says what was found, in the frame's words.
 */
const ALSO_FOUND = 'Also found in the same reply:';

/**
 * A READ BLOCK'S OWN REQUESTS ARE NEVER A CHANGE (slice 12 fix 2, ruling 2). Whether a reply sent
 * code OUTSIDE the turn's frame — lines that are nearly lines of the frame, or a page — asked of
 * `beside`: a map call's reply with what its read block asks set aside (`withoutReadRequests`).
 * `search <!DOCTYPE html>` and `search </html>` are requests; and words that only NAME the parts
 * of a page are not one (`holdsPage`). Everything else outside the block is counted as it was: a
 * marker line without the token, a bare page — and a change written inside the fence, which is no
 * request.
 */
function sentOutsideFrame(beside: string, token: FrameToken, form: ReplyFrameForm): boolean {
  const read = readFramedReply(beside, token, form);
  return read.kind !== 'nothing' || read.unframedMarkers || holdsPage(beside);
}

/**
 * THE MISS SAYS HOW TO EDIT A DEFANGED LINE (slice 12 fix 1, ruling 5). App code that holds one of
 * the prompt store's block tags is shown with that tag defanged (`‹` for `<`) wherever it rides in
 * a named block: in a window the model asked for, and in the nearest lines an edit's miss quotes,
 * which ride in the follow-up's own block. So a model that copied the shown spelling into its
 * SEARCH part is quoted the very spelling it copied, and would copy it again. The host says what
 * the mark is and what to do about it — in its own words, in code, like the words of a refused
 * frame (`describeReplyFault`): the edit engine and the prompt store are not touched. The sentence
 * rides in the same block as the miss, so it holds no tag of its own; and it is true of a call that
 * showed the code whole as well — there the miss's quote is the one place a tag is shown defanged.
 */
const DEFANGED_TAG_HINT =
  'Where the code you are shown has ‹ before the name of one of the blocks these messages use, the ‹ stands in for a < in the file, so a SEARCH part that copies that tag cannot match: leave the tag out of the SEARCH part, and match the line by the rest of its text or by the lines beside it.';

/**
 * Whether a prompt's data block shows `text` CHANGED: it holds a `<` that would open or close one
 * of the store's blocks, which every slot shows as `‹`. Asked of the filler itself — the list of
 * tags is its alone — by filling a block with the text and looking at what comes out.
 */
function shownDefanged(text: string): boolean {
  if (text.trim() === '') return false;
  const SLOT = '\u0000'; // a character no template and no slot value holds
  const asGiven = fillWorkspacePrompt('builder-follow-up', { lastError: SLOT }).split(SLOT).join(text);
  return fillWorkspacePrompt('builder-follow-up', { lastError: text }) !== asGiven;
}

/**
 * An edit missed where a store tag is shown defanged: the nearest lines its miss quotes hold such
 * a tag (the quote is what the model would copy next), or a SEARCH part copied the shown spelling
 * — a `‹` that is a store tag's, not one the app's own text happens to hold.
 */
const missedOnDefangedTag = (miss: string, edits: readonly EditOp[]): boolean =>
  shownDefanged(miss) || edits.some((edit) => edit.oldString.includes('‹') && shownDefanged(edit.oldString.split('‹').join('<')));

/** A map one character long: what the workspace block weighs WITHOUT its map is its length less this. */
const MAP_SLOT = '·';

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
      const { message, contextBlock, history: priorTurns, tools: toolOverride, app, changeRequested, allowance: actAllowance, refreshApp } = asTurn(turn);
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
      //
      // The budget can be LOWERED mid-act (AC18): a provider that refuses a request for its size
      // names the limit that was met, and the act goes on inside it. It can also be CALIBRATED: a
      // provider that counts a request says how many characters a token really is. What a REQUEST
      // is built from — the view, the map's share, the note — follows it where a fresh conversation
      // is built, never inside a running one (its system text and tool list do not move). What is
      // not part of any request's prefix follows it at once: where the conversation ends, and the
      // cap of the next read or search (slice 19, rule 3).
      let limitsNow = readLimits(brainKind, model);
      let charsPerToken: number | undefined;
      let maxOutputTokens: number | undefined;
      let budget = contextBudgetFor(limitsNow);
      const rebudget = (): void => {
        budget = contextBudgetFor(limitsNow, charsPerToken !== undefined ? { charsPerToken } : {});
      };
      /**
       * THE MOST CHARACTERS A REQUEST MAY HOLD ONCE A PROVIDER HAS REFUSED ONE FOR ITS SIZE (slice
       * 19, rule 4) — what the refusal itself shows would fit. A request of C characters that did
       * not fit a window of N tokens was more than N tokens, so a request that is to fit N less
       * the reply's reserve may be at most that share of C: `C × (N − reserve) / N`. Where the
       * estimate already says as much this adds nothing; where the table's floor holds the
       * estimate up it is the only thing that does. Always under C: nothing as large as a refused
       * request is sent again — not a fresh conversation's first request (`roomFor`), not a later
       * one (the harness's own check).
       */
      let ceilingChars: number | undefined;
      /** The act's latest context refusal, for the words of a turn that ends on it: the window the provider named, when it named one. */
      let refusedWindow: { named: number | undefined } | undefined;
      const lowerBudget = (limit: LimitHit, filledTokens: number, sentChars: number): void => {
        if (limit.kind === 'output') {
          // The reply size asked for: every further request of the act asks for less.
          maxOutputTokens = loweredTokens(maxOutputTokens ?? budget.outputTokens ?? HARNESS_LIMITS.fallbackOutputTokens, limit.max);
          if (limitsNow !== undefined) limitsNow = { ...limitsNow, limits: { ...limitsNow.limits, outputTokens: maxOutputTokens } };
          rebudget();
          return;
        }
        refusedWindow = { named: limit.max };
        let window: number | undefined;
        if (limitsNow !== undefined) {
          // AN OVERFLOW IS EVIDENCE ABOUT THE ESTIMATE (slice 19, rule 4): the request measured under
          // the window the provider names, and was refused — so a token is fewer characters than
          // was assumed. The estimate is lowered to what that shows, within the table's floor.
          const shown = refusalCharsPerToken(sentChars, limit.max, budget.charsPerToken);
          if (shown < budget.charsPerToken) charsPerToken = shown;
          // The window: the provider's number; else half of what was stated or assumed — and never
          // more than the request it just refused, which is the one thing known about its size.
          const assumed = limitsNow.kind === 'local' ? BUDGET_TABLE.localUndeclaredWindowTokens.value : BUDGET_TABLE.unknownWindowTokens.value;
          const lowered = loweredTokens(limitsNow.limits.inputTokens ?? assumed, limit.max);
          window = limit.max === undefined && filledTokens > 0 ? Math.max(1, Math.min(lowered, Math.floor(filledTokens))) : lowered;
          limitsNow = { ...limitsNow, limits: { ...limitsNow.limits, inputTokens: window } };
        }
        rebudget();
        if (sentChars > 0) {
          const fits = window !== undefined && budget.inputTokens !== undefined ? Math.floor((sentChars * budget.inputTokens) / window) : sentChars;
          ceilingChars = Math.max(0, Math.min(ceilingChars ?? Number.POSITIVE_INFINITY, sentChars - 1, fits));
        }
      };
      /**
       * What a request has left beside `fixedChars` (and one read window): the window's room, where
       * the window is known — and never more than a refusal has shown to fit. `undefined`: neither
       * is known, and nothing is refused on an assumption.
       */
      const roomFor = (parts: { fixedChars: number; windowChars: number }): number | undefined => {
        const inWindow = workspaceRoomChars(budget, parts);
        const underCeiling = ceilingChars !== undefined ? ceilingChars - parts.fixedChars : undefined;
        return inWindow === undefined ? underCeiling : underCeiling === undefined ? inWindow : Math.min(inWindow, underCeiling);
      };
      // ONE ALLOWANCE PER USER ACT (AC17): the surface's, when this turn is one of several it sends
      // for the act (a lane's turn, then the hand-over); else this turn is the act.
      const allowance = actAllowance ?? createActAllowance();
      // What the act does, kept as it happens — the material of every handoff note.
      const ledger = createActLedger();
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
      const act: { edits: number; fileCalls: number; schemaChanged: boolean; created?: ArtifactEvent } = { edits: 0, fileCalls: 0, schemaChanged: false };
      const tracked: AppDraft | undefined =
        draft === undefined
          ? undefined
          : {
              ...draft,
              apply(next, step) {
                const before = draft.html();
                draft.apply(next, step);
                act.edits += 1;
                // The edit ledger is built HERE, from the tool's own input — never from what a model says it did.
                ledger.noteChange(before, next, step);
              },
            };
      const noteWritten = (written: { id: string; displayName: string; version: number }): void => {
        act.created = { artifactId: written.id, displayName: written.displayName, version: written.version };
        act.edits += 1;
        handlers.onArtifact?.(act.created);
      };
      const staging =
        <A extends unknown[], R extends boolean | void>(stage: (...args: A) => R, words: string) =>
        (...args: A): R => {
          const staged = stage(...args);
          // `false` is the surface declining to stage it (one card per turn).
          if (staged !== false) ledger.noteEffect(words);
          return staged;
        };
      const toolHooks: ByokToolHooks = {
        onArtifact: noteWritten,
        onSchemaApplied: () => {
          act.schemaChanged = true;
          handlers.onKnowledge?.();
        },
        onDocWritten: () => handlers.onKnowledge?.(),
        // A card the act staged is an effect a fresh context must not repeat (AC17).
        ...(handlers.onScheduleProposal !== undefined ? { onScheduleProposal: staging(handlers.onScheduleProposal, 'staged a schedule suggestion for the user to accept or decline — do not suggest it again') } : {}),
        ...(handlers.onAccessProposal !== undefined ? { onAccessProposal: staging(handlers.onAccessProposal, 'staged a request to read another app’s data, for the user to allow or decline — do not ask again') } : {}),
      };
      const builderTools = (workspace: boolean): AgentTool[] =>
        buildByokTools(options.sink, toolHooks, {
          ...(tracked !== undefined ? { draft: tracked } : {}),
          // The cap is ASKED AT EVERY CALL (slice 19, rule 3): the list is built once per act, and a
          // budget that a refusal lowers or a count recalibrates mid-act is the next read's cap.
          ...(workspace ? { workspace: { maxResultChars: () => budget.toolResultChars } } : {}),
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
        [APP_READ_TOOL_NAME]: READING_APP_ACTIVITY,
        [APP_SEARCH_TOOL_NAME]: SEARCHING_APP_ACTIVITY,
      };
      // THE SEAT (AC20): what one prompt may measure, on the ruler that measures what is sent. A
      // host brain's is the platform's (its cap, and the kit's own shaper — a cap with no ruler is
      // never budgeted); the in-browser model's is its context window. Every call of a brain
      // that has one is fitted to it before it is made.
      const seat: HostBudget | undefined =
        options.seat ??
        (isWebllm
          ? webllmSeat()
          : options.mode === 'host' && pinnedBrain?.kind === 'host' && pinnedBrain.maxPromptBytes !== undefined && pinnedBrain.promptBytes !== undefined
            ? { maxPromptBytes: pinnedBrain.maxPromptBytes, promptBytes: pinnedBrain.promptBytes }
            : undefined);
      /**
       * THE TEXT WORKSPACE of the act (AC20; `workspaceText.ts`): the answers to the read requests
       * a tool-free brain has made, as they are shown in the next call's block, and the rounds
       * answered. A change that reaches the draft empties the windows — their line numbers are
       * the old file's — and what was read is then cut again, from the draft, by the ledger.
       * `askedPast`: the latest reply was still asking when the host could answer no more of it.
       * `parroted`: a reply of the act sent the prompt's own example for a read block.
       */
      const reading: { windows: string[]; roundsUsed: number; askedPast: boolean; parroted: boolean } = { windows: [], roundsUsed: 0, askedPast: false, parroted: false };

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
        /**
         * A tool-free brain's call on an app that exists (AC20): where the whole view does not fit
         * the seat, the same call goes out with the app's MAP in text. `draft` says the code is the
         * turn's draft, not the installed version; `seed` is the last message on that rung, when it
         * is not the call's own (a note that carries the windows read, which the whole view does
         * not need).
         */
        text?: { draft: boolean; seed?: string };
      }
      type Called =
        | {
            sent: true;
            result: AgentTurnResult;
            stop: BuildStopReason;
            token?: FrameToken;
            form?: ReplyFrameForm;
            /** What went out, as it was measured — and whether it showed the app as its map in text. */
            system: string;
            messages: AdapterMessage[];
            mapped: boolean;
          }
        /** `mapped`: the map in text was among the ways tried, and none fitted. */
        | { sent: false; why: 'host-fit'; bytes: number; maxPromptBytes: number; mapped: boolean }
        /** The act has no segment left to draw (AC17): the call is not made. */
        | { sent: false; why: 'allowance' };
      /** The paragraph break a later call's — or a later segment's — text opens with: the user sees ONE message. */
      let lead = '';
      /** How many replies of the act have said something — a read request included: it streamed, though it is no part of the answer. */
      let replies = 0;

      const callModel = async (call: ModelCall): Promise<Called> => {
        if (!allowance.canBegin()) return { sent: false, why: 'allowance' };
        // AC20: a brain without tools makes at most FOUR calls for one user act, the repair call
        // included — a cap inside the act's one pool, counted where every call draws its segment.
        if (toolFree && allowance.spent.segments >= TEXT_WORKSPACE.actCalls) return { sent: false, why: 'allowance' };
        // The app-attached context (code, schema, docs) rides as a per-turn system
        // suffix; the base layers stay byte-stable for the golden assembly tests.
        let lastMessage = call.seed;
        let token: FrameToken | undefined;
        let form: ReplyFrameForm = call.form ?? 'either';
        let turnSystem = call.context !== undefined ? `${system}${CONTEXT_SEPARATOR}${call.context}` : system;
        let messages: AdapterMessage[] = [...call.history, { role: 'user', content: lastMessage }];
        let mapped = false;
        /** The system text of a block under this call's frame: the layers, the block, the frame — which closes it, after the code. */
        const framed = (context: string | undefined, frame: string): string => `${system}${CONTEXT_SEPARATOR}${context !== undefined ? `${context}\n\n${frame}` : frame}`;
        // The rungs below "the app whole" (AC20): its map in text, for a tool-free brain on a seat.
        const view = toolFree && seat !== undefined && call.text !== undefined && tracked !== undefined && appNow !== undefined ? { app: appNow, html: tracked.html(), draft: call.text.draft } : undefined;
        const roundsLeft = roundsLeftFor(allowance.spent.segments + 1, reading.roundsUsed);
        if (toolFree) {
          // EVERY TOOL-FREE CALL IS FRAMED (AC7): its own token, absent from everything else this
          // call sends — the system layers, the code shown, the history, the message — so no line
          // the model copies from any of it is a marker line of this call. The frame closes the
          // per-turn block, after the code; it never enters a cached layer.
          let against = [system, call.context ?? '', ...call.history.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))), call.seed].join('\n');
          for (;;) {
            token = mintFrameToken(against);
            const minted = token;
            form = call.form ?? 'either';
            lastMessage = call.compose !== undefined ? call.compose(minted) : call.seed;
            turnSystem = framed(call.context, renderReplyFrame(minted, form));
            messages = [...call.history, { role: 'user', content: lastMessage }];
            mapped = false;
            if (seat === undefined) break;
            // Budget or refuse on the seat (TASK-20260905-binding-a-artifacts AC3; AC20): measured
            // on the identical string the adapter sends, history dropped oldest-first, the app's
            // html never cut — whole, then its map in text, then a named refusal with zero calls.
            const blocksFrame = renderReplyFrame(minted, 'blocks');
            const mapSeed = call.text?.seed !== undefined ? { message: call.text.seed } : {};
            const rungs: HostTurnRung[] =
              view === undefined
                ? []
                : textWorkspaceRungs({ ...view, reads: reading.windows.join('\n\n'), roundsLeft, mapChars: budget.mapChars, frame: (context) => framed(context, blocksFrame) }).map((build) => ({ system: build, ...mapSeed }));
            const fitted = fitHostTurn({ system: turnSystem, history: call.history, message: lastMessage, rungs }, seat);
            if (!fitted.ok) return { sent: false, why: 'host-fit', bytes: fitted.bytes, maxPromptBytes: fitted.maxPromptBytes, mapped: view !== undefined };
            mapped = fitted.rung > 0;
            // A text-workspace call takes edit blocks only: a whole document there is `wrong-form`.
            if (mapped) form = 'blocks';
            turnSystem = fitted.system;
            messages = fitted.messages;
            // The token stands on the frame's lines only. The map's own words and the windows are
            // cut from the draft, which the token was minted against; should it occur in what
            // went out all the same, it is minted again against that text too.
            const beforeFrame = turnSystem.slice(0, turnSystem.lastIndexOf(mapped ? blocksFrame : renderReplyFrame(minted, form)));
            if (!beforeFrame.includes(minted)) break;
            against = `${against}\n${beforeFrame}`;
          }
        } else if (seat !== undefined) {
          // A brain WITH tools on a capped seat: the first request is measured as given.
          const fitted = fitHostTurn({ system: turnSystem, history: call.history, message: lastMessage }, seat);
          if (!fitted.ok) return { sent: false, why: 'host-fit', bytes: fitted.bytes, maxPromptBytes: fitted.maxPromptBytes, mapped: false };
          messages = fitted.messages;
        }
        lead = replies > 0 ? '\n\n' : '';
        // THE CALL RUNS AS SEGMENTS (AC17, AC18 — `turnHarness.ts`): one conversation while it
        // fits, then a fresh one seeded with the handoff note, each drawn from the act's allowance.
        const run = await runBuilderTurn({
          adapter,
          signal,
          allowance,
          first: {
            system: turnSystem,
            messages,
            // One list for the whole segment: a tool list never changes inside a conversation.
            tools: call.workspace === true ? workspaceTools() : tools,
          },
          // AC12's direct-mode half, and AC21: this is the BUILDER turn — a large system prompt plus
          // a fixed tool list, repeated across a build. The app-frame transport (the other
          // runAgentTurn call site) deliberately does not opt in (D0/Q2). The per-turn block lands
          // at the END of `system`, after the byte-stable base layers: the split is where they end,
          // so the layers are cached apart from the block and survive every handoff.
          cachePrefixChars: system.length,
          // Read at every check, never captured: where the conversation ends follows the budget as it stands.
          numbers: () => ({ ...segmentLimitsFor(budget), ceilingChars, charsPerToken: budget.charsPerToken, maxOutputTokens }),
          onLimit: lowerBudget,
          onCounted: (sentChars, promptTokens) => {
            charsPerToken = calibrateCharsPerToken(sentChars, promptTokens);
            rebudget();
          },
          // Only the builder's own turn on an app that exists can go on in a fresh context: the
          // note is written from the draft. Every other turn is one segment, as before.
          ...(segmentable ? { next: handoffSegment } : {}),
          // A lane's turn keeps the tool loop's own ceiling, and its own ending.
          ...(toolOverride !== undefined ? { maxSegmentRoundTrips: LANE_SEGMENT_ROUND_TRIPS } : {}),
          onDelta: (delta) => {
            // A later call's text — a later segment's too — continues the SAME message, a paragraph below.
            handlers.onDelta?.(lead + delta);
            lead = '';
          },
          onEvent: (event, offset) => {
            if (event.type === 'tool_call') {
              ledger.noteToolCall(event.call.name, event.call.input);
              handlers.onActivity?.(activityLabels[event.call.name] ?? 'consulting the knowledge base…');
              handlers.onStep?.({ tool: event.call.name, phase: 'start' });
            } else if (event.type === 'tool_result') {
              ledger.noteToolResult(event.call.name, event.call.input, event.output);
              // Previously received and dropped — completion is what makes the timeline
              // a timeline rather than a list of things that merely started (AC10).
              handlers.onStep?.({ tool: event.call.name, phase: 'end' });
            } else if (event.type === 'round_trip') {
              // The reply as it ARRIVED: its file calls are attempts before any of them is run —
              // counted here for every segment of the act.
              act.fileCalls += fileCallsIn(event.response);
              if (event.response.ok) ledger.noteReply(event.response.text);
            }
            // Every event reaches the inspector, including the tool ones above: tools nest under
            // the round trip that requested them, each with its own time (AC5). Round trips are
            // numbered through the ACT — a segment restarts at 0, and `offset` is what the act
            // had made before it — because the inspector matches a tool to its trip by index.
            handlers.onLlmEvent?.(
              offset === 0
                ? event
                : event.type === 'tool_call' || event.type === 'tool_result'
                  ? { ...event, roundTripIndex: event.roundTripIndex + offset }
                  : { ...event, index: event.index + offset },
            );
          },
        });
        const result = run.result;
        const stop: BuildStopReason = signal.aborted
          ? 'aborted'
          : !result.ok
            ? 'error'
            : run.ended === 'allowance'
              ? 'allowance'
              : result.truncated?.kind === 'context'
                ? 'context_window'
                : result.stopReason === 'max_tokens'
                  ? 'max_tokens'
                  : 'end';
        return { sent: true, result, stop, system: turnSystem, messages, mapped, ...(token !== undefined ? { token, form } : {}) };
      };

      /** Why the latest tool-free reply is not a change. `retry` carries the miss a second call can be told about. */
      interface Unread {
        reason: UnchangedReason;
        detail?: string;
        /** What a second call is told was wrong, in the words of ITS OWN token — and the form it is asked in. */
        retry?: { words: (token: FrameToken) => string; form: ReplyFrameForm };
        /** The reply asked to see parts of the app (AC20), and a round is left to answer it in. */
        asked?: ReadRequests;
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
        const reply = called.result.text;
        const natural = called.stop === 'end';
        reading.askedPast = false;
        const change = extractAppChange(reply, tracked?.html(), token, form);
        /** The read block of a map call's reply (AC20), whatever becomes of it below. */
        const block = called.mapped && tracked !== undefined ? parseReadRequests(reply) : undefined;
        // THE REPLY SENT A CHANGE — this brain's file call (slice 6, ruling 1) — unless it holds
        // nothing of one: a plain answer, a question, read requests alone. Counted HERE, as the
        // reply is received and before anything decides what becomes of the change: whether it can
        // be read, whether it lands — and whether read requests beside it are answered in its
        // place (slice 12 fix 1, ruling 1). A change dropped for the requests beside it is an
        // attempt like any other; uncounted, the next reply's "done" stood with no notice.
        //
        // A READ BLOCK'S OWN REQUESTS ARE NEVER A CHANGE (slice 12 fix 2, ruling 2). Lines under
        // this call's token are the frame's wherever they stand, and count as they did. But code
        // sent OUTSIDE the frame is told by what text merely looks like — and a request's text can
        // look like anything in the app: so, of a reply that holds a read block, that one question
        // is asked with what the block asks set aside (`sentOutsideFrame`).
        const unframed = change.kind === 'miss' && change.reason === 'unframed';
        const sentChange = !(change.kind === 'miss' && change.reason === 'none') && (!unframed || block === undefined || sentOutsideFrame(withoutReadRequests(reply), token, form));
        if (sentChange) act.fileCalls += 1;
        /**
         * What a later call is told of a change this reply sent and the frame did not take, in the
         * words of ITS OWN token. (An edit that did not apply is told with the nearest lines of the
         * real file — `describeEditFailure` — and, where a store tag is shown defanged on them or
         * was copied so, with how to edit such a line.)
         */
        const toldOf = (miss: Extract<AppChange, { kind: 'miss' }>): ((fresh: FrameToken) => string) => {
          const blocks = parseEditBlocks(reply, token, form).edits;
          return (fresh) => {
            if (miss.fault !== undefined) return describeReplyFault(miss.fault, fresh, form);
            const told = miss.message.split(token).join(fresh);
            return missedOnDefangedTag(told, blocks) ? `${told} ${DEFANGED_TAG_HINT}` : told;
          };
        };
        // A TEXT-WORKSPACE REPLY IS A READ REQUEST OR A CHANGE, NEVER BOTH (AC20). The read block is
        // looked for first — nothing outside a framed unit is otherwise read — and it yields only to
        // a frame that reads as a complete, counted change: a frame that is damaged, cut or
        // miscounted applies nothing, and the requests beside it are answered instead. A reply a
        // limit cut is not answered at all: it ends the turn, as every cut tool-free reply does.
        if (block !== undefined && natural && readFramedReply(reply, token, form).kind !== 'edits') {
          if (isPromptExample(block)) {
            // A PARROTED EXAMPLE IS NOT A REQUEST (slice 12 fix 1, ruling 3) — AND NOT AN ANSWER
            // (fix 2, ruling 1). A block whose requests are the prompt's own example shows no
            // window and spends no round; but read as prose it ended the turn there, a raw block
            // for an answer and no notice. The model is STILL ASKING: the act's one extra call
            // tells it what the block was — and, where the same reply sent a change the frame
            // could not read, that too, as it was always told. With that call spent, or answered
            // the same way, the turn ends as every turn still asking does: mid-work, and saying so.
            reading.askedPast = true;
            reading.parroted = true;
            const beside = sentChange && change.kind === 'miss' ? toldOf(change) : undefined;
            const words = (fresh: FrameToken): string => (beside === undefined ? PARROTED_EXAMPLE : `${PARROTED_EXAMPLE} ${ALSO_FOUND} ${beside(fresh)}`);
            return { reason: 'incomplete-reply', detail: STILL_ASKING, retry: { words, form } };
          }
          // (`roundsLeftFor` is what this call's block stated: a round is answered only if it said one was left.)
          if (roundsLeftFor(allowance.spent.segments, reading.roundsUsed) > 0) return { reason: 'no-change', asked: block };
          reading.askedPast = true;
          return { reason: 'incomplete-reply', detail: STILL_ASKING, retry: { words: () => NO_ROUNDS_LEFT, form } };
        }
        if (!sentChange) {
          // A REPLY THAT SAYS NOTHING IS NO ANSWER (fix 2, ruling 1: "…or the turn then ends without
          // a change"). An act that sent the example for a read block, was told so, and then — on a
          // natural stop — replies with no words at all has answered nothing: read as a plain answer
          // it would leave the chat with the copied block for its answer, and no notice. It is
          // still asking, and ends so. (A reply a limit cut to nothing is named by its stop.)
          if (reading.parroted && natural && reply.trim() === '') {
            reading.askedPast = true;
            return { reason: 'incomplete-reply', detail: STILL_ASKING };
          }
          return undefined; // a plain answer: no change was sent
        }
        if (change.kind === 'miss') {
          if (change.reason === 'unchanged') return { reason: 'no-change' };
          // What the text shows of a cut is also what a model does on its own: the stop reason decides the name.
          return natural ? { reason: 'incomplete-reply', retry: { words: toldOf(change), form } } : { reason: 'cut-off' };
        }
        if (!natural) return { reason: 'cut-off' };
        try {
          if (tracked !== undefined) {
            tracked.apply(change.html, change.kind === 'edits' ? { edits: parseEditBlocks(reply, token, form).edits } : { title: change.title });
            // The windows shown so far were cut from the file as it was: a later call is shown the
            // draft's — what was read is cut again from it (the ledger), never replayed stale.
            reading.windows = [];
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
        if (called.result.text !== '') replies += 1;
        if (toolFree && called.stop !== 'aborted') unread = await readReply(called);
        // ONE message for the user (AC17): what the model said — not its requests to see code.
        if (called.result.text !== '' && (unread as Unread | undefined)?.asked === undefined && !reading.askedPast) texts.push(called.result.text);
      };

      /**
       * A CALL AND THE READ ROUNDS IT EARNS (AC20). A tool-free brain shown the app's map may answer
       * with read requests: each is answered from the DRAFT, inside the room the seat has left, and
       * the SAME call is made again — rebuilt from the request, the map and the windows so far,
       * never appended to. It ends when a reply is not a request, when no round is left, or when the
       * act has no call left.
       */
      const converse = async (call: ModelCall): Promise<Called> => {
        let called = await callModel(call);
        while (called.sent) {
          await absorb(called);
          const asked = (unread as Unread | undefined)?.asked;
          if (asked === undefined || tracked === undefined || seat === undefined || signal.aborted) break;
          const sent = called;
          const unitsOf = (words: string): number => seat.promptBytes(`${sent.system}${words}`, sent.messages) - seat.promptBytes(sent.system, sent.messages);
          // What the seat has left beside everything this call held — the next call holds the same,
          // and the answers — shared with the rounds still to come.
          const roundsAfter = roundsLeftFor(allowance.spent.segments + 1, reading.roundsUsed + 1);
          const free = seat.maxPromptBytes - seat.promptBytes(called.system, called.messages) - TEXT_WORKSPACE.slackUnits;
          const answered = answerReadRequests(tracked.html(), asked, { units: Math.floor(free / (roundsAfter + 1)), unitsOf });
          reading.roundsUsed += 1;
          reading.windows.push(...answered.answers);
          // Remembered like a tooled brain's reads: a repair note cuts them again from the draft.
          for (const read of answered.reads) ledger.noteToolCall(APP_READ_TOOL_NAME, read);
          handlers.onActivity?.(answered.reads.length > 0 || !answered.searched ? READING_APP_ACTIVITY : SEARCHING_APP_ACTIVITY);
          unread = undefined;
          const next = await callModel(call);
          if (!next.sent) {
            // The round was answered and no call could carry it (the act's calls, or the seat): the
            // turn ends mid-work, and says so. What is returned is the call that WAS made.
            reading.askedPast = true;
            unread = { reason: 'incomplete-reply', detail: STILL_ASKING };
            break;
          }
          called = next;
        }
        return called;
      };

      /**
       * What the act TRIED, as it stands now — the ONE record `attempted` is computed from, on every
       * outcome of a turn that ran. A classified change request counts once the model has ANSWERED
       * it: a turn the provider failed answered nothing, and its error line is its statement.
       */
      const tried = (): ActTried => {
        const stop = (last as Extract<Called, { sent: true }> | undefined)?.stop;
        return {
          fileCalls: act.fileCalls,
          schemaChanged: act.schemaChanged,
          changeRequested: changeRequested === true && failure === undefined,
          // A turn that could change the app and whose last reply a limit cut — or that the host
          // ended at the act's allowance — did not finish: unless a version landed it says the app
          // was not changed, whatever the reply's words claim (slice 14, item 1).
          // So did a turn whose last reply was still asking to see the app when the host had no
          // round, or no call, left to answer it in (AC20) — or was asking with the prompt's own
          // example for a block when the act's one reminder was spent: the host ended it mid-work.
          endedEarly: (toolOverride === undefined && (stop === 'max_tokens' || stop === 'context_window' || stop === 'allowance')) || reading.askedPast,
        };
      };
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
      // (A brain without tools is judged by its SEAT, per call, in `callModel`: whole where the
      // request fits it, else the app's map in text, else a named refusal — slice 12, AC20.)
      const wholeFileChars = (): number => (options.mode === 'host' || toolFree || brainKind === 'demo' ? Number.POSITIVE_INFINITY : budget.wholeFileChars);
      const canWorkspace = !toolFree && toolOverride === undefined;
      // THE BLOCK IS RENDERED FROM THE DRAFT (slices 13 and 14, item 1). The surface gathered the
      // app's code a moment before the draft was opened; when another update installed a version
      // in between, the draft is what this turn changes and what its commit replays onto — so the
      // first call shows the draft's code, under the draft's base version. A file that did not
      // move keeps the surface's block, byte for byte.
      let appNow: AppContextSource | undefined = app;
      let moved = false;
      if (tracked !== undefined && app !== undefined && tracked.html() !== app.html) {
        moved = true;
        const fresh = await refreshApp?.().catch(() => undefined);
        const base = draft?.baseVersion ?? fresh?.version ?? app.version;
        const head = fresh !== undefined && fresh.html === tracked.html() ? fresh.head : app.head;
        const versionOf = fresh !== undefined && fresh.html === tracked.html() ? fresh.version : app.version;
        appNow = { head: head.split(`Current version: v${versionOf}`).join(`Current version: v${base}`), html: tracked.html(), version: base };
      }
      /** The block's head — the app's identity, schema and docs — read again from the database, at a segment boundary (AC17). */
      const refreshHead = async (): Promise<void> => {
        if (refreshApp === undefined || appNow === undefined) return;
        const fresh = await refreshApp().catch(() => undefined);
        if (fresh === undefined) return;
        appNow = { ...appNow, head: fresh.head.split(`Current version: v${fresh.version}`).join(`Current version: v${appNow.version}`) };
      };
      /** How one call shows the app; `undefined` when it cannot be shown at all (first call: a named refusal). */
      type Shown = { context: string | undefined; workspace: boolean };
      /**
       * `replayed` and `lastMessage` are the call's own messages: the ones before its last, and its
       * last. A fresh conversation seeded with a note — a repair, a handoff — replays NONE: the
       * thread's history rides inside the note's text, and is counted there, once.
       */
      /** What a workspace request holds before its map and its messages: the layers, the workspace tools, the app's head, and the block's own words around the map. */
      const workspaceFixedChars = (asDraft: boolean): number => {
        if (tracked === undefined || appNow === undefined) return 0;
        const blockWords = renderAppWorkspaceBlock(appNow, tracked.html(), MAP_SLOT, { draft: asDraft }).length - MAP_SLOT.length - appNow.head.length + CONTEXT_SEPARATOR.length;
        return system.length + toolDefsChars(workspaceTools()) + appNow.head.length + blockWords;
      };
      const showApp = (when: 'first' | 'later' | 'repair' | 'handoff', lastMessage: string, replayed: readonly AdapterMessage[]): Shown | undefined => {
        if (tracked === undefined || appNow === undefined) return { context: contextBlock, workspace: false };
        const html = tracked.html();
        const asDraft = when === 'repair' || act.edits > 0;
        let view = appViewFor(html.length, wholeFileChars(), canWorkspace);
        // The block of a WHOLE view, as this call would send it.
        const wholeBlock = (): string | undefined =>
          when === 'repair' || (act.edits > 0 && when !== 'first')
            ? // A repair's block — and, once the act has changed the draft, a later call's and a fresh segment's — is rebuilt from the draft.
              renderAppContextBlock(appNow!, html, { toolFree, draft: true })
            : // A fresh segment's block is always rendered again: its head was just read from the database.
              when === 'handoff' || moved
              ? renderAppContextBlock(appNow!, html, { toolFree })
              : contextBlock;
        if (view === 'whole' && !toolFree) {
          // WHOLE MODE HAS THE ROOM CHECK THE MAP HAS (slice 12, item 9): on a window that is KNOWN,
          // a file small enough for the whole-file share is still not sent where the request it
          // makes — the layers, the tool definitions, the block, every message — does not fit.
          // It is then worked on through its map, or refused by name, like any file too large.
          const block = wholeBlock();
          const room = roomFor({
            fixedChars: system.length + toolDefsChars(tools) + (block !== undefined ? CONTEXT_SEPARATOR.length + block.length : 0) + messagesChars(replayed) + lastMessage.length,
            windowChars: 0,
          });
          if (room !== undefined && room < 0) view = canWorkspace ? 'workspace' : 'refuse';
        }
        if (view === 'workspace') {
          // The map takes its share of the window — or, on a window that is KNOWN to be small,
          // what is left once EVERYTHING ELSE this request holds and one read window are set
          // aside: the system layers, the tool definitions, the app's head, the workspace
          // block's own words around the map (its heading, the size line, the instructions, the
          // separator before the block), and every message of the call — the replayed ones too,
          // which are up to a tenth of the window (the history share).
          const room = roomFor({ fixedChars: workspaceFixedChars(asDraft) + messagesChars(replayed) + lastMessage.length, windowChars: WORKSPACE_CAPS.minResultChars });
          const mapText = renderAppMap(buildAppMap(html), room === undefined ? budget.mapChars : Math.min(budget.mapChars, room));
          if (mapText === '') return undefined;
          return { context: renderAppWorkspaceBlock(appNow, html, mapText, { draft: asDraft }), workspace: true };
        }
        if (view === 'refuse') return undefined;
        return { context: wholeBlock(), workspace: false };
      };
      /** A tool-free call on an app that exists may go out as the app's map in text (AC20): what `callModel` needs to build that rung. */
      const asText = (when: 'first' | 'later' | 'repair'): Pick<ModelCall, 'text'> => (toolFree && tracked !== undefined && appNow !== undefined ? { text: { draft: when === 'repair' || act.edits > 0 } } : {});

      // ---- THE HANDOFF (AC17, AC18). A conversation that cannot go on — it crossed the handoff
      // line, its reply was cut, the provider refused it for its size — is not continued: the
      // next request opens a FRESH one whose only message is the note below, under a block
      // rebuilt from the draft. Possible only where the builder owns the app's side of the turn:
      // its own tool set, an app that existed before the turn, the block's parts — and no host
      // ruler, which measures a first request and nothing after it.
      const segmentable = tracked !== undefined && app !== undefined && canWorkspace && seat === undefined;
      /** How many characters of plain text one unit of the seat holds: one for a byte ruler, about three for a token count. */
      const seatCharsPerUnit = (): number => (seat === undefined ? 1 : Math.max(1, Math.floor(300 / Math.max(1, seat.promptBytes('x'.repeat(300), [])))));
      /**
       * The note's size cap: a fixed share of the handoff line (`HARNESS_LIMITS.noteSharePct`) —
       * or, for a brain without tools on a seat, a share of what the seat has left beside the
       * system layers (`TEXT_WORKSPACE.noteSharePct`): its repair note must fit the seat with a block beside it.
       */
      const noteCap = (): number | undefined =>
        toolFree && seat !== undefined
          ? Math.max(0, Math.floor(((seat.maxPromptBytes - seat.promptBytes(system, [])) * TEXT_WORKSPACE.noteSharePct) / 100) * seatCharsPerUnit())
          : budget.handoffTokens !== undefined
            ? Math.floor((budget.handoffTokens * budget.charsPerToken * HARNESS_LIMITS.noteSharePct) / 100)
            : undefined;
      /** One read window inside a note: the budget's, and on a seat never more than the reads' share of the note. */
      const noteResultChars = (): number => {
        const cap = toolFree && seat !== undefined ? noteCap() : undefined;
        return cap === undefined ? budget.toolResultChars : Math.max(WORKSPACE_CAPS.minResultChars, Math.min(budget.toolResultChars, Math.floor((cap * HARNESS_LIMITS.readsSharePct) / 100)));
      };
      /**
       * The ONE message of a fresh conversation, host-written: the request, the model's last note,
       * the edit ledger (tool inputs), what else the act did, the windows last read cut again from
       * the draft (where the block shows the map, not the code), the last error, and the bounded
       * thread history. No map: the block carries it. Nothing of a tool's output, a provider's
       * error or a connection's data is in it (C1).
       */
      const handoffNote = (cause: HandoffCause, lastError: string, withHistory: boolean, extraReads?: string, mapped = false, room?: number): string => {
        const workspace = mapped || (tracked !== undefined && appViewFor(tracked.html().length, wholeFileChars(), canWorkspace) === 'workspace');
        const cap = noteCap();
        return renderHandoffNote({
          cause,
          request: message,
          history: withHistory ? fitHistory(history, budget.historyChars) : [],
          ledger,
          draftHtml: tracked?.html(),
          includeReads: workspace,
          extraReads: workspace ? extraReads : undefined,
          lastError,
          maxChars: room === undefined ? cap : cap === undefined ? room : Math.min(cap, room),
          maxResultChars: noteResultChars(),
        });
      };
      /** A budget handoff's fresh conversation could not be built for lack of room in the window: the run ended there, and its outcome says that — not that the act ran out of calls. */
      let noRoomToGoOn = false;
      const handoffSegment = async (handoff: Handoff): Promise<TurnSegment | undefined> => {
        if (tracked === undefined) return undefined;
        await refreshHead();
        // AFTER A REFUSAL THE RETRY IS REBUILT SMALLER (slice 19, rule 4): the block's map takes a
        // smaller share (`showApp`, under the lowered budget), and the note is held to what the
        // request has left for it once the smallest map and one read window are set aside — less
        // history, smaller windows. (A handoff for any other cause keeps the note's own cap: a
        // note that does not fit there ends the work, as it always did.)
        const left = handoff.cause === 'overflow' ? roomFor({ fixedChars: workspaceFixedChars(act.edits > 0) + HARNESS_LIMITS.mapFloorChars, windowChars: WORKSPACE_CAPS.minResultChars }) : undefined;
        const note = handoffNote(handoff.cause, handoff.lastError, true, undefined, false, left === undefined ? undefined : Math.max(0, left));
        // Chosen again, from the draft as it stands and the budget as it stands — lowered, when
        // that is why the segment ended. No room for it → the work cannot go on, and says so.
        const view = showApp('handoff', note, []);
        if (view === undefined) {
          noRoomToGoOn = handoff.cause === 'budget';
          return undefined;
        }
        handlers.onActivity?.(FRESH_CONTEXT_ACTIVITY);
        lead = texts.length > 0 || handoff.said !== '' ? '\n\n' : '';
        return {
          system: view.context !== undefined ? `${system}${CONTEXT_SEPARATOR}${view.context}` : system,
          messages: [{ role: 'user', content: note }],
          tools: view.workspace ? workspaceTools() : tools,
        };
      };

      /** The host's words for a turn that ended on a context refusal: the provider's NUMBER, and what the builder needs — nothing of its text. */
      const windowTooSmallWords = (): string => {
        // The builder's OWN part of every request: the layers, the tool definitions, and — where the
        // app is worked on through its map — the workspace instructions around that map.
        const ownChars = canWorkspace && appNow !== undefined ? workspaceFixedChars(act.edits > 0) - appNow.head.length : system.length + toolDefsChars(tools);
        const own = estimateTokens(ownChars, budget.charsPerToken);
        const named = refusedWindow?.named;
        const local = limitsNow?.kind === 'local';
        const refusal =
          named !== undefined
            ? `the model’s ${local ? 'server' : 'provider'} refused the request as too large for its context window, which it gave as ${formatCount(named)} tokens`
            : `the model’s ${local ? 'server' : 'provider'} refused the request as too large for its context window`;
        const remedy = local
          ? `Load the model with a context window that leaves about ${formatCount(BUDGET_TABLE.workingRoomTokens.value)} tokens beside its reply, and declare that window in Settings`
          : 'Choose a model with a larger context window';
        return `${refusal}, and the builder could not make a request small enough to send: its own instructions and tools take about ${aboutCount(own)} tokens before the app’s outline, the conversation and the reply. ${act.edits > 0 ? '' : 'Nothing was changed. '}${remedy}`;
      };

      // ---- the turn's first call
      const shown = showApp('first', message, history);
      if (shown === undefined) {
        // NOTHING CAN BE SENT THAT IS NOT A CUT FILE (AC8): refused by name, before any model call.
        // One way here, and no other: the model's STATED window has no room for the request — not
        // for the code whole, and not for the head, the map and one read window — beside the
        // instructions and the conversation this call replays. (A brain without tools is judged
        // by its seat instead: its refusal is the next one down.)
        const chars = tracked?.html().length ?? 0;
        draft?.discard();
        return {
          ok: false,
          code: APP_HTML_TOO_LARGE_CODE,
          message: `${
            limitsNow?.kind === 'local' && limitsNow.limits.source === 'known'
              ? `the context window declared for the local model in Settings${budget.inputTokens !== undefined ? ` (${formatCount(budget.inputTokens)} tokens for a request, once the reply’s share is set aside)` : ''}`
              : `this model’s context window${budget.inputTokens !== undefined ? ` (${formatCount(budget.inputTokens)} tokens for a request)` : ''}`
          } has no room for this app’s ${chars <= budget.wholeFileChars ? 'code, or even its outline and one part of it,' : 'outline and one part of its code'} beside the builder’s own instructions and this conversation — nothing was asked of the model and the app is unchanged. ${
            limitsNow?.kind === 'local' && limitsNow.limits.source === 'known'
              ? 'That window is a number typed in Settings: if the model can take more, declare a larger one there'
              : 'Choose a model with a larger context window'
          }`,
          retryable: false,
          stopReason: 'not-run',
          // The error line names this refusal; the outcome only records that nothing was attempted.
          outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
        };
      }
      const first = await converse({ context: shown.context, workspace: shown.workspace, history, seed: message, form: existing ? 'either' : 'document', ...asText('first') });
      if (!first.sent) {
        draft?.discard();
        if (first.why === 'allowance') {
          // The act this turn belongs to has nothing left (AC17): no call is made, by name.
          return {
            ok: false,
            code: ACT_ALLOWANCE_SPENT_CODE,
            message: 'this request has already used every model call one request may make — nothing more was asked of the model',
            retryable: false,
            stopReason: 'not-run',
            outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
          };
        }
        if (first.mapped && seat !== undefined) {
          // AC20: not whole, and no room for the map plus one window even with docs and schema
          // shed — refused by name, with ZERO calls.
          return {
            ok: false,
            code: APP_HTML_TOO_LARGE_CODE,
            message: appTooLargeForSeatMessage(tracked?.html().length ?? 0, seat),
            retryable: false,
            stopReason: 'not-run',
            outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
          };
        }
        return {
          ok: false,
          code: PROMPT_TOO_LARGE_CODE,
          message: promptTooLargeMessage(first.bytes, first.maxPromptBytes, seat?.unit),
          retryable: false,
          stopReason: 'not-run',
          // The error line names this refusal; the outcome only records that nothing was attempted.
          outcome: unchangedOutcome({ reason: 'refused', attempted: false, existing: appThere }),
        };
      }
      if (signal.aborted) {
        draft?.discard(); // a stopped turn installs nothing
        return stoppedResult();
      }

      let extraCalls = 0;

      // ---- a tool-free reply the frame could not read: ONE more call, fresh and framed. It is
      // told what was wrong in the words of ITS OWN token (the old one named the old frame), and
      // does not carry the failed reply — the code it must change is in its context.
      // (The same ONE call answers a reply that asked to read with no round left, and one whose
      // read block was the prompt's own example — each told that instead, in the host's words.)
      const missed: Unread | undefined = unread;
      if (missed?.retry !== undefined && extraCalls < ACT_ALLOWANCE.toolFreeExtraCalls) {
        extraCalls += 1;
        const { words, form } = missed.retry;
        // (A text-workspace turn's retry is rebuilt like its other calls: the map, the windows so
        // far — and it may still be answered a round of requests, if one is left.)
        await converse({
          // A call AFTER the first: its block is rebuilt from the draft once the act has changed it.
          context: showApp('later', message, history)?.context ?? contextBlock,
          history,
          seed: message,
          form,
          compose: (token) => `${message}\n\n${fillWorkspacePrompt('builder-follow-up', { lastError: words(token) }).trim()}`,
          ...asText('later'),
        });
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
        // (Inside the act's ONE pool: a repair round is a segment like any other, and `callModel` makes no call the pool has no segment for.)
        const left = toolFree ? extraCalls < ACT_ALLOWANCE.toolFreeExtraCalls : repairs < ACT_ALLOWANCE.repairRounds;
        const said = last as Extract<Called, { sent: true }> | undefined;
        if (!REPAIRABLE_HOLD_KINDS.includes(hold.kind) || !left || app === undefined || failure !== undefined || said?.stop !== 'end') break;
        if (toolFree) extraCalls += 1;
        else repairs += 1;
        const before = act.edits;
        await refreshHead();
        // Where the block shows the map, not the code, the note adds the part of the draft the
        // check's error points into — under the FILE's line numbers (AC5).
        const failing = hold.kind === 'start-up' ? failingWindow(tracked.html(), hold.reasons, noteResultChars()) : '';
        // (A brain without tools: the note written for the MAP view carries the windows it had read,
        // cut again from the draft, and the failing window; the one for the whole view needs neither.)
        const note = (withHistory: boolean, mapped = false): string => handoffNote('held', heldWordsForModel(hold), withHistory, failing, mapped);
        // The draft WHOLE in the block where it fits the model's share; else its map, rebuilt from
        // the draft — the note carries none, so the map is sent once.
        // (A repair replays no messages: the thread's history rides inside the note itself.)
        const view = showApp('repair', note(true), []);
        if (view === undefined) break;
        const repairCall = (withHistory: boolean): ModelCall => {
          const mapView = asText('repair').text;
          return { context: view.context, workspace: view.workspace, history: [], seed: note(withHistory), ...(mapView !== undefined ? { text: { ...mapView, seed: note(withHistory, true) } } : {}) };
        };
        let repair = await converse(repairCall(true));
        // Under a capped seat the thread history is the one part the note can shed.
        if (!repair.sent && repair.why === 'host-fit') repair = await converse(repairCall(false));
        if (!repair.sent) break;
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
      /** The HOST ended the act at its allowance (AC17): what the draft holds is committed, and the turn says it stopped early (AC22). */
      const spent = stopReason === 'allowance';
      const stoppedEarly = failure !== undefined ? ('failed' as const) : cut ? ('cut-off' as const) : spent ? ('allowance' as const) : undefined;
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
                : spent
                  ? // The host's own stop, in the host's words: nothing was changed before the allowance ran
                    // out — or before the window did (a conversation that could not be carried on for lack of room).
                    unchangedOutcome({
                      reason: 'no-change',
                      attempted,
                      existing: appThere,
                      schemaChanged,
                      detail: noRoomToGoOn
                        ? `the model’s context window${budget.inputTokens !== undefined ? ` (${formatCount(budget.inputTokens)} tokens for a request)` : ''} filled up before the change was made, and has no room to carry it on beside the builder’s own instructions — a larger window is needed`
                        : 'the turn reached the most model calls one request may make before the change was made',
                      ...(noRoomToGoOn ? { retryable: false } : {}),
                    })
                  : // A SCHEMA-ONLY TURN IS NOT A FAILURE (ruling 3): the database changed and no file
                  // call was made at all, beside code that exists and was left alone.
                  unchangedOutcome({ reason: 'no-change', attempted, existing: appThere, schemaChanged, schemaOnly: schemaChanged && act.fileCalls === 0 && existing });
      }
      const text = texts.join('\n\n');
      if (failure === undefined) return { ok: true, text, stopReason, outcome };
      // A TURN THAT ENDS ON A CONTEXT REFUSAL SAYS SO IN THE HOST'S WORDS (slice 19, rule 4; C1). The
      // provider refused a request as too large and no smaller one could be sent — or the act had
      // no conversation left to send it in. What a person is shown is the window the provider
      // NAMED and what the builder needs; the provider's error body is in none of it.
      if (failure.limit?.kind === 'context') return { ok: false, code: CONTEXT_WINDOW_TOO_SMALL_CODE, message: windowTooSmallWords(), retryable: false, stopReason, outcome };
      return { ok: false, code: failure.code, message: failure.message, retryable: failure.retryable, stopReason, outcome };
    },
  };
}
