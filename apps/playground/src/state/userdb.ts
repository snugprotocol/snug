// userdb.ts — the page-wide user database (ADR-0007): opened once, shared by every
// view, injected into the runner as the db driver. Corruption NEVER fails open (F6):
// the UI surfaces 'corrupt' and recovery is an explicit user action (recoverFresh, or
// restore-from-origin once sync ships). Tests inject a memory-backed instance.

import {
  createMemoryBackend,
  openUserDb,
  type ConnectionAdmissionGate,
  type ContainerSecrets,
  type OpenUserDbResult,
  type UserDb,
} from '@snugprotocol/db';
import { admitConnectionRequirement, type AdmissionChannel } from '@snugprotocol/auth';
import { USERDB_FILE } from '@snugprotocol/protocol';
import { getPlatform, secretsUsable } from '../platform/platform.js';
import { sqlJsEngineOptions } from '../run/sqlJsEngine.js';
import { armDoorbell } from '../access/doorbell.js';
import { resetAccessSession } from '../access/grants.js';
import { abortAllRefreshes, unlatchRefreshSwap } from '../access/refreshRuns.js';
import { resetThreadSessions } from '../agent/threadSessions.js';
import { initScheduler } from '../schedule/scheduler.js';
import { chatgptPlanReadyBounded } from './chatgptPlan.js';

/** Arm the access doorbell on an opened file — best-effort: a failure is warned, never thrown into the open's chain. */
function armDoorbellQuietly(db: UserDb): void {
  try {
    armDoorbell(db);
  } catch (err) {
    console.warn('access between apps: the doorbell could not arm on this file', err);
  }
}
import { resetSidecarIdentitySession } from './sidecarIdentity.js';
import { createStore, useStore } from './store.js';

/**
 * THE COMPOSITION ROOT for connection admission (review MAJOR-2).
 *
 * `packages/db` owns the rule that nothing persists unadmitted, but it cannot reach the
 * well-known-provider registry: `@snugprotocol/auth` already depends on
 * `@snugprotocol/db`, so a direct call would close an import cycle. This app depends on
 * BOTH, which makes it the one place the full gate can be assembled — packages/db's
 * built-in default enforces the registry-free half (AC5's userLayer channel rule) until
 * this wiring runs, so the seam is a strengthening, never an on/off switch.
 *
 * The `channel` reaching admission is the row's PERSISTED provenance, handed over by the
 * accessor itself, so the channel a requirement is judged on and the channel recorded
 * beside it are the same value by construction.
 */
const admissionGate: ConnectionAdmissionGate = (requirement, context) =>
  admitConnectionRequirement(requirement, { channel: context.channel as AdmissionChannel });

export type UserDbStatus =
  | { state: 'opening' }
  | { state: 'ready' }
  | { state: 'corrupt'; quarantinedFile: string; message: string }
  | { state: 'unsupported'; foundVersion: number; message: string }
  /**
   * The file is protected and no secret has opened it yet (ADR-0043). Unlike every
   * other non-ready state this one is meant to be RESOLVED rather than recovered from:
   * the file is healthy, nothing was quarantined, and `unlockUserDb` is the way out.
   */
  | { state: 'locked'; message: string }
  /**
   * `openUserDb` REJECTED (TASK-20260812 P3 item 7) — the desktop file backend's
   * `load` throws for magic-less/torn bytes, deliberately distinct from the
   * quarantining status:'corrupt' path. The file on disk was NOT touched; the UI
   * must say so plainly and offer a retry, never open a silent fresh DB.
   */
  | { state: 'load-failed'; message: string; path?: string };

export const userDbStatusStore = createStore<UserDbStatus>({ state: 'opening' });

let resolveReady: ((db: UserDb) => void) | undefined;
let readyPromise: Promise<UserDb> | undefined;
let opened = false;
let corruptResult: Extract<OpenUserDbResult, { status: 'corrupt' }> | undefined;

function ensureReadyPromise(): Promise<UserDb> {
  readyPromise ??= new Promise<UserDb>((resolve) => {
    resolveReady = resolve;
  });
  return readyPromise;
}

