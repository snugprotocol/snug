// textWorkspaceKit.test.ts — TASK-20261221-proven-updates AC20 (slice 12), in the HOST KIT's
// hosted binding: the page whose brain is the viewer's own agent reached through `sample` —
// no tools, and a byte cap on every prompt (`limits().maxPromptBytes`; 65,536 when it cannot be
// read). Before this slice an app too big for the cap could not be changed there at all. Now the
// seat's ladder has a rung between "whole" and "refused": the app's MAP in text, read requests
// answered with bounded windows of the draft, and framed edit blocks applied to the whole file.
//
// The seat here is made of the KIT'S OWN PARTS: its adapter (`createSampleAdapter`), its ruler
// (`measurePrompt`), its fallback cap, and the builder's real tool-free system text — the builder
// is called directly, the start-up check is a stand-in that passes, and the page is not composed
// (the check on the kit's own graph is `kitRehearsal.test.tsx`; the local runner's brain declares
// no ruler and gets no text workspace — next-steps). The `sample`
// is a fake that FOLLOWS THE PROMPT'S OWN RULES — it reads the token off the Reply frame it was
// sent, the rounds off the sentence that states them, and the code off the `<code_read>` block —
// and it measures every prompt it receives, as the platform would. No key, no network.

import { createMemoryBackend } from '@snugprotocol/db';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { BuildResult, BuilderTurn } from '@playground/agent/builder';
import type { PlatformBrain } from '@playground/platform/platform';

import { DEFAULT_MAX_PROMPT_BYTES, measurePrompt, type ShapedInput } from '../brains/prompt.js';
import { createSampleAdapter, type SampleFn } from '../brains/sample.js';

const FENCE = '```';
const utf8 = (text: string): number => new TextEncoder().encode(text).length;
/** The bytes of a prompt as `sample` receives it — the measure the platform's cap is stated in. */
const bytesOf = (input: ShapedInput): number => (typeof input === 'string' ? utf8(input) : input.reduce((sum, turn) => sum + utf8(turn.content), 0));
const textOf = (input: ShapedInput): string => (typeof input === 'string' ? input : input.map((turn) => turn.content).join('\n\n'));

const PAD_MARK = 'PADMARK';
const NEED = '  const next = value + 3;';
const PUT = '  const next = value + 2;';

function appOf(chars: number): string {
  const head = '<!DOCTYPE html>\n<html>\n<head><title>Ledger</title></head>\n<body>\n<button id="inc">increment</button>\n<script>\n';
  const tail = `// ${PAD_MARK}\n</script>\n</body>\n</html>`;
  const parts: string[] = [];
  let used = head.length + tail.length;
  for (let i = 0; used < chars; i++) {
    const fn = `function step${i}(value) {\n  const next = value + ${i};\n  return next > 0 ? next : 0;\n}\n`;
    parts.push(fn);
    used += fn.length;
  }
  return `${head}${parts.join('')}${tail}`;
}

interface Seen {
  input: ShapedInput;
  bytes: number;
  text: string;
}

/**
 * A `sample` that behaves as the prompt asks. Shown the app whole, it edits it. Shown the map, it
 * asks to read the function it needs while rounds are left, then edits the lines it was shown.
 */
function ruleFollowingSample(cap: number, seen: Seen[]): SampleFn {
  const fn = (async (input: ShapedInput) => {
    const text = textOf(input);
    seen.push({ input, bytes: bytesOf(input), text });
    const frame = text.slice(text.lastIndexOf('## Reply frame'));
    const token = /^END (\S+) \d+$/m.exec(frame)?.[1];
    if (token === undefined) throw new Error('the prompt carries no Reply frame');
    const edit = ['Here is the change.', `<<<<<<< SEARCH ${token}`, NEED, `======= ${token}`, PUT, `>>>>>>> REPLACE ${token}`, `END ${token} 1`].join('\n');
    const workspace = text.includes('<app_map>');
    const shown = /<code_read>\n([\s\S]*)\n<\/code_read>/.exec(text)?.[1] ?? '';
    const rounds = Number(/Rounds left in\s+this turn: (\d+) /.exec(text)?.[1] ?? '0');
    const reply = !workspace || shown.includes(NEED) ? edit : rounds > 0 ? `${FENCE}snug-read\nread step3\n${FENCE}` : 'I could not see that part.';
    return { text: reply, truncated: false, modelTierApplied: 'default' as const };
  }) as unknown as SampleFn;
  fn.limits = () => Promise.resolve({ maxPromptBytes: cap });
  fn.json = async () => ({});
  return fn;
}

