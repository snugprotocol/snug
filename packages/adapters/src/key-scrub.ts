// key-scrub.ts — the package's ONE key scrub for provider-originated text (C1).
//
// Written for the Claude key route (TASK-20261221-claude-key-models, plan §3) and moved here
// whole — not a line of the reading changed — when the Chat Completions route came to need the
// same wall (TASK-20261221-proven-updates S20; R-129): a provider repeats the credential it was
// sent in its error body, and an error's message is read by an app frame, a scheduled step and
// a hub's clients. A route gives it the key it sends and the shape of a key it never saw; what
// comes back is the only path that route's provider text may take into a failure result.
//
// Browser-safe and dependency-free beyond `errors.ts`. Not the playground's shape list
// (`apps/playground/src/security/credentialShapes.ts`): that one knows no key and masks shapes
// for display and egress; this one KNOWS the key, so it can refuse a part of it.

import { redactThenCap } from './errors.js';

/**
 * The shortest run of the key's own characters read as an echo of it: short enough that the
 * visible ends of a masked echo are seen (`sk-ant-` alone is seven, `sk-proj-` eight), long
 * enough that the provider's ordinary words — `x-api-key` among them — never are. A mask's last
 * four characters are below it, and below any length that would not also strike ordinary
 * words: that is why a 401 and a 403 forward no provider text at all, on every route.
 */
export const KEY_FRAGMENT_MIN = 6;

/** Layers of escaping undone before giving up: an escape of an escape of an escape, and one more. */
const SPELL_OUT_ROUNDS = 4;

const BACKSLASH = 0x5c;
const PERCENT = 0x25;
const AMPERSAND = 0x26;
const HASH = 0x23;
const SEMICOLON = 0x3b;
const LOWER_U = 0x75;
const LOWER_X = 0x78;
const LAST_CODE_POINT = 0x10ffff;

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39;
const isHexDigit = (code: number): boolean => isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66);

/** How many of the characters from `from` — `limit` of them at most — are `wanted`: a bounded look ahead. */
function countAhead(text: string, from: number, limit: number, wanted: (code: number) => boolean): number {
  let count = 0;
  while (count < limit && wanted(text.charCodeAt(from + count))) count += 1;
  return count;
}

/** What was read at one place: where reading goes on, and the character an escape there spells. */
interface Reading {
  next: number;
  spelled?: string;
}

/** An escape's digits as the character they name; digits past the last code point name none, and stay as written. */
function spelling(digits: string, radix: 10 | 16, next: number): Reading {
  const code = Number.parseInt(digits, radix);
  return code <= LAST_CODE_POINT ? { next, spelled: String.fromCodePoint(code) } : { next };
}

/**
 * The escape that begins at `at`, where `first` — a `\`, a `%` or an `&` — stands. The spellings
 * an echo can hide a character behind: `\uXXXX` behind any number of backslashes, `%HH`, and
 * `&#NN;` / `&#xHH;` with seven decimal or six hex digits at most and the `;` optional.
 */
function readEscape(text: string, at: number, first: number): Reading {
  if (first === BACKSLASH) {
    // The whole run of backslashes is read HERE, once: it is the front of one `\u` escape or it
    // is plain text, and reading goes on after it either way — never again from inside it.
    let runEnd = at + 1;
    while (text.charCodeAt(runEnd) === BACKSLASH) runEnd += 1;
    const escape = text.charCodeAt(runEnd) === LOWER_U && countAhead(text, runEnd + 1, 4, isHexDigit) === 4;
    return escape ? spelling(text.slice(runEnd + 1, runEnd + 5), 16, runEnd + 5) : { next: runEnd };
  }
  if (first === PERCENT) {
    return countAhead(text, at + 1, 2, isHexDigit) === 2 ? spelling(text.slice(at + 1, at + 3), 16, at + 3) : { next: at + 1 };
  }
  if (text.charCodeAt(at + 1) !== HASH) return { next: at + 1 };
  const hex = text.charCodeAt(at + 2) === LOWER_X;
  const from = at + (hex ? 3 : 2);
  const digits = hex ? countAhead(text, from, 6, isHexDigit) : countAhead(text, from, 7, isDigit);
  if (digits === 0) return { next: at + 1 };
  const end = from + digits;
  return spelling(text.slice(from, end), hex ? 16 : 10, text.charCodeAt(end) === SEMICOLON ? end + 1 : end);
}

/**
 * One layer of escapes spelled out, in ONE pass from left to right. Reading never goes back
 * further than the few characters an escape is long, and a run of backslashes is read once
 * however long it is — so the work is linear in the text, for every text. The pattern this
 * replaced (`\\+u…`) re-read such a run from each of its backslashes: quadratic, 17 s of blocked
 * event loop on 200 000 of them (verify slice 2, second pass, finding 2). Held to that by a
 * COUNT of the characters read, and checked against the old pattern, in the adapter test —
 * which is all it is exported for; it is not part of the package's surface (`index.ts`).
 */
