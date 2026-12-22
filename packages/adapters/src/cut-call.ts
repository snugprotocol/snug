// cut-call.ts — the ONE rule for "did this tool call arrive whole", and what a limit did to the
// reply that holds it (TASK-20261221-proven-updates S9, AC18). Every adapter that reads a
// provider stream hands its calls to `truncationFor`; none decides for itself, so the three
// wires cannot drift apart again (slice 9's verification found one of them trusting its closing
// event). Browser-safe, and it imports nothing but the tolerant JSON parser.

import { tryParseJsonRecord } from './sse.js';
import type { LimitKind, Truncation } from './types.js';

/** A tool call as a provider's stream delivered it — facts only; the rule is below. */
export interface ReceivedCall {
  id: string;
  name: string;
  /** Its arguments exactly as they arrived: the raw text, never a parsed value. */
  args: string;
  /**
   * The provider said the call was finished: Anthropic's `content_block_stop`, Responses'
   * `function_call_arguments.done`. A wire with no closing event (Chat Completions) cannot say
   * otherwise and passes `true` — there the arguments alone decide.
   */
  closed: boolean;
  /** The reply went on after this call — another call, or text. Read only for EMPTY arguments. */
  followed: boolean;
}

/**
 * THE RULE. A call is whole only when the provider closed it AND its arguments are one whole
 * JSON object. A closing event proves nothing by itself: a reply cut inside a call still closes
 * the call, around arguments that stop mid-string (probed on Anthropic; assumed possible on
 * every wire). So `"x"`, `[]`, `null`, `12` and anything that does not parse are not whole.
 *
 * EMPTY arguments say nothing by themselves: a call to a tool that takes none arrives that way,
 * and so does a call cut before its first character. What follows settles it — a limit cuts
 * where the output STOPS, so a call the provider closed and then went on from was finished, and
 * a call that is the last thing the reply holds is taken as cut.
 *
 * What the rule cannot see, stated plainly: a cut that falls exactly after a closing brace
 * leaves one whole JSON object, and that cannot be told from a call that finished — so it is
 * taken as complete. Nothing shorter can pass: a whole object cannot be continued, and no
 * proper prefix of one is itself an object.
 */
export function isWholeCall(call: ReceivedCall): boolean {
  if (!call.closed) return false;
  if (call.args === '') return call.followed;
  return tryParseJsonRecord(call.args) !== null;
}

/**
 * What a limit that stopped a reply did to its calls, given in the reply's own order — which
 * must be the order the adapter lists them in (`toolCalls`) for every call before the first one
 * that is not whole. That one is the cut call: neither it nor anything after it may run, so
 * `completeCalls` is its position.
 *
 * `undefined` for text alone cut by the output cap — that reply is `stopReason: 'max_tokens'`
 * and nothing more, as it always was. The context window is always reported.
 */
export function truncationFor(kind: LimitKind, calls: readonly ReceivedCall[]): Truncation | undefined {
  if (kind === 'output' && calls.length === 0) return undefined;
  const cutAt = calls.findIndex((call) => !isWholeCall(call));
  const cut = cutAt === -1 ? undefined : calls[cutAt];
  return {
    kind,
    completeCalls: cut === undefined ? calls.length : cutAt,
    ...(cut !== undefined ? { cutCall: { id: cut.id, name: cut.name } } : {}),
  };
}

/**
 * Whether a reply a limit cut is still a tool round to go on from (task file, ruling 12): the
 * OUTPUT cap cut it, it holds calls, and every one of them is whole. Then nothing is missing
 * from the message — it can go back with its results exactly as an uncut one does.
 *
 * Not so when a call was cut (a `tool_use` sent back without its input, or left without a
 * result, is a 400), and not so under the context window (the next request would meet the same
 * wall). `listedCalls` is how many calls the reply lists.
 */
export function isWholeToolRound(truncation: Truncation, listedCalls: number): boolean {
  return truncation.kind === 'output' && truncation.cutCall === undefined && listedCalls > 0 && truncation.completeCalls === listedCalls;
}
