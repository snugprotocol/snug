// workspaceText.test.ts — TASK-20261221-proven-updates AC20 (slice 12), the pure half: the
// read-request grammar a tool-free brain answers in, the bounded answers, and the rung the seat's
// ladder gains — whole, then the app's map in text, then the map with docs and schema shed, then a
// named refusal. The grammar's example is SCRAPED FROM THE RENDERED PROMPT, so the text the model
// is taught and the parser that reads its reply cannot drift.
//
// C5: a read-request block is untrusted model output. It is parsed into three line forms and
// nothing else, at most three lines are taken, and what it names reaches `readApp` / `searchApp`
// over the html it was given — never a path, a pattern language, another app or a connection.

import type { AdapterMessage } from '@snugprotocol/adapters';
import { describe, expect, it } from 'vitest';

import { buildAppTurnContext } from '../agent/appContext.js';
import { buildAppMap, renderAppMap } from '../agent/appMap.js';
import { ACT_ALLOWANCE } from '../agent/builder.js';
import { fitHostTurn, webllmSeat, WEBLLM_SEAT, type HostBudget } from '../agent/promptBudget.js';
import { WEBLLM_CONTEXT_WINDOW_TOKENS } from '../agent/webllm/model.js';
import {
  TEXT_WORKSPACE,
  answerReadRequests,
  holdsPage,
  isPromptExample,
  parseReadRequests,
  renderTextWorkspaceBlock,
  roundsLeftFor,
  shedHead,
  textWorkspaceRungs,
  withoutReadRequests,
  type ReadRequests,
} from '../agent/workspaceText.js';
import { READ_REQUESTS_MAX, READ_REQUEST_FENCE, WORKSPACE_CAPS, fillWorkspacePrompt, readApp, searchApp } from '../agent/workspaceTools.js';
import { installTestUserDb } from './userdbTestHelper.js';

const FENCE = '```';
const block = (...lines: string[]): string => [`${FENCE}${READ_REQUEST_FENCE}`, ...lines, FENCE].join('\n');
const lines = (parsed: ReadRequests | undefined): unknown[] => parsed?.lines ?? [];

/** A script of small named functions: big enough to have a map with names, small enough to read. */
function appOf(functions: number, extra = ''): string {
  const parts: string[] = [];
  for (let i = 0; i < functions; i++) parts.push(`function step${i}(value) {\n  const next = value + ${i};\n  return next > 0 ? next : 0;\n}\n`);
  return `<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n<button id="save">Save changes</button>\n<script>\n${parts.join('')}${extra}</script>\n</body>\n</html>`;
}