interface KitRun {
  result: BuildResult;
  seen: Seen[];
  html: string;
  versions: number[];
  head: string;
}

interface KitOptions {
  cap: number;
  html: string;
  schema?: string;
  docs?: string;
  message?: string;
}

const MESSAGE = 'make step3 add two';

/** One builder turn in the kit's posture: the host brain pinned, tool-free, with the kit's cap and ruler on the seat. */
async function kitTurn(options: KitOptions): Promise<KitRun> {
  vi.resetModules();
  const helper = await import('@playground/__tests__/userdbTestHelper');
  vi.doMock('@playground/run/wasm.js', () => ({ locateWasm: helper.locateWasm }));
  const { hostPlatform } = await import('@playground/__tests__/fixtures/hostPlatform');
  const platform = await import('@playground/platform/platform');
  const seen: Seen[] = [];
  const sample = ruleFollowingSample(options.cap, seen);
  const adapter = createSampleAdapter(sample, { tier: () => 'default', maxPromptBytes: options.cap });
  const brain: PlatformBrain = { kind: 'host', label: 'Claude · this page', adapter, chatAdapter: adapter, streaming: true, tools: false, maxPromptBytes: options.cap, promptBytes: measurePrompt };
  platform.setPlatform(hostPlatform({ brain, userdbBackend: createMemoryBackend() }));
  const db = await helper.installTestUserDb();
  const app = db.installApp({ displayName: 'Ledger', usesDb: true, html: options.html });
  if (options.schema !== undefined) await db.applyAppDdl(app.appId, [options.schema]);
  if (options.docs !== undefined) db.putAppDoc(app.appId, 'notes', { title: 'Notes', content: options.docs });
  const { createAppTargetSink } = await import('@playground/agent/artifactSink');
  const { buildAppTurnContext } = await import('@playground/agent/appContext');
  const { HOST_CONTEXT_CAPS } = await import('@playground/agent/promptBudget');
  const { createDirectBuilder } = await import('@playground/agent/builder');
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify: async () => ({ verdict: 'boots', warnings: [] }) });
  const context = await buildAppTurnContext(db, app.appId, 'thr-kit', HOST_CONTEXT_CAPS, { toolFree: true });
  const turn: BuilderTurn = { message: options.message ?? MESSAGE, contextBlock: context.contextBlock!, app: context.app!, history: [{ role: 'user', content: 'an earlier question' }, { role: 'assistant', content: 'an earlier answer' }] };
  const result = await createDirectBuilder({ mode: 'host', provider: 'mock', sink }).send(turn, {}, new AbortController().signal);
  return { result, seen, html: db.getAppHtml(app.appId) ?? '', versions: db.listAppVersions(app.appId).map((v) => v.version), head: context.app!.head };
}

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@playground/run/wasm.js');
});

