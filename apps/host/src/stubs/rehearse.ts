// The kit's `run/rehearse.ts` (TASK-20261221-proven-updates, slice 5): the start-up check an
// update passes before it replaces the running app — a hidden `SnugAppFrame`, the runner's boot
// reporter and judge, and a throwaway copy of the app's data. The kit page does not carry it: the
// page sits at its size ceiling (`KIT_SIZE_CEILING_BYTES`, never raised), and the rehearsal is a
// quality signal, not a guard — the frame's isolation and policy are untouched by its absence.
//
// So this is NOT a dead lane that fails loudly; it is the check's own "could not run" answer. In
// the kit a chat's change to an app still goes through the turn draft and its ONE commit (the
// static checks included), and the commit is `unverified` — exactly what every update was before
// this task. `apps/host/vite.config.ts` resolves the real module here; `kitDeadLanes.test.ts`
// pins the swap, the names and this answer. The playground and the desktop keep the real module.

import type { UpdateVerdict, VerifyUpdateInput } from '@playground/agent/artifactSink.js';
import type { RehearsalMount } from '@playground/run/rehearse.js';
import type { Store } from '@playground/state/store.js';

export const REHEARSAL_TIMING = { announceGraceMs: 0, loadGraceMs: 0, timeoutMs: 0, unmountWaitMs: 0 } as const;
export const MAX_REASONS = 5;
export const MAX_REASON_CHARS = 200;

/** Never holds a mount: the kit page renders no rehearsal frame. */
export const rehearsalMountStore: Store<RehearsalMount | undefined> = {
  get: () => undefined,
  set: () => undefined,
  subscribe: () => () => undefined,
};

export function registerRehearsalHost(): () => void {
  return () => undefined;
}

export function defangReasons(): string[] {
  return [];
}

export function fenceStartupReport(): string {
  return '';
}

/** The check could not run here — which means commit, unverified. Nothing is exported, nothing mounts. */
export function rehearseUpdate(_input: VerifyUpdateInput): Promise<UpdateVerdict> {
  return Promise.resolve({ verdict: 'unverified', cause: 'not-run', warnings: [] });
}
