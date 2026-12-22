// UpdateNotice — what a chat turn did NOT do to the app (TASK-20261221-proven-updates AC5).
//
// A change asked for in chat ends in one of two states the user can trust. This is the second:
// "your app was not changed", with the reason by name and a retry — or, for a turn that stopped
// early after its change was kept, that it did — or, for a turn that changed the database and made
// no change to the code, exactly that (`schema-only`: nothing failed, so no retry is offered). It
// is NOT an error line: nothing broke, the app's code on screen and in the file is what the line
// says it is, and where asking again can help, that is the one useful act.
//
// The sentence is PLAIN TEXT, always a React text node: a held version's reason quotes what the
// app's own code reported at start-up, and a stored notice was written by whoever wrote the file.

import type { ReactElement } from 'react';

import { CHECKING_UPDATE_ACTIVITY, type UpdateNotice as UpdateNoticeState } from '../agent/turnOutcome.js';
import { Button } from '../ui/Button.js';

export interface UpdateNoticeProps {
  notice: UpdateNoticeState;
  /** Ask again, in the same words. Absent ⇒ a surface with no send path: the notice offers no act. */
  onRetry?: (() => void) | undefined;
  /** A turn is in flight on this thread: the retry waits for it. */
  busy?: boolean;
}

export function UpdateNotice({ notice, onRetry, busy = false }: UpdateNoticeProps): ReactElement {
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
