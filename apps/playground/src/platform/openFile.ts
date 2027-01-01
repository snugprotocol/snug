// openFile.ts — the `.snug` open-with routing seam (TASK-20260812 Decision 8, P0
// amendment 12). The (bytes, path) pair arrives from OS argv / open events, so it is
// UNTRUSTED until proven to be a real user file: flag-shaped strings, URL-shaped
// strings, wrong extensions, and magic-less bytes are all inert — no dialog, no side
// effect. Only sqlite-magic bytes reach the confirm, and only a confirmed open
// reaches `importUserFile` (which arms the F15 endpoint re-confirmation). No silent
// import, ever.
//
// ONE CONFIRM-THEN-REPLACE FOR EVERY FILE-IMPORT ROUTE (TASK-20261231-hardening S5). The
// gates above are for OS input, and silent on purpose. What comes AFTER them — may this
// file replace the database at all, the ask, restore-or-import — is
// `confirmThenReplaceUserFile`, and Settings' "import snug file" calls the same function
// with the file the user picked. Settings used to call `importUserFile` directly and
// replaced the whole database without asking.
//
// TWO KINDS OF `.snug` SINCE TASK-20260904 (ADR-0063 §2/§6). A `.snug` file is either a
// USER FILE (SQLite bytes, or a `SNUGENC1` container) or an APP BUNDLE (JSON). The
// platform seat delivers bytes+path for either; `dispatchOpenedSnugFile` sniffs the
// FIRST BYTES (`sniffSnugFile`, the one reader every importer shares) and routes: a user
// file to the unchanged confirm-then-replace flow below, a bundle to the "shared with
// you" shelf (an opened attachment IS the explicit act, so it is kept) and its preview.
// The two can never cross: a bundle has no SQLite magic, so `isUserFilePayload` refuses
// it before any confirm; a user file starts with a byte that is not `{`.

import { importUserFile } from '../state/sync.js';
import { isEncryptedContainer, sniffSnugFile, unwrapUserFile } from '@snugprotocol/db';
import { receiveSharedBundle, sharedInboxNoteStore, sharedOpenRequestStore } from '../share/sharedInbox.js';
import { receiveShareLinkUrl, type ShareLinkFailure } from '../share/receiveShareLink.js';

import { restoreUserDbFromBytes, userDbLeftOpening, userDbNeedsRestore, userDbReplaceRefusal } from '../state/userdb.js';
import { createStore, type Store } from '../state/store.js';
import { getPlatform } from './platform.js';

// The import gate wants a real user file: plain SQLite bytes, or a protected
// `SNUGENC1` container (ADR-0043). Deliberately narrower than the db package's
// `looksComplete`, which also admits the sync-sidecar envelope.
const SQLITE_MAGIC = 'SQLite format 3' + String.fromCharCode(0);

const hasSqliteMagic = (bytes: Uint8Array): boolean => {
  if (bytes.length < SQLITE_MAGIC.length) return false;
  for (let i = 0; i < SQLITE_MAGIC.length; i++) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
};

/**
 * Without this, double-clicking a PROTECTED `.snug` was silently inert: no dialog, no
 * error, nothing — the single worst way to fail, because the user cannot tell a broken
 * app from a broken file.
 */
const isUserFilePayload = (bytes: Uint8Array): boolean => hasSqliteMagic(bytes) || isEncryptedContainer(bytes);

/**
 * A plausible user-file path: not flag-shaped, not URL-shaped, and named `.snug`
 * (desktop convention) or `.sqlite` (the web export's name).
 */
// `.snug.json` (T4 AC6): the artifact export wrapper — the artifact `downloads` allowlist
// has no `.snug`, so a file exported from a Claude artifact arrives under this name.
const looksLikeUserFilePath = (path: string): boolean =>
  !path.startsWith('-') && !/^[a-z][a-z0-9+.-]*:\/\//i.test(path) && /\.(snug|sqlite|snug\.json)$/i.test(path);

