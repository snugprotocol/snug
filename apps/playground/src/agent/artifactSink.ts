// artifactSink.ts — WHERE an artifact_write lands (child 3, plan F4/F9). Every chat
// surface owns a sink that pins the target app HOST-SIDE (the tool schema carries no
// app id — the model never chooses the target):
//   per-app chat  → pinned to that app; every write is a new version of it.
//   builder thread → the thread's first write installs a NEW app and pins it; later
//                    writes in the same thread version that app. New app = new thread
//                    (the defined escape hatch).
// Works identically for byok/local (tool runs in-page) and subscription mode (the
// client fetches the artifact HTML on the SSE event and pushes it through the same
// sink — the user DB is the source of truth in every mode).
//
// ONE REQUEST, ONE PROVEN VERSION (TASK-20261221-proven-updates AC4). A turn that changes an app
// that EXISTED before the turn does not write the file at all while it runs: the sink opens a
// DRAFT (`beginDraft`), every write and edit of the turn lands on it, and `commit()` is the only
// way to a version — static checks, the start-up check (`verify`, the rehearsal — injected, so
// this module owns no frame), then ONE `saveAppVersion`. A draft the checks hold is returned,
// typed and by name, with the file untouched. What that buys: the Versions list gains one entry
// per request (five are kept, so one per edit would evict the user's real history), and no
// half-finished state is ever the running version. The rules of the commit, each pinned by a
// row in `appDraft.test.ts`:
//   - `saveAppVersion` ONLY. An app deleted mid-turn is refused by name, never re-installed.
//   - Commits of one app are serialised in ONE module-level queue: two threads have two sinks.
//   - A base version that moved (another thread, the versions panel, an update) → the draft's
//     edit ledger is replayed onto the new base and rehearsed again; refused only when the
//     replay does not fit. A whole-file write cannot be replayed.
//   - A runtime contract written mid-turn is STAGED and saved with the version.
//   - A stopped turn saves nothing.
// A turn that CREATES the app opens no draft and writes every version as before.

import type { UserDb } from '@snugprotocol/db';
import { CDN_ALLOWLIST, type RuntimeContract } from '@snugprotocol/protocol';

import { onAppVersionChanged } from '../state/appVersionChanged.js';
import { deriveDisplayName } from '../state/library.js';
import { getUserDb } from '../state/userdb.js';
import { applyEdits, type EditOp } from './edits.js';

export interface ArtifactWriteResult {
  /** User-DB app id (the runnable /run/:id identity). */
  id: string;
  displayName: string;
  version: number;
}

/**
 * What the start-up check found — `run/rehearse.ts`'s answer, declared here because the sink is
 * the seam's owner. Every line is app output the rehearsal has already clamped and stripped; it
 * is still untrusted. `report` is the same lines fenced as data, the only form a model is given.
 */
export type UpdateVerdict =
  | { verdict: 'boots'; warnings: readonly string[] }
  | { verdict: 'fails'; reasons: readonly string[]; warnings: readonly string[]; report: string }
  /** No judgement could be reached — commit: the check protects an update, it never strands one. */
  | { verdict: 'unverified'; cause: string; warnings: readonly string[] };

export interface VerifyUpdateInput {
  appId: string;
  candidateHtml: string;
  /** The version the candidate would replace: rehearsed only when the candidate fails. */
  baselineHtml: string;
  signal?: AbortSignal;
}

export type VerifyUpdate = (input: VerifyUpdateInput) => Promise<UpdateVerdict>;

/**
 * Why a draft was not installed. The model can repair the first three (slice 6's repair rounds
 * read `kind`); the rest are facts about the world the turn cannot change.
 */
export type DraftHoldKind =
  | 'start-up'
  | 'incomplete-document'
  | 'script-origin'
  | 'app-deleted'
  | 'base-moved'
  | 'stopped'
  | 'save-failed';

/**
 * The holds a model can repair: each is about the candidate's own code. After one of these the
 * draft STAYS OPEN — the turn may apply more to it and commit again (slice 6's repair rounds, AC5);
 * nothing was saved, so the request still ends in at most one version. Every other hold closes it.
 */
