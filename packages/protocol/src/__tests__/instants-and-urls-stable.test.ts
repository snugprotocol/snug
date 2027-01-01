// TASK-20261231-hardening S3 (AC 4) — what a newer zod must not change here.
//
// Both tables were measured on zod 4.4.3, the version every published schema and every stored
// record was written under, and written before the floor moved to ^4.6.6.
//
//  - INSTANTS. zod 4.5 made the seconds mandatory in `z.iso.datetime()`. That refuses
//    `2026-01-01T10:00Z`, which every seat below admits, and it changes the pattern in
//    `schemas/access-response.json`, a published schema (C3). The table holds the admitted and the
//    refused set at one seat of each module that declares an instant, the wire seat first.
//  - URLS. zod 4.5 deletes every tab, CR and LF from a URL it returns. The table holds the parse
//    output of every `z.url()` seat in `auth-schema.ts` and `connection-requirement.ts`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FRAME_TYPES,
  PROTOCOL_VERSION,
  accessGrantDurationSchema,
  appProvenanceSchema,
  authProviderInfoSchema,
  authRegistrationSchema,
  authSpecHintsSchema,
  connectionProviderSchema,
  connectionRegistrationSchema,
  connectionRequirementSchema,
  oauth2AuthCodeSchema,
  oauth2ClientCredsSchema,
  ownUndoEntrySchema,
  parseFrame,
  schedulerStateSchema,
} from '../index.js';

const srcDir = join(__dirname, '..');

// ------------------------------------------------------------------------------- instants

const ADMITTED = true;
const REFUSED_INSTANT = false;

/** `[value, admitted on zod 4.4.3]` — the `new Date().toISOString()` shape first. */
const INSTANTS: ReadonlyArray<readonly [unknown, boolean]> = [
  ['2026-01-01T10:00:00.000Z', ADMITTED],
  ['2026-01-01T10:00:00Z', ADMITTED],
  ['2026-01-01T10:00:00.1Z', ADMITTED],
  ['2026-01-01T10:00:00.123456789Z', ADMITTED],
  ['2024-02-29T00:00:00Z', ADMITTED],
  ['9999-12-31T23:59:59.999Z', ADMITTED],
  // No seconds: admitted today, refused by `z.iso.datetime()` from zod 4.5.
  ['2026-01-01T10:00Z', ADMITTED],
  ['2000-02-29T00:00Z', ADMITTED],
  ['0000-01-01T00:00Z', ADMITTED],
  // An offset, or no zone at all: a stored instant is always UTC.
  ['2026-01-01T10:00:00+00:00', REFUSED_INSTANT],
  ['2026-01-01T10:00:00+05:30', REFUSED_INSTANT],
  ['2026-01-01T10:00:00-08:00', REFUSED_INSTANT],
  ['2026-01-01T10:00+00:00', REFUSED_INSTANT],
  ['2026-01-01T10:00:00+0000', REFUSED_INSTANT],
  ['2026-01-01T10:00:00', REFUSED_INSTANT],
  ['2026-01-01T10:00', REFUSED_INSTANT],
  ['2026-01-01', REFUSED_INSTANT],
  // Another spelling of the same instant.
  ['2026-01-01t10:00:00z', REFUSED_INSTANT],
  ['2026-01-01T10:00:00z', REFUSED_INSTANT],
  ['2026-01-01 10:00:00Z', REFUSED_INSTANT],
  ['20260101T100000Z', REFUSED_INSTANT],
  ['+002026-01-01T00:00:00Z', REFUSED_INSTANT],
  ['2026-1-1T10:00:00Z', REFUSED_INSTANT],
  ['2026-01-01T10Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:0Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:00.Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:00,5Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:00ZZ', REFUSED_INSTANT],
  // A date or a time that does not exist.
  ['2025-02-29T00:00:00Z', REFUSED_INSTANT],
  ['1900-02-29T00:00:00Z', REFUSED_INSTANT],
  ['2026-13-01T00:00:00Z', REFUSED_INSTANT],
  ['2026-04-31T00:00:00Z', REFUSED_INSTANT],
  ['2026-01-01T24:00:00Z', REFUSED_INSTANT],
  ['2026-01-01T10:60Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:60Z', REFUSED_INSTANT],
  // Not trimmed, and not a string.
  ['', REFUSED_INSTANT],
  [' 2026-01-01T10:00:00Z', REFUSED_INSTANT],
  ['2026-01-01T10:00:00Z ', REFUSED_INSTANT],
  ['2026-01-01T10:00:00Z\n', REFUSED_INSTANT],
  [1767261600000, REFUSED_INSTANT],
  [null, REFUSED_INSTANT],
];

