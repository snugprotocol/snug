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
 * inside the code (a markdown string in a script) do not end it — or on ``` directly after a
 * `</html>` (models often close the fence on the document's last line).
 */
const FENCE_PATTERN = /```(?:html)?[ \t]*\r?\n([\s\S]*?(?:<\/html\s*>[ \t]*(?=```)|\r?\n[ \t]*(?=```[ \t]*(?:\r?\n|$))))```/gi;
const DOCTYPE_PATTERN = /<!doctype html/i;
const HTML_FENCE_OPEN_PATTERN = /```html[ \t]*\r?\n/i;
/** What the document scan stops at; everything else is skipped over. */
const DOCUMENT_TOKEN = /<script\b|<style\b|<!--|<\/html\s*>|<!doctype html|```/gi;
/** Where each raw-text token ends: nothing between the two is markup. */
const RAW_TEXT_CLOSE: Record<string, RegExp> = { '<script': /<\/script/gi, '<style': /<\/style/gi, '<!--': /-->/g };

interface DocumentScan {
  /** The complete documents, in reply order. */
  documents: string[];
  /** The region ENDS inside a document that never closed — what a cut-off reply looks like. */
  unfinished: boolean;
}

/**
 * The documents in `region`. One runs from a `<!doctype html` through its LAST `</html>`
 * (AC7), where both are markup — never text inside a `<script>`, a `<style>` or a comment:
 *
 * - an app whose script carries the string "</html>" (or a whole inner document) is not cut,
 *   or split in two, at that string;
 * - a document cut off after such a string never closed: the `</html>` it holds is script
 *   text, so the region is `unfinished`, not a shorter "document";
 * - the next `<!doctype html` in markup starts the next document — two documents in one
 *   reply are two candidates, never one merged file. A document abandoned before its
 *   `</html>` is dropped when another follows it.
 *
 * Once a document has closed, a ``` ends it too: prose after the fence is not searched for
 * one more `</html>`.
 */
function scanDocuments(region: string): DocumentScan {
  const documents: string[] = [];
  let start = region.search(DOCTYPE_PATTERN);
  while (start !== -1) {
    let end = -1;
    let next = -1;
    let at = start + 1;
    while (next === -1) {
      DOCUMENT_TOKEN.lastIndex = at;
      const token = DOCUMENT_TOKEN.exec(region);
      if (token === null) break;
      const kind = token[0].toLowerCase();
      at = token.index + token[0].length;
      if (kind.startsWith('</html')) {
        end = at;
      } else if (kind === '<!doctype html') {
        next = token.index;
      } else if (kind === '```') {
        if (end !== -1) break;
      } else {
        const close = RAW_TEXT_CLOSE[kind]!;
        close.lastIndex = at;
        const closed = close.exec(region);
        if (closed === null) break;
        at = closed.index + closed[0].length;
      }
    }
    if (end !== -1) documents.push(region.slice(start, end));
    else if (next === -1) return { documents, unfinished: true };
    if (next === -1) {
      const later = region.slice(at).search(DOCTYPE_PATTERN);
      next = later === -1 ? -1 : at + later;
    }
    start = next;
  }
  return { documents, unfinished: false };
}

/**
 * Every complete document a reply offers, and whether the reply was cut off in one. Fenced
 * documents come first: when any fence holds a document, text outside the fences (prose
 * that mentions `<!doctype html>`) is not a candidate. A reply with no document in a fence
 * falls back to its bare text — small models forget fences.
 *
 * `cutOff`: the reply ends inside a document that never closed, or inside an ```html fence
 * when it holds no complete document at all. A complete draft earlier in the reply does not
 * make a reply that ends mid-document whole — the model was replacing the draft when the
 * output ran out.
 */
function readDocuments(text: string): { documents: string[]; cutOff: boolean } {
  const documents: string[] = [];
  let fenced = 0;
  for (const fence of text.matchAll(FENCE_PATTERN)) {
    documents.push(...scanDocuments(fence[1] ?? '').documents);
    fenced = fence.index + fence[0].length;
  }
  // An ```html fence left open: the reply ends in it. (A fence that opened earlier and never
  // closed would have taken a later fence's close, so an open one can only be the last.)
  const tail = text.slice(fenced);
  const open = tail.search(HTML_FENCE_OPEN_PATTERN);
  if (open !== -1) {
    const scan = scanDocuments(tail.slice(open));
    if (scan.unfinished) return { documents: [], cutOff: true };
    documents.push(...scan.documents);
  }
  if (documents.length > 0) return { documents, cutOff: false };
  const bare = scanDocuments(text);
  return { documents: bare.documents, cutOff: bare.unfinished || (open !== -1 && bare.documents.length === 0) };
}

function titleOf(html: string): string {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  return title !== undefined && title !== '' ? title : 'your app';
}

/**
 * The app document in a builder reply, if any: the LAST complete document among the
 * fenced blocks (a model that revises itself mid-reply means the last one), falling
 * back to a bare unfenced document — small models forget fences. `undefined` for
 * prose and snippets, and for a reply cut off inside a document (even after a complete
 * earlier draft): a reply without a complete, finished document writes no artifact.
 */
export function extractAppHtml(text: string): ExtractedAppHtml | undefined {
  const { documents, cutOff } = readDocuments(text);
  const html = cutOff ? undefined : documents[documents.length - 1];
  return html === undefined ? undefined : { html, title: titleOf(html) };
}

/**
 * What a tool-free reply changes (AC7), for the tool-free arm to hand to the sink:
 *
 * - `document` — a complete document (still accepted for every change);
 * - `edits` — the current code with the reply's edit blocks applied (the same engine, ladder
 *   and atomicity as the `artifact_edit` tool);
 * - `miss` — NAMED: `none` (no change found), `cut-off` (a document or block opened and never
 *   closed: the reply ended inside it — even after a complete earlier draft — or a block lost
 *   its closing marker), `edits-failed` (a block did not apply — the message quotes the nearest lines),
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
  'cut-off': 'A document or edit block in the reply was opened and never closed, so the app was not changed.',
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
  const { documents, cutOff } = readDocuments(reply);
  if (cutOff) return miss('cut-off');
  const html = documents[documents.length - 1];
  if (html !== undefined) return html === currentHtml ? miss('unchanged') : { kind: 'document', html, title: titleOf(html) };
  // A doctype with no complete document after it: the document was opened and never closed.
  return DOCTYPE_PATTERN.test(reply) ? miss('cut-off') : miss('none');
}
