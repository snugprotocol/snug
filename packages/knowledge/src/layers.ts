// layers.ts — typed per-layer accessors over the generated prompt store.
//
// ADR-0004 doctrine: no generic string-keyed public API. Each layer gets its own typed
// accessor; protocol constants are injected at load time via render.ts. Browser-safe:
// content comes from the codegen'd module, never from the filesystem.

import { PROMPT_FILES } from './generated/content.js';
import { extractHeadings, stripPromptHeader } from './markdown.js';
import { renderPrompt } from './render.js';

function rawFile(path: string): string {
  const content = PROMPT_FILES[path];
  if (content === undefined) {
    throw new Error(
      `Prompt file "${path}" is not in the generated store. If it exists under prompts/, ` +
        'regenerate with `pnpm gen:content` (build runs it automatically).',
    );
  }
  return content;
}

/** Header stripped + placeholders rendered — the text that reaches an LLM. */
function renderedFile(path: string): string {
  return renderPrompt(stripPromptHeader(rawFile(path)));
}

function storePaths(prefix: string): string[] {
  return Object.keys(PROMPT_FILES)
    .filter((p) => p.startsWith(prefix))
    .sort();
}

// ---------------------------------------------------------------------------
// System layer — prompts/system/NN-*.md, numbered by injection order.
// ---------------------------------------------------------------------------

export type SystemLayerName =
  | 'host-identity'
  | 'capability-file-creation'
  | 'app-builder-summary'
  | 'app-builder-inline'
  | 'app-builder-unaided'
  | 'app-runtime'
  | 'app-response-format'
  | 'scheduled-agent'
  | 'platform-desktop';

const SYSTEM_LAYER_FILES: Readonly<Record<SystemLayerName, string>> = {
  'host-identity': 'system/10-host-identity.md',
  'capability-file-creation': 'system/20-capability-file-creation.md',
  'app-builder-summary': 'system/30-app-builder-summary.md',
  // 35 and 36 are the 30-slot's TOOL-FREE siblings (TASK-20260906, ADR-0066): one slot,
  // one occupant. 35 frames the inline five-file core that follows it (a pinned host brain
  // with no tools); 36 is the honest unaided layer for a brain whose window cannot carry
  // the core either (webllm at 4,096 tokens). Neither names a tool — there is none to call.
  'app-builder-inline': 'system/35-app-builder-inline.md',
  'app-builder-unaided': 'system/36-app-builder-unaided.md',
  // 45 sits between the builder summary and the response format by injection order, and
  // is mutually exclusive with 30: a turn is either authoring an app or running one.
  'app-runtime': 'system/45-app-runtime.md',
  'app-response-format': 'system/40-app-response-format.md',
  // 50 is the scheduled agent's preamble (TASK-20261010-host-broker PR-4, D-PR4-15): the ONE
  // block after identity on an unattended *Ask <App>'s AI* turn that may look things up — a
  // sibling of 45, never with it or with 40, because that turn answers a person later, in words.
  'scheduled-agent': 'system/50-scheduled-agent.md',
  // 95 is appended LAST, only when the assembly is told it serves the desktop shell
  // (TASK-20260812-desktop-auth-awareness P2). Web assemblies never include it.
  'platform-desktop': 'system/95-platform-desktop.md',
};

export function getSystemLayer(name: SystemLayerName): string {
  return renderedFile(SYSTEM_LAYER_FILES[name]);
}

// ---------------------------------------------------------------------------
// Knowledge base — prompts/knowledge-base/app-authoring/*.md.
// Markdown ##/### structure is retrieval-load-bearing (section search splits on it).
// ---------------------------------------------------------------------------

const KB_PREFIX = 'knowledge-base/app-authoring/';

/**
 * The KB summary file (00-summary.md). Injected into the host system prompt via
 * getKnowledgeSummary(); EXCLUDED from getKnowledgeBase() and therefore from the
 * search corpus — it duplicates KB content and would pollute retrieval.
 */
const KB_SUMMARY_RE = /(^|\/)00-summary\.md$/;

export interface KnowledgeSection {
  /** Posix path relative to prompts/. */
  file: string;
  /** Heading lines (levels 1–3) in document order — the retrieval skeleton. */
  headingTree: string[];
  /** Rendered text (header stripped, placeholders injected). */
  text: string;
}

