// smallAppRequestGolden.test.ts — TASK-20261221-proven-updates AC13 (slice 11): "a direct-mode turn
// on an existing app sends today's system text and tool list byte-identical when the html fits the
// model's whole-file share". The golden beside this file was WRITTEN ON THE TREE BEFORE slice 11
// changed a line of the builder (commit of the slice's failing tests), with only modules that
// existed then — so it is the request as it was, not the request as the new code describes it.
// It must never be regenerated to make a builder change pass: a diff here means a small app's
// request moved, which this slice promises it does not.
//
// (When a prompt in the knowledge store or a tool's schema changes on purpose, the golden moves
// with that change — and only with it.)

import type { AdapterRequest, MockScriptEntry } from '@snugprotocol/adapters';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildAppTurnContext } from '../agent/appContext.js';
import { createAppTargetSink } from '../agent/artifactSink.js';
import { createDirectBuilder, type BuilderTurn, type DirectBuilderOptions } from '../agent/builder.js';
import { installTestUserDb } from './userdbTestHelper.js';

const h = vi.hoisted(() => ({ script: [] as unknown[], requests: [] as unknown[] }));

vi.mock('../agent/adapter.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/adapter.js')>();
  const { mockAdapter } = await import('@snugprotocol/adapters');
  return {
    ...actual,
    createTurnAdapter: () => mockAdapter(h.script as MockScriptEntry[], { onRequest: (request) => h.requests.push(request) }),
  };
});

const V1 = `<!DOCTYPE html>
<html>
<head><title>Counter</title></head>
<body>
<button id="inc">increment</button>
<p id="total">0</p>
</body>
</html>`;

async function firstRequest(builderOptions: Partial<DirectBuilderOptions>, existing: boolean): Promise<AdapterRequest> {
  const db = await installTestUserDb();
  const app = existing ? db.installApp({ appId: 'app-golden', displayName: 'Counter', html: V1 }) : undefined;
  const sink = createAppTargetSink({ pinnedAppId: 'app-golden', getDb: () => Promise.resolve(db), verify: async () => ({ verdict: 'boots', warnings: [] }) });
  h.script = [{ text: 'It counts clicks.' }];
  h.requests = [];
  const builder = createDirectBuilder({
    mode: 'byok',
    provider: 'anthropic',
    sink,
    getKey: () => Promise.resolve('sk-test'),
    needsConfirm: () => false,
    model: 'test-model',
    ...builderOptions,
  });
  const context = await buildAppTurnContext(db, app?.appId, 'thr-golden');
  const turn: BuilderTurn = {
    message: 'rename the button',
    ...(context.contextBlock !== undefined ? { contextBlock: context.contextBlock } : {}),
    ...(context.app !== undefined ? { app: context.app } : {}),
    history: [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }],
  };
  await builder.send(turn, {}, new AbortController().signal);
  expect(h.requests).toHaveLength(1);
  return h.requests[0] as AdapterRequest;
}

const sent = (request: AdapterRequest): { system: string; tools: unknown; messages: unknown } => ({ system: request.system, tools: request.tools, messages: request.messages });

beforeEach(() => {
  h.script = [];
  h.requests = [];
});

describe('the request of a small app is the one sent before slice 11', () => {
  it('an existing small app, a keyed provider: system text, tool list and messages', async () => {
    expect(sent(await firstRequest({}, true))).toMatchSnapshot();
  });

  it('a turn that creates the app, a keyed provider', async () => {
    expect(sent(await firstRequest({}, false))).toMatchSnapshot();
  });

  it('a turn that creates the app, the local brain', async () => {
    expect(sent(await firstRequest({ mode: 'local', provider: 'mock' }, false))).toMatchSnapshot();
  });

  it.each([
    ['claude-haiku-4-5', 'anthropic'],
    ['claude-fable-5-2', 'anthropic'],
    ['gpt-4o', 'openai'],
    ['gpt-next', 'openai'],
  ] as const)('an existing small app on %s is the same request as on a model nobody has limits for', async (model, provider) => {
    const baseline = sent(await firstRequest({}, true));
    expect(JSON.stringify(sent(await firstRequest({ model, provider }, true)))).toBe(JSON.stringify(baseline));
  });
});
