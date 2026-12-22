// replyCount.test.ts — TASK-20261221-proven-updates AC7 (row 15, rulings 8–11): THE FRAME
// CARRIES A COUNT.
//
// A framed reply ends with the line `END <token> <n>`: the marker word, the turn's token, and
// the number of units the reply sent (a whole-document reply is `END <token> 1`). The reader
// counts the units it recognised; when that is not `n`, NOTHING is applied and the miss is
// `count-mismatch`, with both numbers. So a unit the reader fails to recognise FOR ANY REASON
// — its markers wrapped in backticks or bold, a full stop after them, the token dropped,
// garbled or another turn's, a marker line lost — can no longer vanish while its siblings are
// installed. The ways to mangle a marker line are an open family; this file does not list
// them to recognise them. It tests the CLASS: whatever is done to a block, the reply is a
// named miss, and never `edits` with fewer blocks than the END line counts.
//
// Beside the count: diagnostics that explain a miss and never decide one (ruling 9), one page
// per DOCUMENT unit (ruling 10), and the form the caller says it will take (ruling 11).
import {
  APP_BUILDER_TOOL_NAME,
  APP_DOC_WRITE_TOOL_NAME,
  ARTIFACT_EDIT_TOOL_NAME,
  RUNTIME_CONTRACT_WRITE_TOOL_NAME,
  SCHEMA_APPLY_TOOL_NAME,
} from '@snugprotocol/knowledge';
import { describe, expect, it } from 'vitest';

import {
  EDIT_BLOCK_MARKERS,
  REPLY_FAULT_REASONS,
  describeReplyFault,
  frameEndLine,
  frameMarkers,
  parseEditBlocks,
  readFramedReply,
  type FramedReply,
  type ReplyFault,
  type ReplyFaultReason,
  type ReplyFrameForm,
} from '../agent/edits.js';
import { ARTIFACT_WRITE_TOOL_NAME } from '../agent/tools.js';
import { APP_CHANGE_MISSES, extractAppChange, extractAppHtml, type AppChange, type AppChangeMiss } from '../agent/webllm/appHtml.js';

import { endLine, seeded, tokenFor } from './frameTokens.js';

const PAGE = [
  '<!doctype html>',
  '<html><head><title>Counter</title></head>',
  '<body>',
  '  <button id="inc" style="color: red">add</button>',
  '  <p id="out">0</p>',
  '</body>',
  '</html>',
].join('\n');
const DRAFT = PAGE.replace('Counter', 'Draft');
const REVISION = PAGE.replace('color: red', 'color: blue');

/** This turn's token, and another turn's. */
const T = tokenFor(PAGE);
const OTHER = tokenFor(PAGE, 2);
const M = frameMarkers(T);
/** This turn's END line for a reply that sent `units` units. */
const END = (units: number): string => endLine(T, units);
/** An END line with no number — what the grammar wrote before it carried a count. */
const UNCOUNTED = `END ${T}`;
/** The token with its last character changed: one character wrong. */
const NEARLY = `${T.slice(0, -1)}${T.endsWith('2') ? '3' : '2'}`;
const stemOf = (marker: string): string => marker.slice(0, -(T.length + 1));

/** A file of one-line constants, and the block that sets one of them to 2. */
const code = (names: readonly string[], value: (name: string) => number): string => names.map((name) => `const ${name} = ${value(name)};`).join('\n');
const blockOf = (name: string): string[] => [M.search, `const ${name} = 1;`, M.divider, `const ${name} = 2;`, M.replace];
const ABC = code(['a', 'b', 'c'], () => 1);
const unit = (html: string): string[] => [M.documentOpen, ...html.split('\n'), M.documentClose];
const fenced = (html: string): string => `\`\`\`html\n${html}\n\`\`\``;
const titleOf = (html: string): string => /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'your app';

const FORMS: readonly ReplyFrameForm[] = ['blocks', 'document', 'either'];
const read = (reply: string, form: ReplyFrameForm = 'either'): FramedReply => readFramedReply(reply, T, form);
/** The fault a reply is refused with — or the kind it was read as. */
function faultOf(reply: string, form: ReplyFrameForm = 'either'): ReplyFault | FramedReply['kind'] {
  const got = read(reply, form);
  return got.kind === 'refused' ? got.fault : got.kind;
}

/** Every tool name a tool-free brain must never be told to call — the packages' own constants. */
const TOOL_NAMES = [APP_BUILDER_TOOL_NAME, APP_DOC_WRITE_TOOL_NAME, ARTIFACT_EDIT_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME, SCHEMA_APPLY_TOOL_NAME, ARTIFACT_WRITE_TOOL_NAME];

/** NOTHING of `reply` is applied: every entry point answers a miss, and the miss is written for the repair call. */
function expectNothingApplied(reply: string, current: string | undefined, form: ReplyFrameForm = 'either'): Extract<AppChange, { kind: 'miss' }> {
  const change = extractAppChange(reply, current, T, form);
  expect(change.kind, reply).toBe('miss');
  expect(extractAppHtml(reply, T, form), reply).toBeUndefined();
  expect(parseEditBlocks(reply, T, form).edits, reply).toEqual([]);
  if (change.kind !== 'miss') throw new Error('unreachable');
  expect(change.message, reply).toMatch(/Nothing was changed\.$/);
  for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
  expect(change.message, reply).not.toContain('oldString');
  return change;
}

describe('verify slice 15 second pass, the must-fix — a block whose three marker lines are wrapped alike is never skipped in silence', () => {
  /** The verifier's six spellings: each leaves the token on the line, and the line no marker. */
  const WRAPPINGS: [string, (marker: string) => string][] = [
    ['in backticks', (marker) => `\`${marker}\``],
    ['in bold', (marker) => `**${marker}**`],
    ['followed by " (2)"', (marker) => `${marker} (2)`],
    ['followed by a full stop', (marker) => `${marker}.`],
    ['followed by a file name', (marker) => `${marker} index.html`],
    ['with the token in parentheses', (marker) => `${stemOf(marker)} (${T})`],
  ];
  /** The verifier's reply: three framed blocks a, b, c — b's three marker lines all spelled by `wrap`. */
  const probe = (wrap: (marker: string) => string): string[] => [...blockOf('a'), ...blockOf('b').map((line, at) => (at % 2 === 0 ? wrap(line) : line)), ...blockOf('c')];

  it('the reply as it was meant is three edits', () => {
    const reply = [...probe((marker) => marker), END(3)].join('\n');
    expect(extractAppChange(reply, ABC, T, 'either')).toEqual({ kind: 'edits', html: code(['a', 'b', 'c'], () => 2), title: 'your app', count: 3 });
  });

  for (const [name, wrap] of WRAPPINGS) {
    it(`the middle block’s markers ${name}: count-mismatch, 2 of 3 — and nothing is applied`, () => {
      for (const newline of ['\n', '\r\n']) {
        for (const form of ['either', 'blocks'] as const) {
          const reply = [...probe(wrap), END(3)].join(newline);
          const got = read(reply, form);
          expect(got, name).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch', line: 16, declared: 3, found: 2 } });
          const change = expectNothingApplied(reply, ABC, form);
          expect(change, name).toMatchObject({ reason: 'cut-off', fault: { reason: 'count-mismatch', line: 16, declared: 3, found: 2 } });
          expect(parseEditBlocks(reply, T, form), name).toMatchObject({ edits: [], incomplete: true, fault: { reason: 'count-mismatch', declared: 3, found: 2 } });
          // The miss says WHY, for the repair call: the three lines that carry the token and are no marker lines, the first one quoted.
          if (got.kind !== 'refused') continue;
          expect(got.nearMarkers, name).toEqual([
            { line: 6, why: 'inexact', text: wrap(M.search) },
            { line: 8, why: 'inexact', text: wrap(M.divider) },
            { line: 10, why: 'inexact', text: wrap(M.replace) },
          ]);
          expect(change.nearMarkers, name).toEqual(got.nearMarkers);
          expect(change.message, name).toMatch(/\bsays 3\b/);
          expect(change.message, name).toMatch(/\b2 could be read\b/);
          expect(change.message, name).toMatch(/\bLine 6\b/);
          expect(change.message, name).toContain(wrap(M.search));
          expect(change.message, name).toMatch(/lines 8 and 10/);
        }
      }
    });
  }

  it('the probe verbatim — its END line written as the grammar wrote it then, without a number — is `no-count`: nothing is applied', () => {
    for (const [name, wrap] of WRAPPINGS) {
      const reply = [...probe(wrap), UNCOUNTED].join('\n');
      expect(faultOf(reply), name).toEqual({ reason: 'no-count', line: 16 });
      expectNothingApplied(reply, ABC);
    }
  });

  it('a ``` fence around a framed block is not a wrapping: its lines are prose, the block is read — three of three', () => {
    const reply = [...blockOf('a'), '```', ...blockOf('b'), '```', ...blockOf('c'), END(3)].join('\n');
    expect(extractAppChange(reply, ABC, T, 'either')).toMatchObject({ kind: 'edits', html: code(['a', 'b', 'c'], () => 2), count: 3 });
  });

  it('a reply whose EVERY marker line is wrapped is a refusal and a repair — never "no change found"', () => {
    for (const [name, wrap] of WRAPPINGS) {
      const blocks = ['a', 'b', 'c'].flatMap((letter) => blockOf(letter).map((line, at) => (at % 2 === 0 ? wrap(line) : line)));
      // Its END line still written right: three were counted, none could be read.
      const counted = [...blocks, END(3)].join('\n');
      expect(faultOf(counted), name).toMatchObject({ reason: 'count-mismatch', declared: 3, found: 0 });
      expect(expectNothingApplied(counted, ABC), name).toMatchObject({ reason: 'cut-off' });
      // Its END line wrapped too, or left out: the frame was not used — and the reply is NAMED for a repair.
      for (const reply of [[...blocks, wrap(END(3))].join('\n'), blocks.join('\n')]) {
        expect(read(reply), name).toEqual({ kind: 'nothing', unframedMarkers: true });
        const change = expectNothingApplied(reply, ABC);
        expect(change.reason, name).toBe('unframed');
        expect(change.message, name).toMatch(/^The reply did not use this turn’s frame/);
      }
    }
  });
});

