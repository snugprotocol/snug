// schedule/scrub.ts — the reply-side C1 wall of a scheduled run, in ONE place
// (TASK-20261009-scheduling-framework; ADR-0074 §6; security F12, F15; Gate-5 PR-B M15).
//
// Three seats used to spell the same two rules by hand — `executors.finalizeOutcome` (what a
// run row stores), `scheduledTransport` (what the hidden frame reads back) and `appThink`
// (what a send charges). They agree here.
//
// SCRUB OR WITHHOLD. `findScheduleCredential` is the walk the run row's strict parse refuses
// on; `scrubCredentialProse` is the shape scrub (`security/credentialShapes.ts`, prose mode).
// Two named policies, because the two seats are pinned to different answers for one text:
//   `store`   — what lands in the file. A text that looks like a credential AS RECEIVED is
//               withheld whole (`undefined`): a stored summary is read later, exported, synced,
//               so the one honest answer is to keep none of it. What survives is shape-scrubbed.
//   `deliver` — what the app reads back from its own brain mid-run. The text is shape-scrubbed
//               FIRST and withheld only when it STILL looks like a credential, so the app keeps
//               a usable answer with the token redacted ("Authorization: Bearer «redacted»").
// Either way nothing credential-shaped reaches a `schedule-result` or a run row: the stored
// policy runs again on whatever the app then reports. What a withheld text is replaced by,
// `WITHHELD_SUMMARY`, lives here too: the executors and the scheduled agent both say it, and
// neither imports the other for it.
//
// A FAILURE IS TEXT TOO (TASK-20261221-proven-updates S20; R-129). A failed think's `message` is
// an adapter's free text — a provider's error body, a thrown fetch's words — and it is what an
// app's frame reads. `failureForApp` is the `deliver` policy for it, and the two seats that
// answer an app (`agent/transport.ts`, `scheduledTransport`) say it from here.
//
// THAT DOOR IS BOUNDED, CLOSED AND TOTAL (S20 fix 1). It reads a fixed part of a failure's reason
// — the finder below is quadratic on a long unbroken run, and a reason is as long as its sender
// likes — and forwards no more than the frame keeps (`FAILURE_MESSAGE_READ_MAX`, where the
// argument for the cut is written out). A `code` is forwarded only when it is one. A field that
// is not what the contract says is not forwarded as it came. And a seat whose own code THREW
// answers with `failureForThrow`: fixed words, built from the think's signal and nothing else.
//
// WHAT A SEND CHARGES. `calls.ai` is 1 whenever the transport was ASKED and answered anything
// but F15's `CONSENT_REQUIRED` — the imported-endpoint confirm refused before any provider was
// touched, so nothing left the page and nothing is counted.

import { ERROR_CODES, findScheduleCredential } from '@snugprotocol/protocol';
import type { TransportResult } from '@snugprotocol/runner';

import { scrubCredentialProse } from '../security/credentialShapes.js';

export type ScrubPolicy = 'store' | 'deliver';

/** What replaces a stored summary, an alert line or a failure message that looked like a credential (`store` withheld it whole). */
export const WITHHELD_SUMMARY = 'a result was withheld because it looked like a credential';

/** The text made safe under `policy`, or `undefined` when it must be withheld whole. An empty string stays empty. */
export function scrubOrWithhold(text: string, policy: ScrubPolicy): string | undefined {
  if (text === '') return text;
  if (policy === 'store' && findScheduleCredential({ text }) !== undefined) return undefined;
  const scrubbed = scrubCredentialProse(text);
  if (findScheduleCredential({ text: scrubbed }) !== undefined) return undefined;
  return scrubbed;
}

/** A failed reply — the half of `TransportResult` an app reads as an error frame. */
export type TransportFailure = Extract<TransportResult, { ok: false }>;

/** What an app reads in place of a failure's reason that still looked like a credential after the scrub. */
export const FAILURE_REASON_WITHHELD = 'the model call failed, and its reason was withheld because it looked like a credential';