describe('parseReadRequests — the grammar the prompt teaches', () => {
  it('reads the example block of the RENDERED prompt: a name, a line range, a literal search', () => {
    const rendered = fillWorkspacePrompt('app-workspace-text', { appMap: 'script-1 · L7–L40', reads: '', roundsLeft: 2 });
    const example = new RegExp(`${FENCE}${READ_REQUEST_FENCE}\\n[\\s\\S]*?\\n${FENCE}`).exec(rendered);
    expect(example).not.toBeNull();
    expect(example![0].split('\n').length - 2).toBe(READ_REQUESTS_MAX); // the example uses every line the grammar allows
    expect(parseReadRequests(`I need to look first.\n\n${example![0]}\n`)).toEqual({
      lines: [
        { kind: 'read', name: 'App' },
        { kind: 'lines', startLine: 120, endLine: 180 },
        { kind: 'search', text: 'Save changes' },
      ],
      dropped: 0,
    });
    // …and the three forms the prompt spells are the three the parser knows.
    expect(rendered).toContain('`read <name>`');
    expect(rendered).toContain('`read <first>-<last>`');
    expect(rendered).toContain('`search <text>`');
  });

  it('a reply with no block labelled for reads is not a request — a plain fence, an html fence and prose are not', () => {
    expect(parseReadRequests('I would read App first.')).toBeUndefined();
    expect(parseReadRequests(`${FENCE}\nread App\n${FENCE}`)).toBeUndefined();
    expect(parseReadRequests(`${FENCE}html\nread App\n${FENCE}`)).toBeUndefined();
    expect(parseReadRequests(`${FENCE}${READ_REQUEST_FENCE}-more\nread App\n${FENCE}`)).toBeUndefined();
    expect(parseReadRequests(block())).toBeUndefined(); // an empty block asks for nothing
    expect(parseReadRequests(block('', '   '))).toBeUndefined();
  });

  it('OPEN QUESTION 1 — white space around a search text is not part of it; white space inside it is', () => {
    expect(lines(parseReadRequests(block('search    Save   changes   ')))).toEqual([{ kind: 'search', text: 'Save   changes' }]);
    expect(lines(parseReadRequests(block('  search\tconst total =')))).toEqual([{ kind: 'search', text: 'const total =' }]);
    // The same for a name, and around the dash of a range.
    expect(lines(parseReadRequests(block('read   App  ', 'read 12 - 40')))).toEqual([{ kind: 'read', name: 'App' }, { kind: 'lines', startLine: 12, endLine: 40 }]);
  });

  it('OPEN QUESTION 3 — a search text is ONE line: the second line of a text spread over two is its own line, refused by name', () => {
    const parsed = parseReadRequests(block('search function save() {', '  return 1;'));
    expect(parsed?.lines[0]).toEqual({ kind: 'search', text: 'function save() {' });
    expect(parsed?.lines[1]).toMatchObject({ kind: 'refused', line: 'return 1;' });
    // A fence inside a search text does not close the block: only a line that is nothing but a fence does.
    expect(lines(parseReadRequests(block(`search ${FENCE}js`)))).toEqual([{ kind: 'search', text: `${FENCE}js` }]);
  });

  it('at most three lines are taken; the rest are counted, never read', () => {
    const parsed = parseReadRequests(block('read a', 'read b', 'read c', 'read d', 'search e'));
    expect(parsed?.lines).toHaveLength(READ_REQUESTS_MAX);
    expect(parsed?.lines.map((line) => (line.kind === 'read' ? line.name : ''))).toEqual(['a', 'b', 'c']);
    expect(parsed?.dropped).toBe(2);
  });

  it('a line of any other form is refused by name and never run: a bare verb, a tool call, a path, a list marker', () => {
    for (const line of ['read', 'search', 'open App', 'app_read({"name":"App"})', '- read App', 'cat ../../secrets', 'READ']) {
      expect(lines(parseReadRequests(block(line)))).toEqual([expect.objectContaining({ kind: 'refused', line })]);
    }
    // A request far longer than any name or label is refused too, and what is kept of it is clamped.
    const long = `read ${'n'.repeat(5_000)}`;
    const refused = parseReadRequests(block(long))?.lines[0];
    expect(refused).toMatchObject({ kind: 'refused' });
    expect(refused?.kind === 'refused' && refused.line.length).toBeLessThanOrEqual(TEXT_WORKSPACE.requestChars + 1);
  });

  it('what a model plausibly writes around the grammar is read: CRLF, upper case, the map’s own line spelling, a block the reply never closed', () => {
    expect(lines(parseReadRequests(`${FENCE}${READ_REQUEST_FENCE}\r\nRead App\r\nSEARCH total\r\n${FENCE}\r\n`))).toEqual([{ kind: 'read', name: 'App' }, { kind: 'search', text: 'total' }]);
    expect(lines(parseReadRequests(block('read L40–L310', 'read L7-9')))).toEqual([{ kind: 'lines', startLine: 40, endLine: 310 }, { kind: 'lines', startLine: 7, endLine: 9 }]);
    expect(lines(parseReadRequests(`${FENCE}${READ_REQUEST_FENCE}\nread App`))).toEqual([{ kind: 'read', name: 'App' }]);
    // Only the FIRST block is a request: a reply is one block.
    expect(lines(parseReadRequests(`${block('read a')}\n\n${block('read b')}`))).toEqual([{ kind: 'read', name: 'a' }]);
  });

  it('a name that looks like a number is still a name — the reader refuses it, the parser guesses nothing', () => {
    expect(lines(parseReadRequests(block('read 120')))).toEqual([{ kind: 'read', name: '120' }]);
    expect(lines(parseReadRequests(block('read 5-')))).toEqual([{ kind: 'read', name: '5-' }]);
  });
});

