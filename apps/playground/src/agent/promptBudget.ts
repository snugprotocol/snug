// promptBudget.ts — budget or refuse (TASK-20260905-binding-a-artifacts AC3).
//
// A host brain may carry an INPUT CAP (`PlatformBrain.maxPromptBytes` — for the artifact
// runtime's `sample`, the number its `limits()` reports: 262,144 UTF-8 bytes, inclusive, under
// contract 0.2.67, measured to the byte 2026-10-03; 65,536 under 0.2.41, T4 S11, still the
// kit's fallback when `limits()` cannot be read)
// and the RULER that counts what its adapter actually sends (`promptBytes`, the kit's own
// shaper — lesson 2026-08-05: a bound re-derived upstream of the sent string is a second
// bound, and the cap flips accept/refuse on one byte).
//
// The ladder: history dropped oldest-first, one message at a time; then — where the caller
// supplies them — the RUNGS below "as given" (TASK-20261221-proven-updates AC20: the app's map in
// text in place of its code, then the map with docs and schema shed), each with its own history
// walk; then a NAMED refusal. The app's html is never cut — S11 arm F showed a context cut mid-file plus "write the
// ENTIRE file" returns a plausible full-length app whose tail the model invented, landing
// as the next version. Docs and schema are read, not rewritten, so they truncate with the
// marker upstream (HOST_CONTEXT_CAPS in `buildAppTurnContext`); the html cap there is
// unbounded, and this module is where "does it fit?" is decided.

import type { AdapterMessage } from '@snugprotocol/adapters';

import type { CONTEXT_CAPS } from './appContext.js';
import { WEBLLM_CONTEXT_WINDOW_TOKENS } from './webllm/model.js';

/**
 * The refusal code. ONE string, homed here: the kit's `brains/errors.ts` imports it for the
 * runtime's own `prompt_too_large`, so the pre-flight refusal and the platform's answer to
 * an over-cap call are the same code to every reader.
 */
export const PROMPT_TOO_LARGE_CODE = 'HOST_BRAIN_PROMPT_TOO_LARGE';

/**
 * The ceiling for the tool-free BUILDER SYSTEM TEXT under the host cap (TASK-20260906
 * AC3): the inline assembly (`knowledge: 'inline'` — the 35 layer + the five-file core,
 * ~41.3 KB measured 2026-09-06) plus the fenced-HTML suffix must measure ≤ this on the
 * kit's own ruler, leaving ≥ 20,480 B (20 KiB) of the 65,536 for the request, the app
 * context and history. A layer growing past it fails the host test that pins it
 * (`brains.test.ts`) instead of surfacing as a silently refused build turn on the artifact.
 * ONE home: the test imports it; adding a file to `INLINE_KNOWLEDGE_CORE_FILES` must clear it.
 */
export const HOST_BUILDER_SYSTEM_MAX_BYTES = 45_056;

/**
 * The stated minimum the ceiling leaves under the 65,536-byte cap for the request, the
 * app context and history (20 KiB). Pinned beside the ceiling so the two numbers that give
 * it meaning have one home: the host kit's test asserts `cap − ceiling ≥ this`, and
 * `knowledgeDeliveryFor` refuses to send the inline core to a brain whose declared cap is
 * below `ceiling + this`.
 */
export const HOST_BUILDER_RESERVED_MIN_BYTES = 20_480;

/**
 * The context caps under a 64 KiB host: html unbounded (whole or refused), the rest shrunk
 * so the app still fits beside the builder layers and the message.
 *
 * The arithmetic since TASK-20260906 (the tool-free builder carries the KB core inline), at
 * the CEILING rather than today's bytes: 65,536 − 45,056 = 20,480 for everything else; with
 * schema and docs at their caps (10,000) and history shed by the ladder below (it drops
 * oldest-first before anything is refused, so its cap is soft) that leaves ≈ 10 KB for the
 * app's html + the message; with an empty context block, ≈ 20 KB. Schema and docs truncate
 * upstream with a marker. A host-side EDIT of an app above those sizes no longer ends there:
 * `fitHostTurn` tries the text workspace's rungs next — the app's map and read requests in
 * place of its code (ADR-0082 §8, which closed the consequence ADR-0066 recorded: a
 * starter-sized app can be edited under the host brain) — and refuses BY NAME only when the
 * map and one part of the code cannot fit either. Shrinking these caps buys a few KB of
 * html; the values are unchanged.
 */
export const HOST_CONTEXT_CAPS: Record<keyof typeof CONTEXT_CAPS, number> = {
  html: Number.POSITIVE_INFINITY,
  schema: 4_000,
  docs: 6_000,
  history: 4_000,
};

export interface HostTurnInput {
  /** The full system text as it will be sent (base layers + the app-context suffix). */
  system: string;
  history: readonly AdapterMessage[];
  message: string;
  /**
   * The rungs below "as given" (AC20), tried in order — each only once the one before cannot fit
   * with every history message dropped. Absent → the ladder is history, then the refusal.
   */
  rungs?: readonly HostTurnRung[];
}

/**
 * Another way to show the same turn — the app's map in place of its code. `system` is handed
 * `left`: what the seat has left, in the seat's own unit, once a system text of the rung's making
 * rides with the messages being tried (negative: over). It answers a system text for which `left`
 * is not negative, or `undefined` when the turn cannot be shown this way in that room. `message`
 * replaces the turn's last message on this rung (a note written for this view).
 */
export interface HostTurnRung {
  system: (left: (system: string) => number) => string | undefined;
  message?: string;
}

