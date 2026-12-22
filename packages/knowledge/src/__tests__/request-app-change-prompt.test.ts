// request-app-change-prompt.test.ts — TASK-20261221-proven-updates (AC9).
//
// `prompts/tools/request-app-change.md` — the description the host registers for the
// `request_app_change` tool on the app chat's non-feature lanes (data, provider, answer) — pinned
// through the ACCESSOR the host reads it with (`getToolPrompt`), never the source file. Pinned by
// meaning (a regex per idea, whitespace flattened): the tool is for a change to the APP, not to
// its data; it is the only way such a change happens from this turn; and the brain never says the
// app was changed unless the tool's answer says so.

import { describe, expect, it } from 'vitest';

import { getToolPrompt, type ToolPromptName } from '../index.js';

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
const NAME: ToolPromptName = 'request-app-change';
const prompt = (): string => flat(getToolPrompt(NAME));

describe('tools/request-app-change.md — a non-feature lane hands a change to the builder (AC9)', () => {
  it('is registered and reachable through getToolPrompt', () => {
    expect(() => getToolPrompt(NAME)).not.toThrow();
    expect(prompt().length).toBeGreaterThan(0);
  });

  it('says it is for a change to the APP itself — a feature, a screen, a fix', () => {
    expect(prompt()).toMatch(/change (to )?the app itself|change the APP itself/i);
    expect(prompt()).toMatch(/feature/i);
  });

  it('says it is NOT for the data — questions about it, or adding, correcting or removing entries', () => {
    expect(prompt()).toMatch(/not[^.]*(question about the data|the app's data|entries)/i);
  });

  it('says this turn cannot edit the app’s code itself', () => {
    expect(prompt()).toMatch(/cannot (edit|change) the app/i);
  });

  it('says to call it at most once per turn', () => {
    expect(prompt()).toMatch(/at most once/i);
  });

  it('NEGATIVE: the brain never says the app was changed unless the answer says it was', () => {
    expect(prompt()).toMatch(/never say the app (was|has been) changed unless/i);
  });

  it('documents its one parameter, `change`, as plain words and never code', () => {
    expect(prompt()).toMatch(/### Parameter: change/);
    expect(prompt()).toMatch(/not code/i);
  });
});