describe('isPromptExample — the prompt’s own example block, sent back, is not a request', () => {
  // The grammar stays the parser's: the example PARSES as three requests (the row above). Whether
  // a parsed block is the example is asked separately, of the requests — so the builder can leave
  // a parroted example unanswered (it shows nothing, spends no round, and the model is told what
  // the block was — slice 12 fix 2) without the parser knowing.
  const rendered = fillWorkspacePrompt('app-workspace-text', { appMap: 'script-1 · L7–L40', reads: '[app code · App · lines 4–6 of 7]\nfunction App() {}', roundsLeft: 1 });
  const example = new RegExp(`${FENCE}${READ_REQUEST_FENCE}\\n[\\s\\S]*?\\n${FENCE}`).exec(rendered)![0];
  const asked = example.split('\n').slice(1, -1);
  const parsed = (reply: string): ReadRequests => parseReadRequests(reply)!;

  it('the example scraped from the RENDERED prompt is recognised — alone, and with the model’s words around it', () => {
    expect(asked).toHaveLength(READ_REQUESTS_MAX);
    expect(parsed(example).lines).toHaveLength(READ_REQUESTS_MAX); // it is still three requests to the parser
    expect(isPromptExample(parsed(example))).toBe(true);
    expect(isPromptExample(parsed(`To ask, I would reply with:\n\n${example}\n\nThen I would make the change.`))).toBe(true);
  });

  it('a block that differs from it in any ONE line is a request: each line changed in turn, one fewer, one more, another order', () => {
    // Per line: another request of the same form (for the range, each end in turn), and a request of each other form.
    const OTHER = [
      ['read Header', 'read 1-2', 'search App'],
      ['read 120-181', 'read 121-180', 'read lines', 'search 120-180'],
      ['search Save change', 'read Save changes', 'read 3-4'],
    ];
    asked.forEach((_line, index) => {
      for (const other of OTHER[index]!) {
        const near = asked.map((line, at) => (at === index ? other : line));
        expect(isPromptExample(parsed(block(...near))), near.join(' | ')).toBe(false);
      }
    });
    // A line that is no request at all — refused by the parser — in the place of one of them.
    expect(isPromptExample(parsed(block(asked[0]!, 'open the file', asked[2]!)))).toBe(false);
    expect(isPromptExample(parsed(block(...asked.slice(0, 2))))).toBe(false);
    expect(isPromptExample(parsed(block(...asked.slice(1))))).toBe(false);
    expect(isPromptExample(parsed(block(...asked, 'read Header')))).toBe(false); // a fourth line is not read — and is not the example's
    expect(isPromptExample(parsed(block(...[...asked].reverse())))).toBe(false);
    // A name or a search text in another case names something else.
    expect(isPromptExample(parsed(block(asked[0]!.toLowerCase(), asked[1]!, asked[2]!)))).toBe(false);
    expect(isPromptExample(parsed(block(asked[0]!, asked[1]!, asked[2]!.toLowerCase())))).toBe(false);
  });

  it('it is the REQUESTS that are compared, not the bytes: the same three in a spelling the parser forgives are the same three', () => {
    const respelled = `${FENCE}${READ_REQUEST_FENCE.toUpperCase()}\r\n  READ   App\r\nread L120 – L180\r\nSearch   Save changes  \r\n${FENCE}`;
    expect(parsed(respelled)).toEqual(parsed(example));
    expect(isPromptExample(parsed(respelled))).toBe(true);
  });

  it('only the FIRST block of a reply is its request, so only the first is compared: the example after a real request is not looked at', () => {
    expect(isPromptExample(parsed(`${block('read Header')}\n\n${example}`))).toBe(false);
    expect(isPromptExample(parsed(`${example}\n\n${block('read Header')}`))).toBe(true);
  });
});

describe('withoutReadRequests — what a read block ASKS is set aside before a reply is asked whether it holds a change (slice 12 fix 2, ruling 2)', () => {
  // A request names text of the app, and that text can look like a change: `search <!DOCTYPE html>`
  // and `search </html>` are two requests, not a page. The builder asks "did this reply send code
  // outside the frame?" of the reply WITHOUT them. C5: the block is untrusted model output — this
  // only ever REMOVES lines from what is asked; it runs nothing and applies nothing.
  it('the fence lines and every request between them go; the words around the block stay, in order', () => {
    const reply = `Let me look.\n${block('search <!DOCTYPE html>', 'read 120-180', 'search </html>')}\nThen I will change it.`;
    expect(withoutReadRequests(reply)).toBe('Let me look.\nThen I will change it.');
    expect(withoutReadRequests(block('read App'))).toBe('');
  });

  it('a reply with no read block — prose, a plain fence, an html fence, an empty read block — is returned as it is', () => {
    for (const reply of ['The file opens with <!DOCTYPE html> and closes with </html>.', `${FENCE}\nsearch </html>\n${FENCE}`, `${FENCE}html\n<!DOCTYPE html>\n</html>\n${FENCE}`, block(), `before\r\n${block('', '  ')}\r\nafter`]) {
      expect(parseReadRequests(reply)).toBeUndefined();
      expect(withoutReadRequests(reply)).toBe(reply);
    }
  });

  it('requests past the third are requests too — counted, never read — and are set aside with the rest', () => {
    const reply = block('search <!DOCTYPE html>', 'search <html>', 'search <body>', 'search </body>', 'search </html>');
    expect(parseReadRequests(reply)?.dropped).toBe(2);
    expect(withoutReadRequests(reply)).toBe('');
  });

  it('a line between the fences that is NO request is not the block’s to ask: it stays, so a change written inside the read fence is still there to be counted', () => {
    const change = ['<<<<<<< SEARCH', 'const total = 1;', '=======', 'const total = 2;', '>>>>>>> REPLACE'];
    expect(withoutReadRequests(block(...change))).toBe(change.join('\n'));
    // Requests and other lines mixed: only the requests go.
    expect(withoutReadRequests(block('read App', '<!DOCTYPE html>', 'search Save changes', '<html><body></body></html>'))).toBe('<!DOCTYPE html>\n<html><body></body></html>');
    // A request longer than any name or label is refused by the parser — it asks for nothing, and stays.
    const long = `search ${'n'.repeat(TEXT_WORKSPACE.requestChars + 1)}`;
    expect(withoutReadRequests(block(long))).toBe(long);
  });

  it('only the FIRST block is the reply’s read block: a second one is text like any other', () => {
    expect(withoutReadRequests(`${block('read a')}\n\n${block('search </html>')}`)).toBe(`\n${block('search </html>')}`);
  });

  it('what the parser forgives is found the same way: CRLF, the label in capitals, a longer fence, a block the reply never closed', () => {
    expect(withoutReadRequests(`first\r\n${FENCE}${READ_REQUEST_FENCE.toUpperCase()}\r\nSEARCH </html>\r\n${FENCE}\r\nlast`)).toBe('first\nlast');
    expect(withoutReadRequests(`first\n${FENCE}\`${READ_REQUEST_FENCE}\nsearch ${FENCE}js\nread App\n${FENCE}\`\nlast`)).toBe('first\nlast');
    // Never closed: the block runs to the reply's end — its requests go, any other line stays.
    expect(withoutReadRequests(`first\n${FENCE}${READ_REQUEST_FENCE}\nsearch <!DOCTYPE html>\nsearch </html>`)).toBe('first');
    expect(withoutReadRequests(`first\n${FENCE}${READ_REQUEST_FENCE}\nread App\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE`)).toBe('first\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE');
  });

  it('what is set aside is exactly what the parser reads as a request: every line it refuses stays, word for word and in place', () => {
    const asked = ['read App', 'open everything', 'search x', '- read App', 'read L40–L310', 'READ'];
    const reply = `a\n${block(...asked)}\nb`;
    expect(withoutReadRequests(reply)).toBe('a\nopen everything\n- read App\nREAD\nb');
    // The two readings agree line by line: fenced again, what was kept holds nothing the parser would run.
    const again = parseReadRequests(block(...withoutReadRequests(block(...asked)).split('\n')));
    expect(again?.lines.map((line) => line.kind)).toEqual(['refused', 'refused', 'refused']);
  });
});

