// contextBudget.ts — what one builder turn may spend of its model's context, DERIVED from the
// model's limits (TASK-20261221-proven-updates S11; AC13, AC19). Pure: no I/O, no store, no key.
//
// Before this module every budget was a fixed number: 140,000 characters of html or a refusal,
// 10,000 characters of history, whatever the model. A large app then overflowed a small window
// or was cut by a small output cap, and a large window went unused. Here the turn's shares are
// computed from `modelLimits` (the adapters' seam): how much of the app may ride WHOLE, how much
// history is replayed, how large one tool result may be, how much room the app's map gets, and
// where the conversation is handed to a fresh context (slice 14).
//
// THREE REGIMES, and which one a turn is in is never a guess:
//   known    the model's window is stated (the account's list, the adapters' table, or limits a
//            person declared for a local model) — every share is a fraction of it.
//   assumed  a limits seam exists but states no window. A keyed provider names an overflow
//            (AC18), so NOTHING IS RAISED and nothing is lowered: the pre-task numbers stand.
//            The local brain's server truncates input silently, so it is budgeted as a small
//            window and its whole-file share is nothing: any existing app is worked on through
//            the map (AC13).
//   none     a brain with no limits seam at all — the in-browser model, a host's own brain, the
//            demo. The pre-task numbers; slice 12 budgets them from their own seats.
//
// A LIMIT IS STATED ONLY WHEN IT IS A SAFE INTEGER ABOVE ZERO (`stated` — the adapters' own rule
// for a token count). A window or an output cap that is NaN, zero, negative, infinite, a fraction,
// or too large to be a count (from about 3.6e306 a percentage of it overflows) says nothing,
// whatever built the `TurnLimits` — the adapters' seam, a test, or (slice 13) a number a person
// typed — so no share is ever computed from one: the turn is budgeted as if that limit had not
// been given.
//
// Sizes are estimated at `charsPerToken` characters a token until a provider has counted a
// request (`calibrateCharsPerToken`, from `usage.promptTokens`) — or has REFUSED one for its size,
// which is evidence too (`refusalCharsPerToken`: a request of C characters that did not fit a
// window of N tokens was more than N tokens).
//
// WHERE ONE CONVERSATION ENDS (slice 19; `segmentLimitsFor`, `endsSegment`). The handoff line is a
// share of the WINDOW; a request's first form — the builder's own instructions, the tool
// definitions, the map, the message — is a fixed cost, about 9,000 tokens whatever the window. On
// a small window that fixed cost is already over the line, and a rule that compares the whole
// request with the line hands off after every round trip. So the line is read against what the
// conversation has ADDED: a segment ends when its next request is past the line AND past its own
// first request by the growth margin — or when the next request would not fit the window at all.
//
// EVERY FIXED NUMBER IS IN `BUDGET_TABLE`, WITH ITS REASON (AC19). A number written anywhere else
// in the context path is a second budget — `CONTEXT_CAPS` in `appContext.ts` is these rows.

import type { ModelLimits, ModelLimitsKind } from '@snugprotocol/adapters';

export interface BudgetRow {
  readonly value: number;
  /** Why this number and not another — one or two sentences a reviewer can disagree with. */
  readonly reason: string;
}

const row = (value: number, reason: string): BudgetRow => ({ value, reason });

