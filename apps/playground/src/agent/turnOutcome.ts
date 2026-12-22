// turnOutcome.ts — what a chat turn did to the app, as a value (TASK-20261221-proven-updates AC5).
//
// Every change request ends in one of two states the user can trust: the change is live, or it
// is not and the chat says why, by name. This module is that statement's vocabulary — the
// outcome a builder turn returns, the stop reason beside it, the notice the chat shows for it,
// what is persisted of it, and what the next turn's history says about it. It imports nothing
// but types, so the builder, the hook, the context assembler and the chat log all read ONE set
// of names (and the host kit pays for it once).
//
// Three rules the names carry:
// - AN ATTEMPT IS WHAT THE TURN TRIED, NOT WHAT LANDED. A file call that failed, was cut, or was
//   never run, and an artifact the hub sent that could not be fetched, are attempts all the same —
//   otherwise a reply that claims the change stands unchallenged. `attemptedChange` is the one
//   place that is decided, from the act's own record of what it tried (`ActTried`).
// - "cut off" is said only when the stop reason says the reply was cut (`cut-off`). A reply the
//   turn's frame refused on a natural stop is `incomplete-reply`: what it is, not a guess at why.
// - A notice's sentence may quote what an app's own code reported at start-up. It is plain text
//   everywhere — a React text node in the log — and it is NEVER replayed to a model: the history
//   note is the host's own sentence for the reason, from the closed set below.

import type { DraftHold } from './artifactSink.js';

/** Why a turn left the app as it was — a closed set. */
export const UNCHANGED_REASONS = ['no-change', 'incomplete-reply', 'cut-off', 'held', 'refused', 'failed', 'stopped'] as const;

/**
 *   no-change         nothing that changes the app was produced (or it netted to the same code)
 *   incomplete-reply  a tool-free reply that was not a complete change, on a natural stop
 *   cut-off           the output limit (or the context window) cut the reply — said only then
 *   held              a new version was made and the host's checks did not install it (`hold`)
 *   refused           the turn, or its next call, was not sent: the app's code cannot ride whole
 *                     (AC8), consent is needed, the act's allowance is spent, or no request fits
 *   failed            the provider failed, or the file refused the save, or (subscription mode)
 *                     what the hub built could not be fetched into the file
 *   stopped           the user stopped the turn
 */
export type UnchangedReason = (typeof UNCHANGED_REASONS)[number];

/**
 * How the turn's LAST model call ended — the adapter's stop reason, widened by what only the
 * builder knows. `end` is the one natural stop: the only one after which a tool-free reply's
 * change is installed. `allowance` is the HOST's stop (AC17, AC22): the act had used what one user
 * act may spend — segments, round trips or prompt tokens — and the model was not asked again.
 */
export type BuildStopReason = 'end' | 'max_tokens' | 'context_window' | 'aborted' | 'error' | 'not-run' | 'allowance';

/** What one user act did to the app. */
export type BuildOutcome =
  | {
      status: 'changed';
      appId: string;
      displayName: string;
      /** The ONE version the act saved. */
      version: number;
      /** How many writes and edits the act applied on the way to it. */
      edits: number;
      /**
       * The turn ended before it was finished — the provider failed, or the output limit cut it, or
       * the act ran out of its allowance (`allowance`, AC22: the notice offers to continue) — and
       * what it had made was kept. In subscription mode `failed` is also the hub's LAST write not
       * reaching the file while an earlier one did (or the stream dropping after a write landed):
       * the version saved is not the final one.
       */
      stoppedEarly?: 'failed' | 'cut-off' | 'allowance';
    }
  | {
      status: 'unchanged';
      reason: UnchangedReason;
      /**
       * The turn TRIED to change the app — `attemptedChange` of what the act tried (`ActTried`),
       * whatever became of it: a file call it made (applied, failed, cut or never run), a change a
       * tool-free reply sent (read or not), an artifact the hub sent (fetched or not), a schema
       * statement applied, or a classified change request the model answered. Only an attempt
       * earns the notice — an answered question changes nothing and says nothing about it.
       */
      attempted: boolean;
      /** The whole sentence for the chat ("your app was not changed — …"). Plain text; may quote app output. */
      message: string;
      /** Whether asking again can help. */
      retryable: boolean;
      /** `held` only: the checks' own answer. */
      hold?: DraftHold;
      /** A schema statement was applied in this turn although its code did not land. */
      schemaChanged?: true;
      /**
       * …and the turn made NO file call at all, and ended on its own: the database changed and the
       * code was not touched. Not a failure — the sentence says what happened, without the
       * "not changed" frame, and no retry is offered (`schema-only` in the chat).
       */
      schemaOnly?: true;
      /**
       * The turn was CREATING the app: none existed before it, and none was saved. Carried to the
       * notice and the stored row so the next turn's history says what happened to a first build
       * ("no app was saved"), never that an app which does not exist "was NOT changed".
       */
      noApp?: true;
    };