export const REPAIRABLE_HOLD_KINDS: readonly DraftHoldKind[] = ['start-up', 'incomplete-document', 'script-origin'];

export interface DraftHold {
  kind: DraftHoldKind;
  /** One host-written sentence a person can act on. Plain text — never rendered as markup. */
  message: string;
  /** `start-up` only: the clamped reasons, as plain lines. Untrusted app output. */
  reasons?: readonly string[];
  /** `start-up` only: those lines fenced as data-not-instructions — the ONLY form a model is given. */
  report?: string;
}

export type DraftCommitResult =
  | { status: 'committed'; artifact: ArtifactWriteResult; proof: 'boots' | 'unverified'; warnings: readonly string[] }
  /** Nothing to save: the turn applied nothing, or its edits netted to the code already in the file. */
  | { status: 'unchanged' }
  | { status: 'held'; hold: DraftHold };

/** One turn's working copy of an app that existed before the turn. */
export interface AppDraft {
  readonly appId: string;
  readonly displayName: string;
  /**
   * The version of the file this draft was opened on — what `html()` answered before any edit.
   * The turn's first call shows the DRAFT, so its heading names this version, never the one a
   * surface gathered a moment earlier (TASK-20261221-proven-updates slice 14). Optional: a draft
   * that is not this module's (a test's recorder) may not state it.
   */
  readonly baseVersion?: number;
  /** The draft's text now — what an edit or a read in this turn sees. */
  html(): string;
  /**
   * Replace the draft's text. With `edits` (the tool's own input, already applied by the caller
   * to produce `next`) the step can be replayed on a moved base; without, it is a whole-file
   * write, which cannot. `title` is a whole-file write's name for the version.
   */
  apply(next: string, step?: { edits?: readonly EditOp[]; title?: string }): void;
  /** A runtime contract written mid-turn: saved with the version at the commit, never before. */
  stageContract(contract: RuntimeContract): void;
  /**
   * The ONE path to a version. Never throws. A hold the model can repair (`REPAIRABLE_HOLD_KINDS`)
   * leaves the draft open for more edits and another commit; after anything else — a version
   * saved, nothing to save, any other hold, `discard` — a further call is `unchanged`.
   */
  commit(options?: { signal?: AbortSignal }): Promise<DraftCommitResult>;
  /** A stopped turn: the draft is dropped and can no longer commit. */
  discard(): void;
}

export interface ArtifactSink {
  write(html: string, title?: string): Promise<ArtifactWriteResult>;
  /**
   * Open this turn's draft — BEFORE the turn, never mid-turn. Answers `undefined` when the
   * target app does not exist yet: that turn creates it and writes every version as before.
   * Optional so a sink without the seam (a test's recorder) keeps writing directly.
   */
  beginDraft?(): Promise<AppDraft | undefined>;
  /**
   * The app id every write/tool call in this surface targets. For a builder thread this
   * MINTS (and latches) the id before the first write, so schema/doc tools can run
   * schema-first — the eventual first artifact write installs under the same id.
   */
  ensureTargetId(): Promise<string>;
}

export interface CreateAppTargetSinkOptions {
  /** Per-app chat: the app every write versions. Absent → builder-thread rule. */
  pinnedAppId?: string;
  /**
   * Durable builder-thread pin (review F10): the app id the thread's row already
   * records. A resumed thread versions the SAME app instead of installing a duplicate.
   */
  initialTargetId?: string;
  /** Fired when a write INSTALLS (v1) — the caller persists the thread→app pin. */
  onInstall?: (appId: string) => void;
  /** Injectable for tests; defaults to the page user DB. */
  getDb?: () => Promise<UserDb>;
  /**
   * The start-up check a draft must pass before it is saved (`run/rehearse.ts` in the page).
   * Absent — or throwing — means commit, unverified: the check is a quality signal, never a gate
   * that can strand an update.
   */
  verify?: VerifyUpdate;
}

// ------------------------------------------------------------------ the commit queue

