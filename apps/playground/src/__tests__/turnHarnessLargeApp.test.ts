// turnHarnessLargeApp.test.ts — TASK-20261221-proven-updates slice 14: the harness on a real-sized
// app. The Plan asks for the handoff line and the per-act pins to be MEASURED on a ~300 KB app
// with the scripted brain before they are fixed; this file is that measurement, kept as a test:
// a scripted model makes K small changes to a 300 KB app the way the workspace prompt teaches —
// search, read by name, edit — on each kind of budget a turn can have. Nothing reports usage, so
// every size is the estimate (three characters a token).
//
// What it pins: the change lands as ONE version whenever the act's allowance covers it; when it
// does not, the turn stops early with what it made (AC22); no request is ever estimated over the
// model's window; and the pins hold. Run with MEASURE=1 to print the numbers the journal records.

import type { AdapterRequest, MockScriptEntry } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME } from '@snugprotocol/knowledge';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildAppTurnContext } from '../agent/appContext.js';
import { createAppTargetSink } from '../agent/artifactSink.js';
import { createDirectBuilder, type BuildResult } from '../agent/builder.js';
import { contextBudgetFor, estimateTokens, type TurnLimits } from '../agent/contextBudget.js';
import { applyEdits } from '../agent/edits.js';
import { ACT_PINS, createActAllowance, requestChars, type ActAllowance } from '../agent/turnHarness.js';
import { APP_READ_TOOL_NAME, APP_SEARCH_TOOL_NAME } from '../agent/workspaceTools.js';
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

/** One component of about 1.2 KB, the size and shape of a real one. */
const widget = (i: number): string => `function Widget${i}({ items, onPick, onClear }) {
  const [open, setOpen] = React.useState(false);
  const [filter, setFilter] = React.useState('');
  const shown = items.filter((item) => item.label.toLowerCase().includes(filter.toLowerCase()));
  const total = shown.reduce((sum, item) => sum + item.amount * ${i + 1}, 0);
  React.useEffect(() => {
    if (shown.length === 0 && open) setOpen(false);
  }, [shown.length, open]);
  return (
    <section className="widget widget-${i}" data-open={open}>
      <header className="widget-head">
        <h2>Widget ${i} title</h2>
        <button type="button" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} the ${i} list</button>
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter list ${i}" />
      </header>
      {open ? (
        <ul className="widget-list">
          {shown.map((item) => (
            <li key={item.id} onClick={() => onPick(item, ${i})}>
              <span className="label">{item.label}</span>
              <span className="amount">{(item.amount * ${i + 1}).toFixed(2)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <footer className="widget-foot">
        <span>Total for ${i}: {total.toFixed(2)}</span>
        <button type="button" onClick={() => onClear(${i})}>Clear ${i}</button>
      </footer>
    </section>
  );
}
`;