export const BUDGET_TABLE = {
  // ── the estimate ────────────────────────────────────────────────────────────────────────────
  charsPerToken: row(3, 'Markup and JavaScript run three to four characters a token; three over-counts tokens, so every share errs small until a provider has counted a request.'),
  charsPerTokenMin: row(2, 'A measured ratio under two characters a token is a mis-measurement (a count that includes text this page did not send), not a tokenizer — it is clamped here.'),
  charsPerTokenMax: row(5, 'A measured ratio over five characters a token is a mis-measurement (a cached or partial count); trusting it would over-fill the window — it is clamped here.'),
  // ── a known window ──────────────────────────────────────────────────────────────────────────
  replyReservePct: row(50, 'The reply is reserved out of the window at the model’s output cap, but never more than half of it: a declared output cap as large as the context would otherwise leave no input at all.'),
  wholeFileInputPct: row(25, 'The file rides once in the context and comes back once in the transcript for every whole-file write; a quarter leaves room for that copy, two rewrites, and a quarter for everything else.'),
  wholeFileOutputPct: row(75, 'A whole-file write must fit the output cap; a quarter of the cap is kept for the JSON escaping of the tool call, the reply’s prose and a thinking model’s thinking, which count against the same cap.'),
  historyPct: row(10, 'Thread history is replayed on every call of the act and is the least valuable input after the file: a tenth of the window.'),
  historyMaxChars: row(60_000, 'About 20,000 tokens re-sent with every call; past that a longer memory costs more on each round trip than it returns. Also the most history a turn ever gathers from the file.'),
  toolResultPct: row(8, 'One read or search result: seven at their cap reach the handoff line, which is more reading than one change should need.'),
  toolResultMaxChars: row(24_000, 'About 600 lines of code, twice slice 10’s fixed default; past that a model reads more than a change needs and every result stays in the transcript until a handoff.'),
  mapPct: row(4, 'The map rides in every request of the segment; four per cent keeps it a table of contents, not a second copy of the file.'),
  mapMaxChars: row(40_000, 'A 300 KB app with about a thousand declarations renders in full at 36,500 characters (measured in slice 10); more room than that buys nothing.'),
  handoffPct: row(60, 'The next call starts fresh once the conversation fills three fifths of the window; the rest is what one more round trip may need — a tool result at its cap, the reply, and the error of the estimate.'),
  handoffMaxTokens: row(160_000, 'A very large window is not a reason to carry a very long transcript: every round trip re-sends it. Measured in slice 14 on a 300 KB app worked through its map: a 12-change act’s largest request is about 20,000 tokens, and a 64-round-trip act stays under this line on every window but a 32K one, where the line (14,745) handed off two or three times — once for a 64-round-trip act and not at all for a 12-change one, since slice 19 added the growth margin below.'),
  handoffGrowthPct: row(67, 'Of the handoff line: what a conversation may ADD to its own first request before the line ends it. A fresh context costs a conversation of the act’s six, the transcript and the provider’s cache, and starts from the same instructions, tools and map — so it is worth that only once the conversation itself has grown by about two fifths of the window (two thirds of the line). Chosen so the rule has no step in it: a conversation that starts AT the line may grow to the edge of the window (60 % + 40 %), one that starts over it runs until the next request would not fit, and one that starts under a third of the line — a map workload on every window of 128K or more, measured in slice 14 — ends at the line exactly as before (a large app sent whole, or a long history, starts over a third of the line there and runs past it, to its first request plus the margin). Measured in slice 19 on the browser proof’s 180,000-character app: with the line alone, every window of the grid whose line is 9,484 tokens or less (16,384 / 4,096, 20,480 / 8,192, 24,000 / 8,192) handed off after EVERY round trip — the first request, about 9,400 tokens, is over the line or within one round trip of it — and no change finished; with the margin the same change is one conversation of four requests on each of them.'),
  nextResultChars: row(600, 'What a request must leave free in the window to be sent at all: the smallest result a read may be cut to (`WORKSPACE_CAPS.minResultChars`). A whole result cap (8 % of the window) kept free instead would end a small window’s conversations a result early; a result that then does not fit ends the conversation, and the note cuts it again from the draft.'),
  // ── an unknown window ───────────────────────────────────────────────────────────────────────
  unknownWindowTokens: row(128_000, 'The smallest window in the adapters’ limits table: an unlisted model on a keyed provider is assumed no smaller, and if it is, the provider says so by name (AC18). Used for the handoff line only.'),
  unknownWholeFileChars: row(140_000, 'The html cap every direct turn had before this task. With no stated window nothing justifies moving it either way; over it the turn works through the map instead of being refused.'),
  unknownHistoryChars: row(10_000, 'The history cap every direct turn had before this task; with no stated window it is not raised.'),
  unknownToolResultChars: row(12_000, 'Slice 10’s default for one read (`WORKSPACE_CAPS.readChars`), chosen there for a window nobody stated.'),
  unknownMapChars: row(12_000, 'At this size a 300 KB app’s map still names its declarations in groups (8,900 characters, measured in slice 10).'),
  localUndeclaredWindowTokens: row(32_768, 'A local server truncates what does not fit and says nothing, so an undeclared window is budgeted small. With the 8,192-token reply reserved and about 9,000 tokens of builder instructions and tool definitions (measured in slices 7 and 19 at three characters a token: 8,800 to 9,400 with the app’s map), this window leaves some 15,000 tokens to work in; half of it would not hold the instructions at all. Declaring the real window (slice 13) replaces this.'),
  // ── the smallest window a builder turn can work in ──────────────────────────────────────────
  builderOwnTokens: row(9_000, 'What the builder’s own instructions and tool definitions take of any window before the app or the conversation: about 26,500 characters, 8,800 tokens at three characters a token (measured in slice 19; a test holds this row within a tenth of the real prompt). Said to a person beside the two limit fields and in the refusal of a window that cannot hold a turn — never used to size a request.'),
  workingRoomTokens: row(11_000, 'What must be left of a local window, once the reply is set aside, for Snug to change an existing app in one conversation: the builder’s own 9,000 tokens, the app’s outline, the request, and room to search, read and edit. MEASURED in slice 19 on the browser proof’s two apps (one search → read → edit change, and the same after a read at its cap), at three characters a token: with 10,650 left every one of them is ONE conversation — this row is that, rounded up to a thousand. Below it a turn is still tried: the 180,000-character app is changed in one conversation down to about 9,900 left when the model goes straight to the place; with under about 9,400 left a turn on it is refused before any model call, and between the two it ends by name after a request or two; the 61-line app, sent whole, is changed in one conversation down to about 8,900. Under this row Settings cautions; it never refuses the numbers.'),
  // ── fixed caps that do not follow the model ─────────────────────────────────────────────────
  subscriptionHtmlChars: row(140_000, 'Subscription mode sends the app inside one wire message to the hub, which has no map and no draft to read through: over this the turn is refused by name (AC8). The hub’s cap, and nothing else’s.'),
  schemaChars: row(10_000, 'The registered schema is read, never rewritten, so it may be cut with a marker. The cap the context has had since it was introduced; it is not derived from the model in this task.'),
  docsChars: row(20_000, 'The app’s wiki docs are read, never rewritten, so they may be cut with a marker. The cap the context has had since it was introduced; it is not derived from the model in this task.'),
} as const satisfies Record<string, BudgetRow>;

