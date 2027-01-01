// TASK-20261231-hardening S3 (AC 4a) — the fifth seat that declares an instant: a persisted
// cross-app card's `target.grantedAt` (`agent/accessWriteCard.ts`).
//
// Measured on zod 4.4.3. On zod 4.6 `z.iso.datetime()` makes the seconds mandatory, so a card
// stored with `…T10:00Z` would be dropped on reload; the seat shares the protocol's
// `isoInstantSchema`, whose rule does not follow the installed zod. The full table is the
// protocol's (`instants-and-urls-stable.test.ts`); this one holds the rows that tell the two zods
// apart, at this seat.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { metaToAccessWrite } from '../agent/accessWriteCard.js';

const card = (grantedAt: unknown): unknown => ({
  accessWrite: {
    appId: 'app-budget',
    target: { grantId: '11111111-1111-4111-8111-111111111111', grantedAt, sourceAppId: 'app-ledger', table: 'transactions' },
    sql: `UPDATE "transactions" SET amount = 1250 WHERE id = 1`,
    previewed: 1,
  },
});

const ADMITTED = true;
const REFUSED = false;

/** `[value, admitted on zod 4.4.3]`. */
const INSTANTS: ReadonlyArray<readonly [unknown, boolean]> = [
  ['2026-10-12T09:00:00.000Z', ADMITTED],
  ['2026-10-12T09:00:00Z', ADMITTED],
  ['2026-10-12T09:00:00.123456789Z', ADMITTED],
  ['2024-02-29T00:00:00Z', ADMITTED],
  // No seconds: admitted, where `z.iso.datetime()` refuses them on zod 4.6.
  ['2026-10-12T09:00Z', ADMITTED],
  ['2000-02-29T00:00Z', ADMITTED],
  ['2026-10-12T09:00:00+00:00', REFUSED],
  ['2026-10-12T09:00:00-08:00', REFUSED],
  ['2026-10-12T09:00+00:00', REFUSED],
  ['2026-10-12T09:00:00', REFUSED],
  ['2026-10-12T09:00', REFUSED],
  ['2026-10-12', REFUSED],
  ['2026-10-12t09:00:00z', REFUSED],
  ['2026-10-12 09:00:00Z', REFUSED],
  ['2025-02-29T00:00:00Z', REFUSED],
  ['2026-10-12T24:00:00Z', REFUSED],
  ['2026-10-12T09:00:60Z', REFUSED],
  [' 2026-10-12T09:00:00Z', REFUSED],
  ['2026-10-12T09:00:00Z\n', REFUSED],
  ['', REFUSED],
  [1791795600000, REFUSED],
  [null, REFUSED],
];

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path.join(dir, entry.name));
    return /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : [];
  });

describe('a persisted cross-app card’s grantedAt is admitted and refused as on zod 4.4.3 (AC 4a)', () => {
  it.each(INSTANTS)('%j → %j', (instant, admitted) => {
    const read = metaToAccessWrite(card(instant));
    if (admitted) expect(read?.target.grantedAt).toBe(instant);
    else expect(read).toBeUndefined();
  });

  it('no module here calls z.iso.datetime(): the card shares the protocol’s instant', () => {
    const src = path.resolve(__dirname, '..');
    const own = sourceFiles(src)
      .filter((file) => readFileSync(file, 'utf8').includes('iso.datetime('))
      .map((file) => path.relative(src, file));
    expect(own, 'these call z.iso.datetime(), whose accepted set follows the installed zod').toEqual([]);
  });
});
