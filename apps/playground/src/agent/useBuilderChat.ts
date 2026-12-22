// useBuilderChat.ts — the chat state machine shared by the Builder view and the Run
// view's chat rail. Wraps a BuilderAgent (subscription SSE or direct in-browser) and
// exposes plain message state; the artifact event is what turns a reply into a
// "run it" card.
//
// Living-apps evolution (TASK-20260803-app-context-chat):
// - Every turn carries the attached app's context (code, schema, wiki docs, history) —
//   built per turn from the user DB via buildAppTurnContext (AC4).
// - The thread→app pin is DURABLE (review F10): the thread row records the installed
//   app id; a resumed thread versions the SAME app instead of installing a duplicate.
// - The bootstrap turn — the one that produced the app's v1 artifact (review F9) — is
//   pinned in the DB and survives any pruning for the life of the app (AC5).
// - Artifact cards persist in message `meta` and re-render on rehydration.
// - The brain's ASK card (TASK-20261010-host-broker PR-2, D-PR2-11): `access_propose` stages ONE
//   ask per turn on the agent's message (`meta.access`, beside `meta.schedule`), through the
//   builder's handlers and the lanes' deps alike; `resolveAccess` records the user's answer by
//   merging the row's meta; the rehydrate keeps only a card for the THREAD's pinned app (S10).
// - The CHAT DOOR (PR-2, D-PR2-10): a DATA-lane turn beside an OWNED app whose chat brain is a
//   keyed BYOK or local route (`chatDoorOpen(chatBrainRoute(…))` — never the host, subscription,
//   webllm or demo brains) materialises, ONCE per turn and through a lazy edge to the Access
//   Service, every table the user let this app read; the set reaches the data lane's context (the
//   host's framing, never a row) and the data tools' `shared` seat, whose `data_query` records the
//   read on the source's history before any shared row reaches the brain. No other lane opens it.
// - *Fetch new data first* (TASK-20261010-host-broker PR-5, D-PR5-20; T-D Q12/Q13): `send`'s third
//   argument, the run rail's toggle. Consumed only when the turn OPENS the data door — after routing,
//   before the shared tables are copied (`onConsumed` tells the toggle); a turn routed elsewhere runs
//   no fetch. The fetch is `chatFetch.ts`'s: what it came to rides the person's message as STRUCTURED
//   facts (`fetched` — Gate-5 G5-17), persisted in the row's meta as the protocol's strict list,
//   checked when written and again when read, and re-worded from `FETCH_FIRST` every time
//   (`fetchNote` is those words, in memory only; the retired free-text `meta.fetchNote` is never read
//   and never written — a row is never host words). The same fact joins the turn's context as ONE host
//   line. A stop during the fetch ends the WHOLE turn — nothing routed further, no brain call — and
//   keeps the message with its facts, PERSISTED, with no agent row (P3-8).
// - The chat's CROSS-APP card (TASK-20261010-host-broker PR-5, D-PR5-10…14): on a `data_write` turn
//   through the chat door, `data_propose_write` may stage ONE change to another app's table — under
//   its own key `meta.accessWrite`, and ONE card per turn across it and the own `dataWrite`. The
//   seat's `planWrite` is bound by `laneTools.ts` to the turn's caller. `approveAccessWrite` runs the
//   apply under the same `approvalsInFlight` guard as the own card and persists the answer to the
//   CARD's thread, read through a ref when the act begins (SC14); `declineAccessWrite` settles it.
//   The rehydrate re-admits a persisted card only through the strict reader, and only for the
//   thread's pinned app; `metaToDataWrite` is allow-list strict too — a `dataWrite` carrying any
//   seat of another card (a `target`) or an unknown one is no card at all (S3, S4), and so is one
//   whose outcome, undo id or undo flag is present in any shape but its own (Gate-5 G5-1). The card's
//   module is reached LAZILY: it carries the access engine, which this hook never loads up front.
//   Both acts read the CURRENT message, never the card they were clicked on: a settled card is
//   never applied or cancelled again (G5-16 ii-6); the thread they persist to is read through a ref
//   set before paint (ii-5).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { AgentTool, AgentTurnEvent } from '@snugprotocol/adapters';
import { OWN_UNDO_APPROVAL_BUCKET, type UserDb } from '@snugprotocol/db';
import {
  AUTH_WIZARD_DIRECTIVE_KIND,
  CHAT_FETCH_FACTS_MAX,
  DATA_WRITE_OUTCOMES,
  chatFetchFactsSchema,
  ownUndoEntrySchema,
  type AuthWizardDirective,
  type ChatFetchFact,
  type DataWriteOutcome,
  type RenderDirective,
  type ScheduleProposal,
} from '@snugprotocol/protocol';

import { directiveToMeta, metaToDirective, scanForRenderDirective } from './renderDirective.js';
import { HOST_BRAIN_REFUSED_CODE } from '../platform/platform.js';
import { createServerArtifactFetch } from '../state/library.js';
import { resolveModelForApp } from '../state/appModel.js';
import { applyBuilderPickToApp, useBuilderPick } from '../state/builderModel.js';
import { useLocalUrl, useMode, useModel, useProvider } from '../state/mode.js';
import { currentBrain, resolveTurnMode, useBrain } from '../state/webllm.js';
import { getUserDb } from '../state/userdb.js';
import { initialLlmInspectorState, llmInspectorReduce, type LlmInspectorState } from '../run/llmInspector.js';
import { rehearseUpdate } from '../run/rehearse.js';
import { patchSession, peekThreadSession, stopThread, useThreadSession, type ThreadSession } from './threadSessions.js';
import { HUB_HEARD_META_KEY, LAST_REPLY_NOTE_HEADING, buildAppTurnContext } from './appContext.js';
import { buildIntentTurnContext } from './intentContext.js';
import { classifierApplies, routeChatMessage, type ChatRoute, type RoutedLane } from './chatRouter.js';
import { HOST_CONTEXT_CAPS } from './promptBudget.js';
import type { PendingWriteProposal } from './dataTools.js';
import { createAppTargetSink, type ArtifactSink } from './artifactSink.js';
import { needsSynthesizedContract } from './runtimeContractSynthesis.js';
import { finalizeConnectionDeclaration } from './connectionPipeline.js';
import { knowledgeDeliveryFor } from './knowledgeDelivery.js';
import { authChoiceForPersistedRow, metaToAuthChoice, type AuthChoiceSeed } from './authChoiceCard.js';
import { buildPresentCardTool, metaToCard, sanitizeCardText, type ChatCardState } from './cards.js';
import { FETCH_FACTS } from './copy.dataWrite.js';
import { accessCardToMeta, metaToAccessCard, persistAccessResolution, stageAccessCard, type AccessCardResolution, type AccessCardState, type PersistedAccessCard } from './accessCard.js';
import type { AccessProposal } from './accessProposeTool.js';
import type { AccessWriteCardState, PersistedAccessWrite } from './accessWriteCard.js';
import { chatBrainRoute, chatDoorOpen } from '../access/egress.js';
import type { AccessCaller } from '../access/policy.js';
import type { MaterialisedSet } from '../access/service.js';
import type { UndoOutcome } from '../access/writeBroker.js';
import { appMayUseAccess } from '../run/appCapabilityRules.js';
import type { SharedTablesSeat } from './dataTools.js';
import { laneToolsFor } from './laneTools.js';
import { metaToScheduleCard, persistScheduleResolution, scheduleCardToMeta, stageScheduleCard, type ScheduleCardResolution, type ScheduleCardState } from './scheduleCard.js';
import { ADAPTER_KINDS, type AdapterKind } from './adapter.js';
import {
  createDirectBuilder,
  createServerBuilder,
  isFileTool,
  outcomeOfCommit,
  type ArtifactEvent,
  type BuilderAgent,
  type BuildHandlers,
  type BuildResult,
  type BuildStep,
} from './builder.js';
import { createActAllowance } from './turnHarness.js';
import { CHECKING_UPDATE_ACTIVITY, attemptedChange, metaToUpdateNotice, noticeForOutcome, unchangedOutcome, type ActTried, type BuildOutcome, type UpdateNotice } from './turnOutcome.js';

export interface ChatMessage {
  id: number;
  role: 'user' | 'agent';
  /** What the UI renders: the raw user idea, or the agent's (streamed) reply. */
  displayText: string;
  /** User messages only: what actually went to the transport (e.g. the KB-templated idea). */
  wireText?: string;
  streaming?: boolean;
  error?: { code: string; message: string; retryable: boolean };
  /**
   * What the turn did NOT do to the app, or did although it stopped early (TASK-20261221-proven-
   * updates AC5): a turn that tried to change the app and left it as it was says so here, with
   * the reason and whether asking again can help — plain text, never an error line. Persisted on
   * the row (`meta.update`) and read back strictly, so what is stored is true to what happened.
   */
  notice?: UpdateNotice;
  artifact?: ArtifactEvent;
  /** A VALIDATED auth_wizard render directive found in the reply (AL-04 D9). */
  directive?: AuthWizardDirective;
  /** Visible note when a claimed directive failed validation and was dropped (D9). */
  directiveNote?: string;
  /**
   * A v4 `connection_requirement` that the post-turn pipeline actually PERSISTED (P3).
   *
   * It carries only the (appId, slot) the row lives at plus the provider NAME for the
   * card's label — never the requirement itself. That is the doorbell rule made
   * structural: the card can name what was declared and open the wizard on it, but what
   * the user REVIEWS is read from the row, so nothing on this message can influence it.
   */
  connection?: { appId: string; slot: string; providerName: string };
  /**
   * The provider offers MORE THAN ONE way in (TASK-20260812-auth-kind-choice). For a
   * registry provider this is a pointer — the card reads the pinned options itself;
   * for an unregistered one it carries the turn's validated inference alternatives,
   * re-admitted again on every read. Rendering is gated on the LIVE row, so a card
   * over a chosen/approved row shows nothing.
   */
  authChoice?: AuthChoiceSeed;
  /**
   * A STAGED data-write proposal awaiting the user's approval (ADR-0019 D8).
   *
   * Present only because `data_propose_write` successfully dry-ran it, so the card can
   * never advertise a change that was never previewed — the same rule the connection
   * card follows. `outcome` is set once the user resolves it, which is what stops the
   * card offering "apply" a second time.
   */
  dataWrite?: DataWriteCardState;
  /**
   * An inline choice card the model presented via `present_card`
   * (TASK-20260815-inline-cards, ADR-0031 §3). Resolution is UI-only authority: the
   * pick becomes the next USER MESSAGE, routed like any other — never a capability.
   */
  card?: ChatCardState;
  /**
   * A schedule SUGGESTION staged by `schedule_propose` (TASK-20261009 P1, ADR-0074 §4) —
   * the builder's or the chat lane's. Present only because the tool's sink accepted a
   * proposal the protocol's schema parsed; the card can enable nothing itself (the one
   * consent surface and the one writer do), and `resolution` records the user's answer.
   */
  schedule?: ScheduleCardState;
  /**
   * The brain's ASK to read another app's data, staged by `access_propose` (TASK-20261010-host-broker
   * PR-2, D-PR2-11). Present only because the tool's hook accepted an ask the protocol's schemas
   * parsed; the card can allow nothing itself (the one consent sheet and the one writer do), and
   * `resolution` records the user's answer.
   */
  access?: AccessCardState;
  /**
   * A change the chat's AI proposed to ANOTHER app's table (TASK-20261010-host-broker PR-5,
   * D-PR5-10), under its own key — strict both ways (`agent/accessWriteCard.ts`).
   */
  accessWrite?: AccessWriteCardState;
  /**
   * User messages only: what *fetch new data first* came to before this turn read the other
   * apps' data (PR-5, D-PR5-20) — the host's words, re-worded from `fetched` by `FETCH_FACTS`; in
   * memory only, never persisted (Gate-5 G5-17).
   */
  fetchNote?: string;
  /** User messages only: the same, as the facts persisted on the row (`meta.fetched`) — what the log renders, each name isolated. */
  fetched?: readonly ChatFetchFact[];
  /**
   * What this turn actually ran on (TASK-20260826, ADR-0059 rule 3) — stamped by the
   * builder's `onBrain` from the resolved adapter config, persisted in message meta,
   * rehydrated on read. Provenance of the ROW, never re-derived from live settings:
   * a later mode switch must not relabel history. ChatLog tags `'demo'` rows.
   * Absent on user messages, subscription turns, and rows predating the field.
   */
  brainKind?: AdapterKind;
}

/**
 * A proposal as the chat renders it: the staged change plus how it was resolved. `outcome` is one of
 * the protocol's `DATA_WRITE_OUTCOMES` — the ONE list a persisted row's is re-admitted from, and the
 * list the untrusted import reads too (PR-4 D-PR4-12; Gate-5 G5-1). `undone` is the user's undo of an
 * applied change (D-PR4-19).
 */
export interface DataWriteCardState extends PendingWriteProposal {
  outcome?: DataWriteOutcome;
  /** Rows actually affected, recorded once applied. */
  executed?: number[];
  /**
   * The applied change's entry in the app's approval undo bucket (PR-4, D-PR4-6/19) — the card
   * offers *undo* while the journal holds it live. Absent: never captured, or before PR-4.
   */
  undoId?: string;
  /** `false`: applied, but not captured — the card says it can't be undone. */
  undoable?: boolean;
  /**
   * The USER-DB row this card is persisted on, so resolving it can persist too (R-M5).
   *
   * Absent until the turn finalizes (the row does not exist while the turn is streaming)
   * and on any card whose message predates this field — resolution then stays in-memory
   * for that session, which is the pre-R-M5 behavior rather than a new failure.
   */
  messageRowId?: number;
}

/**
 * One rendered step of the build timeline (AC9/AC10). Unlike the old single `activity`
 * slot, steps accumulate in order within a turn and carry their own completion state.
 */
