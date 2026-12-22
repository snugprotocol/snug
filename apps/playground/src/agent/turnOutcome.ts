// turnOutcome.ts — what a chat turn did to the app, as a value (TASK-20261221-proven-updates AC5).
//
// Every change request ends in one of two states the user can trust: the change is live, or it
// is not and the chat says why, by name. This module is that statement's vocabulary — the
// outcome a builder turn returns, the stop reason beside it, the notice the chat shows for it,
// what is persisted of it, and what the next turn's history says about it. It imports nothing
// but types, so the builder, the hook, the context assembler and the chat log all read ONE set
// of names (and the host kit pays for it once).
//
// Two rules the names carry:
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
 *   refused           the turn was not sent at all (the app's code cannot ride whole — AC8)
 *   failed            the provider failed, or the file refused the save
 *   stopped           the user stopped the turn
 */
export type UnchangedReason = (typeof UNCHANGED_REASONS)[number];

/**
 * How the turn's LAST model call ended — the adapter's stop reason, widened by what only the
 * builder knows. `end` is the one natural stop: the only one after which a tool-free reply's
 * change is installed.
 */
export type BuildStopReason = 'end' | 'max_tokens' | 'context_window' | 'aborted' | 'error' | 'not-run';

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
      /** The turn ended before it was finished — the provider failed, or the output limit cut it — and what it had made was kept. */
      stoppedEarly?: 'failed' | 'cut-off';
    }
  | {
      status: 'unchanged';
      reason: UnchangedReason;
      /**
       * The turn TRIED to change the app: it wrote or edited, sent a change that could not be
       * read, changed the database, or was a classified change request. Only an attempt earns
       * the notice — an answered question changes nothing and says nothing about it.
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
    };

/** The activity label while a draft's start-up check runs — the chat log shows it (about 2.5 s for a failing candidate, 18 s at worst). */
export const CHECKING_UPDATE_ACTIVITY = 'checking that the new version starts…';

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

const NOT_INSTALLED = /^not installed — /;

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
}

/** Build the `unchanged` outcome and its one sentence. */
export function unchangedOutcome(input: UnchangedInput): Extract<BuildOutcome, { status: 'unchanged' }> {
  const words =
    input.hold !== undefined
      ? input.hold.message.replace(NOT_INSTALLED, '')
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
  };
}

// ------------------------------------------------------------------ the notice

/**
 * What the chat shows under a turn whose change did not land (`not-changed`), or landed although
 * the turn stopped early (`stopped-early`). Also the shape persisted on the assistant row
 * (`meta.update`), read back only through `metaToUpdateNotice`.
 */
export interface UpdateNotice {
  kind: 'not-changed' | 'stopped-early';
  /** `not-changed` only. */
  reason?: UnchangedReason;
  message: string;
  retryable: boolean;
  schemaChanged?: true;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The notice an outcome earns, if any: an attempt that changed nothing, or a change kept from a turn that stopped early. */
export function noticeForOutcome(outcome: BuildOutcome | undefined): UpdateNotice | undefined {
  if (outcome === undefined) return undefined;
  if (outcome.status === 'changed') {
    if (outcome.stoppedEarly === undefined) return undefined;
    const how = outcome.stoppedEarly === 'cut-off' ? 'the reply was cut off by the output limit' : 'the turn stopped early';
    return {
      kind: 'stopped-early',
      message: `your app was updated to version ${outcome.version}, but ${how} after ${plural(outcome.edits, 'edit')} — ask again to continue`,
      retryable: true,
    };
  }
  if (!outcome.attempted || outcome.reason === 'stopped') return undefined;
  return {
    kind: 'not-changed',
    reason: outcome.reason,
    message: outcome.message,
    retryable: outcome.retryable,
    ...(outcome.schemaChanged === true ? { schemaChanged: true as const } : {}),
  };
}

/** A stored notice's text is shown to a person and was written by whoever wrote the file: clamp it. */
const NOTICE_MAX_CHARS = 400;

/** Strict read of a persisted notice (`meta.update`) — junk in an imported row is no notice at all. */
export function metaToUpdateNotice(meta: unknown): UpdateNotice | undefined {
  if (typeof meta !== 'object' || meta === null) return undefined;
  const stored = (meta as { update?: unknown }).update;
  if (typeof stored !== 'object' || stored === null) return undefined;
  const { kind, reason, message, retryable, schemaChanged } = stored as Record<string, unknown>;
  if (typeof message !== 'string') return undefined;
  const text = oneLine(message, NOTICE_MAX_CHARS);
  if (text === '') return undefined;
  if (kind === 'stopped-early') return { kind, message: text, retryable: retryable === true };
  if (kind !== 'not-changed') return undefined;
  if (typeof reason !== 'string' || !(UNCHANGED_REASONS as readonly string[]).includes(reason)) return undefined;
  return {
    kind,
    reason: reason as UnchangedReason,
    message: text,
    retryable: retryable === true,
    ...(schemaChanged === true ? { schemaChanged: true as const } : {}),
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

/**
 * What the next turn's history says after a stored reply whose change did not land — the reply
 * itself may claim it did. Built from the reason alone: the stored free text never reaches a model.
 */
export function historyNoteFor(notice: UpdateNotice): string {
  if (notice.kind === 'stopped-early') return '[Host note: the app WAS updated by this reply, but the turn stopped before it was finished.]';
  const words = HISTORY_WORDS[notice.reason ?? 'no-change'];
  const schema = notice.schemaChanged === true ? ' But the database schema was changed, the code was not: the code in the context is the code that runs.' : '';
  return `[Host note: the app was NOT changed by this reply — ${words}${schema}]`;
}
