// appHtml.ts — the tool-free builder's app "envelope": with tools refused by the engine
// (see webllmAdapter.ts), the builder asks the model to send the app's code in its reply and
// this module extracts it for the artifact sink. The instruction (out) and the extractor (in)
// live together so they cannot drift apart.
//
// Chosen over a constrained-JSON envelope on purpose: plain text between marker lines is the
// easiest structure a 1–3B model reliably produces; JSON-escaping a whole HTML document is
// precisely where small models break. Blast radius of this path vs the tool path is
// documented in the task file (no KB consult round trip, no schema_apply/app_doc_write in
// webllm mode).
//
// Two readers, chosen by whether the turn was given a frame token (edits.ts, the reply
// grammar):
// - WITH a token the reply is read by the frame alone (`readFramedReply`): a document unit,
//   or edit blocks, closed by the END line. Nothing unframed is read.
// - WITHOUT one the reader is the one this file had before the frame — a fenced or bare
//   document, found by two patterns — with one rule added (`lastCompleteDocument`).

import { applyEdits, describeEditFailure, describeReplyFault, frameMarkers, readFramedReply, type FrameToken, type ReplyFault } from '../edits.js';

/**
 * Appended to the builder system prompt on EVERY tool-free arm (after the base layers):
 * webllm, and since TASK-20260906 the pinned host brain too — so the heading names the
 * situation (no file tools), never the brain (Gate-5 review: "in-browser model" was
 * riding into a Claude artifact's prompt).
 *
 * TASK-20261221-proven-updates AC7 (row 15): HOW a reply carries the code is the turn's
 * "Reply frame" (`renderReplyFrame`), whose marker lines carry a per-turn token — and a
 * volatile token must never enter a cached system layer. So this text teaches no grammar: it
 * says what an app is, defers to the frame, and keeps the plain ```html fence only for a turn
 * that gives no frame. It names no tool (ADR-0066). Its bytes count against
 * `HOST_BUILDER_SYSTEM_MAX_BYTES` (measured by the host kit's `brains.test.ts`; the ceiling is
 * not raised for it).
 */
export const WEBLLM_BUILD_SUFFIX = `## Building Apps Without File Tools

No file tools here. To build or change an app, send the COMPLETE single-file HTML
document (<!doctype html> through </html>; styles in <style>, logic in <script>, a
<title> naming the app); the host installs it. Keep any explanation brief.

When a message gives you a "Reply frame", answer in that frame, to the letter: it says
how to send the document or a small change. Only if no frame is given, send the
document in ONE \`\`\`html fence, explanation outside it.`;

/** What a turn's frame lets the model send: a whole document, edit blocks, or either. */
export type ReplyFrameForm = 'document' | 'blocks' | 'either';

/**
 * The reply grammar as ONE turn is taught it (AC7, row 15), for the caller to place in that
 * turn's own text — the per-turn block, after the app's code — and never in a cached system
 * layer: the token is minted per turn (`mintFrameToken`) and read back by `extractAppChange`
 * with the same token.
 *
 * `accepts` says what the turn may send: `'document'` for a turn with no code to edit (a first
 * build), `'either'` for a change to an app whose whole code was shown, `'blocks'` where only
 * parts of the code were shown and a whole document cannot be written from them. The reader
 * does not depend on it: a framed whole document is always accepted.
 *
 * One short example per form, each ending with the END line, and the token on marker lines
 * only. NEITHER EXAMPLE IS A CHANGE when a model copies it as it stands: the block example's
 * SEARCH part is in no app, and where the page goes the document example holds a line that is
 * not a document — the reader refuses it by name instead of installing a placeholder. With
 * real code in those places each example reads under `readFramedReply` as the unit it shows
 * (both pinned by test: the instruction and the reader cannot drift). It names no tool
 * (ADR-0066).
 */