describe('verify slice 15 second pass, the notes', () => {
  /** A whole block whose token is not this turn's — the same slip on each of its three marker lines. */
  const SLIPS: [string, (marker: string) => string][] = [
    ['no token', stemOf],
    ['another turn’s token', (marker) => `${stemOf(marker)} ${OTHER}`],
    ['a token cut short', (marker) => marker.slice(0, -1)],
    ['a token in lower case', (marker) => `${stemOf(marker)} ${T.toLowerCase()}`],
    ['a token with one character wrong', (marker) => `${stemOf(marker)} ${NEARLY}`],
  ];

  for (const [name, slip] of SLIPS) {
    it(`a block with ${name} beside framed blocks: counted, it is a mismatch — 2 of 3, nothing applied`, () => {
      const lines = [...blockOf('a'), ...blockOf('b').map((line, at) => (at % 2 === 0 ? slip(line) : line)), ...blockOf('c')];
      const reply = [...lines, END(3)].join('\n');
      const got = read(reply);
      expect(got).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch', line: 16, declared: 3, found: 2 } });
      const change = expectNothingApplied(reply, ABC);
      expect(change).toMatchObject({ reason: 'cut-off', fault: { reason: 'count-mismatch', declared: 3, found: 2 } });
      // Why: its SEARCH and REPLACE lines look like marker lines and do not carry this turn's token.
      if (got.kind !== 'refused') return;
      expect(got.nearMarkers?.every((near) => near.why === 'no-token')).toBe(true);
      expect(got.nearMarkers?.map((near) => near.line).filter((line) => line !== 8)).toEqual([6, 10]);
      expect(change.message).toMatch(/\bLine 6\b/);
      expect(change.message).toContain(slip(M.search));
      // Ruling 2 stands — text without the token is prose — and the count is what makes it safe:
      // a reply that itself says TWO blocks were sent gets its two blocks.
      expect(extractAppChange([...lines, END(2)].join('\n'), ABC, T, 'either')).toEqual({ kind: 'edits', html: 'const a = 2;\nconst b = 1;\nconst c = 2;', title: 'your app', count: 2 });
    });
  }

  it('a draft and its revision between ONE pair of DOCUMENT lines are not a page: `second-document`, on the line the second one starts', () => {
    const reply = [M.documentOpen, DRAFT, 'Wait, better:', REVISION, M.documentClose, END(1)].join('\n');
    expect(faultOf(reply)).toEqual({ reason: 'second-document', line: DRAFT.split('\n').length + 3 });
    expect(expectNothingApplied(reply, PAGE)).toMatchObject({ reason: 'cut-off', fault: { reason: 'second-document' } });
    // …with nothing between them, too; either page alone is the page.
    expect(faultOf([M.documentOpen, DRAFT, REVISION, M.documentClose, END(1)].join('\n'))).toEqual({ reason: 'second-document', line: DRAFT.split('\n').length + 2 });
    expect(extractAppChange([...unit(REVISION), END(1)].join('\n'), PAGE, T, 'either')).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });

  it('a whole document sent in a turn that takes edit blocks only is `wrong-form` — framed, complete and counted as it may be', () => {
    const reply = [...unit(REVISION), END(1)].join('\n');
    expect(faultOf(reply, 'blocks')).toEqual({ reason: 'wrong-form', line: 1 });
    expect(expectNothingApplied(reply, PAGE, 'blocks')).toMatchObject({ reason: 'cut-off', fault: { reason: 'wrong-form', line: 1 } });
    for (const form of ['either', 'document'] as const) expect(extractAppChange(reply, PAGE, T, form), form).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });

  it('an unframed document beside framed blocks is prose (ruling 2): counted as a unit it is a mismatch, uncounted the blocks apply', () => {
    for (const page of [fenced(REVISION), REVISION, `The whole file: ${REVISION}`]) {
      const lines = [...blockOf('a'), 'For reference:', page, ...blockOf('c')];
      expect(faultOf([...lines, END(3)].join('\n')), page).toMatchObject({ reason: 'count-mismatch', declared: 3, found: 2 });
      expectNothingApplied([...lines, END(3)].join('\n'), ABC);
      expect(extractAppChange([...lines, END(2)].join('\n'), ABC, T, 'either'), page).toMatchObject({ kind: 'edits', html: 'const a = 2;\nconst b = 1;\nconst c = 2;', count: 2 });
      expect(extractAppHtml([...lines, END(2)].join('\n'), T, 'either'), page).toBeUndefined();
    }
  });

  it('prose after the END line that holds the token is prose at every cut — it never refuses on its own account', () => {
    const body = [...blockOf('a'), END(1)].join('\n');
    const meant = extractAppChange(body, ABC, T, 'either');
    expect(meant).toMatchObject({ kind: 'edits', count: 1 });
    // The verifier's first line: the token in the MIDDLE of it, then a cut right after the token.
    const mention = `${body}\n(Marker lines used the token ${T}.)`;
    for (let cut = body.length; cut <= mention.length; cut += 1) expect(extractAppChange(mention.slice(0, cut), ABC, T, 'either'), `cut at ${cut}`).toEqual(meant);
    // What is left is inherent to a grammar of lines read while they stream: a prose line whose
    // beginning IS a marker line refuses the reply at the cut that ends it there — a refusal,
    // and nothing installed. The whole reply is the change.
    const quoted = `${body}\n${M.divider} is the divider`;
    expect(extractAppChange(quoted, ABC, T, 'either')).toEqual(meant);
    expect(faultOf(quoted.slice(0, body.length + 1 + M.divider.length))).toEqual({ reason: 'marker-after-end', line: 7 });
  });
});