const WIDGETS = 212;
const LARGE = `<!DOCTYPE html>
<html>
<head>
<title>Ledger</title>
<style>
${Array.from({ length: 120 }, (_, i) => `.widget-${i} { border: 1px solid #${(i * 7919).toString(16).padStart(6, '0').slice(0, 6)}; padding: ${i % 9}px; margin: ${i % 5}px; }`).join('\n')}
</style>
</head>
<body>
<div id="root"></div>
<script type="text/babel">
${Array.from({ length: WIDGETS }, (_, i) => widget(i)).join('\n')}
function App() {
  const [items] = React.useState([]);
  return <main>{[${Array.from({ length: WIDGETS }, (_, i) => `Widget${i}`).join(', ')}].map((W, i) => <W key={i} items={items} onPick={() => {}} onClear={() => {}} />)}</main>;
}
ReactDOM.createRoot(document.getElementById('root')).render(<App />);
</script>
</body>
</html>`;

/** The scripted model: for each of `changes` widgets — search for it, read it by name, edit its heading. Then one closing sentence. */
function changeScript(changes: number): MockScriptEntry[] {
  const script: MockScriptEntry[] = [];
  for (let k = 0; k < changes; k++) {
    const i = (k * 17) % WIDGETS; // spread through the file
    script.push({ text: k === 0 ? `Plan: rename the heading of ${changes} widgets, one at a time.` : '', toolCalls: [{ name: APP_SEARCH_TOOL_NAME, input: { pattern: `Widget ${i} title` } }] });
    script.push({ text: '', toolCalls: [{ name: APP_READ_TOOL_NAME, input: { name: `Widget${i}` } }] });
    script.push({ text: '', toolCalls: [{ name: ARTIFACT_EDIT_TOOL_NAME, input: { edits: [{ oldString: `<h2>Widget ${i} title</h2>`, newString: `<h2>Widget ${i} heading</h2>` }] } }] });
  }
  script.push({ text: `Renamed ${changes} headings.` });
  return script;
}

/**
 * The model after a handoff does not replay a script: it reads its note. This scripted one does
 * the same — it looks at how many edits the ledger lists and carries on with the next widget.
 */
function resumingScript(changes: number): MockScriptEntry[] {
  const steps = changeScript(changes);
  let next = 0;
  const entry: MockScriptEntry = (request) => {
    const last = request.messages[request.messages.length - 1]!;
    const fresh = request.messages.length === 1 && String(last.content).includes('## Continuing a change in a fresh context');
    if (fresh) {
      // Carry on after the last edit the note lists: three steps a change.
      const done = (String(last.content).match(/^\d+\. edit — /gm) ?? []).length;
      const listed = /^\((\d+) earlier entr/m.exec(String(last.content));
      next = (done + (listed !== null ? Number(listed[1]) : 0)) * 3;
    }
    const step = steps[Math.min(next, steps.length - 1)]!;
    next += 1;
    return typeof step === 'function' ? step(request, 0) : step;
  };
  return Array.from({ length: 400 }, () => entry);
}

interface Measured {
  result: BuildResult;
  requests: AdapterRequest[];
  allowance: ActAllowance;
  db: UserDb;
  appId: string;
  ms: number;
}

async function measure(changes: number, limits: TurnLimits | undefined, mode: 'byok' | 'local' = 'byok'): Promise<Measured> {
  const db = await installTestUserDb();
  const app = db.installApp({ displayName: 'Ledger', html: LARGE });
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb: () => Promise.resolve(db), verify: async () => ({ verdict: 'boots', warnings: [] }) });
  h.script = resumingScript(changes);
  h.requests = [];
  const allowance = createActAllowance();
  const builder = createDirectBuilder({
    mode,
    provider: mode === 'local' ? 'mock' : 'anthropic',
    sink,
    getKey: () => Promise.resolve('sk-test'),
    needsConfirm: () => false,
    model: 'measured-model',
    limits: () => limits,
  });
  const gather = (): ReturnType<typeof buildAppTurnContext> => buildAppTurnContext(db, app.appId, 'thr-large');
  const context = await gather();
  const started = performance.now();
  const result = await builder.send(
    { message: 'rename the widget headings', contextBlock: context.contextBlock!, app: context.app!, history: [], allowance, refreshApp: async () => (await gather()).app },
    {},
    new AbortController().signal,
  );
  return { result, requests: h.requests as AdapterRequest[], allowance, db, appId: app.appId, ms: performance.now() - started };
}

const BUDGETS: [string, TurnLimits | undefined, 'byok' | 'local'][] = [
  ['Claude 1M · 128K out', { kind: 'anthropic', model: 'm', limits: { inputTokens: 1_000_000, outputTokens: 128_000, source: 'known' } }, 'byok'],
  ['Claude 200K · 64K out', { kind: 'anthropic', model: 'm', limits: { inputTokens: 200_000, outputTokens: 64_000, source: 'known' } }, 'byok'],
  ['gpt-4o 128K · 16K out', { kind: 'openai', model: 'm', limits: { inputTokens: 128_000, outputTokens: 16_384, source: 'known' } }, 'byok'],
  ['an unlisted keyed model', { kind: 'openai', model: 'm', limits: { outputTokens: 128_000, source: 'default' } }, 'byok'],
  ['a local model declared 32K · 8K out', { kind: 'local', model: 'm', limits: { inputTokens: 32_768, outputTokens: 8_192, source: 'known' } }, 'local'],
  ['the local brain, undeclared', { kind: 'local', model: 'm', limits: { outputTokens: 8_192, source: 'default' } }, 'local'],
];

const isHandoff = (request: AdapterRequest): boolean => request.messages.length === 1 && String(request.messages[0]!.content).includes('## Continuing a change in a fresh context');
const report: string[] = [];

beforeEach(() => {
  h.script = [];
  h.requests = [];
});

describe(`a ${Math.round(LARGE.length / 1024)} KB app changed through its map (slice 14 — the measurement)`, () => {
  it('the fixture is the size the Plan names', () => {
    expect(LARGE.length).toBeGreaterThan(290_000);
    expect(LARGE.length).toBeLessThan(330_000);
  });

  it.each(BUDGETS)('%s: 12 changes land as ONE version, inside the pins, and no request is estimated over the window', async (name, limits, mode) => {
    const { result, requests, allowance, db, appId, ms } = await measure(12, limits, mode);
    const budget = contextBudgetFor(limits);
    const sizes = requests.map((request) => estimateTokens(requestChars(request)));
    const handoffs = requests.filter(isHandoff);
    report.push(
      `${name} | 12 changes | requests ${requests.length} | segments ${allowance.spent.segments} | handoffs ${handoffs.length} | line ${budget.handoffTokens} | largest request ${Math.max(...sizes)} est. tokens | act total ${allowance.spent.promptTokens} est. tokens | largest note ${Math.max(0, ...handoffs.map((r) => String(r.messages[0]!.content).length))} chars | ${Math.round(ms)} ms | ${result.stopReason}`,
    );
    expect(allowance.spent.segments).toBeLessThanOrEqual(ACT_PINS.segments);
    expect(requests.length).toBeLessThanOrEqual(ACT_PINS.roundTrips);
    expect(allowance.spent.promptTokens).toBeLessThan(ACT_PINS.promptTokens);
    // No request is estimated past what the window leaves for a request.
    if (budget.inputTokens !== undefined) expect(Math.max(...sizes)).toBeLessThan(budget.inputTokens);
    expect(result).toMatchObject({ ok: true, stopReason: 'end', outcome: { status: 'changed', version: 2, edits: 12 } });
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    const html = db.getAppHtml(appId)!;
    expect((html.match(/ heading<\/h2>/g) ?? []).length).toBe(12);
    expect(html.length).toBe(LARGE.length + 12 * 2);
  });

  it.each(BUDGETS)('%s: 40 changes are more than one act may make — the turn stops early with what it made, one version, and says how many edits', async (name, limits, mode) => {
    const { result, requests, allowance, db, appId } = await measure(40, limits, mode);
    report.push(`${name} | 40 changes | requests ${requests.length} | segments ${allowance.spent.segments} | handoffs ${requests.filter(isHandoff).length} | act total ${allowance.spent.promptTokens} est. tokens | ${result.stopReason} | edits ${result.outcome?.status === 'changed' ? result.outcome.edits : 0}`);
    expect(allowance.spent.segments).toBeLessThanOrEqual(ACT_PINS.segments);
    expect(requests.length).toBeLessThanOrEqual(ACT_PINS.roundTrips);
    expect(result).toMatchObject({ ok: true, stopReason: 'allowance', outcome: { status: 'changed', version: 2, stoppedEarly: 'allowance' } });
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    const edits = result.outcome?.status === 'changed' ? result.outcome.edits : 0;
    expect(edits).toBeGreaterThanOrEqual(12);
    expect((db.getAppHtml(appId)!.match(/ heading<\/h2>/g) ?? []).length).toBe(edits);
  });

  it('the edit ladder on this file: an exact edit and one that only matches ignoring indentation (carried from slice 2 — measured, not changed)', () => {
    const time = (edits: { oldString: string; newString: string }[]): number => {
      const started = performance.now();
      let html = LARGE;
      for (const edit of edits) {
        const applied = applyEdits(html, [edit]);
        if (!applied.ok) throw new Error('the measured edit did not apply');
        html = applied.html;
      }
      return (performance.now() - started) / edits.length;
    };
    const exact = Array.from({ length: 20 }, (_, k) => ({ oldString: `<h2>Widget ${k * 3} title</h2>`, newString: `<h2>Widget ${k * 3} heading</h2>` }));
    // The same lines with the indentation a model re-typed: only the third rung matches.
    const tolerant = Array.from({ length: 20 }, (_, k) => ({ oldString: `  <header className="widget-head">\n    <h2>Widget ${k * 3} title</h2>`, newString: `      <header className="widget-head">\n        <h2>Widget ${k * 3} heading</h2>` }));
    const exactMs = time(exact);
    const tolerantMs = time(tolerant);
    report.push(`edit ladder on ${LARGE.length} chars | exact ${exactMs.toFixed(2)} ms an edit | indentation rung ${tolerantMs.toFixed(2)} ms an edit`);
    // A whole act of 64 tolerant edits stays far inside what a person notices beside a model call.
    expect(tolerantMs * ACT_PINS.roundTrips).toBeLessThan(5_000);
  });

  it('prints what was measured (MEASURE=1)', () => {
    if (process.env.MEASURE === '1') console.log(`\n${report.join('\n')}\n`);
    expect(report.length).toBeGreaterThan(0);
  });
});
