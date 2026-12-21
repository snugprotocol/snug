// appContextCaps.test.ts — TASK-20260905-binding-a-artifacts AC3: `buildAppTurnContext`
// takes per-call caps. The host kit passes `HOST_CONTEXT_CAPS` (html UNBOUNDED — it rides
// whole or the builder refuses; docs/schema/history shrunk to leave room under 64 KiB);
// with no caps the bytes are exactly today's (the web twin).
import { beforeEach, describe, expect, it } from 'vitest';

import { CONTEXT_CAPS, TRUNCATION_MARKER, buildAppTurnContext } from '../agent/appContext.js';
import { HOST_CONTEXT_CAPS } from '../agent/promptBudget.js';
import { installTestUserDb } from './userdbTestHelper.js';

const html = (kb: number): string => `<!doctype html><html><body>${'x'.repeat(kb * 1024)}</body></html>`;

describe('buildAppTurnContext caps', () => {
  let db: Awaited<ReturnType<typeof installTestUserDb>>;
  let appId: string;
  beforeEach(async () => {
    db = await installTestUserDb();
    appId = db.installApp({ displayName: 'Big', usesDb: true, html: html(200) }).appId;
    db.putAppDoc(appId, 'vision', { content: 'v'.repeat(30_000) });
    db.upsertThread('t', { appId, title: 't' });
    for (let i = 0; i < 20; i++) db.appendChatMessage('t', i % 2 === 0 ? 'user' : 'assistant', `turn ${i} ${'h'.repeat(1_000)}`);
  });

  // TASK-20261221-proven-updates AC8 (migrated from "a 200 KB html is cut at 140,000 chars with
  // the marker"): a cut file beside "write the ENTIRE updated file" is how a model invents the
  // missing tail (lessons/data-loss 2026-09-06). Over the cap the html is NEVER sent cut — the
  // context carries a named refusal instead, and no code section or rewrite instruction at all.
  it('default caps: a 200 KB html is never cut — the context carries a named refusal and no code section', async () => {
    const ctx = await buildAppTurnContext(db, appId, 't');
    expect(ctx.refusal).toMatchObject({ code: 'APP_HTML_TOO_LARGE', htmlChars: html(200).length, maxChars: 140_000 });
    expect(ctx.refusal?.message).toContain('140,000');
    // The one marker left is the docs section's (read-only context still truncates).
    expect(ctx.contextBlock!.split(TRUNCATION_MARKER)).toHaveLength(2);
    expect(ctx.contextBlock).not.toContain('### Current app code');
    expect(ctx.contextBlock).not.toContain('xxxxxxxxxx');
    expect(ctx.contextBlock).not.toMatch(/ENTIRE updated file/);
    expect(CONTEXT_CAPS.html).toBe(140_000);
  });

  it('at exactly the cap the html rides whole and there is no refusal (the edge is inclusive)', async () => {
    const exact = `<!doctype html><html><body>${'y'.repeat(CONTEXT_CAPS.html - 41)}</body></html>`;
    expect(exact.length).toBe(CONTEXT_CAPS.html);
    const id = db.installApp({ displayName: 'Edge', usesDb: false, html: exact }).appId;
    const ctx = await buildAppTurnContext(db, id, 't');
    expect(ctx.refusal).toBeUndefined();
    expect(ctx.contextBlock).toContain(exact);
    const over = db.installApp({ displayName: 'Over', usesDb: false, html: `${exact} ` }).appId;
    expect((await buildAppTurnContext(db, over, 't')).refusal?.code).toBe('APP_HTML_TOO_LARGE');
  });

  it('host caps: the html rides WHOLE (never the marker); docs and history shrink to the host caps', async () => {
    const ctx = await buildAppTurnContext(db, appId, 't', HOST_CONTEXT_CAPS);
    expect(ctx.contextBlock).toContain(html(200));
    expect(ctx.refusal).toBeUndefined();
    expect(HOST_CONTEXT_CAPS.html).toBe(Number.POSITIVE_INFINITY);
    const docsSection = ctx.contextBlock!.split('### App knowledge docs')[1]!.split('### Current app code')[0]!;
    expect(docsSection).toContain(TRUNCATION_MARKER);
    expect(docsSection.length).toBeLessThan(HOST_CONTEXT_CAPS.docs + 200);
    const historyChars = ctx.history.reduce((n, m) => n + m.content.length, 0);
    expect(historyChars).toBeLessThanOrEqual(HOST_CONTEXT_CAPS.history);
    expect(ctx.history.at(-1)?.content.startsWith('turn 19')).toBe(true);
  });

  it('a partial override keeps every other cap at its default', async () => {
    const ctx = await buildAppTurnContext(db, appId, 't', { history: 0 });
    expect(ctx.history).toEqual([]);
    expect(ctx.refusal?.maxChars).toBe(140_000); // html still at 140,000 — refused whole, never cut
  });
});
