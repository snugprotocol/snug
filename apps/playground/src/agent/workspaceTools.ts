// workspaceTools.ts — RED stub (TASK-20261221-proven-updates S10): the signatures the tests are written to.

import type { AgentTool } from '@snugprotocol/adapters';

import type { AppMap } from './appMap.js';

export const APP_READ_TOOL_NAME = 'app_read';
export const APP_SEARCH_TOOL_NAME = 'app_search';
export const READ_REQUEST_FENCE = 'snug-read';
export const READ_REQUESTS_MAX = 3;
export const WORKSPACE_CAPS = { readChars: 12_000, searchChars: 8_000, searchHits: 20, searchHitsMax: 50, contextLines: 2, contextLinesMax: 5, patternChars: 200, searchLineChars: 400 } as const;

export interface ReadRequest {
  name?: string;
  startLine?: number;
  endLine?: number;
  startChar?: number;
  endChar?: number;
}
export type ReadWindow =
  | { ok: true; text: string; from: number; to: number; startLine: number; endLine: number; totalLines: number; next?: ReadRequest }
  | { ok: false; message: string };

const todo = (): never => {
  throw new Error('not implemented');
};

export function readWindow(_html: string, _request: ReadRequest, _options?: { maxChars?: number; map?: AppMap }): ReadWindow {
  return todo();
}
export function buildWorkspaceTools(_options: { getHtml: () => string | undefined | Promise<string | undefined>; maxResultChars?: number }): AgentTool[] {
  return todo();
}
export function describeEditEffect(_before: string, _after: string): string {
  return todo();
}
export function fillWorkspacePrompt(_name: 'app-workspace' | 'app-workspace-text' | 'builder-handoff', _slots: Record<string, string>): string {
  return todo();
}