describe('the kit’s brain can change an app too large for its cap (AC20)', () => {
  it('under the 65,536-byte fallback a 100 KB app is read through its map and changed: at most four prompts, each inside the cap on the kit’s ruler', async () => {
    const html = appOf(100_000);
    const { result, seen, html: after, versions } = await kitTurn({ cap: DEFAULT_MAX_PROMPT_BYTES, html });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.length).toBeLessThanOrEqual(4);
    for (const prompt of seen) {
      expect(prompt.bytes).toBeLessThanOrEqual(DEFAULT_MAX_PROMPT_BYTES);
      expect(prompt.text).toContain('<app_map>');
      expect(prompt.text).not.toContain(PAD_MARK); // the file is never sent, whole or cut
    }
    expect(seen[0]!.text).toContain(`${FENCE}snug-read`);
    expect(seen[1]!.text).toContain(NEED); // the window it asked for, from the app's own code
    expect(after).toBe(html.replace(NEED, PUT));
    expect(versions).toEqual([2, 1]);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2 } });
  });

  it('whole first: an app that fits the cap beside the builder’s instructions is still sent whole, in one prompt', async () => {
    const html = appOf(8_000);
    const { seen, html: after } = await kitTurn({ cap: DEFAULT_MAX_PROMPT_BYTES, html });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.text).toContain(PAD_MARK);
    expect(seen[0]!.text).not.toContain('<app_map>');
    expect(seen[0]!.bytes).toBeLessThanOrEqual(DEFAULT_MAX_PROMPT_BYTES);
    expect(after).toBe(html.replace(NEED, PUT));
  });

  it('under the cap the platform reports today (262,144) the same 100 KB app rides whole — the rung is taken only when it must be', async () => {
    const html = appOf(100_000);
    const { seen, html: after } = await kitTurn({ cap: 262_144, html });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.text).toContain(PAD_MARK);
    expect(seen[0]!.bytes).toBeLessThanOrEqual(262_144);
    expect(after).toBe(html.replace(NEED, PUT));
  });

  it('under the fallback cap, docs and schema are shed before the turn is refused — the docs first, then the schema, and only when they must go', async () => {
    const cap = DEFAULT_MAX_PROMPT_BYTES;
    const html = appOf(100_000);
    const schema = `CREATE TABLE trades (id INTEGER PRIMARY KEY, ${Array.from({ length: 150 }, (_, i) => `SCHEMAMARK_${i} TEXT`).join(', ')})`;
    const docs = `DOCSMARK ${'the fee column is in cents. '.repeat(180)}`;
    const { shedHead } = await import('@playground/agent/workspaceText');
    // What a text-workspace prompt of this app holds besides its head, its map and the message,
    // measured on one that was sent; and the three heads, as the ladder would send them.
    const probe = await kitTurn({ cap, html });
    const probeMap = /<app_map>\n([\s\S]*?)\n<\/app_map>/.exec(probe.seen[0]!.text)![1]!;
    const base = probe.seen[0]!.bytes - utf8(probeMap) - utf8(probe.head) - utf8(MESSAGE);
    const full = (await kitTurn({ cap, html, schema, docs })).head;
    expect(full).toContain('SCHEMAMARK_0');
    expect(full).toContain('DOCSMARK');
    // Beside a head of `headBytes`: a message that leaves `spare` bytes once one window is set aside.
    const WINDOW = 700;
    const messageFor = (head: string, spare: number): string => `${MESSAGE} ${'x'.repeat(cap - base - utf8(head) - WINDOW - spare - MESSAGE.length - 1)}`;

    // A long request: the full head no longer fits beside the map — the DOCS go, the schema stays.
    const noDocs = await kitTurn({ cap, html, schema, docs, message: messageFor(shedHead(full, 'docs'), 800) });
    expect(noDocs.seen.length).toBeGreaterThanOrEqual(1);
    expect(noDocs.seen[0]!.text).toContain('<app_map>');
    expect(noDocs.seen[0]!.text).not.toContain('DOCSMARK');
    expect(noDocs.seen[0]!.text).toContain('SCHEMAMARK_0');
    for (const prompt of noDocs.seen) expect(prompt.bytes).toBeLessThanOrEqual(cap);
    expect(noDocs.result.ok).toBe(true);

    // Longer still: the schema goes too, and the turn is still made.
    const bare = await kitTurn({ cap, html, schema, docs, message: messageFor(shedHead(full, 'docs-and-schema'), 800) });
    expect(bare.seen.length).toBeGreaterThanOrEqual(1);
    expect(bare.seen[0]!.text).toContain('<app_map>');
    expect(bare.seen[0]!.text).not.toContain('DOCSMARK');
    expect(bare.seen[0]!.text).not.toContain('SCHEMAMARK_0');
    expect(bare.seen[0]!.text).toContain('Name: Ledger');
    for (const prompt of bare.seen) expect(prompt.bytes).toBeLessThanOrEqual(cap);
    expect(bare.result.ok).toBe(true);

    // Past that nothing is left to shed: refused by name, and `sample` is never called.
    const none = await kitTurn({ cap, html, schema, docs, message: messageFor(shedHead(full, 'docs-and-schema'), -200) });
    expect(none.seen).toHaveLength(0);
    expect(none.result).toMatchObject({ ok: false, code: 'APP_HTML_TOO_LARGE', stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(none.html).toBe(html);
  });

  it('a cap too small for the map plus one window is refused by name with ZERO prompts — `sample` is never called', async () => {
    const html = appOf(100_000);
    const { result, seen, html: after, versions } = await kitTurn({ cap: 5_000, html });
    expect(seen).toHaveLength(0);
    expect(result).toMatchObject({ ok: false, code: 'APP_HTML_TOO_LARGE', retryable: false, stopReason: 'not-run', outcome: { status: 'unchanged', reason: 'refused', attempted: false } });
    expect(result.ok === false && result.message).toContain('5,000');
    expect(after).toBe(html);
    expect(versions).toEqual([1]);
  });
});
