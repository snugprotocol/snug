// appChange.test.ts — TASK-20261221-proven-updates AC7: what a TOOL-FREE reply changes.
//
// `extractAppChange(reply, currentHtml)` answers exactly one of: a whole document, the
// current code with the reply's edit blocks applied, or a NAMED miss (no change found / cut
// off / the edits did not apply / the edits change nothing). A whole document is still
// accepted; edit blocks spare a small brain re-emitting the whole file into its output cap.
// The extractor takes a document through its LAST `</html>` — an app whose script carries
// the string "</html>" is not cut in half.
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

import { EDIT_BLOCK_MARKERS, parseEditBlocks } from '../agent/edits.js';
import { HOST_BUILDER_SYSTEM_MAX_BYTES } from '../agent/promptBudget.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { extractAppChange, extractAppHtml, WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';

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

const block = (search: string, replace: string): string =>
  [EDIT_BLOCK_MARKERS.search, search, EDIT_BLOCK_MARKERS.divider, replace, EDIT_BLOCK_MARKERS.replace].join('\n');

describe('the extractor takes a document through its LAST </html> (AC7)', () => {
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

  it('a fenced document whose script contains "</html>" comes back whole', () => {
    expect(extractAppHtml(`\`\`\`html\n${SELF_REFERENTIAL}\n\`\`\``)?.html).toBe(SELF_REFERENTIAL);
  });

  it('a bare document whose script contains "</html>" comes back whole', () => {
    expect(extractAppHtml(`Here you go:\n${SELF_REFERENTIAL}\nEnjoy.`)?.html).toBe(SELF_REFERENTIAL);
  });

  it('a fence is closed by a ``` line of its own, not by backticks inside the code', () => {
    const withBackticks = CURRENT.replace('<body>', "<body>\n<script>const md = '```js\\nx\\n```';</script>");
    expect(extractAppHtml(`\`\`\`html\n${withBackticks}\n\`\`\``)?.html).toBe(withBackticks);
  });
});

describe('extractAppChange (AC7)', () => {
  it('a whole document is still accepted, with its title', () => {
    const next = CURRENT.replace('red', 'blue');
    expect(extractAppChange(`\`\`\`html\n${next}\n\`\`\``, CURRENT)).toEqual({ kind: 'document', html: next, title: 'Counter' });
  });

  it('edit blocks are applied to the current code', () => {
    const reply = `Made it blue.\n\n${block('  <button style="color: red">add</button>', '  <button style="color: blue">add</button>')}`;
    expect(extractAppChange(reply, CURRENT)).toEqual({
      kind: 'edits',
      html: CURRENT.replace('red', 'blue'),
      title: 'Counter',
      count: 1,
    });
  });

  it('edit blocks go through the same tolerant ladder as the tool (a re-indented SEARCH still lands)', () => {
    const reply = block('<button style="color: red">add</button>', '<button style="color: blue">add</button>');
    const change = extractAppChange(reply, CURRENT);
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') expect(change.html).toBe(CURRENT.replace('red', 'blue'));
  });

  it('edit blocks win over a document-looking span they contain (the markers would otherwise ride into the app)', () => {
    const reply = [block('<!doctype html>', '<!doctype html>\n<!-- v2 -->'), block('</body>\n</html>', '<footer>x</footer>\n</body>\n</html>')].join('\n');
    const change = extractAppChange(reply, CURRENT);
    expect(change.kind).toBe('edits');
    if (change.kind === 'edits') {
      expect(change.html).not.toContain(EDIT_BLOCK_MARKERS.divider);
      expect(change.html).toContain('<!-- v2 -->');
      expect(change.html).toContain('<footer>x</footer>');
    }
  });

  it('a block that does not apply is a named miss that quotes the nearest lines — and nothing is half-applied', () => {
    const reply = [block('color: red', 'color: blue'), block('<button style="colour: red">add', 'x')].join('\n');
    const change = extractAppChange(reply, CURRENT);
    expect(change).toMatchObject({ kind: 'miss', reason: 'edits-failed' });
    if (change.kind === 'miss') {
      expect(change.message).toMatch(/^Edit block 2 did not match/);
      expect(change.message).toContain('line 4');
    }
  });

  it('a reply cut off mid-document is a named miss, not "no change"', () => {
    const cut = CURRENT.slice(0, CURRENT.indexOf('</body>'));
    expect(extractAppChange(`\`\`\`html\n${cut}`, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('a reply cut off mid-block is a named miss, and the complete blocks before it are NOT applied', () => {
    const reply = `${block('color: red', 'color: blue')}\n${EDIT_BLOCK_MARKERS.search}\nadd\n${EDIT_BLOCK_MARKERS.divider}\nplu`;
    expect(extractAppChange(reply, CURRENT)).toMatchObject({ kind: 'miss', reason: 'cut-off' });
  });

  it('prose and snippets are "no change found"', () => {
    expect(extractAppChange('Sure, I can do that.', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
    expect(extractAppChange('```html\n<button>snippet</button>\n```', CURRENT)).toMatchObject({ kind: 'miss', reason: 'none' });
  });

  it('a change that leaves the code byte-identical is named, not saved as a new version', () => {
    expect(extractAppChange(block('color: red', 'color: red'), CURRENT)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
    expect(extractAppChange(`\`\`\`html\n${CURRENT}\n\`\`\``, CURRENT)).toMatchObject({ kind: 'miss', reason: 'unchanged' });
  });

  it('edit blocks on a first build (no current code) are a named miss asking for the whole document', () => {
    expect(extractAppChange(block('a', 'b'), undefined)).toMatchObject({ kind: 'miss', reason: 'no-current' });
  });

  it('a first build with a whole document is accepted', () => {
    expect(extractAppChange(`\`\`\`html\n${CURRENT}\n\`\`\``, undefined)).toMatchObject({ kind: 'document', html: CURRENT });
  });

  it('every miss message is one plain sentence or quote that names no tool (ADR-0066: tool-free brains)', () => {
    const replies = ['hi', `\`\`\`html\n<!doctype html><html>`, block('nope', 'x'), block('color: red', 'color: red')];
    for (const reply of replies) {
      const change = extractAppChange(reply, CURRENT);
      if (change.kind !== 'miss') throw new Error(`expected a miss for ${reply}`);
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      expect(change.message).not.toContain('oldString');
    }
  });
});

describe('WEBLLM_BUILD_SUFFIX teaches the block grammar (AC7)', () => {
  it('its own worked example parses to exactly one edit — the instruction and the parser cannot drift', () => {
    const parsed = parseEditBlocks(WEBLLM_BUILD_SUFFIX);
    expect(parsed.incomplete).toBe(false);
    expect(parsed.edits).toHaveLength(1);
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