/** One chain per app, module-level: every sink of every thread commits an app through it. */
const commitQueues = new Map<string, Promise<unknown>>();

function enqueueCommit<T>(appId: string, task: () => Promise<T>): Promise<T> {
  const previous = commitQueues.get(appId) ?? Promise.resolve();
  const next = previous.then(task, task);
  // The stored tail never rejects (a failed commit must not jam the next) and is dropped when idle.
  const tail: Promise<unknown> = next.then(
    () => undefined,
    () => undefined,
  );
  commitQueues.set(appId, tail);
  void tail.then(() => {
    if (commitQueues.get(appId) === tail) commitQueues.delete(appId);
  });
  return next;
}

// ------------------------------------------------------------------ static checks

/** A base that moves this many times under one commit is not going to hold still. */
const MAX_BASE_REPLAYS = 3;

const HTML_OPEN = /<html[\s>]/i;
const HTML_CLOSE = /<\/html\s*>/i;

/** A whole document: an `<html>` that is closed again. A write cut off mid-file has no close. */
function isCompleteDocument(html: string): boolean {
  const open = HTML_OPEN.exec(html);
  return open !== null && HTML_CLOSE.test(html.slice(open.index));
}

const ALLOWED_SCRIPT_ORIGINS: ReadonlySet<string> = new Set(CDN_ALLOWLIST);
/** A base no real origin equals, so a relative `src` resolves to it and reads as "not external". */
const NO_ORIGIN = 'https://relative.invalid';

/** The http(s) origins the document's `<script src>` elements name. DOM-parsed, never a regex over markup. */
function externalScriptOrigins(html: string): Set<string> {
  const origins = new Set<string>();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const script of doc.querySelectorAll('script[src]')) {
    let url: URL;
    try {
      url = new URL(script.getAttribute('src') ?? '', NO_ORIGIN);
    } catch {
      continue; // not a URL: the frame cannot load it either
    }
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== NO_ORIGIN) origins.add(url.origin);
  }
  return origins;
}

const held = (kind: DraftHoldKind, message: string, more: Pick<DraftHold, 'reasons' | 'report'> = {}): DraftCommitResult => ({
  status: 'held',
  hold: { kind, message, ...more },
});

