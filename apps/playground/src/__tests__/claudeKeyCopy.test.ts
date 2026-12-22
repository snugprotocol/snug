// claudeKeyCopy.test.ts — TASK-20261221-claude-key-models, slice 4 (plan §9): the words the Claude key
// option's pickers add, pinned PER KEY by value — a reworded label reds here, not in a screenshot.
// What this file must never gain: a failure's sentence. Those are the adapter's
// (`ANTHROPIC_ERROR_SENTENCES`) and the page's own (`ANTHROPIC_KEY_UNSENDABLE_SENTENCE`), shown as
// `failure.message` and retyped nowhere — pinned below by a source scan of every surface.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ANTHROPIC_ERROR_SENTENCES } from '@snugprotocol/adapters';
import { describe, expect, it } from 'vitest';

import { ANTHROPIC_KEY_UNSENDABLE_SENTENCE } from '../state/anthropicModels.js';
import { CLAUDE_KEY_COPY, claudeGroupNote, claudeListNote, claudeUnlistedSuffix } from '../ui/claudeKeyCopy.js';

const SRC = path.resolve(__dirname, '..');

describe('the Claude key option’s UI words, one home', () => {
  it('each key says exactly this', () => {
    expect(CLAUDE_KEY_COPY).toEqual({
      unlisted: '(not on your account)',
      notListed: '(not listed)',
      catalogue: 'showing Snug’s standard Claude models — not from your account.',
      stale: 'showing the models your account listed earlier in this session — not refreshed.',
      catalogueGroup: 'not from your account',
      staleGroup: 'listed earlier',
      loading: 'asking Anthropic for your models…',
      retry: 'try again',
      levelDefault: 'model default',
      planCredits:
        'Max, Ultra and Team plans include monthly credits for the Claude Platform. once you link a Claude Console organization to your plan, a key from that organization draws from them.',
    });
  });

  it('the plan-credits line (AC9) is said once, under the Anthropic key field — from the one home, retyped nowhere', () => {
    // Worded from Anthropic's help article 17154008 as re-read on 2026-12-21 (ADR-0083 quotes the
    // sentences it rests on). A reword must go back to the article first, then here.
    const surfaces = ['ui/AccountModelOptions.tsx', 'views/SettingsView.tsx', 'views/BrainChip.tsx', 'run/ModelSelect.tsx', 'run/BuilderModelSelect.tsx'];
    for (const file of surfaces) {
      const source = readFileSync(path.join(SRC, file), 'utf8');
      expect(/monthly (API )?credits/i.test(source), `${file} retypes the plan-credits line`).toBe(false);
    }
    const settings = readFileSync(path.join(SRC, 'views/SettingsView.tsx'), 'utf8');
    expect(settings.split('CLAUDE_KEY_COPY.planCredits')).toHaveLength(2);
    // It promises what the article says and no more: no amount, no model, no word about plan limits.
    expect(CLAUDE_KEY_COPY.planCredits).not.toMatch(/\$|\d|free|unlimited|subscription|limit/i);
  });

  it('the list’s label follows the view: nothing while no fetch failed, "earlier" for a kept list, "not from your account" for the catalogue', () => {
    const failure = { code: 'ANTHROPIC_MODELS_UNAVAILABLE', message: 'x', retryable: true } as const;
    expect(claudeListNote({ failure: undefined, stale: false })).toBeUndefined();
    expect(claudeGroupNote({ failure: undefined, stale: false })).toBeUndefined();
    expect(claudeListNote({ failure, stale: true })).toBe(CLAUDE_KEY_COPY.stale);
    expect(claudeGroupNote({ failure, stale: true })).toBe(CLAUDE_KEY_COPY.staleGroup);
    expect(claudeListNote({ failure, stale: false })).toBe(CLAUDE_KEY_COPY.catalogue);
    expect(claudeGroupNote({ failure, stale: false })).toBe(CLAUDE_KEY_COPY.catalogueGroup);
  });

  it('what follows a chosen id the list lacks: the claim about the account over the account’s own list, "(not listed)" over anything else', () => {
    expect(claudeUnlistedSuffix({ fromAccount: true })).toBe('(not on your account)');
    expect(claudeUnlistedSuffix({ fromAccount: false })).toBe('(not listed)');
  });

  it('no surface says "(not on your account)" on its own — each takes the words from the one rule', () => {
    // In code, not in a comment.
    const code = (file: string): string => readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
    for (const file of ['ui/AccountModelOptions.tsx', 'views/SettingsView.tsx', 'views/BrainChip.tsx', 'run/ModelSelect.tsx', 'run/BuilderModelSelect.tsx']) {
      const source = code(file);
      expect(source.includes('CLAUDE_KEY_COPY.unlisted'), `${file} makes the claim unconditionally`).toBe(false);
      expect(source.includes('not on your account'), `${file} retypes the claim`).toBe(false);
    }
    // The three that render a chosen id the list lacks ask the rule (the builder's select renders `ModelSelect`'s groups).
    for (const file of ['views/SettingsView.tsx', 'views/BrainChip.tsx', 'run/ModelSelect.tsx']) {
      expect(code(file), file).toMatch(/claudeUnlistedSuffix\(/);
    }
  });

  it('no surface retypes a failure sentence or matches on one — each shows `failure.message`', () => {
    const surfaces = ['ui/claudeKeyCopy.ts', 'ui/AccountModelOptions.tsx', 'views/SettingsView.tsx', 'views/BrainChip.tsx', 'run/ModelSelect.tsx', 'run/BuilderModelSelect.tsx'];
    const sentences = [...Object.values(ANTHROPIC_ERROR_SENTENCES), ANTHROPIC_KEY_UNSENDABLE_SENTENCE];
    for (const file of surfaces) {
      const source = readFileSync(path.join(SRC, file), 'utf8');
      for (const sentence of sentences) {
        // The whole sentence, and its opening words (a paraphrase starts the same way).
        expect(source.includes(sentence), `${file} retypes "${sentence}"`).toBe(false);
        expect(source.includes(sentence.slice(0, 24)), `${file} retypes the start of "${sentence}"`).toBe(false);
      }
      // Never a decision made on message text.
      expect(/message\s*(===|!==|\.includes|\.startsWith|\.match|\.test)/.test(source), `${file} matches on a message`).toBe(false);
    }
    // The four that show a failure do it from page state — in code, not in a comment: Settings and the
    // chip render it; the two selects render the one note `byokModelGroup` took from it.
    const code = (file: string): string => readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
    expect(code('views/SettingsView.tsx')).toMatch(/\{view\.failure\.message\}/);
    expect(code('views/BrainChip.tsx')).toMatch(/\{view\.failure\.message\}/);
    expect(code('run/ModelSelect.tsx')).toMatch(/note: failure\?\.message/);
    expect(code('run/ModelSelect.tsx')).toMatch(/byokListNote\(groups\)/);
    expect(code('run/BuilderModelSelect.tsx')).toMatch(/byokListNote\(groups\)/);
  });
});