function attemptOpen(secrets?: ContainerSecrets): void {
  // Desktop installs its file backend through the platform seam (Decision 7); web
  // passes nothing and keeps the package's OPFS detection byte-for-byte (AC10).
  const backend = getPlatform().userdbBackend;
  void openUserDb({
    // The engine source — the bundler locator, plus the host kit's bytes when the platform
    // carries them (TASK-20260905-host-kit P4; this boot is the first initSqlJs caller).
    ...sqlJsEngineOptions(),
    admissionGate,
    ...(backend !== undefined ? { backend } : {}),
    ...(secrets !== undefined ? { secrets } : {}),
  })
    .then((result) => {
      if (result.status === 'ok') {
        // The access doorbell hears THIS file's write signal (TASK-20261010-host-broker PR-3,
        // D-PR3-20 b): armed once per open file — the facade keeps the subscription across an
        // import's inner swap, so only a new file needs a new arm. BEST-EFFORT: a doorbell that
        // cannot arm (a partial db in a suite, a driver without the seat) never turns a
        // successful open into `load-failed` — the file is open; the hints are a courtesy.
        armDoorbellQuietly(result.userDb);
        userDbStatusStore.set({ state: 'ready' });
        resolveReady?.(result.userDb);
      } else if (result.status === 'corrupt') {
        corruptResult = result;
        userDbStatusStore.set({ state: 'corrupt', quarantinedFile: result.quarantinedFile, message: result.message });
      } else if (result.status === 'unsupported') {
        userDbStatusStore.set({ state: 'unsupported', foundVersion: result.foundVersion, message: result.message });
      } else {
        userDbStatusStore.set({ state: 'locked', message: result.message });
      }
    })
    .catch((err: unknown) => {
      // A REJECTION (not a typed result): the file backend refused torn/magic-less
      // bytes. Fail loud and honest — the file was not overwritten, and only an
      // explicit retry attempts the open again.
      const message = err instanceof Error ? err.message : String(err);
      const path = /stored file "([^"]+)"/.exec(message)?.[1];
      userDbStatusStore.set({ state: 'load-failed', message, ...(path !== undefined ? { path } : {}) });
    });
}

/** Kick off the one-time open. Safe to call repeatedly; only the first call opens. */
export function bootUserDb(): Promise<UserDb> {
  const ready = ensureReadyPromise();
  if (opened) return ready;
  opened = true;
  attemptOpen();
  return ready;
}

/**
 * Explicit user action from the load-failed screen ("try again"): re-attempt the SAME
 * open — same backend, same guards. The pending `getUserDb()` promise is preserved so
 * every waiter resolves the moment an attempt finally succeeds.
 */
export function retryUserDbBoot(): void {
  if (userDbStatusStore.get().state !== 'load-failed') return;
  userDbStatusStore.set({ state: 'opening' });
  attemptOpen();
}

/**
 * Hand a secret to a locked file and re-run the SAME open (AC28, review B7).
 *
 * This exists because there was otherwise no door. `retryUserDbBoot` only fires on
 * 'load-failed', and `bootUserDb` latches after its first call — so an unlock screen
 * would have had nowhere to send the passphrase, and the four boot callers awaiting
 * `getUserDb()` would have hung forever behind a screen that could not release them.
 *
 * The pending ready-promise is deliberately PRESERVED across the attempt, so those
 * waiters resolve the moment an attempt succeeds rather than being abandoned.
 *
 * Resolves `true` when the file opened, `false` when the secret did not fit. A wrong
 * secret is not an error to throw about — it is the expected outcome of a typo, and
 * the user simply tries again. There is deliberately NO attempt limit: an attacker
 * holding the file can guess offline as fast as they like, so a lockout would punish
 * only the honest owner who has no reset link and no support desk.
 */
export async function unlockUserDb(secrets: ContainerSecrets): Promise<boolean> {
  const before = userDbStatusStore.get();
  if (before.state !== 'locked') return before.state === 'ready';
  ensureReadyPromise();

  // DELIBERATELY NOT via `{ state: 'opening' }`. App.tsx renders the unlock screen for
  // exactly one status, so dipping through another one UNMOUNTS it mid-attempt and
  // destroys the local state the screen is about to set — a wrong passphrase cleared
  // the box and said nothing at all (found by the owner running the real app; the
  // component test could not see it, because it mounts the screen directly).
  //
  // The screen owns its own busy state, so a transient global status buys nothing here.
  // The status changes only when the ATTEMPT changes it: to 'ready' on success, or
  // right back to 'locked' on a wrong secret.
  return new Promise<boolean>((resolve) => {
    const stop = userDbStatusStore.subscribe(() => {
      stop();
      resolve(userDbStatusStore.get().state === 'ready');
    });
    attemptOpen(secrets);
  });
}

/**
 * Resolves once the boot open has an answer, whatever it is. `getUserDb()` resolves only for
 * a good one, so a caller that must act on a failed open too cannot wait on it.
 */
export async function userDbLeftOpening(): Promise<void> {
  void bootUserDb();
  if (userDbStatusStore.get().state !== 'opening') return;
  await new Promise<void>((resolve) => {
    const stop = userDbStatusStore.subscribe(() => {
      if (userDbStatusStore.get().state === 'opening') return;
      stop();
      resolve();
    });
  });
}

