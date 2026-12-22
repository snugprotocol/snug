// turnHarness.ts — the harness around one builder turn (TASK-20261221-proven-updates S14; AC17,
// AC18, AC21, AC22). `runAgentTurn` runs ONE conversation to its end; a change to a large app is
// longer than one conversation can be. This module is what lets it be: it runs a turn as a series
// of SEGMENTS, each a fresh conversation, and keeps what carries the work from one to the next.
//
//   APPEND-ONLY INSIDE A SEGMENT. A segment is one `runAgentTurn` call: its system text and tool
//   list never move and each request's messages extend the previous request's — so the provider's
//   prompt cache keeps reading, and a replayed thinking block stays valid.
//
//   A HANDOFF BETWEEN SEGMENTS. When the conversation crosses the handoff line (prompt tokens the
//   provider counted, else a calibrated estimate), when a reply is cut by the output limit, or
//   when the provider refuses a request for its size, the segment ENDS and the next one starts
//   from a single host-written message — the handoff note — under a per-turn block rebuilt from
//   the draft. Nothing of the old transcript is replayed. The draft carries every edit.
//
//   ONE ALLOWANCE PER USER ACT. Every segment of the act — the first call, a handoff, an overflow
//   retry, a repair round, the follow-up, a lane's hand-over to the builder — draws from one pool
//   (`ActAllowance`): so many segments, so many round trips, so many prompt tokens. Every way a
//   segment can end leads to another segment drawn from that pool, or to an outcome. Nothing loops.
//
// It lives in the playground, not in `runAgentTurn`: that loop also serves the hub, app frames,
// the scheduler and the classifier, and gains only opt-in, domain-free seams (yield, usage,
// truncation, limit classification, the cache split). What knows the app, its map and the edit
// ledger is here and in `builder.ts`, which owns the app's side of each segment.
//
// C1: everything this module writes into a note comes from the user's request, the model's own
// text, tool INPUTS and the draft. No tool OUTPUT, no provider error body and nothing read from a
// connection is ever copied: a limit is told as its kind and at most a number.

/** What ONE user act may spend (AC17) — each pinned by a test in `turnHarnessPins.test.ts`. */
export const ACT_PINS = {
  /** Fresh conversations: the first call and every handoff, overflow retry, repair round, follow-up and hand-over. */
  segments: 6,
  /** Builder round trips — requests to the model — across all of them. */
  roundTrips: 64,
  /** Prompt tokens sent across all of them, as the provider counted them (cached tokens included), else estimated. */
  promptTokens: 4_000_000,
} as const;

export interface ActPins {
  segments: number;
  roundTrips: number;
  promptTokens: number;
}

/** What an act has spent so far. */
export interface ActSpent {
  segments: number;
  roundTrips: number;
  promptTokens: number;
}

/**
 * The one pool every model call of a user act draws from. A surface creates it once per user act
 * (`createActAllowance`) and hands the same one to every turn it sends for that act.
 */
export interface ActAllowance {
  readonly pins: Readonly<ActPins>;
  readonly spent: Readonly<ActSpent>;
  /** Whether another segment may start: a segment and a round trip are left, under the token ceiling. */
  canBegin(): boolean;
  /** Draw one segment. `false` — and nothing is drawn — when `canBegin()` is false. */
  beginSegment(): boolean;
  /** Whether the running segment may make another round trip. */
  canContinue(): boolean;
  /** How many more round trips the act may make. */
  roundTripsLeft(): number;
  /** Count one round trip and the prompt tokens it sent. */
  noteRoundTrip(promptTokens: number): void;
}

export function createActAllowance(pins: ActPins = ACT_PINS): ActAllowance {
  const spent: ActSpent = { segments: 0, roundTrips: 0, promptTokens: 0 };
  const canContinue = (): boolean => spent.roundTrips < pins.roundTrips && spent.promptTokens < pins.promptTokens;
  const canBegin = (): boolean => spent.segments < pins.segments && canContinue();
  return {
    pins,
    spent,
    canBegin,
    canContinue,
    beginSegment() {
      if (!canBegin()) return false;
      spent.segments += 1;
      return true;
    },
    roundTripsLeft: () => Math.max(0, pins.roundTrips - spent.roundTrips),
    noteRoundTrip(promptTokens) {
      spent.roundTrips += 1;
      if (Number.isFinite(promptTokens) && promptTokens > 0) spent.promptTokens += promptTokens;
    },
  };
}
