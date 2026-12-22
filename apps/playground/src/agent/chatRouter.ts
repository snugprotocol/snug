/**
 * chatRouter — classification-first routing for an app-attached chat (ADR-0019 D6).
 *
 * WHAT CHANGES. Today every message beside an installed app becomes a rebuild-shaped
 * builder turn. Now the message is classified first, and the intent chooses BOTH the
 * context assembled and the tools offered — two locks on the same door, because a turn
 * that holds the app's code and an artifact tool can rewrite the app whatever the user
 * actually asked for.
 *
 * FAILS TOWARD THE BUILDER, NOT TOWARD A QUESTION (TASK-20261221-proven-updates AC9, amending
 * ADR-0019's fail-closed rule). A classifier ERROR — the adapter failed, the reply is unusable,
 * something threw — answers `unrouted`: the caller runs the turn exactly as it runs every turn
 * that has no classifier (the host brain, webllm, a server turn), with the builder's own set and
 * its versioned writes. Only GENUINE ambiguity asks: a confident classifier's own clarification,
 * or a well-formed guess below the confidence floor. An error still never picks a lane — no
 * routed lane is a default, and `unrouted` is not a lane of the protocol's map.
 *
 * KEPT PURE ON PURPOSE. `routeChatMessage` takes a db and an adapter and returns a
 * decision; it does not touch React state, persist anything, or run the routed turn. That
 * is what lets the lifecycle obligations (abort, placeholder settlement, persistence) be
 * tested at the hook and the routing rules be tested here, rather than tangling both.
 */

import { runAgentTurn, type AgentAdapter, type AgentTurnEvent } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { buildChatIntentClassifierPrompt } from '@snugprotocol/knowledge';
import { laneForIntent, parseChatIntent, type ChatIntent } from '@snugprotocol/protocol';

import { tableSummaries } from './intentContext.js';
import { connectionSummaries } from './providerContext.js';

/**
 * Below this, a well-formed classification still clarifies.
 *
 * The schema decides whether the SHAPE is usable; this decides whether the model was
 * confident enough to act on. Two gates rather than one, because "valid JSON" and "knows
 * what the user meant" are different claims.
 */
export const MIN_ROUTING_CONFIDENCE = 0.4;

/** How many prior exchanges the classifier sees — enough for "and last month?" to resolve. */
const RECENT_TURNS = 2;

export type ChatRoute =
  | { lane: 'data'; intent: ChatIntent }
  | { lane: 'feature'; intent: ChatIntent }
  | { lane: 'provider'; intent: ChatIntent }
  /** TASK-20261009 (ADR-0074 §4): ONE propose-only tool; the user's act on the consent surface is the only enable. */
  | { lane: 'schedule'; intent: ChatIntent }
  | { lane: 'answer'; intent: ChatIntent }
  | { lane: 'clarify'; question: string; intent?: ChatIntent }
  /**
   * The classifier could not decide (AC9): the turn runs unrouted — the caller's path for a turn
   * with no classifier at all. A route of THIS router, never a `ChatLane` of the protocol.
   */
  | { lane: 'unrouted'; cause: UnroutedCause };

/**
 * Why a turn went unrouted — the router's name for the classifier's failure. The caller says it
 * once on its console line (`useBuilderChat`); the failed call itself — its error, or the reply
 * that would not parse — is what the LLM inspector already shows, as the turn's first round trip.
 */
export type UnroutedCause = 'provider_error' | 'unparseable' | 'exception';

/**
 * A route that runs a lane's turn — everything but the router's own two postures: `clarify`
 * settles before any tool is chosen, and `unrouted` is answered by the caller's no-route path.
 */
export type RoutedLane = Exclude<ChatRoute, { lane: 'clarify' } | { lane: 'unrouted' }>;

/** The clarifying reply used when a well-formed classification is below the confidence floor. */
export const DEFAULT_CLARIFY_QUESTION =
  'I can work with this app’s data (answer questions about it, or add and correct entries) or change the app itself. Which would you like?';

export interface RouteChatMessageInput {
  db: UserDb;
  appId: string;
  message: string;
  threadId: string;
  adapter: AgentAdapter;
  /**
   * What other apps share with this one now (`access/service.ts` `sharedSourceSummaries`) — passed
   * only where the chat door itself would open (TASK-20261013-rail-chat-access). Absent, the
   * classifier is told nothing is shared.
   */
  sharedSummaries?: readonly string[];
  signal?: AbortSignal;
  onLlmEvent?: (event: AgentTurnEvent) => void;
}