/**
 * Is the database in a state a BACKUP is the way out of?
 *
 * `importUserFile` starts by awaiting `getUserDb()`, and that promise deliberately
 * never resolves while the status is corrupt/unsupported/load-failed (F6: corruption
 * never fails open). That is correct for ordinary imports — and catastrophic at the
 * one moment a user needs a backup most, because a `.snug` double-click after a torn
 * file would park forever with no UI at all. `restoreUserDbFromBytes` is the way out.
 */
export function userDbNeedsRestore(): boolean {
  const state = userDbStatusStore.get().state;
  // 'locked' is deliberately ABSENT (AC28). This predicate drives "your file is
  // unreadable — restore a backup", and offering that to someone who mistyped a
  // passphrase would coach them into overwriting perfectly good data with an older
  // copy. A locked file is healthy; the unlock screen owns it.
  //
  // 'unsupported' is absent for the same reason (TASK-20261231-hardening AC 10): a file
  // written by a newer Snug is HEALTHY, so "nothing to lose" would be false, and the db
  // package's own message for it is "do not overwrite the file". `userDbReplaceRefusal`
  // says so instead.
  return state === 'corrupt' || state === 'load-failed';
}

/**
 * WHY A PICKED FILE MAY NOT REPLACE THE DATABASE RIGHT NOW — one sentence for the user, or
 * `undefined` when it may (TASK-20261231-hardening AC 10). The one table for every route
 * that replaces the file with a picked one: the open-file seam, Settings' import, and
 * `restoreUserDbFromBytes` itself, so a limit holds even for a caller that skipped the ask.
 *
 *   - `locked`: healthy and waiting for its secret; a backup is not the answer to a
 *     mistyped passphrase.
 *   - `unsupported`: healthy, from a newer Snug; overwriting it would destroy good data.
 *   - `corrupt` / `load-failed` are the RESTORE states, and a restore writes the picked
 *     bytes raw — none of `importUserFile`'s reconciliation, none of its secret stripping.
 *     So it is refused where there is nothing to write to (web/OPFS: no direct-write seam),
 *     and where no credential can be used (C1: the host kit — a file's `snug_secrets` would
 *     go live in a store nothing reads). Both name the way in that works there: for
 *     `corrupt`, start fresh and then import, which reconciles and strips; for
 *     `load-failed`, which offers no fresh start, put the file back and try again.
 */
export function userDbReplaceRefusal(): string | undefined {
  const state = userDbStatusStore.get().state;
  if (state === 'locked') return 'unlock this Snug file first, then open the one you want to import';
  if (state === 'unsupported') {
    return 'your Snug data was written by a newer version of Snug, so this copy will not replace it — update Snug to open it';
  }
  if (state !== 'corrupt' && state !== 'load-failed') return undefined;
  const wayIn =
    state === 'corrupt'
      ? 'choose “start fresh” first, then import this file'
      : 'put your Snug file back in place and try again';
  if (getPlatform().userdbBackend === undefined) {
    return `this copy of Snug cannot restore a backup while your data is unreadable — ${wayIn}`;
  }
  if (!secretsUsable()) {
    return `this host cannot restore a backup while your data is unreadable, because a backup is restored whole and no saved key or token can be used here — ${wayIn}`;
  }
  return undefined;
}

/**
 * RESTORE FROM A BACKUP WHEN THE DATABASE WILL NOT OPEN (whole-surface review
 * finding 5) — the grandma-with-a-torn-file-and-a-backup path.
 *
 * The ordinary import route is unavailable here by construction (see
 * `userDbNeedsRestore`), so this writes the backup bytes straight to the persistence
 * backend and re-runs the SAME boot open over them, with every magic/version/quarantine
 * guard. THE BACKUP IS TRIED IN MEMORY FIRST (`backupProblem`): one that is damaged, or from a
 * newer Snug, is refused with nothing written. Written first, a too-new one would leave the
 * database `unsupported`, which no later pick may replace — a rescue that locks the user out.
 * LIMIT: a passphrase-protected backup cannot be read without its secret, so the trial answers
 * `locked` and it is written unproven; a protected AND too-new one still ends in that state
 * (queued in docs/next-steps/security.md, 2026-12-31). What it does NOT apply is the import's reconciliation and secret
 * stripping — the bytes are the user's own backup, adopted whole — which is why
 * `userDbReplaceRefusal` is checked HERE, in the writer, and not only by the callers.
 *
 * Throws (rather than silently doing nothing) when the db is healthy — a healthy db
 * must import through `importUserFile`, which arms the F15 endpoint re-confirmation.
 */
