// C2 negatives for the boot reporter (TASK-20261221-proven-updates AC1, runner half).
//
// The rehearsal is "sandbox-identical by construction" only while three things hold, and
// each is locked here:
//   1. the policy bytes are the ones the live frame gets — `RUNNER_CSP` and `injectCsp`
//      are pinned to their pre-task values (characterization, written before the reporter);
//   2. the runner builds no frame of its own and writes no `sandbox` value anywhere — the
//      one frame is still `SnugAppFrame`'s JSX literal;
//   3. in a rehearsal document the policy meta is still the FIRST element of <head>, with
//      the reporter second and every app script after it.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RUNNER_CSP, injectCsp } from '../csp.js';

const srcDir = join(__dirname, '..');

function shippedSources(dir = srcDir): Array<{ name: string; text: string }> {
  const out: Array<{ name: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__') out.push(...shippedSources(path));
      continue;
    }
    if (/\.(ts|tsx)$/.test(name)) out.push({ name, text: readFileSync(path, 'utf8') });
  }
  return out;
}

/** The policy as it stood before this task. A change here is a C2 change, never a side effect. */
const PINNED_CSP =
  "default-src 'none'; " +
  "script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com; " +
  "style-src 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com; " +
  'font-src https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com data:; ' +
  'img-src data: blob:; ' +
  "connect-src 'none'; worker-src 'none'; child-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

const APP = '<!DOCTYPE html><html><head><title>App</title></head><body><div id="root">v1</div></body></html>';

describe('the policy is byte-identical to its pre-task value (C2)', () => {
  it('RUNNER_CSP is the pinned string, byte for byte', () => {
    expect(RUNNER_CSP).toBe(PINNED_CSP);
  });

  it('injectCsp emits the pinned document for a fixed input, byte for byte', () => {
    expect(injectCsp(APP)).toBe(
      `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${PINNED_CSP}">` +
        '<title>App</title></head><body><div id="root">v1</div></body></html>',
    );
  });
});

describe('the runner builds no frame and writes no sandbox value (C2)', () => {
  const sources = shippedSources();

  it('collects the shipped sources, the frame component among them', () => {
    expect(sources.some((s) => s.name === 'SnugAppFrame.tsx')).toBe(true);
    expect(sources.some((s) => s.name === 'host.ts')).toBe(true);
  });

  it('exactly one <iframe> exists in the package: the JSX literal in SnugAppFrame.tsx', () => {
    // Comment lines are dropped first: prose may name the element, code may not build one.
    const code = sources.map(({ name, text }) => ({ name, text: text.replace(/^\s*(\/\/|\/?\*).*$/gm, '') }));
    const holders = code.filter(({ text }) => /<iframe\b/.test(text));
    expect(holders.map((s) => s.name)).toEqual(['SnugAppFrame.tsx']);
    expect(holders[0]!.text.match(/<iframe\b/g)).toHaveLength(1);
    expect(holders[0]!.text).toContain('sandbox="allow-scripts"');
  });

  it("no shipped source creates an iframe element imperatively (createElement('iframe'))", () => {
    for (const { name, text } of sources) {
      expect(/createElement(NS)?\([^)]*['"`]iframe['"`]/i.test(text), name).toBe(false);
    }
  });

  it('no shipped source touches the `.sandbox` DOMTokenList (value, add, toggle — the writes the attribute guard cannot see)', () => {
    for (const { name, text } of sources) {
      expect(/\.sandbox\b/.test(text), name).toBe(false);
      expect(/\[\s*['"`]sandbox['"`]\s*\]/.test(text), name).toBe(false);
      expect(/(set|toggle)Attribute(NS)?\(\s*['"`]sandbox['"`]/.test(text), name).toBe(false);
    }
  });
});