/**
 * How much of a failure's reason an app's frame keeps: the runner clamps an error message to
 * this many characters (`packages/runner` `host.ts`, `MAX_ERROR_MESSAGE_CHARS`), so the door
 * forwards no more. `appFailureScrub.test.ts` reads a long reason at the frame to hold the two
 * numbers together.
 */
export const FAILURE_MESSAGE_FORWARD_MAX = 1_000;

/**
 * How much of a failure's reason the door READS — scrubs, searches, compares with a key. Never
 * more, however long the reason is.
 *
 * WHY A BOUND. The finder `scrubOrWithhold` asks (`findScheduleCredential`, `packages/protocol`)
 * is quadratic on a run with no break: 20,000 characters take a quarter of a second, 40,000
 * a second, and a megabyte did not finish in ten minutes (measured, 2026-12-22). It runs on
 * every failure an app is answered with, and a hub's sentence or a host brain's thrown text is
 * as long as its sender likes.
 *
 * WHY THIS NUMBER. At 2,048 characters the finder's worst case is about 3 ms: 2.4 ms for one
 * unbroken run of letters, 3.2 ms for a run of closing punctuation that a letter ends (measured
 * on a loaded machine; the same runs take 0.6 ms at 1,000 characters and 10 ms at 4,096). It is
 * twice what the frame keeps, and it leaves the 1,048 characters the cut needs.
 *
 * WHY THE CUT IS SAFE. A text read in part is cut somewhere, and a key cut short is a key no
 * shape knows ("redact, THEN cap" — `packages/adapters` `errors.ts`). In order:
 *  1. A key that lies wholly inside the part read is seen by the scrub and the finder exactly
 *     as it would be in the whole reason.
 *  2. A key that straddles the limit has its head in the LAST characters read, and only the
 *     first `FAILURE_MESSAGE_FORWARD_MAX` characters are forwarded. The head stays behind when
 *     two things hold. (a) It is no longer than 2,048 − 1,000 = 1,048 characters: six times
 *     the longest prefixed key in use (an OpenAI project key is 164 characters, an Anthropic key
 *     108, GitHub's longest token 93), and a head longer than that is a long token-like run,
 *     which the shape list redacts cut or whole (forty characters with a digit are enough).
 *     (b) What is forwarded stands where it stood in the reason — and a redaction breaks that:
 *     it SHORTENS the text, so forty-six redacted values bring what stood at character 2,028
 *     to character 510 of the result. So a reason that was read in part AND changed by the
 *     scrub is withheld whole; one the scrub left as it was is forwarded from its own first
 *     characters, and the head is a thousand characters further on.
 *  3. Nothing after the part read is forwarded, searched or read at all.
 * The key a seat handed over is asked of the same part (`holdsKnownKey`): six of its characters
 * inside it withhold the reason; fewer are the limit's last five characters, never forwarded.
 */
export const FAILURE_MESSAGE_READ_MAX = 2_048;

/**
 * What a `code` is: one capital, then at most 63 capitals, digits and underscores — every code
 * the protocol, the adapters, the playground, the hub server and the kit answer with (the
 * longest is 28 characters; the adapters' own suite holds a named code to 64). Anything else is
 * free text in a field an app reads, and is not forwarded.
 */
const FAILURE_CODE_RULE = /^[A-Z][A-Z0-9_]{0,63}$/;

/**
 * What an app reads when the seat that answers it failed in its OWN code — a key that could not
 * be read, an adapter that could not be built — or was handed a failure with no reason in it.
 * Fixed: whatever was thrown stays where it was thrown.
 */
export const FAILURE_REASON_HOST_FAULT = 'the host hit an internal error while answering this request';

/** What a think that was aborted is answered with — the adapters' and the runner's own words for it. */
export const FAILURE_REASON_ABORTED = 'request aborted';