// ------------------------------------------------------------------ what counts as an attempt

/**
 * What ONE user act tried to do to the app, counted WHERE IT IS TRIED and whatever became of it.
 * The builder keeps one for a direct turn and the chat hook one for the hub's; `attempted` is
 * computed from this record and from nothing else.
 */
export interface ActTried {
  /**
   * Changes to the app's file the act SENT: every `artifact_write` / `artifact_edit` call a model
   * made — applied, failed, cut by a limit, or never run; every tool-free reply that sent a change,
   * read or not; and, in subscription mode, every artifact the hub sent, fetched or not.
   */
  fileCalls: number;
  /** A schema statement was applied. */
  schemaChanged?: boolean;
  /**
   * The message was a classified change request (or was handed over as one) AND the model answered
   * it: an answer that changed nothing is a change that did not land. A turn the provider failed
   * answered nothing — its error line is its statement — so its caller leaves this unset.
   */
  changeRequested?: boolean;
  /**
   * A turn that could change the app ENDED BEFORE THE MODEL HAD FINISHED: its last reply was cut
   * by a limit, or the host ended the act at its allowance (slice 14, binding item 1). Whatever
   * the reply was sending is lost and its words may claim anything — a reply cut part-way through
   * an unframed page reads as a plain answer — so the turn says the app was not changed unless a
   * version landed. A notice under a cut plain answer is a true notice.
   */
  endedEarly?: boolean;
}

/** THE one place an attempt is decided (ruling 1 after slice 6's first verification). */
export function attemptedChange(tried: ActTried): boolean {
  return tried.fileCalls > 0 || tried.schemaChanged === true || tried.changeRequested === true || tried.endedEarly === true;
}

/** The activity label while a draft's start-up check runs — the chat log shows it (about 2.5 s for a failing candidate, 18 s at worst). */
export const CHECKING_UPDATE_ACTIVITY = 'checking that the new version starts…';

/**
 * What the turn harness tells the user it is doing (AC21) — the labels of a turn that works on a
 * large app through its map, and of a turn the host has moved to a fresh context. The chat log
 * shows these as they are (`SHOWN_ACTIVITIES`); every other activity label stays a signal only.
 */
export const READING_APP_ACTIVITY = 'reading the app…';
export const SEARCHING_APP_ACTIVITY = 'searching the app…';
export const FRESH_CONTEXT_ACTIVITY = 'continuing with a fresh context…';

/** The activity labels the chat log shows as copy while a turn runs. */
export const SHOWN_ACTIVITIES: readonly string[] = [CHECKING_UPDATE_ACTIVITY, READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY, FRESH_CONTEXT_ACTIVITY];

// ------------------------------------------------------------------ the sentences

/** What the app is called in a sentence: an app that existed was "not changed"; a turn that was creating one "saved no app". */
export const notChangedLead = (existing: boolean): string => (existing ? 'your app was not changed' : 'no app was saved');

/** The reason's words, where the reason alone says it. (`held`, `refused` and `failed` carry their own.) */
export const UNCHANGED_WORDS = {
  'no-change': 'no change was produced',
  'incomplete-reply': 'the reply was not a complete change',
  'cut-off': 'the reply was cut off by the output limit',
  stopped: 'the turn was stopped',
} as const satisfies Partial<Record<UnchangedReason, string>>;

/** Appended when a schema statement was applied in a turn whose code did not land. */
export const SCHEMA_MOVED_WORDS = 'the database changed, the code did not';

/** The whole sentence for a turn that changed the schema and made no file call: what happened, not a failure. */
export const SCHEMA_ONLY_SENTENCE = 'your app’s database was changed — its code was not touched';

const NOT_INSTALLED = /^not installed — /;

/**
 * `(line 12)`, `(line 12, column 3)` — a position the start-up check reported. It is counted in
 * the rehearsal frame's document, a few lines off the file's own, so it is said to NO ONE: not to
 * the model (a repair note carries the failing window under the file's numbers instead), and not
 * to the person — the browser proof showed "(line 15)" beside a statement on line 17 of the file
 * (slice 19, rule 6).
 */