describe('holdsPage — a page, or only the words that name one', () => {
  // Asked of what stands BESIDE a read block (never of a reply without one, which is counted as
  // it always was). A page is a doctype with MARKUP STRAIGHT AFTER IT — white space aside, the
  // opening of a tag or of a comment — and a `</html>` further on. Words that name a page's parts
  // put their own words after the doctype; a page a model sends puts its first tag there.
  it('a doctype, markup straight after it and the closing tag is a page: on lines of its own, fenced, on one line after words, in any case, under an old doctype, behind a comment', () => {
    expect(holdsPage(appOf(3))).toBe(true);
    expect(holdsPage(`Here is the app:\n\n${FENCE}html\n${appOf(1)}\n${FENCE}\nDone.`)).toBe(true);
    expect(holdsPage('Here it is: <!doctype html><title>x</title><p>hi</p></html> — done.')).toBe(true);
    expect(holdsPage('<!DOCTYPE   HTML>\n<HTML><BODY></BODY></HTML >')).toBe(true);
    expect(holdsPage('<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">\r\n\r\n<html><body></body></html>')).toBe(true);
    expect(holdsPage('<!doctype html>\n<!-- the ledger -->\n<html><body></body></html>')).toBe(true);
  });

  it('words that name a page’s parts are not a page: its two ends alone, or with the tags between them named too', () => {
    expect(holdsPage('The file opens with <!DOCTYPE html> and closes with </html>; let me look.')).toBe(false);
    expect(holdsPage('search <!DOCTYPE html>\nsearch </html>')).toBe(false);
    expect(holdsPage('It starts with `<!doctype html>`.\n\nIt ends with `</html>`.')).toBe(false);
    expect(holdsPage('The page is <!DOCTYPE html>, a <head>, a <body> and </html>.')).toBe(false);
    expect(holdsPage('It opens with <!DOCTYPE html>, then <html>, and closes with </html>.')).toBe(false);
    expect(holdsPage('The file starts with <!DOCTYPE html> and has a <script> block before </html>.')).toBe(false);
  });

  it('with no doctype, no closing tag after it, or nothing of a page between the two, there is no page', () => {
    expect(holdsPage('')).toBe(false);
    expect(holdsPage('<div>a snippet</div>')).toBe(false);
    expect(holdsPage('<html><body></body></html>')).toBe(false);
    expect(holdsPage('<!DOCTYPE html>\n<html>\n<body>cut here')).toBe(false);
    expect(holdsPage('It closes with </html> and opens with <!DOCTYPE html>.')).toBe(false);
    expect(holdsPage('<p>before</p> … <!DOCTYPE html> then </html>')).toBe(false); // the tag stands before the doctype, not inside the page
    expect(holdsPage('<!DOCTYPE html> then </html>, and after it a <p>')).toBe(false); // …or after its end
    expect(holdsPage('<!DOCTYPE html></html>')).toBe(false); // the closing tag is no markup of the page
    expect(holdsPage('<!doctype html </html>')).toBe(false); // a doctype that is never ended before the close
    expect(holdsPage('<!doctype html </html>\n<html>')).toBe(false); // …whatever follows the close
    expect(holdsPage('</html>\n<!DOCTYPE html>\n<html>')).toBe(false); // the page opens after the last close
    expect(holdsPage('<p>x</p></html>\n<!DOCTYPE html')).toBe(false); // …and a doctype there that is never ended is not read at all
  });

  it('a mention does not hide a page — before it or after it — and a doctype with markup straight after it is one even inside a sentence', () => {
    expect(holdsPage(`${appOf(1)}\n\nThe page above opens with <!DOCTYPE html> and closes with </html>.`)).toBe(true);
    expect(holdsPage(`The page below opens with <!DOCTYPE html> and closes with </html>:\n\n${appOf(1)}`)).toBe(true);
    expect(holdsPage('It looks like <!DOCTYPE html><html><body></body></html> to me.')).toBe(true);
    expect(holdsPage('Roughly: <!DOCTYPE html> <html> … </html>')).toBe(true); // white space aside
  });

  it('is one pass over the text: a megabyte of doctypes, of white space or of closing tags costs nothing a reader would notice', () => {
    const started = Date.now();
    expect(holdsPage(`<!doctype${' '.repeat(1_000_000)}`)).toBe(false);
    expect(holdsPage(`<!doctype html>${'</html '.repeat(150_000)}`)).toBe(false);
    expect(holdsPage(`${'<!doctype html> '.repeat(60_000)}</html>`)).toBe(false); // each ended, none followed by markup
    expect(holdsPage(`${'<!doctype html '.repeat(200_000)}></html>`)).toBe(false); // all ended by ONE `>`, three megabytes on: it is looked for once, not once for each
    expect(holdsPage(`${'<!doctype html '.repeat(60_000)}</html>`)).toBe(false); // none ended before the close
    expect(holdsPage(`<!doctype html>${' '.repeat(1_000_000)}x</html>`)).toBe(false);
    expect(holdsPage(`<!doctype html>${' '.repeat(1_000_000)}<html></html>`)).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('answerReadRequests — every answer is the read tool’s own text, inside the room', () => {
  const html = appOf(40);
  const map = buildAppMap(html);
  const chars = (text: string): number => text.length;

  it('a name, a range and a search answer exactly what `readApp` / `searchApp` answer, in order', () => {
    const parsed = parseReadRequests(block('read step3', 'read 7-10', 'search Save changes'))!;
    const answered = answerReadRequests(html, parsed, { units: 60_000, unitsOf: chars, map });
    expect(answered.answers).toEqual([
      readApp(html, { name: 'step3' }, { map }),
      readApp(html, { startLine: 7, endLine: 10 }, { map }),
      searchApp(html, { pattern: 'Save changes' }, { map }),
    ]);
    expect(answered.answers[1]).toContain('function step0(value) {');
    // What a later repair note re-cuts (item 6): the READS, by name or by lines — never a search.
    expect(answered.reads).toEqual([{ name: 'step3' }, { startLine: 7, endLine: 10 }]);
    expect(answered.searched).toBe(true);
  });

  it('a refusal is an answer too: an unknown name, a range past the file, a refused line, the lines over three', () => {
    const parsed = parseReadRequests(block('read Nowhere', 'read 9000-9100', 'open the file', 'read step1'))!;
    const answered = answerReadRequests(html, parsed, { units: 60_000, unitsOf: chars, map });
    expect(answered.answers).toHaveLength(4); // three lines, and one sentence for what was not read
    expect(answered.answers[0]).toBe(readApp(html, { name: 'Nowhere' }, { map }));
    expect(answered.answers[0]).toMatch(/^Error: /);
    expect(answered.answers[1]).toMatch(/^Error: /);
    expect(answered.answers[2]).toMatch(/^Error: .*open the file/);
    expect(answered.answers[3]).toMatch(/^Error: .*first 3/);
    expect(answered.reads).toEqual([]); // nothing was shown, so nothing is remembered
  });

  it('the room is shared between the requests of a round, and no answer is larger than its share', () => {
    const parsed = parseReadRequests(block('read script-1', 'read 1-170', 'search value'))!;
    const answered = answerReadRequests(html, parsed, { units: 3_000, unitsOf: chars, map });
    expect(answered.answers).toHaveLength(3);
    // Every request got a window — none took the round — and together they are inside the room.
    for (const answer of answered.answers) {
      expect(answer).not.toMatch(/^Error: /);
      expect(answer.length).toBeLessThanOrEqual(2_000);
    }
    expect(answered.answers.join('\n\n').length).toBeLessThanOrEqual(3_000);
    expect(answered.answers[0]).toContain('⟦continues at line'); // cut on a line, with the read tool's own marker
  });

  it('the room is measured in the SEAT’s unit: text that weighs three bytes a character gets a third of the characters', () => {
    const wide = appOf(0, `const label = '${'é'.repeat(4_000)}';\n`).replace('é'.repeat(4_000), Array.from({ length: 200 }, () => '日本語のラベル').join('\n'));
    const bytes = (text: string): number => new TextEncoder().encode(text).length;
    const answered = answerReadRequests(wide, parseReadRequests(block('read 1-400'))!, { units: 1_500, unitsOf: bytes });
    expect(bytes(answered.answers[0]!)).toBeLessThanOrEqual(1_500);
    expect(answered.answers[0]).not.toMatch(/^Error: /);
    // Where even the smallest window of such text weighs more than the room, nothing is shown — never an answer over its share.
    const tight = answerReadRequests(wide, parseReadRequests(block('read 8-400'))!, { units: 650, unitsOf: bytes });
    expect(tight.answers[0]).toMatch(/^Error: .*no room/);
    expect(bytes(tight.answers[0]!)).toBeLessThanOrEqual(650);
  });

  it('with no room for even the smallest window the answer says so, and nothing of the file is shown', () => {
    const parsed = parseReadRequests(block('read step3', 'search Save changes'))!;
    const answered = answerReadRequests(html, parsed, { units: WORKSPACE_CAPS.minResultChars - 1, unitsOf: chars, map });
    expect(answered.answers).toHaveLength(2);
    for (const answer of answered.answers) {
      expect(answer).toMatch(/^Error: .*no room/);
      expect(answer).not.toContain('function step');
    }
    // Room for ONE smallest window: the first request is answered, the second is told there is none left.
    const one = answerReadRequests(html, parsed, { units: WORKSPACE_CAPS.minResultChars + 50, unitsOf: chars, map });
    expect(one.answers[0]).toContain('function step3');
    expect(one.answers[1]).toMatch(/^Error: .*no room/);
  });

  it('C5 — what a request names is looked up in THIS file’s text and nowhere else, and a search text is never a pattern', () => {
    const parsed = parseReadRequests(block('read ../../other-app/index.html', 'search .*', 'search step\\d+'))!;
    const answered = answerReadRequests(html, parsed, { units: 60_000, unitsOf: chars, map });
    expect(answered.answers[0]).toMatch(/^Error: /); // a path is only a name the map does not have
    expect(answered.answers[1]).toBe(searchApp(html, { pattern: '.*' }, { map }));
    expect(answered.answers[1]).not.toContain('function step'); // `.*` matches nothing in this file: literal, not a pattern
    expect(answered.answers[2]).not.toContain('function step');
  });
});

describe('the block of a text-workspace call', () => {
  it('is the app block’s own head and heading around the text workspace prompt: the map, the grammar, the windows so far, the rounds left', () => {
    const html = appOf(12);
    const mapText = renderAppMap(buildAppMap(html), 4_000);
    const read = readApp(html, { name: 'step3' });
    const rendered = renderTextWorkspaceBlock({ head: '## The app you are working on\n\nName: Ledger\nCurrent version: v3', version: 3 }, html, mapText, read, 1);
    expect(rendered.startsWith('## The app you are working on\n\nName: Ledger\nCurrent version: v3\n\n### Current app code (v3)\n\n')).toBe(true);
    expect(rendered).toContain(`The file is ${html.split('\n').length} lines, ${html.length.toLocaleString('en-US')} characters. It is not shown whole; its map is below.`);
    expect(rendered).toContain(fillWorkspacePrompt('app-workspace-text', { appMap: mapText, reads: read, roundsLeft: 1 }).trim());
    expect(rendered).toMatch(/Rounds left in\s+this turn: 1 /);
    // A draft is named as one.
    expect(renderTextWorkspaceBlock({ head: 'H', version: 3 }, html, mapText, '', 2, { draft: true })).toContain('### Current app code (this turn’s draft — not installed yet)');
  });

  it('the rounds a call may still be answered: two read rounds an act, and never one the 4-call cap has no call for', () => {
    expect(TEXT_WORKSPACE.actCalls).toBe(4);
    // The 4: the read rounds, the change, and the act's ONE extra call (a refused frame OR a held draft).
    expect(TEXT_WORKSPACE.readRounds + 1 + ACT_ALLOWANCE.toolFreeExtraCalls).toBe(TEXT_WORKSPACE.actCalls);
    expect(roundsLeftFor(1, 0)).toBe(2);
    expect(roundsLeftFor(2, 1)).toBe(1);
    expect(roundsLeftFor(3, 2)).toBe(0);
    expect(roundsLeftFor(2, 0)).toBe(2); // the extra call was spent first: two rounds still fit before call 4
    expect(roundsLeftFor(3, 0)).toBe(1); // a round after call 3 is answered in call 4 — the last
    expect(roundsLeftFor(4, 0)).toBe(0); // nothing answers a request made in the last call
    expect(roundsLeftFor(9, 0)).toBe(0);
  });
});

describe('shedHead — docs and schema leave the head before a turn is refused', () => {
  async function head(): Promise<string> {
    const db = await installTestUserDb();
    const app = db.installApp({ displayName: 'Ledger', description: 'Tracks trades', usesDb: true, html: appOf(3) });
    await db.applyAppDdl(app.appId, ['CREATE TABLE trades (id INTEGER PRIMARY KEY, SCHEMAMARK TEXT)']);
    db.putAppDoc(app.appId, 'notes', { title: 'Notes', content: `DOCSMARK ${'the fee column is in cents. '.repeat(20)}` });
    const context = await buildAppTurnContext(db, app.appId, 'thr-shed', undefined, { toolFree: true });
    return context.app!.head;
  }

  it('docs go first: the identity and the schema stay', async () => {
    const full = await head();
    expect(full).toContain('SCHEMAMARK');
    expect(full).toContain('DOCSMARK');
    const shed = shedHead(full, 'docs');
    expect(shed).not.toContain('DOCSMARK');
    expect(shed).toContain('SCHEMAMARK');
    expect(shed).toContain('Name: Ledger');
    expect(shed).toContain('### App knowledge docs');
    expect(shed).toMatch(/not shown/);
    expect(shed.length).toBeLessThan(full.length);
  });

  it('then the schema: the identity alone is left, and each shed section says it is not shown', async () => {
    const full = await head();
    const shed = shedHead(full, 'docs-and-schema');
    expect(shed).not.toContain('DOCSMARK');
    expect(shed).not.toContain('SCHEMAMARK');
    expect(shed).toContain('Name: Ledger');
    expect(shed).toContain('Description: Tracks trades');
    expect(shed).toMatch(/Current version: v\d+/);
    expect(shed).toContain('### Registered data schema');
  });

  it('a head with nothing to shed is returned as it is', () => {
    expect(shedHead('## The app you are working on\n\nName: Tiny', 'docs-and-schema')).toBe('## The app you are working on\n\nName: Tiny');
  });
});

describe('the seat’s ladder gains the rung: whole, then the map in text, then docs and schema shed, then refuse', () => {
  /** A ruler in characters: what the seat measures is exactly what is sent. */
  const ruler = (system: string, messages: AdapterMessage[]): number => system.length + messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
  const seat = (max: number): HostBudget => ({ maxPromptBytes: max, promptBytes: ruler });
  const SYSTEM = 'SYSTEM LAYERS';
  const html = appOf(400); // about 30,000 characters
  const DOCS = `### App knowledge docs\n\n#### Notes\n${'d'.repeat(3_000)}`;
  const SCHEMA = `### Registered data schema\n\n${'s'.repeat(2_000)}`;
  const app = { head: `## The app you are working on\n\nName: Ledger\nCurrent version: v1\n\n${SCHEMA}\n\n${DOCS}`, version: 1 };
  const frame = (context: string): string => `${SYSTEM}\n\n---\n\n${context}\n\n## Reply frame\nFRAME`;
  const whole = frame(`${app.head}\n\n### Current app code (v1)\n\n${html}`);
  const rungs = (reads = '', roundsLeft = 2): { system: ReturnType<typeof textWorkspaceRungs>[number] }[] =>
    textWorkspaceRungs({ app, html, draft: false, reads, roundsLeft, mapChars: 12_000, frame }).map((system) => ({ system }));
  const history: AdapterMessage[] = [{ role: 'user', content: 'h'.repeat(1_000) }, { role: 'assistant', content: 'a'.repeat(1_000) }];
  const fit = (max: number, withHistory = false, reads = '', roundsLeft = 2) =>
    fitHostTurn({ system: whole, history: withHistory ? history : [], message: 'rename the button', rungs: rungs(reads, roundsLeft) }, seat(max));

  it('rung 0 — the app whole — is taken whenever it fits, with the history dropped oldest-first before any other rung is tried', () => {
    const exact = ruler(whole, [{ role: 'user', content: 'rename the button' }]);
    expect(fit(exact)).toMatchObject({ ok: true, rung: 0, system: whole, bytes: exact, droppedHistory: 0 });
    expect(fit(exact, true)).toMatchObject({ ok: true, rung: 0, system: whole, droppedHistory: 2 });
    expect(fit(exact + 1_000, true)).toMatchObject({ ok: true, rung: 0, droppedHistory: 1 });
  });

  it('one unit under the whole: the map in text — no line of the file, the grammar, the head intact — and it measures inside the seat', () => {
    const exact = ruler(whole, [{ role: 'user', content: 'rename the button' }]);
    const fitted = fit(exact - 1);
    expect(fitted).toMatchObject({ ok: true, rung: 1 });
    if (!fitted.ok) return;
    expect(fitted.system).toContain('<app_map>');
    expect(fitted.system).toContain(`${FENCE}${READ_REQUEST_FENCE}`);
    expect(fitted.system).not.toContain('const next = value + 7;');
    expect(fitted.system).toContain('d'.repeat(3_000));
    expect(fitted.system.endsWith('## Reply frame\nFRAME')).toBe(true);
    expect(fitted.bytes).toBe(ruler(fitted.system, fitted.messages));
    expect(fitted.bytes).toBeLessThanOrEqual(exact - 1);
  });

  it('the map takes a share of the room, never all of it: what is left holds at least one window', () => {
    for (const max of [9_000, 12_000, 20_000, 30_000]) {
      const fitted = fit(max);
      expect(fitted.ok).toBe(true);
      if (!fitted.ok) continue;
      expect(max - fitted.bytes).toBeGreaterThanOrEqual(WORKSPACE_CAPS.minResultChars);
    }
  });

  it('a seat with no room for the head sheds the docs, then the schema — in that order, and only then', () => {
    const base = frame(renderTextWorkspaceBlock(app, html, '·', 'x'.repeat(WORKSPACE_CAPS.minResultChars), 2)).length + 'rename the button'.length;
    // Room for the smallest map beside the FULL head: nothing is shed.
    expect(fit(base + 400)).toMatchObject({ ok: true, rung: 1 });
    // The docs cannot stay: they go, the schema stays.
    const noDocs = fit(base - 1_000);
    expect(noDocs).toMatchObject({ ok: true, rung: 2 });
    expect(noDocs.ok && noDocs.system).not.toContain('d'.repeat(3_000));
    expect(noDocs.ok && noDocs.system).toContain('s'.repeat(2_000));
    // Nor the schema.
    const bare = fit(base - 4_500);
    expect(bare).toMatchObject({ ok: true, rung: 3 });
    expect(bare.ok && bare.system).not.toContain('s'.repeat(2_000));
    expect(bare.ok && bare.system).toContain('Name: Ledger');
    expect(bare.ok && bare.system).toContain('<app_map>');
  });

  it('a seat too small for the map plus one window is refused — and the refusal is today’s shape, with the whole turn’s size', () => {
    const exact = ruler(whole, [{ role: 'user', content: 'rename the button' }]);
    const bareBase = frame(renderTextWorkspaceBlock({ ...app, head: shedHead(app.head, 'docs-and-schema') }, html, '·', 'x'.repeat(WORKSPACE_CAPS.minResultChars), 2)).length + 'rename the button'.length;
    expect(fit(bareBase - 1)).toEqual({ ok: false, bytes: exact, maxPromptBytes: bareBase - 1 });
    expect(fit(bareBase - 1, true)).toEqual({ ok: false, bytes: exact, maxPromptBytes: bareBase - 1 });
  });

  it('a later call carries the windows so far: they are counted, and with no round left no window is set aside', () => {
    const reads = readApp(html, { name: 'step3' });
    const later = fit(20_000, false, reads, 1);
    expect(later).toMatchObject({ ok: true, rung: 1 });
    expect(later.ok && later.system).toContain(`<code_read>\n${reads}\n</code_read>`);
    expect(later.ok && later.system).toMatch(/Rounds left in\s+this turn: 1 /);
    // The last call: the map may use the room a further window would have needed.
    const base = frame(renderTextWorkspaceBlock({ ...app, head: shedHead(app.head, 'docs-and-schema') }, html, '·', '', 0)).length + 'rename the button'.length;
    expect(fit(base + 200, false, '', 0)).toMatchObject({ ok: true, rung: 3 });
  });

  it('a rung may bring its own last message: it is the one sent, and the one measured', () => {
    const fitted = fitHostTurn(
      { system: whole, history: [], message: 'NOTE FOR THE WHOLE VIEW', rungs: rungs().map((rung) => ({ ...rung, message: 'NOTE FOR THE MAP VIEW' })) },
      seat(20_000),
    );
    expect(fitted).toMatchObject({ ok: true, rung: 1, messages: [{ role: 'user', content: 'NOTE FOR THE MAP VIEW' }] });
    expect(fitted.ok && fitted.bytes).toBe(fitted.ok ? ruler(fitted.system, fitted.messages) : -1);
  });

  it('with no rungs the ladder is the one it was: history, then the refusal', () => {
    expect(fitHostTurn({ system: 'S', history: [], message: 'm' }, seat(2))).toEqual({ ok: true, system: 'S', rung: 0, messages: [{ role: 'user', content: 'm' }], bytes: 2, droppedHistory: 0 });
    expect(fitHostTurn({ system: 'S', history, message: 'm' }, seat(1))).toEqual({ ok: false, bytes: 2, maxPromptBytes: 1 });
  });
});

describe('the in-browser model’s seat is its context window', () => {
  it('a request may fill the window less the reply’s reserve, counted at the table’s characters per token', () => {
    const seat = webllmSeat();
    expect(seat.unit).toBe('tokens');
    expect(seat.maxPromptBytes).toBe(Math.floor((WEBLLM_CONTEXT_WINDOW_TOKENS * (100 - WEBLLM_SEAT.replyReservePct)) / 100));
    expect(seat.maxPromptBytes).toBe(3_072);
    expect(seat.promptBytes('x'.repeat(300), [{ role: 'user', content: 'y'.repeat(301) }])).toBe(Math.ceil(601 / WEBLLM_SEAT.charsPerToken));
    expect(webllmSeat(8_192).maxPromptBytes).toBe(6_144);
  });
});