export function spellOutEscapes(text: string): string {
  let out = '';
  let copied = 0; // `out` holds everything before this index
  let at = 0;
  while (at < text.length) {
    const code = text.charCodeAt(at);
    if (code !== BACKSLASH && code !== PERCENT && code !== AMPERSAND) {
      at += 1;
      continue;
    }
    const { next, spelled } = readEscape(text, at, code);
    if (spelled !== undefined) {
      out += text.slice(copied, at) + spelled;
      copied = next;
    }
    at = next;
  }
  return copied === 0 ? text : out + text.slice(copied);
}

/**
 * The text as written, then with its escapes spelled out, round after round. For DETECTION
 * only (scrub on both sides of a step that decodes — lesson 2026-08-20): nothing built here is
 * ever forwarded, so a wrong decoding can only withhold a message, never write one.
 */
function spelledOutViews(text: string): string[] {
  const views = [text];
  let last = text;
  for (let round = 0; round < SPELL_OUT_ROUNDS; round += 1) {
    const next = spellOutEscapes(last);
    if (next === last) break;
    views.push(next);
    last = next;
  }
  return views;
}

/** What a route holds once it has given its key: the scrub its provider text goes through, and the question behind it. */
export interface KeyScrub {
  /**
   * What may be forwarded of `text`: redacted, THEN capped (`redactThenCap`) — and `''` when
   * part of the key is still in it. `alsoRead` is for a text that a reader may DECODE (a raw
   * JSON body): it is handed the text with the whole key already replaced and answers that
   * text as its decoder would read it. What it answers is searched for the key and never
   * forwarded.
   */
  scrub(text: string, alsoRead?: (text: string) => string): string;
  /** Whether `text` holds the key — whole, or any run of `KEY_FRAGMENT_MIN` of its characters — as written or behind escapes. */
  echoes(text: string): boolean;
}

/**
 * The ONE path every provider-originated string takes before it can reach a failure result
 * (plan §3, AC6) — an HTTP error body, the in-stream `error` event and a thrown fetch's text.
 * In order, and all of it BEFORE the cap (`redactThenCap`, the one home of redact-then-cap —
 * its JWT backstop included):
 * 1. the whole key — as sent and trimmed — is replaced in place;
 * 2. if any run of `KEY_FRAGMENT_MIN` of the key's characters is still there, as written or
 *    behind escapes, NOTHING is forwarded: that is a partial, masked or re-encoded echo, and
 *    how much more of the key the rest of the text holds cannot be known (a mask's last four
 *    characters match nothing);
 * 3. a key-shaped token the adapter never saw (`shape`) is replaced.
 *
 * These three read the WHOLE text — never a capped one — and each is linear in it: an exact
 * search for the key and for each of its fragments, one pass per round of spelling out (four
 * rounds at most, and a round never lengthens the text), and the key shape, which its route
 * must keep linear (one open-ended repeat, last in the pattern). The JWT backstop that follows
 * is walked only as far as the cap keeps, to the same answer (`redactThenCap`). Nothing here
 * repeats without bound before a character it then requires — the shape that let the first
 * version of this be made to hang.
 *
 * An empty key is no key: nothing is replaced for it and nothing is an echo of it; the shape
 * and the JWT backstop still run.
 */
export function keyScrubber(apiKey: string, shape: RegExp): KeyScrub {
  const key = apiKey.trim();
  const secrets = [...new Set([apiKey, key])].filter((secret) => secret !== '');
  const fragments = new Set<string>();
  for (let at = 0; at + KEY_FRAGMENT_MIN <= key.length; at += 1) fragments.add(key.slice(at, at + KEY_FRAGMENT_MIN));
  const holdsPartOfKey = (text: string): boolean => {
    for (const fragment of fragments) if (text.includes(fragment)) return true;
    return false;
  };
  const holdsWholeKey = (text: string): boolean => secrets.some((secret) => text.includes(secret));
  const echoes = (text: string): boolean => holdsWholeKey(text) || spelledOutViews(text).some(holdsPartOfKey);
  const redact = (text: string, alsoRead?: (text: string) => string): string => {
    const whole = secrets.reduce((acc, secret) => acc.split(secret).join('***'), text);
    if (spelledOutViews(whole).some(holdsPartOfKey)) return '';
    if (alsoRead !== undefined && echoes(alsoRead(whole))) return '';
    return whole.replace(shape, '***');
  };
  return {
    scrub: (text, alsoRead) => redactThenCap(text, (raw) => redact(raw, alsoRead)),
    echoes,
  };
}

/** A pattern that matches nothing — for a caller with a key and no shape to add. */
const NO_SHAPE = /(?!)/g;

/**
 * `KeyScrub.echoes` for a caller that holds a key and a text and forwards nothing itself: the
 * seam that answers an app (`apps/playground` — `agent/transport.ts`) asks it of a failure's
 * message with the key it handed the adapter, so that a route which forgot its own scrub still
 * cannot return that key through it. One rule, one home: the fragment length is this file's.
 */
export function echoesKey(text: string, apiKey: string): boolean {
  return keyScrubber(apiKey, NO_SHAPE).echoes(text);
}
