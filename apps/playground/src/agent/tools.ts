// tools.ts — the direct-mode chat-path tool set: the browser-side twin of the server's
// buildServerTools. Tool names/descriptions come from the knowledge store (ADR-0004);
// artifact_write flows through an ArtifactSink into the USER DB — the sink pins the
// target app host-side (F9), so a write is an install or a new version, never a
// model-chosen destination. The two propose-only tools ride beside the authoring set:
// `schedule_propose` where the host schedules, and `access_propose` (TASK-20261010-host-broker
// PR-2, D-PR2-11) where the host allows access between apps, asks are not switched off, and a
// surface can stage the card — the rungs that need the resolved app (an owned app, not muted)
// are the tool's own, at the call.

import type { AgentTool } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  getToolPrompt,
  searchKnowledge,
} from '@snugprotocol/knowledge';
import { runtimeContractSchema } from '@snugprotocol/protocol';

import { accessAsksOff } from '../access/consent.js';
import { allows } from '../platform/platform.js';
import { getUserDb } from '../state/userdb.js';
import { buildAccessProposeTool, type OnAccessProposal } from './accessProposeTool.js';
import type { AppDraft, ArtifactSink, ArtifactWriteResult } from './artifactSink.js';
import { applyEdits, describeEditFailure, type MatchLevel } from './edits.js';
import { buildScheduleProposeTool, type OnScheduleProposal } from './scheduleProposeTool.js';
import { buildWorkspaceTools, describeEditEffect } from './workspaceTools.js';

export const ARTIFACT_WRITE_TOOL_NAME = 'artifact_write';

// The propose-only schedule tool lives in `scheduleProposeTool.ts` (Gate-5 PR-B M17); its name
// is re-exported here beside the other tool names so every importer keeps its one import.
export { SCHEDULE_PROPOSE_TOOL_NAME } from './scheduleProposeTool.js';

/** Doc slugs are ids, not prose: lowercase, hyphen-separated (matches the standard slugs). */
const DOC_SLUG_RULE = /^[a-z][a-z0-9-]{0,40}$/;

export interface ByokToolHooks {
  onArtifact: (artifact: ArtifactWriteResult) => void;
  /** UI refresh signals for the app's schema/docs panels (child 3). */
  onSchemaApplied?: (appId: string) => void;
  onDocWritten?: (appId: string, slug: string) => void;
  /** The app's runtime contract was authored/replaced (ADR-0018). */
  onRuntimeContractWritten?: (appId: string) => void;
  /**
   * A `schedule_propose` call staged a suggestion (TASK-20261009 P1). The host renders it as
   * a card on the agent's message; `false` means it was NOT staged (one card per turn), and
   * the tool tells the model so. Absent ⇒ no surface can show a suggestion here, and the
   * tool says that instead of pretending.
   */
  onScheduleProposal?: OnScheduleProposal;
  /**
   * An `access_propose` call staged an ask (TASK-20261010-host-broker PR-2). The host renders it
   * as a card on the agent's message; `false` means it was NOT staged (one card per turn). Absent
   * ⇒ no surface can show an ask here, and the tool is not offered.
   */
  onAccessProposal?: OnAccessProposal;
}

export interface BuildByokToolsOptions {
  /** Injectable for tests; defaults to the page user DB. */
  getDb?: () => Promise<UserDb>;
  /**
   * This turn's draft (TASK-20261221-proven-updates AC4), opened by the builder BEFORE the turn
   * for an app that already exists. With one, `artifact_write`, `artifact_edit` and
   * `runtime_contract_write` land on it — the file is untouched and no artifact card fires until
   * the builder commits it when the turn ends. Absent — a turn that creates the app — each call
   * writes a version as before.
   */
  draft?: AppDraft;
  /**
   * WORKSPACE MODE (TASK-20261221-proven-updates AC13, AC14): the app is too large to ride whole
   * for this turn's model, so the model is shown its map and works through bounded reads and
   * small edits. With a draft, the list then offers `app_read` and `app_search` (over the DRAFT —
   * a read sees the turn's edits) where `artifact_write` stood, and OMITS `artifact_write`: a
   * whole-file write of a file the model was never shown is how an app is lost. Every other tool
   * is the same tool in the same place. `maxResultChars` is the model's tool-result share
   * (`contextBudgetFor`) — a function where that share can move while the list is in use: it is
   * asked at every call, so a budget a provider lowered, or a count recalibrated, mid-act is the
   * cap of the next read (slice 19, rule 3). Without a draft — a turn that CREATES the app —
   * there is no file to read and the option changes nothing.
   */
  workspace?: { maxResultChars: number | (() => number) };
}

