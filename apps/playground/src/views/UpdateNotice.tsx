// UpdateNotice — what a chat turn did NOT do to the app (TASK-20261221-proven-updates AC5).
//
// A change asked for in chat ends in one of two states the user can trust. This is the second:
// "your app was not changed", with the reason by name and a retry — or, for a turn that stopped
// early after its change was kept, that it did — or, for a turn that changed the database and made
// no change to the code, exactly that (`schema-only`: nothing failed, so no retry is offered). It
// is NOT an error line: nothing broke, the app's code on screen and in the file is what the line
// says it is, and where asking again can help, that is the one useful act. A change kept from an
// act that ran out of what one request may spend offers to CONTINUE instead (AC22): a new request
// in the same thread, never the same words again.
//
// Beside it, the one line that says what a running turn is doing (`TurnActivity`, AC21).
//
// The sentence is PLAIN TEXT, always a React text node: a held version's reason quotes what the
// app's own code reported at start-up, and a stored notice was written by whoever wrote the file.

import type { ReactElement } from 'react';

import { CHECKING_UPDATE_ACTIVITY, SHOWN_ACTIVITIES, type UpdateNotice as UpdateNoticeState } from '../agent/turnOutcome.js';
import { Button } from '../ui/Button.js';

export interface UpdateNoticeProps {
  notice: UpdateNoticeState;
  /** Ask again, in the same words. Absent ⇒ a surface with no send path: the notice offers no act. */
  onRetry?: (() => void) | undefined;
  /** Carry on with the change a stopped-early turn left unfinished. Absent ⇒ no send path: no act is offered. */
  onContinue?: (() => void) | undefined;
  /** A turn is in flight on this thread: the retry (or the continue) waits for it. */
  busy?: boolean;
}

export function UpdateNotice({ notice, onRetry, onContinue, busy = false }: UpdateNoticeProps): ReactElement {
  return (
    <div className="hint" role="status" data-testid="update-notice" data-kind={notice.kind}>
      <span>{notice.message}</span>
      {notice.retryable && onRetry !== undefined ? (
        <>
          {' '}
          <Button onClick={onRetry} disabled={busy}>
            try again
          </Button>
        </>
      ) : null}
      {notice.continuable === true && onContinue !== undefined ? (
        <>
          {' '}
          <Button onClick={onContinue} disabled={busy}>
            continue
          </Button>
        </>
      ) : null}
    </div>
  );
}

/**
 * The line shown while a new version's start-up check runs (about half a second for a version
 * that starts, a few for one that does not): the turn has answered and is not stuck — the host
 * is proving the change before it replaces the running app.
 */
export function UpdateChecking({ activity, busy }: { activity: string | undefined; busy: boolean }): ReactElement | null {
  if (!busy || activity !== CHECKING_UPDATE_ACTIVITY) return null;
  return (
    <span className="hint" role="status" data-testid="update-checking">
      {CHECKING_UPDATE_ACTIVITY}
    </span>
  );
}

/**
 * What the turn harness is doing, said as it is (AC21): "reading the app…", "searching the app…",
 * "continuing with a fresh context…" — the labels of a turn that works through a large app's map,
 * or that the host has moved to a fresh context. Plain text, only while the turn runs. Every other
 * activity label stays a signal (the status line speaks for it); the start-up check has its own
 * line above.
 */
export function TurnActivity({ activity, busy }: { activity: string | undefined; busy: boolean }): ReactElement | null {
  if (!busy || activity === undefined || activity === CHECKING_UPDATE_ACTIVITY || !SHOWN_ACTIVITIES.includes(activity)) return null;
  return (
    <span className="hint" role="status" data-testid="turn-activity">
      {activity}
    </span>
  );
}