const grantView = (expiresAt: unknown): Record<string, unknown> => ({
  id: '11111111-1111-4111-8111-111111111111',
  access: 'read',
  source: { displayName: 'Ledger' },
  tables: [{ name: 'transactions', columns: ['amount'] }],
  duration: 'week',
  expiresAt,
  unattended: false,
});

/** One seat of each module that declares an instant: does it admit this value? */
const INSTANT_SEATS: Record<string, (instant: unknown) => boolean> = {
  'access.ts, on the wire: a grant view’s expiresAt in snug:access-response': (instant) =>
    parseFrame({ v: PROTOCOL_VERSION, type: FRAME_TYPES.accessResponse, requestId: 'acc-1', ok: true, op: 'list', grants: [grantView(instant)] }).ok,
  'access.ts, persisted: a grant duration’s at': (instant) => accessGrantDurationSchema.safeParse({ kind: 'until', at: instant }).success,
  'app-provenance.ts: the imported marker’s at': (instant) => appProvenanceSchema.safeParse({ imported: true, at: instant }).success,
  'own-undo.ts: an entry’s at': (instant) =>
    ownUndoEntrySchema.safeParse({
      id: '3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b',
      at: instant,
      expiresAt: '2026-10-18T09:00:00.000Z',
      authority: 'approval',
      via: 'chat',
      steps: [{ table: 'transactions', op: 'update', columns: ['category'], rows: [{ rowid: 7, before: ['rent'], after: ['food'] }] }],
    }).success,
  'schedule.ts: the scheduler state’s watermark': (instant) => schedulerStateSchema.safeParse({ watermark: instant, daily: { date: '2026-01-01', ai: 0, net: 0 } }).success,
};

describe('an instant is admitted and refused as on zod 4.4.3 (AC 4a)', () => {
  for (const [seat, admits] of Object.entries(INSTANT_SEATS)) {
    it.each(INSTANTS)(`${seat} · %j → %j`, (instant, admitted) => {
      expect(admits(instant)).toBe(admitted);
    });
  }

  it('an admitted instant is returned as written', () => {
    for (const [instant, admitted] of INSTANTS) {
      if (!admitted) continue;
      expect(appProvenanceSchema.parse({ imported: true, at: instant })).toEqual({ imported: true, at: instant });
    }
  });

  it('no module states its own instant: every seat shares the one in instant.ts', () => {
    const own = readdirSync(srcDir)
      .filter((file) => file.endsWith('.ts') && file !== 'instant.ts')
      .filter((file) => readFileSync(join(srcDir, file), 'utf8').includes('iso.datetime('));
    expect(own, 'these call z.iso.datetime(), whose accepted set follows the installed zod').toEqual([]);
  });
});

// ----------------------------------------------------------------------------------- URLs

const REFUSED = Symbol('refused');
const SAME = Symbol('returned as written');
type Parsed = string | typeof REFUSED;
type Expected = Parsed | typeof SAME;

const out = <T>(result: { success: true; data: T } | { success: false }, pick: (data: T) => string | undefined): Parsed =>
  result.success ? (pick(result.data) ?? REFUSED) : REFUSED;

const ENDPOINT_KEYS = ['authorizeUrl', 'tokenUrl', 'refreshUrl', 'revokeUrl'] as const;
const clientCreds = [{ key: 'client_id', label: 'Client ID', type: 'text' }];
const endpoints = (over: Record<string, unknown>): Record<string, unknown> => ({ authorizeUrl: 'https://example.com/authorize', tokenUrl: 'https://example.com/token', ...over });

