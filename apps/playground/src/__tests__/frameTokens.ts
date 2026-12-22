// frameTokens.ts — test helper (TASK-20261221-proven-updates, row 15): repeatable frame
// tokens. `mintFrameToken` takes its randomness as an argument, so a test's token is the same
// on every run and a failure names the same line twice.
import { mintFrameToken, type FrameToken } from '../agent/edits.js';

/** mulberry32 — a small seeded generator in [0, 1). */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The token a turn on `html` gets under seed `seed` — a different seed is another turn's token. */
export const tokenFor = (html: string, seed = 1): FrameToken => mintFrameToken(html, seeded(seed));
