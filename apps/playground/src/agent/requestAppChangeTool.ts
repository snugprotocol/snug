// agent/requestAppChangeTool.ts — a non-feature lane's hand-over of a change request to the app
// builder (TASK-20261221-proven-updates AC9, amending ADR-0019 D9).
//
// The data, provider and answer lanes hold NO tool that writes code — the lane design's second
// lock. When the user there is asking to change the APP itself, this tool is how the turn says so:
// it carries the request, in words, to a handler the hook owns, which hands the turn to the feature
// lane (slice 6 wires that). The tool itself changes nothing and holds nothing that could: no sink,
// no database, no app id. With no handler passed it answers that nothing was handed over and the
// app was not changed — true, harmless, and never a claimed change.
//
// `laneTools.ts` imports it lazily, like every other lane tool, so the chat path loads it only
// when a turn is routed to a lane that holds it (and the host kit, whose turns are never routed,
// never loads it).

import type { AgentTool } from '@snugprotocol/adapters';
import { getToolPrompt } from '@snugprotocol/knowledge';

/** Named here like the other lane tools — it has no server twin and no prompt placeholder. */
export const REQUEST_APP_CHANGE_TOOL_NAME = 'request_app_change';

/** A request is a sentence or two in the user's words, never a file — longer is refused by name. */
export const REQUEST_APP_CHANGE_MAX_CHARS = 1000;

/**
 * The hook's hand-over: `true` when the request was taken (the feature lane will act on it),
 * `false` when it was not (one hand-over per user act, or nowhere to hand it).
 */
export type OnAppChangeRequest = (change: string) => boolean;

export interface BuildRequestAppChangeToolOptions {
  /** Absent ⇒ the caller wired nothing to take the request; the tool says so rather than pretend. */
  onRequest?: OnAppChangeRequest;
}

const BAD_CHANGE = `Error: "change" must be what the user wants changed in the app — one or two plain sentences, at most ${REQUEST_APP_CHANGE_MAX_CHARS} characters.`;

/** No hand-over is wired by this caller (the chat hook passes one; a caller that passes none gets this). */
const NOT_WIRED =
  'Not handed over: this chat cannot pass a change to the app builder from here, so the app was not changed. Tell the user that in one sentence, and that they can ask for the change again in a new message that says what to change in the app.';

const TAKEN =
  'Handed over: the app builder takes this change up after your reply. Tell the user in one sentence that you passed it on — do not describe the change as made.';

const REFUSED =
  'Not handed over: a change was already handed over for this message, so the app was not changed by this call. Tell the user the one change that is being made, and that they can ask for the next one after it.';

/** `request_app_change` — carries a change request, in words, to the hook's hand-over. */
export function buildRequestAppChangeTool(options: BuildRequestAppChangeToolOptions): AgentTool {
  return {
    def: {
      name: REQUEST_APP_CHANGE_TOOL_NAME,
      description: getToolPrompt('request-app-change'),
      inputSchema: {
        type: 'object',
        properties: { change: { type: 'string' } },
        required: ['change'],
      },
    },
    run: (input) => {
      const change = typeof input.change === 'string' ? input.change.trim() : '';
      if (change === '' || change.length > REQUEST_APP_CHANGE_MAX_CHARS) return BAD_CHANGE;
      if (options.onRequest === undefined) return NOT_WIRED;
      return options.onRequest(change) ? TAKEN : REFUSED;
    },
  };
}