/** The sixteen `z.url()` seats of `auth-schema.ts`: any scheme, no cap. */
const PLAIN_SEATS: Record<string, (url: unknown) => Parsed> = {
  'authProviderInfo.iconUrl': (url) => out(authProviderInfoSchema.safeParse({ name: 'X', iconUrl: url }), (d) => d.iconUrl),
  'authProviderInfo.homepageUrl': (url) => out(authProviderInfoSchema.safeParse({ name: 'X', homepageUrl: url }), (d) => d.homepageUrl),
  'authProviderInfo.docsUrl': (url) => out(authProviderInfoSchema.safeParse({ name: 'X', docsUrl: url }), (d) => d.docsUrl),
  'authRegistration.consoleUrl': (url) => out(authRegistrationSchema.safeParse({ consoleUrl: url }), (d) => d.consoleUrl),
  ...Object.fromEntries(
    ENDPOINT_KEYS.map((key) => [
      `oauth2AuthCode.endpoints.${key}`,
      (url: unknown) =>
        out(
          oauth2AuthCodeSchema.safeParse({ kind: 'oauth2_auth_code', provider: { name: 'X' }, endpoints: endpoints({ [key]: url }), clientCreds, declaredApiHosts: ['api.example.com'] }),
          (d) => d.endpoints[key],
        ),
    ]),
  ),
  'oauth2ClientCreds.endpoints.tokenUrl': (url) =>
    out(
      oauth2ClientCredsSchema.safeParse({ kind: 'oauth2_client_creds', provider: { name: 'X' }, endpoints: { tokenUrl: url }, clientCreds, declaredApiHosts: ['api.example.com'] }),
      (d) => d.endpoints.tokenUrl,
    ),
  'authSpecHints.docsUrl': (url) => out(authSpecHintsSchema.safeParse({ providerName: 'X', docsUrl: url }), (d) => d.docsUrl),
  'authSpecHints.homepageUrl': (url) => out(authSpecHintsSchema.safeParse({ providerName: 'X', homepageUrl: url }), (d) => d.homepageUrl),
  'authSpecHints.registrationConsoleUrl': (url) => out(authSpecHintsSchema.safeParse({ providerName: 'X', registrationConsoleUrl: url }), (d) => d.registrationConsoleUrl),
  ...Object.fromEntries(
    ENDPOINT_KEYS.map((key) => [
      `authSpecHints.endpoints.${key}`,
      (url: unknown) => out(authSpecHintsSchema.safeParse({ providerName: 'X', endpoints: { [key]: url } }), (d) => d.endpoints?.[key]),
    ]),
  ),
};

/** The seven seats of `connection-requirement.ts`'s one URL schema: https only, at most 300 characters. */
const HTTPS_SEATS: Record<string, (url: unknown) => Parsed> = {
  'connectionProvider.homepageUrl': (url) => out(connectionProviderSchema.safeParse({ name: 'X', homepageUrl: url }), (d) => d.homepageUrl),
  'connectionProvider.docsUrl': (url) => out(connectionProviderSchema.safeParse({ name: 'X', docsUrl: url }), (d) => d.docsUrl),
  'connectionRegistration.consoleUrl': (url) => out(connectionRegistrationSchema.safeParse({ consoleUrl: url }), (d) => d.consoleUrl),
  ...Object.fromEntries(
    ENDPOINT_KEYS.map((key) => [
      `connectionRequirement.endpoints.${key}`,
      (url: unknown) =>
        out(
          connectionRequirementSchema.safeParse({
            slot: 'x',
            provider: { name: 'X' },
            kind: 'oauth2_auth_code',
            fields: [{ key: 'client_id', label: 'Client ID', type: 'text' }],
            declaredApiHosts: ['api.example.com'],
            endpoints: endpoints({ [key]: url }),
          }),
          (d) => d.endpoints?.[key],
        ),
    ]),
  ),
};

/** An https URL of exactly `length` characters, with `middle` inside its path. */
const long = (length: number, middle = ''): string => {
  const head = 'https://example.com/';
  const fill = length - head.length - middle.length;
  const half = Math.floor(fill / 2);
  return `${head}${'a'.repeat(half)}${middle}${'a'.repeat(fill - half)}`;
};

