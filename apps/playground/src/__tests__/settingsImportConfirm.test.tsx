// settingsImportConfirm.test.tsx — TASK-20261231-hardening S5 (AC 7 to 12): Settings'
// "import snug file" replaces the whole database, so it asks first, in the dialog the
// open-file route already uses.
//
// Driven through the rendered app (the Settings view under the real `App`, so the dialog
// and the banner are the mounted ones) wherever Settings renders. `locked` and
// `load-failed` render no Settings, so those two are pinned on the shared function. The
// C1 negatives under the host platform sit beside `hostSettings.test.tsx`'s other host
// rows; their positive twin — a restore that keeps the file's secrets where they have a
// use — is the restore test below.
//
// THE SAME-FILE RE-PICK (AC 11). A browser fires no `change` when the user picks the file
// the input already holds, so a cancelled import could not be retried. A synthetic `change`
// fires either way, so a second prompt proves nothing here: what is pinned is the input's
// `value`, which must be `''` after every outcome. jsdom's file input has no way to hold a
// real path, so `pick` gives the element an observable `value` first.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMemoryBackend, encryptContainer, generateRecoveryKey, openUserDb, wrapUserFile, type MemoryBackend, type PersistenceBackend, type UserDb } from '@snugprotocol/db';
import { APP_BUNDLE_FORMAT, USERDB_FILE, USERDB_LIMITS } from '@snugprotocol/protocol';

import type { SnugPlatform } from '../platform/platform.js';
import { locateWasm } from './userdbTestHelper.js';

// The boot open's wasm locator is a bundler asset; the node one stands in (the
// `openFileRecovery.test.ts` seam, stated up front so no test depends on run order).
vi.mock('../run/wasm.js', async () => {
  const { createRequire } = await import('node:module');
  const nodeRequire = createRequire(import.meta.url);
  return { locateWasm: (): string => nodeRequire.resolve('sql.js/dist/sql-wasm.wasm') };
});

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Each test renders the whole app, and several run the real boot open and a real restore.
// Every wait below is on a condition with its own deadline, which names what it waited for;
// the test's own limit only has to sit above those, so a failure says which wait it was.
vi.setConfig({ testTimeout: 30_000 });

const SQLITE_MAGIC = new TextEncoder().encode('SQLite format 3\0');
const SECRET = 'sk-ant-a-backup-keeps-its-own-key';

/** A web page that has a backend to write to — the restore seam without the desktop shell's seats. */
function webWithBackend(backend: PersistenceBackend): SnugPlatform {
  return {
    kind: 'web',
    capabilities: { subscriptionMode: true, hubSyncOrigin: true, lanHttpPrivate: false },
    userdbBackend: backend,
  };
}

/** Real user-file bytes carrying one app (and one secret), through the production export. */
async function donorBytes(appName: string): Promise<Uint8Array> {
  const opened = await openUserDb({ backend: createMemoryBackend(), locateWasm, persistDebounceMs: 1 });
  if (opened.status !== 'ok') throw new Error(`donor open failed: ${opened.status}`);
  opened.userDb.installApp({ displayName: appName, html: '<html>donor</html>' });
  opened.userDb.setSecret('byok:anthropic', SECRET);
  const bytes = await opened.userDb.exportUserDb({ includeSecrets: true });
  await opened.userDb.close();
  return bytes;
}

/** Right magic, unopenable content: passes the magic check, fails the open. */
function torn(): Uint8Array {
  const bytes = new Uint8Array(200);
  bytes.set(SQLITE_MAGIC);
  bytes.fill(0xff, SQLITE_MAGIC.length);
  return bytes;
}

/** One byte past the import cap, with a valid header. */
function tooLarge(): Uint8Array {
  const bytes = new Uint8Array(USERDB_LIMITS.MAX_USERDB_BYTES + 1);
  bytes.set(SQLITE_MAGIC);
  return bytes;
}