export async function restoreUserDbFromBytes(bytes: Uint8Array): Promise<void> {
  assertRestorable();
  const problem = await backupProblem(bytes);
  if (problem !== undefined) throw new Error(`your data still could not be opened: ${problem}`);
  assertRestorable(); // the trial took a moment; a retry may have landed
  // `userDbReplaceRefusal` already refused a platform with no backend; this is the type's proof.
  const backend = getPlatform().userdbBackend;
  if (backend === undefined) throw new Error('restoreUserDbFromBytes: no backend to write to');
  // Overwrite the stored file, then re-run the real open over the new bytes. The
  // sidecar identity harvest is scoped to one user-file identity (TASK-20260820).
  resetSidecarIdentitySession();
  resetThreadSessions(); // ADR-0062 swap seam: the sessions mirror the file being replaced
  resetAccessSession(); // the same seam for access between apps (TASK-20261010-cross-app-access AC14)
  abortAllRefreshes('reset'); // a fetch in flight writes nothing into the file that replaces this one (TASK-20261010-host-broker PR-5, S6)
  await backend.save(USERDB_FILE, bytes);
  corruptResult = undefined;
  userDbStatusStore.set({ state: 'opening' });
  await new Promise<void>((resolve, reject) => {
    const stop = userDbStatusStore.subscribe(() => {
      const status = userDbStatusStore.get();
      if (status.state === 'opening') return;
      stop();
      // A protected backup lands on the unlock screen: restored, and waiting for its secret.
      if (status.state === 'ready' || status.state === 'locked') resolve();
      else reject(new Error(`the restored file still could not be opened (${status.state})`));
    });
    attemptOpen();
  });
  // The restored file gets its own scheduler (TASK-20261009 E1, ADR-0074 §5): the reset above
  // dropped the engine of the file being replaced; this is the re-init, after the open succeeded —
  // and after the ChatGPT-plan keeper's first read, as every chain that starts the scheduler is
  // (TASK-20261023 L4-6: a catch-up gating on `'unknown'` would refuse a valid session) — bounded, so a
  // read that never answers cannot leave the restored file without a scheduler (G5-C1).
  await chatgptPlanReadyBounded();
  void initScheduler();
}

function assertRestorable(): void {
  const refusal = userDbReplaceRefusal();
  if (refusal !== undefined) throw new Error(refusal);
  if (!userDbNeedsRestore()) {
    throw new Error('your Snug data is not in a failed state, so nothing was restored — pick the file again to import it');
  }
}

/** Why a backup cannot be restored, from the same open over a throwaway copy in memory; `undefined` when it can. */
async function backupProblem(bytes: Uint8Array): Promise<string | undefined> {
  const scratch = createMemoryBackend();
  await scratch.save(USERDB_FILE, bytes);
  const result = await openUserDb({ ...sqlJsEngineOptions(), admissionGate, backend: scratch });
  if (result.status === 'ok') await result.userDb.close();
  if (result.status === 'unsupported') return 'this backup was written by a newer version of Snug — update Snug to open it, or pick an older backup';
  return result.status === 'corrupt' ? 'this backup is damaged — pick another one' : undefined;
}

/** Resolves when the user DB is usable. Never resolves while status is corrupt/unsupported. */
export function getUserDb(): Promise<UserDb> {
  return bootUserDb();
}

/** Explicit recovery decision (F6): start fresh; the quarantined copy stays on disk. */
export async function recoverFresh(): Promise<UserDb> {
  if (corruptResult === undefined) throw new Error('recoverFresh: user DB is not in the corrupt state');
  resetThreadSessions(); // ADR-0062 swap seam
  resetAccessSession(); // TASK-20261010-cross-app-access AC14: session access mirrors the file being replaced
  abortAllRefreshes('reset'); // TASK-20261010-host-broker PR-5 (S6): a fetch in flight writes nothing into the fresh file
  const fresh = await corruptResult.openFresh();
  corruptResult = undefined;
  armDoorbellQuietly(fresh); // a fresh file is a new facade: the doorbell follows it (D-PR3-20 b)
  userDbStatusStore.set({ state: 'ready' });
  resolveReady?.(fresh);
  return fresh;
}

export function useUserDbStatus(): UserDbStatus {
  return useStore(userDbStatusStore);
}

/** Test seam: install a pre-opened (memory-backed) instance and mark ready. */
export function setUserDbForTests(db: UserDb): void {
  opened = true;
  corruptResult = undefined;
  ensureReadyPromise();
  userDbStatusStore.set({ state: 'ready' });
  resolveReady?.(db);
}

/** Test seam: reset module state between tests. */
export function resetUserDbForTests(): void {
  resetSidecarIdentitySession();
  resetThreadSessions();
  resetAccessSession();
  abortAllRefreshes('reset');
  unlatchRefreshSwap(); // a swap a suite began and never finished holds no later suite's fetches (Gate-5 fold SB-3)
  opened = false;
  corruptResult = undefined;
  readyPromise = undefined;
  resolveReady = undefined;
  userDbStatusStore.set({ state: 'opening' });
}