/** `[input, what a plain seat returns, what an https seat returns]`, as measured on zod 4.4.3. */
const URLS: ReadonlyArray<readonly [unknown, Expected, Expected]> = [
  ['https://example.com/a', SAME, SAME],
  ['https://example.com', SAME, SAME],
  ['HTTPS://EXAMPLE.COM/A', SAME, SAME],
  ['https://example.com:443/', SAME, SAME],
  ['https://user:pw@example.com/', SAME, SAME],
  ['https://bücher.example/', SAME, SAME],
  ['https://example.com/a b', SAME, SAME],
  ['http://example.com/a', SAME, REFUSED],
  ['mailto:a@b.c', SAME, REFUSED],
  ['https:example.com', SAME, SAME],
  ['example.com', REFUSED, REFUSED],
  ['//example.com', REFUSED, REFUSED],
  ['https://', REFUSED, REFUSED],
  ['https://exa mple.com', REFUSED, REFUSED],
  ['', REFUSED, REFUSED],
  [5, REFUSED, REFUSED],
  // White space at the ends is trimmed, tab, CR and LF included.
  ['  https://example.com/a  ', 'https://example.com/a', 'https://example.com/a'],
  ['\thttps://example.com/a\n', 'https://example.com/a', 'https://example.com/a'],
  ['https://example.com/a\r\n', 'https://example.com/a', 'https://example.com/a'],
  // A tab, CR or LF inside: returned as written on zod 4.4.3.
  ['https://exa\tmple.com/a', SAME, SAME],
  ['https://exa\nmple.com/a', SAME, SAME],
  ['https://exa\rmple.com/a', SAME, SAME],
  ['https://example.com/a\tb', SAME, SAME],
  ['https://example.com/a\r\nb', SAME, SAME],
  ['https://good.example\n@evil.example/', SAME, SAME],
  ['ht\ttps://example.com/', SAME, SAME],
  ['https:\n//example.com/', SAME, SAME],
  // Any other control character is returned as written.
  ['https://example.com/a\u000bb', SAME, SAME],
  ['https://example.com/a\u0000b', SAME, SAME],
  ['\u0000https://example.com/', SAME, SAME],
  ['https://example.com/\u0001', SAME, SAME],
  // The https seats' cap of 300 characters, counted after the trim.
  [long(300), SAME, SAME],
  [long(301), SAME, REFUSED],
  [`  ${long(300)}\n`, long(300), long(300)],
  [long(300, '\t'), SAME, SAME],
  [long(301, '\t'), SAME, REFUSED],
  [long(302, '\r\n'), SAME, REFUSED],
];

const expected = (input: unknown, want: Expected): Parsed => (want === SAME ? (input as string) : want);
const label = (input: unknown): string => {
  const text = JSON.stringify(input);
  return text.length > 60 ? `${text.slice(0, 40)}… (${String(input).length} characters)` : text;
};

describe('a URL seat returns what it returned on zod 4.4.3 (AC 4b)', () => {
  it('the fixtures are the lengths they say', () => {
    expect([long(300).length, long(301).length, long(300, '\t').length, long(301, '\t').length, long(302, '\r\n').length]).toEqual([300, 301, 300, 301, 302]);
  });

  it('covers every z.url() call: sixteen in auth-schema.ts, one schema with seven seats in connection-requirement.ts', () => {
    const calls = (file: string): number => readFileSync(join(srcDir, file), 'utf8').split('z.url(').length - 1;
    const seats = (file: string): number => readFileSync(join(srcDir, file), 'utf8').split('httpsUrlSchema.optional()').length - 1;
    expect(calls('auth-schema.ts')).toBe(Object.keys(PLAIN_SEATS).length);
    expect(Object.keys(PLAIN_SEATS)).toHaveLength(16);
    expect(calls('connection-requirement.ts')).toBe(1);
    expect(seats('connection-requirement.ts')).toBe(Object.keys(HTTPS_SEATS).length);
    expect(Object.keys(HTTPS_SEATS)).toHaveLength(7);
    const elsewhere = readdirSync(srcDir)
      .filter((file) => file.endsWith('.ts') && file !== 'auth-schema.ts' && file !== 'connection-requirement.ts')
      .filter((file) => calls(file) > 0);
    expect(elsewhere).toEqual([]);
  });

  for (const [seat, parse] of Object.entries(PLAIN_SEATS)) {
    it(`${seat}`, () => {
      for (const [input, plain] of URLS) expect(parse(input), label(input)).toBe(expected(input, plain));
    });
  }

  for (const [seat, parse] of Object.entries(HTTPS_SEATS)) {
    it(`${seat}`, () => {
      for (const [input, , https] of URLS) expect(parse(input), label(input)).toBe(expected(input, https));
    });
  }
});