/** What a draft-mode result tells the model: where the change is, and when it becomes the running app. */
const DRAFT_NOTE = 'not live yet: the app is updated once, when this turn finishes, after a start-up check';

const TOLERANT_WORDS: Record<Exclude<MatchLevel, 'exact'>, string> = {
  'line-endings': 'ignoring line endings and trailing spaces',
  indentation: 'ignoring indentation',
};

/** Which edits only matched on a tolerant rung — so the model copies more exactly next time. */
function tolerantNote(levels: readonly MatchLevel[]): string {
  const notes = levels.flatMap((level, index) => (level === 'exact' ? [] : [`edit ${index + 1} matched ${TOLERANT_WORDS[level]}`]));
  return notes.length === 0 ? '' : ` (${notes.join('; ')})`;
}

export function buildByokTools(
  sink: ArtifactSink,
  hooks: ByokToolHooks,
  options: BuildByokToolsOptions = {},
): AgentTool[] {
  const getDb = options.getDb ?? getUserDb;
  const draft = options.draft;
  // Workspace mode needs a file to read: the two read tools over this turn's draft (the getter
  // takes no argument — C1, AC15), or nothing at all for a turn that creates the app.
  const readTools =
    draft !== undefined && options.workspace !== undefined
      ? buildWorkspaceTools({ getHtml: () => draft.html(), maxResultChars: options.workspace.maxResultChars })
      : undefined;
  const artifactWrite: AgentTool = {
    def: {
      name: ARTIFACT_WRITE_TOOL_NAME,
      description: getToolPrompt('artifact-write'),
      inputSchema: {
        type: 'object',
        properties: { content: { type: 'string' }, title: { type: 'string' } },
        required: ['content'],
      },
    },
    run: async (input) => {
      if (typeof input.content !== 'string' || input.content === '') {
        return 'Error: "content" must be a non-empty string containing the entire file body.';
      }
      const title = typeof input.title === 'string' ? input.title : undefined;
      if (draft !== undefined) {
        draft.apply(input.content, title !== undefined ? { title } : {});
        return `Saved to this turn's draft of "${draft.displayName}" at /artifacts/${draft.appId} — ${DRAFT_NOTE}.`;
      }
      const artifact = await sink.write(input.content, title);
      hooks.onArtifact(artifact);
      return artifact.version === 1
        ? `Created "${artifact.displayName}" at /artifacts/${artifact.id}`
        : `Updated "${artifact.displayName}" (version ${artifact.version}) at /artifacts/${artifact.id}`;
    },
  };
  return [
    {
      def: {
        name: APP_BUILDER_TOOL_NAME,
        description: getToolPrompt('app-builder'),
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
        },
      },
      run: (input) => {
        const query = typeof input.query === 'string' ? input.query : '';
        const results = searchKnowledge(query);
        return results
          .map((result) => `[${result.file}${result.heading === '' ? '' : ` — ${result.heading}`}]\n${result.text}`)
          .join('\n\n---\n\n');
      },
    },
    // The file tool beside `artifact_edit`: the whole-file write, or — in workspace mode — the
    // two tools that read the draft the edits land on.
    ...(readTools ?? [artifactWrite]),
    {
      def: {
        name: ARTIFACT_EDIT_TOOL_NAME,
        description: getToolPrompt('artifact-edit'),
        inputSchema: {
          type: 'object',
          properties: {
            edits: {
              type: 'array',
              items: {
                type: 'object',
                properties: { oldString: { type: 'string' }, newString: { type: 'string' } },
                required: ['oldString', 'newString'],
              },
            },
          },
          required: ['edits'],
        },
      },
      run: async (input) => {
        const raw = Array.isArray(input.edits) ? input.edits : undefined;
        if (raw === undefined || raw.length === 0) {
          return 'Error: "edits" must be a non-empty array of {oldString, newString} objects.';
        }
        const edits: Array<{ oldString: string; newString: string }> = [];
        for (const entry of raw) {
          if (typeof entry !== 'object' || entry === null) return 'Error: each edit must be an object.';
          const { oldString, newString } = entry as Record<string, unknown>;
          if (typeof oldString !== 'string' || oldString === '') {
            return 'Error: each edit needs a non-empty "oldString" copied verbatim from the file.';
          }
          if (typeof newString !== 'string') return 'Error: each edit needs a string "newString".';
          edits.push({ oldString, newString });
        }

        // The draft IS the file for this turn: a later edit must see the earlier ones.
        let current = draft?.html();
        if (draft === undefined) {
          const db = await getDb();
          const appId = await sink.ensureTargetId();
          current = db.getApp(appId) === undefined ? undefined : db.getAppHtml(appId);
        }
        if (current === undefined) {
          return 'Error: this app has no file to edit yet — write the whole file first.';
        }

        // UNIQUE-MATCH-OR-FAIL on a working copy, through the ONE edit engine the tool-free
        // path shares (edits.ts, TASK-20261221-proven-updates AC7): the whitespace ladder,
        // atomicity, the index splice, and a miss that quotes the nearest lines.
        const applied = applyEdits(current, edits);
        if (!applied.ok) return describeEditFailure(applied, edits, 'tool');

        if (draft !== undefined) {
          // The edits ride along as the draft's ledger: a base that moves is replayed from them.
          draft.apply(applied.html, { edits });
          const result = `Applied ${edits.length} edit(s)${tolerantNote(applied.levels)} to this turn's draft of "${draft.displayName}" — ${DRAFT_NOTE}.`;
          // In workspace mode the model works by line numbers it read earlier: say where the
          // change sits and how far the lines after it moved, so its next read is current.
          return readTools !== undefined ? `${result} ${describeEditEffect(current, applied.html)}` : result;
        }
        // The SAME sink path artifact_write uses, so the result is a version like any
        // other: same pinning, same reload, same contract copy-forward.
        const artifact = await sink.write(applied.html);
        hooks.onArtifact(artifact);
        return `Applied ${edits.length} edit(s)${tolerantNote(applied.levels)} — saved "${artifact.displayName}" (version ${artifact.version}).`;
      },
    },
    {
      def: {
        name: SCHEMA_APPLY_TOOL_NAME,
        description: getToolPrompt('schema-apply'),
        inputSchema: {
          type: 'object',
          properties: { statements: { type: 'array', items: { type: 'string' } } },
          required: ['statements'],
        },
      },
      run: async (input) => {
        const statements = Array.isArray(input.statements)
          ? input.statements.filter((s): s is string => typeof s === 'string' && s.trim() !== '')
          : [];
        if (statements.length === 0) {
          return 'Error: "statements" must be a non-empty array of complete SQL statements.';
        }
        const db = await getDb();
        const appId = await sink.ensureTargetId();
        try {
          const schema = await db.applyAppDdl(appId, statements);
          hooks.onSchemaApplied?.(appId);
          const names = schema.objects.map((o) => o.name).join(', ');
          return `Applied ${statements.length} statement(s). The app's registered schema now has ${schema.objects.length} object(s): ${names}.`;
        } catch (err) {
          return `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    },
    {
      def: {
        name: APP_DOC_WRITE_TOOL_NAME,
        description: getToolPrompt('app-doc-write'),
        inputSchema: {
          type: 'object',
          properties: {
            slug: { type: 'string' },
            title: { type: 'string' },
            content: { type: 'string' },
          },
          required: ['slug', 'content'],
        },
      },
      run: async (input) => {
        const slug = typeof input.slug === 'string' ? input.slug : '';
        if (!DOC_SLUG_RULE.test(slug)) {
          return `Error: "slug" must match ${DOC_SLUG_RULE.source} (lowercase, hyphen-separated).`;
        }
        if (typeof input.content !== 'string' || input.content.trim() === '') {
          return 'Error: "content" must be the complete non-empty markdown body of the page.';
        }
        const title = typeof input.title === 'string' && input.title.trim() !== '' ? input.title : undefined;
        const db = await getDb();
        const appId = await sink.ensureTargetId();
        try {
          db.putAppDoc(appId, slug, { content: input.content, ...(title !== undefined ? { title } : {}) });
          hooks.onDocWritten?.(appId, slug);
          return `Updated app doc "${slug}".`;
        } catch (err) {
          return `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    },
    {
      def: {
        name: RUNTIME_CONTRACT_WRITE_TOOL_NAME,
        description: getToolPrompt('runtime-contract-write'),
        inputSchema: {
          type: 'object',
          properties: {
            overview: { type: 'string' },
            personaNote: { type: 'string' },
            stateGuidance: { type: 'string' },
            responseGuidance: { type: 'string' },
            settings: { type: 'object' },
            maxOutputTokens: { type: 'number' },
          },
          required: ['overview'],
        },
      },
      run: async (input) => {
        // The REAL schema does the validating (bounds-at-parse, ADR-0018 D2) — the
        // JSON-Schema above only shapes the tool list the model sees. Re-implementing the
        // bounds here would give the contract two definitions that could disagree.
        const parsed = runtimeContractSchema.safeParse(input);
        if (!parsed.success) {
          const issues = parsed.error.issues
            .slice(0, 3)
            .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
            .join('; ');
          return `Error: the runtime contract was rejected — ${issues}`;
        }
        if (draft !== undefined) {
          // The contract follows the COMMIT (AC4): written now it would describe code that may
          // never be installed, on the version the turn started from.
          draft.stageContract(parsed.data);
          return 'Staged the runtime contract — it is saved with the new version of the app when this turn finishes.';
        }
        const db = await getDb();
        const appId = await sink.ensureTargetId();
        // A contract belongs to a VERSION row. Before the first artifact write the sink
        // has pre-minted an id but no app exists, so there is nothing to attach to —
        // saying so beats writing a contract that would be silently lost (AC-F1-2).
        const app = db.getApp(appId);
        if (app === undefined) {
          return 'Error: write the app artifact first — a runtime contract attaches to an app version, and this app has none yet.';
        }
        try {
          db.putRuntimeContract(appId, app.currentVersion, parsed.data);
          hooks.onRuntimeContractWritten?.(appId);
          return `Recorded the runtime contract for v${app.currentVersion}. Its own turns will now be assembled from this, not from the build conversation.`;
        } catch (err) {
          return `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
      },
    },
    // TASK-20261009 P1 (ADR-0074 §4): the builder may SUGGEST a schedule for the app it is
    // building — staged on the message, enabled only by the user. Only where this host
    // schedules at all; the sink's pre-minted target counts as "no app yet" until the first
    // artifact write lands, exactly as the runtime-contract tool reads it.
    ...(allows('schedule')
      ? [
          buildScheduleProposeTool({
            getDb,
            resolveAppId: () => sink.ensureTargetId(),
            ...(hooks.onScheduleProposal !== undefined ? { onProposal: hooks.onScheduleProposal } : {}),
          }),
        ]
      : []),
    // TASK-20261010-host-broker PR-2 (D-PR2-11): the builder may ASK to read another app's data
    // for the app it is building — staged on the message, allowed only by the user on the host's
    // sheet. Offered under the offer rule's host-wide rungs (the surface, the Settings switch) when
    // a surface can stage it; the app-level rungs (owned, not muted, not declined, nothing
    // pending) are answered by the tool at the call, once the sink's target is known.
    ...(hooks.onAccessProposal !== undefined && allows('access') && !accessAsksOff()
      ? [
          buildAccessProposeTool({
            getDb,
            resolveAppId: () => sink.ensureTargetId(),
            onProposal: hooks.onAccessProposal,
          }),
        ]
      : []),
  ];
}