function knowledgeFilePaths(): string[] {
  return storePaths(KB_PREFIX).filter((p) => p.endsWith('.md') && !KB_SUMMARY_RE.test(p));
}

/** Ordered (by filename) rendered KB sections. */
export function getKnowledgeBase(): KnowledgeSection[] {
  return knowledgeFilePaths().map((file) => {
    const text = renderedFile(file);
    return { file, headingTree: extractHeadings(text), text };
  });
}

/**
 * The five knowledge-base files a TOOL-FREE brain gets INLINE in its system prompt
 * (TASK-20260906-tool-free-kb-inlining, ADR-0066) — the essential core, in KB order:
 * the loop + hard rules, the mandatory template with the copy-exactly hooks, the bridge
 * protocol (the reply contract), persistence (the db — the layer whose absence produced a
 * `localStorage` app), and the pinned CDN table with the artifact rules.
 *
 * PINNED BY NAME, ONE HOME: 37,437 rendered bytes against the host's 65,536-byte input
 * cap; the whole KB (78,019) does not fit, so the selection is a decision, not a loop.
 * Left out on purpose: 50 catalog / 60 design / 70 defensive / 95 runtime-contract
 * (19,136 — would leave ~5 KB for the request) and 90 connected APIs (no connected apps
 * under Binding A, ADR-0065 D4). Adding a file here must clear the AC3 ceiling test in
 * apps/host (`HOST_BUILDER_SYSTEM_MAX_BYTES`).
 */
export const INLINE_KNOWLEDGE_CORE_FILES: readonly string[] = [
  `${KB_PREFIX}10-overview-and-contract.md`,
  `${KB_PREFIX}20-html-template.md`,
  `${KB_PREFIX}30-bridge-protocol.md`,
  `${KB_PREFIX}40-persistence-and-db.md`,
  `${KB_PREFIX}80-cdn-compatibility.md`,
];

/** The one core file the inline core does NOT serve as the tool would — it is cut (see `inlineTemplate`). */
const INLINE_TEMPLATE_FILE = `${KB_PREFIX}20-html-template.md`;

/**
 * The ONE line that stands in for sections 6–7 of the hooks block in the inline core
 * (TASK-20261010-host-broker PR-6, D-PR6-5). ASCII, in the TEMPLATE's voice — it never says
 * a host lacks them (the artifact host schedules and offers access; the template is what is
 * short). Indented like the banner rule it replaces.
 */
const INLINE_CUT_LINE =
  '// 6-7. Not in this template (scheduled runs, access between apps): do not call useHostEvents, useSnugSchedule or useSnugAccess.';

/** A banner block's rule line; group 1 is its indent. */
const BANNER_RULE = /^(\s*)\/\/ =+\s*$/;
const SECTION_SIX_BANNER = /^\s*\/\/ 6\. /;
const RESPONSE_SCHEMA_BANNER = /^\s*\/\/ \d+\. RESPONSE SCHEMA/;

/**
 * The line index of the ONE banner `pattern` names, which must sit directly below its
 * `// ====` rule. Throws when it is missing, appears twice, or carries no rule above it —
 * a numbered comment alone is not a banner block.
 */
function bannerIndex(lines: readonly string[], pattern: RegExp, name: string): number {
  const found = lines.flatMap((line, i) => (pattern.test(line) ? [i] : []));
  if (found.length !== 1) {
    throw new Error(`inlineTemplate: expected ONE ${name} banner in KB 20, found ${found.length} — the cut never guesses a region`);
  }
  const index = found[0] as number;
  if (index < 1 || !BANNER_RULE.test(lines[index - 1] as string)) {
    throw new Error(`inlineTemplate: the ${name} banner has no \`// ====\` rule directly above it — not a banner block`);
  }
  return index;
}

