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

import { applyEdits, describeEditFailure, describeReplyFault, frameMarkers, scanReply, type FrameToken } from '../edits.js';

/**
 * Appended to the builder system prompt on EVERY tool-free arm (after the base layers):
 * webllm, and since TASK-20260906 the pinned host brain too — so the heading names the
 * situation (no file tools), never the brain (Gate-5 review: "in-browser model" was
 * riding into a Claude artifact's prompt).
 *
 * TASK-20261221-proven-updates AC7: a change may come back as edit blocks instead of the
 * whole file — a small brain re-emitting a 30 KB app loses its tail to the output cap. The
 * block grammar is NOT taught here: its marker lines carry a per-turn token (row 15), and a
 * volatile token must never enter a cached system layer. This text only points at the frame;
 * `renderReplyFrame` writes the frame itself into the turn's own text. It names no tool
 * (ADR-0066). Its bytes count against `HOST_BUILDER_SYSTEM_MAX_BYTES` (measured by the host
 * kit's `brains.test.ts`; the ceiling is not raised for it).
 */
export const WEBLLM_BUILD_SUFFIX = `## Building Apps Without File Tools

No file tools here. To build or change an app, reply with the COMPLETE single-file
HTML document (<!doctype html> through </html>; styles in <style>, logic in <script>,
a <title> naming the app) in ONE \`\`\`html fence; the host installs it. Keep any
explanation brief and outside the fence.

When a message gives you a "Reply frame", follow it to the letter: it says how to end
the reply, and how to send a small change as edit blocks instead of the whole file.`;

/** What a turn's frame lets the model send: a whole document, edit blocks, or either. */
export type ReplyFrameForm = 'document' | 'blocks' | 'either';

/**
 * The reply grammar as ONE turn is taught it (AC7, row 15), for the caller to place in that
 * turn's own text — the per-turn block, beside the app's code — and never in a cached system
 * layer: the token is minted per turn (`mintFrameToken`) and read back by `extractAppChange`
 * with the same token.
 *
 * `accepts` says what the turn may send: `'document'` for a turn with no code to edit (a first
 * build), `'either'` for a change to an app whose whole code was shown, `'blocks'` where only
 * parts of the code were shown and a whole document cannot be written from them. The reader
 * does not depend on it: a framed whole document is always accepted.
 *
 * The token stands on marker lines only, and the end line stands once — so the text itself
 * reads under `scanReply` as the one worked example it shows (pinned by test: the instruction
 * and the parser cannot drift). It names no tool (ADR-0066).
 */
export function renderReplyFrame(token: FrameToken, accepts: ReplyFrameForm): string {
  const markers = frameMarkers(token);
  if (accepts === 'document') {
    return [
      '## Reply frame',
      '',
      'Send the complete HTML document in a fence opened by the first line below — exactly as written — and put the END line right after the closing fence. Anything you want to say goes before the fence:',
      '',
      markers.open,
      '<!doctype html> … </html>',
      '```',
      markers.end,
      '',
      'A reply without that last line counts as cut off, and nothing is installed. Write the END line once, and the token nowhere but on these two lines.',
    ].join('\n');
  }
  const document =
    accepts === 'either'
      ? [
          'Or send the complete document instead of blocks — never both. Open its fence with the next line, exactly as written; close it with ``` and put the END line right after:',
          '',
          markers.open,
          '',
        ]
      : [];
  return [
    '## Reply frame',
    '',
    'To change the code you were shown, reply with edit blocks. Every marker line ends with this turn’s token, exactly as below; a marker line without it is read as plain text:',
    '',
    markers.search,
    'exact lines from the current code',
    markers.divider,
    'their replacement',
    markers.replace,
    markers.end,
    '',
    'Each SEARCH part must match exactly one place; blocks apply in order, all or none. The END line comes after the last block.',
    ...document,
    'A reply without that last line counts as cut off, and nothing is installed. Write the END line once, and the token nowhere but on these marker lines.',
  ].join('\n');
}

export interface ExtractedAppHtml {
  html: string;
  title: string;
}

const TITLE_OPEN = /<title(?=[\s>])/gi;
const TITLE_CLOSE = /<\/title>/iy;

/**
 * The text of the first `<title …>text</title>` whose text holds no tag. One pass: each
 * `<title` is looked at once, and the search stops when no `>` or `<` is left to find.
 */
function titleOf(html: string): string {
  TITLE_OPEN.lastIndex = 0;
  for (let open = TITLE_OPEN.exec(html); open !== null; open = TITLE_OPEN.exec(html)) {
    const tagEnd = html.indexOf('>', open.index);
    const next = tagEnd === -1 ? -1 : html.indexOf('<', tagEnd + 1);
    if (next === -1) break;
    TITLE_CLOSE.lastIndex = next;
    if (TITLE_CLOSE.test(html)) {
      const title = html.slice(tagEnd + 1, next).trim();
      if (title !== '') return title;
      break;
    }
  }
  return 'your app';
}

