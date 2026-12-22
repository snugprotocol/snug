// draftTools.test.ts — TASK-20261221-proven-updates AC4, the tool half: with a turn draft open,
// `artifact_write`, `artifact_edit` and `runtime_contract_write` land on the DRAFT. The file is
// untouched, no artifact card fires, and no result claims a version that does not exist yet.
// With no draft (a turn that CREATES the app) they write as before.

import type { AgentTool } from '@snugprotocol/adapters';
import type { UserDb } from '@snugprotocol/db';
import { ARTIFACT_EDIT_TOOL_NAME, RUNTIME_CONTRACT_WRITE_TOOL_NAME } from '@snugprotocol/knowledge';
import { describe, expect, it, vi } from 'vitest';

import { createAppTargetSink, type AppDraft } from '../agent/artifactSink.js';
import { ARTIFACT_WRITE_TOOL_NAME, buildByokTools } from '../agent/tools.js';
import { installTestUserDb } from './userdbTestHelper.js';

const HTML = `<!DOCTYPE html>
<html>
  <head><title>Counter</title></head>
  <body>
    <button id="inc" style="color: red">increment</button>
    <p id="total">0</p>
  </body>
</html>`;

interface Fixture {
  db: UserDb;
  appId: string;
  draft: AppDraft;
  onArtifact: ReturnType<typeof vi.fn>;
  tool(name: string): AgentTool;
}

async function withDraft(): Promise<Fixture> {
  const db = await installTestUserDb();
  const app = db.installApp({ displayName: 'Counter', html: HTML });
  const getDb = (): Promise<UserDb> => Promise.resolve(db);
  const sink = createAppTargetSink({ pinnedAppId: app.appId, getDb });
  const draft = (await sink.beginDraft!())!;
  const onArtifact = vi.fn();
  const tools = buildByokTools(sink, { onArtifact }, { getDb, draft });
  return {
    db,
    appId: app.appId,
    draft,
    onArtifact,
    tool: (name) => {
      const found = tools.find((entry) => entry.def.name === name);
      if (found === undefined) throw new Error(`${name} is not registered`);
      return found;
    },
  };
}

describe('with a draft open', () => {
  it('artifact_edit changes the draft, not the file — and a later edit sees the earlier one', async () => {
    const { db, appId, draft, onArtifact, tool } = await withDraft();
    const edit = tool(ARTIFACT_EDIT_TOOL_NAME);

    const first = String(await edit.run({ edits: [{ oldString: 'color: red', newString: 'color: blue' }] }));
    // Unique only in the DRAFT: `color: blue` does not exist in the file.
    const second = String(await edit.run({ edits: [{ oldString: 'color: blue', newString: 'color: teal' }] }));

    expect(first).not.toMatch(/^Error:/);
    expect(second).not.toMatch(/^Error:/);
    expect(draft.html()).toContain('color: teal');
    expect(db.getAppHtml(appId)).toBe(HTML);
    expect(db.listAppVersions(appId)).toHaveLength(1);
    expect(onArtifact).not.toHaveBeenCalled();
  });

  it('artifact_edit’s result says the change is in the draft and goes live when the turn finishes — never a version number', async () => {
    const { tool } = await withDraft();
    const result = String(await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'color: red', newString: 'color: blue' }] }));
    expect(result).toMatch(/draft/);
    expect(result).toMatch(/when this turn finishes/);
    expect(result).not.toMatch(/version \d|is now version/);
  });

  it('a failed edit leaves the draft exactly as it was', async () => {
    const { draft, tool } = await withDraft();
    const result = String(await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'no such text', newString: 'x' }] }));
    expect(result).toMatch(/^Error:/);
    expect(draft.html()).toBe(HTML);
    expect(await draft.commit()).toEqual({ status: 'unchanged' });
  });

  it('artifact_write replaces the draft, not the file, fires no artifact card, and says so', async () => {
    const { db, appId, draft, onArtifact, tool } = await withDraft();
    const next = HTML.replace('increment', 'add one');
    const result = String(await tool(ARTIFACT_WRITE_TOOL_NAME).run({ content: next, title: 'Tally' }));
    expect(result).toMatch(/draft/);
    expect(result).toContain(`/artifacts/${appId}`); // the link the prompt asks the model to cite still stands
    expect(result).not.toMatch(/version \d/);
    expect(draft.html()).toBe(next);
    expect(db.getAppHtml(appId)).toBe(HTML);
    expect(onArtifact).not.toHaveBeenCalled();
  });

  it('the turn’s edits and its write commit as ONE version', async () => {
    const { db, appId, draft, tool } = await withDraft();
    await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'color: red', newString: 'color: blue' }] });
    await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'increment', newString: 'add one' }] });
    await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: '<p id="total">0</p>', newString: '<p id="total">zero</p>' }] });
    expect(await draft.commit()).toMatchObject({ status: 'committed', artifact: { version: 2 } });
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
  });

  it('runtime_contract_write is STAGED: nothing reaches the current version until the commit, then it rides the new one', async () => {
    const { db, appId, draft, tool } = await withDraft();
    await tool(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'increment', newString: 'add one' }] });
    const result = String(await tool(RUNTIME_CONTRACT_WRITE_TOOL_NAME).run({ overview: 'A counter.' }));
    expect(result).not.toMatch(/^Error:/);
    expect(result).toMatch(/when this turn finishes/);
    expect(db.getRuntimeContract(appId)).toBeUndefined();
    await draft.commit();
    expect(db.getRuntimeContract(appId, 2)).toEqual({ overview: 'A counter.' });
    expect(db.getRuntimeContract(appId, 1)).toBeUndefined();
  });

  it('a rejected contract stages nothing', async () => {
    const { db, appId, draft, tool } = await withDraft();
    const result = String(await tool(RUNTIME_CONTRACT_WRITE_TOOL_NAME).run({ overview: 42 }));
    expect(result).toMatch(/^Error:/);
    await draft.commit();
    expect(db.getRuntimeContract(appId)).toBeUndefined();
  });
});

describe('with no draft (a turn that creates the app)', () => {
  it('artifact_write installs v1 and artifact_edit versions it, each firing the artifact card — as before', async () => {
    const db = await installTestUserDb();
    const getDb = (): Promise<UserDb> => Promise.resolve(db);
    const sink = createAppTargetSink({ getDb });
    const onArtifact = vi.fn();
    const tools = buildByokTools(sink, { onArtifact }, { getDb });
    const byName = (name: string): AgentTool => tools.find((entry) => entry.def.name === name)!;

    const created = String(await byName(ARTIFACT_WRITE_TOOL_NAME).run({ content: HTML, title: 'Counter' }));
    expect(created).toMatch(/^Created "Counter"/);
    const edited = String(await byName(ARTIFACT_EDIT_TOOL_NAME).run({ edits: [{ oldString: 'color: red', newString: 'color: blue' }] }));
    expect(edited).not.toMatch(/^Error:/);
    expect(edited).not.toMatch(/is now version/); // binding: no tool result says "is now version N"
    const appId = await sink.ensureTargetId();
    expect(db.listAppVersions(appId).map((v) => v.version)).toEqual([2, 1]);
    expect(onArtifact).toHaveBeenCalledTimes(2);
  });
});