/** A healthy file from a newer Snug: the donor with its schema version raised. */
async function tooNew(): Promise<Uint8Array> {
  // @ts-expect-error -- the playground carries sql.js but not its typings (only @snugprotocol/db does); the shape used is stated below.
  const untyped: { default: unknown } = await import('sql.js');
  const initSqlJs = untyped.default as (config: { locateFile: () => string }) => Promise<{
    Database: new (bytes: Uint8Array) => { run(sql: string): void; export(): Uint8Array; close(): void };
  }>;
  const SQL = await initSqlJs({ locateFile: locateWasm });
  const db = new SQL.Database(await donorBytes('From The Future'));
  db.run('PRAGMA user_version = 9999');
  const bytes = db.export();
  db.close();
  return bytes;
}

function bundleText(): string {
  return JSON.stringify({
    format: APP_BUNDLE_FORMAT,
    lineage: '0b6e5a1c-8d5e-4f13-9a2b-7c1d2e3f4a5b',
    sharedAt: '2026-09-04T01:00:00.000Z',
    app: { displayName: 'Weather Wall', description: 'A wall of weather.', iconEmoji: '🌦', usesDb: false },
    html: '<!doctype html><html><body>hi</body></html>',
    connections: [],
  });
}

const fileOf = (content: Uint8Array | string, name: string): File =>
  new File([typeof content === 'string' ? content : (content.slice().buffer as ArrayBuffer)], name);

interface Graph {
  openFile: typeof import('../platform/openFile.js');
  userdb: typeof import('../state/userdb.js');
  mode: typeof import('../state/mode.js');
  inbox: typeof import('../share/sharedInbox.js');
  App: typeof import('../App.js')['App'];
  SettingsView: typeof import('../views/SettingsView.js')['SettingsView'];
  Dialog: typeof import('../App.js')['OpenUserFileConfirmDialog'];
}

async function graph(platform?: SnugPlatform): Promise<Graph> {
  vi.resetModules();
  vi.stubGlobal('fetch', () => Promise.reject(new Error('offline test')));
  const platformModule = await import('../platform/platform.js');
  if (platform !== undefined) platformModule.setPlatform(platform);
  const app = await import('../App.js');
  return {
    openFile: await import('../platform/openFile.js'),
    userdb: await import('../state/userdb.js'),
    mode: await import('../state/mode.js'),
    inbox: await import('../share/sharedInbox.js'),
    App: app.App,
    SettingsView: (await import('../views/SettingsView.js')).SettingsView,
    Dialog: app.OpenUserFileConfirmDialog,
  };
}

/** A ready, memory-backed database with one app of the user's own. */
async function ready(platform?: SnugPlatform): Promise<Graph & { db: UserDb }> {
  const g = await graph(platform);
  const db = await (await import('./userdbTestHelper.js')).installTestUserDb();
  db.installApp({ displayName: 'Mine', html: '<html>mine</html>' });
  return { ...g, db };
}

/** The REAL boot open over `stored`; resolves once it left `opening`. */
async function booted(backend: PersistenceBackend, stored: Uint8Array): Promise<Graph> {
  await backend.save(USERDB_FILE, stored);
  return bootedOver(backend);
}