/**
 * Classify one app-chat message and decide its lane.
 *
 * Never throws: an exception anywhere in classification is `unrouted`, so a routing bug
 * can never escalate into the outer turn-failure path (fold F-M4c).
 */
/**
 * Whether the router classifier runs for this turn (TASK-20260905-binding-a-artifacts
 * AC1, plan review F3). Its scope was always "byok/local with a pinned app on a direct
 * turn": webllm and demo have no data lanes; the platform-pinned HOST brain builds
 * tool-free too and every classifier call is a viewer-billed `sample` call — so an
 * app-attached message under the host brain costs no classifier call: only the build turn's
 * own calls (at most four an act — `TEXT_WORKSPACE.actCalls` in `workspaceText.ts`).
 */
export function classifierApplies(input: {
  brain: 'settings' | 'webllm' | 'demo' | 'host';
  contextTarget: string | undefined;
  serverTurn: boolean;
}): boolean {
  // Positive rule: the classifier runs for any brain that is NOT the host's. webllm and demo
  // never reach here with a context target today; when they do, they classify like settings.
  return input.brain !== 'host' && input.contextTarget !== undefined && !input.serverTurn;
}

export async function routeChatMessage(input: RouteChatMessageInput): Promise<ChatRoute> {
  try {
    const { db, appId, message, threadId, adapter, sharedSummaries, signal, onLlmEvent } = input;
    const app = db.getApp(appId);
    const docs = db.listAppDocs(appId);
    const recent = db
      .listChatMessages(threadId)
      .filter((entry) => entry.role === 'user' || entry.role === 'assistant')
      .slice(-RECENT_TURNS)
      .map((entry) => ({ role: entry.role === 'user' ? ('user' as const) : ('assistant' as const), content: entry.content }));

    const { system, user } = buildChatIntentClassifierPrompt({
      message,
      ...(app !== undefined ? { appName: app.displayName } : {}),
      tableSummaries: tableSummaries(db, appId),
      docTitles: docs.map((doc) => doc.title ?? doc.slug),
      // Approved connections, identity only (TASK-20260815): the classifier cannot tell
      // provider data from local-table data without knowing a connection exists.
      connectionSummaries: connectionSummaries(db, appId),
      ...(sharedSummaries !== undefined ? { sharedSummaries } : {}),
      recentTurns: recent,
    });

    const result = await runAgentTurn({
      adapter,
      system,
      messages: [{ role: 'user', content: user }],
      // Tool-free by construction: the classifier decides a lane and nothing else.
      // A one-shot below any cacheable minimum, so no `cache` (ADR-0012).
      ...(signal !== undefined ? { signal } : {}),
      ...(onLlmEvent !== undefined ? { onEvent: onLlmEvent } : {}),
    });
    // An error is not ambiguity (AC9): the turn runs unrouted rather than ask a canned question.
    // A user's stop collapses into this same `ok:false`; the caller checks its abort first.
    if (!result.ok) return { lane: 'unrouted', cause: 'provider_error' };

    const classification = parseChatIntent(extractJson(result.text));
    if (classification === undefined) return { lane: 'unrouted', cause: 'unparseable' };

    // An explicit clarification from a confident classifier is still a clarification:
    // the model saw a genuine ambiguity and asking is the correct outcome.
    if (classification.clarification !== undefined) {
      return { lane: 'clarify', question: classification.clarification, intent: classification.intent };
    }
    if (classification.confidence < MIN_ROUTING_CONFIDENCE) {
      return { lane: 'clarify', question: DEFAULT_CLARIFY_QUESTION, intent: classification.intent };
    }

    // ONE exhaustive map decides the lane (plan-review F7): the predicate chain this
    // replaces fell through to `answer` for any intent it forgot — a silent default in a
    // design whose doctrine is "there is no default lane". An intent without a map entry
    // is now a compile error in the protocol package, not a misroute here. The switch is
    // exhaustive over ChatLane — a NEW lane fails to compile until this dispatch names it.
    const lane = laneForIntent(classification.intent);
    switch (lane) {
      case 'data':
        return { lane, intent: classification.intent };
      case 'feature':
        return { lane, intent: classification.intent };
      case 'provider':
        return { lane, intent: classification.intent };
      case 'schedule':
        return { lane, intent: classification.intent };
      case 'answer':
        return { lane, intent: classification.intent };
    }
  } catch {
    return { lane: 'unrouted', cause: 'exception' };
  }
}

/** Models wrap JSON in prose or fences; the schema still decides whether it is usable. */
function extractJson(text: string): string {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start === -1 || end <= start ? text : text.slice(start, end + 1);
}
