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

import { EDIT_BLOCK_MARKERS, applyEdits, describeEditFailure, describeReplyFault, scanReply } from '../edits.js';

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

function titleOf(html: string): string {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  return title !== undefined && title !== '' ? title : 'your app';
}

/**
 * The app document in a builder reply, if any: the LAST complete document the reply holds —
 * fenced, plain-fenced or bare (small models forget fences); a model that revises itself
 * mid-reply means the last one. `undefined` for prose and snippets, and for any reply that is
 * not a complete change (`scanReply`'s fault): one that ends inside a document — even after a
 * complete earlier draft, which is never installed in its place — or holds a damaged edit
 * block. A document is read as HTML reads it and edit-block bodies are never searched for
 * one (edits.ts, the reply grammar).
 */
export function extractAppHtml(text: string): ExtractedAppHtml | undefined {
  const { documents } = scanReply(text);
  const html = documents[documents.length - 1];
  return html === undefined ? undefined : { html, title: titleOf(html) };
}

/**
 * What a tool-free reply changes (AC7), for the tool-free arm to hand to the sink:
 *
 * - `document` — a complete document (still accepted for every change);
 * - `edits` — the current code with the reply's edit blocks applied (the same engine, ladder
 *   and atomicity as the `artifact_edit` tool);
 * - `miss` — NAMED, and nothing is applied:
 *   - `none`: no change found — prose, a snippet, a mention of `<!doctype html>`;
 *   - `cut-off`: the reply is NOT A COMPLETE CHANGE — it ended inside a document, a block or
 *     the opening of one (even after a complete earlier draft, even after complete blocks), or
 *     an edit block is damaged (a marker line missing, repeated, out of order or garbled).
 *     `message` says which and on what line. The name is the reply's state, not its cause:
 *     whether the output limit cut it is the turn's stop reason, which this reader does not see;
 *   - `edits-failed`: a block did not apply — the message quotes the nearest lines;
 *   - `unchanged`: the result is byte-identical to the current code;
 *   - `no-current`: edit blocks with no code to apply them to.
 *
 *   `message` is for the model's repair turn and names no tool.
 *
 * Edit blocks win over a document in the same reply (the instruction asks for one or the
 * other). Their bodies are text: a block whose SEARCH holds `<!doctype html` is not a document.
 *
 * A cut BETWEEN two units — after a whole block, after a whole draft — is a finished reply as
 * far as its text goes, and is answered as one. The caller holds the stop reason.
 */
export type AppChange =
  | { kind: 'document'; html: string; title: string }
  | { kind: 'edits'; html: string; title: string; count: number }
  | { kind: 'miss'; reason: AppChangeMiss; message: string };

export type AppChangeMiss = 'none' | 'cut-off' | 'edits-failed' | 'unchanged' | 'no-current';

const MISS_MESSAGES: Record<Exclude<AppChangeMiss, 'edits-failed'>, string> = {
  none: 'The reply held no complete HTML document and no edit blocks, so the app was not changed.',
  'cut-off': 'The reply ended inside an ```html code block that holds no complete HTML document, so the app was not changed.',
  unchanged: 'The reply’s code is identical to the current version, so the app was not changed.',
  'no-current': 'Edit blocks need the app’s current code and this app has none yet — send the complete HTML document.',
};

const miss = (reason: Exclude<AppChangeMiss, 'edits-failed'>): AppChange => ({ kind: 'miss', reason, message: MISS_MESSAGES[reason] });

export function extractAppChange(reply: string, currentHtml: string | undefined): AppChange {
  const scan = scanReply(reply);
  if (scan.fault !== undefined) return { kind: 'miss', reason: 'cut-off', message: describeReplyFault(scan.fault) };
  if (scan.edits.length > 0) {
    if (currentHtml === undefined) return miss('no-current');
    const applied = applyEdits(currentHtml, scan.edits);
    if (!applied.ok) return { kind: 'miss', reason: 'edits-failed', message: describeEditFailure(applied, scan.edits, 'blocks') };
    if (applied.html === currentHtml) return miss('unchanged');
    return { kind: 'edits', html: applied.html, title: titleOf(applied.html), count: scan.edits.length };
  }
  const html = scan.documents[scan.documents.length - 1];
  if (html !== undefined) return html === currentHtml ? miss('unchanged') : { kind: 'document', html, title: titleOf(html) };
  // No unit at all. An ```html fence the reply ends in was going to hold one.
  return scan.openFence === 'html' ? miss('cut-off') : miss('none');
}