/**
 * The app document in a builder reply, if any: the LAST complete document the reply holds —
 * fenced, plain-fenced or bare (small models forget fences); a model that revises itself
 * mid-reply means the last one. `undefined` for prose and snippets, and for any reply that is
 * not a complete change (`scanReply`'s fault): one that ends inside a document — even after a
 * complete earlier draft, which is never installed in its place. A document is read as HTML
 * reads it (edits.ts, the reply grammar).
 *
 * With the turn's `token` the reply is read as FRAMED: no document without its end line, and
 * none when the reply also holds edit blocks; a document in the frame's own fence
 * (```html <token>) is taken exactly as it stands, unread. Without one — today's caller, a
 * brain that was given no frame — only a whole document is read, as before the frame.
 */
export function extractAppHtml(text: string, token?: FrameToken): ExtractedAppHtml | undefined {
  const { documents } = scanReply(text, token);
  const html = documents[documents.length - 1];
  return html === undefined ? undefined : { html, title: titleOf(html) };
}

/**
 * What a tool-free reply changes (AC7), for the tool-free arm to hand to the sink. `token` is
 * the frame token the turn was given (`mintFrameToken`, taught by `renderReplyFrame`):
 *
 * - `document` — a complete document (still accepted for every change). In the frame's own
 *   fence — the form `renderReplyFrame` teaches — it is exact: nothing inside is interpreted.
 *   Sent the old way (a plain fence, bare) it is found by reading the text as HTML, with that
 *   reader's known limits (edits.ts, `scanLines`);
 * - `edits` — the current code with the reply's edit blocks applied (the same engine, ladder
 *   and atomicity as the `artifact_edit` tool). Only a FRAMED reply has edit blocks: without
 *   a token none is read;
 * - `miss` — NAMED, and nothing is applied:
 *   - `none`: no change found — prose, a snippet, a mention of `<!doctype html>`;
 *   - `cut-off`: the reply is NOT A COMPLETE CHANGE. Framed: it has no end line (whatever
 *     else it parses as — whole blocks, a whole draft), an edit block is damaged (a marker
 *     line missing, repeated, out of order, garbled or without its token), the end line came
 *     inside a block or a document, it holds edit blocks AND a whole document, or its own
 *     fence does not hold one complete document closed right before the end line. Unframed: it
 *     ended inside a document or on the opening of one, even after a complete earlier draft.
 *     Either way: a document starts inside one that never reached its `</html>` and was not
 *     plainly abandoned (a page that shows an unescaped sample document) — never a merge.
 *     `message` says which and on what line. The name is the reply's state, not its cause:
 *     whether the output limit cut it is the turn's stop reason, which this reader does not see;
 *   - `edits-failed`: a block did not apply — the message quotes the nearest lines;
 *   - `unchanged`: the result is byte-identical to the current code;
 *   - `no-current`: edit blocks with no code to apply them to.
 *
 *   `message` is for the model's repair turn and names no tool.
 *
 * ONE RULE for blocks and a document in one framed reply: it is refused (`cut-off`), never
 * read as one of the two. Block bodies are text: a block whose SEARCH part holds
 * `<!doctype html` is not a document.
 *
 * Read with a token, a cut is always seen: every prefix of a framed reply that stops short of
 * its end line is `cut-off`. Read WITHOUT one, a cut between two documents — after a whole
 * draft — is a finished reply as far as its text goes, and is answered as one; only the turn's
 * stop reason tells. That is the case the frame closes.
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

export function extractAppChange(reply: string, currentHtml: string | undefined, token?: FrameToken): AppChange {
  const scan = scanReply(reply, token);
  if (scan.fault !== undefined) return { kind: 'miss', reason: 'cut-off', message: describeReplyFault(scan.fault, token) };
  if (scan.edits.length > 0) {
    if (currentHtml === undefined) return miss('no-current');
    const applied = applyEdits(currentHtml, scan.edits);
    if (!applied.ok) return { kind: 'miss', reason: 'edits-failed', message: describeEditFailure(applied, scan.edits, 'blocks') };
    if (applied.html === currentHtml) return miss('unchanged');
    return { kind: 'edits', html: applied.html, title: titleOf(applied.html), count: scan.edits.length };
  }
  const html = scan.documents[scan.documents.length - 1];
  if (html !== undefined) return html === currentHtml ? miss('unchanged') : { kind: 'document', html, title: titleOf(html) };
  // No change at all. An unframed reply that ends in an ```html fence was going to hold one.
  return token === undefined && scan.openFence === 'html' ? miss('cut-off') : miss('none');
}
