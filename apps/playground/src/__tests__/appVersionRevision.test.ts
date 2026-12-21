// appVersionRevision.test.ts — TASK-20261221-proven-updates S4 (AC6): the ONE fan-out that every
// writer already calls when an app's version changes (`state/appVersionChanged.ts`) also tells the
// UI. What it tells is a per-app COUNTER with the change's source — "re-read this app's file" —
// never the new code (ADR-0059 rule 2: one source of truth, no parallel UI state). There is no
// second store a writer could forget to call: the signal rides the call every writer makes.
//
// The real memory user db; the instant is a passed-in string.

import type { UserDb } from '@snugprotocol/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAccessSession } from '../access/grants.js';
import * as scheduleDrift from '../schedule/appDrift.js';
import { appVersionRevision, onAppVersionChanged, subscribeAppVersionRevisions } from '../state/appVersionChanged.js';
import { installTestUserDb } from './userdbTestHelper.js';

const NOW = '2026-12-21T09:00:00.000Z';

let db: UserDb;
let ledger: string;
let pantry: string;

beforeEach(async () => {
  resetAccessSession();
  db = await installTestUserDb();
  ledger = db.installApp({ displayName: 'Ledger', html: '<html>ledger</html>' }).appId;
  pantry = db.installApp({ displayName: 'Pantry', html: '<html>pantry</html>' }).appId;
});

afterEach(() => {
  resetAccessSession();
  vi.restoreAllMocks();
});

describe('the version fan-out is also the UI’s re-read signal (AC6)', () => {
  it('each change bumps THAT app’s counter and records its source; another app’s counter is untouched', () => {
    const before = appVersionRevision(ledger)?.revision ?? 0;
    const pantryBefore = appVersionRevision(pantry);

    onAppVersionChanged(db, ledger, 2, 'own', NOW);
    const first = appVersionRevision(ledger);
    expect(first?.source).toBe('own');
    expect(first!.revision).toBeGreaterThan(before);

    onAppVersionChanged(db, ledger, 3, 'agent', NOW);
    const second = appVersionRevision(ledger);
    expect(second?.source).toBe('agent');
    expect(second!.revision).toBeGreaterThan(first!.revision);

    expect(appVersionRevision(pantry), 'a change to the ledger says nothing about the pantry').toBe(pantryBefore);
  });

  it('every source bumps — own, agent, shared, starter', () => {
    for (const source of ['own', 'agent', 'shared', 'starter'] as const) {
      const before = appVersionRevision(ledger)?.revision ?? 0;
      onAppVersionChanged(db, ledger, 2, source, NOW);
      expect(appVersionRevision(ledger)).toMatchObject({ source });
      expect(appVersionRevision(ledger)!.revision).toBeGreaterThan(before);
    }
  });

  it('it is a counter, not a payload: the snapshot carries no code and no version', () => {
    onAppVersionChanged(db, ledger, 7, 'own', NOW);
    expect(Object.keys(appVersionRevision(ledger)!).sort()).toEqual(['revision', 'source']);
  });

  it('two reads between changes return the identical snapshot (useSyncExternalStore needs it)', () => {
    onAppVersionChanged(db, ledger, 2, 'own', NOW);
    expect(appVersionRevision(ledger)).toBe(appVersionRevision(ledger));
  });

  it('subscribers hear every change, and stop hearing once they unsubscribe', () => {
    const heard = vi.fn();
    const unsubscribe = subscribeAppVersionRevisions(heard);
    onAppVersionChanged(db, ledger, 2, 'own', NOW);
    onAppVersionChanged(db, pantry, 2, 'starter', NOW);
    expect(heard).toHaveBeenCalledTimes(2);
    unsubscribe();
    onAppVersionChanged(db, ledger, 3, 'own', NOW);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('the version WAS written even when a pause throws — so readers are still told to re-read', () => {
    vi.spyOn(scheduleDrift, 'pauseSchedulesForAppVersion').mockImplementation(() => {
      throw new Error('schedules unreadable');
    });
    const before = appVersionRevision(ledger)?.revision ?? 0;
    expect(() => onAppVersionChanged(db, ledger, 2, 'agent', NOW)).toThrow('schedules unreadable');
    expect(appVersionRevision(ledger)).toMatchObject({ source: 'agent' });
    expect(appVersionRevision(ledger)!.revision).toBeGreaterThan(before);
  });
});