/** The REAL boot open over whatever the backend holds (or refuses to load). */
async function bootedOver(backend: PersistenceBackend): Promise<Graph> {
  const g = await graph(webWithBackend(backend));
  void g.userdb.bootUserDb();
  await vi.waitFor(() => expect(g.userdb.userDbStatusStore.get().state).not.toBe('opening'), 15_000);
  return g;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = undefined;
  root = undefined;
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

async function settleUntil(done: () => boolean, label: string, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (done()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${label}`);
    await settle();
  }
}

const importInput = (): HTMLInputElement | undefined =>
  ([...(container?.querySelectorAll('label.file-btn') ?? [])] as HTMLElement[])
    .find((label) => /^import snug file/.test(label.textContent ?? ''))
    ?.querySelector<HTMLInputElement>('input[type="file"]') ?? undefined;

/** Settings under the real `App`: the dialog and the banner are the ones the app mounts. */
async function renderApp(g: Graph): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/settings']}>
        <g.App />
      </MemoryRouter>,
    );
  });
  await settleUntil(() => importInput() !== undefined, 'the import picker');
}

/** Settings and the dialog alone, for the one case that would otherwise navigate away (a bundle opens its preview). */
async function renderViewAndDialog(g: Graph): Promise<void> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter initialEntries={['/settings']}>
        <g.SettingsView />
        <g.Dialog />
      </MemoryRouter>,
    );
  });
  await settleUntil(() => importInput() !== undefined, 'the import picker');
}

/** Pick a file in "import snug file". The returned input reports the path a browser would hold until it is cleared. */
function pick(file: File): HTMLInputElement {
  const input = importInput();
  if (input === undefined) throw new Error('no "import snug file" picker');
  let value = `C:\\fakepath\\${file.name}`;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  Object.defineProperty(input, 'value', {
    get: () => value,
    set: (next: string) => {
      value = next;
    },
    configurable: true,
  });
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return input;
}

const dialog = (label: string): HTMLElement | null =>
  container?.querySelector<HTMLElement>(`[role="dialog"][aria-label="${label}"]`) ?? null;
const replaceDialog = (): HTMLElement | null => dialog('replace your snug data');
const restoreDialog = (): HTMLElement | null => dialog('restore from this snug file');
const failureBanner = (): HTMLElement | null => dialog('that snug file could not be opened');

/** The note inside Settings' own "your file" card — never the app-level banner. */
const settingsNote = (): string =>
  container?.querySelector('[data-testid="settings-section-your-file"] .error-note')?.textContent ?? '';

function click(within: HTMLElement | null, name: RegExp): void {
  const button = [...(within?.querySelectorAll('button') ?? [])].find((b) => name.test(b.textContent ?? ''));
  if (button === undefined) throw new Error(`no button matching ${String(name)}`);
  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

const appNames = (db: UserDb): string[] => db.listApps().map((app) => app.displayName);

/** The database's bytes once the boot's own writes have landed (two equal exports in a row). */
async function stableBytes(db: UserDb): Promise<Uint8Array> {
  let previous = await db.exportUserDb({ includeSecrets: true });
  for (let attempt = 0; attempt < 50; attempt++) {
    await settle();
    const current = await db.exportUserDb({ includeSecrets: true });
    if (current.length === previous.length && current.every((byte, i) => byte === previous[i])) return current;
    previous = current;
  }
  throw new Error('the database never stopped changing');
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** What the backend holds, file by file — a restore that was refused or declined leaves it as it was. */
const stored = (backend: MemoryBackend): Map<string, Uint8Array> => new Map([...backend.files].map(([name, bytes]) => [name, bytes.slice()]));

function expectUnwritten(backend: MemoryBackend, before: Map<string, Uint8Array>): void {
  expect([...backend.files.keys()].sort()).toEqual([...before.keys()].sort());
  for (const [name, bytes] of before) expect(sameBytes(backend.files.get(name)!, bytes), `${name} was rewritten`).toBe(true);
}

describe('Settings → import snug file asks before it replaces (AC 7, 8, 11)', () => {
  it('a plain user file parks the replace dialog; nothing is replaced until the user decides, and "keep my current data" leaves the database byte-identical', async () => {
    const g = await ready();
    await renderApp(g);
    const before = await stableBytes(g.db);

    const input = pick(fileOf(await donorBytes('Ported App'), 'backup.snug'));
    await settleUntil(() => replaceDialog() !== null, 'the replace dialog');
    expect(replaceDialog()?.textContent).toContain('backup.snug');
    expect(replaceDialog()?.textContent).toContain('overwritten');
    expect(appNames(g.db), 'nothing imports before the user decides').toEqual(['Mine']);

    click(replaceDialog(), /keep my current data/);
    await settleUntil(() => replaceDialog() === null, 'the dialog to close');
    await settle();

    expect(appNames(g.db)).toEqual(['Mine']);
    expect(sameBytes(await g.db.exportUserDb({ includeSecrets: true }), before), 'the database changed on a declined import').toBe(true);
    expect(g.mode.endpointsNeedConfirmStore.get()).toBe(false);
    expect(settingsNote()).toBe('');
    expect(failureBanner()).toBeNull();
    expect(input.value, 'the same file must be pickable again').toBe('');
  });

  it('"replace" imports the file, arms the endpoint re-confirmation (F15) and clears the input', async () => {
    const g = await ready();
    await renderApp(g);
    g.mode.endpointsNeedConfirmStore.set(false);

    const input = pick(fileOf(await donorBytes('Ported App'), 'backup.snug'));
    await settleUntil(() => replaceDialog() !== null, 'the replace dialog');
    click(replaceDialog(), /^replace$/);

    await settleUntil(() => appNames(g.db).includes('Ported App'), 'the import');
    expect(appNames(g.db)).toEqual(['Ported App']);
    expect(g.mode.endpointsNeedConfirmStore.get(), 'imported bytes are executable config — F15 must arm').toBe(true);
    expect(g.openFile.openUserFileErrorStore.get()).toBeNull();
    expect(replaceDialog()).toBeNull();
    expect(input.value).toBe('');
  });

  it('a `snug-user-file/1` wrapper asks too; after "keep my current data" the same file picked again asks again, and "replace" imports the file inside', async () => {
    const g = await ready();
    await renderApp(g);
    const before = await stableBytes(g.db);
    const wrapper = fileOf(await wrapUserFile(await donorBytes('Ported App')), 'snug-user.snug.json');

    const first = pick(wrapper);
    await settleUntil(() => replaceDialog() !== null, 'the replace dialog');
    expect(replaceDialog()?.textContent).toContain('snug-user.snug.json');
    click(replaceDialog(), /keep my current data/);
    await settleUntil(() => replaceDialog() === null, 'the dialog to close');
    await settle();
    expect(sameBytes(await g.db.exportUserDb({ includeSecrets: true }), before)).toBe(true);
    expect(first.value).toBe('');

    const second = pick(wrapper);
    await settleUntil(() => replaceDialog() !== null, 'the replace dialog, for the same file');
    click(replaceDialog(), /^replace$/);
    await settleUntil(() => appNames(g.db).includes('Ported App'), 'the import');
    expect(appNames(g.db)).toEqual(['Ported App']);
    expect(second.value).toBe('');
  });
});

describe('Settings → import snug file: what never reaches the replace prompt (AC 9, 12)', () => {
  it('a shared app bundle goes to the shelf, with no replace prompt', async () => {
    const g = await ready();
    await renderViewAndDialog(g);

    const input = pick(fileOf(bundleText(), 'weather.snug'));
    await settleUntil(() => g.inbox.listSharedEntries().length === 1, 'the shelf entry');
    await settleUntil(() => (container?.querySelector('.error-note')?.textContent ?? '').includes('shared app'), 'the note');

    expect(g.openFile.openUserFileConfirmStore.get()).toBeNull();
    expect(replaceDialog()).toBeNull();
    expect(appNames(g.db)).toEqual(['Mine']);
    expect(input.value).toBe('');
  });

  it('a file that is not a Snug file is refused in Settings’ own note, with no prompt and no banner', async () => {
    const g = await ready();
    await renderApp(g);

    const input = pick(fileOf('not a database at all', 'notes.snug'));
    await settleUntil(() => settingsNote() !== '', 'the refusal');

    expect(settingsNote()).toMatch(/not a snug file/i);
    expect(g.openFile.openUserFileConfirmStore.get()).toBeNull();
    expect(replaceDialog()).toBeNull();
    expect(failureBanner()).toBeNull();
    expect(appNames(g.db)).toEqual(['Mine']);
    expect(input.value).toBe('');
  });

  it('a wrapper that does not unwrap is refused in Settings’ own note, with no prompt', async () => {
    const g = await ready();
    await renderApp(g);
    const { USER_FILE_WRAPPER_FORMAT, bytesToBase64 } = await import('@snugprotocol/db');
    const wrongSha = JSON.stringify({ format: USER_FILE_WRAPPER_FORMAT, sha256: '0'.repeat(64), bytesBase64: bytesToBase64(await donorBytes('Ported App')) });

    const input = pick(fileOf(wrongSha, 'snug-user.snug.json'));
    await settleUntil(() => settingsNote() !== '', 'the refusal');

    expect(settingsNote()).toMatch(/could not be opened/);
    expect(g.openFile.openUserFileConfirmStore.get()).toBeNull();
    expect(failureBanner()).toBeNull();
    expect(appNames(g.db)).toEqual(['Mine']);
    expect(input.value).toBe('');
  });
});

describe('Settings → import snug file: a failure after the confirm reaches the app-level banner (AC 12)', () => {
  it.each([
    ['too large', async () => tooLarge(), /cap is/],
    ['written by a newer Snug', tooNew, /schema v9999/],
    ['not openable', async () => torn(), /not an openable/],
  ])('a confirmed file that is %s fails in the banner, never silently, and replaces nothing', async (_label, make, why) => {
    const g = await ready();
    await renderApp(g);

    pick(fileOf(await make(), 'backup.snug'));
    await settleUntil(() => replaceDialog() !== null, 'the replace dialog');
    click(replaceDialog(), /^replace$/);

    await settleUntil(() => failureBanner() !== null, 'the failure banner');
    expect(g.openFile.openUserFileErrorStore.get(), 'each row fails for its own reason').toMatch(why);
    expect(settingsNote(), 'a post-confirm failure belongs to the banner — the card may be gone by then').toBe('');
    expect(appNames(g.db)).toEqual(['Mine']);
  });
});

describe('the database could not open (AC 10): `corrupt` restores through Settings, where there is a backend to write to', () => {
  it('Settings asks as a restore; "not now" writes nothing; "restore from this file" brings the database back, with the secrets the backup carries', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    expect(g.userdb.userDbStatusStore.get().state).toBe('corrupt');
    await renderApp(g);
    const before = stored(backend);
    const backup = fileOf(await donorBytes('Rescued App'), 'backup.snug');

    const first = pick(backup);
    await settleUntil(() => restoreDialog() !== null, 'the restore dialog');
    expect(restoreDialog()?.textContent).toContain('backup.snug');
    expect(replaceDialog(), 'there is nothing of the user’s to overwrite').toBeNull();
    click(restoreDialog(), /not now/);
    await settleUntil(() => restoreDialog() === null, 'the dialog to close');
    await settle();
    expect(g.userdb.userDbStatusStore.get().state).toBe('corrupt');
    expectUnwritten(backend, before);
    expect(first.value).toBe('');

    pick(backup);
    await settleUntil(() => restoreDialog() !== null, 'the restore dialog, for the same file');
    click(restoreDialog(), /restore from this file/);
    await settleUntil(() => g.userdb.userDbStatusStore.get().state === 'ready', 'the restore', 10_000);

    const db = await g.userdb.getUserDb();
    expect(appNames(db)).toEqual(['Rescued App']);
    // The positive twin of the host rows in hostSettings.test.tsx: where a credential has a
    // use, the user's own backup keeps it.
    expect(db.getSecret('byok:anthropic')).toBe(SECRET);
    expect(g.openFile.openUserFileErrorStore.get()).toBeNull();
  });

  it('a restore that still cannot open reaches the banner, and the database stays unreadable', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    await renderApp(g);
    const before = stored(backend);

    pick(fileOf(torn(), 'also-torn.snug'));
    await settleUntil(() => restoreDialog() !== null, 'the restore dialog');
    click(restoreDialog(), /restore from this file/);

    await settleUntil(() => g.openFile.openUserFileErrorStore.get() !== null, 'the failure', 10_000);
    expect(g.openFile.openUserFileErrorStore.get()).toMatch(/still could not be opened/);
    expect(g.userdb.userDbStatusStore.get().state).not.toBe('ready');
    expectUnwritten(backend, before);
  });

  it('a database that opens while the backup is being tried is left alone', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    const before = stored(backend);

    const restoring = g.userdb.restoreUserDbFromBytes(await donorBytes('Rescued App'));
    g.userdb.userDbStatusStore.set({ state: 'ready' });

    await expect(restoring).rejects.toThrow(/not in a failed state/);
    expectUnwritten(backend, before);
  });

  it('a backup written by a newer Snug is refused before anything is written, so an older backup can still be restored', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    const before = stored(backend);
    const confirm = vi.fn(async () => true);

    await expect(g.openFile.confirmThenReplaceUserFile(await tooNew(), 'future.snug', confirm)).rejects.toThrow(/newer version of Snug/);
    expect(g.userdb.userDbStatusStore.get().state, 'the way back must stay open').toBe('corrupt');
    expectUnwritten(backend, before);

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Rescued App'), 'backup.snug', confirm);
    expect(result).toEqual({ outcome: 'replaced' });
    expect(appNames(await g.userdb.getUserDb())).toEqual(['Rescued App']);
  });

  it('a passphrase-protected backup is restored: it lands on the unlock screen, which is not a failure', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    const secrets = { passphrase: 'a long enough passphrase', recoveryKey: generateRecoveryKey() };
    const sealed = await encryptContainer(await donorBytes('Protected App'), secrets);

    const result = await g.openFile.confirmThenReplaceUserFile(sealed, 'protected.snug', async () => true);

    expect(result).toEqual({ outcome: 'replaced' });
    expect(g.userdb.userDbStatusStore.get().state).toBe('locked');
    expect(await g.userdb.unlockUserDb({ passphrase: secrets.passphrase })).toBe(true);
    expect(appNames(await g.userdb.getUserDb())).toEqual(['Protected App']);
  });
});

describe('the ask matches what the yes does: a database that changed state meanwhile asks again', () => {
  it('confirmed while the database is still opening, and the open ends `corrupt`: asked again as a restore, never parked in silence', async () => {
    const inner = createMemoryBackend();
    await inner.save(USERDB_FILE, torn());
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = true;
    const backend: PersistenceBackend = {
      kind: inner.kind,
      load: async (file) => {
        if (held) await gate;
        return inner.load(file);
      },
      save: (file, bytes) => inner.save(file, bytes),
    };
    const g = await graph(webWithBackend(backend));
    void g.userdb.bootUserDb();
    expect(g.userdb.userDbStatusStore.get().state).toBe('opening');
    const asked: boolean[] = [];

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Rescued App'), 'backup.snug', async ({ needsRestore }) => {
      asked.push(needsRestore);
      held = false;
      release();
      return true;
    });

    expect(asked).toEqual([false, true]);
    expect(result).toEqual({ outcome: 'replaced' });
    expect(appNames(await g.userdb.getUserDb())).toEqual(['Rescued App']);
  });

  it('asked as a restore ("nothing to lose"), and the database is open by the yes: asked again as a replacement, and a no keeps the data', async () => {
    const g = await ready(webWithBackend(createMemoryBackend()));
    g.userdb.userDbStatusStore.set({ state: 'load-failed', message: 'torn' });
    const asked: boolean[] = [];

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Ported App'), 'backup.snug', async ({ needsRestore }) => {
      asked.push(needsRestore);
      g.userdb.userDbStatusStore.set({ state: 'ready' });
      return needsRestore;
    });

    expect(asked).toEqual([true, false]);
    expect(result).toEqual({ outcome: 'declined' });
    expect(appNames(g.db)).toEqual(['Mine']);
  });
});

describe('the database could not open (AC 10): the three limits', () => {
  it('`unsupported` (a healthy file from a newer Snug) refuses in Settings with no prompt, and nothing is written', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, await tooNew());
    expect(g.userdb.userDbStatusStore.get().state).toBe('unsupported');
    await renderApp(g);
    const before = stored(backend);

    const input = pick(fileOf(await donorBytes('Older Backup'), 'backup.snug'));
    await settleUntil(() => settingsNote() !== '', 'the refusal');

    expect(settingsNote()).toMatch(/newer version of Snug/);
    expect(g.openFile.openUserFileConfirmStore.get()).toBeNull();
    expect(restoreDialog()).toBeNull();
    expect(replaceDialog()).toBeNull();
    expect(g.userdb.userDbStatusStore.get().state).toBe('unsupported');
    expectUnwritten(backend, before);
    expect(input.value).toBe('');
  });

  it('`unsupported` refuses on the open-file route too, and `restoreUserDbFromBytes` itself will not overwrite it', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, await tooNew());
    const before = stored(backend);
    const confirm = vi.fn(async () => true);
    const backup = await donorBytes('Older Backup');

    await g.openFile.dispatchOpenedSnugFile(backup, '/Users/g/backup.snug', confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(g.openFile.openUserFileErrorStore.get()).toMatch(/newer version of Snug/);

    await expect(g.userdb.restoreUserDbFromBytes(backup)).rejects.toThrow(/newer version of Snug/);
    expect(g.userdb.userDbStatusStore.get().state).toBe('unsupported');
    expectUnwritten(backend, before);
  });

  it('no backend to write to (web): a restore is refused in Settings’ note, with no prompt, and nothing hangs', async () => {
    const g = await ready();
    await renderApp(g);
    act(() => {
      g.userdb.userDbStatusStore.set({ state: 'corrupt', quarantinedFile: 'user.snug.bak', message: 'unreadable' });
    });

    const input = pick(fileOf(await donorBytes('Rescued App'), 'backup.snug'));
    await settleUntil(() => settingsNote() !== '', 'the refusal');

    expect(settingsNote()).toMatch(/start fresh/);
    expect(g.openFile.openUserFileConfirmStore.get()).toBeNull();
    expect(restoreDialog()).toBeNull();
    expect(failureBanner()).toBeNull();
    expect(input.value).toBe('');
  });

  it('no backend to write to: the shared function settles with the refusal instead of parking', async () => {
    const g = await ready();
    g.userdb.userDbStatusStore.set({ state: 'load-failed', message: 'torn' });
    const confirm = vi.fn(async () => true);

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Rescued App'), 'backup.snug', confirm);

    expect(result).toEqual({ outcome: 'refused', message: expect.stringMatching(/cannot restore a backup/) });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('the states that render no Settings, on the shared function (AC 10)', () => {
  it('`locked` says "unlock first" and never prompts', async () => {
    const g = await ready();
    g.userdb.userDbStatusStore.set({ state: 'locked', message: 'protected' });
    const confirm = vi.fn(async () => true);

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Ported App'), 'backup.snug', confirm);

    expect(result).toEqual({ outcome: 'refused', message: expect.stringMatching(/unlock this Snug file first/) });
    expect(confirm).not.toHaveBeenCalled();
    expect(appNames(g.db)).toEqual(['Mine']);
  });

  it('`load-failed` prompts as a restore and restores', async () => {
    const inner = createMemoryBackend();
    let refuse = true;
    const backend: PersistenceBackend = {
      kind: inner.kind,
      load: async (file) => {
        if (refuse && file === USERDB_FILE) throw new Error('stored file "/Users/g/Snug/user.snug" is not a Snug file');
        return inner.load(file);
      },
      save: async (file, bytes) => {
        refuse = false;
        await inner.save(file, bytes);
      },
    };
    const g = await bootedOver(backend);
    expect(g.userdb.userDbStatusStore.get().state).toBe('load-failed');
    const confirm = vi.fn(async () => true);

    const result = await g.openFile.confirmThenReplaceUserFile(await donorBytes('Rescued App'), 'backup.snug', confirm);

    expect(confirm).toHaveBeenCalledWith({ path: 'backup.snug', needsRestore: true });
    expect(result).toEqual({ outcome: 'replaced' });
    expect(g.userdb.userDbStatusStore.get().state).toBe('ready');
    expect(appNames(await g.userdb.getUserDb())).toEqual(['Rescued App']);
  });

  it('a state that turns unreplaceable while the prompt is open fails after the confirm, and writes nothing', async () => {
    const backend = createMemoryBackend();
    const g = await booted(backend, torn());
    const before = stored(backend);
    const confirm = vi.fn(async () => {
      g.userdb.userDbStatusStore.set({ state: 'unsupported', foundVersion: 9999, message: 'newer' });
      return true;
    });

    await expect(g.openFile.confirmThenReplaceUserFile(await donorBytes('Rescued App'), 'backup.snug', confirm)).rejects.toThrow(
      /newer version of Snug/,
    );
    expect(confirm).toHaveBeenCalledTimes(1);
    expectUnwritten(backend, before);
  });

  it('bytes that are not a user file are refused before any prompt, whoever calls', async () => {
    const g = await ready();
    const confirm = vi.fn(async () => true);

    const result = await g.openFile.confirmThenReplaceUserFile(new TextEncoder().encode(bundleText()), 'weather.snug', confirm);

    expect(result).toEqual({ outcome: 'refused', message: expect.stringMatching(/not a Snug file/i) });
    expect(confirm).not.toHaveBeenCalled();
    expect(appNames(g.db)).toEqual(['Mine']);
  });
});