export function renderReplyFrame(token: FrameToken, accepts: ReplyFrameForm): string {
  const markers = frameMarkers(token);
  const blockExample = [markers.search, 'exact lines from the current code', markers.divider, 'their replacement', markers.replace, markers.end];
  const documentExample = [markers.documentOpen, '(your complete document: <!doctype html> first, </html> last)', markers.documentClose, markers.end];
  const blockRule = 'Each SEARCH part must match exactly one place; blocks apply in order, all or none.';
  const endRule = 'a reply without the END line counts as cut off, and nothing is installed. Write the token nowhere but on these marker lines.';
  if (accepts === 'document') {
    return [
      '## Reply frame',
      '',
      'Send the app as ONE complete HTML document between the two DOCUMENT lines, then the END line. Write the three marker lines exactly as below, each on a line of its own:',
      '',
      ...documentExample,
      '',
      `Between the DOCUMENT lines goes the document and nothing else: no \`\`\` fence, no words. Say anything else before them. The END line comes once, last: ${endRule}`,
    ].join('\n');
  }
  if (accepts === 'blocks') {
    return [
      '## Reply frame',
      '',
      'To change the code you were shown, reply with edit blocks, then the END line. Every marker line ends with this turn’s token, exactly as below, on a line of its own; a line without it is read as plain text:',
      '',
      ...blockExample,
      '',
      `${blockRule} The END line comes once, after the last block: ${endRule}`,
    ].join('\n');
  }
  return [
    '## Reply frame',
    '',
    'Reply in ONE of two forms, never both. Every marker line ends with this turn’s token, exactly as below, on a line of its own; a line without it is read as plain text.',
    '',
    'To change parts of the code you were shown: edit blocks, then the END line.',
    '',
    ...blockExample,
    '',
    blockRule,
    '',
    'Or the complete HTML document between the two DOCUMENT lines, and nothing else between them (no ``` fence), then the END line:',
    '',
    ...documentExample,
    '',
    `The END line comes once, last: ${endRule}`,
  ].join('\n');
}

export interface ExtractedAppHtml {
  html: string;
  title: string;
}

const TITLE_OPEN = /<title/gi;
const TITLE_CLOSE = /<\/title>/iy;

/**
 * The app's title, exactly as the pattern /<title[^>]*>([^<]*)<\/title>/i finds it — the text
 * of the first `<title…>text</title>` whose text holds no tag — in ONE pass: every `<title`
 * that stands before a tag's `>` shares that `>` and its fate, so the search moves on past it
 * (the pattern itself rescans from each one: minutes for a megabyte of `<title `).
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
    TITLE_OPEN.lastIndex = tagEnd;
  }
  return 'your app';
}

// ── The reader without a token ──────────────────────────────────────────────────────────────
//
// What this file read before the frame, and still reads for a caller that gives none: the LAST
// complete document among the reply's fenced blocks (a model that revises itself mid-reply
// means the last one), else a bare unfenced document — small models forget fences. Two
// patterns said it all:
//
//     a fence      /```(?:html)?\s*\n([\s\S]*?)```/g
//     a document   /<!doctype html[\s\S]*?<\/html\s*>/gi
//
// The functions below answer exactly what those patterns answer, by walking the text once
// instead of backtracking over it (an opening fence followed by a megabyte of line breaks took
// the patterns minutes) — with ONE rule added (AC7): a document runs through the LAST
// `</html>` of the text it was found in, so an app whose script carries the string "</html>"
// is not cut in half.
//
// It reads no HTML and sees no cut: a whole draft before a revision that was cut short is
// answered as the draft, and a bare page followed by prose that names `</html>` takes that
// prose with it. That is why a turn that can be given a frame token is given one.

const DOCTYPE = /<!doctype html/gi;
const HTML_CLOSE = /<\/html\s*>/gi;
const SPACE_RUN = /\s+/y;
const FENCE = '```';
const BACKTICK = 96;

/**
 * The last complete document in `region` — the last match of the document pattern — from its
 * doctype through the LAST `</html>` of the region.
 */
function lastCompleteDocument(region: string): string | undefined {
  let start = -1;
  let end = 0;
  for (;;) {
    DOCTYPE.lastIndex = end;
    const doctype = DOCTYPE.exec(region);
    if (doctype === null) break;
    HTML_CLOSE.lastIndex = doctype.index + doctype[0].length;
    const close = HTML_CLOSE.exec(region);
    // No `</html>` after this doctype: none after a later one either.
    if (close === null) break;
    start = doctype.index;
    end = close.index + close[0].length;
  }
  if (start === -1) return undefined;
  HTML_CLOSE.lastIndex = end;
  for (let close = HTML_CLOSE.exec(region); close !== null; close = HTML_CLOSE.exec(region)) end = close.index + close[0].length;
  return region.slice(start, end);
}