const T = BUDGET_TABLE;

/** The limits one turn's model has, and which adapter kind they were looked up for (`modelLimitsSource.ts`). */
export interface TurnLimits {
  kind: ModelLimitsKind;
  /** The model id the limits were looked up for — the one the adapter sends; absent when none is resolved. */
  model: string | undefined;
  limits: ModelLimits;
}

export interface ContextBudget {
  /** Which regime the turn is in — see the top of the file. */
  window: 'known' | 'assumed' | 'none';
  /** Tokens of the window left for input once the reply is reserved; absent without a limits seam. */
  inputTokens?: number;
  /** The request's output cap in tokens, as the limits state it. */
  outputTokens?: number;
  /** The characters-per-token estimate every character share below was computed with. */
  charsPerToken: number;
  /** An existing app of at most this many characters rides WHOLE; a larger one is worked on through the map. */
  wholeFileChars: number;
  /** The most thread history replayed, in characters. */
  historyChars: number;
  /** The most characters one `app_read` / `app_search` result holds (`maxResultChars`). */
  toolResultChars: number;
  /** The room the rendered app map gets (`renderAppMap`'s `maxChars`). */
  mapChars: number;
  /** The handoff line in total prompt tokens (slice 14). Since slice 19 it is one of three numbers `endsSegment` reads — with the growth margin and what fits — not the place a conversation ends by itself; absent without a limits seam. */
  handoffTokens?: number;
}

const pct = (value: number, percent: number): number => Math.floor((value * percent) / 100);

/** A limit as STATED: a whole number of tokens above zero — a safe integer. Anything else is no statement at all. */
const stated = (tokens: number | undefined): number | undefined => (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined);

/** A usable ratio, or the table's estimate. */
function ratioOf(charsPerToken: number | undefined): number {
  if (charsPerToken === undefined || !Number.isFinite(charsPerToken) || charsPerToken <= 0) return T.charsPerToken.value;
  return Math.min(T.charsPerTokenMax.value, Math.max(T.charsPerTokenMin.value, charsPerToken));
}

/** Tokens a text of `chars` characters is estimated at — rounded UP, so an estimate never under-counts. */
export function estimateTokens(chars: number, charsPerToken: number = T.charsPerToken.value): number {
  return chars <= 0 ? 0 : Math.ceil(chars / ratioOf(charsPerToken));
}

/**
 * The measured characters-per-token of a request a provider has counted: what was sent, over the
 * `usage.promptTokens` it reported. Clamped to the table's range; a count that cannot be used
 * (absent, zero, not finite) answers the table's estimate.
 */
export function calibrateCharsPerToken(sentChars: number, promptTokens: number): number {
  if (!Number.isFinite(sentChars) || !Number.isFinite(promptTokens) || sentChars <= 0 || promptTokens <= 0) return T.charsPerToken.value;
  return ratioOf(sentChars / promptTokens);
}

/**
 * The budget of one turn. `turn` is what `turnLimits` answered for the resolved model —
 * `undefined` for a brain with no limits seam. `charsPerToken` is a calibrated ratio when a
 * provider has counted a request of this act; it moves the shares measured in characters and
 * none measured in tokens.
 */