/** What Settings says for a picked file that is no kind of Snug file; the shared function says it for bytes that are not a user file. */
export const NOT_A_SNUG_FILE = 'that file is not a Snug file — nothing was replaced';

/** The ask both routes make: which file, and whether it is a rescue or a replacement. */
export type UserFileReplaceConfirm = (info: { path: string; needsRestore: boolean }) => Promise<boolean>;

/**
 * How a confirm-then-replace ended. `refused` is decided BEFORE the ask and carries the
 * sentence to show; a failure AFTER a confirmed ask is thrown instead, because by then the
 * surface that started it may be gone (Settings unmounts when the database reopens) — the
 * caller routes it to `openUserFileErrorStore`.
 */
export type UserFileReplaceResult =
  | { outcome: 'replaced' }
  | { outcome: 'declined' }
  | { outcome: 'refused'; message: string };

/**
 * THE ONE CONFIRM-THEN-REPLACE (TASK-20261231-hardening S5): every route that replaces the
 * user's database with a file they picked goes through here — the open-file seam after its
 * untrusted-input gates, and Settings' "import snug file". `name` is what the ask shows:
 * the OS path on the open-file route, the picked file's name in Settings.
 *
 * Nothing is replaced until `confirm` resolves true. Before the ask, three things refuse
 * with no prompt at all: bytes that are not a user file (junk never earns a replace
 * prompt, whoever calls), and a database in a state a picked file may not replace —
 * `userDbReplaceRefusal` owns that table (locked; written by a newer Snug; a restore this
 * platform cannot make safely).
 *
 * THE ASK MATCHES WHAT THE YES DOES. "Replace, your data will be overwritten" and "restore,
 * there is nothing to lose" are different questions. The database may change state while one
 * is on screen — a boot open still running, a retry that landed — so after a yes the state is
 * read again once it is settled, and if the answer was to the other question, it is asked anew.
 *
 * TWO FAILURE MODES MUST REACH THE USER (whole-surface review finding 5). A file that
 * passes the magic check can still be rejected downstream (BAD_IMPORT for
 * magic-valid-but-unopenable bytes or a too-new schema version, TOO_LARGE past the
 * cap). Those used to be unhandled rejections with ZERO UI — the double-click did
 * nothing and said nothing. They reject here, and each caller catches.
 *
 * AND the database may not be open at all. `importUserFile` awaits `getUserDb()`,
 * which never resolves while the status is corrupt/load-failed — precisely the state
 * a user is in when they reach for a backup. So when the db needs rescuing, this
 * routes to `restoreUserDbFromBytes` (which writes the backup and re-runs the real
 * open) instead of parking forever on a promise that cannot settle.
 */
export async function confirmThenReplaceUserFile(
  bytes: Uint8Array,
  name: string,
  confirm: UserFileReplaceConfirm,
): Promise<UserFileReplaceResult> {
  if (!isUserFilePayload(bytes)) return { outcome: 'refused', message: NOT_A_SNUG_FILE };
  // A LOCKED database cannot import (importUserFile awaits getUserDb(), which never
  // resolves while locked) and must not be offered restore-from-backup either — that
  // would answer a forgotten passphrase by overwriting good data. Say so and stop; the
  // same for every other state the table refuses.
  const refusal = userDbReplaceRefusal();
  if (refusal !== undefined) return { outcome: 'refused', message: refusal };
  let needsRestore: boolean;
  do {
    needsRestore = userDbNeedsRestore();
    if (!(await confirm({ path: name, needsRestore }))) return { outcome: 'declined' };
    await userDbLeftOpening();
    const refusalNow = userDbReplaceRefusal();
    if (refusalNow !== undefined) throw new Error(refusalNow);
  } while (userDbNeedsRestore() !== needsRestore);
  // Copy into a fresh ArrayBuffer-backed view — importUserFile wants an ArrayBuffer
  // and the incoming view may sit on a shared/offset buffer.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  if (needsRestore) {
    await restoreUserDbFromBytes(new Uint8Array(buffer));
  } else {
    await importUserFile({ arrayBuffer: () => Promise.resolve(buffer) });
  }
  return { outcome: 'replaced' };
}