/**
 * A brain's SEAT: the most one prompt may measure, and the ruler that measures it. The names are
 * the host kit's, where both come from the platform (`limits().maxPromptBytes`, the kit's own
 * shaper). The in-browser model sits on the same seat with another unit (`webllmSeat`): its
 * context window, in tokens.
 */
export interface HostBudget {
  maxPromptBytes: number;
  promptBytes: (system: string, messages: AdapterMessage[]) => number;
  /** What the two numbers count. Absent → bytes (a host brain). */
  unit?: 'bytes' | 'tokens';
}

export type FittedTurn =
  /** `system` is the text to send and `rung` which way of showing the turn it is: 0 is "as given". */
  | { ok: true; system: string; rung: number; messages: AdapterMessage[]; bytes: number; droppedHistory: number }
  | { ok: false; bytes: number; maxPromptBytes: number };

const format = (n: number): string => n.toLocaleString('en-US');

export function fitHostTurn(input: HostTurnInput, budget: HostBudget): FittedTurn {
  const asGiven: HostTurnRung = { system: (left) => (left(input.system) >= 0 ? input.system : undefined) };
  const rungs = [asGiven, ...(input.rungs ?? [])];
  for (let rung = 0; rung < rungs.length; rung++) {
    const message = rungs[rung]!.message ?? input.message;
    let history = [...input.history];
    let dropped = 0;
    for (;;) {
      const messages: AdapterMessage[] = [...history, { role: 'user', content: message }];
      const system = rungs[rung]!.system((candidate) => budget.maxPromptBytes - budget.promptBytes(candidate, messages));
      if (system !== undefined) {
        const bytes = budget.promptBytes(system, messages);
        // The ruler has the last word: a rung that answered a text which does not fit is no answer.
        if (bytes <= budget.maxPromptBytes) return { ok: true, system, rung, messages, bytes, droppedHistory: dropped };
      }
      if (history.length === 0) break;
      history = history.slice(1);
      dropped += 1;
    }
  }
  // The size named is the turn's as it was GIVEN, with no history: what the person asked to send.
  return { ok: false, bytes: budget.promptBytes(input.system, [{ role: 'user', content: input.message }]), maxPromptBytes: budget.maxPromptBytes };
}

/**
 * The in-browser model's seat numbers, each with its reason (AC19: no number without one).
 */
export const WEBLLM_SEAT = {
  /**
   * Characters per token when nothing has counted them — the budget table's own estimate
   * (`BUDGET_TABLE.charsPerToken`): low for prose, about right for code, so a request the seat
   * admits is not one the engine then refuses.
   */
  charsPerToken: 3,
  /**
   * The share of the window kept for the reply. The window holds the prompt AND the reply; a
   * tool-free reply is a read request or a few edit blocks, which a quarter of the pinned model's
   * 4,096 tokens holds. Half — the tooled budget's reserve — would leave no room for an app's map
   * at all beside the builder's own instructions.
   */
  replyReservePct: 25,
} as const;

/**
 * The in-browser model's seat (AC20; addendum review, *S12*): it has no byte cap, so its budget
 * is its context window — what a request may fill of it, counted in estimated tokens over the
 * system text and every message, exactly what the engine is sent.
 */
export function webllmSeat(windowTokens: number = WEBLLM_CONTEXT_WINDOW_TOKENS): HostBudget {
  return {
    unit: 'tokens',
    maxPromptBytes: Math.floor((windowTokens * (100 - WEBLLM_SEAT.replyReservePct)) / 100),
    promptBytes: (system, messages) => {
      let chars = system.length;
      for (const message of messages) chars += message.content.length;
      return Math.ceil(chars / WEBLLM_SEAT.charsPerToken);
    },
  };
}

/**
 * The refusal copy: the numbers, and the one thing the user can do about it. `bytes` is the
 * WHOLE turn — since TASK-20260906 the builder's own instructions are ~42 KB of it on a
 * tool-free host, so the copy names the parts rather than calling the total "this app".
 */
export function promptTooLargeMessage(bytes: number, maxPromptBytes: number, unit: HostBudget['unit'] = 'bytes'): string {
  if (unit === 'tokens') {
    return `this turn comes to about ${format(bytes)} tokens (the app, its context and the builder's own instructions together); the in-browser model can be sent up to ${format(maxPromptBytes)} per turn — ask for something smaller, or use another brain for this app`;
  }
  return `this turn comes to ${format(bytes)} bytes (the app, its context and the builder's own instructions together); this host accepts up to ${format(maxPromptBytes)} per turn — export your file and edit the app in the Snug playground, or ask for a smaller app`;
}

/**
 * The refusal copy of AC20's last rung: an app that cannot be sent whole, and a seat with no room
 * for even its map and one part of its code. Nothing was asked of the model.
 */
export function appTooLargeForSeatMessage(htmlChars: number, seat: Pick<HostBudget, 'maxPromptBytes' | 'unit'>): string {
  const [holds, advice] =
    seat.unit === 'tokens'
      ? [`the in-browser model can be sent about ${format(seat.maxPromptBytes)} tokens per turn`, 'use another brain for this app']
      : [`this host accepts up to ${format(seat.maxPromptBytes)} bytes per turn`, 'export your file and edit the app in the Snug playground'];
  return `this app’s code is ${format(htmlChars)} characters, and it is never sent cut; ${holds}, which has no room for the app’s outline and one part of its code beside the builder’s own instructions — so nothing was asked of the model and the app is unchanged. To change it, ${advice}`;
}
