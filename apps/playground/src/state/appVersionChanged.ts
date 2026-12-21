// state/appVersionChanged.ts — THE one fan-out when an app's version changes under the user
// (TASK-20261010-cross-app-access AC14/AC21, D18; TASK-20261009 E8, ADR-0074 §6; ADR-0075 §9).
//
// Two things trusted the app's old code: the schedules that recorded its version at enable, and
// the access the user allowed it as a reader. Both pause on E8's one rule — a `shared` or `agent`
// update pauses, the user's `own` edit and a `starter` update do not — and both used to be one
// call each at every place an app is replaced. Two separate calls drift one call site at a time
// (a new update path that remembers the schedules and forgets the access is a grant the user
// never re-read), so every such place calls THIS, and nothing else calls either pause function:
// `share/installShared.ts applySharedUpdate`, both call expressions in `apps/host/src/handin.ts`,
// and `schedule/acts.ts noteAppVersion` (a source scan in accessDrift.test.ts pins it).
//
// At the db altitude, synchronous, holding the db the caller wrote to — the hand-in runs in the
// kit at boot, before or without an engine.
//
// A third thing trusted the old code (TASK-20261010-host-broker PR-4, D-PR4-8): a schedule the
// user let make its changes to this app's data on its own. That consent was given for the code as
// it was, so it goes on EVERY source — the user's own edit and a starter update too, which pause
// nothing — and FIRST, before the pause and whatever it returns early for: the pause then reads
// the disarmed task fresh. The outcome is unchanged (the disarm is the file's state, its trace
// the row's to show), and the disarm is never thrown at the update (a refused row is warned; the
// access pause after it still runs).
//
// So the places a NEW VERSION is written under the user call this too (Gate 5, A2) — with `own`
// or `starter`, which pause nothing and suspend nothing, so only the disarm runs: the builder's
// artifact write on an existing app (`agent/artifactSink.ts`), the versions panel's revert and
// reset to factory (`run/VersionsPanel.tsx`), and the starter update (`starter/starterUpdate.ts`).
// A source scan in accessDrift.test.ts pins every `saveAppVersion(`, `revertApp(` and
// `resetToFactory(` call site to reach this fan-out.
//
// And because every writer reaches it, it is also how the UI learns an app's code changed under it
// (TASK-20261221-proven-updates AC6): a per-app COUNTER with the change's source. A bump says
// "re-read this app's file", never "here is the new code" — one source of truth (ADR-0059 rule 2),
// and no second store a new writer could forget to call. The run view follows it: an `own` change
// from any thread swaps the open frame when the app is idle; every other source is offered
// (ADR-0045). Plain listeners, no React here — this module runs at the db altitude.

import type { UserDb } from '@snugprotocol/db';

import { suspendAccessForAppVersion, type ReaderVersionSource } from '../access/appDrift.js';
import { disarmSchedulesForAppVersion, pauseSchedulesForAppVersion } from '../schedule/appDrift.js';

/** Who changed the app: the user (`own`), a shared bundle, the agent's hand-in, or a starter update. */
export type AppChangeSource = ReaderVersionSource;

export interface AppVersionChangeOutcome {
  /** Enabled schedules paused `app-updated`. */
  schedulesPaused: number;
  /** Live access the app held as a reader, paused `reader-updated`. */
  accessSuspended: number;
}

/** One app's newest version change as the fan-out saw it: a counter to re-read on, and who made it. */
export interface AppVersionRevision {
  /** Strictly increases on every change of this app's version (one sequence across all apps). */
  readonly revision: number;
  readonly source: AppChangeSource;
}

let lastRevision = 0;
let revisions: ReadonlyMap<string, AppVersionRevision> = new Map();
const revisionListeners = new Set<() => void>();

/** `appId`'s newest change since this page loaded; `undefined` when none. Identical between changes. */
export function appVersionRevision(appId: string): AppVersionRevision | undefined {
  return revisions.get(appId);
}

/** Hear every app's version change (a `useSyncExternalStore` subscribe). */
export function subscribeAppVersionRevisions(listener: () => void): () => void {
  revisionListeners.add(listener);
  return () => {
    revisionListeners.delete(listener);
  };
}

function bumpAppVersionRevision(appId: string, source: AppChangeSource): void {
  lastRevision += 1;
  revisions = new Map(revisions).set(appId, { revision: lastRevision, source });
  for (const listener of [...revisionListeners]) listener();
}

/** `appId` is now at `version` because of `source`: pause what trusted the old code, then tell the readers. */
export function onAppVersionChanged(db: UserDb, appId: string, version: number, source: AppChangeSource, nowIso: string): AppVersionChangeOutcome {
  try {
    disarmSchedulesForAppVersion(db, appId, version, nowIso);
    // The schedules' rule predates the starter source; a starter update pauses nothing there either.
    const schedulesPaused = source === 'starter' ? 0 : pauseSchedulesForAppVersion(db, appId, version, source, nowIso);
    const accessSuspended = suspendAccessForAppVersion(db, appId, version, source, nowIso);
    return { schedulesPaused, accessSuspended };
  } finally {
    // The version is in the file whatever the pauses did: a reader must re-read it either way.
    bumpAppVersionRevision(appId, source);
  }
}