/**
 * What each fence of `text` holds, as the fence pattern reads it: ``` (and `html`, if it
 * follows), white space through a line break, then everything up to the next ```.
 */
function fenceContents(text: string): string[] {
  const contents: string[] = [];
  let at = text.indexOf(FENCE);
  while (at !== -1) {
    const label = at + FENCE.length;
    // (In a longer run of backticks only the last three can open a fence: the others are followed by one.)
    if (text.charCodeAt(label) === BACKTICK) {
      let runEnd = label + 1;
      while (text.charCodeAt(runEnd) === BACKTICK) runEnd += 1;
      at = runEnd - FENCE.length;
      continue;
    }
    const space = text.startsWith('html', label) ? label + 4 : label;
    // The white space after the opener must hold a line break; the content starts after its
    // last one. (A printable ASCII character there is no white space: skip the pattern.)
    const next = text.charCodeAt(space);
    SPACE_RUN.lastIndex = space;
    let lineBreak = (next <= 32 || next >= 128) && SPACE_RUN.test(text) ? SPACE_RUN.lastIndex - 1 : -1;
    while (lineBreak >= space && text[lineBreak] !== '\n') lineBreak -= 1;
    if (lineBreak < space) {
      at = text.indexOf(FENCE, at + 1);
      continue;
    }
    const close = text.indexOf(FENCE, lineBreak + 1);
    // An opener with nothing to close it: no later one has, either.
    if (close === -1) break;
    contents.push(text.slice(lineBreak + 1, close));
    at = text.indexOf(FENCE, close + FENCE.length);
  }
  return contents;
}

/** The document a reply read WITHOUT a token holds: the last fence's that has one, else a bare one. */
function plainDocument(text: string): string | undefined {
  let last: string | undefined;
  for (const content of fenceContents(text)) last = lastCompleteDocument(content) ?? last;
  return last ?? lastCompleteDocument(text);
}

/** A doctype as a document unit may open with one: any white space between its two words. */
const ANY_DOCTYPE = /<!doctype\s+html/gi;

/**
 * Whether `text` visibly holds a whole document: a doctype with a `</html>` somewhere after
 * it. Asked only of a framed reply that holds no unit — to NAME its miss, never to read it.
 */
function holdsDocument(text: string): boolean {
  ANY_DOCTYPE.lastIndex = 0;
  const doctype = ANY_DOCTYPE.exec(text);
  if (doctype === null) return false;
  HTML_CLOSE.lastIndex = doctype.index + doctype[0].length;
  return HTML_CLOSE.test(text);
}

/**
 * The app document in a builder reply, if any.
 *
 * With the turn's `token` the reply is read as FRAMED: the document is the one unit between
 * the turn's two DOCUMENT lines, taken exactly as it stands, in a reply closed by its END
 * line — `undefined` for a reply that sends edit blocks, is refused, or does not use the
 * frame.
 *
 * Without one — today's caller in builder.ts, a brain that was given no frame — it is the
 * LAST complete document the reply holds, fenced or bare, as before the frame.
 */
export function extractAppHtml(text: string, token?: FrameToken): ExtractedAppHtml | undefined {
  let html: string | undefined;
  if (token === undefined) {
    html = plainDocument(text);
  } else {
    const read = readFramedReply(text, token);
    if (read.kind === 'document') html = read.html;
  }
  return html === undefined ? undefined : { html, title: titleOf(html) };
}