/** One line of plain text, for a sentence the host writes around a value it did not author. */
const oneLine = (text: string, max = 200): string => {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * The checks that need no frame, both RELATIVE like the rehearsal's rule (AC3): a candidate is
 * held only for what the version it replaces does not also show, so no app is stranded by a
 * check its own current code would fail.
 */
function staticHold(candidate: string, base: string): DraftCommitResult | undefined {
  if (!isCompleteDocument(candidate) && isCompleteDocument(base)) {
    return held('incomplete-document', 'not installed — the new version is not a complete HTML document (it may have been cut off)');
  }
  const known = externalScriptOrigins(base);
  const fresh = [...externalScriptOrigins(candidate)].filter((origin) => !ALLOWED_SCRIPT_ORIGINS.has(origin) && !known.has(origin));
  if (fresh.length > 0) {
    const named = fresh.slice(0, 3).map((origin) => oneLine(origin, 120)).join(', ');
    return held(
      'script-origin',
      `not installed — the new version loads a script from ${named}, and an app may only load scripts from ${CDN_ALLOWLIST.join(', ')}`,
    );
  }
  return undefined;
}

type DraftStep = { kind: 'write' } | { kind: 'edit'; edits: readonly EditOp[] };

/** Re-apply the turn's edits to a base that moved. A whole-file write, or an edit that no longer fits, cannot be. */
function replaySteps(base: string, steps: readonly DraftStep[]): string | undefined {
  let html = base;
  for (const step of steps) {
    if (step.kind === 'write') return undefined;
    const applied = applyEdits(html, step.edits);
    if (!applied.ok) return undefined;
    html = applied.html;
  }
  return html;
}

export function createAppTargetSink(options: CreateAppTargetSinkOptions = {}): ArtifactSink {
  const getDb = options.getDb ?? getUserDb;
  /**
   * Builder-thread target id, latched SYNCHRONOUSLY on first need (umbrella review
   * minor 7): concurrent writes racing an unpinned sink must not install two apps.
   * The id may exist BEFORE the app row does (schema-first building); the first
   * artifact write then installs under it, and any writer that finds no row after the
   * await installs synchronously — later continuations see the row and version it.
   */
  let threadTargetId: Promise<string> | undefined =
    options.initialTargetId !== undefined ? Promise.resolve(options.initialTargetId) : undefined;

  const ensureThreadTargetId = (): Promise<string> => {
    threadTargetId ??= Promise.resolve(crypto.randomUUID());
    return threadTargetId;
  };

  return {
    ensureTargetId() {
      if (options.pinnedAppId !== undefined) return Promise.resolve(options.pinnedAppId);
      return ensureThreadTargetId();
    },

    /**
     * WHY THERE IS NO CONNECTION WORK HERE (P2 fold).
     *
     * The first cut of P2 scanned a `reply` option for the build's
     * `connection_requirement` directive and gated the save on it. That could never work,
     * and the review proved it by execution: `artifact_write` is a MID-TURN TOOL CALL, but
     * the KB instructs the model to emit the directive AFTER the app write, as the closing
     * fenced block of its reply. The reply text — and therefore the directive — does not
     * exist when `write()` runs. The option was consequently never passed by any of the
     * three production callers, `declared` was structurally always undefined, and the gate
     * refused EVERY connected build.
     *
     * So the declaration moved to where the reply actually exists: the post-turn
     * finalizer, `finalizeConnectionDeclaration` in connectionPipeline.ts, called from the
     * same seam that already scans for the v3 `auth_wizard` directive. `write()` is back to
     * what it has always been — the place an app version lands — and it saves the user's
     * HTML unconditionally.
     */
    async write(html, title) {
      const db = await getDb();
      const targetId = options.pinnedAppId ?? (await ensureThreadTargetId());

      const existing = db.getApp(targetId);
      if (existing !== undefined) {
        const meta = db.saveAppVersion(targetId, html, title);
        // The user's own edit: new code never inherits a schedule's consent to change this app's
        // data on its own — the one fan-out takes it away (TASK-20261010-host-broker Gate 5, A2).
        onAppVersionChanged(db, targetId, meta.version, 'own', new Date().toISOString());
        const record = db.getApp(targetId);
        return { id: targetId, displayName: record?.displayName ?? existing.displayName, version: meta.version };
      }
      // No row yet (fresh builder thread, schema-first pre-pin, or a pinned chat
      // alongside a never-installed preview): install UNDER the target id so chat,
      // schema, docs, and app all agree on identity. Synchronous after the awaits
      // above, so a concurrent second write sees the row and versions it.
      const installed = db.installApp({ appId: targetId, displayName: deriveDisplayName(html, title), html });
      // The same fan-out a new version rings (carried from slice 4's verification): a view that
      // shows "app not found" for this id re-reads the file on it, whichever thread built the app.
      onAppVersionChanged(db, installed.appId, 1, 'own', new Date().toISOString());
      options.onInstall?.(installed.appId);
      return { id: installed.appId, displayName: installed.displayName, version: 1 };
    },

    async beginDraft() {
      const db = await getDb();
      // An unpinned thread that has minted no id has no app; asking must not mint one.
      if (options.pinnedAppId === undefined && threadTargetId === undefined) return undefined;
      const appId = options.pinnedAppId ?? (await ensureThreadTargetId());
      const app = db.getApp(appId);
      const opened = app === undefined ? undefined : db.getAppHtml(appId);
      if (app === undefined || opened === undefined) return undefined;

      let base = { version: app.currentVersion, html: opened };
      let current = opened;
      let title: string | undefined;
      let contract: RuntimeContract | undefined;
      const steps: DraftStep[] = [];
      let closed = false;

      const save = async (signal: AbortSignal | undefined): Promise<DraftCommitResult> => {
        // Read through a function: the signal can fire across the rehearsal's await.
        const stopped = (): boolean => signal?.aborted === true;
        if (stopped()) return held('stopped', 'not installed — the turn was stopped');
        for (let replays = 0; ; ) {
          const live = db.getApp(appId);
          if (live === undefined) return held('app-deleted', 'not installed — this app was deleted while the change was being made');
          let candidate = current;
          if (live.currentVersion !== base.version) {
            const moved = db.getAppHtml(appId);
            const replayed = moved === undefined || replays >= MAX_BASE_REPLAYS ? undefined : replaySteps(moved, steps);
            if (moved === undefined || replayed === undefined) {
              return held('base-moved', 'not installed — the app changed while this request was running, and the change no longer fits the new version');
            }
            replays += 1;
            base = { version: live.currentVersion, html: moved };
            current = replayed;
            candidate = replayed;
          }
          if (candidate === base.html) {
            // Nothing to version. A contract the turn wrote still lands — on the code it describes.
            if (contract !== undefined) db.putRuntimeContract(appId, live.currentVersion, contract);
            return { status: 'unchanged' };
          }
          const refused = staticHold(candidate, base.html);
          if (refused !== undefined) return refused;

          let verdict: UpdateVerdict = { verdict: 'unverified', cause: 'not-run', warnings: [] };
          if (options.verify !== undefined) {
            try {
              verdict = await options.verify({ appId, candidateHtml: candidate, baselineHtml: base.html, ...(signal !== undefined ? { signal } : {}) });
            } catch {
              // A check that fell over proves nothing either way.
            }
          }
          if (stopped()) return held('stopped', 'not installed — the turn was stopped');
          if (verdict.verdict === 'fails') {
            const first = verdict.reasons[0];
            return held('start-up', `not installed — the new version failed its start-up check${first !== undefined ? `: ${first}` : ''}`, {
              reasons: verdict.reasons,
              report: verdict.report,
            });
          }
          // The rehearsal awaited: re-read the base before the one synchronous save.
          const now = db.getApp(appId);
          if (now === undefined) return held('app-deleted', 'not installed — this app was deleted while the change was being made');
          if (now.currentVersion !== base.version) continue; // moved under the rehearsal: replay and rehearse again
          const meta = db.saveAppVersion(appId, candidate, title, undefined, contract !== undefined ? { contract } : undefined);
          // The user's own edit: new code never inherits a schedule's consent (the one fan-out).
          onAppVersionChanged(db, appId, meta.version, 'own', new Date().toISOString());
          return {
            status: 'committed',
            artifact: { id: appId, displayName: db.getApp(appId)?.displayName ?? now.displayName, version: meta.version },
            proof: verdict.verdict,
            warnings: verdict.warnings,
          };
        }
      };

      return {
        appId,
        displayName: app.displayName,
        baseVersion: app.currentVersion,
        html: () => current,
        apply(next, step) {
          if (closed) throw new Error('this turn’s draft is closed');
          current = next;
          if (step?.edits !== undefined) {
            steps.push({ kind: 'edit', edits: step.edits });
          } else {
            steps.push({ kind: 'write' });
            if (step?.title !== undefined) title = step.title;
          }
        },
        stageContract(next) {
          if (closed) throw new Error('this turn’s draft is closed');
          contract = next;
        },
        commit(commitOptions) {
          if (closed) return Promise.resolve({ status: 'unchanged' });
          closed = true;
          if (steps.length === 0 && contract === undefined) return Promise.resolve({ status: 'unchanged' });
          return enqueueCommit(appId, async () => {
            let result: DraftCommitResult;
            try {
              result = await save(commitOptions?.signal);
            } catch (err) {
              result = held('save-failed', `not installed — the new version could not be saved: ${oneLine(err instanceof Error ? err.message : String(err))}`);
            }
            // Nothing was saved and the fault is in the candidate's own code: the turn may repair it.
            if (result.status === 'held' && REPAIRABLE_HOLD_KINDS.includes(result.hold.kind)) closed = false;
            return result;
          });
        },
        discard() {
          closed = true;
        },
      };
    },
  };
}
