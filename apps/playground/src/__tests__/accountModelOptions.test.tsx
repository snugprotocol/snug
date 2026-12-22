// accountModelOptions.test.tsx — TASK-20261221-claude-key-models, slice 4 (plan §8): the ONE
// `<option>` list of an account's models, provider-neutral — and the ChatGPT plan's list, now a
// wrapper over it, BYTE FOR BYTE what it rendered before (the markup below is the pre-slice
// component's output, pinned as a string, for the client DOM and for server markup).

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ChatgptModelView } from '../state/chatgptPlan.js';
import { ACCOUNT_DEFAULT_CHOICE, AccountModelOptions } from '../ui/AccountModelOptions.js';
import { CHATGPT_DEFAULT_CHOICE, ChatgptModelOptions } from '../ui/ChatgptModelOptions.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MODELS = [
  { id: 'gpt-6', name: 'GPT-6', efforts: ['low', 'high'], defaultEffort: 'low' },
  { id: 'gpt-6-mini', name: 'GPT-6 mini <fast>', efforts: [] },
];

function view(overrides: Partial<ChatgptModelView> = {}): ChatgptModelView {
  return { models: MODELS, defaultId: 'gpt-6', defaultName: 'GPT-6', resolved: MODELS[0], unlisted: undefined, levels: ['low', 'high'], ...overrides } as ChatgptModelView;
}

async function clientMarkup(element: React.ReactElement): Promise<string> {
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () => {
    root.render(<select>{element}</select>);
  });
  const html = container.querySelector('select')!.innerHTML;
  await act(async () => {
    root.unmount();
  });
  return html;
}

const LISTED = '<option value="">default (GPT-6)</option><option value="gpt-6">GPT-6</option><option value="gpt-6-mini">GPT-6 mini &lt;fast&gt;</option>';

describe('ChatgptModelOptions — unchanged, byte for byte', () => {
  it('the inherit option first with the one default label, then the account’s models in order', async () => {
    expect(await clientMarkup(<ChatgptModelOptions view={view()} value={CHATGPT_DEFAULT_CHOICE} />)).toBe(LISTED);
    expect(await clientMarkup(<ChatgptModelOptions view={view()} value="gpt-6-mini" />)).toBe(LISTED);
  });

  it('a chosen id the plan no longer lists is kept, last, as "<id> (not on your plan)"', async () => {
    expect(await clientMarkup(<ChatgptModelOptions view={view()} value="gpt-5-retired" />)).toBe(`${LISTED}<option value="gpt-5-retired">gpt-5-retired (not on your plan)</option>`);
  });

  it('no default known: "default (your plan’s choice)"', async () => {
    expect(await clientMarkup(<ChatgptModelOptions view={view({ models: [], defaultId: undefined, defaultName: undefined, resolved: undefined, levels: [] })} value="" />)).toBe(
      '<option value="">default (your plan’s choice)</option>',
    );
  });

  it('server markup is the pre-slice component’s too (the same text nodes, in the same number)', () => {
    const element = (
      <select>
        <ChatgptModelOptions view={view()} value="gpt-5-retired" />
      </select>
    );
    const expected = `<select>${LISTED}<option value="gpt-5-retired">gpt-5-retired (not on your plan)</option></select>`;
    expect(renderToStaticMarkup(element)).toBe(expected);
    // Hydratable markup separates adjacent text nodes with a comment: two nodes before, two now.
    expect(renderToString(element)).toBe(expected.replace('gpt-5-retired (not on your plan)', 'gpt-5-retired<!-- --> (not on your plan)'));
  });

  it('the inherit value is the shared one', () => {
    expect(CHATGPT_DEFAULT_CHOICE).toBe('');
    expect(ACCOUNT_DEFAULT_CHOICE).toBe(CHATGPT_DEFAULT_CHOICE);
  });
});

describe('AccountModelOptions — the provider-neutral list', () => {
  it('renders the default label, the models by name as TEXT, and the chosen id the list lacks with the caller’s suffix', async () => {
    const models = [
      { id: 'claude-a', name: 'Claude A' },
      { id: 'claude-b', name: '<i>Claude B</i>' },
    ];
    expect(await clientMarkup(<AccountModelOptions models={models} defaultLabel="default (Claude A)" unlistedSuffix="(not on your account)" value="claude-gone" />)).toBe(
      '<option value="">default (Claude A)</option><option value="claude-a">Claude A</option><option value="claude-b">&lt;i&gt;Claude B&lt;/i&gt;</option><option value="claude-gone">claude-gone (not on your account)</option>',
    );
  });

  it('no extra option while inheriting or while the chosen id is listed', async () => {
    const models = [{ id: 'claude-a', name: 'Claude A' }];
    const listed = '<option value="">d</option><option value="claude-a">Claude A</option>';
    expect(await clientMarkup(<AccountModelOptions models={models} defaultLabel="d" unlistedSuffix="(x)" value="" />)).toBe(listed);
    expect(await clientMarkup(<AccountModelOptions models={models} defaultLabel="d" unlistedSuffix="(x)" value="claude-a" />)).toBe(listed);
  });
});
