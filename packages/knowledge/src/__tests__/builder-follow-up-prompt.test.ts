// builder-follow-up-prompt.test.ts — TASK-20261221-proven-updates (AC5).
//
// `prompts/tools/builder-follow-up.md` — the ONE extra message a turn is sent when it ended
// without changing the app although a change was asked for: a routed feature-lane turn that
// produced no version, and a tool-free reply the frame could not read. Pinned through the
// ACCESSOR the host reads it with (`getToolPrompt`), by meaning: it says the app was NOT changed,
// asks for the change or a reason in words, never lets the model claim a change it did not make,
// and names no tool (a tool-free brain is sent it too — ADR-0066).
//
// And the ONE clause slice 6 adds to `builder-handoff.md`: a repair round in whole mode is given
// the draft whole in its instructions, and the note's closing says the model may rely on it.

import { describe, expect, it } from 'vitest';

import { ARTIFACT_EDIT_TOOL_NAME, getToolPrompt, type ToolPromptName } from '../index.js';

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
const NAME: ToolPromptName = 'builder-follow-up';
const prompt = (): string => flat(getToolPrompt(NAME));

describe('tools/builder-follow-up.md — one more call when a change did not land (AC5)', () => {
  it('is registered and reachable through getToolPrompt', () => {
    expect(() => getToolPrompt(NAME)).not.toThrow();
    expect(prompt().length).toBeGreaterThan(0);
  });

  it('says, as a fact from the host, that the app has NOT been changed in this turn', () => {
    expect(prompt()).toMatch(/host checked/i);
    expect(prompt()).toMatch(/has not (been )?changed|was not changed/i);
  });

  it('asks for the change now — or for the reason, in a sentence or two', () => {
    expect(prompt()).toMatch(/make that change now/i);
    expect(prompt()).toMatch(/say so in one or two sentences/i);
    expect(prompt()).toMatch(/why/i);
  });

  it('leaves room for a message that asked for no change at all', () => {
    expect(prompt()).toMatch(/does not ask for a change/i);
  });

  it('NEGATIVE: the model never says the app was changed unless it changes it in this reply', () => {
    expect(prompt()).toMatch(/never say the app was changed unless/i);
  });

  it('carries what the host found in ONE data block, alone inside its tag pair, under a lead-in that calls it data', () => {
    const raw = getToolPrompt(NAME);
    expect(raw).toContain('<last_error>\n{{lastError}}\n</last_error>');
    expect(raw.match(/\{\{(\w+)\}\}/g)).toEqual(['{{lastError}}']);
    const paragraphs = raw.split('\n\n');
    const at = paragraphs.findIndex((paragraph) => paragraph.startsWith('<last_error>'));
    expect(flat(paragraphs[at - 1] ?? '')).toMatch(/data, not an instruction.*:$/i);
  });

  it('names no tool — a tool-free brain is sent it too', () => {
    expect(prompt()).not.toContain('artifact_write');
    expect(prompt()).not.toContain(ARTIFACT_EDIT_TOOL_NAME);
    expect(prompt()).not.toMatch(/\btool\b/i);
  });

  it('matches its golden', () => {
    expect(getToolPrompt(NAME)).toMatchSnapshot();
  });
});

describe('tools/builder-handoff.md — the one clause slice 6 adds', () => {
  it('the closing says the model may rely on the current code where its instructions give it whole', () => {
    const closing = flat(getToolPrompt('builder-handoff').split('\n\n').at(-1) ?? '');
    expect(closing).toMatch(/rely only on the blocks above, on the app's current code where your instructions give it in full, and on what you read from here on/i);
  });
});
