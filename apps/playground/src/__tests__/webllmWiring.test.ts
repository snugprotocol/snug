// AL-07 AC2/AC3/AC6: the webllm brain WIRED through the real consumers — the
// fenced-HTML extractor, the direct builder's webllm branch, and the app-frame
// transport factory that reads the brain stores. The engine is faked through the
// loader seam; the demo fallback is proven by the demo script ANSWERING (not by a
// flag flip nothing reads — lessons 2026-08-05).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDirectBuilder, type BuilderAgent } from '../agent/builder.js';
import { createAppTransport } from '../agent/transport.js';
import {
  resetWebllmEngineForTests,
  setWebllmEngineLoaderForTests,
  type WebllmChatRequest,
  type WebllmChunk,
  type WebllmEngineLike,
} from '../agent/webllm/engine.js';
import { extractAppHtml, WEBLLM_BUILD_SUFFIX } from '../agent/webllm/appHtml.js';
import { WEBLLM_DEFAULT_MODEL } from '../agent/webllm/model.js';
import type { ArtifactSink, ArtifactWriteResult } from '../agent/artifactSink.js';
import { DEMO_APP_REPLY } from '../agent/demoApp.js';
import { modeStore, providerStore } from '../state/mode.js';
import { webgpuStore, webllmFlagStore } from '../state/webllm.js';
import { installTestUserDb } from './userdbTestHelper.js';

const APP_HTML = '<!doctype html>\n<html><head><title>Tiny Timer</title></head><body>app</body></html>';

/**
 * `reply` is the text, or — for a model that answers in the frame its turn was given — a function of
 * the request. `finish` is the engine's finish reason: `'length'` is a reply its output limit ended.
 */
function scriptedEngine(reply: string | ((request: WebllmChatRequest) => string), finish = 'stop'): { engine: WebllmEngineLike; requests: WebllmChatRequest[] } {
  const requests: WebllmChatRequest[] = [];
  const engine: WebllmEngineLike = {
    chat: {
      completions: {
        create(request) {
          requests.push(request);
          const text = typeof reply === 'function' ? reply(request) : reply;
          async function* generate(): AsyncGenerator<WebllmChunk> {
            yield { model: WEBLLM_DEFAULT_MODEL, choices: [{ delta: { content: text }, finish_reason: null }] };
            yield { model: WEBLLM_DEFAULT_MODEL, choices: [{ delta: {}, finish_reason: finish }] };
          }
          return Promise.resolve(generate());
        },
      },
    },
  };
  return { engine, requests };
}

function recordingSink(): { sink: ArtifactSink; writes: { html: string; title?: string }[] } {
  const writes: { html: string; title?: string }[] = [];
  const sink: ArtifactSink = {
    write(html, title) {
      writes.push({ html, ...(title !== undefined ? { title } : {}) });
      const result: ArtifactWriteResult = { id: 'app-webllm-test', displayName: title ?? 'your app', version: 1 };
      return Promise.resolve(result);
    },
    ensureTargetId: () => Promise.resolve('app-webllm-test'),
  };
  return { sink, writes };
}

async function sendTurn(agent: BuilderAgent, message: string): ReturnType<BuilderAgent['send']> {
  return agent.send(message, {}, new AbortController().signal);
}

beforeEach(async () => {
  resetWebllmEngineForTests();
  webllmFlagStore.set(false);
  webgpuStore.set('unknown');
  modeStore.set('byok');
  providerStore.set('mock');
  await installTestUserDb();
});

afterEach(() => {
  setWebllmEngineLoaderForTests(undefined);
  resetWebllmEngineForTests();
  webllmFlagStore.set(false);
  webgpuStore.set('unknown');
  vi.restoreAllMocks();
});

describe('extractAppHtml (AC6 — the fenced-HTML envelope)', () => {
  it('extracts a complete document from an ```html fence, with its <title>', () => {
    const text = `here is your app:\n\n\`\`\`html\n${APP_HTML}\n\`\`\`\n\nenjoy!`;
    expect(extractAppHtml(text)).toEqual({ html: APP_HTML, title: 'Tiny Timer' });
  });

  it('takes the LAST complete document when the reply contains several fences', () => {
    const first = '<!doctype html><html><head><title>Old</title></head><body>1</body></html>';
    const text = `\`\`\`html\n${first}\n\`\`\`\nrevised:\n\`\`\`html\n${APP_HTML}\n\`\`\``;
    expect(extractAppHtml(text)?.title).toBe('Tiny Timer');
  });

  it('accepts a bare (unfenced) document — small models forget fences', () => {
    const text = `Sure! ${APP_HTML}`;
    expect(extractAppHtml(text)).toEqual({ html: APP_HTML, title: 'Tiny Timer' });
  });

  it('falls back to the default title when the document has none', () => {
    const html = '<!doctype html><html><body>no title</body></html>';
    expect(extractAppHtml(`\`\`\`html\n${html}\n\`\`\``)).toEqual({ html, title: 'your app' });
  });

  it('returns undefined for prose, snippets, and incomplete documents', () => {
    expect(extractAppHtml('just chatting, no app here')).toBeUndefined();
    expect(extractAppHtml('```html\n<button>snippet</button>\n```')).toBeUndefined();
    expect(extractAppHtml('<!doctype html><html><body>never closed')).toBeUndefined();
  });
});

