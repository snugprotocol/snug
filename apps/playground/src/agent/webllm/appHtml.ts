// appHtml.ts — the webllm builder's app "envelope": with tools refused by the engine
// (see webllmAdapter.ts), the builder asks the model to emit the app as one fenced
// single-file HTML document and this module extracts it for the artifact sink. The
// instruction (out) and the extractor (in) live together so they cannot drift apart.
//
// Chosen over a constrained-JSON envelope on purpose: one fenced HTML block is the
// easiest structure a 1–3B model reliably produces; JSON-escaping a whole HTML
// document is precisely where small models break. Blast radius of this path vs the
// tool path is documented in the task file (no KB consult round trip, no
// schema_apply/app_doc_write in webllm mode).

import { EDIT_BLOCK_MARKERS, applyEdits, describeEditFailure, parseEditBlocks } from '../edits.js';

/**
 * Appended to the builder system prompt on EVERY tool-free arm (after the base layers):
 * webllm, and since TASK-20260906 the pinned host brain too — so the heading names the
 * situation (no file tools), never the brain (Gate-5 review: "in-browser model" was
 * riding into a Claude artifact's prompt).
 *
 * TASK-20261221-proven-updates AC7: a change may come back as edit blocks instead of the
 * whole file — a small brain re-emitting a 30 KB app loses its tail to the output cap. The
 * worked example is built from `EDIT_BLOCK_MARKERS`, and a test parses it with
 * `parseEditBlocks`, so the instruction and the parser cannot drift. It names no tool
 * (ADR-0066). Its bytes count against `HOST_BUILDER_SYSTEM_MAX_BYTES` (measured by the host
 * kit's `brains.test.ts`; the ceiling is not raised for it).
 */
export const WEBLLM_BUILD_SUFFIX = `## Building Apps Without File Tools

No file tools here. To build or change an app, reply with the COMPLETE single-file
HTML document (<!doctype html> through </html>; styles in <style>, logic in <script>,
a <title> naming the app) in ONE \`\`\`html fence; the host installs it. Keep any
explanation brief and outside the fence.

To change an app whose code you were shown, you may reply with edit blocks instead:

${EDIT_BLOCK_MARKERS.search}
exact lines from the current code
${EDIT_BLOCK_MARKERS.divider}
their replacement
${EDIT_BLOCK_MARKERS.replace}

Each SEARCH must match exactly one place; blocks apply in order, all or none.
Send blocks or one complete document, never both.`;

export interface ExtractedAppHtml {
  html: string;
  title: string;
}

/**
 * A fence opens with ``` (optionally `html`) and closes on a ``` line of its OWN — backticks
 * inside the code (a markdown string in a script) do not end it.
 */
const FENCE_PATTERN = /```(?:html)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*(?=\r?\n|$)/g;
const DOCTYPE_PATTERN = /<!doctype html/i;
const HTML_CLOSE_PATTERN = /<\/html\s*>/gi;
const HTML_FENCE_OPEN_PATTERN = /```html[ \t]*\r?\n/i;

/**
 * The document in `region`: its first `<!doctype html` through its LAST `</html>` (AC7) — an
 * app whose script carries the string "</html>" is not cut at that string. A complete
 * document only: snippets and documents that never close are `undefined`.
 */
function completeDocument(region: string): string | undefined {
  const start = region.search(DOCTYPE_PATTERN);
  if (start === -1) return undefined;
  let end = -1;
  for (const close of region.matchAll(HTML_CLOSE_PATTERN)) {
    if (close.index >= start) end = close.index + close[0].length;
  }
  return end === -1 ? undefined : region.slice(start, end);
}

function titleOf(html: string): string {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  return title !== undefined && title !== '' ? title : 'your app';
}

/**
 * The app document in a builder reply, if any: the LAST complete document among the
 * fenced blocks (a model that revises itself mid-reply means the last one), falling
 * back to a bare unfenced document — small models forget fences. `undefined` for
 * prose and snippets: a reply without a complete document writes no artifact.
 */
export function extractAppHtml(text: string): ExtractedAppHtml | undefined {
  const candidates: string[] = [];
  for (const match of text.matchAll(FENCE_PATTERN)) {
    const doc = completeDocument(match[1] ?? '');
    if (doc !== undefined) candidates.push(doc);
  }
  if (candidates.length === 0) {
    const bare = completeDocument(text);
    if (bare !== undefined) candidates.push(bare);
  }
  const html = candidates[candidates.length - 1];
  return html === undefined ? undefined : { html, title: titleOf(html) };
}

/**
 * What a tool-free reply changes (AC7), for the tool-free arm to hand to the sink:
 *
 * - `document` — a complete document (still accepted for every change);
 * - `edits` — the current code with the reply's edit blocks applied (the same engine, ladder
 *   and atomicity as the `artifact_edit` tool);
 * - `miss` — NAMED: `none` (no change found), `cut-off` (a document or block opened and never
 *   closed), `edits-failed` (a block did not apply — the message quotes the nearest lines),
 *   `unchanged` (the result is byte-identical to the current code), `no-current` (edit blocks
 *   with no code to apply them to). `message` is for the model's repair turn and names no tool.
 *
 * Edit blocks win over a document: a block whose SEARCH holds `<!doctype html` and a later one
 * holding `</html>` would otherwise read as one "document" with the markers inside it.
 */
export type AppChange =
  | { kind: 'document'; html: string; title: string }
  | { kind: 'edits'; html: string; title: string; count: number }
  | { kind: 'miss'; reason: AppChangeMiss; message: string };

export type AppChangeMiss = 'none' | 'cut-off' | 'edits-failed' | 'unchanged' | 'no-current';

const MISS_MESSAGES: Record<Exclude<AppChangeMiss, 'edits-failed'>, string> = {
  none: 'The reply held no complete HTML document and no edit blocks, so the app was not changed.',
  'cut-off': 'The reply was cut off before the document or edit block closed, so the app was not changed.',
  unchanged: 'The reply’s code is identical to the current version, so the app was not changed.',
  'no-current': 'Edit blocks need the app’s current code and this app has none yet — send the complete HTML document.',
};

const miss = (reason: Exclude<AppChangeMiss, 'edits-failed'>): AppChange => ({ kind: 'miss', reason, message: MISS_MESSAGES[reason] });

export function extractAppChange(reply: string, currentHtml: string | undefined): AppChange {
  const blocks = parseEditBlocks(reply);
  if (blocks.incomplete) return miss('cut-off');
  if (blocks.edits.length > 0) {
    if (currentHtml === undefined) return miss('no-current');
    const applied = applyEdits(currentHtml, blocks.edits);
    if (!applied.ok) return { kind: 'miss', reason: 'edits-failed', message: describeEditFailure(applied, blocks.edits, 'blocks') };
    if (applied.html === currentHtml) return miss('unchanged');
    return { kind: 'edits', html: applied.html, title: titleOf(applied.html), count: blocks.edits.length };
  }
  const document = extractAppHtml(reply);
  if (document !== undefined) {
    return document.html === currentHtml ? miss('unchanged') : { kind: 'document', ...document };
  }
  return DOCTYPE_PATTERN.test(reply) || hasUnclosedHtmlFence(reply) ? miss('cut-off') : miss('none');
}

/** An ```html fence that opens and never closes — the reply ended inside the code. */
function hasUnclosedHtmlFence(reply: string): boolean {
  return HTML_FENCE_OPEN_PATTERN.test(reply.replace(FENCE_PATTERN, ''));
}