/**
 * What a tool-free reply changes (AC7), for the tool-free arm to hand to the sink. `token` is
 * the frame token the turn was given (`mintFrameToken`, taught by `renderReplyFrame`); with it
 * the reply is read by the frame alone:
 *
 * - `document` — the one complete document between the turn's DOCUMENT lines (still accepted
 *   for every change), byte for byte: nothing inside the unit is interpreted;
 * - `edits` — the current code with the reply's edit blocks applied (the same engine, ladder
 *   and atomicity as the `artifact_edit` tool);
 * - `miss` — NAMED, and nothing is applied:
 *   - `none`: no change found — the reply holds no unit of its turn and no code that looks
 *     like one: prose, a snippet, a mention of `<!doctype html>`. With its END line or without;
 *   - `unframed`: the reply DID NOT USE THIS TURN'S FRAME — it holds no unit of its turn, but
 *     visibly holds a whole document, or lines that begin like edit-block or DOCUMENT markers,
 *     without the token. None of it is read; `message` sends the model back to the turn's
 *     Reply frame, so the repair call re-asks in the frame (and must carry one);
 *   - `cut-off`: the reply is NOT A COMPLETE CHANGE — it used the frame and the frame refuses
 *     it: no END line (whatever else it holds — whole blocks, a whole document), a unit
 *     damaged (a marker line missing, repeated, out of place or misspelled; the END line
 *     inside a unit), a document unit that is not one complete document, two documents, a
 *     document AND blocks, a marker line after the END line. `fault` names which and on what
 *     line; `message` says it in words. The name is the reply's state, not its cause: whether
 *     the output limit cut it is the turn's stop reason, which this reader does not see;
 *   - `edits-failed`: a block did not apply — the message quotes the nearest lines;
 *   - `unchanged`: the result is byte-identical to the current code;
 *   - `no-current`: edit blocks with no code to apply them to.
 *
 *   `message` is for the model's repair turn and names no tool.
 *
 * Read with a token, a cut is always seen: every prefix of a framed reply that stops short of
 * its END line is a miss. Text without the token is prose whatever it looks like, so prose
 * beside a unit — an unframed page, a block of another grammar — never changes what the unit
 * means, and is never a reason to refuse it.
 *
 * WITHOUT a token only a whole document is accepted, found as `extractAppHtml` finds it:
 * `document`, `unchanged` or `none` — never edits, and never `cut-off`: that reader sees no
 * cut, so its caller must not install its document unless the model's stop was natural.
 */
export type AppChange =
  | { kind: 'document'; html: string; title: string }
  | { kind: 'edits'; html: string; title: string; count: number }
  | { kind: 'miss'; reason: AppChangeMiss; message: string; fault?: ReplyFault };

export type AppChangeMiss = 'none' | 'unframed' | 'cut-off' | 'edits-failed' | 'unchanged' | 'no-current';

const MISS_MESSAGES = {
  none: 'The reply held no complete HTML document and no edit blocks, so the app was not changed.',
  unchanged: 'The reply’s code is identical to the current version, so the app was not changed.',
  'no-current': 'Edit blocks need the app’s current code and this app has none yet — send the complete HTML document.',
} as const;

const miss = (reason: keyof typeof MISS_MESSAGES): AppChange => ({ kind: 'miss', reason, message: MISS_MESSAGES[reason] });

/**
 * The miss for code sent outside the frame. It names no form — the turn's own "Reply frame"
 * says which the turn may send, and a repair that offered the other would be taken up on it.
 */
function unframedMiss(token: FrameToken): AppChange {
  const message =
    `The reply did not use this turn’s frame, so none of its code was read. Send it again exactly as the Reply frame shows: ` +
    `every marker line ends with the token ${token}, on a line of its own, and the last line is ${frameMarkers(token).end}. Nothing was changed.`;
  return { kind: 'miss', reason: 'unframed', message };
}

const documentChange = (html: string, currentHtml: string | undefined): AppChange =>
  html === currentHtml ? miss('unchanged') : { kind: 'document', html, title: titleOf(html) };

export function extractAppChange(reply: string, currentHtml: string | undefined, token?: FrameToken): AppChange {
  if (token === undefined) {
    const html = plainDocument(reply);
    return html === undefined ? miss('none') : documentChange(html, currentHtml);
  }
  const read = readFramedReply(reply, token);
  switch (read.kind) {
    case 'refused':
      return { kind: 'miss', reason: 'cut-off', message: describeReplyFault(read.fault, token), fault: read.fault };
    case 'nothing':
      return read.unframedMarkers || holdsDocument(reply) ? unframedMiss(token) : miss('none');
    case 'document':
      return documentChange(read.html, currentHtml);
    case 'edits': {
      if (currentHtml === undefined) return miss('no-current');
      const applied = applyEdits(currentHtml, read.edits);
      if (!applied.ok) return { kind: 'miss', reason: 'edits-failed', message: describeEditFailure(applied, read.edits, 'blocks') };
      if (applied.html === currentHtml) return miss('unchanged');
      return { kind: 'edits', html: applied.html, title: titleOf(applied.html), count: read.edits.length };
    }
  }
}