describe('THE PROPERTY (rulings 8–9) — damage the marker lines of any blocks, in any of these ways: ALWAYS a named miss, NEVER fewer blocks than the END line counts', () => {
  const NAMES = ['a', 'b', 'c', 'd'];

  interface Way {
    name: string;
    /** A block's five lines, damaged. */
    damage: (block: string[]) => string[];
    /** No marker line of the block is left: the block is gone without a trace in the frame, and only the count can tell. */
    lost: boolean;
  }
  /** Each of the block's three marker lines spelled another way — a way the reader does not read. */
  const spelled = (name: string, spell: (marker: string) => string): Way => ({ name, damage: (block) => block.map((line, at) => (at % 2 === 0 ? spell(line) : line)), lost: true });
  const markerAt = (at: number): string => ['its SEARCH line', 'its divider', 'its REPLACE line'][at / 2]!;

  /** The eight ways ruling 8's brief names (three of them once per marker line)… */
  const NAMED: Way[] = [
    spelled('its markers wrapped in backticks', (marker) => `\`${marker}\``),
    spelled('its markers wrapped in **', (marker) => `**${marker}**`),
    spelled('a trailing character on its markers', (marker) => `${marker}.`),
    spelled('its token dropped', stemOf),
    spelled('one character of its token changed', (marker) => `${stemOf(marker)} ${NEARLY}`),
    ...[0, 2, 4].map((at): Way => ({ name: `${markerAt(at)} deleted`, damage: (block) => block.filter((_, index) => index !== at), lost: false })),
    { name: 'the whole block deleted', damage: () => [], lost: true },
    ...[0, 2, 4].map((at): Way => ({ name: `${markerAt(at)} doubled`, damage: (block) => [...block.slice(0, at + 1), ...block.slice(at)], lost: false })),
  ];
  /** …and more of the same open family: it has no last member, which is the point of the count. */
  const MORE: Way[] = [
    spelled('another turn’s token', (marker) => `${stemOf(marker)} ${OTHER}`),
    spelled('its token cut short', (marker) => marker.slice(0, -1)),
    spelled('its token in lower case', (marker) => `${stemOf(marker)} ${T.toLowerCase()}`),
    spelled('its token in parentheses', (marker) => `${stemOf(marker)} (${T})`),
    spelled('a file name after its markers', (marker) => `${marker} index.html`),
    spelled('its markers in a markdown quote', (marker) => `> ${marker}`),
    spelled('its markers as list items', (marker) => `- ${marker}`),
    spelled('its markers as headings', (marker) => `### ${marker}`),
    spelled('runs of ten', (marker) => marker.replace(/^([<>=])\1+/, (run) => run[0]!.repeat(10))),
    spelled('the token glued to its markers', (marker) => `${stemOf(marker)}${T}`),
    spelled('its markers in an HTML comment', (marker) => `<!-- ${marker} -->`),
    // Two of its three marker lines lost: the one that is left is out of place — or closes a block left open above it.
    ...[0, 2, 4].map((kept): Way => ({ name: `only ${markerAt(kept)} keeps its token`, damage: (block) => block.map((line, at) => (at % 2 === 0 && at !== kept ? stemOf(line) : line)), lost: false })),
  ];

  /** A reply of `blocks`, as a model lays it out: bare, or with prose before, between and after. */
  function lay(blocks: readonly string[][], units: number, prose: boolean, newline: string): string {
    const lines = prose ? ['Here are the changes:', '', ...blocks.flatMap((block, index) => (index === 0 ? block : ['', 'and then:', ...block])), '', 'That is all.'] : blocks.flat();
    return [...lines, END(units), ...(prose ? ['Done.'] : [])].join(newline);
  }
  const LAYOUTS: [boolean, string][] = [[false, '\n'], [true, '\n'], [false, '\r\n'], [true, '\r\n']];

  /** Every way of doing nothing or one of `ways` to each of `n` blocks — but nothing to all of them. */
  function* assignments(n: number, ways: readonly Way[]): Generator<(Way | undefined)[]> {
    const base = ways.length + 1;
    for (let code = 1; code < base ** n; code += 1) yield Array.from({ length: n }, (_, index) => ways[(Math.floor(code / base ** index) % base) - 1]);
  }

  /** The reply reads as a named miss with nothing applied; when every damaged block is LOST, exactly as the count says. */
  function check(n: number, assignment: readonly (Way | undefined)[], seen: Map<string, number>): void {
    const names = NAMES.slice(0, n);
    const current = code(names, () => 1);
    const blocks = names.map((name, index) => assignment[index]?.damage(blockOf(name)) ?? blockOf(name));
    const damaged = assignment.filter((way) => way !== undefined);
    const label = `${n} blocks: ${assignment.map((way) => way?.name ?? '—').join(' | ')}`;
    for (const [prose, newline] of LAYOUTS) {
      const reply = lay(blocks, n, prose, newline);
      const got = readFramedReply(reply, T, 'either');
      if (got.kind !== 'refused') throw new Error(`${label}: read as ${got.kind}${got.kind === 'edits' ? ` (${got.edits.length} of ${n})` : ''}\n${reply}`);
      if (!(REPLY_FAULT_REASONS as readonly string[]).includes(got.fault.reason)) throw new Error(`${label}: ${got.fault.reason} is not a named miss`);
      if (damaged.every((way) => way.lost)) {
        const found = n - damaged.length;
        if (got.fault.reason !== 'count-mismatch' || got.fault.declared !== n || got.fault.found !== found) throw new Error(`${label}: expected count-mismatch ${found} of ${n}, got ${JSON.stringify(got.fault)}`);
      }
      const change = extractAppChange(reply, current, T, 'either');
      if (change.kind !== 'miss' || change.reason !== 'cut-off') throw new Error(`${label}: extractAppChange answered ${JSON.stringify(change).slice(0, 120)}`);
      if (extractAppHtml(reply, T, 'either') !== undefined || parseEditBlocks(reply, T, 'blocks').edits.length > 0) throw new Error(`${label}: something was offered`);
      seen.set(got.fault.reason, (seen.get(got.fault.reason) ?? 0) + 1);
    }
  }

  it('the replies as sent — 1 to 4 blocks, LF and CRLF, bare and with prose around them — are their edits', () => {
    for (let n = 1; n <= 4; n += 1) {
      const names = NAMES.slice(0, n);
      for (const [prose, newline] of LAYOUTS) {
        const reply = lay(names.map(blockOf), n, prose, newline);
        expect(extractAppChange(reply, code(names, () => 1), T, 'either'), `${n} ${prose} ${JSON.stringify(newline)}`).toEqual({ kind: 'edits', html: code(names, () => 2), title: 'your app', count: n });
      }
    }
  });

  it('1 to 3 blocks — EVERY assignment of every way (the named eight and the rest) to every non-empty subset of the blocks', { timeout: 60_000 }, () => {
    const ways = [...NAMED, ...MORE];
    expect(ways.length).toBeGreaterThanOrEqual(8 + 10);
    const seen = new Map<string, number>();
    let checked = 0;
    for (let n = 1; n <= 3; n += 1) {
      for (const assignment of assignments(n, ways)) {
        check(n, assignment, seen);
        checked += 1;
      }
    }
    const total = (base: number): number => base - 1 + (base ** 2 - 1) + (base ** 3 - 1);
    expect(checked).toBe(total(ways.length + 1));
    // The count is what catches a block that left no trace; the frame's own rules name the rest.
    expect(seen.get('count-mismatch') ?? 0).toBeGreaterThan(1_000);
    for (const reason of ['stray-marker', 'nested-marker', 'missing-divider', 'repeated-divider', 'unclosed-block']) expect(seen.get(reason) ?? 0, reason).toBeGreaterThan(0);
  });

  it('4 blocks — every assignment of the named eight, and every way on every non-empty subset', { timeout: 60_000 }, () => {
    const seen = new Map<string, number>();
    let checked = 0;
    for (const assignment of assignments(4, NAMED)) {
      check(4, assignment, seen);
      checked += 1;
    }
    expect(checked).toBe((NAMED.length + 1) ** 4 - 1);
    for (const way of MORE) {
      for (let subset = 1; subset < 2 ** 4; subset += 1) check(4, NAMES.map((_, index) => ((subset >> index) & 1 ? way : undefined)), seen);
    }
    expect(seen.get('count-mismatch') ?? 0).toBeGreaterThan(1_000);
  });

  it('a block that merges with its neighbour — its REPLACE line lost, the next block’s SEARCH and divider lost — is ONE block where two were counted: a mismatch', () => {
    const loseReplace = (block: string[]): string[] => block.map((line, at) => (at === 4 ? stemOf(line) : line));
    const keepReplace = (block: string[]): string[] => block.map((line, at) => (at === 0 || at === 2 ? stemOf(line) : line));
    const reply = [...loseReplace(blockOf('a')), ...keepReplace(blockOf('b')), ...blockOf('c'), END(3)].join('\n');
    expect(faultOf(reply)).toMatchObject({ reason: 'count-mismatch', declared: 3, found: 2 });
    expectNothingApplied(reply, ABC);
  });

  it('the mirror: an EXTRA well-formed block the count does not include is a mismatch too — wherever it stands', () => {
    for (let n = 1; n <= 4; n += 1) {
      const names = NAMES.slice(0, n);
      for (let at = 0; at <= n; at += 1) {
        const blocks = [...names.slice(0, at).map(blockOf), blockOf('z'), ...names.slice(at).map(blockOf)];
        for (const [prose, newline] of LAYOUTS) {
          const reply = lay(blocks, n, prose, newline);
          expect(faultOf(reply), `${n} blocks, the extra at ${at}`).toMatchObject({ reason: 'count-mismatch', declared: n, found: n + 1 });
          expectNothingApplied(reply, code([...names, 'z'], () => 1));
        }
      }
      // …and so is a count that is simply wrong, with every block in place.
      for (const said of [0, n - 1, n + 1, n * 10, n + 10]) {
        if (said === n || said < 0) continue;
        const reply = lay(names.map(blockOf), said, false, '\n');
        expect(faultOf(reply), `${n} blocks, END says ${said}`).toMatchObject({ reason: 'count-mismatch', declared: said, found: n });
        expectNothingApplied(reply, code(names, () => 1));
      }
    }
  });

  it('a whole document is ONE unit: its marker lines damaged in every spelling, or its END line saying anything but 1, is a miss', () => {
    const whole = [...unit(REVISION), END(1)];
    expect(extractAppChange(whole.join('\n'), PAGE, T, 'document')).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    const spellings = [...NAMED, ...MORE].filter((way) => way.lost && way.name !== 'the whole block deleted');
    expect(spellings.length).toBeGreaterThanOrEqual(15);
    for (const way of spellings) {
      // (`damage` spells the lines at 0, 2 and 4 of a block: here the opening line, a dummy, and the closing line.)
      const [open, , close] = way.damage([M.documentOpen, '', M.documentClose, '', '']);
      for (const form of ['document', 'either'] as const) {
        const both = [open!, REVISION, close!, END(1)].join('\n');
        expect(faultOf(both, form), way.name).toMatchObject({ reason: 'count-mismatch', declared: 1, found: 0 });
        expectNothingApplied(both, PAGE, form);
        expectNothingApplied([open!, REVISION, M.documentClose, END(1)].join('\n'), PAGE, form);
        expectNothingApplied([M.documentOpen, REVISION, close!, END(1)].join('\n'), PAGE, form);
      }
    }
    for (const said of [0, 2, 3, 10, 11]) {
      const reply = [...unit(REVISION), END(said)].join('\n');
      expect(faultOf(reply), `END says ${said}`).toMatchObject({ reason: 'count-mismatch', declared: said, found: 1 });
      expectNothingApplied(reply, PAGE);
    }
  });
});