/**
 * KB 20 as the inline core carries it (D-PR6-5, ADR-0066): the hooks block with sections
 * 6–7 CUT. Replaces EXACTLY the lines from the `// ====` rule above `// 6.` up to (not
 * including) the `// ====` rule above the RESPONSE SCHEMA banner with `INLINE_CUT_LINE`;
 * every byte before and after is the served text's. Pure. THROWS — never serves a thinner
 * or a wider prompt — when either banner block is missing, appears twice, or the two are
 * out of order (a cut page has no section-6 banner, so it cannot be cut again).
 *
 * Exported for its tests only; deliberately NOT re-exported from `index.ts`.
 */
export function inlineTemplate(text: string): string {
  const lines = text.split('\n');
  const six = bannerIndex(lines, SECTION_SIX_BANNER, 'section-6');
  const schema = bannerIndex(lines, RESPONSE_SCHEMA_BANNER, 'RESPONSE SCHEMA');
  if (schema <= six) {
    throw new Error('inlineTemplate: the RESPONSE SCHEMA banner is not below the section-6 banner — the cut never guesses a region');
  }
  const indent = (BANNER_RULE.exec(lines[six - 1] as string) as RegExpExecArray)[1] as string;
  return [...lines.slice(0, six - 1), `${indent}${INLINE_CUT_LINE}`, ...lines.slice(schema - 1)].join('\n');
}

/**
 * The inline core, rendered, in `INLINE_KNOWLEDGE_CORE_FILES` order — the SAME rendering
 * `getKnowledgeBase()` serves the tool for four of the five; KB 20 goes through
 * `inlineTemplate` (sections 6–7 of the hooks block cut to one line — the measured budget
 * cannot carry them whole; the served template stays whole). A file missing from the store,
 * or a KB 20 the cut cannot place, throws (a build error, never a silently thinner prompt —
 * the failure mode TASK-20260906 exists to fix).
 */
export function getInlineKnowledgeCore(): string[] {
  return INLINE_KNOWLEDGE_CORE_FILES.map((file) =>
    file === INLINE_TEMPLATE_FILE ? inlineTemplate(renderedFile(file)) : renderedFile(file),
  );
}

/**
 * Compact KB summary (00-summary.md, rendered) for system-prompt injection directly
 * beneath system/30-app-builder-summary.md. Not part of getKnowledgeBase() — see
 * KB_SUMMARY_RE. Missing file is a build error, never a silent fallback.
 */
export function getKnowledgeSummary(): string {
  const file = storePaths(KB_PREFIX).find((p) => KB_SUMMARY_RE.test(p));
  if (file === undefined) {
    throw new Error(
      `Knowledge summary "${KB_PREFIX}00-summary.md" is not in the generated store — ` +
        'it is required for the app-builder system prompt. Regenerate with `pnpm gen:content`.',
    );
  }
  return renderedFile(file);
}

// ---------------------------------------------------------------------------
// Tool prompts — prompts/tools/*.md.
// ---------------------------------------------------------------------------

export type ToolPromptName =
  | 'app-builder'
  | 'artifact-write'
  | 'schema-apply'
  | 'app-doc-write'
  | 'auth-spec-inferrer'
  /** Dynamic Auth v2 (P2): the FULL-requirement successor to `auth-spec-inferrer`. */
  | 'connection-requirement-inferrer'
  /** TASK-20260811 (ADR-0018): authors the app's RUNTIME contract at build time. */
  | 'runtime-contract-write'
  /** TASK-20260811 (ADR-0018 D5): the host's post-turn synthesis fallback. */
  | 'runtime-contract-synthesis'
  /** TASK-20260811 (ADR-0019 D6): routes an app-chat message to its lane. */
  | 'chat-intent-classifier'
  /** TASK-20260811 (ADR-0019 D7/D8): the data lane's read and propose-write tools. */
  | 'data-query'
  | 'data-propose-write'
  /** TASK-20260815 (ADR-0031 §2): the provider lane's governed request tool. */
  | 'provider-request'
  /** TASK-20260815 (ADR-0031 §3): the inline choice card any routed lane may present. */
  | 'present-card'
  /** TASK-20260811 (ADR-0019 D10): targeted edits as a cheaper route to a new version. */
  | 'artifact-edit'
  /** TASK-20261009 (ADR-0074 §4): the propose-only schedule tool — the builder's and the schedule lane's. */
  | 'schedule-propose'
  /** TASK-20261010-host-broker PR-2 (ADR-0076 §2): the brain's ask to read another app's data — the builder's, and the data and answer lanes'. */
  | 'access-propose'
  /** TASK-20261010-host-broker PR-4 (ADR-0076 §9): the scheduled agent's GET-only, host-pinned look-up through an approved connection. */
  | 'fetch-connection'
  /** TASK-20261010-host-broker PR-4 Gate 5 (D-PR4-16, JOBS-F2): the scheduled agent's own `data_propose_write` — one statement, values written in; the chat keeps `data-propose-write`. */
  | 'data-propose-write-scheduled'
  /** TASK-20261221-proven-updates (AC9): a non-feature chat lane's hand-over of a change request to the app builder. */
  | 'request-app-change'
  /** TASK-20261221-proven-updates (AC14, AC15): the workspace's bounded read and literal search of the app's own file. */
  | 'app-read'
  | 'app-search'
  /** TASK-20261221-proven-updates (AC14, AC20): the per-turn workspace instruction — for a tooled brain, and its text sibling for a tool-free one. Each carries the app map in a data block. */
  | 'app-workspace'
  | 'app-workspace-text'
  /** TASK-20261221-proven-updates (AC17): the host-written note a fresh context is seeded with when a change continues past a handoff. */
  | 'builder-handoff'
  /** TASK-20261221-proven-updates (AC5): the ONE extra message a turn is sent when it ended without changing the app although a change was asked for. */
  | 'builder-follow-up';

