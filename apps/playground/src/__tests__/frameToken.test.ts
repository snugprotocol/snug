// frameToken.test.ts — TASK-20261221-proven-updates AC7 (row 15): the per-turn frame token.
//
// A tool-free reply is framed by a token the host mints for the turn. It is random, it is not
// a word or a number a model would write on its own, and it never occurs in the app's current
// html — so no line of the app, copied into a reply, can be a marker of this turn.
import { describe, expect, it } from 'vitest';

import { frameEndLine, frameMarkers, mintFrameToken } from '../agent/edits.js';

import { seeded } from './frameTokens.js';

/** A consonant first, a digit last, consonants and digits between: no vowel, so no word; no all-digit run. */
const SHAPE = /^[BCDFGHJKLMNPQRSTVWXZ][BCDFGHJKLMNPQRSTVWXZ2-9]{6,}[2-9]$/;

/** Text made of the token's own alphabet, marker stems and markup — the densest place to collide. */
function soup(random: () => number, length: number): string {
  const pieces = ['B', 'K', 'Q', 'Z', '2', '7', '9', 'X4', '\n', ' ', '<<<<<<< SEARCH ', '======= ', '>>>>>>> REPLACE ', 'END ', '<p>', '</html>'];
  let text = '';
  while (text.length < length) text += pieces[Math.floor(random() * pieces.length)]!;
  return text;
}

describe('mintFrameToken', () => {
  it('mints at least 8 characters of a fixed alphabet: consonants and digits, a consonant first and a digit last', () => {
    for (let seed = 0; seed < 500; seed += 1) {
      const token = mintFrameToken('', seeded(seed));
      expect(token, `seed ${seed}`).toMatch(SHAPE);
      expect(token.length, `seed ${seed}`).toBe(8);
    }
  });

  it('is random by default: 300 turns get 300 different tokens, each of the same shape', () => {
    const tokens = Array.from({ length: 300 }, () => mintFrameToken('<!doctype html><html></html>'));
    expect(new Set(tokens).size).toBe(300);
    for (const token of tokens) expect(token).toMatch(SHAPE);
  });

  it('takes its randomness as an argument: the same draws mint the same token, other draws another', () => {
    expect(mintFrameToken('', seeded(11))).toBe(mintFrameToken('', seeded(11)));
    expect(new Set(Array.from({ length: 50 }, (_, seed) => mintFrameToken('', seeded(seed)))).size).toBe(50);
  });

  it('never mints a token that occurs in the html — over random html that already holds every token the same draws tried before', () => {
    for (let seed = 0; seed < 60; seed += 1) {
      let html = soup(seeded(seed + 1_000), 3_000);
      const minted: string[] = [];
      // Each round replays the SAME draws, so the generator proposes every refused token again
      // before it reaches a new one: the html holds them all.
      for (let round = 0; round < 12; round += 1) {
        const token = mintFrameToken(html, seeded(seed));
        expect(html.includes(token), `seed ${seed}, round ${round}: ${token}`).toBe(false);
        expect(token, `seed ${seed}, round ${round}`).toMatch(SHAPE);
        minted.push(token);
        html += `\n<p>${token}</p>`;
      }
      expect(new Set(minted).size, `seed ${seed}`).toBe(12);
    }
  });

  it('…nor one that occurs inside a longer run of the alphabet', () => {
    const first = mintFrameToken('', seeded(5));
    const html = `<script>const id = "X${first}9";</script>`;
    const token = mintFrameToken(html, seeded(5));
    expect(token).not.toBe(first);
    expect(html.includes(token)).toBe(false);
  });

  it('ends even when the randomness is stuck and the html holds every token it can make at that length', () => {
    for (const stuck of [() => 0, () => 0.999_999_9, () => 0.5]) {
      const start = mintFrameToken('', stuck);
      const html = `${start[0]!.repeat(2_000)}${start}${start.slice(1, 2).repeat(2_000)}${start.slice(-1)}`;
      const token = mintFrameToken(html, stuck);
      expect(html.includes(token)).toBe(false);
      expect(token).toMatch(SHAPE);
      expect(token.length).toBeGreaterThan(8);
    }
  });

  it('a token of one turn is not a token of another: the marker lines of two turns share no line', () => {
    const mine = frameMarkers(mintFrameToken('', seeded(1)));
    const theirs = frameMarkers(mintFrameToken('', seeded(2)));
    expect(Object.values(mine).filter((line) => Object.values(theirs).includes(line))).toEqual([]);
  });
});

describe('frameMarkers', () => {
  it('writes the five marker lines of a turn: each a stem, one space, the token', () => {
    const token = mintFrameToken('', seeded(3));
    expect(frameMarkers(token)).toEqual({
      documentOpen: `<<<<<<< DOCUMENT ${token}`,
      documentClose: `>>>>>>> DOCUMENT ${token}`,
      search: `<<<<<<< SEARCH ${token}`,
      divider: `======= ${token}`,
      replace: `>>>>>>> REPLACE ${token}`,
    });
  });

  it('…and `frameEndLine` the sixth line of the frame, the END line: END, the token, and the number of units the reply sent', () => {
    const token = mintFrameToken('', seeded(3));
    expect(frameEndLine(token, 1)).toBe(`END ${token} 1`);
    expect(frameEndLine(token, 12)).toBe(`END ${token} 12`);
    expect(frameEndLine(token, 0)).toBe(`END ${token} 0`);
    // It carries a number after the token, so it is none of the marker lines — of this turn or of another.
    expect(Object.values(frameMarkers(token))).not.toContain(frameEndLine(token, 1));
    expect(frameEndLine(mintFrameToken('', seeded(4)), 1)).not.toBe(frameEndLine(token, 1));
  });

  it('every marker line ENDS with the token, and none is a fence: a page’s own ``` lines can never be one', () => {
    const token = mintFrameToken('', seeded(4));
    for (const line of Object.values(frameMarkers(token))) {
      expect(line.endsWith(` ${token}`), line).toBe(true);
      expect(line, line).not.toContain('`');
    }
  });
});