describe('createDirectBuilder in webllm mode (AC6)', () => {
  it('offers NO tools, appends the fenced-HTML instruction, and loads the DEFAULT model even when a model is configured', async () => {
    const { engine, requests } = scriptedEngine('no app this turn.');
    const loader = vi.fn(() => Promise.resolve(engine));
    setWebllmEngineLoaderForTests(loader);
    const { sink } = recordingSink();
    const agent = createDirectBuilder({
      mode: 'webllm',
      provider: 'mock',
      sink,
      // The shared model setting belongs to byok/local wire ids — webllm must ignore it.
      model: 'llama3.2',
      needsConfirm: () => false,
    });
    const result = await sendTurn(agent, 'build me a timer');
    expect(result.ok).toBe(true);
    expect(loader).toHaveBeenCalledWith(WEBLLM_DEFAULT_MODEL, expect.any(Function));
    expect(requests).toHaveLength(1);
    const system = requests[0]?.messages[0];
    expect(system?.role).toBe('system');
    expect(system?.content).toContain(WEBLLM_BUILD_SUFFIX);
    // No tool plumbing anywhere in the request: the engine API would throw on `tools`.
    expect(requests[0]).not.toHaveProperty('tools');
  });

  // TASK-20261221-proven-updates (AC7, slice 6): the app is sent in the turn's Reply frame — the
  // per-turn block of the system text teaches it, with the call's own token — and is read by the
  // frame alone. (A page in a plain ```html fence is no longer installed: it earns one retry, in
  // the frame — pinned in toolFreeOutcome.test.ts.)
  it('a reply containing a complete single-file app, in the turn’s frame, lands in the sink and fires onArtifact', async () => {
    const { engine } = scriptedEngine((request) => {
      const system = String(request.messages[0]?.content ?? '');
      const token = /^END (\S+) \d+$/m.exec(system.slice(system.lastIndexOf('## Reply frame')))?.[1] ?? 'no-frame-given';
      return `writing your app now.\n<<<<<<< DOCUMENT ${token}\n${APP_HTML}\n>>>>>>> DOCUMENT ${token}\nEND ${token} 1\ndone!`;
    });
    setWebllmEngineLoaderForTests(() => Promise.resolve(engine));
    const { sink, writes } = recordingSink();
    const artifacts: { artifactId: string; displayName: string; version?: number }[] = [];
    const agent = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => false });
    const result = await agent.send(
      'build me a timer',
      { onArtifact: (artifact) => artifacts.push(artifact) },
      new AbortController().signal,
    );
    expect(result.ok).toBe(true);
    expect(writes).toEqual([{ html: APP_HTML, title: 'Tiny Timer' }]);
    expect(artifacts).toEqual([{ artifactId: 'app-webllm-test', displayName: 'Tiny Timer', version: 1 }]);
  });

  // TASK-20261221-proven-updates, slice 6 fix 1 (ruling 6): ONLY A NATURAL STOP INSTALLS — and the
  // in-browser model's cut is now reported as one. A reply its output limit ended can read as whole
  // (here it IS a whole framed page: a cut inside the END line's digits leaves this text), so the
  // text cannot be what decides.
  it('a reply the model’s output limit ended is NEVER installed, however whole it reads — and it is named cut off', async () => {
    const framed = (request: WebllmChatRequest): string => {
      const system = String(request.messages[0]?.content ?? '');
      const token = /^END (\S+) \d+$/m.exec(system.slice(system.lastIndexOf('## Reply frame')))?.[1] ?? 'no-frame-given';
      return `<<<<<<< DOCUMENT ${token}\n${APP_HTML}\n>>>>>>> DOCUMENT ${token}\nEND ${token} 1`;
    };
    const { engine, requests } = scriptedEngine(framed, 'length');
    setWebllmEngineLoaderForTests(() => Promise.resolve(engine));
    const { sink, writes } = recordingSink();
    const artifacts: unknown[] = [];
    const agent = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => false });
    const result = await agent.send('build me a timer', { onArtifact: (artifact) => artifacts.push(artifact) }, new AbortController().signal);

    expect(writes).toEqual([]);
    expect(artifacts).toEqual([]);
    expect(requests).toHaveLength(1); // a cut reply earns no second call in this slice
    expect(result).toMatchObject({ ok: true, stopReason: 'max_tokens', outcome: { status: 'unchanged', reason: 'cut-off', attempted: true, retryable: true } });
    if (!result.ok || result.outcome?.status !== 'unchanged') throw new Error('unreachable');
    expect(result.outcome.message).toBe('no app was saved — the reply was cut off by the output limit');

    // The same reply on a natural stop IS the app: the stop reason alone made the difference.
    resetWebllmEngineForTests();
    const natural = scriptedEngine(framed);
    setWebllmEngineLoaderForTests(() => Promise.resolve(natural.engine));
    const second = recordingSink();
    const landed = await createDirectBuilder({ mode: 'webllm', provider: 'mock', sink: second.sink, needsConfirm: () => false }).send('build me a timer', {}, new AbortController().signal);
    expect(second.writes).toEqual([{ html: APP_HTML, title: 'Tiny Timer' }]);
    expect(landed).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 1 } });
  });

  it('a plain chat reply writes NO artifact', async () => {
    const { engine } = scriptedEngine('a timer counts down. want me to build one?');
    setWebllmEngineLoaderForTests(() => Promise.resolve(engine));
    const { sink, writes } = recordingSink();
    const agent = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => false });
    const result = await sendTurn(agent, 'what is a timer?');
    expect(result.ok).toBe(true);
    expect(writes).toHaveLength(0);
  });

  it('F15 confirm-guard still gates webllm turns (a synced file remains executable config)', async () => {
    const loader = vi.fn();
    setWebllmEngineLoaderForTests(loader);
    const { sink } = recordingSink();
    const agent = createDirectBuilder({ mode: 'webllm', provider: 'mock', sink, needsConfirm: () => true });
    const result = await sendTurn(agent, 'build me a timer');
    expect(result).toMatchObject({ ok: false, code: 'CONSENT_REQUIRED' });
    expect(loader).not.toHaveBeenCalled();
  });
});

