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
 * A failed reply as an APP may read it (C1): the `deliver` policy over its message — shapes
 * redacted, the whole of it withheld when it still looks like a credential — so the app keeps a
 * readable reason to show (nine of the twelve starters print it) and never a key. The answer is
 * REBUILT from the four fields of the contract: whatever else an adapter put on its failure does
 * not ride along. A `code` is a name, never prose; one that the scrub would change is not a
 * code, and reads as `HOST_ERROR`. `retryable` is the adapter's.
 */
export function failureForApp(failure: Pick<TransportFailure, 'code' | 'message' | 'retryable'>): TransportFailure {
  return {
    ok: false,
    code: scrubOrWithhold(failure.code, 'deliver') === failure.code ? failure.code : ERROR_CODES.HOST_ERROR,
    message: scrubOrWithhold(failure.message, 'deliver') ?? FAILURE_REASON_WITHHELD,
    retryable: failure.retryable,
  };
}

/** Whether a reply counts as one AI call on the run row: everything but a refusal that never left the page. */
export function countsAsAiCall(reply: TransportResult): boolean {
  return reply.ok || reply.code !== ERROR_CODES.CONSENT_REQUIRED;
}