export interface BuildStepView {
  /** Tool name — the timeline's identity key within a turn. */
  tool: string;
  /** Human label ("designing the app’s database…"). */
  label: string;
  /** True once the tool's result came back (AC10). */
  done: boolean;
}

export interface BuilderChat {
  messages: ChatMessage[];
  busy: boolean;
  /** Reasoning-pill label while the agent works ("consulting the knowledge base…"). */
  activity: string | undefined;
  /** Ordered, live build steps for the current turn — cleared when the next turn starts. */
  steps: BuildStepView[];
  lastArtifact: ArtifactEvent | undefined;
  /** The app this thread is durably attached to (pin or recorded install), if any. */
  attachedAppId: string | undefined;
  /** Bumped when the app's schema or wiki docs change — refresh signal for panels. */
  knowledgeEpoch: number;
  /**
   * The thread's LLM round-trip inspector (ADR-0062): lives on the thread session, so
   * it survives navigation and thread switches — in memory only, redacted, bounded.
   */
  llmInspector: LlmInspectorState;
  /**
   * `displayText` is what the user's bubble shows; `wireText` (defaults to
   * `displayText`) is what the transport actually sends — internal prompt templates
   * belong in `wireText`, never on screen.
   */
  send: (displayText: string, wireText?: string, options?: ChatSendOptions) => void;
  stop: () => void;
  /**
   * The not-changed notice's retry action (AC5): ask again WHAT WAS SENT to the turn behind that
   * agent message — its words, its wire text, and the options the send carried (*fetch new data
   * first*). A new turn like any other — nothing is replayed. The wire text and the options live
   * with the page, not with the row: after a reload a retry re-sends the row's text alone.
   */
  retryUpdate: (messageId: number) => void;
  /**
   * The stopped-early notice's continue action (AC22): the act behind that agent message ran out of
   * what one request may spend, with its edits kept. Continuing is a NEW user act in the same
   * thread, in the host's own fixed words (`CONTINUE_UPDATE_MESSAGE`) — the history already holds
   * the request and the host's note that the app was updated and the turn not finished. Does
   * nothing under a message whose notice is not continuable.
   */
  continueUpdate: (messageId: number) => void;
  /**
   * Apply a staged data-write proposal (ADR-0019 D8). THE ONLY path from the chat to the
   * user's data, and it re-validates before executing — the model cannot reach it.
   */
  approveDataWrite: (proposal: DataWriteCardState, messageId: number) => void;
  /** Decline it. Executes nothing; the card settles as cancelled. */
  declineDataWrite: (proposal: DataWriteCardState, messageId: number) => void;
  /**
   * Apply the chat's CROSS-APP card (TASK-20261010-host-broker PR-5, D-PR5-14): the change to another
   * app's table, re-checked against the access as it is now — the only path from the chat to it.
   */
  approveAccessWrite: (card: AccessWriteCardState, messageId: number) => void;
  /** Cancel it: nothing reaches the other app; the card settles as cancelled. */
  declineAccessWrite: (card: AccessWriteCardState, messageId: number) => void;
  /**
   * Undo an applied card's change (TASK-20261010-host-broker PR-4, D-PR4-19): the user's act, through
   * the app's approval bucket; done, the card settles as `undone` and so does its row.
   */
  undoDataWrite: (card: DataWriteCardState, messageId: number) => Promise<UndoOutcome>;
  /** The undo ids of this thread's applied cards that the journal still holds LIVE — read, never trusted from a row. */
  dataWriteUndoable: ReadonlySet<string>;
  /**
   * Resolve a presented inline card (TASK-20260815-inline-cards): persists the pick and
   * sends it as the next USER message. UI-only authority by construction.
   */
  selectCardOption: (card: ChatCardState, messageId: number, optionId: string) => void;
  /**
   * Record how the user answered a schedule SUGGESTION card (TASK-20261009 P1; the ChatLog
   * contract `onResolveSchedule`): `scheduled` with the task the one writer created, or
   * `declined`. The card is UI, not a gate — this records an answer, it never enables a task —
   * and the answer is persisted through the hook's own meta path (the data-write card's rule).
   */
  resolveSchedule: (card: ScheduleCardState, messageId: number, resolution: Exclude<ScheduleCardResolution, 'stale'>, taskId?: string) => void;
  /**
   * Record how the user answered the brain's ASK card (TASK-20261010-host-broker PR-2; the ChatLog
   * contract `onResolveAccess`). The card is UI, not a gate — this records an answer the host's
   * sheet already gave (or *not now*), it never allows anything — and the answer is persisted
   * through the hook's own meta path (the schedule card's rule).
   */
  resolveAccess: (card: AccessCardState, messageId: number, resolution: AccessCardResolution) => void;
}

/**
 * What a send may carry beside its text (TASK-20261010-host-broker PR-5, D-PR5-20; T-D Q12): the run
 * rail's *fetch new data first*. `onConsumed` is called once, when the turn opens the data door and
 * the fetch starts — the toggle's cue to release; a turn routed elsewhere never calls it.
 */
export interface ChatSendOptions {
  fetchFirst?: true;
  onConsumed?: () => void;
}

export interface UseBuilderChatOptions {
  /** Per-app chat: every artifact_write versions THIS app (F9 pinning). */
  pinnedAppId?: string;
  /**
   * Observation sink for LLM activity (direct mode only) — the inspector's feed.
   * Carries starts as well as completions so the surface can render a call while it is
   * still running. IN-MEMORY ONLY: the hook never persists these (AC7/AC14).
   */
  onLlmEvent?: (event: AgentTurnEvent) => void;
  /**
   * Called at the START of every turn so the inspector can clear the previous turn.
   * Without it the ring buffer accumulates across a whole session rather than showing
   * one turn, and retains the largest entries by construction.
   */
  onTurnStart?: () => void;
  /**
   * Code-keyed observer for PROVIDER-lane request failures (TASK-20260815 AC5) — the
   * chat twin of `createNetHandlerFor`'s `onNetError` seat. RunView wires it to the SAME
   * repairable-code CTA the app runtime uses; codes only, never message substrings (N1),
   * and the caller applies the same M12 filter (blocked/denied codes surface nothing).
   */
  onProviderNetError?: (appId: string, code: string) => void;
}

/**
 * What the stopped-early notice's CONTINUE sends (AC22): the host's own words, fixed — a new user
 * message like any other, shown in the person's bubble and stored on its row.
 */
export const CONTINUE_UPDATE_MESSAGE = 'Continue the change you were making.';

/** Persisted message meta shape (owned here; the DB stores it as opaque JSON). */
interface PersistedMeta {
  /**
   * A USER row only (slice 14, carried item 3): this turn's stream reached the hub — which was
   * told the note on the last reply, in the turn's wire context — and no reply of it was stored.
   * Read by `buildAppTurnContext`, which stops repeating that note (`lastReplyNote`).
   */
  [HUB_HEARD_META_KEY]?: true;
  artifact?: { appId: string; version?: number; displayName: string };
  wireText?: string;
  /** The VALIDATED render directive — the only directive shape that persists (M1). */
  directive?: RenderDirective;
  /** A staged/resolved data-write proposal, so the card survives a reload (R-M5). */
  dataWrite?: DataWriteCardState;
  /** The auth-option choice seed — inference alternatives must survive a reload (AC7). */
  authChoice?: AuthChoiceSeed;
  /** A presented (and possibly resolved) inline choice card (TASK-20260815-inline-cards). */
  card?: ChatCardState;
  /** A staged (and possibly answered) schedule suggestion (TASK-20261009 P1) — `scheduleCardToMeta`'s shape. */
  schedule?: Omit<ScheduleCardState, 'messageRowId'>;
  /** A staged (and possibly answered) access ask (TASK-20261010-host-broker PR-2) — `accessCardToMeta`'s shape. */
  access?: PersistedAccessCard;
  /** The brain this turn ran on (TASK-20260826) — 'demo' is what the tag renders from. */
  brainKind?: AdapterKind;
  /**
   * A user row's *fetch new data first* FACTS (Gate-5 G5-17) — the protocol's strict list, never a
   * sentence. The free-text `fetchNote` it replaced (PR-5, T-D Q13) is tolerated on an old row — the
   * row loads — and never read, never written.
   */
  fetched?: readonly ChatFetchFact[];
  /** A staged (and possibly answered) cross-app change (TASK-20261010-host-broker PR-5) — `accessWriteToMeta`'s shape. */
  accessWrite?: PersistedAccessWrite;
  /** What the turn did not do to the app (TASK-20261221-proven-updates AC5) — read back only through `metaToUpdateNotice`. */
  update?: UpdateNotice;
}

/** Strict read of a persisted brain kind — junk in an imported row is no kind at all.
    Validates against adapter.ts's single-homed ADAPTER_KINDS, so a newly-added kind
    can never be silently stripped from rehydrated rows (Gate-5 review). */
function metaToBrainKind(meta: unknown): AdapterKind | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const stored = (meta as PersistedMeta).brainKind;
  return typeof stored === 'string' && (ADAPTER_KINDS as readonly string[]).includes(stored)
    ? (stored as AdapterKind)
    : undefined;
}

/**
 * Persist a resolved proposal's outcome onto its stored message (R-M5).
 *
 * Without this, approving a change and reloading re-renders the card as still pending and
 * offers "apply" a second time — and the drift guard cannot always save that, since an
 * INSERT into a table with no unique constraint re-applies cleanly.
 *
 * Best-effort by design: a card with no `messageRowId` (turn still streaming, or a message
 * that predates the field) keeps its in-memory resolution, which is exactly the behavior
 * before this fix. Failing to write an audit field must never break the surface that just
 * successfully applied the user's change.
 */
function persistResolution(
  db: {
    updateChatMessageMeta(id: number, meta: unknown): void;
    listChatMessages(threadId: string): { id: number; meta?: unknown }[];
  },
  threadId: string,
  proposal: DataWriteCardState,
  resolved: DataWriteCardState,
): void {
  const rowId = proposal.messageRowId;
  if (rowId === undefined) return;
  try {
    // MERGE, never replace: the same message can also carry an artifact card or a render
    // directive, and resolving a data write must not delete them. A row the thread does not hold is
    // never written — merging onto nothing would replace its meta (Gate-5 G5-16 ii-5).
    const row = db.listChatMessages(threadId).find((m) => m.id === rowId);
    if (row === undefined) return;
    const base = typeof row.meta === 'object' && row.meta !== null ? (row.meta as PersistedMeta) : {};
    db.updateChatMessageMeta(rowId, { ...base, dataWrite: resolved });
  } catch {
    // The change itself already landed; an unwritable audit field is not worth a throw.
  }
}

const isDataWriteOutcome = (value: unknown): value is DataWriteOutcome => typeof value === 'string' && (DATA_WRITE_OUTCOMES as readonly string[]).includes(value);
/** An undo id is the journal's: a lowercase uuid v4 — the entry schema's own rule, never restated. */
const isUndoId = (value: unknown): value is string => ownUndoEntrySchema.shape.id.safeParse(value).success;

/** Every seat an OWN data-write card may persist (PR-5, D-PR5-10) — a row with any other is no card (S3, S4). */
const DATA_WRITE_KEYS: ReadonlySet<string> = new Set<keyof DataWriteCardState>([
  'appId',
  'statements',
  'params',
  'summary',
  'previewed',
  'outcome',
  'executed',
  'undoId',
  'undoable',
  'messageRowId',
]);

/**
 * Rebuild a data-write card from a persisted row, or `undefined` if the row cannot be
 * trusted to render one (R-M5).
 *
 * Validated on every READ rather than on write alone, matching the artifact and directive
 * seats: these rows travel through export/import and sync, so a shape that drifted or was
 * crafted elsewhere must render as NO card rather than as a card that misrepresents what
 * the user would be approving.
 *
 * Deliberately NOT re-previewed here. The counts were computed when the proposal was
 * staged and the data may have moved since — but `executeApprovedWrite` already re-runs
 * the dry run at approve time and halts on drift, so a stale card cannot execute a stale
 * change. Re-previewing on every rehydration would mean a scratch run per render for a
 * number the execute path recomputes anyway.
 *
 * ALLOW-LIST STRICT (TASK-20261010-host-broker PR-5, D-PR5-10; S3, S4): a seat outside the own
 * card's — a cross-app `target`, a `sourceAppId`, a `grantId`, anything unknown — drops the WHOLE
 * card. Rebuilding field by field would have kept the rest as an OWN card, so a row planted with
 * another app's target would come back as a change to this one.
 */
function metaToDataWrite(meta: unknown): DataWriteCardState | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const staged = (meta as PersistedMeta).dataWrite;
  if (staged === undefined || typeof staged !== 'object' || staged === null) return undefined;
  if (Object.keys(staged).some((key) => !DATA_WRITE_KEYS.has(key))) return undefined;
  const { appId, statements, params, summary, previewed, outcome, executed, undoId, undoable } = staged as Record<keyof DataWriteCardState, unknown>;
  if (typeof appId !== 'string' || typeof summary !== 'string') return undefined;
  if (!Array.isArray(statements) || statements.length === 0) return undefined;
  if (!statements.every((sql) => typeof sql === 'string')) return undefined;
  if (!Array.isArray(previewed) || !previewed.every((n) => typeof n === 'number')) return undefined;
  // THE BELT (TASK-20261010-host-broker PR-4, D-PR4-12; Gate-5 G5-1): each seat a row could plant is
  // re-admitted only in its own shape — an outcome from the protocol's list, an undo id as a uuid, the
  // flag as a boolean — and one PRESENT in any other shape drops the WHOLE card: "answered" is a value
  // the reader accepts, never a key, and a card that came back unresolved would carry a live *apply*
  // (DB-1, SA-1, SB-1). An absent outcome is a card still waiting.
  if (outcome !== undefined && !isDataWriteOutcome(outcome)) return undefined;
  if (undoId !== undefined && !isUndoId(undoId)) return undefined;
  if (undoable !== undefined && typeof undoable !== 'boolean') return undefined;
  return {
    appId,
    statements,
    params: Array.isArray(params) ? params : statements.map(() => []),
    summary,
    previewed,
    ...(isDataWriteOutcome(outcome) ? { outcome } : {}),
    ...(Array.isArray(executed) && executed.every((n) => typeof n === 'number') ? { executed } : {}),
    ...(isUndoId(undoId) ? { undoId } : {}),
    ...(typeof undoable === 'boolean' ? { undoable } : {}),
  };
}

