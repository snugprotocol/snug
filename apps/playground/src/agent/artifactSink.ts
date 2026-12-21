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

import type { UserDb } from '@snugprotocol/db';

import { onAppVersionChanged } from '../state/appVersionChanged.js';
import { deriveDisplayName } from '../state/library.js';
import { getUserDb } from '../state/userdb.js';

export interface ArtifactWriteResult {
  /** User-DB app id (the runnable /run/:id identity). */
  id: string;
  displayName: string;
  version: number;
}

export interface ArtifactSink {
  write(html: string, title?: string): Promise<ArtifactWriteResult>;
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
      options.onInstall?.(installed.appId);
      return { id: installed.appId, displayName: installed.displayName, version: 1 };
    },
  };
}

/**
 * The demo brain's refusal, by name (TASK-20261221-proven-updates AC10): the tool result its
 * script receives, and the reply the chat shows in place of the script's sign-off.
 */
export const DEMO_OVERWRITE_REFUSAL =
  'the demo brain only builds new apps — it never changes one that already exists, so this app was not changed. connect a brain to change it.';

export interface DemoOverwriteGuard {
  /** Whether the turn now writing runs on the demo brain — the builder's own per-send stamp. */
  isDemoTurn: () => boolean;
  /** Told once per refused write, so the turn's reply can say what happened. */
  onRefused?: () => void;
  /** Injectable for tests; defaults to the page user DB (the inner sink's own default). */
  getDb?: () => Promise<UserDb>;
}

/**
 * THE DEMO BRAIN NEVER OVERWRITES AN APP (AC10). Its script writes the same tiny oracle whatever
 * was asked, so beside an app that already exists a write is never the change the user wanted:
 * a demo turn's write to an EXISTING target is refused — thrown, which the tool loop hands back
 * to the script as data — and nothing is saved. A first build (no app under the target yet) and
 * every non-demo turn pass straight through, so the wrapper changes nothing else.
 */
export function refuseDemoOverwrite(sink: ArtifactSink, guard: DemoOverwriteGuard): ArtifactSink {
  const getDb = guard.getDb ?? getUserDb;
  return {
    ensureTargetId: () => sink.ensureTargetId(),
    async write(html, title) {
      if (guard.isDemoTurn()) {
        const targetId = await sink.ensureTargetId();
        const db = await getDb();
        if (db.getApp(targetId) !== undefined) {
          guard.onRefused?.();
          throw new Error(DEMO_OVERWRITE_REFUSAL);
        }
      }
      return sink.write(html, title);
    },
  };
}