export function contextBudgetFor(turn: TurnLimits | undefined, options: { charsPerToken?: number } = {}): ContextBudget {
  const charsPerToken = ratioOf(options.charsPerToken);
  const chars = (tokens: number): number => Math.floor(tokens * charsPerToken);

  if (turn === undefined) {
    return {
      window: 'none',
      charsPerToken,
      wholeFileChars: T.unknownWholeFileChars.value,
      historyChars: T.unknownHistoryChars.value,
      toolResultChars: T.unknownToolResultChars.value,
      mapChars: T.unknownMapChars.value,
    };
  }

  // Read through `stated`: a limit that is not a finite positive number is not a limit.
  const window = stated(turn.limits.inputTokens);
  const outputTokens = stated(turn.limits.outputTokens);
  const outputs = outputTokens !== undefined ? { outputTokens } : {};
  // A whole-file write must come back through the output cap, whatever the window.
  const rewriteChars = outputTokens !== undefined ? chars(pct(outputTokens, T.wholeFileOutputPct.value)) : Number.POSITIVE_INFINITY;
  /** The window less the reply's reserve: what the request itself may fill. */
  const usableOf = (tokens: number): number => tokens - Math.min(outputTokens ?? 0, pct(tokens, T.replyReservePct.value));
  /** Every share of a window of `usable` input tokens. */
  const shares = (usable: number): Pick<ContextBudget, 'historyChars' | 'toolResultChars' | 'mapChars' | 'handoffTokens'> => ({
    historyChars: Math.min(T.historyMaxChars.value, chars(pct(usable, T.historyPct.value))),
    toolResultChars: Math.min(T.toolResultMaxChars.value, chars(pct(usable, T.toolResultPct.value))),
    mapChars: Math.min(T.mapMaxChars.value, chars(pct(usable, T.mapPct.value))),
    handoffTokens: Math.min(T.handoffMaxTokens.value, pct(usable, T.handoffPct.value)),
  });

  if (window !== undefined) {
    const usable = usableOf(window);
    return {
      window: 'known',
      inputTokens: usable,
      ...outputs,
      charsPerToken,
      wholeFileChars: Math.min(chars(pct(usable, T.wholeFileInputPct.value)), rewriteChars),
      ...shares(usable),
    };
  }

  if (turn.kind === 'local') {
    // THE LOCAL DEFAULT (AC13): nobody declared a window and the server will not say when it is
    // over one. No app rides whole; the rest is budgeted as a small window.
    const usable = usableOf(T.localUndeclaredWindowTokens.value);
    return { window: 'assumed', inputTokens: usable, ...outputs, charsPerToken, wholeFileChars: 0, ...shares(usable) };
  }

  // A keyed provider (or the plan) with an unlisted model: the pre-task numbers, and a handoff
  // line from the smallest window any listed model has.
  return {
    window: 'assumed',
    inputTokens: T.unknownWindowTokens.value,
    ...outputs,
    charsPerToken,
    wholeFileChars: Math.min(T.unknownWholeFileChars.value, rewriteChars),
    historyChars: T.unknownHistoryChars.value,
    toolResultChars: T.unknownToolResultChars.value,
    mapChars: T.unknownMapChars.value,
    handoffTokens: pct(T.unknownWindowTokens.value, T.handoffPct.value),
  };
}

/**
 * WHERE ONE CONVERSATION ENDS, in tokens (slice 19). All three follow the budget as it stands —
 * lowered by a refusal, moved by a calibration — and are read at every check, never captured.
 */
export interface SegmentLimits {
  /** The handoff line: three fifths of what the window leaves for a request, at most the table's cap. Absent → no line. */
  handoffTokens: number | undefined;
  /** What a conversation may add to its own first request before the line ends it. */
  growthTokens: number | undefined;
  /** The most a request may measure and still be sent: the window's room for a request, less the smallest result. Absent → no window is stated or assumed. */
  fitTokens: number | undefined;
}

export function segmentLimitsFor(budget: Pick<ContextBudget, 'handoffTokens' | 'inputTokens' | 'charsPerToken'>): SegmentLimits {
  const { handoffTokens, inputTokens } = budget;
  return {
    handoffTokens,
    growthTokens: handoffTokens !== undefined ? pct(handoffTokens, T.handoffGrowthPct.value) : undefined,
    fitTokens: inputTokens !== undefined ? Math.max(0, inputTokens - estimateTokens(T.nextResultChars.value, budget.charsPerToken)) : undefined,
  };
}

