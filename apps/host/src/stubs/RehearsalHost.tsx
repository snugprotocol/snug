// The kit's `run/RehearsalHost.tsx` (TASK-20261221-proven-updates, slice 5): the hidden frame an
// update is rehearsed in. The kit page carries no rehearsal (see `stubs/rehearse.ts` for why and
// for what a commit does instead), so this renders nothing. `kitDeadLanes.test.ts` pins the swap.

export const REHEARSAL_HOST_TEST_ID = 'rehearsal-host';

export function RehearsalHost(): null {
  return null;
}
