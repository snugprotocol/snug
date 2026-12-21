// requestAppChangeTool — TASK-20261221-proven-updates (AC9, the router half).
//
// A NON-FEATURE lane (data, provider, answer) holds no tool that writes code — the lane design's
// second lock. When the user there is asking to change the APP, `request_app_change` is how the
// turn says so: the hook's handler hands the request to the feature lane (slice 6 wires that).
// Until a handler is passed, the tool answers truthfully that nothing was handed over and the app
// was not changed — it never claims a change, and it never touches the app itself.

import { getToolPrompt } from '@snugprotocol/knowledge';
import { describe, expect, it, vi } from 'vitest';

import type { LaneToolDeps } from '../agent/laneTools.js';
import { laneToolsFor } from '../agent/laneTools.js';
import {
  buildRequestAppChangeTool,
  REQUEST_APP_CHANGE_MAX_CHARS,
  REQUEST_APP_CHANGE_TOOL_NAME,
} from '../agent/requestAppChangeTool.js';
import { SCHEDULE_PROPOSE_TOOL_NAME } from '../agent/tools.js';
import { installTestUserDb } from './userdbTestHelper.js';

const CLAIMS_A_CHANGE = /\b(was|has been|is now) (changed|updated)\b(?! by this call)/i;

describe('the tool definition', () => {
  it('is named request_app_change, described by the knowledge store, and takes ONE required `change`', () => {
    const tool = buildRequestAppChangeTool({});
    expect(tool.def.name).toBe(REQUEST_APP_CHANGE_TOOL_NAME);
    expect(REQUEST_APP_CHANGE_TOOL_NAME).toBe('request_app_change');
    expect(tool.def.description).toBe(getToolPrompt('request-app-change'));
    expect(tool.def.inputSchema).toMatchObject({ type: 'object', properties: { change: { type: 'string' } }, required: ['change'] });
  });
});

describe('calling it with no hand-over wired (today, until slice 6)', () => {
  it('answers that nothing was handed over and the app was NOT changed — truthful, never a claimed change', async () => {
    const answer = await buildRequestAppChangeTool({}).run({ change: 'add a chart of spending by month' });
    expect(answer).toMatch(/not handed over/i);
    expect(answer).toMatch(/app was not changed/i);
    expect(answer).not.toMatch(CLAIMS_A_CHANGE);
    expect(answer).not.toMatch(/^Error/);
  });

  it('refuses a missing, empty or oversize `change` by name, before anything else', async () => {
    const tool = buildRequestAppChangeTool({});
    for (const input of [{}, { change: '' }, { change: '   ' }, { change: 7 }, { change: 'x'.repeat(REQUEST_APP_CHANGE_MAX_CHARS + 1) }]) {
      await expect(Promise.resolve(tool.run(input as Record<string, unknown>))).resolves.toMatch(/^Error: "change"/);
    }
  });
});

describe('calling it with a hand-over wired (the seam slice 6 fills)', () => {
  it('hands the trimmed request to the handler; a taken hand-over says the builder takes it up — and still not that it is done', async () => {
    const onRequest = vi.fn(() => true);
    const answer = await buildRequestAppChangeTool({ onRequest }).run({ change: '  make the total bold  ' });
    expect(onRequest).toHaveBeenCalledWith('make the total bold');
    expect(answer).toMatch(/handed over/i);
    expect(answer).not.toMatch(/not handed over/i);
    expect(answer).not.toMatch(CLAIMS_A_CHANGE);
  });

  it('a refused hand-over says so, and that the app was not changed by this call', async () => {
    const answer = await buildRequestAppChangeTool({ onRequest: () => false }).run({ change: 'make the total bold' });
    expect(answer).toMatch(/not handed over/i);
    expect(answer).toMatch(/not changed/i);
  });

  it('an invalid `change` never reaches the handler', async () => {
    const onRequest = vi.fn(() => true);
    await buildRequestAppChangeTool({ onRequest }).run({ change: '' });
    expect(onRequest).not.toHaveBeenCalled();
  });
});

describe('the lanes that hold it', () => {
  async function deps(contextTarget: string | undefined): Promise<LaneToolDeps> {
    const db = await installTestUserDb();
    return {
      db,
      contextTarget,
      threadId: 'thr-request-app-change',
      signal: new AbortController().signal,
      presentCardTool: { def: { name: 'present_card', description: 'x', inputSchema: { type: 'object' } }, run: () => 'x' },
      onDataProposal: () => true,
      onProviderFailureCode: () => undefined,
      onScheduleProposal: () => true,
      onAccessProposal: () => true,
    };
  }
  const names = (tools: { def: { name: string } }[] | undefined): string[] | undefined => tools?.map((tool) => tool.def.name);

  it('every non-feature lane that answers with tools holds it: data (read and write), provider, answer', async () => {
    const d = await deps('app-1');
    for (const route of [
      { lane: 'data', intent: 'data_read' },
      { lane: 'data', intent: 'data_write' },
      { lane: 'provider', intent: 'provider_read' },
      { lane: 'answer', intent: 'app_question' },
    ] as const) {
      expect(names(await laneToolsFor(route, d)), route.intent).toContain(REQUEST_APP_CHANGE_TOOL_NAME);
    }
  });

  it('the schedule lane keeps its ONE tool (ADR-0074 §4) — never this one', async () => {
    expect(names(await laneToolsFor({ lane: 'schedule', intent: 'schedule' }, await deps('app-1')))).toEqual([SCHEDULE_PROPOSE_TOOL_NAME]);
  });

  it('the feature lane and an unrouted turn keep the builder set (no override) — they need no hand-over', async () => {
    const d = await deps('app-1');
    expect(await laneToolsFor({ lane: 'feature', intent: 'app_change' }, d)).toBeUndefined();
    expect(await laneToolsFor(undefined, d)).toBeUndefined();
  });

  it('a routed lane with no app attached stays tool-free — nothing to change', async () => {
    expect(await laneToolsFor({ lane: 'answer', intent: 'other' }, await deps(undefined))).toEqual([]);
  });

  it('the lane’s tool reaches the hook’s handler when one is passed', async () => {
    const onAppChangeRequest = vi.fn(() => true);
    const tools = await laneToolsFor({ lane: 'answer', intent: 'app_question' }, { ...(await deps('app-1')), onAppChangeRequest });
    const tool = tools?.find((candidate) => candidate.def.name === REQUEST_APP_CHANGE_TOOL_NAME);
    await tool?.run({ change: 'add a dark mode' });
    expect(onAppChangeRequest).toHaveBeenCalledWith('add a dark mode');
  });
});