/**
 * Whether the conversation ends BEFORE its next request (slice 19, rule 1). `firstTokens` is what
 * the conversation's own first request measured, `nextTokens` what the next would — the last
 * request, the reply to it and the tool results since — and `roundTrips` how many requests it
 * has made.
 *
 *   - A request that would not FIT the window is never sent: that ends a conversation whatever
 *     its length.
 *   - Otherwise a conversation that has made ONE round trip always makes a second: a fresh
 *     context would start from the same instructions, tools and map, and gain nothing.
 *   - After that it ends once the next request is past the line AND past its own first request
 *     by the growth margin. A conversation whose first request is already over the line (a small
 *     window) therefore runs until the window is full, not until the line.
 */
export function endsSegment(limits: SegmentLimits, segment: { firstTokens: number; nextTokens: number; roundTrips: number }): boolean {
  if (limits.fitTokens !== undefined && segment.nextTokens > limits.fitTokens) return true;
  if (limits.handoffTokens === undefined || segment.roundTrips < 2) return false;
  return segment.nextTokens >= Math.max(limits.handoffTokens, segment.firstTokens + (limits.growthTokens ?? 0));
}

/**
 * WHAT A REFUSAL SHOWS ABOUT THE ESTIMATE (slice 19, rule 4). A provider that refuses a request of
 * `sentChars` characters as over a window of `namedTokens` tokens has counted MORE than that many
 * tokens in it: the characters-per-token ratio is no higher than one over the other. The estimate
 * is lowered to that (never raised by it, and never under the table's floor); a refusal that
 * names no number shows nothing about the ratio.
 */
export function refusalCharsPerToken(sentChars: number, namedTokens: number | undefined, current: number): number {
  const now = ratioOf(current);
  if (namedTokens === undefined || !Number.isSafeInteger(namedTokens) || namedTokens <= 0 || !Number.isFinite(sentChars) || sentChars <= 0) return now;
  return Math.min(now, Math.max(T.charsPerTokenMin.value, sentChars / namedTokens));
}

/** How one call shows the app: its code whole, its map, or — when neither can be sent — not at all. */
export type AppView = 'whole' | 'workspace' | 'refuse';

/**
 * WHOLE OR WORKSPACE, NEVER TRUNCATED (AC13). A file within the whole-file share rides whole;
 * one character over it is worked on through the map — and a turn that cannot do that (a brain
 * with no tools) is refused by name. There is no fourth answer: a cut file is never sent.
 */
export function appViewFor(htmlChars: number, wholeFileChars: number, canWorkspace: boolean): AppView {
  if (htmlChars <= wholeFileChars) return 'whole';
  return canWorkspace ? 'workspace' : 'refuse';
}

const sizeOf = (content: unknown): number => (typeof content === 'string' ? content.length : JSON.stringify(content)?.length ?? 0);

/**
 * The newest messages that fit `maxChars`, whole and in order — the rule the thread's own gather
 * uses (`buildAppTurnContext`): walk back from the newest and stop at the first that does not
 * fit, so an older, shorter message is never pulled past a longer one. Answers the SAME array
 * when everything fits.
 */
export function fitHistory<M extends { content: unknown }>(messages: readonly M[], maxChars: number): readonly M[] {
  let used = 0;
  let from = messages.length;
  while (from > 0) {
    const size = sizeOf(messages[from - 1]!.content);
    if (used + size > maxChars) break;
    used += size;
    from -= 1;
  }
  return from === 0 ? messages : messages.slice(from);
}

/**
 * What a list of messages costs a request, in characters — the ruler `fitHistory` trims by, so a
 * history that fits a share never measures more than that share.
 */
export function messagesChars(messages: readonly { content: unknown }[]): number {
  let chars = 0;
  for (const message of messages) chars += sizeOf(message.content);
  return chars;
}

/**
 * The characters a workspace request has left for the map once what it already holds
 * (`fixedChars`: the system layers, the tool definitions, the app's head, the workspace block's
 * OWN words around the map — its heading, the size line, the instructions and the separator
 * before the block — and EVERY message of the call: the ones replayed before the last,
 * `messagesChars`, and the last) and ONE read window (`windowChars`) are set aside. A fresh
 * conversation seeded with a note replays no message: its history is in the note, counted once. Negative means they do not fit. `undefined` when the
 * window is not KNOWN: a turn is never refused on an assumption (a keyed provider names an
 * overflow; a local server cannot be asked).
 */
export function workspaceRoomChars(budget: ContextBudget, parts: { fixedChars: number; windowChars: number }): number | undefined {
  if (budget.window !== 'known' || budget.inputTokens === undefined) return undefined;
  return Math.floor(budget.inputTokens * budget.charsPerToken) - parts.fixedChars - parts.windowChars;
}