/**
 * Routes an OS-opened file into the import flow — the untrusted-input gates first (both
 * silent: a path or payload that is not a user file's is inert), then the one
 * confirm-then-replace. A refusal reaches the user through the banner store.
 */
export async function handleOpenedUserFile(bytes: Uint8Array, path: string, confirm: UserFileReplaceConfirm): Promise<void> {
  if (!looksLikeUserFilePath(path)) return;
  if (!isUserFilePayload(bytes)) return;
  const result = await confirmThenReplaceUserFile(bytes, path, confirm);
  if (result.outcome === 'refused') openUserFileErrorStore.set(result.message);
}

export interface OpenUserFileConfirm {
  path: string;
  /** True when the db cannot open, so the dialog says "restore" rather than "replace". */
  needsRestore: boolean;
  resolve: (confirmed: boolean) => void;
}

/**
 * The failure of an open-file import, for the App-level banner; null when nothing
 * failed. Without this, BAD_IMPORT/TOO_LARGE rejections were unhandled promise
 * rejections and the double-click silently did nothing (finding 5).
 */
export const openUserFileErrorStore: Store<string | null> = createStore<string | null>(null);

/** Dismiss the banner. */
export function clearOpenUserFileError(): void {
  openUserFileErrorStore.set(null);
}

/** Pending replace-confirm the App-level dialog renders; null when nothing is parked. */
export const openUserFileConfirmStore: Store<OpenUserFileConfirm | null> = createStore<OpenUserFileConfirm | null>(
  null,
);

/**
 * The dialog-backed confirm: parks until the user decides in OpenUserFileConfirmDialog.
 * Exported for Settings' import — the in-page dialog, never a native `confirm()`: the host
 * kit runs inside a sandboxed frame, where a native prompt is not available.
 */
export const confirmViaDialog: UserFileReplaceConfirm = (info) => {
  return new Promise((resolve) => {
    // A second open while one is parked declines the first — never two stacked prompts.
    openUserFileConfirmStore.get()?.resolve(false);
    openUserFileConfirmStore.set({ path: info.path, needsRestore: info.needsRestore, resolve });
  });
};

/** The dialog's decision handler. No-op when nothing is pending. */
export function resolveOpenUserFileConfirm(confirmed: boolean): void {
  const pending = openUserFileConfirmStore.get();
  if (pending === null) return;
  openUserFileConfirmStore.set(null);
  pending.resolve(confirmed);
}

/**
 * An opened APP BUNDLE (ADR-0063 §6): parse at the boundary, keep it on the shelf (the
 * double-click is the explicit act), and ask App.tsx to open the preview. A refusal
 * (too large, not a bundle, invalid, shelf full) reaches the user through the same
 * banner store a refused user-file import uses — never a silent nothing.
 */
export async function handleOpenedBundle(bytes: Uint8Array, path: string): Promise<void> {
  if (!looksLikeUserFilePath(path)) return;
  const text = new TextDecoder().decode(bytes);
  const result = await receiveSharedBundle(text, { source: 'file', persist: true });
  if (!result.ok) {
    const reason =
      result.reason === 'shelf-full'
        ? (result.detail ?? 'your shared shelf is full')
        : result.reason === 'too-large'
          ? 'that shared app file is larger than Snug accepts'
          : result.reason === 'not-a-bundle' || result.reason === 'not-json'
            ? 'that file is not a Snug user file or a shared app'
            : `that shared app file is not valid: ${result.detail ?? 'unknown issue'}`;
    openUserFileErrorStore.set(reason);
    return;
  }
  sharedInboxNoteStore.set(null);
  sharedOpenRequestStore.set(result.entry.bundleId);
}