export function getToolPrompt(name: ToolPromptName): string {
  return renderedFile(`tools/${name}.md`);
}

// ---------------------------------------------------------------------------
// UI prompts — prompts/ui/*.md.
// ---------------------------------------------------------------------------

export type UiPromptName = 'build-app-prompt';

export function getUiPrompt(name: UiPromptName): string {
  return renderedFile(`ui/${name}.md`);
}

// ---------------------------------------------------------------------------
// Skills — builder preamble, mode tails, and the vendored Anthropic skill-creator.
// ---------------------------------------------------------------------------

export function getSkillBuilderPreamble(): string {
  return renderedFile('skills/builder-preamble.md');
}

const MODES_PREFIX = 'skills/modes/';

/** Mode names derived from prompts/skills/modes/*.md (data-driven — modes are content). */
export function listSkillModes(): string[] {
  return storePaths(MODES_PREFIX)
    .filter((p) => p.endsWith('.md'))
    .map((p) => p.slice(MODES_PREFIX.length, -'.md'.length));
}

export function getSkillMode(mode: string): string {
  const path = `${MODES_PREFIX}${mode}.md`;
  if (PROMPT_FILES[path] === undefined) {
    throw new Error(`Unknown skill mode "${mode}" — known modes: ${listSkillModes().join(', ')}`);
  }
  return renderedFile(path);
}

const SKILL_CREATOR_PREFIX = 'skills/skill-creator/';

/** Vendored skill-creator files (posix paths relative to skills/skill-creator/). */
export function listSkillCreatorFiles(): string[] {
  return storePaths(SKILL_CREATOR_PREFIX).map((p) => p.slice(SKILL_CREATOR_PREFIX.length));
}

/**
 * A vendored skill-creator file, VERBATIM — no header stripping, no rendering.
 * The vendored tree is commit-pinned upstream Anthropic content (Apache-2.0; see its
 * LICENSE.txt/NOTICE.md) and is checksum-locked by src/generated/skill-creator.sha256.json.
 */
export function getSkillCreatorFile(relPath: string): string {
  const content = PROMPT_FILES[`${SKILL_CREATOR_PREFIX}${relPath}`];
  if (content === undefined) {
    throw new Error(
      `Unknown vendored skill-creator file "${relPath}" — known: ${listSkillCreatorFiles().join(', ')}`,
    );
  }
  return content;
}

// ---------------------------------------------------------------------------
// Templates — prompts/templates/*.md. Returned RAW (header stripped, NOT rendered):
// tenant/user data is runtime data rendered through them downstream (ADR-0004).
// ---------------------------------------------------------------------------

export function getUserIdentityTemplate(): string {
  return stripPromptHeader(rawFile('templates/user-identity.md'));
}