/**
 * The fetch facts on a persisted USER row (Gate-5 G5-17), re-admitted only as the protocol's strict
 * list: a row travels through export, import and sync, and a list the reader cannot vouch for whole
 * is no facts at all — the message still loads. The retired `meta.fetchNote` is never read.
 */
function metaToFetched(meta: unknown): ChatFetchFact[] | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const parsed = chatFetchFactsSchema.safeParse((meta as PersistedMeta).fetched);
  return parsed.success ? parsed.data : undefined;
}

/**
 * What the fetch came to, as a user row may carry it (G5-17): every fact the reader would re-admit
 * (`chatFetch` folds and caps each name), at most `CHAT_FETCH_FACTS_MAX` — checked whole with the
 * reader's own schema before it is written, so what is written is what a reload reads; or no facts
 * at all (never an empty list).
 */
function factsForRow(facts: readonly ChatFetchFact[]): ChatFetchFact[] | undefined {
  const admitted = facts.filter((fact) => chatFetchFactsSchema.safeParse([fact]).success).slice(0, CHAT_FETCH_FACTS_MAX);
  const parsed = chatFetchFactsSchema.safeParse(admitted);
  return parsed.success ? parsed.data : undefined;
}

/** The facts on a message: as persisted, and in `FETCH_FIRST`'s words (`FETCH_FACTS`, the one wording). */
const fetchedOnMessage = (fetched: readonly ChatFetchFact[]): Pick<ChatMessage, 'fetched' | 'fetchNote'> => ({ fetched, fetchNote: FETCH_FACTS.note(fetched, Date.now()) });

let messageSeq = 0;

/**
 * Tool name → timeline label. Shared by both modes: direct mode names tools locally,
 * subscription mode gets the same names over the `step` SSE event, so one map serves
 * both. An unknown tool still gets a step (falling back to its raw name) — a new
 * server-side tool must never render as a blank row.
 */
const STEP_LABELS: Record<string, string> = {
  snug_knowledge: 'consulting the knowledge base…',
  artifact_write: 'writing the app file…',
  schema_apply: 'designing the app’s database…',
  app_doc_write: 'updating the app’s docs…',
  runtime_contract_write: 'noting how the app should think at run time…',
  data_query: 'querying the app’s data…',
  data_propose_write: 'preparing a data change…',
  provider_request: 'calling the connected service…',
  present_card: 'asking you to choose…',
  schedule_propose: 'suggesting a schedule…',
  access_propose: 'asking to read another app’s data…',
};

const stepLabel = (tool: string): string => STEP_LABELS[tool] ?? `${tool.replace(/_/g, ' ')}…`;

/**
 * Fold one start/end step into the timeline. `start` appends (or re-opens a repeat
 * call of the same tool); `end` completes the newest open step for that tool — a tool
 * legitimately runs more than once per turn (two KB consults is the exact case that
 * used to blow the old iteration ceiling).
 */
function applyStep(current: BuildStepView[], step: BuildStep): BuildStepView[] {
  if (step.phase === 'start') {
    return [...current, { tool: step.tool, label: stepLabel(step.tool), done: false }];
  }
  // Newest open step for that tool (no findLastIndex — the lib target is ES2022).
  let index = -1;
  for (let i = current.length - 1; i >= 0; i--) {
    const entry = current[i] as BuildStepView;
    if (entry.tool === step.tool && !entry.done) {
      index = i;
      break;
    }
  }
  if (index === -1) return current;
  const next = current.slice();
  next[index] = { ...(next[index] as BuildStepView), done: true };
  return next;
}

// The lane-scoped tool selection lives in `laneTools.ts` (Gate-5 PR-B M4) and is re-exported
// here so every importer — the lanes test, the router test — keeps its one import.
export { laneToolsFor, type LaneToolDeps } from './laneTools.js';

function metaToArtifact(meta: unknown): ArtifactEvent | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const artifact = (meta as PersistedMeta).artifact;
  if (artifact === undefined || typeof artifact.appId !== 'string') return undefined;
  return {
    artifactId: artifact.appId,
    displayName: typeof artifact.displayName === 'string' ? artifact.displayName : 'your app',
    ...(typeof artifact.version === 'number' ? { version: artifact.version } : {}),
  };
}

/**
 * The demo brain's refusal, by name (TASK-20261221-proven-updates AC10): the tool result its
 * script receives, and the reply the chat shows in place of the script's sign-off.
 */
export const DEMO_OVERWRITE_REFUSAL =
  'the demo brain only builds new apps — it never changes one that already exists, so this app was not changed. connect a brain to change it.';

export interface DemoOverwriteGuard {
  /** Whether the turn now writing runs on the demo brain — the builder's own per-send stamp. */
  isDemoTurn: () => boolean;
  /** Told once per refused write, so the turn's reply can say what happened. */
  onRefused?: () => void;
  /** Injectable for tests; defaults to the page user DB (the inner sink's own default). */
  getDb?: () => Promise<UserDb>;
}

/**
 * THE DEMO BRAIN NEVER OVERWRITES AN APP (AC10). Its script writes the same tiny oracle whatever
 * was asked, so beside an app that already exists a write is never the change the user wanted:
 * a demo turn's write to an EXISTING target is refused — thrown, which the tool loop hands back
 * to the script as data — and nothing is saved. A first build (no app under the target yet) and
 * every non-demo turn pass straight through, so the wrapper changes nothing else.
 *
 * It lives HERE, where the demo agent is built, and wraps the sink from outside: the sink's own
 * module is untouched by it.
 */
export function refuseDemoOverwrite(sink: ArtifactSink, guard: DemoOverwriteGuard): ArtifactSink {
  const getDb = guard.getDb ?? getUserDb;
  return {
    ensureTargetId: () => sink.ensureTargetId(),
    async write(html, title) {
      if (guard.isDemoTurn()) {
        const targetId = await sink.ensureTargetId();
        const db = await getDb();
        if (db.getApp(targetId) !== undefined) {
          guard.onRefused?.();
          throw new Error(DEMO_OVERWRITE_REFUSAL);
        }
      }
      return sink.write(html, title);
    },
    // The turn draft (AC4) is a second way to change an app that exists — a draft is only ever
    // opened on one — so the same refusal stands at its door: a demo turn applies nothing to it.
    // Asked per apply, not when the draft opens: the builder stamps the brain around that moment.
    async beginDraft() {
      const draft = await sink.beginDraft?.();
      if (draft === undefined) return undefined;
      return {
        ...draft,
        apply(next, step) {
          if (guard.isDemoTurn()) {
            guard.onRefused?.();
            throw new Error(DEMO_OVERWRITE_REFUSAL);
          }
          draft.apply(next, step);
        },
      };
    },
  };
}

/** What the demo guard knows about ONE turn: the brain it runs on, and whether a write of its was refused. */
interface DemoTurnStamp {
  demo: boolean;
  refused: boolean;
}

/**
 * The stamp of each thread session's CURRENT turn (AC10). Keyed on the session, never held on the
 * hook: a turn belongs to its thread session (ADR-0062) and outlives the view, while one mounted
 * hook serves whichever thread is on screen — so a stamp on the hook was cleared by a send in
 * ANOTHER thread while a demo turn here was between its stamp and its write. A session runs one
 * turn at a time (`busy`), so its entry is that turn's; weak, so a dropped session takes it along.
 */
const demoTurnStamps = new WeakMap<ThreadSession, DemoTurnStamp>();

/**
 * What each send carried beside its text, by the user message it made (TASK-20261221-proven-updates,
 * slice 6 ruling 5) — so the notice's retry re-sends what was sent. Per thread session, in memory
 * only: an option holds a callback, and nothing of it is stored with the row.
 */
const sentOptions = new WeakMap<ThreadSession, Map<number, ChatSendOptions>>();