describe('a reply that follows the frame exactly is never refused', () => {
  const SHOWS_GRAMMAR = [
    '<!doctype html>',
    '<html><head><title>Merge Tutor</title></head>',
    '<body>',
    '<pre>',
    EDIT_BLOCK_MARKERS.search,
    'before',
    EDIT_BLOCK_MARKERS.divider,
    'after',
    EDIT_BLOCK_MARKERS.replace,
    'END',
    '</pre>',
    '<script>',
    '  const heading = `',
    'Changes',
    '=======',
    '`;',
    '</script>',
    '</body>',
    '</html>',
  ].join('\n');
  const stale = frameMarkers(OTHER);
  const staleEnd = endLine(OTHER, 2);

  interface Valid {
    name: string;
    lines: string[];
    current: string | undefined;
    means: AppChange;
    forms?: readonly ReplyFrameForm[];
  }
  const edits = (html: string, count: number): AppChange => ({ kind: 'edits', html, title: titleOf(html), count });
  const page = (html: string): AppChange => ({ kind: 'document', html, title: titleOf(html) });
  const BLOCK_FORMS = ['blocks', 'either'] as const;
  const PAGE_FORMS = ['document', 'either'] as const;
  const twelve = 'abcdefghijkl'.split('');

  const VALID: Valid[] = [
    { name: 'one block', lines: [...blockOf('a'), END(1)], current: ABC, means: edits('const a = 2;\nconst b = 1;\nconst c = 1;', 1), forms: BLOCK_FORMS },
    { name: 'three blocks, back to back', lines: [...blockOf('a'), ...blockOf('b'), ...blockOf('c'), END(3)], current: ABC, means: edits(code(['a', 'b', 'c'], () => 2), 3), forms: BLOCK_FORMS },
    {
      name: 'prose before, between and after the units',
      lines: ['Two changes.', '', ...blockOf('a'), '', 'and the last one:', '', ...blockOf('c'), '', 'That is all.', END(2), '', 'Shall I go on?'],
      current: ABC,
      means: edits('const a = 2;\nconst b = 1;\nconst c = 2;', 2),
      forms: BLOCK_FORMS,
    },
    {
      name: 'twelve blocks: the number has two digits',
      lines: [...twelve.flatMap(blockOf), END(12)],
      current: code(twelve, () => 1),
      means: edits(code(twelve, () => 2), 12),
      forms: BLOCK_FORMS,
    },
    {
      name: 'content lines that hold `=======`, in both parts',
      lines: [M.search, 'Changes', '=======', M.divider, 'What changed', '=======', '=======', M.replace, END(1)],
      current: SHOWS_GRAMMAR,
      means: edits(SHOWS_GRAMMAR.replace('Changes\n=======', 'What changed\n=======\n======='), 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'marker words without the token: an app that shows the old grammar, edited by copying its lines',
      lines: [M.search, EDIT_BLOCK_MARKERS.search, 'before', EDIT_BLOCK_MARKERS.divider, 'after', EDIT_BLOCK_MARKERS.replace, 'END', M.divider, EDIT_BLOCK_MARKERS.search, 'old', EDIT_BLOCK_MARKERS.divider, 'new', EDIT_BLOCK_MARKERS.replace, 'END', M.replace, END(1)],
      current: SHOWS_GRAMMAR,
      means: edits(SHOWS_GRAMMAR.replace('before', 'old').replace('after', 'new'), 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'marker words without the token in the prose around a block',
      lines: [EDIT_BLOCK_MARKERS.search, 'is how a block opens.', '=======', 'END', ...blockOf('b'), `${EDIT_BLOCK_MARKERS.replace} closes it.`, END(1)],
      current: ABC,
      means: edits('const a = 1;\nconst b = 2;\nconst c = 1;', 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'the token in the middle of a line — and at a line’s end — in content and in prose',
      lines: [`About ${T}: one edit.`, `The token is ${T}`, M.search, 'const b = 1;', M.divider, `const b = 2; // ${T} was here`, `// see ${T}`, M.replace, `That was ${END(1)}, almost.`, END(1)],
      current: ABC,
      means: edits(`const a = 1;\nconst b = 2; // ${T} was here\n// see ${T}\nconst c = 1;`, 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'the grammar quoted: this turn’s marker lines inside sentences, another turn’s whole',
      lines: [
        `I will write \`${M.search}\`, then \`${M.divider}\`, then \`${M.replace}\` — and \`${END(1)}\` last.`,
        stale.search,
        'like this, last time',
        stale.divider,
        stale.replace,
        staleEnd,
        ...blockOf('c'),
        END(1),
      ],
      current: ABC,
      means: edits('const a = 1;\nconst b = 1;\nconst c = 2;', 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'the grammar quoted inside a block: another turn’s frame, END line and all, as the lines to write',
      lines: [M.search, 'const a = 1;', M.divider, stale.search, 'x', stale.divider, 'y', stale.replace, stale.documentOpen, stale.documentClose, staleEnd, M.replace, END(1)],
      current: ABC,
      means: edits([stale.search, 'x', stale.divider, 'y', stale.replace, stale.documentOpen, stale.documentClose, staleEnd, 'const b = 1;', 'const c = 1;'].join('\n'), 1),
      forms: BLOCK_FORMS,
    },
    {
      name: 'the forgiven spellings: edge white space, tabs before the token and the number, runs of 5 and 9',
      lines: [`  <<<<< SEARCH\t${T}  `, 'const a = 1;', `=========   ${T}`, 'const a = 2;', `\t>>>>>>>>>REPLACE ${T}`, `  END\t${T}   1\t`],
      current: ABC,
      means: edits('const a = 2;\nconst b = 1;\nconst c = 1;', 1),
      forms: BLOCK_FORMS,
    },
    { name: 'a whole document', lines: [...unit(REVISION), END(1)], current: PAGE, means: page(REVISION), forms: PAGE_FORMS },
    { name: 'a whole document, prose before and after', lines: ['Here is the app.', '', ...unit(REVISION), '', 'Enjoy.', END(1), 'Anything else?'], current: PAGE, means: page(REVISION), forms: PAGE_FORMS },
    { name: 'a first build', lines: [...unit(PAGE), END(1)], current: undefined, means: page(PAGE), forms: PAGE_FORMS },
    { name: 'a whole document whose own text shows the old grammar and a `=======` line', lines: [...unit(SHOWS_GRAMMAR.replace('Merge Tutor', 'Tutor 2')), END(1)], current: SHOWS_GRAMMAR, means: page(SHOWS_GRAMMAR.replace('Merge Tutor', 'Tutor 2')), forms: PAGE_FORMS },
    {
      name: 'a whole document that shows another turn’s frame and names this turn’s token mid-line',
      lines: [...unit(REVISION.replace('<body>', `<body>\n<pre>\n${stale.documentOpen}\n${stale.documentClose}\n${staleEnd}\n</pre>\n<p>Sent under ${T}, ${END(1)}.</p>`)), END(1)],
      current: PAGE,
      means: page(REVISION.replace('<body>', `<body>\n<pre>\n${stale.documentOpen}\n${stale.documentClose}\n${staleEnd}\n</pre>\n<p>Sent under ${T}, ${END(1)}.</p>`)),
      forms: PAGE_FORMS,
    },
  ];

  for (const valid of VALID) {
    it(valid.name, () => {
      for (const form of valid.forms ?? FORMS) {
        for (const newline of ['\n', '\r\n']) {
          const reply = valid.lines.join(newline);
          const means = valid.means.kind === 'document' && newline === '\r\n' ? { ...valid.means, html: valid.means.html.replace(/\n/g, '\r\n') } : valid.means;
          expect(extractAppChange(reply, valid.current, T, form), `${form} ${JSON.stringify(newline)}`).toEqual(means);
          expect(read(reply, form).kind, form).toBe(means.kind);
          // …with a line break after the END line or without, and whatever white space trails it.
          for (const tail of ['', newline, `  ${newline}`]) expect(extractAppChange(`${reply}${tail}`, valid.current, T, form).kind, JSON.stringify(tail)).toBe(means.kind);
        }
      }
    });
  }

  it('the table holds what the claim names: `=======` in content, marker words without the token, the token mid-line, the grammar quoted, prose around units, the forgiven spellings — blocks and documents', () => {
    const names = VALID.map((valid) => valid.name).join('\n');
    for (const shape of ['`=======`', 'marker words without the token', 'the token in the middle of a line', 'the grammar quoted', 'prose before, between and after', 'forgiven spellings', 'two digits', 'a first build']) expect(names, shape).toContain(shape);
    expect(new Set(VALID.map((valid) => valid.means.kind))).toEqual(new Set(['edits', 'document']));
  });
});

describe('diagnostics explain; they never decide (ruling 9)', () => {
  /** Lines that look like marker lines of this turn and are not: prose, wherever they stand outside a unit. */
  const LOOKALIKES = [
    `\`${M.search}\``,
    `**${M.divider}**`,
    `${M.replace}.`,
    `> ${M.search}`,
    `\`${END(2)}\``,
    `${END(2)}.`,
    stemOf(M.search),
    `${stemOf(M.replace)} ${OTHER}`,
    endLine(OTHER, 2),
    `======= ${OTHER}`,
    `(${M.documentOpen})`,
    `The token is ${T}`,
  ];

  it('prose that merely mentions a marker or the token never refuses a reply whose units and count are right', () => {
    const meant = { kind: 'edits', html: 'const a = 2;\nconst b = 1;\nconst c = 2;', count: 2 };
    for (const line of LOOKALIKES) {
      for (const lines of [[line, ...blockOf('a'), ...blockOf('c'), END(2)], [...blockOf('a'), line, ...blockOf('c'), END(2)], [...blockOf('a'), ...blockOf('c'), line, END(2)], [...blockOf('a'), ...blockOf('c'), END(2), line]]) {
        expect(extractAppChange(lines.join('\n'), ABC, T, 'either'), lines.join(' / ')).toMatchObject(meant);
        expect(extractAppChange(lines.join('\n'), ABC, T, 'blocks'), lines.join(' / ')).toMatchObject(meant);
      }
      const document = ['Note:', line, ...unit(REVISION), line, END(1), line].join('\n');
      expect(extractAppChange(document, PAGE, T, 'either'), line).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
    }
    // All of them at once, around every unit.
    const all = [...LOOKALIKES, ...blockOf('a'), ...LOOKALIKES, ...blockOf('c'), ...LOOKALIKES, END(2), ...LOOKALIKES].join('\n');
    expect(extractAppChange(all, ABC, T, 'either')).toMatchObject(meant);
  });

  it('…and never turns a refusal into anything else: the same reply is refused for the same reason with the lookalikes or without', () => {
    const refusedOnes: [string[], ReplyFaultReason][] = [
      [[...blockOf('a'), ...blockOf('c'), END(3)], 'count-mismatch'],
      [[...blockOf('a'), ...blockOf('c')], 'no-end-line'],
      [[...blockOf('a'), ...blockOf('c'), UNCOUNTED], 'no-count'],
      [[...blockOf('a').slice(0, 4), ...blockOf('c'), END(2)], 'nested-marker'],
      [[...blockOf('a'), M.replace, END(1)], 'stray-marker'],
      [[...blockOf('a'), END(1), ...blockOf('c')], 'marker-after-end'],
    ];
    for (const [lines, reason] of refusedOnes) {
      expect(faultOf(lines.join('\n')), reason).toMatchObject({ reason });
      for (const line of LOOKALIKES) {
        const got = read([line, ...lines].join('\n'));
        expect(got, `${reason} with ${line}`).toMatchObject({ kind: 'refused', fault: { reason } });
        expectNothingApplied([line, ...lines].join('\n'), ABC);
      }
    }
  });

  it('a miss names the lines that are nearly marker lines — at most four of them, those that carry the token first, each quoted and clipped', () => {
    const wrapped = blockOf('b').map((line, at) => (at % 2 === 0 ? `**${line}**` : line));
    const bare = blockOf('c').map((line, at) => (at % 2 === 0 ? stemOf(line) : line));
    // A block without the token, then a wrapped one: the wrapped lines come first in the list.
    const got = read([...blockOf('a'), ...bare, ...wrapped, END(3)].join('\n'));
    expect(got).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch', declared: 3, found: 1 } });
    if (got.kind !== 'refused') return;
    expect(got.nearMarkers).toEqual([
      { line: 11, why: 'inexact', text: `**${M.search}**` },
      { line: 13, why: 'inexact', text: `**${M.divider}**` },
      { line: 15, why: 'inexact', text: `**${M.replace}**` },
      { line: 6, why: 'no-token', text: stemOf(M.search) },
    ]);
    // Never more than four, however many there are; a long line is quoted clipped, and a line too long to be a marker line is not looked at.
    const many = read([...Array.from({ length: 40 }, () => `\`${M.search}\``), END(40)].join('\n'));
    expect(many.kind === 'refused' ? many.nearMarkers : undefined).toHaveLength(4);
    const long = `${M.search} ${'and so on '.repeat(12)}`;
    const clipped = read([long, END(1)].join('\n'));
    const [near] = clipped.kind === 'refused' ? (clipped.nearMarkers ?? []) : [];
    expect(near).toMatchObject({ line: 1, why: 'inexact' });
    expect(near!.text.length).toBeLessThanOrEqual(81);
    expect(long.startsWith(near!.text.slice(0, -1))).toBe(true);
    const endless = read([`${M.search} ${'x'.repeat(5_000)}`, END(1)].join('\n'));
    expect(endless).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch' } });
    expect(endless.kind === 'refused' ? endless.nearMarkers : []).toBeUndefined();
  });

  it('a refusal with no such line carries none, and a reply that is read carries none either', () => {
    const plain = read([...blockOf('a'), END(2)].join('\n'));
    expect(plain).toEqual({ kind: 'refused', fault: { reason: 'count-mismatch', line: 6, declared: 2, found: 1 } });
    const change = extractAppChange([...blockOf('a'), END(2)].join('\n'), ABC, T, 'either');
    expect(change).toMatchObject({ kind: 'miss', reason: 'cut-off' });
    expect(change.kind === 'miss' ? change.nearMarkers : []).toBeUndefined();
    expect(read([`\`${M.search}\``, ...blockOf('a'), END(1)].join('\n'))).toEqual({ kind: 'edits', edits: [{ oldString: 'const a = 1;', newString: 'const a = 2;' }] });
  });

  it('the hint is in the words of every refusal it can explain: a marker line misspelled on its own, an END line wrapped', () => {
    const cases: [string[], ReplyFaultReason, number][] = [
      [[`**${M.search}**`, 'const a = 1;', M.divider, 'const a = 2;', M.replace, END(1)], 'stray-marker', 1],
      [[M.search, 'const a = 1;', `**${M.divider}**`, 'const a = 2;', M.replace, END(1)], 'missing-divider', 3],
      [[M.search, 'const a = 1;', M.divider, 'const a = 2;', `**${M.replace}**`, END(1)], 'unclosed-block', 5],
      [[...blockOf('a'), `**${END(1)}**`], 'no-end-line', 6],
      [[...blockOf('a'), `${END(1)}.`], 'no-end-line', 6],
      [[...blockOf('a'), endLine(OTHER, 1)], 'no-end-line', 6],
    ];
    for (const [lines, reason, line] of cases) {
      const change = expectNothingApplied(lines.join('\n'), ABC);
      expect(change, lines[line - 1]).toMatchObject({ reason: 'cut-off', fault: { reason } });
      expect(change.nearMarkers?.[0], lines[line - 1]).toMatchObject({ line, text: lines[line - 1] });
      expect(change.message, lines[line - 1]).toMatch(new RegExp(`\\bLine ${line}\\b`));
      expect(change.message, lines[line - 1]).toContain(lines[line - 1]!);
    }
  });

  it('on 20,000 replies — whole ones and damaged ones — a lookalike in the prose changes nothing that is decided: with it and without, the same reading', () => {
    const random = seeded(909);
    const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)]!;
    const TEXTS = ['x', '', 'const a = 1;', '<p>hi</p>'];
    const texts = (): string[] => Array.from({ length: Math.floor(random() * 3) }, () => pick(TEXTS));
    /** A reply as a model means it — a document, or one to three blocks, its count right more often than not… */
    const skeleton = (): string[] => {
      if (random() < 0.3) return [...texts(), M.documentOpen, '<!doctype html>', ...texts(), '</html>', M.documentClose, ...texts(), END(1), ...texts()];
      const blocks = 1 + Math.floor(random() * 3);
      const said = random() < 0.85 ? blocks : Math.floor(random() * 5);
      return [...texts(), ...Array.from({ length: blocks }, () => [M.search, 'old', ...texts(), M.divider, ...texts(), M.replace, ...texts()]).flat(), END(said), ...texts()];
    };
    /** …then damaged, a line at a time: dropped, doubled, or swapped for an END line without its number. */
    const damage = (line: string): string[] => {
      const roll = random();
      if (roll < 0.03) return [];
      if (roll < 0.06) return [line, line];
      return roll < 0.08 ? [UNCOUNTED] : [line];
    };
    const kinds = new Map<string, number>();
    for (let sample = 0; sample < 20_000; sample += 1) {
      const lines = skeleton().flatMap(damage);
      const plain = readFramedReply(lines.join('\n'), T, 'either');
      // The lookalike stands before the first line, where it is prose whatever follows: every line is one further down.
      const got = readFramedReply([pick(LOOKALIKES), ...lines].join('\n'), T, 'either');
      const decided = (reading: FramedReply, shift: number): unknown => {
        if (reading.kind === 'refused') return { kind: 'refused', fault: { ...reading.fault, line: reading.fault.line + shift } };
        return reading.kind === 'nothing' ? { kind: 'nothing' } : reading;
      };
      if (JSON.stringify(decided(got, 0)) !== JSON.stringify(decided(plain, 1))) expect(decided(got, 0), JSON.stringify(lines)).toEqual(decided(plain, 1));
      kinds.set(plain.kind, (kinds.get(plain.kind) ?? 0) + 1);
    }
    for (const kind of ['edits', 'document', 'refused']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(1_000);
  });
});

describe('the caller says which kind of unit the turn takes (ruling 11)', () => {
  const blocks = [...blockOf('a'), ...blockOf('b'), END(2)].join('\n');
  const document = [...unit(REVISION), END(1)].join('\n');

  it('`blocks` takes edit blocks, `document` one whole document, `either` either — the other kind is `wrong-form`, on the line that opens it', () => {
    const ab = { kind: 'edits', html: 'const a = 2;\nconst b = 2;\nconst c = 1;', title: 'your app', count: 2 };
    const page = { kind: 'document', html: REVISION, title: 'Counter' };
    expect(extractAppChange(blocks, ABC, T, 'blocks')).toEqual(ab);
    expect(extractAppChange(blocks, ABC, T, 'either')).toEqual(ab);
    expect(extractAppChange(document, PAGE, T, 'document')).toEqual(page);
    expect(extractAppChange(document, PAGE, T, 'either')).toEqual(page);
    expect(faultOf(blocks, 'document')).toEqual({ reason: 'wrong-form', line: 1 });
    expect(faultOf(document, 'blocks')).toEqual({ reason: 'wrong-form', line: 1 });
    expect(faultOf(['Here:', '', ...unit(REVISION), END(1)].join('\n'), 'blocks')).toEqual({ reason: 'wrong-form', line: 3 });
    expect(faultOf(['Here:', ...blockOf('a'), END(1)].join('\n'), 'document')).toEqual({ reason: 'wrong-form', line: 2 });
    expectNothingApplied(blocks, ABC, 'document');
    expectNothingApplied(document, PAGE, 'blocks');
    expect(extractAppHtml(document, T, 'document')).toEqual({ html: REVISION, title: 'Counter' });
    expect(parseEditBlocks(blocks, T, 'blocks')).toMatchObject({ incomplete: false, edits: [{ oldString: 'const a = 1;' }, { oldString: 'const b = 1;' }] });
    expect(parseEditBlocks(document, T, 'blocks')).toEqual({ edits: [], incomplete: true, fault: { reason: 'wrong-form', line: 1 } });
    expect(parseEditBlocks(document, T, 'document')).toEqual({ edits: [], incomplete: false });
  });

  it('it is the unit’s opening line that is refused: complete or cut, counted right or wrong, alone or after units the form takes', () => {
    const page = unit(REVISION);
    for (const lines of [page, page.slice(0, 4), [...page, END(1)], [...page, END(7)], [...page, UNCOUNTED], [M.documentOpen, '<p>not a page</p>', M.documentClose, END(1)]]) {
      expect(faultOf(lines.join('\n'), 'blocks'), lines.join(' / ')).toEqual({ reason: 'wrong-form', line: 1 });
    }
    expect(faultOf([...blockOf('a'), ...page, END(2)].join('\n'), 'blocks')).toEqual({ reason: 'wrong-form', line: 6 });
    expect(faultOf([...page, ...blockOf('a'), END(2)].join('\n'), 'document')).toEqual({ reason: 'wrong-form', line: page.length + 1 });
    for (const lines of [blockOf('a'), blockOf('a').slice(0, 2), [...blockOf('a'), END(9)]]) expect(faultOf(lines.join('\n'), 'document'), lines.join(' / ')).toEqual({ reason: 'wrong-form', line: 1 });
  });

  it('text without the token is prose under every form: an unframed page in a blocks turn is not a unit, so it is not `wrong-form`', () => {
    expect(extractAppChange([...blockOf('a'), fenced(REVISION), END(1)].join('\n'), ABC, T, 'blocks')).toMatchObject({ kind: 'edits', count: 1 });
    expect(extractAppChange(fenced(REVISION), ABC, T, 'blocks')).toMatchObject({ kind: 'miss', reason: 'unframed' });
    expect(extractAppChange([EDIT_BLOCK_MARKERS.search, 'x', EDIT_BLOCK_MARKERS.divider, 'y', EDIT_BLOCK_MARKERS.replace].join('\n'), PAGE, T, 'document')).toMatchObject({ kind: 'miss', reason: 'unframed' });
  });

  it('the words of a miss name only what the turn takes: no DOCUMENT line in a blocks turn, no edit block in a document turn', () => {
    const blockFaults = [
      blocks.replace(END(2), END(3)),
      [...blockOf('a')].join('\n'),
      [...blockOf('a'), UNCOUNTED].join('\n'),
      [M.replace, END(0)].join('\n'),
      [...blockOf('a').slice(0, 4), ...blockOf('b'), END(2)].join('\n'),
      [...blockOf('a'), END(1), M.search].join('\n'),
      document,
      fenced(REVISION),
      // A DOCUMENT line where only blocks are taken: inside an open block, and with nothing open.
      [M.search, 'const a = 1;', M.documentOpen, END(1)].join('\n'),
      [M.documentClose, END(0)].join('\n'),
    ];
    for (const reply of blockFaults) {
      const change = expectNothingApplied(reply, ABC, 'blocks');
      expect(change.message, reply).not.toMatch(/DOCUMENT/);
      if (change.fault?.reason !== 'wrong-form') expect(change.message, reply).not.toMatch(/document/i);
    }
    const pageFaults = [
      document.replace(END(1), END(2)),
      unit(REVISION).join('\n'),
      [...unit(REVISION), UNCOUNTED].join('\n'),
      [M.documentClose, END(0)].join('\n'),
      [M.documentOpen, ...unit(REVISION), END(1)].join('\n'),
      [...unit(REVISION), END(1), M.documentOpen].join('\n'),
      blocks,
      fenced(REVISION),
      // A block's line where only a document is taken: inside the open document, and with nothing open.
      [M.documentOpen, '<!doctype html>', M.search, END(1)].join('\n'),
      [M.divider, END(0)].join('\n'),
    ];
    for (const reply of pageFaults) {
      const change = expectNothingApplied(reply, PAGE, 'document');
      expect(change.message, reply).not.toMatch(/SEARCH|REPLACE|=======/);
      if (change.fault?.reason !== 'wrong-form') expect(change.message, reply).not.toMatch(/edit block/i);
    }
    // `wrong-form` itself says what the turn takes instead.
    expect(expectNothingApplied(document, ABC, 'blocks').message).toContain(M.search);
    expect(expectNothingApplied(blocks, PAGE, 'document').message).toContain(M.documentOpen);
    // No sentence says more than the reader knows: a line that opens a unit inside an open
    // one may open EITHER kind, so the words name the unit that is open, not the line's.
    const nestedDocument = expectNothingApplied([M.search, 'const a = 1;', M.documentOpen, END(1)].join('\n'), ABC, 'blocks');
    expect(nestedDocument).toMatchObject({ fault: { reason: 'nested-marker', line: 3 } });
    expect(nestedDocument.message).toMatch(/^Line 3 is an opening marker line inside an edit block that is still open/);
    const nestedBlock = expectNothingApplied([M.documentOpen, '<!doctype html>', M.search, END(1)].join('\n'), PAGE, 'document');
    expect(nestedBlock).toMatchObject({ fault: { reason: 'nested-marker', line: 3 } });
    expect(nestedBlock.message).toMatch(/^Line 3 is an opening marker line inside the document that is still open/);
    for (const message of [nestedDocument.message, expectNothingApplied([M.documentClose, END(0)].join('\n'), ABC, 'blocks').message]) expect(message).toMatch(/this turn takes edit blocks only/);
    for (const message of [nestedBlock.message, expectNothingApplied([M.divider, END(0)].join('\n'), PAGE, 'document').message]) expect(message).toMatch(/this turn takes one document only/);
    // Edit blocks with no code to apply them to: a whole document is asked for only where the turn takes one.
    const noCode = (form: ReplyFrameForm): unknown => extractAppChange([...blockOf('a'), END(1)].join('\n'), undefined, T, form);
    expect(noCode('blocks')).toEqual({ kind: 'miss', reason: 'no-current', message: 'Edit blocks need the app’s current code and this app has none yet, so nothing was changed.' });
    expect(noCode('either')).toEqual({ kind: 'miss', reason: 'no-current', message: 'Edit blocks need the app’s current code and this app has none yet — send the complete HTML document.' });
    // …and "no change found" names what the turn could have held.
    const none = (form: ReplyFrameForm): unknown => extractAppChange('Sure, here is how it works.', ABC, T, form);
    expect(none('blocks')).toEqual({ kind: 'miss', reason: 'none', message: 'The reply held no edit blocks, so the app was not changed.' });
    expect(none('document')).toEqual({ kind: 'miss', reason: 'none', message: 'The reply held no complete HTML document, so the app was not changed.' });
    expect(none('either')).toEqual({ kind: 'miss', reason: 'none', message: 'The reply held no complete HTML document and no edit blocks, so the app was not changed.' });
    expect(extractAppChange('Sure, here is how it works.', ABC)).toEqual(none('either'));
  });
});

describe('one page per DOCUMENT unit (ruling 10)', () => {
  const second = (lines: string[]): unknown => faultOf([M.documentOpen, ...lines, M.documentClose, END(1)].join('\n'));
  const pageLines = REVISION.split('\n');

  it('a second line that begins with <!doctype — white space aside, in any case, whatever follows the word — refuses the reply on that line', () => {
    for (const doctype of ['<!doctype html>', '<!DOCTYPE html>', '   <!DocType HTML>', '\t<!doctype html><html><body>hi</body></html>', '<!doctype', '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">', ' <!doctype html>']) {
      expect(second([...pageLines, doctype, ...pageLines.slice(1)]), doctype).toEqual({ reason: 'second-document', line: pageLines.length + 2 });
      // Inside the page too — where a page shows a sample document.
      expect(second([...pageLines.slice(0, 3), '<pre>', doctype, '</pre>', ...pageLines.slice(3)]), doctype).toEqual({ reason: 'second-document', line: 6 });
    }
    // The page's own first line may stand after blank lines, and be indented: it is the first.
    expect(extractAppHtml([M.documentOpen, '', `  ${REVISION}`, '', M.documentClose, END(1)].join('\n'), T, 'either')?.html).toBe(REVISION);
    // On CRLF line endings the same: the line that begins the second page is refused, and one page is the page.
    expect(faultOf([M.documentOpen, ...pageLines, 'Wait, better:', ...pageLines, M.documentClose, END(1)].join('\r\n'))).toEqual({ reason: 'second-document', line: pageLines.length + 3 });
    expect(extractAppHtml([M.documentOpen, ...pageLines, M.documentClose, END(1)].join('\r\n'), T, 'either')?.html).toBe(pageLines.join('\r\n'));
  });

  it('a doctype that does NOT begin its line is the page’s text: in a string, an attribute, a textarea, a comment, after a quote mark', () => {
    const texts = [
      "  const shell = '<!doctype html><html><body>' + rows + '</body></html>';",
      '<textarea><!doctype html>',
      '<iframe srcdoc="<!doctype html><html></html>"></iframe>',
      '<!-- <!doctype html> -->',
      '> <!doctype html>',
      '&lt;!doctype html&gt;',
      '<pre>```html <!doctype html>',
      'x<!doctype html>',
    ];
    const page = [...pageLines.slice(0, 3), ...texts, ...pageLines.slice(3)].join('\n');
    expect(extractAppChange([M.documentOpen, page, M.documentClose, END(1)].join('\n'), PAGE, T, 'either')).toEqual({ kind: 'document', html: page, title: 'Counter' });
  });

  it('KNOWN LIMIT: an app whose own text shows a document with its doctype at the start of a line cannot be sent as a whole document — and edit blocks carrying the same text are unaffected', () => {
    const sample = ['<!doctype html>', '<html><body>Hello</body></html>'];
    const tutor = [...pageLines.slice(0, 3), '<pre id="sample">', ...sample, '</pre>', ...pageLines.slice(3)].join('\n');
    const reply = [M.documentOpen, tutor, M.documentClose, END(1)].join('\n');
    expect(faultOf(reply)).toEqual({ reason: 'second-document', line: 6 });
    const change = expectNothingApplied(reply, PAGE);
    // The words send the model to the form that can carry it — where the turn takes that form.
    expect(change.message).toMatch(/edit blocks/);
    expect(expectNothingApplied(reply, PAGE, 'document').message).not.toMatch(/edit block/i);

    // The same change as edit blocks: the sample rides in a REPLACE part, and later in a SEARCH part.
    const add = [M.search, '<body>', M.divider, '<body>', '<pre id="sample">', ...sample, '</pre>', M.replace, END(1)].join('\n');
    expect(extractAppChange(add, REVISION, T, 'either')).toEqual({ kind: 'edits', html: tutor, title: 'Counter', count: 1 });
    const change2 = [M.search, ...sample, M.divider, '<!doctype html>', '<html><body>Goodbye</body></html>', M.replace, END(1)].join('\n');
    expect(extractAppChange(change2, tutor, T, 'blocks')).toMatchObject({ kind: 'edits', html: tutor.replace('Hello', 'Goodbye'), count: 1 });
    // …and a block whose body is a whole document is a block.
    expect(extractAppChange([M.search, REVISION, M.divider, DRAFT, M.replace, END(1)].join('\n'), REVISION, T, 'either')).toMatchObject({ kind: 'edits', html: DRAFT, count: 1 });
  });

  it('the rule is about ONE unit: prose around it may hold as many doctypes as it likes', () => {
    const reply = ['<!doctype html>', 'First try:', fenced(DRAFT), ...unit(REVISION), 'It still starts with', '<!doctype html>', END(1), '<!doctype html>'].join('\n');
    expect(extractAppChange(reply, PAGE, T, 'either')).toEqual({ kind: 'document', html: REVISION, title: 'Counter' });
  });
});

describe('the END line and its number (ruling 8)', () => {
  const body = [...blockOf('a'), ...blockOf('b')].join('\n');
  const AB = { kind: 'edits', html: 'const a = 2;\nconst b = 2;\nconst c = 1;', count: 2 };

  it('is END, the token and the number of units, in decimal digits, on a line of its own — `frameEndLine` writes it', () => {
    expect(frameEndLine(T, 2)).toBe(`END ${T} 2`);
    expect(frameEndLine(T, 12)).toBe(END(12));
    expect(frameEndLine(OTHER, 1)).toBe(endLine(OTHER, 1));
    for (const end of [END(2), `  ${END(2)}`, `${END(2)}  `, `END\t${T}\t2`, `END  ${T}    2`, `END ${T} 02`, `END ${T} 0002`]) {
      for (const tail of ['', '\n', '\r\n', '\nThanks!']) expect(extractAppChange(`${body}\n${end}${tail}`, ABC, T, 'either'), JSON.stringify(`${end}${tail}`)).toMatchObject(AB);
    }
  });

  it('an END line without a number is `no-count` — wherever it stands', () => {
    const cases: [string[], number][] = [
      [[...blockOf('a'), UNCOUNTED], 6],
      [[...blockOf('a'), `  ${UNCOUNTED}  `], 6],
      [[...blockOf('a'), `END\t${T}`], 6],
      [['Only prose.', UNCOUNTED], 2],
      [[UNCOUNTED], 1],
      [[...blockOf('a').slice(0, 2), UNCOUNTED, ...blockOf('a').slice(2), END(1)], 3],
      [[...blockOf('a').slice(0, 4), UNCOUNTED, ...blockOf('a').slice(4), END(1)], 5],
      [[M.documentOpen, REVISION, UNCOUNTED, M.documentClose, END(1)], REVISION.split('\n').length + 2],
      [[...blockOf('a'), END(1), UNCOUNTED], 7],
      [[...blockOf('a'), UNCOUNTED, END(1)], 6],
    ];
    for (const [lines, line] of cases) {
      for (const newline of ['\n', '\r\n']) {
        expect(faultOf(lines.join(newline)), lines.join(' / ')).toEqual({ reason: 'no-count', line });
        expect(expectNothingApplied(lines.join(newline), ABC), lines.join(' / ')).toMatchObject({ reason: 'cut-off', fault: { reason: 'no-count', line } });
      }
    }
    const change = expectNothingApplied([...blockOf('a'), UNCOUNTED].join('\n'), ABC);
    expect(change.message).toContain(`END ${T} `);
  });

  it('a number that is not plain digits after white space is no number, and the line no END line: `no-end-line`', () => {
    for (const end of [`END ${T} two`, `END ${T} 2.`, `END ${T} 2 blocks`, `END ${T} (2)`, `END ${T} #2`, `END ${T} +2`, `END ${T} 2/2`, `END ${T}2`, `END ${T}: 2`, `END ${T} 2,`, `END ${T} ２`, `END 2 ${T}`, `END ${T} 2 ${T}`, `END ${T} - 2`, `END ${T} 2e0`, `END ${T} 0x2`]) {
      expect(faultOf(`${body}\n${end}`), end).toMatchObject({ reason: 'no-end-line' });
      expectNothingApplied(`${body}\n${end}`, ABC);
    }
  });

  it('a count of nothing: prose and END <token> 0 is "no change found"; any other number over no unit is a mismatch', () => {
    expect(read(['Sure, here is how it works.', END(0)].join('\n'))).toEqual({ kind: 'nothing', unframedMarkers: false });
    expect(extractAppChange(['Sure, here is how it works.', END(0)].join('\n'), ABC, T, 'either')).toMatchObject({ kind: 'miss', reason: 'none' });
    for (const said of [1, 2, 10]) {
      expect(faultOf(['Sure, done.', END(said)].join('\n')), `${said}`).toEqual({ reason: 'count-mismatch', line: 2, declared: said, found: 0 });
      expect(expectNothingApplied(['Sure, done.', END(said)].join('\n'), ABC), `${said}`).toMatchObject({ reason: 'cut-off' });
    }
    expect(faultOf([...blockOf('a'), END(0)].join('\n'))).toEqual({ reason: 'count-mismatch', line: 6, declared: 0, found: 1 });
  });

  it('a number too long to be a count is a mismatch like any other — no overflow, no rounding into an accept', () => {
    for (const digits of ['9'.repeat(15), '9007199254740993', '1'.repeat(40), `2${'0'.repeat(400)}`]) {
      const got = read(`${body}\nEND ${T} ${digits}`);
      expect(got, digits).toMatchObject({ kind: 'refused', fault: { reason: 'count-mismatch', found: 2 } });
      if (got.kind === 'refused' && got.fault.reason === 'count-mismatch') {
        expect(Number.isSafeInteger(got.fault.declared), digits).toBe(true);
        expect(got.fault.declared, digits).toBeGreaterThan(2);
      }
      expect(expectNothingApplied(`${body}\nEND ${T} ${digits}`, ABC).message, digits).not.toMatch(/e\+|Infinity|NaN/);
    }
  });

  it('AT A STREAMING CUT the END line is whatever digits have arrived — and for a reply that is whole, the leading digits of its number are always a mismatch', () => {
    // A line ends at a line break or where the text ends, so `END <token> 1` of `END <token> 12`
    // is an END line that says 1. The reader has by then counted all 12 units.
    for (const n of [10, 12, 25, 99, 100, 101, 120]) {
      const names = Array.from({ length: n }, (_, index) => `v${index}`);
      const current = code(names, () => 1);
      const whole = [...names.flatMap(blockOf), END(n)].join('\n');
      expect(extractAppChange(whole, current, T, 'blocks'), `${n}`).toMatchObject({ kind: 'edits', html: code(names, () => 2), count: n });
      const digits = String(n);
      for (let kept = 1; kept < digits.length; kept += 1) {
        const cut = whole.slice(0, whole.length - (digits.length - kept));
        expect(cut.endsWith(`END ${T} ${digits.slice(0, kept)}`)).toBe(true);
        expect(faultOf(cut, 'blocks'), `${n} cut to ${digits.slice(0, kept)}`).toEqual({ reason: 'count-mismatch', line: n * 5 + 1, declared: Number(digits.slice(0, kept)), found: n });
        expectNothingApplied(cut, current, 'blocks');
      }
      // Cut before the number: an END line without one. Cut inside the token: no END line.
      expect(faultOf(whole.slice(0, whole.length - digits.length), 'blocks'), `${n}`).toMatchObject({ reason: 'no-count' });
      expect(faultOf(whole.slice(0, whole.length - digits.length - 1), 'blocks'), `${n}`).toMatchObject({ reason: 'no-count' });
      expect(faultOf(whole.slice(0, whole.length - digits.length - 2), 'blocks'), `${n}`).toMatchObject({ reason: 'no-end-line' });
    }
  });
});

describe('the named misses are a closed, exported set — each is earned by a reply and has a sentence for the model that made it', () => {
  const twoPages = [...unit(DRAFT), ...unit(REVISION), END(2)];
  /** One reply per name: the reply, the form it was read under, and the line the fault is on. */
  const EARNED: Record<ReplyFaultReason, { lines: string[]; form: ReplyFrameForm; line: number }> = {
    'no-end-line': { lines: blockOf('a'), form: 'either', line: 5 },
    'no-count': { lines: [...blockOf('a'), UNCOUNTED], form: 'either', line: 6 },
    'count-mismatch': { lines: [...blockOf('a'), END(2)], form: 'either', line: 6 },
    'unclosed-block': { lines: [...blockOf('a').slice(0, 4), END(1)], form: 'either', line: 1 },
    'unclosed-document': { lines: [M.documentOpen, REVISION, END(1)], form: 'either', line: 1 },
    'missing-divider': { lines: [M.search, 'const a = 1;', 'const a = 2;', M.replace, END(1)], form: 'either', line: 4 },
    'repeated-divider': { lines: [M.search, 'const a = 1;', M.divider, M.divider, 'const a = 2;', M.replace, END(1)], form: 'either', line: 4 },
    'nested-marker': { lines: [M.search, 'const a = 1;', M.search, 'const a = 1;', M.divider, 'const a = 2;', M.replace, END(1)], form: 'either', line: 3 },
    'stray-marker': { lines: ['Here:', M.replace, END(0)], form: 'either', line: 2 },
    'marker-after-end': { lines: [...blockOf('a'), END(1), ...blockOf('b'), END(1)], form: 'either', line: 7 },
    'incomplete-document': { lines: [M.documentOpen, '<button>snippet</button>', M.documentClose, END(1)], form: 'either', line: 1 },
    'second-document': { lines: [M.documentOpen, DRAFT, REVISION, M.documentClose, END(1)], form: 'either', line: DRAFT.split('\n').length + 2 },
    'two-documents': { lines: twoPages, form: 'either', line: DRAFT.split('\n').length + 3 },
    'blocks-and-document': { lines: [...blockOf('a'), ...unit(REVISION), END(2)], form: 'either', line: 6 },
    'wrong-form': { lines: [...unit(REVISION), END(1)], form: 'blocks', line: 1 },
  };
  const REASONS = Object.keys(EARNED) as ReplyFaultReason[];

  it('the set is exactly these fifteen — `malformed-marker` is gone: no kind of line refuses a reply for what it looks like', () => {
    expect([...REPLY_FAULT_REASONS].sort()).toEqual([...REASONS].sort());
    expect(REPLY_FAULT_REASONS).toHaveLength(15);
    expect(new Set(REPLY_FAULT_REASONS).size).toBe(15);
    expect(REPLY_FAULT_REASONS as readonly string[]).not.toContain('malformed-marker');
    for (const added of ['count-mismatch', 'no-count', 'second-document', 'wrong-form']) expect(REPLY_FAULT_REASONS as readonly string[], added).toContain(added);
  });

  for (const reason of REASONS) {
    it(`${reason} — earned by a reply, and said in a sentence`, () => {
      const { lines, form, line } = EARNED[reason];
      const reply = lines.join('\n');
      const got = read(reply, form);
      expect(got).toMatchObject({ kind: 'refused', fault: { reason, line } });
      const change = expectNothingApplied(reply, ABC, form);
      expect(change).toMatchObject({ reason: 'cut-off', fault: { reason, line } });
      if (got.kind !== 'refused') return;
      const message = describeReplyFault(got.fault, T, form);
      expect(change.message).toBe(message);
      expect(message).toMatch(new RegExp(`\\bline ${line}\\b`, 'i'));
      expect(message).toContain(T);
      expect(message).not.toContain(OTHER);
      expect(message).toMatch(/^[A-Z].*\. Nothing was changed\.$/s);
      for (const name of TOOL_NAMES) expect(message, name).not.toContain(name);
      // Under another token the same fault is said with that token's lines.
      expect(describeReplyFault(got.fault, OTHER, form)).toBe(message.split(T).join(OTHER));
    });
  }

  it('no two of them are said alike, under any form — and `count-mismatch` says both numbers', () => {
    for (const form of FORMS) {
      const messages = new Set(REASONS.map((reason) => describeReplyFault(reason === 'count-mismatch' ? { reason, line: 7, declared: 5, found: 3 } : { reason, line: 7 }, T, form)));
      expect(messages.size, form).toBe(REASONS.length);
    }
    const said = describeReplyFault({ reason: 'count-mismatch', line: 9, declared: 5, found: 3 }, T, 'blocks');
    expect(said).toMatch(/\bsays 5\b/);
    expect(said).toMatch(/\b3 could be read\b/);
  });

  it('what `extractAppChange` answers is a closed, exported set too: six misses, each earned', () => {
    const earned: Record<AppChangeMiss, AppChange> = {
      none: extractAppChange('Sure, I can explain.', ABC, T, 'either'),
      unframed: extractAppChange(fenced(REVISION), PAGE, T, 'either'),
      'cut-off': extractAppChange(blockOf('a').join('\n'), ABC, T, 'either'),
      'edits-failed': extractAppChange([M.search, 'const z = 1;', M.divider, 'const z = 2;', M.replace, END(1)].join('\n'), ABC, T, 'either'),
      unchanged: extractAppChange([M.search, 'const a = 1;', M.divider, 'const a = 1;', M.replace, END(1)].join('\n'), ABC, T, 'either'),
      'no-current': extractAppChange([...blockOf('a'), END(1)].join('\n'), undefined, T, 'either'),
    };
    expect([...APP_CHANGE_MISSES].sort()).toEqual(Object.keys(earned).sort());
    for (const [reason, change] of Object.entries(earned)) {
      expect(change, reason).toMatchObject({ kind: 'miss', reason });
      if (change.kind !== 'miss') continue;
      expect(change.message, reason).not.toBe('');
      for (const name of TOOL_NAMES) expect(change.message, name).not.toContain(name);
      // Only a refusal of the frame carries a fault.
      expect(change.fault !== undefined, reason).toBe(reason === 'cut-off');
    }
  });
});