export const REPORTED_POSITION = /[ \t]*\((?:line|col(?:umn)?)\b[^)\n]{0,40}\)/gi;

/** One line of plain text around a value the host did not author. */
function oneLine(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export interface UnchangedInput {
  reason: UnchangedReason;
  attempted: boolean;
  /** Whether the app existed before the turn. */
  existing: boolean;
  /** The reason in words, where it is not one of `UNCHANGED_WORDS` (a provider's or the file's own message, already scrubbed by its source). */
  detail?: string;
  hold?: DraftHold;
  retryable?: boolean;
  schemaChanged?: boolean;
  /** The schema was changed and the act made no file call at all (`BuildOutcome.schemaOnly`). */
  schemaOnly?: boolean;
}

/** Build the `unchanged` outcome and its one sentence. */
export function unchangedOutcome(input: UnchangedInput): Extract<BuildOutcome, { status: 'unchanged' }> {
  if (input.schemaOnly === true) {
    // The database changed; the code was not touched. Asking again would only run the same change twice.
    return { status: 'unchanged', reason: input.reason, attempted: input.attempted, message: SCHEMA_ONLY_SENTENCE, retryable: false, schemaChanged: true, schemaOnly: true };
  }
  const noApp = !input.existing;
  const words =
    input.hold !== undefined
      ? input.hold.message.replace(NOT_INSTALLED, '').replace(REPORTED_POSITION, '')
      : (input.detail ?? (input.reason in UNCHANGED_WORDS ? UNCHANGED_WORDS[input.reason as keyof typeof UNCHANGED_WORDS] : 'the turn did not finish'));
  const schema = input.schemaChanged === true ? ` — ${SCHEMA_MOVED_WORDS}` : '';
  return {
    status: 'unchanged',
    reason: input.reason,
    attempted: input.attempted,
    message: `${notChangedLead(input.existing)} — ${oneLine(words, 320)}${schema}`,
    // An app that is gone stays gone; every other reason may clear on a second ask.
    retryable: input.retryable ?? input.hold?.kind !== 'app-deleted',
    ...(input.hold !== undefined ? { hold: input.hold } : {}),
    ...(input.schemaChanged === true ? { schemaChanged: true as const } : {}),
    ...(noApp ? { noApp: true as const } : {}),
  };
}

// ------------------------------------------------------------------ the notice

/**
 * What the chat shows under a turn whose change did not land (`not-changed`), or landed although
 * the turn stopped early (`stopped-early`), or that changed the database and left the code alone
 * (`schema-only` — said so the reply's claim is exact, never offered a retry). Also the shape
 * persisted on the assistant row (`meta.update`), read back only through `metaToUpdateNotice`.
 */
export interface UpdateNotice {
  kind: 'not-changed' | 'stopped-early' | 'schema-only';
  /** `not-changed` only. */
  reason?: UnchangedReason;
  message: string;
  retryable: boolean;
  schemaChanged?: true;
  /**
   * `stopped-early` only (AC22): the act ran out of what one request may spend with its edits
   * kept, and the work can be CONTINUED — a new request in the same thread, not the same words
   * again (`retryable` is false beside it).
   */
  continuable?: true;
  /** `not-changed` only: the turn was creating the app and none was saved (`BuildOutcome.noApp`). */
  noApp?: true;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The notice an outcome earns, if any: an attempt that changed nothing, or a change kept from a turn that stopped early. */
export function noticeForOutcome(outcome: BuildOutcome | undefined): UpdateNotice | undefined {
  if (outcome === undefined) return undefined;
  if (outcome.status === 'changed') {
    if (outcome.stoppedEarly === undefined) return undefined;
    if (outcome.stoppedEarly === 'allowance') {
      // AC22: what the act made is kept and proven; the rest is one "continue" away.
      return {
        kind: 'stopped-early',
        message: `your app was updated to version ${outcome.version}, but the turn reached the limit of one request and stopped early after ${plural(outcome.edits, 'edit')} — continue to carry on`,
        retryable: false,
        continuable: true,
      };
    }
    const how = outcome.stoppedEarly === 'cut-off' ? 'the reply was cut off by the output limit' : 'the turn stopped early';
    return {
      kind: 'stopped-early',
      message: `your app was updated to version ${outcome.version}, but ${how} after ${plural(outcome.edits, 'edit')} — ask again to continue`,
      retryable: true,
    };
  }
  if (!outcome.attempted || outcome.reason === 'stopped') return undefined;
  if (outcome.schemaOnly === true) return { kind: 'schema-only', message: outcome.message, retryable: false };
  return {
    kind: 'not-changed',
    reason: outcome.reason,
    message: outcome.message,
    retryable: outcome.retryable,
    ...(outcome.schemaChanged === true ? { schemaChanged: true as const } : {}),
    ...(outcome.noApp === true ? { noApp: true as const } : {}),
  };
}

/** A stored notice's text is shown to a person and was written by whoever wrote the file: clamp it. */
const NOTICE_MAX_CHARS = 400;

/** Strict read of a persisted notice (`meta.update`) — junk in an imported row is no notice at all. */
export function metaToUpdateNotice(meta: unknown): UpdateNotice | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const stored = (meta as { update?: unknown }).update;
  if (typeof stored !== 'object' || stored === null) return undefined;
  const { kind, reason, message, retryable, schemaChanged, continuable, noApp } = stored as Record<string, unknown>;
  if (typeof message !== 'string') return undefined;
  const text = oneLine(message, NOTICE_MAX_CHARS);
  if (text === '') return undefined;
  if (kind === 'stopped-early') return { kind, message: text, retryable: retryable === true, ...(continuable === true ? { continuable: true as const } : {}) };
  // Nothing failed, so there is nothing to ask again for — whatever the row says.
  if (kind === 'schema-only') return { kind, message: text, retryable: false };
  if (kind !== 'not-changed') return undefined;
  if (typeof reason !== 'string' || !(UNCHANGED_REASONS as readonly string[]).includes(reason)) return undefined;
  return {
    kind,
    reason: reason as UnchangedReason,
    message: text,
    retryable: retryable === true,
    ...(schemaChanged === true ? { schemaChanged: true as const } : {}),
    ...(noApp === true ? { noApp: true as const } : {}),
  };
}

// ------------------------------------------------------------------ the next turn's history

/** The host's own words for each reason — the ONLY text about an outcome a later model call is given. */
const HISTORY_WORDS: Record<UnchangedReason, string> = {
  'no-change': 'no change to the app was produced.',
  'incomplete-reply': 'the reply was not a complete change, so nothing was installed.',
  'cut-off': 'the reply was cut off by the output limit, so nothing was installed.',
  held: 'the new version did not pass the host’s checks, so it was not installed.',
  refused: 'the request was not sent.',
  failed: 'the turn failed before a new version was saved.',
  stopped: 'the turn was stopped.',
};

/** The same, for a turn that was CREATING the app: there was no app to leave unchanged. */
const FIRST_BUILD_HISTORY_WORDS: Record<UnchangedReason, string> = {
  'no-change': 'the reply produced no app.',
  'incomplete-reply': 'the reply was not a complete app, so nothing was installed.',
  'cut-off': 'the reply was cut off by the output limit, so nothing was installed.',
  held: 'the app did not pass the host’s checks, so it was not installed.',
  refused: 'the request was not sent.',
  failed: 'the turn failed before the app was saved.',
  stopped: 'the turn was stopped.',
};

/**
 * What the next turn's history says after a stored reply whose change did not land — the reply
 * itself may claim it did. Built from the reason alone: the stored free text never reaches a model.
 * A first build that saved nothing is told as that (`noApp`): no app exists to be "NOT changed".
 */
export function historyNoteFor(notice: UpdateNotice): string {
  if (notice.kind === 'stopped-early') return '[Host note: the app WAS updated by this reply, but the turn stopped before it was finished.]';
  if (notice.kind === 'schema-only') return '[Host note: this reply changed the app’s database schema and did not change the app’s code — the code in the context is the code that runs.]';
  if (notice.noApp === true) {
    const built = FIRST_BUILD_HISTORY_WORDS[notice.reason ?? 'no-change'];
    const applied = notice.schemaChanged === true ? ' But the database schema designed for it was applied: it is registered, and there is no app code yet.' : '';
    return `[Host note: no app was saved by this reply — ${built}${applied}]`;
  }
  const words = HISTORY_WORDS[notice.reason ?? 'no-change'];
  const schema = notice.schemaChanged === true ? ' But the database schema was changed, the code was not: the code in the context is the code that runs.' : '';
  return `[Host note: the app was NOT changed by this reply — ${words}${schema}]`;
}