export function useBuilderChat(threadId: string, options: UseBuilderChatOptions = {}): BuilderChat {
  const { pinnedAppId, onLlmEvent: onLlmEventOption, onTurnStart: onTurnStartOption } = options;
  const mode = useMode();
  const provider = useProvider();
  const model = useModel();
  const localUrl = useLocalUrl();
  const brain = useBrain();
  /** The build page's pending pick for a thread with no app yet (TASK-20260821 AC12). */
  const builderPick = useBuilderPick();
  // ADR-0062: every piece of turn state lives on the thread's SESSION — a module-level
  // store that outlives this hook. Two views of one thread share one session, and a view
  // that unmounts mid-turn leaves the turn streaming into it; the only abort is the
  // user's explicit stop (or a user-DB swap seam, see threadSessions.ts).
  const { session, state } = useThreadSession(threadId);
  const { messages, busy, activity, steps, lastArtifact, threadAppId, knowledgeEpoch, llmInspector } = state;

  const attachedAppId = pinnedAppId ?? threadAppId;

  /**
   * What the acts read when they BEGIN, never a value closed over by an older render (TASK-20261010-
   * host-broker PR-5; next-steps' two stale closures, SC14): the thread a card lives in, and the
   * host's provider-error observer. A card's answer is persisted to the thread it was on when the act
   * began, whatever is on screen when the apply ends. Set in a LAYOUT effect (Gate-5 G5-16 ii-5): a
   * passive one lags the render, so a click between the commit and that effect read the thread before.
   */
  const threadIdRef = useRef(threadId);
  const onProviderNetErrorRef = useRef(options.onProviderNetError);
  useLayoutEffect(() => {
    threadIdRef.current = threadId;
    onProviderNetErrorRef.current = options.onProviderNetError;
  }, [threadId, options.onProviderNetError]);

  const onInstall = useCallback(
    (appId: string): void => {
      // Durable thread→app pin (review F10): mirrored on the session, recorded on the row.
      patchSession(session, { threadAppId: appId });
      // The build page's pending pick becomes the new app's pin (TASK-20260821 AC12):
      // the thread routed on it, so the app it produced must keep routing there.
      applyBuilderPickToApp(appId);
      void getUserDb().then((db) => {
        // A turn that outlived its thread (deleted from the sidebar, or a DB swap) must
        // not resurrect the thread row: the install itself is the user's work and
        // stays, but the row it would re-create was just deleted (Gate-5 review).
        if (peekThreadSession(threadId) !== session) return;
        db.upsertThread(threadId, { appId });
      });
    },
    [session, threadId],
  );

  const sink = useMemo(
    () =>
      createAppTargetSink({
        ...(pinnedAppId !== undefined ? { pinnedAppId } : {}),
        ...(pinnedAppId === undefined && threadAppId !== undefined ? { initialTargetId: threadAppId } : {}),
        onInstall,
        // AC4: a change to an app that exists is rehearsed before its ONE version is saved.
        verify: rehearseUpdate,
      }),
    [pinnedAppId, threadId, threadAppId, onInstall],
  );
  /**
   * THE DEMO BRAIN NEVER OVERWRITES AN APP (TASK-20261221-proven-updates AC10). The sink every
   * direct agent below is built with refuses a demo turn's write to an app that already exists.
   * "A demo turn" is the brain the turn ACTUALLY runs on — the builder's own per-send `onBrain`
   * stamp, set at the send below — so the keyless fall-through to the demo script is guarded
   * exactly like the demo arm. The stamp read is THIS thread session's (`demoTurnStamps`): a send
   * in another thread starts another session's stamp and leaves this one alone. A first demo
   * build (no app yet) is unchanged.
   */
  const directSink = useMemo(
    () =>
      refuseDemoOverwrite(sink, {
        isDemoTurn: () => demoTurnStamps.get(session)?.demo === true,
        onRefused: () => {
          const stamp = demoTurnStamps.get(session);
          if (stamp !== undefined) stamp.refused = true;
        },
      }),
    [sink, session],
  );
  const hubArtifacts = useMemo(() => createServerArtifactFetch(), []);

  // AL-07: the experimental webllm brain overrides the configured mode entirely
  // (subscription included) — same rule as agent/transport.ts. EVERY later branch on
  // "is this a server turn?" must use serverTurn, never `mode === 'subscription'`
  // alone: with the brain overriding, the configured mode and the turn's actual path
  // disagree, and branching on the configured mode routed a demo-fallback artifact
  // through the hub fetch (found by webllmBuilderChat.test.tsx; the exact defect
  // class of lessons 2026-08-05 — switch on the call, not the stale discriminator).
  const serverTurn = resolveTurnMode(brain, mode) === 'subscription';

  const agent: BuilderAgent = useMemo(() => {
    // TASK-20260817: the attached app's per-app model routes BOTH lanes this memo
    // serves — the builder and the app-attached data chat (owner decision 1 (b)+(c),
    // which are one change because they share this agent). `appId` is passed instead of
    // a resolved `model` so `createDirectBuilder` can resolve PER SEND: this memo is
    // keyed on `attachedAppId`, not on the pick, so a model chosen mid-thread would
    // otherwise not reach the agent until something else invalidated the memo.
    //
    // The webllm/demo arms deliberately pass nothing: the brain OVERRIDES the configured
    // mode entirely (ADR-0015) and always loads its own pinned model, so threading an
    // app model there would imply a routing that cannot happen.
    if (brain.kind === 'webllm') return createDirectBuilder({ mode: 'webllm', provider, sink: directSink, localUrl });
    if (brain.kind === 'demo') return createDirectBuilder({ mode: 'byok', provider: 'mock', sink: directSink, localUrl });
    // The platform-pinned host brain (TASK-20260905-host-kit P2 / A5): the builder runs
    // on it exactly as the apps do — the file's mode/provider/keys are not consulted.
    // `appId` still rides along so the app-attached lanes keep their per-app context.
    if (brain.kind === 'host') {
      return createDirectBuilder({
        mode: 'host',
        provider,
        sink: directSink,
        localUrl,
        ...(attachedAppId !== undefined ? { appId: attachedAppId } : {}),
      });
    }
    // A FRESH thread's pending pick (TASK-20260821 AC12) routes the build turns until an
    // app exists to pin; once attached, the app's own rows own the routing and the pick
    // is ignored here (onInstall transferred it). Keyed on `builderPick`, so a pick made
    // mid-session rebuilds this memo.
    const freshPick = attachedAppId === undefined ? builderPick : undefined;
    // A pick routes only a thread of its OWN family (ADR-0078 §6, as a pin does): a BYOK pick
    // under byok — never under the mock default — and a chatgpt pick under chatgpt. Any other
    // pairing is ignored here exactly as the send path ignores a cross-family pin.
    const pickProvider = freshPick?.provider;
    const byokPick =
      mode === 'byok' && provider !== 'mock' && freshPick !== undefined && pickProvider !== undefined && pickProvider !== 'chatgpt'
        ? { provider: pickProvider, model: freshPick.model }
        : undefined;
    const chatgptPick = mode === 'chatgpt' && freshPick !== undefined && pickProvider === 'chatgpt' ? freshPick : undefined;
    const pickedModel = byokPick?.model ?? chatgptPick?.model;
    return mode === 'subscription'
      ? // Subscription mode resolves at CALL time (the value rides the /invoke body), so
        // it takes the resolved model rather than the id.
        createServerBuilder(threadId, undefined, freshPick?.model ?? resolveModelForApp(attachedAppId))
      : createDirectBuilder({
          mode,
          provider: byokPick?.provider ?? provider,
          sink: directSink,
          ...(attachedAppId !== undefined ? { appId: attachedAppId } : {}),
          ...(pickedModel !== undefined ? { model: pickedModel } : {}),
          localUrl,
        });
  }, [brain, mode, provider, model, localUrl, threadId, directSink, attachedAppId, builderPick]);

  // AC4: a fresh session over the same user DB re-renders the persisted thread —
  // including artifact cards (from message meta) and the durable app pin. ONCE per
  // session (ADR-0062): a view re-mounting over a session that is already streaming
  // must find the live turn, never an empty re-read of the DB.
  useEffect(() => {
    if (session.store.get().hydrated) return;
    let cancelled = false;
    void getUserDb().then((db) => {
      if (cancelled || session.store.get().hydrated) return;
      const row = db.getThread(threadId);
      const persisted = db.listChatMessages(threadId);
      /** The thread's pinned app — the only app a persisted ask card may be for (S10). */
      const pinnedApp = row?.appId ?? pinnedAppId;
      /** Rehydrated agent rows that carry a cross-app card, by their view id — re-admitted in a second pass (below). */
      const crossApp = new Map<number, { rowId: number; meta: unknown }>();
      patchSession(session, (current) => ({
        hydrated: true,
        // The pin is mirrored from the row OR from the caller's pinned app (RunView):
        // the app-delete seam matches sessions on it, so a run-rail turn on a thread
        // with no row yet must still be findable when its app is deleted (Gate-5 review).
        ...(row?.appId !== undefined ? { threadAppId: row.appId } : pinnedAppId !== undefined ? { threadAppId: pinnedAppId } : {}),
        // A turn may already have appended to this session (the hub's handed-over idea
        // sends before this read lands): the live messages win over the persisted ones.
        messages:
          current.messages.length > 0 || persisted.length === 0
            ? current.messages
            : persisted
              .filter((m) => m.role !== 'system')
              .map((m) => {
                const artifact = metaToArtifact(m.meta);
                // Re-validated strictly on every read (D9): an imported row whose
                // directive grew fields renders as no card at all.
                const directive = metaToDirective(m.meta);
                // PR-4 (D-PR4-12, the S10 belt the ask card has): a persisted change for any app
                // but the thread's pinned one is no card — a row cannot aim the apply elsewhere.
                const persistedWrite = metaToDataWrite(m.meta);
                const dataWrite = persistedWrite !== undefined && pinnedApp !== undefined && persistedWrite.appId === pinnedApp ? persistedWrite : undefined;
                const authChoice = metaToAuthChoice(m.meta);
                const card = metaToCard(m.meta);
                const schedule = metaToScheduleCard(m.meta);
                // TASK-20261010-host-broker PR-2 (S10): a persisted ask for any app but the
                // thread's pinned one is no card — a row cannot point the ask at another app.
                const access = metaToAccessCard(m.meta);
                const ownAccess = access !== undefined && pinnedApp !== undefined && access.appId === pinnedApp ? access : undefined;
                const brainKind = metaToBrainKind(m.meta);
                // AC5: a reply whose change did not land says so after a reload too — strictly re-read.
                const notice = m.role === 'user' ? undefined : metaToUpdateNotice(m.meta);
                // PR-5 (D-PR5-20; Gate-5 G5-17): the fetch facts ride the person's own message only, re-worded on read.
                const fetched = m.role === 'user' ? metaToFetched(m.meta) : undefined;
                const id = ++messageSeq;
                if (m.role !== 'user' && typeof m.meta === 'object' && m.meta !== null && 'accessWrite' in m.meta) crossApp.set(id, { rowId: m.id, meta: m.meta });
                return {
                  id,
                  role: m.role === 'user' ? ('user' as const) : ('agent' as const),
                  displayText: m.content,
                  ...(fetched !== undefined ? fetchedOnMessage(fetched) : {}),
                  ...(artifact !== undefined ? { artifact } : {}),
                  ...(notice !== undefined ? { notice } : {}),
                  ...(directive !== undefined && directive.kind === AUTH_WIZARD_DIRECTIVE_KIND ? { directive } : {}),
                  ...(dataWrite !== undefined ? { dataWrite } : {}),
                  ...(authChoice !== undefined ? { authChoice } : {}),
                  // The DB row id rides along so resolving a REHYDRATED card can persist
                  // (the view id above is synthetic; the row id is the durable address).
                  ...(card !== undefined ? { card: { ...card, messageRowId: m.id } } : {}),
                  // TASK-20261009 P1: the suggestion card outlives the React tree the same
                  // way, re-validated through the protocol's parser on every read.
                  ...(schedule !== undefined ? { schedule: { ...schedule, messageRowId: m.id } } : {}),
                  ...(ownAccess !== undefined ? { access: { ...ownAccess, messageRowId: m.id } } : {}),
                  // Row provenance (ADR-0059 rule 3): the demo tag must survive a reload.
                  ...(brainKind !== undefined ? { brainKind } : {}),
                };
              }),
      }));
      // PR-5 (D-PR5-10): the cross-app cards through their strict reader, for the thread's pinned app
      // only — a SECOND pass, so the history never waits on the card's module (it carries the access
      // engine, reached lazily): only a thread holding such a row loads it. Like the first pass it
      // stands down once this effect is cleaned up, and a module that fails to load (a chunk-load
      // failure) leaves the history as it is — without the thread's cross-app cards, so nothing can be
      // applied from one — never an unhandled rejection (Gate-5 G5-16 ii-8).
      if (crossApp.size === 0) return;
      void import('./accessWriteCard.js')
        .then(({ metaToAccessWrite }) => {
          if (cancelled) return;
          patchSession(session, (current) => ({
            messages: current.messages.map((message) => {
              const persistedRow = crossApp.get(message.id);
              const card = persistedRow === undefined ? undefined : metaToAccessWrite(persistedRow.meta);
              if (persistedRow === undefined || card === undefined || pinnedApp === undefined || card.appId !== pinnedApp) return message;
              return { ...message, accessWrite: { ...card, messageRowId: persistedRow.rowId } };
            }),
          }));
        })
        .catch((err: unknown) => {
          console.warn('chat: the cross-app cards of this thread could not be loaded — none is shown', err);
        });
    });
    return () => {
      cancelled = true;
    };
  }, [session, threadId, pinnedAppId]);

  const patchMessage = useCallback(
    (id: number, patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)): void => {
      patchSession(session, (current) => ({
        messages: current.messages.map((message) =>
          message.id === id ? { ...message, ...(typeof patch === 'function' ? patch(message) : patch) } : message,
        ),
      }));
    },
    [session],
  );

  const send = useCallback(
    (displayText: string, wireText?: string, sendOptions?: ChatSendOptions): void => {
      const wire = wireText ?? displayText;
      // The turn binds to THIS session object (ADR-0062): every write below goes through
      // it BY REFERENCE, so a turn that outlives a registry reset writes into a detached
      // store rather than resurrecting the dropped thread by id. `busy` is read live from
      // the store, not from render state — the guard is per thread, never per page.
      if (session.store.get().busy || displayText.trim() === '' || wire.trim() === '') return;
      const setBusy = (next: boolean): void => patchSession(session, { busy: next });
      const setActivity = (next: string | undefined): void => patchSession(session, { activity: next });
      const setSteps = (next: BuildStepView[] | ((current: BuildStepView[]) => BuildStepView[])): void =>
        patchSession(session, (current) => ({ steps: typeof next === 'function' ? next(current.steps) : next }));
      const setLastArtifact = (next: ArtifactEvent | undefined): void => patchSession(session, { lastArtifact: next });
      const setKnowledgeEpoch = (): void => patchSession(session, (current) => ({ knowledgeEpoch: current.knowledgeEpoch + 1 }));
      const setMessages = (next: (current: ChatMessage[]) => ChatMessage[]): void =>
        patchSession(session, (current) => ({ messages: next(current.messages) }));
      const patchMessage = (id: number, patch: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)): void =>
        setMessages((current) =>
          current.map((message) =>
            message.id === id ? { ...message, ...(typeof patch === 'function' ? patch(message) : patch) } : message,
          ),
        );
      // Builder round trips fold into the SESSION's inspector — the build view reads it
      // from the thread, so it survives navigation — and still reach the caller's
      // optional observer (RunView's shared think panel). In memory only (AC14).
      const onLlmEvent = (event: AgentTurnEvent): void => {
        patchSession(session, (current) => ({ llmInspector: llmInspectorReduce(current.llmInspector, event) }));
        onLlmEventOption?.(event);
      };
      const onTurnStart = (): void => {
        patchSession(session, { llmInspector: initialLlmInspectorState });
        onTurnStartOption?.();
      };
      const userId = ++messageSeq;
      const agentId = ++messageSeq;
      // Ruling 5: what this send carried beside its text is kept with its message, for a retry.
      if (sendOptions !== undefined) {
        const kept = sentOptions.get(session) ?? new Map<number, ChatSendOptions>();
        sentOptions.set(session, kept.set(userId, sendOptions));
      }
      const isFirstMessage = session.store.get().messages.length === 0;
      setMessages((current) => [
        ...current,
        { id: userId, role: 'user', displayText, wireText: wire },
        { id: agentId, role: 'agent', displayText: '', streaming: true },
      ]);
      setBusy(true);
      setActivity(serverTurn ? 'it’s thinking…' : 'warming up…');
      // The timeline is per-turn: the previous turn's steps are history, not progress.
      setSteps([]);
      // Same for the LLM inspector — without this its ring buffer accumulates across the
      // whole session and retains the largest (latest) entries by construction.
      onTurnStart();
      session.streamAccum = '';
      const controller = new AbortController();
      session.abort = controller;
      /** True once this turn has staged a write proposal — one card per turn (see below). */
      // Holds the proposal itself (not just a flag) so turn finalization can persist it
      // onto the assistant message's meta — the card must survive a reload (R-M5).
      const stagedProposal: { current: DataWriteCardState | undefined } = { current: undefined };
      /** One presented card per turn (TASK-20260815-inline-cards) — same single-seat rule. */
      const stagedCard: { current: ChatCardState | undefined } = { current: undefined };
      /** One schedule suggestion per turn (TASK-20261009 P1) — the same single-seat rule again. */
      const stagedSchedule: { current: ScheduleCardState | undefined } = { current: undefined };
      /** One access ask per turn (TASK-20261010-host-broker PR-2) — the same single-seat rule. */
      const stagedAccess: { current: AccessCardState | undefined } = { current: undefined };
      /** One cross-app change per turn (PR-5, D-PR5-11 (8)) — and ONE change card across it and `stagedProposal`. */
      const stagedAccessWrite: { current: AccessWriteCardState | undefined } = { current: undefined };
      /** Per-turn state for bootstrap pinning (F9) + artifact-card persistence. */
      const turn: { userDbId?: number; artifact?: ArtifactEvent; installedV1: boolean; brainKind?: AdapterKind; fetched?: ChatFetchFact[] } = {
        installedV1: false,
      };
      // ONE ALLOWANCE PER USER ACT (AC17): every model call this send makes — a lane's turn and the
      // builder turn it hands over to alike — draws from this one pool of segments, round trips and
      // prompt tokens. A retry or a continue is a new send, and so a new act with its own.
      const allowance = createActAllowance();
      // AC10: nothing is known about this turn's brain until the builder stamps it. The stamp is
      // this turn's own object, seated as its session's — the guard reads it through the session.
      const demoStamp: DemoTurnStamp = { demo: false, refused: false };
      demoTurnStamps.set(session, demoStamp);
      /** Subscription-mode artifact fetch+write runs detached — awaited before the turn finalizes. */
      let artifactWork: Promise<void> = Promise.resolve();

      const noteArtifact = (event: ArtifactEvent): void => {
        turn.artifact = event;
        if (event.version === 1) turn.installedV1 = true;
        setLastArtifact(event);
        patchMessage(agentId, { artifact: event });
      };

      void (async () => {
        const db = await getUserDb();
        // Context is built BEFORE persisting this turn's user message, so history
        // holds strictly prior turns.
        const contextTarget = pinnedAppId ?? session.store.get().threadAppId;
        // Same mirror at send time: hydration is async, and a turn may start before it
        // lands. Without this, deleting the app mid-turn would miss this session.
        if (contextTarget !== undefined && session.store.get().threadAppId !== contextTarget) {
          patchSession(session, { threadAppId: contextTarget });
        }
        /** The person's message on its row — with what the fetch came to, when it ran (G5-17). */
        const persistUserMessage = (): void => {
          db.upsertThread(threadId, {
            ...(pinnedAppId !== undefined ? { appId: pinnedAppId } : {}),
            ...(isFirstMessage ? { title: displayText.slice(0, 64) } : {}),
          });
          turn.userDbId = db.appendChatMessage(threadId, 'user', displayText, turn.fetched !== undefined ? { meta: { fetched: turn.fetched } satisfies PersistedMeta } : {}).id;
        };
        /**
         * ADR-0019 D6 — CLASSIFY FIRST, for a message beside an INSTALLED app.
         *
         * `routeChatMessage` decides the lane; `buildIntentTurnContext` then assembles
         * only what that lane needs. Everything about the ordering here is deliberate:
         *  - it runs BEFORE the user message is persisted, so the classifier's history
         *    holds strictly prior turns — the same rule the context assembler follows;
         *  - it takes THIS turn's abort signal, so stop and unmount cancel it (F-M4a);
         *  - it can only return a lane, `clarify` or `unrouted`, never throw (F-M4c).
         *
         * Scope: byok/local with a pinned app. Subscription/webllm/demo keep today's
         * path unchanged — the data tools have no server twin and webllm is tool-free
         * (ADR-0015) — and the rail states that gap rather than hiding it.
         */
        let route: ChatRoute | undefined;
        // Under the platform-pinned HOST brain the classifier is skipped (TASK-20260905-
        // binding-a-artifacts AC1): tool-free, no data lanes, and every call is viewer-
        // billed — an app-attached message costs exactly the build turn.
        if (contextTarget !== undefined && classifierApplies({ brain: currentBrain().kind, contextTarget, serverTurn })) {
          const { liveInferenceAdapter } = await import('./inferrerAdapter.js');
          // The classifier turn belongs to the app the message sits beside, so it
          // routes on that app's model like the build/chat turn that follows it.
          const live = await liveInferenceAdapter(contextTarget);
          if (live.ok) {
            /**
             * WHAT OTHER APPS SHARE (TASK-20261013-rail-chat-access) — told to the classifier only
             * where THE CHAT DOOR below would open, with the door's own caller, so a question about
             * granted data routes to the data lane instead of asking whether to add that data. A
             * failure here is the old behaviour (nothing shared), never a failed turn.
             */
            let sharedSummaries: string[] | undefined;
            try {
              if (appMayUseAccess(contextTarget) && chatDoorOpen(chatBrainRoute(db, contextTarget))) {
                const [{ sharedSourceSummaries }, { accessDeps, readerGeneration }] = await Promise.all([import('../access/service.js'), import('../access/grants.js')]);
                const liveGeneration = readerGeneration(contextTarget);
                sharedSummaries = sharedSourceSummaries(db, { kind: 'chat', appId: contextTarget, threadId, ...(liveGeneration !== undefined ? { liveGeneration } : {}) }, accessDeps().now());
              }
            } catch {
              sharedSummaries = undefined;
            }
            route = await routeChatMessage({
              db,
              appId: contextTarget,
              message: displayText,
              threadId,
              adapter: live.adapter,
              ...(sharedSummaries !== undefined ? { sharedSummaries } : {}),
              signal: controller.signal,
              onLlmEvent,
            });
          }
        }

        // The CLARIFY lane settles here and returns: no builder turn runs, no tool is
        // offered, and the exchange persists like any other so it survives a reload
        // (F-M4b — the placeholder must never be left spinning).
        /**
         * A CANCELLED turn is not a clarification (R-M3), and not an unrouted build either.
         * The adapters collapse a user abort into the same `ok:false` a model failure
         * produces, and the router maps every `ok:false` to `unrouted` (AC9; it used to be
         * the clarify lane) — so without this check, pressing stop would run a builder turn
         * the user just cancelled (and once persisted a canned assistant reply the model
         * never produced, which then became real history steering the next classifier).
         *
         * Checked before the clarify branch rather than inside the router because the
         * router is a pure classification function: whether the user is still waiting for
         * an answer is the caller's knowledge, not the classifier's.
         */
        if (controller.signal.aborted) {
          patchMessage(agentId, { streaming: false });
          setBusy(false);
          setActivity(undefined);
          session.abort = null;
          return;
        }

        /**
         * A CLASSIFIER ERROR RUNS UNROUTED (TASK-20261221-proven-updates AC9, amending ADR-0019's
         * fail-closed rule): the turn takes exactly the path of a turn that had no classifier —
         * the builder's own set, the full app context — never a canned question. Only genuine
         * ambiguity (`clarify`, below) asks.
         */
        if (route?.lane === 'unrouted') {
          // Said once, by name. The failed classifier call itself is already the LLM inspector's
          // first round trip of this turn (its events rode `onLlmEvent` above); this line is where
          // the router's own word for it shows — and the only trace of `exception`, which has none.
          console.warn(`chat: the message could not be routed (${route.cause}) — the turn runs as a build, unrouted`);
          route = undefined;
        }

        if (route?.lane === 'clarify') {
          db.upsertThread(threadId, {
            ...(pinnedAppId !== undefined ? { appId: pinnedAppId } : {}),
            ...(isFirstMessage ? { title: displayText.slice(0, 64) } : {}),
          });
          db.appendChatMessage(threadId, 'user', displayText);
          db.appendChatMessage(threadId, 'assistant', route.question);
          patchMessage(agentId, { streaming: false, displayText: route.question });
          setBusy(false);
          setActivity(undefined);
          session.abort = null;
          return;
        }

        /**
         * THE CHAT DOOR (TASK-20261010-host-broker PR-2, D-PR2-10; S8, DS-6, F13, F14). Only a
         * DATA-lane turn, beside an OWNED app (`appMayUseAccess` — an unowned reader's chat may
         * not read what its frame may not), where the chat's brain is a route the data lane runs
         * on (keyed BYOK or local — `chatBrainRoute` is the app transport's own derivation; never
         * the host, subscription, webllm or demo brains). The Access Service is reached through a
         * LAZY edge (the load-order rule), asked ONCE for every table the user let this app read
         * — a dump, no history line — and the abort is re-checked exactly as above: a stop that
         * landed while the worker dumped ends the turn before any context is built. The `read`
         * line is written later, by `data_query`, only when a statement names a shared table.
         */
        let door: { shared: MaterialisedSet; now: number; seat: SharedTablesSeat; caller: Extract<AccessCaller, { kind: 'chat' }> } | undefined;
        /** The fetch's one host line for this turn's context (PR-5, D-PR5-20) — the note on the person's message, as a fact for the brain. */
        let fetchContextLine: string | undefined;
        if (route?.lane === 'data' && contextTarget !== undefined && appMayUseAccess(contextTarget) && chatDoorOpen(chatBrainRoute(db, contextTarget))) {
          const [{ accessService }, { accessDeps, readerGeneration }] = await Promise.all([import('../access/service.js'), import('../access/grants.js')]);
          const liveGeneration = readerGeneration(contextTarget);
          const caller: Extract<AccessCaller, { kind: 'chat' }> = { kind: 'chat', appId: contextTarget, threadId, ...(liveGeneration !== undefined ? { liveGeneration } : {}) };
          /**
           * *fetch new data first* (PR-5, D-PR5-20; F9): consumed HERE, the one point a turn opens the
           * door — after routing, before the copy, so the copy reads what the sources fetched. The
           * facts join the person's message at once — checked as the row will hold them, worded from
           * `FETCH_FIRST` (G5-17) — and the stop is this turn's: a stop while the sources fetch ends
           * the whole turn, keeping the message and its facts, persisted (P3-8) with no agent row.
           */
          if (sendOptions?.fetchFirst === true) {
            sendOptions.onConsumed?.();
            const { fetchFirstForChat } = await import('./chatFetch.js');
            const fetched = await fetchFirstForChat(db, caller, controller.signal);
            turn.fetched = factsForRow(fetched.facts);
            if (turn.fetched !== undefined) patchMessage(userId, fetchedOnMessage(turn.fetched));
            fetchContextLine = fetched.contextLine;
            if (controller.signal.aborted) {
              persistUserMessage();
              patchMessage(agentId, { streaming: false });
              setBusy(false);
              setActivity(undefined);
              session.abort = null;
              return;
            }
          }
          const service = accessService();
          const shared = await service.materialise(caller);
          if (controller.signal.aborted) {
            // A stop after the fetch keeps what it came to as well (P3-8): the sources were asked, and their histories say so.
            if (turn.fetched !== undefined) persistUserMessage();
            patchMessage(agentId, { streaming: false });
            setBusy(false);
            setActivity(undefined);
            session.abort = null;
            return;
          }
          door = {
            shared,
            now: accessDeps().now(),
            // `counting` (PR-5, S18): the cross-app change's counting line — the seat's `planWrite` is bound by `laneTools.ts`.
            seat: { set: shared, recordRead: (grantIds, sql, opts) => service.recordRead(caller, shared, { grantIds, sql, ...(opts?.counting === true ? { counting: true as const } : {}) }) },
            caller,
          };
        }

        /** The builder's own context: the whole app, for a turn that may change it. */
        const builderContext = (): ReturnType<typeof buildAppTurnContext> =>
          // The host caps (T4 AC3): the html rides whole or the builder refuses; the
          // rest shrinks under the host's 64 KiB. Every other brain keeps the table's caps.
          buildAppTurnContext(db, contextTarget, threadId, currentBrain().kind === 'host' ? HOST_CONTEXT_CAPS : undefined, {
            // ADR-0066: the block's tool sentences follow the brain's delivery.
            toolFree: knowledgeDeliveryFor(currentBrain()) !== 'tool',
            // AC8 / AC13 (slice 11): only the HUB's turn is refused here for the file's size. A
            // direct turn always carries the block's parts, and the builder — where the model is
            // resolved — sends the code whole or the app's map, from that model's limits.
            ...(serverTurn ? { subscription: true } : {}),
          });
        /** This turn's own gather — asked again when the builder rebuilds its block from the database. */
        const gatherContext = (): ReturnType<typeof buildAppTurnContext> =>
          route === undefined
            ? builderContext()
            : buildIntentTurnContext(db, contextTarget, route.intent, threadId, door !== undefined ? { shared: door.shared, now: door.now } : undefined);
        const turnContext = await gatherContext();
        const { contextBlock: laneBlock, history } = turnContext;
        // PR-5 (D-PR5-20): what the fetch came to joins the turn's context ONCE, as a host line after the lane's block.
        const laneContext = fetchContextLine === undefined ? laneBlock : laneBlock === undefined ? fetchContextLine : `${laneBlock}\n\n${fetchContextLine}`;
        /**
         * WHAT THE HUB IS TOLD OF ITS LAST REPLY (AC5; slice 6, ruling 1). A direct turn replays the
         * file's history, where the host's note follows the reply it is about. Subscription mode
         * replays none of it — the hub keeps its own history, which never saw the note — so the note
         * on the thread's newest reply rides in THIS turn's wire context, after the app's code and
         * under a line that says which reply it means. Host words only (`historyNoteFor`).
         */
        const hubNote = serverTurn && turnContext.lastReplyNote !== undefined ? `${LAST_REPLY_NOTE_HEADING}\n${turnContext.lastReplyNote}` : undefined;
        const contextBlock = hubNote === undefined ? laneContext : laneContext === undefined ? hubNote : `${laneContext}\n\n${hubNote}`;
        persistUserMessage();

        /**
         * THE FILE RIDES WHOLE OR THE TURN IS REFUSED BY NAME (TASK-20261221-proven-updates AC8) —
         * here, before any model call: a context that could not carry the app's code whole carries
         * none, and a turn sent with it would be asked to rewrite a file it cannot see. The person's
         * message is kept; the notice names the refusal; nothing was asked of a model.
         *
         * SUBSCRIPTION TURNS ONLY since slice 11 (`builderContext` above): the hub is handed one
         * wire message and cannot read a file in parts. A direct turn's context never carries this
         * refusal — the builder works a file that is too large for its model through the map, and
         * answers `APP_HTML_TOO_LARGE` itself, as an error line, only when not even that can be sent.
         */
        const refuseUnsent = (refusal: NonNullable<typeof turnContext.refusal>): void => {
          const notice = noticeForOutcome(unchangedOutcome({ reason: 'refused', attempted: true, existing: true, detail: refusal.message, retryable: false }));
          patchMessage(agentId, { streaming: false, ...(notice !== undefined ? { notice } : {}) });
        };
        if (turnContext.refusal !== undefined) {
          refuseUnsent(turnContext.refusal);
          return;
        }

        /**
         * LANE-SCOPED TOOLS (ADR-0019 D9) — the second lock. The data lane gets the two
         * data tools and NOTHING that writes code (AC-F2-5); the answer lane gets none at
         * all; the feature lane keeps the builder set by passing no override.
         *
         * `data_read` also drops the write tool: a question is not permission to propose
         * a change, and the narrower set is the cheaper prompt.
         */
        /**
         * The inline choice card, offered to every ROUTED non-feature lane
         * (TASK-20260815-inline-cards): asking-as-UI is lane-agnostic, and the feature
         * lane keeps the untouched builder set (its trust story is versioning, not
         * cards). UI-only authority — the resolution becomes a plain user message.
         */
        const presentCardTool = buildPresentCardTool({
          onCard: (card) => {
            if (stagedCard.current !== undefined) return false;
            stagedCard.current = { ...card };
            patchMessage(agentId, { card: { ...card } });
            return true;
          },
        });
        /**
         * ONE SCHEDULE SUGGESTION PER TURN (TASK-20261009 P1) — the data-write card's rule:
         * the first is staged on the message, the rest are refused in the tool result so
         * the model tells the user rather than believing both are pending. The same closure
         * serves the builder's set (through the agent's handlers) and the schedule lane
         * (through `laneToolsFor`), so the card knows which channel staged it.
         */
        const onScheduleProposal = (proposal: ScheduleProposal, appId: string | undefined): boolean => {
          if (stagedSchedule.current !== undefined) return false;
          const card = stageScheduleCard(proposal, { ...(appId !== undefined ? { appId } : {}), channel: route?.lane === 'schedule' ? 'chat' : 'builder', threadId });
          stagedSchedule.current = card;
          patchMessage(agentId, { schedule: card });
          return true;
        };
        /**
         * ONE ACCESS ASK PER TURN (TASK-20261010-host-broker PR-2, D-PR2-11) — the same rule: the
         * first is staged on the message with the app the tool resolved HOST-SIDE (the thread's
         * pin), the rest are refused in the tool result. The same closure serves the builder's set
         * (through the agent's handlers) and the chat lanes (through `laneToolsFor`'s deps).
         */
        const onAccessProposal = (proposal: AccessProposal, appId: string): boolean => {
          if (stagedAccess.current !== undefined) return false;
          const card = stageAccessCard(proposal, { appId, threadId });
          stagedAccess.current = card;
          patchMessage(agentId, { access: card });
          return true;
        };
        /** Whether a non-feature lane handed this message to the app builder (AC9) — once per user act. */
        const handOver = { taken: false };
        /**
         * THE EXHAUSTIVE LANE SWITCH (`laneToolsFor`, TASK-20261009 P2): the clarify lane
         * settled above, so what reaches here is a routed lane or no route at all.
         *
         * THE PROVIDER LANE (TASK-20260815, ADR-0031 §2) gets one governed tool, the same
         * connected-fetch assembly the app runtime uses, read-only unless `provider_write`;
         * each mutating call still parks at the executor's user-confirm gate.
         */
        const laneTools: AgentTool[] | undefined = await laneToolsFor(route, {
          db,
          contextTarget,
          threadId,
          signal: controller.signal,
          presentCardTool,
          /**
           * ONE PROPOSAL PER TURN (whole-surface review, 2026-08-11).
           *
           * `ChatMessage.dataWrite` is a single slot and the tool loop allows several
           * tool calls per turn, so a second `data_propose_write` used to silently
           * REPLACE the first: the earlier proposal vanished with no trace and the user
           * approved whichever the model happened to stage last. Keeping the FIRST and
           * refusing the rest makes the card and the tool result agree — the model is
           * told, in its own tool result, that the extra proposal was not staged, so it
           * can tell the user rather than believing both are pending.
           */
          onDataProposal: (proposal) => {
            if (stagedProposal.current !== undefined || stagedAccessWrite.current !== undefined) return false;
            stagedProposal.current = proposal;
            patchMessage(agentId, { dataWrite: proposal });
            return true;
          },
          /**
           * The chat's change to ANOTHER app's table (PR-5, D-PR5-11 (8)): its own key, and the same
           * one-card rule — an own change staged first leaves it NOT staged, and the reverse. A card
           * for any app but the one the message sits beside is refused outright.
           */
          onAccessWriteProposal: (card) => {
            if (stagedProposal.current !== undefined || stagedAccessWrite.current !== undefined) return false;
            if (card.appId !== contextTarget) return false;
            stagedAccessWrite.current = card;
            patchMessage(agentId, { accessWrite: card });
            return true;
          },
          // Read through the ref (next-steps' stale closure): a host that passes a new observer is the one heard.
          onProviderFailureCode: (appId, code) => onProviderNetErrorRef.current?.(appId, code),
          onScheduleProposal,
          onAccessProposal,
          // AC9: ONE hand-over per user act. The lane's model only RINGS — what the builder then
          // acts on is the person's own message (below), never the words the tool was called with.
          onAppChangeRequest: () => {
            if (handOver.taken) return false;
            handOver.taken = true;
            return true;
          },
          ...(door !== undefined ? { shared: door.seat, accessCaller: door.caller } : {}),
        });

        // Subscription mode's half of AC4: the hub's artifacts for an app that already exists
        // go into ONE draft, committed after `artifactWork`. No app yet → none: the turn creates it.
        const hubDraft = serverTurn ? await sink.beginDraft?.() : undefined;
        /**
         * What the hub TRIED this turn and what became of it, in arrival order (AC5; slice 6, ruling
         * 1). `called` is every file call its model made, as the hub reports them (`step` events) —
         * one that failed on the hub sends no artifact and is an attempt all the same. `sent` is
         * every artifact event, fetched or not. `landed` is how many reached the draft (or, for a
         * turn that creates the app, the file). The hub's writes are whole files, so the LAST one
         * sent is the change: `lastLanded` says whether that one made it.
         */
        const hub = { called: 0, sent: 0, landed: 0, lastLanded: false };
        /** The hub's stream carried something to this page: the turn reached the hub (carried item 3). */
        let hubSpoke = false;
        const handlers: BuildHandlers = {
          onDelta: (delta) => {
            if (serverTurn) hubSpoke = true;
            setActivity(undefined);
            session.streamAccum += delta;
            patchMessage(agentId, (m) => ({ displayText: m.displayText + delta }));
          },
          onKnowledge: () => setKnowledgeEpoch(),
          onArtifact: (artifact) => {
            if (serverTurn) {
              hubSpoke = true;
              // F4 client-authoritative: the hub's artifact store is a transient
              // cache — pull the HTML and write it into the user DB ourselves.
              setActivity('saving the app into your snug file…');
              // Counted HERE, as it is sent: an artifact that cannot be fetched is an attempt all the same.
              hub.sent += 1;
              // Chained, not replaced: with a draft the hub's writes must land in arrival order.
              artifactWork = artifactWork
                .then(() => hubArtifacts.getHtml(artifact.artifactId))
                .then(async (html) => {
                  if (html === undefined) throw new Error('artifact missing from the hub cache');
                  if (hubDraft !== undefined) {
                    hubDraft.apply(html, { title: artifact.displayName });
                  } else {
                    const written = await sink.write(html, artifact.displayName);
                    noteArtifact({ artifactId: written.id, displayName: written.displayName, version: written.version });
                  }
                  hub.landed += 1;
                  hub.lastLanded = true;
                })
                .catch(() => {
                  hub.lastLanded = false;
                  patchMessage(agentId, (m) => ({
                    error: m.error ?? {
                      code: 'ARTIFACT_FETCH_FAILED',
                      message: 'the app was built on the hub but could not be saved into your snug file',
                      retryable: true,
                    },
                  }));
                })
                .finally(() => setActivity(undefined));
            } else {
              noteArtifact(artifact);
            }
          },
          onActivity: (label) => setActivity(label),
          // Ruling 4: a label ends with the step it names — taken down only if it is still the one shown.
          onActivityEnd: (label) => {
            if (session.store.get().activity === label) setActivity(undefined);
          },
          onStep: (step: BuildStep) => {
            // Subscription mode: the hub's steps are all this page sees of its model's calls.
            if (serverTurn) hubSpoke = true;
            if (serverTurn && step.phase === 'start' && isFileTool(step.tool)) hub.called += 1;
            setSteps((current) => applyStep(current, step));
          },
          onLlmEvent,
          // ADR-0059 rule 3: the builder stamps what this turn RUNS ON from its own
          // resolved config. Patched live (the tag shows while streaming) and held on
          // the turn so finalize persists it as row provenance below.
          onBrain: (kind) => {
            turn.brainKind = kind;
            demoStamp.demo = kind === 'demo';
            patchMessage(agentId, { brainKind: kind });
          },
          // TASK-20261009 P1: the builder's set carries `schedule_propose` too — the same
          // single-seat staging the schedule lane uses.
          onScheduleProposal,
          // TASK-20261010-host-broker PR-2: and `access_propose`, staged the same way.
          onAccessProposal,
        };
        let result: BuildResult = await agent.send(
          {
            message: wire,
            ...(contextBlock !== undefined ? { contextBlock } : {}),
            history,
            ...(laneTools !== undefined ? { tools: laneTools } : {}),
            // AC5: the parts a repair round rebuilds the block from — only where the block is the builder's own.
            // AC17: and the way to read them AGAIN from the database, for a segment that starts fresh.
            ...(turnContext.app !== undefined && fetchContextLine === undefined ? { app: turnContext.app, refreshApp: async () => (await gatherContext()).app } : {}),
            // AC5: the classifier called this a change request — what earns the one follow-up.
            ...(route?.lane === 'feature' ? { changeRequested: true } : {}),
            // AC17: the act's one pool.
            allowance,
          },
          handlers,
          controller.signal,
        );
        /**
         * THE HAND-OVER (AC9): a lane that holds no tool that writes code rang `request_app_change`.
         * The SAME user act now runs the builder's turn — its own tool set, the whole app in context,
         * and THE PERSON'S OWN MESSAGE: the words the lane's model passed to the tool are never an
         * instruction (that turn read the app's data, which is untrusted). It continues the same
         * agent message, a paragraph below the lane's reply, and the act's outcome is this turn's.
         */
        let refusedUnsent = false;
        if (handOver.taken && result.ok && !controller.signal.aborted) {
          const full = await builderContext();
          if (full.refusal !== undefined) {
            refuseUnsent(full.refusal);
            refusedUnsent = true;
          } else {
            const laneText = result.text !== '' ? result.text : session.streamAccum;
            if (laneText !== '') handlers.onDelta?.('\n\n');
            const built = await agent.send(
              {
                message: wire,
                ...(full.contextBlock !== undefined ? { contextBlock: full.contextBlock } : {}),
                history,
                ...(full.app !== undefined ? { app: full.app, refreshApp: async () => (await builderContext()).app } : {}),
                changeRequested: true,
                // The SAME allowance the lane's turn drew from: the hand-over is one more segment of this act.
                allowance,
              },
              handlers,
              controller.signal,
            );
            result = built.ok ? { ...built, text: [laneText, built.text].filter((part) => part !== '').join('\n\n') } : built;
          }
        }
        // The bootstrap pin and artifact meta need the client-authoritative write to
        // have landed (or failed) before the assistant message persists.
        await artifactWork;
        // WHAT THE ACT DID TO THE APP (AC5). Direct mode states it on the result, on both arms.
        // Subscription mode's is the draft's ONE commit (AC4), made here: a stopped turn discards
        // it; a commit the checks hold saves nothing — the hub has already answered, so the reply
        // stays and the notice sits under it.
        let outcome: BuildOutcome | undefined = result.outcome;
        if (serverTurn && controller.signal.aborted) hubDraft?.discard();
        else if (serverTurn) {
          // AN ATTEMPT IS WHAT THE HUB TRIED, NOT WHAT COULD BE FETCHED (ruling 1): the reply above
          // may say "I updated it" over a file call that failed there, or an artifact that never
          // reached this file. A call that worked is both a step and an artifact — one attempt.
          const tried: ActTried = { fileCalls: Math.max(hub.called, hub.sent) };
          /** The hub's last write — the change itself — did not make it into the file's side. */
          const lastLost = hub.sent > 0 && !hub.lastLanded;
          /**
           * …or the hub's turn did not END: its stream dropped, or it failed, after a write had
           * landed (carried item 2). What landed is kept and proven like any other change, and the
           * turn says it stopped early — as a direct turn the provider failed mid-way does.
           */
          const early = lastLost || !result.ok ? { stoppedEarly: 'failed' as const } : {};
          const notSaved = (existing: boolean): BuildOutcome =>
            unchangedOutcome({
              reason: 'failed',
              attempted: attemptedChange(tried),
              existing,
              // The host's own words (the live error line's): nothing of the hub's answer is in them.
              detail: `${existing ? 'the new version' : 'the app'} was built on the hub but could not be saved into your snug file`,
            });
          if (hubDraft !== undefined) {
            if (hub.landed > 0) setActivity(CHECKING_UPDATE_ACTIVITY);
            const committed = await hubDraft.commit({ signal: controller.signal });
            setActivity(undefined);
            if (committed.status === 'committed') {
              noteArtifact({ artifactId: committed.artifact.id, displayName: committed.artifact.displayName, version: committed.artifact.version });
            }
            outcome =
              committed.status === 'unchanged' && lastLost
                ? notSaved(true)
                : // A version saved from an EARLIER write, the last one lost: the change is kept and the turn says it stopped early.
                  outcomeOfCommit(committed, { edits: hub.landed, tried, ...early });
          } else {
            // A turn that CREATES the app wrote each artifact as it arrived (no draft): the version
            // is its last write's — or what the hub sent was not saved — or it sent nothing at all.
            const written = turn.artifact;
            outcome =
              hub.landed > 0 && written?.version !== undefined
                ? { status: 'changed', appId: written.artifactId, displayName: written.displayName, version: written.version, edits: hub.landed, ...early }
                : hub.sent > 0
                  ? notSaved(false)
                  : unchangedOutcome({ reason: 'no-change', attempted: attemptedChange(tried), existing: false });
          }
        }
        // A turn that tried to change the app and did not says so, by name, with a retry — and a
        // change kept from a turn that stopped early says that. A demo turn's refusal is its reply.
        const notice = refusedUnsent || demoStamp.refused ? undefined : noticeForOutcome(outcome);
        if (notice !== undefined) patchMessage(agentId, { notice });
        /** Whether this turn's reply went into the file — a stored reply is what a later note is about. */
        let replyStored = false;

        if (result.ok) {
          /**
           * AC10: a demo turn whose write was refused says so — the script's own sign-off would
           * claim a change that was never saved.
           */
          const demoRefused = demoStamp.refused;
          // A done event with empty/missing text must not wipe the streamed deltas.
          const finalText = demoRefused ? DEMO_OVERWRITE_REFUSAL : result.text !== '' ? result.text : session.streamAccum;
          // D9: validate BEFORE any UI effect. A malformed claimed directive is
          // dropped with a visible note, never partially rendered and never persisted.
          const scan = finalText !== '' ? scanForRenderDirective(finalText) : null;
          const directive: AuthWizardDirective | undefined =
            scan !== null && 'directive' in scan && scan.directive.kind === AUTH_WIZARD_DIRECTIVE_KIND ? scan.directive : undefined;
          /**
           * P2 (+ fold): the build turn's `connection_requirement` declaration lands HERE,
           * post-turn — the earliest moment the directive exists, and still strictly before
           * the app is first RUN, which is the guarantee that matters. It cannot happen at
           * the version write: `artifact_write` is a mid-turn tool call and the KB has the
           * model close its reply with the directive, so there is no reply text to scan yet.
           *
           * A refusal never unwinds the saved app — the HTML is the user's work — but it is
           * never swallowed either: it becomes a visible note, because a connected app with
           * no connect card is indistinguishable from a broken one.
           */
          let connectionNote: string | undefined;
          let connectionCard: { appId: string; slot: string; providerName: string } | undefined;
          let authChoice: AuthChoiceSeed | undefined;
          let recoveredAlternatives: AuthChoiceSeed['alternatives'];
          if (turn.artifact !== undefined && finalText !== '') {
            const appHtml = db.getAppHtml(turn.artifact.artifactId);
            if (appHtml !== undefined) {
              const outcome = await finalizeConnectionDeclaration(db, {
                appId: turn.artifact.artifactId,
                html: appHtml,
                reply: finalText,
                channel: 'inference',
                /**
                 * P3 (plan §6 item 5): the v2 requirement inferrer, wired in as the
                 * recovery path for a connected build that declared nothing. This is the
                 * production caller that makes P2's AC7 true on the SHIPPED path rather
                 * than by test construction — and it runs at BUILD, before any credential
                 * for the connection exists, which is what makes "inference never sees a
                 * credential" an ordering fact rather than a promise.
                 *
                 * Imported dynamically so the inference wire (and its adapter/knowledge
                 * dependencies) stays off the builder chat's hot path: this fires only in
                 * the rare undeclared-connected-build case, never on a normal turn.
                 */
                recoverRequirement: async (request) => {
                  const { runConnectionRequirementInference } = await import('./connectionInferrerAdapter.js');
                  const result = await runConnectionRequirementInference(request);
                  // An honest refusal (`requirement: null`) is NOT a recovery: it means the
                  // model declined to guess, and a declined guess must fall through to the
                  // note rather than be dressed up as an answer.
                  if (!result.ok || result.requirement === null) return undefined;
                  // Alternatives are candidates for the choice card, never rows — captured
                  // here because the persist outcome deliberately does not carry them.
                  if (result.alternatives !== undefined) recoveredAlternatives = result.alternatives;
                  return {
                    requirement: result.requirement,
                    provenance: result.provenance,
                    ...(result.confidence !== undefined ? { confidence: result.confidence } : {}),
                  };
                },
              });
              if (outcome !== undefined && outcome.ok) {
                // A persisted row means there is something to connect: surface the card.
                connectionCard = {
                  appId: turn.artifact.artifactId,
                  slot: outcome.requirement.slot,
                  providerName: outcome.requirement.provider.name,
                };
                // Multi-option providers additionally surface the CHOICE card
                // (TASK-20260812-auth-kind-choice AC3): registry providers as a bare
                // pointer, unregistered ones with the turn's validated alternatives.
                authChoice = authChoiceForPersistedRow({
                  appId: turn.artifact.artifactId,
                  requirement: outcome.requirement,
                  ...(recoveredAlternatives !== undefined ? { alternatives: recoveredAlternatives } : {}),
                });
              }
              if (outcome !== undefined && !outcome.ok) {
                connectionNote =
                  outcome.reason === 'connected_html_without_requirement'
                    ? 'this app calls out to a provider but the agent declared no connection, so there is no connect card yet — ask it to declare the connection'
                    : 'the agent proposed a connection that failed validation — the app was saved without it';
              }

              /**
               * ADR-0018 D5 — the runtime-contract guarantee, on the same seam and for the
               * same reason as the connection declaration above: this is the earliest
               * moment the artifact exists AND the reply is final, and it is still
               * strictly before the app is first RUN.
               *
               * Scope (fold F-B1): only when the app's whole version lineage has no
               * contract — with copy-forward that means first build/install, never a
               * cosmetic edit, so an authored contract can never be replaced by a
               * synthesized one.
               *
               * byok/local only (fold F-M2): `liveInferenceAdapter` is the shared wire
               * ladder, and it refuses on a keyless/demo configuration. Subscription mode
               * has no server twin for this turn, so those apps simply stay
               * contract-less — a stated gap, not a silent one.
               *
               * Failure NEVER blocks the build: the app runs on the lean generic layers.
               * Imported dynamically so the synthesis wire stays off the hot path of a
               * normal turn, matching the inferrer precedent directly above.
               */
              if (needsSynthesizedContract(db, turn.artifact.artifactId, appHtml)) {
                try {
                  const [{ synthesizeRuntimeContract }, { liveInferenceAdapter }] = await Promise.all([
                    import('./runtimeContractSynthesis.js'),
                    import('./inferrerAdapter.js'),
                  ]);
                  // The synthesis is FOR this artifact, so it routes on that app's model.
                  const live = await liveInferenceAdapter(turn.artifact.artifactId);
                  if (live.ok) {
                    await synthesizeRuntimeContract({
                      db,
                      appId: turn.artifact.artifactId,
                      html: appHtml,
                      adapter: live.adapter,
                      signal: controller.signal,
                      onLlmEvent,
                    });
                  }
                } catch {
                  // Contract-less is a supported state (AC-F1-4). A bonus step must never
                  // fail a build the user has already completed.
                }
              }
            }
          }

          patchMessage(agentId, (m) => ({
            streaming: false,
            displayText: demoRefused ? finalText : result.text !== '' ? result.text : m.displayText,
            ...(directive !== undefined ? { directive } : {}),
            ...(connectionCard !== undefined ? { connection: connectionCard } : {}),
            ...(authChoice !== undefined ? { authChoice } : {}),
            ...(scan !== null && 'malformed' in scan
              ? { directiveNote: 'the agent proposed a connection card that failed validation — ignored' }
              : connectionNote !== undefined
                ? { directiveNote: connectionNote }
                : {}),
          }));
          if (finalText !== '') {
            // F9: the turn that produced v1 is the bootstrap — pin both sides of it.
            if (turn.installedV1 && turn.userDbId !== undefined) db.pinChatMessage(turn.userDbId);
            // The cross-app card's persisted shape, from its own module (reached lazily — the engine rides it).
            const accessWriteMeta = stagedAccessWrite.current === undefined ? undefined : (await import('./accessWriteCard.js')).accessWriteToMeta(stagedAccessWrite.current);
            const meta: PersistedMeta | undefined =
              turn.artifact !== undefined ||
              directive !== undefined ||
              stagedProposal.current !== undefined ||
              accessWriteMeta !== undefined ||
              stagedCard.current !== undefined ||
              stagedSchedule.current !== undefined ||
              stagedAccess.current !== undefined ||
              authChoice !== undefined ||
              notice !== undefined ||
              turn.brainKind !== undefined
                ? {
                    ...(turn.artifact !== undefined
                      ? {
                          artifact: {
                            appId: turn.artifact.artifactId,
                            displayName: turn.artifact.displayName,
                            ...(turn.artifact.version !== undefined ? { version: turn.artifact.version } : {}),
                          },
                        }
                      : {}),
                    // M1: the persisted directive is the VALIDATED shape — evidence-free
                    // by construction (the schema has no such field).
                    ...(directive !== undefined ? directiveToMeta(directive) : {}),
                    // R-M5: the assistant's text says a change is awaiting approval, so the
                    // card it refers to has to outlive the React tree that rendered it.
                    ...(stagedProposal.current !== undefined ? { dataWrite: stagedProposal.current } : {}),
                    // PR-5 (D-PR5-10): the cross-app card under its OWN key — re-read strictly, for the thread's app only.
                    ...(accessWriteMeta !== undefined ? accessWriteMeta : {}),
                    // AC7: inference alternatives are not re-derivable after the turn, so
                    // the choice must survive a reload; re-admitted on every read.
                    ...(authChoice !== undefined ? { authChoice } : {}),
                    // TASK-20260815-inline-cards AC2: the card outlives the React tree;
                    // re-validated via metaToCard on every read.
                    ...(stagedCard.current !== undefined ? { card: stagedCard.current } : {}),
                    // TASK-20261009 P1: the suggestion outlives the React tree too;
                    // re-validated via metaToScheduleCard on every read.
                    ...(stagedSchedule.current !== undefined ? scheduleCardToMeta(stagedSchedule.current) : {}),
                    // TASK-20261010-host-broker PR-2: the ask outlives the React tree too;
                    // re-validated via metaToAccessCard on every read, and only for the thread's app.
                    ...(stagedAccess.current !== undefined ? accessCardToMeta(stagedAccess.current) : {}),
                    // ADR-0059 rule 3: what this turn ran on, as row provenance — a
                    // later settings change must not relabel history, and the demo tag
                    // must survive a reload.
                    ...(turn.brainKind !== undefined ? { brainKind: turn.brainKind } : {}),
                    // AC5: the reply may claim a change that did not land — what is stored says what happened.
                    ...(notice !== undefined ? { update: notice } : {}),
                  }
                : undefined;
            const stored = db.appendChatMessage(threadId, 'assistant', finalText, {
              ...(turn.installedV1 ? { pinned: true } : {}),
              ...(meta !== undefined ? { meta } : {}),
            });
            replyStored = true;
            // R-M5: hand the card the row it now lives on, so approve/decline can persist
            // their outcome instead of leaving a reload to re-offer an applied change.
            if (stagedProposal.current !== undefined) {
              const rowId = stored.id;
              patchMessage(agentId, (m) => ({
                dataWrite: { ...(m.dataWrite ?? stagedProposal.current!), messageRowId: rowId },
              }));
            }
            if (stagedCard.current !== undefined) {
              const rowId = stored.id;
              patchMessage(agentId, (m) => ({
                card: { ...(m.card ?? stagedCard.current!), messageRowId: rowId },
              }));
            }
            if (stagedSchedule.current !== undefined) {
              const rowId = stored.id;
              patchMessage(agentId, (m) => ({
                schedule: { ...(m.schedule ?? stagedSchedule.current!), messageRowId: rowId },
              }));
            }
            if (stagedAccess.current !== undefined) {
              const rowId = stored.id;
              patchMessage(agentId, (m) => ({
                access: { ...(m.access ?? stagedAccess.current!), messageRowId: rowId },
              }));
            }
            if (stagedAccessWrite.current !== undefined) {
              const rowId = stored.id;
              patchMessage(agentId, (m) => ({
                accessWrite: { ...(m.accessWrite ?? stagedAccessWrite.current!), messageRowId: rowId },
              }));
            }
          }
        } else {
          // A host brain's REFUSAL withdraws what it streamed (artifact runtime contract
          // 0.2.67, `refused`: "clear what you showed") — the bubble keeps only the error.
          // Every other failure keeps what was shown, as before; neither is persisted.
          patchMessage(agentId, {
            streaming: false,
            ...(result.code === HOST_BRAIN_REFUSED_CODE ? { displayText: '' } : {}),
            error: { code: result.code, message: result.message, retryable: result.retryable },
          });
        }
        /**
         * THE HUB HAS BEEN TOLD (carried item 3). This turn's wire context carried the note on the
         * thread's last stored reply, its stream reached the hub — the hub answered, or its stream
         * said something, or dropped once open — and no reply of this turn is in the file. The hub's
         * own last reply is now one this file never stored, and the note is not about it: the
         * person's row is marked, and `buildAppTurnContext` stops repeating the note. A turn that
         * never reached the hub (the network failed; the hub refused the request outright) marks
         * nothing: the next turn still carries it. Errs toward saying it again, never toward silence.
         */
        const hubHeard = serverTurn && (result.ok || hubSpoke || result.code === 'STREAM_DROPPED');
        if (hubNote !== undefined && hubHeard && !replyStored && turn.userDbId !== undefined) {
          db.updateChatMessageMeta(turn.userDbId, {
            ...(turn.fetched !== undefined ? { fetched: turn.fetched } : {}),
            [HUB_HEARD_META_KEY]: true,
          } satisfies PersistedMeta);
        }
      })()
        .catch(() => {
          patchMessage(agentId, {
            streaming: false,
            error: { code: 'TURN_FAILED', message: 'something went wrong preparing the turn', retryable: true },
          });
        })
        .finally(() => {
          setBusy(false);
          setActivity(undefined);
          session.abort = null;
        });
    },
    [agent, session, serverTurn, onLlmEventOption, onTurnStartOption, pinnedAppId, sink, hubArtifacts, threadId],
  );

  const retryUpdate = useCallback(
    (messageId: number): void => {
      const all = session.store.get().messages;
      const at = all.findIndex((message) => message.id === messageId);
      for (let i = at - 1; i >= 0; i -= 1) {
        const asked = all[i];
        if (asked?.role !== 'user') continue;
        // WHAT WAS SENT (ruling 5): the words, the wire text, and the options that send carried —
        // its own, never another turn's. A message read back from the file has only its words.
        send(asked.displayText, asked.wireText, sentOptions.get(session)?.get(asked.id));
        return;
      }
    },
    [session, send],
  );

  const continueUpdate = useCallback(
    (messageId: number): void => {
      // Only where the notice offers it: a continue under any other message is no act at all.
      const under = session.store.get().messages.find((message) => message.id === messageId);
      if (under?.role !== 'agent' || under.notice?.continuable !== true) return;
      send(CONTINUE_UPDATE_MESSAGE);
    },
    [session, send],
  );

  /**
   * Approve → execute. Deliberately in HOST code, reached only from the card's button:
   * the tool that proposed the change has no way to call this, which is what makes
   * "the LLM proposes, the human approves" structural rather than procedural.
   */
  const approveDataWrite = useCallback((proposal: DataWriteCardState, messageId: number): void => {
    // DOUBLE-CLICK GUARD (whole-surface review, 2026-08-11). `outcome` is only set after
    // several awaits — a DB open, a dynamic import, and two scratch runs — so two clicks
    // inside that window would BOTH reach `executeApprovedWrite`, and a non-idempotent
    // INSERT would land twice. Each run passes its own drift check, so the TOCTOU guard
    // cannot catch this: it is a re-entrancy problem, not a staleness one.
    if (session.approvalsInFlight.has(messageId)) return;
    session.approvalsInFlight.add(messageId);
    // The card's thread, read when the act begins (next-steps' stale closure, SC14): never the one on screen when it ends.
    const cardThread = threadIdRef.current;
    // The approval carries the change and nothing of the card's (Gate-5 G5-16 ii-4): the engine refuses any other seat.
    const { appId, statements, params, summary, previewed } = proposal;
    void (async () => {
      try {
      const db = await getUserDb();
      const { executeApprovedWrite } = await import('./dataTools.js');
      // The chat card is the door (PR-4, D-PR4-6): the approval journals as the chat's.
      const outcome = await executeApprovedWrite(db, { appId, statements, params, summary, previewed }, { via: 'chat' });
      const resolved: DataWriteCardState = {
        ...proposal,
        outcome: outcome.ok ? ('applied' as const) : outcome.reason === 'drifted' ? ('drifted' as const) : ('failed' as const),
        // Applied: what it changed, and the undo it can be put back by — or that it has none.
        ...(outcome.ok ? { executed: outcome.executed } : {}),
        ...(outcome.ok && outcome.undoId !== undefined ? { undoId: outcome.undoId } : {}),
        ...(outcome.ok && typeof outcome.undoable === 'boolean' ? { undoable: outcome.undoable } : {}),
      };
      patchMessage(messageId, (m) => ({ dataWrite: { ...(m.dataWrite ?? proposal), ...resolved } }));
      persistResolution(db, cardThread, proposal, resolved);
      } finally {
        session.approvalsInFlight.delete(messageId);
      }
    })();
  }, [patchMessage, session]);

  const declineDataWrite = useCallback((proposal: DataWriteCardState, messageId: number): void => {
    // Nothing to undo: a proposal never touched the real database.
    const resolved: DataWriteCardState = { ...proposal, outcome: 'declined' as const };
    const cardThread = threadIdRef.current;
    patchMessage(messageId, (m) => ({ dataWrite: { ...(m.dataWrite ?? proposal), ...resolved } }));
    void (async () => persistResolution(await getUserDb(), cardThread, proposal, resolved))();
  }, [patchMessage]);

  /**
   * *apply to Ledger* on the chat's CROSS-APP card (PR-5, D-PR5-12/14): deliberately in host code,
   * reached only from the card's act. The own card's double-click guard (`approvalsInFlight` — a
   * second click inside the await window never reaches the seat), the card's thread read when the act
   * begins (SC14), and the CURRENT message's card, never the one the act was clicked on (Gate-5
   * G5-16 ii-6): a card settled since — an apply that landed, a cancel — is never answered again, and
   * its row id is the current one (the card renders before its row exists). *busy* and *waiting* are
   * the moment's: the card keeps its acts, and nothing is persisted until the card is settled.
   */
  const approveAccessWrite = useCallback(
    (card: AccessWriteCardState, messageId: number): void => {
      const live = session.store.get().messages.find((m) => m.id === messageId)?.accessWrite ?? card;
      if (live.outcome !== undefined || session.approvalsInFlight.has(messageId)) return;
      session.approvalsInFlight.add(messageId);
      const cardThread = threadIdRef.current;
      void (async () => {
        try {
          const [db, { approveCrossAppWrite, persistAccessWrite }] = await Promise.all([getUserDb(), import('./accessWriteCard.js')]);
          const rowId = session.store.get().messages.find((m) => m.id === messageId)?.accessWrite?.messageRowId ?? live.messageRowId;
          const resolved = await approveCrossAppWrite(db, { ...live, ...(rowId !== undefined ? { messageRowId: rowId } : {}) }, { threadId: cardThread });
          patchMessage(messageId, { accessWrite: resolved });
          if (resolved.outcome !== undefined) persistAccessWrite(db, cardThread, resolved);
        } catch {
          // The module or the file could not be reached: nothing was applied.
          const { failedWhy: _earlier, ...rest } = live;
          patchMessage(messageId, { accessWrite: { ...rest, outcome: 'failed', failedWhy: 'failed' } });
        } finally {
          session.approvalsInFlight.delete(messageId);
        }
      })();
    },
    [patchMessage, session],
  );

  /** *cancel* on the cross-app card: nothing reached the other app; the card settles as cancelled, on its own thread's row — never over an answer it already has (ii-6). */
  const declineAccessWrite = useCallback(
    (card: AccessWriteCardState, messageId: number): void => {
      const live = session.store.get().messages.find((m) => m.id === messageId)?.accessWrite ?? card;
      if (live.outcome !== undefined || session.approvalsInFlight.has(messageId)) return;
      const cardThread = threadIdRef.current;
      let resolved: AccessWriteCardState | undefined;
      patchMessage(messageId, (m) => {
        if (m.accessWrite?.outcome !== undefined) return {};
        const { failedWhy: _earlier, ...current } = m.accessWrite ?? card;
        resolved = { ...current, outcome: 'declined' };
        return { accessWrite: resolved };
      });
      const answered = resolved;
      if (answered === undefined) return;
      void (async () => {
        const [db, { persistAccessWrite }] = await Promise.all([getUserDb(), import('./accessWriteCard.js')]);
        persistAccessWrite(db, cardThread, answered);
      })().catch(() => undefined);
    },
    [patchMessage, session],
  );

  /**
   * THE LIVE SET (PR-4, D-PR4-19): which applied cards may still offer *undo* — read from the
   * journal (the approval bucket of each card's app), never from the row, re-read whenever the
   * thread's applied ids change and after every undo. A card undone elsewhere, or past its seven
   * days, leaves the set and says it can no longer be undone.
   */
  const [dataWriteUndoable, setDataWriteUndoable] = useState<ReadonlySet<string>>(new Set());
  const [undoRevision, setUndoRevision] = useState(0);
  const appliedKey = useMemo(
    () => JSON.stringify(messages.flatMap((m) => (m.dataWrite?.undoId !== undefined && m.dataWrite.outcome === 'applied' ? [[m.dataWrite.appId, m.dataWrite.undoId]] : []))),
    [messages],
  );
  useEffect(() => {
    const applied = JSON.parse(appliedKey) as Array<[string, string]>;
    if (applied.length === 0) {
      setDataWriteUndoable((current) => (current.size === 0 ? current : new Set()));
      return;
    }
    let cancelled = false;
    void getUserDb()
      .then((db) => {
        const live = new Set<string>();
        for (const appId of new Set(applied.map(([appId]) => appId))) {
          for (const entry of db.listOwnUndo(appId, { bucket: OWN_UNDO_APPROVAL_BUCKET })) live.add(entry.id);
        }
        if (!cancelled) setDataWriteUndoable(live);
      })
      .catch(() => {
        // An unreadable journal offers no undo — the card says it can no longer be undone.
        if (!cancelled) setDataWriteUndoable(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [appliedKey, undoRevision]);

  /**
   * Undo → the user's act, from the card (D-PR4-19): the change's entry in the approval bucket,
   * re-validated against the live rows by the engine; done, the card settles as `undone` on its
   * row too. The engine is reached lazily, like the approve (F13).
   */
  const undoDataWrite = useCallback(
    async (card: DataWriteCardState, messageId: number): Promise<UndoOutcome> => {
      if (card.undoId === undefined) return { ok: false, reason: 'gone', message: 'this change has no undo' };
      try {
        const db = await getUserDb();
        const { undoOwnWrite } = await import('../access/writeBroker.js');
        const outcome = await undoOwnWrite(db, card.appId, OWN_UNDO_APPROVAL_BUCKET, card.undoId, { via: 'user' });
        if (outcome.ok) {
          const resolved: DataWriteCardState = { ...card, outcome: 'undone' as const };
          patchMessage(messageId, (m) => ({ dataWrite: { ...(m.dataWrite ?? card), ...resolved } }));
          persistResolution(db, threadId, card, resolved);
        }
        return outcome;
      } finally {
        setUndoRevision((n) => n + 1);
      }
    },
    [patchMessage, threadId],
  );

  /**
   * Resolve a presented card (TASK-20260815-inline-cards AC3/AC4). Single-shot: the
   * synchronous `resolution` check plus the immediate patch close the double-click
   * window before any await. The pick becomes a PLAIN USER MESSAGE — routed by the
   * classifier like anything else — which is what keeps cards UI-only authority.
   */
  const selectCardOption = useCallback(
    (card: ChatCardState, messageId: number, optionId: string): void => {
      if (card.resolution !== undefined) return;
      const option = card.options.find((entry) => entry.id === optionId);
      if (option === undefined) return;
      const resolved: ChatCardState = {
        ...card,
        resolution: { kind: 'selected', optionId, label: option.label },
      };
      /**
       * The row id is read from CURRENT message state at click time, never from the
       * click-time prop (Gate-5 B MAJOR-1 sub-issue): the card renders mid-turn before
       * its row exists, and finalize patches `messageRowId` in later — a click racing
       * that patch would otherwise persist nowhere while the send succeeded.
       */
      let rowIdAtClick: number | undefined;
      patchMessage(messageId, (m) => {
        rowIdAtClick = m.card?.messageRowId ?? card.messageRowId;
        return {
          card: {
            ...(m.card ?? card),
            ...resolved,
            ...(rowIdAtClick !== undefined ? { messageRowId: rowIdAtClick } : {}),
          },
        };
      });
      void (async () => {
        const db = await getUserDb();
        if (rowIdAtClick === undefined) return; // pre-persist resolution stays in-memory (best-effort, R-M5 rule)
        try {
          const existing = db.listChatMessages(threadId).find((m) => m.id === rowIdAtClick)?.meta;
          const base = typeof existing === 'object' && existing !== null ? (existing as PersistedMeta) : {};
          db.updateChatMessageMeta(rowIdAtClick, { ...base, card: { ...resolved, messageRowId: rowIdAtClick } });
        } catch {
          // The selection already became the next turn; an unwritable audit field must not throw.
        }
      })();
      send(`I choose: ${sanitizeCardText(option.label)}`);
    },
    [patchMessage, send, threadId],
  );

  /**
   * Answer a schedule suggestion card (TASK-20261009 P1). The row id is read from CURRENT
   * message state at click time (the `selectCardOption` rule): the card renders mid-turn
   * before its row exists, and finalize patches `messageRowId` in later. The answer is
   * persisted by MERGING the row's meta — the same message may carry an artifact card or the
   * brain stamp — best-effort, like every other audit field here.
   */
  const resolveSchedule = useCallback(
    (card: ScheduleCardState, messageId: number, resolution: Exclude<ScheduleCardResolution, 'stale'>, taskId?: string): void => {
      let resolved: ScheduleCardState | undefined;
      patchMessage(messageId, (m) => {
        const current = m.schedule ?? card;
        const rowId = current.messageRowId ?? card.messageRowId;
        resolved = {
          ...current,
          resolution,
          ...(taskId !== undefined ? { taskId } : {}),
          ...(rowId !== undefined ? { messageRowId: rowId } : {}),
        };
        return { schedule: resolved };
      });
      const answered = resolved;
      if (answered === undefined) return;
      void (async () => persistScheduleResolution(await getUserDb(), answered))();
    },
    [patchMessage],
  );

  /**
   * Answer the brain's ASK card (TASK-20261010-host-broker PR-2) — `resolveSchedule`'s body: the
   * row id from CURRENT message state at click time, the answer persisted by MERGING the row's
   * meta, best-effort.
   */
  const resolveAccess = useCallback(
    (card: AccessCardState, messageId: number, resolution: AccessCardResolution): void => {
      let resolved: AccessCardState | undefined;
      patchMessage(messageId, (m) => {
        const current = m.access ?? card;
        const rowId = current.messageRowId ?? card.messageRowId;
        resolved = { ...current, resolution, ...(rowId !== undefined ? { messageRowId: rowId } : {}) };
        return { access: resolved };
      });
      const answered = resolved;
      if (answered === undefined) return;
      void (async () => persistAccessResolution(await getUserDb(), answered))();
    },
    [patchMessage],
  );

  // The user's explicit stop — the ONE abort a view may trigger (ADR-0062). There is
  // deliberately no unmount cleanup any more: leaving the view leaves the turn running
  // in its session, visible from the build page's thread sidebar.
  const stop = useCallback((): void => {
    stopThread(threadId);
  }, [threadId]);

  return {
    messages,
    busy,
    activity,
    steps,
    lastArtifact,
    attachedAppId,
    knowledgeEpoch,
    llmInspector,
    send,
    stop,
    retryUpdate,
    continueUpdate,
    approveDataWrite,
    declineDataWrite,
    approveAccessWrite,
    declineAccessWrite,
    undoDataWrite,
    dataWriteUndoable,
    selectCardOption,
    resolveSchedule,
    resolveAccess,
  };
}