/** Whether a text holds a credential its caller knows BY VALUE — the key a seat handed its adapter. */
export type HoldsKnownKey = (text: string) => boolean;

/**
 * A failed reply as an APP may read it (C1): the `deliver` policy over its message — shapes
 * redacted, the whole of it withheld when it still looks like a credential — so the app keeps a
 * readable reason to show (nine of the twelve starters print it) and never a key. The answer is
 * REBUILT from the four fields of the contract, each made what the contract says it is:
 * whatever else an adapter put on its failure does not ride along, and a field of another type
 * is not forwarded as it came (an adapter's object is only TYPED to be a failure).
 *
 * `holdsKnownKey` is the caller's exact-key wall, asked of exactly what this function reads: the
 * part of the reason it scrubs, and the code.
 */
export function failureForApp(failure: Pick<TransportFailure, 'code' | 'message' | 'retryable'>, holdsKnownKey?: HoldsKnownKey): TransportFailure {
  return {
    ok: false,
    code: codeForApp(failure.code, holdsKnownKey),
    message: reasonForApp(failure.message, holdsKnownKey),
    retryable: failure.retryable === true,
  };
}

/**
 * A `code` is a name, never prose: forwarded when it has a code's form, is not the key its seat
 * handed over, and is not something the scrub would change (an access-key id is all capitals
 * and digits). Anything else reads as `HOST_ERROR`. The form is asked first, so nothing longer
 * than a code ever reaches the finder.
 */
function codeForApp(code: unknown, holdsKnownKey: HoldsKnownKey | undefined): string {
  const isCode = typeof code === 'string' && FAILURE_CODE_RULE.test(code) && holdsKnownKey?.(code) !== true && scrubOrWithhold(code, 'deliver') === code;
  return isCode ? code : ERROR_CODES.HOST_ERROR;
}

/** The reason an app may read — see `FAILURE_MESSAGE_READ_MAX` for why each step stands where it does. */
function reasonForApp(message: unknown, holdsKnownKey: HoldsKnownKey | undefined): string {
  if (typeof message !== 'string') return FAILURE_REASON_HOST_FAULT;
  const read = message.slice(0, FAILURE_MESSAGE_READ_MAX);
  if (holdsKnownKey?.(read) === true) return FAILURE_REASON_WITHHELD;
  const scrubbed = scrubOrWithhold(read, 'deliver');
  if (scrubbed === undefined) return FAILURE_REASON_WITHHELD;
  // Read in part and changed: a redaction moved what follows it, and the head of a key the limit cut may now stand inside what is forwarded.
  if (read.length < message.length && scrubbed !== read) return FAILURE_REASON_WITHHELD;
  return scrubbed.slice(0, FAILURE_MESSAGE_FORWARD_MAX);
}

/**
 * What an app is answered when the seat that answers it THREW in its own code. Errors are data
 * on this seam, so a throw is the seat's bug — and what it says may quote what the seat was
 * holding (the key reader's error, the adapter factory's). This takes the think's signal and
 * NOTHING that was thrown: an aborted think is a cancellation, as it is on every path that
 * watches the signal; any other is a host error, retryable — the code and flag the runner gave
 * a thrown transport before. Total: a caller that passed no signal is not aborted.
 */
export function failureForThrow(signal: AbortSignal | undefined): TransportFailure {
  return signal?.aborted === true
    ? { ok: false, code: ERROR_CODES.CANCELLED, message: FAILURE_REASON_ABORTED, retryable: false }
    : { ok: false, code: ERROR_CODES.HOST_ERROR, message: FAILURE_REASON_HOST_FAULT, retryable: true };
}

/** Whether a reply counts as one AI call on the run row: everything but a refusal that never left the page. */
export function countsAsAiCall(reply: TransportResult): boolean {
  return reply.ok || reply.code !== ERROR_CODES.CONSENT_REQUIRED;
}