describe('createAppTransport reads the brain (AC2/AC3 at the factory that decides)', () => {
  it('flag on + WebGPU ⇒ the app-frame turn reaches the webllm engine', async () => {
    webllmFlagStore.set(true);
    webgpuStore.set('yes');
    const { engine, requests } = scriptedEngine('{"message":"from the local model"}');
    setWebllmEngineLoaderForTests(() => Promise.resolve(engine));
    const transport = createAppTransport('byok', 'anthropic');
    const result = await transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });
    expect(result).toMatchObject({ ok: true, text: '{"message":"from the local model"}' });
    expect(requests).toHaveLength(1);
  });

  it('flag on + NO WebGPU ⇒ the demo brain answers and the engine is never loaded (AC3)', async () => {
    webllmFlagStore.set(true);
    webgpuStore.set('no');
    const loader = vi.fn();
    setWebllmEngineLoaderForTests(loader);
    const transport = createAppTransport('byok', 'anthropic');
    const result = await transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });
    expect(result).toEqual({ ok: true, text: DEMO_APP_REPLY, stopReason: 'end' });
    expect(loader).not.toHaveBeenCalled();
  });

  it('flag on overrides SUBSCRIPTION mode too — no server fetch happens', async () => {
    webllmFlagStore.set(true);
    webgpuStore.set('no');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('server must not be reached'));
    const transport = createAppTransport('subscription', 'mock');
    const result = await transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });
    expect(result).toEqual({ ok: true, text: DEMO_APP_REPLY, stopReason: 'end' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the brain is read PER SEND, not at creation: a transport built BEFORE the flag/probe land still routes to webllm (review 2026-08-06 F1)', async () => {
    // Hard-load /run/:id?webllm=1 shape: RunView memoizes the transport immediately;
    // initWebllm()'s async WebGPU probe resolves AFTER. A creation-time brain read
    // froze 'settings' forever — every app turn then hit the configured mode while
    // the banner claimed in-tab thinking.
    const { engine, requests } = scriptedEngine('{"message":"late brain honored"}');
    setWebllmEngineLoaderForTests(() => Promise.resolve(engine));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('server must not be reached'));
    // Stores in their boot state: flag not yet parsed, probe not yet resolved.
    webllmFlagStore.set(false);
    webgpuStore.set('unknown');
    const transport = createAppTransport('subscription', 'mock');
    // Now the boot init lands (flag parsed, probe resolved) — after construction.
    webllmFlagStore.set(true);
    webgpuStore.set('yes');
    const result = await transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });
    expect(result).toMatchObject({ ok: true, text: '{"message":"late brain honored"}' });
    expect(requests).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('flag OFF ⇒ settings decide exactly as before, and the engine loader is never touched (AC1)', async () => {
    webllmFlagStore.set(false);
    webgpuStore.set('yes'); // even with WebGPU present
    const loader = vi.fn();
    setWebllmEngineLoaderForTests(loader);
    const transport = createAppTransport('byok', 'mock');
    const result = await transport.send('[SNUG_APP_REQUEST] {"snug":1}', { signal: new AbortController().signal });
    expect(result).toEqual({ ok: true, text: DEMO_APP_REPLY, stopReason: 'end' });
    expect(loader).not.toHaveBeenCalled();
  });
});
