// appChange.test.ts — TASK-20261221-proven-updates AC7: what a TOOL-FREE reply changes.
//
// `extractAppChange(reply, currentHtml, token?, form?)` answers exactly one of: a whole
// document, the current code with the reply's edit blocks applied, or a NAMED miss — and
// nothing is applied on a miss. Edit blocks spare a small brain re-emitting the whole file
// into its output cap.
//
// Row 15 — WITH the turn's token (and the form the turn takes) the reply is read by the frame
// alone (framedReply.test.ts has the grammar, replyCount.test.ts the count): a document is the
// unit between the two DOCUMENT lines, edits are the SEARCH/REPLACE blocks, the END line is
// last and says how many units were sent, and nothing unframed is read.
//
// WITHOUT a token the reader is `main`'s — the pre-task extractor, kept for a caller that
// gives no frame — plus ONE rule: a document runs through its LAST `</html>`, so an app whose
// script carries the string "</html>" is not cut in half. The first group pins exactly that,
// against `main`'s own code; `extractAppChange` then accepts only that whole document.
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  SYSTEM_BLOCK_SEPARATOR,
  buildHostSystemPrompt,
} from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import { EDIT_BLOCK_MARKERS, frameMarkers, parseEditBlocks, type FrameToken, type ReplyFrameForm } from '../agent/edits.js';
import { HOST_BUILDER_SYSTEM_MAX_BYTES } from '../agent/promptBudget.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange as readAppChange, extractAppHtml, renderReplyFrame, WEBLLM_BUILD_SUFFIX, type AppChange } from '../agent/webllm/appHtml.js';

import { endLine, seeded, tokenFor, unitsClosed } from './frameTokens.js';

const CURRENT = [
  '<!doctype html>',
  '<html><head><title>Counter</title></head>',
  '<body>',
  '  <button style="color: red">add</button>',
  '</body>',
  '</html>',
].join('\n');

/** Every tool name a tool-free brain must never be told to call — the packages' own constants. */
const TOOL_NAMES = [
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
  ARTIFACT_WRITE_TOOL_NAME,
];

/** This turn's frame token, its marker lines, and its END line for a reply of `units` units. */
const T = tokenFor(CURRENT);
const M = frameMarkers(T);
const END = (units: number): string => endLine(T, units);
const block = (search: string, replace: string): string => [M.search, search, M.divider, replace, M.replace].join('\n');
/** `html` as a document unit: between this turn's two DOCUMENT lines. */
const unit = (html: string): string => [M.documentOpen, html, M.documentClose].join('\n');
/**
 * `framed` ends a reply with the END line of a model that counts exactly what it framed — one
 * unit per closing line of the turn. (The count itself is under test in replyCount.test.ts.)
 */
const framed = (...parts: string[]): string => `${parts.join('\n')}\n${END(unitsClosed(parts.join('\n'), M))}`;
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;

/**
 * `extractAppChange` — and, for EVERY reply this file reads without a token, what the frame
 * adds: read WITH a token, text that does not use the frame is never a change, and a document
 * it holds is named as unframed rather than installed.
 */
function extractAppChange(reply: string, currentHtml: string | undefined, token?: FrameToken, form: ReplyFrameForm = 'either'): AppChange {
  if (token !== undefined) return readAppChange(reply, currentHtml, token, form);
  const got = readAppChange(reply, currentHtml);
  const underToken = readAppChange(reply, currentHtml, T, 'either');
  expect(underToken.kind, 'read with a token').toBe('miss');
  if (got.kind === 'document') expect(underToken, 'read with a token').toMatchObject({ reason: 'unframed' });
  return got;
}

// ── `main`'s extractor, verbatim (git show main:apps/playground/src/agent/webllm/appHtml.ts) ──

const MAIN_DOCUMENT_PATTERN = /<!doctype html[\s\S]*?<\/html\s*>/gi;
const MAIN_FENCE_PATTERN = /```(?:html)?\s*\n([\s\S]*?)```/g;

function mainLastCompleteDocument(text: string): string | undefined {
  const matches = [...text.matchAll(MAIN_DOCUMENT_PATTERN)];
  return matches[matches.length - 1]?.[0];
}

function mainExtractAppHtml(text: string): { html: string; title: string } | undefined {
  const candidates: string[] = [];
  for (const match of text.matchAll(MAIN_FENCE_PATTERN)) {
    const doc = mainLastCompleteDocument(match[1] ?? '');
    if (doc !== undefined) candidates.push(doc);
  }
  if (candidates.length === 0) {
    const bare = mainLastCompleteDocument(text);
    if (bare !== undefined) candidates.push(bare);
  }
  const html = candidates[candidates.length - 1];
  if (html === undefined) return undefined;
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  return { html, title: title !== undefined && title !== '' ? title : 'your app' };
}

/**
 * …and the same code with the ONE rule this task adds: the document `main` found — the last
 * one in its fence, or in the reply — runs on through the LAST `</html>` of the text it was
 * found in. Nothing else differs.
 */