/**
 * An opened `snug-user-file/1` WRAPPER (TASK-20260905-binding-a-artifacts AC6): the artifact
 * export. Unwrapped by the db package's one reader — sha verified AND the payload re-sniffed
 * as a user file (a wrapper around a bundle or around arbitrary bytes is refused by name,
 * never handed to the replace confirm) — then the unwrapped bytes take the unchanged
 * confirm-then-replace flow.
 */
export async function handleOpenedWrapper(bytes: Uint8Array, path: string, confirm: UserFileReplaceConfirm): Promise<void> {
  if (!looksLikeUserFilePath(path)) return;
  let unwrapped: Uint8Array;
  try {
    unwrapped = await unwrapOpenedWrapper(bytes);
  } catch (err) {
    openUserFileErrorStore.set(err instanceof Error ? err.message : String(err));
    return;
  }
  await handleOpenedUserFile(unwrapped, path, confirm);
}

/**
 * The ONE unwrap for an opened export wrapper, shared by the open-file route and the
 * settings importer: the db package's reader (sha verified, payload re-sniffed as a user
 * file), a refusal turned into the one readable sentence both surfaces show.
 */
export async function unwrapOpenedWrapper(bytes: Uint8Array): Promise<Uint8Array> {
  const result = await unwrapUserFile(new TextDecoder().decode(bytes));
  if (!result.ok) throw new Error(`that Snug export could not be opened — ${result.detail}`);
  return result.bytes;
}

/** The kind-dispatcher above the handlers — the ONE place a `.snug` file is told apart. */
export function dispatchOpenedSnugFile(bytes: Uint8Array, path: string, confirm: UserFileReplaceConfirm): Promise<void> {
  const kind = sniffSnugFile(bytes);
  if (kind === 'app-bundle') return handleOpenedBundle(bytes, path);
  if (kind === 'user-file-wrapper') return handleOpenedWrapper(bytes, path, confirm);
  return handleOpenedUserFile(bytes, path, confirm);
}

/** App boot: route the platform's open-file events through the sniff, the gates and the confirm dialog. Web: no seam, no-op. */
export function registerPlatformOpenFile(): void {
  getPlatform().onOpenSnugFile?.((bytes, path) => {
    openUserFileErrorStore.set(null);
    // The catch is load-bearing (finding 5): a rejected import here used to be an
    // unhandled promise rejection with no UI whatsoever — the button did nothing.
    void dispatchOpenedSnugFile(bytes, path, confirmViaDialog).catch((err: unknown) => {
      openUserFileErrorStore.set(err instanceof Error ? err.message : String(err));
    });
  });
  // ADR-0064: a `snug://s/<id>#<key>` share link delivered by the OS. Same act as the
  // web `/s/:id` page — fetch, decrypt, shelf-in-memory, open the preview — and every
  // refusal reaches the same banner. Web: no seam, no-op.
  getPlatform().onOpenShareLink?.((url) => {
    openUserFileErrorStore.set(null);
    void receiveShareLinkUrl(url)
      .then((result) => {
        if (result.ok) {
          sharedOpenRequestStore.set(result.bundleId);
          return;
        }
        openUserFileErrorStore.set(SHARE_LINK_FAILURE_COPY[result.reason]);
      })
      .catch((err: unknown) => {
        openUserFileErrorStore.set(err instanceof Error ? err.message : String(err));
      });
  });
}

const SHARE_LINK_FAILURE_COPY: Record<ShareLinkFailure, string> = {
  'bad-link': 'that is not a Snug share link',
  'no-relay': 'share links are not available in this build',
  gone: 'that share link has expired or was revoked',
  unreachable: 'could not reach the share relay',
  'bad-key': 'that share link is damaged — ask the sender to copy it again',
  invalid: 'the shared app behind that link cannot be opened',
  'shelf-full': 'your shared shelf is full — install or dismiss an app first',
};
