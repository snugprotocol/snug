// appMap.ts — RED stub (TASK-20261221-proven-updates S10): the signatures the tests are written to.

export const APP_MAP_LIMITS = { chunkLines: 120, chunkChars: 6_000, maxSections: 64, maxEntriesPerSection: 2_000, maxOpaque: 2_000, nameChars: 60, labelChars: 80 } as const;

export interface AppMapRange {
  startLine: number;
  endLine: number;
  startChar?: number;
  endChar?: number;
  chars: number;
}
export interface AppMapEntry extends AppMapRange {
  name: string;
  kind: 'function' | 'component' | 'class' | 'const' | 'part';
}
export interface AppMapSection extends AppMapRange {
  name: string;
  kind: 'markup' | 'style' | 'script';
  label: string;
  entries: AppMapEntry[];
}
export interface AppMapOpaque extends AppMapRange {
  name: string;
  kind: 'data-uri' | 'base64' | 'json';
  label: string;
}
export interface AppMap {
  lines: number;
  chars: number;
  sections: AppMapSection[];
  opaque: AppMapOpaque[];
}

const todo = (): never => {
  throw new Error('not implemented');
};

export function buildAppMap(_html: string): AppMap {
  return todo();
}
export function renderAppMap(_map: AppMap, _maxChars: number): string {
  return todo();
}
export function findInMap(_map: AppMap, _name: string): (AppMapRange & { name: string }) | undefined {
  return todo();
}
export function mapNames(_map: AppMap): string[] {
  return todo();
}