function ruledExtractAppHtml(text: string): { html: string; title: string } | undefined {
  const lastCompleteDocument = (region: string): string | undefined => {
    const matches = [...region.matchAll(MAIN_DOCUMENT_PATTERN)];
    const last = matches[matches.length - 1];
    if (last === undefined) return undefined;
    let end = last.index + last[0].length;
    for (const close of region.matchAll(/<\/html\s*>/gi)) end = Math.max(end, close.index + close[0].length);
    return region.slice(last.index, end);
  };
  const candidates: string[] = [];
  for (const match of text.matchAll(MAIN_FENCE_PATTERN)) {
    const doc = lastCompleteDocument(match[1] ?? '');
    if (doc !== undefined) candidates.push(doc);
  }
  if (candidates.length === 0) {
    const bare = lastCompleteDocument(text);
    if (bare !== undefined) candidates.push(bare);
  }
  const html = candidates[candidates.length - 1];
  if (html === undefined) return undefined;
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  return { html, title: title !== undefined && title !== '' ? title : 'your app' };
}

describe('without a token the reader is `main`’s, plus one rule: a document runs through its LAST </html> (AC7)', () => {
  const draft = CURRENT.replace('Counter', 'Draft');
  const revision = CURRENT.replace('red', 'blue');
  const SELF_REFERENTIAL = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head><body>',
    '<script>',
    "  const shell = '<html><body></body></html>';",
    '  download(shell);',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
  /** A page whose script holds a whole inner document as a string. */
  const EXPORTER = [
    '<!doctype html>',
    '<html><head><title>Exporter</title></head><body>',
    '<script>',
    "  const page = '<!doctype html><html><body>' + rows + '</body></html>';",
    '  save(page);',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
  const withBackticks = CURRENT.replace('<body>', "<body>\n<script>const md = '```js\\nx\\n```';</script>");
  const tiny = '<!doctype html><html><head><title>Hi</title></head><body>hi</body></html>';
  const legacy = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"\n  "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">\n<html><head><title>Old</title></head><body>x</body>\n</html>`;

  /** Replies of every shape the retired reader's tests sent — what they answer now is `main`'s answer. */
  const REPLIES: string[] = [
    `here is your app:\n\n${fenced(revision)}\n\nenjoy!`,
    fenced(revision),
    `Updated:\n\`\`\`\n${revision}\n\`\`\`\n`,
    `\`\`\`html\n${revision}\`\`\`\nDone.`,
    `\`\`\`html\n${revision}\n\nEnjoy your app!`,
    `Here you go:\n${revision}\nEnjoy.\n`,
    `Sure! ${revision}`,
    revision,
    `\`\`\`markdown\n# Counter\n\n${fenced(revision)}\n\nEnjoy.\n\`\`\``,
    `${fenced(draft)}\nActually, better:\n${fenced(revision)}\n`,
    `${fenced(draft)}\nActually, better:\n${revision}\nDone.`,
    `${fenced(draft)}\nBetter: ${revision}\n`,
    `${fenced(draft)}\nBetter:\n\`\`\`html${revision}\`\`\``,
    `${fenced(draft)}\nActually, better:\n\`\`\`\n${revision}\n\`\`\`\n`,
    `First try:\n${draft}\nBetter:\n${revision}\nDone.`,
    `${draft}\n\nRevised:\n\n${fenced(revision)}`,
    `\`\`\`html\n${draft}\n${revision}\n\`\`\``,
    `\`\`\`html\n${draft}\`\`\`\nrevised:\n\`\`\`html\n${revision}\`\`\`\n`,
    `${fenced(draft)}\nBetter:\n${fenced(legacy)}`,
    fenced(SELF_REFERENTIAL),
    `Here you go:\n${SELF_REFERENTIAL}\nEnjoy.`,
    fenced(EXPORTER),
    `Here:\n${EXPORTER}\nEnjoy.`,
    fenced(withBackticks),
    `${fenced(draft)}\nSmaller:\n${fenced(SELF_REFERENTIAL)}`,
    `\`\`\`HTML\n${revision}\n\`\`\``,
    `\`\`\`xml\n${revision}\n\`\`\``,
    `\`\`\`\`html\n${revision}\n\`\`\`\``,
    `\`\`\`html${tiny}\`\`\``,
    `\`\`\`${tiny}\`\`\``,
    `<answer>\n${revision}\n</answer>\n\nEnjoy.`,
    `Step 1:\n\`\`\`js\nx = 1;\`\`\`\nStep 2:\n${revision}`,
    `${fenced(revision)}\nThe export builds its page like this:\n\`\`\`js\nconst page = '<!doctype html><html><body>' + rows + '</body></html>';\n\`\`\`\n`,
    `Run this:\n\`\`\`bash\ncat > index.html <<'EOF'\n${revision}\nEOF\n\`\`\``,
    `${revision}\nI kept the <!doctype html> line and the \`</html>\` at the end.\n`,
    `${revision}\n\nRemember: the file must end with </html> and nothing else.`,
    `${fenced(revision)}\nA minimal page is <!doctype html><html><body>Hello</body></html> and nothing more.`,
    `${fenced(revision)}\nThe button:\n\`\`\`html\n<button>add</button>\n`,
    `${fenced(draft)}\nActually, better:\n\`\`\`html\n${revision.slice(0, revision.indexOf('</body>'))}`,
    `${fenced(draft)}\nBetter:\n\`\`\`html\n`,
    `Here is the app:\n\`\`\`html\n${SELF_REFERENTIAL.slice(0, SELF_REFERENTIAL.indexOf('download'))}`,
    `Here:\r\n\`\`\`html\r\n${revision.split('\n').join('\r\n')}\r\n\`\`\`\r\n`,
    'just chatting, no app here',
    '```html\n<button>snippet</button>\n```',
    '<!doctype html><html><body>never closed',
    'It runs from <!doctype html> to </html>, as before.',
    'Your file should start with <!doctype html>',
    '',
  ];

  it('an app whose script contains "</html>" comes back whole — fenced or bare', () => {
    expect(extractAppHtml(fenced(SELF_REFERENTIAL))?.html).toBe(SELF_REFERENTIAL);
    expect(extractAppHtml(`Here you go:\n${SELF_REFERENTIAL}\nEnjoy.`)?.html).toBe(SELF_REFERENTIAL);
    // `main` cut both at the string in the script.
    expect(mainExtractAppHtml(fenced(SELF_REFERENTIAL))?.html).not.toBe(SELF_REFERENTIAL);
  });

  it('backticks inside the code do not lose the document', () => {
    expect(extractAppHtml(fenced(withBackticks))?.html).toBe(withBackticks);
  });

  it('a document whose script holds a whole inner document as a string is ONE document, not two', () => {
    expect(extractAppHtml(fenced(EXPORTER))).toEqual({ html: EXPORTER, title: 'Exporter' });
    expect(extractAppHtml(`Here:\n${EXPORTER}\nEnjoy.`)).toEqual({ html: EXPORTER, title: 'Exporter' });
  });

  it('a reply holding several documents installs the LAST one, never a merge — as on main', () => {
    const replies = [
      `First try:\n${draft}\nBetter:\n${revision}\nDone.`,
      `\`\`\`html\n${draft}\`\`\`\nrevised:\n\`\`\`html\n${revision}\`\`\`\n`,
      `${fenced(draft)}\nrevised:\n\`\`\`html\n${revision}\`\`\``,
      `\`\`\`html\n${draft}\n${revision}\n\`\`\``,
      `${fenced(draft)}\nActually, better:\n${fenced(revision)}`,
    ];
    for (const reply of replies) {
      expect(extractAppHtml(reply), reply).toEqual({ html: revision, title: 'Counter' });
      expect(extractAppHtml(reply), reply).toEqual(mainExtractAppHtml(reply));
    }
  });

  it('a document keeps the reply’s own bytes — CRLF line endings included', () => {
    const crlf = revision.split('\n').join('\r\n');
    expect(extractAppChange(`Here:\r\n\`\`\`html\r\n${crlf}\r\n\`\`\`\r\n`, CURRENT)).toEqual({ kind: 'document', html: crlf, title: 'Counter' });
  });

  it('on every reply shape, and on every prefix of each, the answer is main’s — with the document run through its last </html>', () => {
    let read = 0;
    let found = 0;
    let longer = 0;
    for (const reply of REPLIES) {
      for (let cut = 0; cut <= reply.length; cut += 1) {
        const text = reply.slice(0, cut);
        const got = extractAppHtml(text);
        const main = mainExtractAppHtml(text);
        const where = `cut at ${cut} of ${JSON.stringify(reply.slice(0, 40))}…`;
        expect(got, where).toEqual(ruledExtractAppHtml(text));
        // What the rule can and cannot do: it never finds a document where main found none, never
        // drops one, never starts it elsewhere — it only lets it run further.
        expect(got === undefined, where).toBe(main === undefined);
        if (got !== undefined && main !== undefined) {
          expect(got.html.startsWith(main.html), where).toBe(true);
          expect(got.html, where).toMatch(/<\/html\s*>$/i);
          found += 1;
          if (got.html !== main.html) longer += 1;
        }
        read += 1;
      }
    }
    expect(read).toBeGreaterThan(8_000);
    expect(found).toBeGreaterThan(2_000);
    // Most answers are main's byte for byte; the rule shows only where a closing tag follows the first.
    expect(longer).toBeGreaterThan(0);
    expect(longer).toBeLessThan(found / 4);
    expect(extractAppHtml(REPLIES[0]!)).toEqual(mainExtractAppHtml(REPLIES[0]!));
  });

  it('…and on 20,000 texts made of the pieces a reply is built from: fences, doctypes, closing tags, white space', () => {
    const PIECES = [
      ...['```', '```html', '```HTML', '````', '`', '\n', '\n', ' ', '\r\n', '\t', '\u00a0', '\f'],
      ...['<!doctype html>', '<!DOCTYPE HTML>', '<!doctype html', '<!doctype  html>', '</html>', '</HTML >', '</html\n>', '</html', '<html>', '<body>x</body>', 'text', '>', 'html'],
      // Titles as main's pattern reads them: any `<title…>`, the first whose text holds no tag.
      ...['<title>T</title>', '<title> </title>', '<title-bar>B</title>', '<titlebar>', '<title/>', '<title ', '<TITLE>U</TITLE>', '</title>', '<title\n'],
    ];
    const random = seeded(20261221);
    let found = 0;
    for (let sample = 0; sample < 20_000; sample += 1) {
      const length = 1 + Math.floor(random() * 16);
      let text = '';
      for (let piece = 0; piece < length; piece += 1) text += PIECES[Math.floor(random() * PIECES.length)]!;
      const got = extractAppHtml(text);
      expect(got, JSON.stringify(text)).toEqual(ruledExtractAppHtml(text));
      expect(got === undefined, JSON.stringify(text)).toBe(mainExtractAppHtml(text) === undefined);
      if (got !== undefined) found += 1;
    }
    expect(found).toBeGreaterThan(1_000);
  });

  it('the title is main’s too: the first <title…>text</title> whose text holds no tag, whatever follows "<title" in the tag', () => {
    const titled = (head: string): string => `<!doctype html><html><head>${head}</head><body></body></html>`;
    const cases: [string, string][] = [
      ['<title>Budget</title>', 'Budget'],
      ['<title id="t">  Budget  </title>', 'Budget'],
      ['<TITLE>Budget</TITLE>', 'Budget'],
      ['<title-bar>Budget</title>', 'Budget'],
      ['<titlebar>Old</title><title>New</title>', 'Old'],
      ['<title/>Budget</title>', 'Budget'],
      ['<title><b>Bold</b></title><title>Plain</title>', 'Plain'],
      ['<title> </title><title>Second</title>', 'your app'],
      ['<title>Never closed', 'your app'],
      ['', 'your app'],
    ];
    for (const [head, title] of cases) {
      expect(extractAppHtml(titled(head))?.title, head).toBe(title);
      expect(mainExtractAppHtml(titled(head))?.title, head).toBe(title);
    }
  });

  it('as on main, a cut is not seen from the text: a whole draft before a revision that was cut is answered — the case the frame closes', () => {
    // (Slices 6 and 12 give every tool-free turn a token; a caller that reads without one must
    // treat a document as not applied unless the model's stop was natural.)
    const cutRevision = `${fenced(draft)}\nActually, better:\n\`\`\`html\n${revision.slice(0, revision.indexOf('</body>'))}`;
    expect(extractAppHtml(cutRevision)).toEqual({ html: draft, title: 'Draft' });
    expect(extractAppHtml(cutRevision)).toEqual(mainExtractAppHtml(cutRevision));
    const cutAtInnerClose = `Here is the app:\n\`\`\`html\n${SELF_REFERENTIAL.slice(0, SELF_REFERENTIAL.indexOf('download'))}`;
    expect(extractAppHtml(cutAtInnerClose)).toEqual(mainExtractAppHtml(cutAtInnerClose));
    expect(extractAppHtml(cutAtInnerClose)?.html.endsWith("</html>")).toBe(true);
    // Read with the token those turns are given, neither is a change.
    for (const reply of [cutRevision, cutAtInnerClose]) expect(readAppChange(reply, CURRENT, T, 'either'), reply).toMatchObject({ kind: 'miss', reason: 'unframed' });
  });

  it('extractAppChange without a token accepts only that whole document: a document, "unchanged", or "no change found" — never edits, never a refusal', () => {
    const kinds = new Set<string>();
    for (const reply of [...REPLIES, framed(block('color: red', 'color: blue')), block('color: red', 'color: blue'), fenced(CURRENT)]) {
      const got = readAppChange(reply, CURRENT);
      const html = extractAppHtml(reply)?.html;
      if (html === undefined) expect(got, reply).toMatchObject({ kind: 'miss', reason: 'none' });
      else if (html === CURRENT) expect(got, reply).toMatchObject({ kind: 'miss', reason: 'unchanged' });
      else expect(got, reply).toEqual({ kind: 'document', html, title: extractAppHtml(reply)?.title });
      kinds.add(got.kind === 'miss' ? got.reason : got.kind);
    }
    expect([...kinds].sort()).toEqual(['document', 'none', 'unchanged']);
  });
});

describe('extractAppChange (AC7)', () => {
  it('a whole document is still accepted, with its title — in the turn’s frame, and as before when no frame was given', () => {
    const next = CURRENT.replace('red', 'blue');
    expect(extractAppChange(framed(unit(next)), CURRENT, T, 'either')).toEqual({ kind: 'document', html: next, title: 'Counter' });
    expect(extractAppChange(fenced(next), CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('edit blocks are applied to the current code', () => {
    const reply = framed(`Made it blue.\n\n${block('  <button style="color: red">add</button>', '  <button style="color: blue">add</button>')}`);
    expect(extractAppChange(reply, CURRENT, T, 'either')).toEqual({
      kind: 'edits',
      html: CURRENT.replace('red', 'blue'),
      title: 'Counter',
      count: 1,
    });
  });

  it('edit blocks go through the same tolerant ladder as the tool (a re-indented SEARCH still lands)', () => {
    const reply = framed(block('<button style="color: red">add</button>', '<button style="color: blue">add</button>'));
    const change = extractAppChange(reply, CURRENT, T, 'either');
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') expect(change.html).toBe(CURRENT.replace('red', 'blue'));
  });

  it('edit blocks win over a document-looking span they contain (the markers would otherwise ride into the app)', () => {
    const reply = framed(block('<!doctype html>', '<!doctype html>\n<!-- v2 -->'), block('</body>\n</html>', '<footer>x</footer>\n</body>\n</html>'));
    const change = extractAppChange(reply, CURRENT, T, 'either');
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') {
      expect(change.html).not.toContain(EDIT_BLOCK_MARKERS.divider);
      expect(change.html).not.toContain(T);
      expect(change.html).toContain('<!-- v2 -->');
      expect(change.html).toContain('<footer>x</footer>');
    }
    // A document is never read out of edit-block bodies.
    expect(extractAppHtml(reply, T, 'either')).toBeUndefined();
  });

  it('a block that does not apply is a named miss that quotes the nearest lines — and nothing is half-applied', () => {
    const reply = framed(block('color: red', 'color: blue'), block('<button style="colour: red">add', 'x'));
    const change = extractAppChange(reply, CURRENT, T, 'either');
    expect(change).toMatchObject({ kind: 'miss', reason: 'edits-failed' });
    if (change.kind === 'miss') {
      expect(change.message).toMatch(/^Edit block 2 did not match/);
      expect(change.message).toContain('line 4');
    }
  });

  it('a reply cut off mid-document is a named miss, not "no change"', () => {
    const cut = CURRENT.replace('red', 'blue').slice(0, CURRENT.indexOf('</body>'));
    expect(extractAppChange(`${M.documentOpen}\n${cut}`, CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'no-end-line' } });
    // …nor a document when the END line comes inside the open unit, or the unit closes on half a page.
    expect(extractAppChange([M.documentOpen, cut, END(1)].join('\n'), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'unclosed-document' } });
    expect(extractAppChange(framed(unit(cut)), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'incomplete-document' } });
  });

  it('a reply cut off mid-block is a named miss, and the complete blocks before it are NOT applied', () => {
    const reply = `${block('color: red', 'color: blue')}\n${M.search}\nadd\n${M.divider}\nplu`;
    expect(extractAppChange(reply, CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    // …nor when the END line comes inside the open block.
    expect(extractAppChange([reply, END(2)].join('\n'), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'unclosed-block' } });
  });

  it('a block that lost its closing marker refuses the reply — the next block’s markers never ride into the app (verify slice 2, finding 1)', () => {
    const { search, divider, replace } = M;
    const current = 'const a = 1;\nconst b = 1;';
    const reply = framed(search, 'const a = 1;', divider, 'const a = 2;', search, 'const b = 1;', divider, 'const b = 2;', replace);
    expect(extractAppChange(reply, current, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a reply cut inside the next block’s opening marker is cut-off, and the complete blocks before it are NOT applied (finding 5)', () => {
    const reply = `${block('color: red', 'color: blue')}\n\n${M.search.slice(0, 12)}`;
    expect(extractAppChange(reply, CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('prose and snippets are "no change found"', () => {
    expect(extractAppChange('Sure, I can do that.', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange('```html\n<button>snippet</button>\n```', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
    // Under a token the same, with no END line or with one that counts nothing: a reply that
    // never used the frame and holds no code is not a change that went wrong.
    for (const reply of ['Sure, I can do that.', '```html\n<button>snippet</button>\n```']) {
      expect(extractAppChange(reply, CURRENT, T, 'either'), reply).toMatchObject({ kind: 'miss', reason: 'none' });
      expect(extractAppChange(framed(reply), CURRENT, T, 'either'), reply).toMatchObject({ kind: 'miss', reason: 'none' });
    }
  });

  it('a document or blocks sent WITHOUT the turn’s frame are named — "did not use this turn’s frame" — and not installed', () => {
    const next = CURRENT.replace('red', 'blue');
    const bare = [EDIT_BLOCK_MARKERS.search, 'color: red', EDIT_BLOCK_MARKERS.divider, 'color: blue', EDIT_BLOCK_MARKERS.replace].join('\n');
    for (const reply of [fenced(next), next, framed(fenced(next)), bare, framed(bare)]) {
      const change = extractAppChange(reply, CURRENT, T, 'either');
      expect(change, reply).toMatchObject({ kind: 'miss', reason: 'unframed' });
      if (change.kind === 'miss') expect(change.message, reply).toMatch(/^The reply did not use this turn’s frame/);
    }
    // …and when the END line counts what was sent — one unit — none of it could be read: a mismatch, nothing installed.
    for (const text of [fenced(next), bare]) {
      expect(extractAppChange([text, END(1)].join('\n'), CURRENT, T, 'either'), text).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'count-mismatch', declared: 1, found: 0 } });
    }
  });

  it('a change that leaves the code byte-identical is named, not saved as a new version', () => {
    expect(extractAppChange(framed(block('color: red', 'color: red')), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'unchanged' });
    expect(extractAppChange(fenced(CURRENT), CURRENT)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
    expect(extractAppChange(framed(unit(CURRENT)), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'unchanged' });
  });

  it('edit blocks on a first build (no current code) are a named miss asking for the whole document', () => {
    expect(extractAppChange(framed(block('a', 'b')), undefined, T, 'either')).toMatchObject({ kind: 'miss', reason: 'no-current' });
  });

  it('a first build with a whole document is accepted', () => {
    expect(extractAppChange(fenced(CURRENT), undefined)).toMatchObject({ kind: 'document', html: CURRENT });
    expect(extractAppChange(framed(unit(CURRENT)), undefined, T, 'either')).toMatchObject({ kind: 'document', html: CURRENT });
  });

  it('every miss message is one plain sentence or quote that names no tool (ADR-0066: tool-free brains)', () => {
    const replies: [string, string | undefined, FrameToken?][] = [
      ['hi', CURRENT],
      [fenced(CURRENT), CURRENT],
      ['hi', CURRENT, T],
      [framed('hi'), CURRENT, T],
      [fenced(CURRENT.replace('red', 'blue')), CURRENT, T],
      [block('color: red', 'color: blue'), CURRENT, T],
      [framed(block('nope', 'x')), CURRENT, T],
      [framed(block('color: red', 'color: red')), CURRENT, T],
      [framed(block('a', 'b')), undefined, T],
      [framed(block('a', 'b'), unit(CURRENT)), CURRENT, T],
    ];
    const reasons = new Set<string>();
    for (const [reply, current, token] of replies) {
      const change = extractAppChange(reply, current, token);
      if (change.kind !== 'miss') throw new Error(`expected a miss for ${reply}`);
      reasons.add(change.reason);
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      expect(change.message).not.toContain('oldString');
      expect(change.message).not.toBe('');
    }
    expect([...reasons].sort()).toEqual(['cut-off', 'edits-failed', 'no-current', 'none', 'unchanged', 'unframed']);
  });
});

describe('a damaged edit block never yields a partial change (verify slice 2 second pass, finding 1)', () => {
  const { search, divider, replace } = M;
  const current = 'const a = 1;\nconst b = 1;';
  const A = [search, 'const a = 1;', divider, 'const a = 2;', replace];
  const B = [search, 'const b = 1;', divider, 'const b = 2;', replace];

  it('a block that lost its opening line: nothing is applied, and the miss names the line (the verifier’s two probes)', () => {
    const first = extractAppChange(framed(...A.slice(1), ...B), current, T, 'either');
    expect(first).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'stray-marker', line: 2 } });
    // Under a frame the fault shows on the divider: a marker line of the turn, with no block open for it.
    if (first.kind === 'miss') expect(first.message).toMatch(/^Line 2 is a marker line with nothing open/);

    // An opener with a file name after its token is text (the token is in the middle of the
    // line), so its block has no opening line either: the divider under it is the stray one.
    const second = extractAppChange(framed(...A, `${search} index.html`, ...B.slice(1)), current, T, 'either');
    expect(second).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'stray-marker', line: 8 } });
    // …and with the name before the token the line is text just the same — no line refuses
    // for what it looks like — and the miss quotes it, so the repair call can say which line it was.
    const named = `${EDIT_BLOCK_MARKERS.search} index.html ${T}`;
    const third = extractAppChange(framed(...A, named, ...B.slice(1)), current, T, 'either');
    expect(third).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'stray-marker', line: 8 }, nearMarkers: [{ line: 6, why: 'inexact', text: named }] });
    if (third.kind === 'miss') {
      expect(third.message).toMatch(/^Line 8 is a marker line with nothing open/);
      expect(third.message).toMatch(/\bLine 6\b/);
      expect(third.message).toContain(named);
    }
    if (second.kind === 'miss') expect(second.nearMarkers).toEqual([{ line: 6, why: 'inexact', text: `${search} index.html` }]);
  });

  it('complete blocks, then an unframed document that is cut off: the reply is cut off, the blocks are not applied', () => {
    const reply = [...A, ...B, '', '```html', '<!doctype html>', '<html><body>', '<p>cut'].join('\n');
    expect(extractAppChange(reply, current, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(reply, T, 'either')).toBeUndefined();
    // With its END line — two blocks were sent — the reply is WHOLE, and what stands under the
    // blocks is prose, unfinished or not: under a token nothing unframed is read.
    expect(extractAppChange(framed(reply), current, T, 'either')).toMatchObject({ kind: 'edits', html: 'const a = 2;\nconst b = 2;', count: 2 });
    // (An END line that counts the page as a third unit is a mismatch: nothing is applied.)
    expect(extractAppChange([reply, END(3)].join('\n'), current, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'count-mismatch', declared: 3, found: 2 } });
    expect(extractAppChange(framed(reply, '</body></html>', '```'), current, T, 'either')).toMatchObject({ kind: 'edits', html: 'const a = 2;\nconst b = 2;', count: 2 });
    expect(extractAppHtml(framed(reply), T, 'either')).toBeUndefined();
  });

  it('a complete document, then a damaged block: nothing is installed', () => {
    const next = CURRENT.replace('red', 'blue');
    for (const page of [fenced(next), unit(next)]) {
      const reply = [page, ...A.slice(0, 4)].join('\n');
      for (const text of [reply, framed(reply)]) {
        expect(extractAppChange(text, CURRENT, T, 'either'), text).toMatchObject({ kind: 'miss', reason: 'cut-off' });
        expect(extractAppHtml(text, T, 'either'), text).toBeUndefined();
      }
    }
  });

  it('a document with an edit block inside it is never installed — and no marker rides into the app', () => {
    const lines = CURRENT.replace('Counter', 'Tally').split('\n');
    const inner = block('  <button style="color: red">add</button>', '  <button style="color: blue">add</button>').split('\n');
    const reply = [...lines.slice(0, 3), ...inner, ...lines.slice(3)].join('\n');
    // Unframed around the block, the page is prose: the block is the change.
    for (const text of [framed(reply), framed(fenced(reply))]) {
      expect(extractAppChange(text, CURRENT, T, 'either')).toEqual({ kind: 'edits', html: CURRENT.replace('red', 'blue'), title: 'Counter', count: 1 });
      expect(extractAppHtml(text, T, 'either')).toBeUndefined();
    }
    // In a document unit, a block's marker line refuses the reply: a unit is never split.
    expect(extractAppChange(framed(unit(reply)), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off', fault: { reason: 'nested-marker', line: 5 } });
    expect(extractAppHtml(framed(unit(reply)), T, 'either')).toBeUndefined();
    // …and with the block damaged, nothing at all is installed.
    const damaged = framed(...lines.slice(0, 3), ...inner.slice(1), ...lines.slice(3));
    expect(extractAppChange(damaged, CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(extractAppHtml(damaged, T, 'either')).toBeUndefined();
  });

  it('a snippet of the file quoted before the edit — doctype and all — does not swallow the edit', () => {
    const quoted = '```html\n<!doctype html>\n<html><head><title>Counter</title></head>\n```';
    const edit = block('<title>Counter</title>', '<title>Tally</title>');
    expect(extractAppChange(framed(`The title sits in the head:\n${quoted}\nSo:\n${edit}\n`), CURRENT, T, 'either')).toEqual({
      kind: 'edits',
      html: CURRENT.replace('Counter', 'Tally'),
      title: 'Tally',
      count: 1,
    });
    // Quoted and then nothing: prose that holds no whole document — no change found.
    expect(extractAppChange(framed(`The title sits in the head:\n${quoted}`), CURRENT, T, 'either')).toMatchObject({ kind: 'miss', reason: 'none' });
  });

  it('a mention of the doctype or the closing tag beside a unit is prose: it refuses nothing and adds nothing', () => {
    const next = CURRENT.replace('red', 'blue');
    const MENTIONS = [
      'I kept the <!doctype html> line.',
      'The <!DOCTYPE html> <html> and <body> tags are unchanged.',
      'A minimal page is <!doctype html><html><body>Hello</body></html> and nothing more.',
      'The page now closes properly with </body></html>',
      'Better: <!doctype html>',
    ];
    for (const mention of MENTIONS) {
      expect(extractAppChange(framed(block('color: red', 'color: blue'), '', mention), CURRENT, T, 'either'), mention).toMatchObject({ kind: 'edits', html: next, count: 1 });
      expect(extractAppChange(framed(mention, unit(next), mention), CURRENT, T, 'either'), mention).toEqual({ kind: 'document', html: next, title: 'Counter' });
    }
  });

  it('every such miss is plain words for the model’s repair turn: no tool name, nothing applied', () => {
    const next = CURRENT.replace('red', 'blue');
    const replies = [
      [...A.slice(1), ...B, END(2)],
      [...A.slice(0, 4), ...B, END(2)],
      [search, 'const a = 1;', 'const a = 2;', replace, END(1)],
      [...A, ...B.slice(0, 3), END(2)],
      // Cut inside the next block's opening marker, and cut right after a whole block: no END line.
      [...A, '<<<<<<< SEAR'],
      [...A],
      [...A, `${search} index.html`, ...B.slice(1), END(2)],
      [...A, `${EDIT_BLOCK_MARKERS.search} index.html ${T}`, ...B.slice(1), END(2)],
      ['<!doctype html>', '<html>', ...A.slice(1), '</html>', END(1)],
      // The rules of a reply: one document, one kind of unit, a whole document that is one page, the END line last.
      [unit(next), unit(next), END(2)],
      [...A, unit(next), END(2)],
      [M.documentOpen, '<button>snippet</button>', M.documentClose, END(1)],
      [M.documentOpen, next, END(1)],
      [M.documentOpen, next, next, M.documentClose, END(1)],
      [...A, END(1), ...B, END(1)],
      // …and its number the number of units sent: a block that could not be read, one too many, no number at all.
      [...A, ...B.map((line) => `\`${line}\``), END(2)],
      [...A, ...B, END(1)],
      [...A, ...B, `END ${T}`],
    ];
    const faults = new Set<string>();
    for (const lines of replies) {
      const change = extractAppChange(lines.join('\n'), current, T, 'either');
      expect(change, lines.join(' / ')).toMatchObject({ kind: 'miss', reason: 'cut-off' });
      if (change.kind !== 'miss') continue;
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      expect(change.message).not.toContain('oldString');
      expect(change.message).toMatch(/Nothing was changed\.$/);
      if (change.fault !== undefined) faults.add(change.fault.reason);
    }
    // Every refusal of the frame a turn that takes either form can earn (`wrong-form` needs a turn that takes one: replyCount.test.ts).
    expect([...faults].sort()).toEqual([
      'blocks-and-document',
      'count-mismatch',
      'incomplete-document',
      'marker-after-end',
      'missing-divider',
      'nested-marker',
      'no-count',
      'no-end-line',
      'second-document',
      'stray-marker',
      'two-documents',
      'unclosed-block',
      'unclosed-document',
    ]);
  });
});

describe('the reply grammar is taught per turn; WEBLLM_BUILD_SUFFIX defers to it (AC7, row 15)', () => {
  it('the worked examples a turn is given parse to exactly the edits they show — one, then two — so the instruction and the parser cannot drift', () => {
    // The examples live in `renderReplyFrame`, rendered for one turn with the token it carries
    // (more on them in framedReply.test.ts): each runs from its SEARCH line through its END
    // line, and the END line says how many blocks stand above it.
    const lines = renderReplyFrame(T, 'blocks').split('\n');
    const ends = lines.flatMap((line, index) => (line.startsWith(`END ${T} `) ? [index] : []));
    expect(ends).toHaveLength(2);
    const examples = ends.map((end, index) => lines.slice(lines.indexOf(M.search, index === 0 ? 0 : ends[index - 1]!), end + 1).join('\n'));
    for (const [index, example] of examples.entries()) {
      const parsed = parseEditBlocks(example, T, 'blocks');
      expect(parsed.incomplete, example).toBe(false);
      expect(parsed.edits, example).toHaveLength(index + 1);
      expect(example.split('\n').at(-1)).toBe(END(index + 1));
    }
    // The suffix itself holds no block and no END line — it is the same text on every turn.
    expect(parseEditBlocks(framed(WEBLLM_BUILD_SUFFIX), T, 'either')).toEqual({ edits: [], incomplete: false });
    expect(WEBLLM_BUILD_SUFFIX).not.toContain(EDIT_BLOCK_MARKERS.search);
  });

  it('still asks for a COMPLETE document when the whole file is sent, and names no tool', () => {
    expect(WEBLLM_BUILD_SUFFIX).toContain('<!doctype html>');
    expect(WEBLLM_BUILD_SUFFIX).toContain('</html>');
    for (const name of TOOL_NAMES) expect(WEBLLM_BUILD_SUFFIX, name).not.toContain(name);
  });

  it('the inline host builder system text stays within the pinned HOST_BUILDER_SYSTEM_MAX_BYTES (measured, never raised)', () => {
    const system = `${buildHostSystemPrompt({ appBuilder: true, artifacts: false, platform: 'host', knowledge: 'inline' })}${SYSTEM_BLOCK_SEPARATOR}${WEBLLM_BUILD_SUFFIX}`;
    const measured = new TextEncoder().encode(system).byteLength;
    expect(measured, `inline builder system text measures ${measured} B`).toBeLessThanOrEqual(HOST_BUILDER_SYSTEM_MAX_BYTES);
    expect(HOST_BUILDER_SYSTEM_MAX_BYTES).toBe(45_056);
  });
});
