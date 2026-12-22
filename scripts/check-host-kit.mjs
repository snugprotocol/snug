#!/usr/bin/env node
// check-host-kit.mjs — the host kit's structural gate (TASK-20260905-host-kit P8, AC1/AC11).
// The built page (`apps/host/dist/snug-host.html`) must be ONE self-contained file: DOM-
// parsed, it carries no `<script src>`, no `<link>` of any kind (stylesheet, preload,
// modulepreload, icon), no `<base>`, no `@import` or non-data `url(…)` in a top-level
// `<style>`, exactly one inline module script, a build stamp of the shape
// `<version> <sha>[-dirty]`, is the only file in `dist/` — the kit's ONLY output directory
// (K1) — and sits under two caps: the 16 MiB artifact limit and a ceiling measured from the
// real build (first 2,219,519 bytes on 2026-09-05 with the starter swap; 3,255,702 without it —
// the ceiling is what makes a dead swap, or the 6 MB WebLLM engine, red; re-measured since, see
// `KIT_SIZE_CEILING_BYTES`).
//
// STRUCTURAL, NEVER A STRING SWEEP (lesson, TASK-20260905-host-kit): the inlined page
// legitimately contains dozens of `<script src=` and `https://` strings — React's own DOM
// code, the knowledge base's app template, the CDN allowlists. A tokenizer walks the
// TOP-LEVEL document and skips script and style BODIES entirely; only real elements count.
// Dependency-free (node: builtins), like the other scripts/ checkers.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { externalCssRefs, tokenizeTopLevel } from './lib/page-blocks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KIT_HOST_DIR = path.join(ROOT, 'apps/host');
export const KIT_DIST_DIR = path.join(KIT_HOST_DIR, 'dist');
export const KIT_FILE_NAME = 'snug-host.html';
/** The artifact viewer's hard limit. */
export const KIT_HARD_CAP_BYTES = 16 * 1024 * 1024;
/**
 * A regression tripwire, never a budget: a dead starter swap adds ≈ 1.04 MB and a dead WebLLM stub
 * ≈ 6 MB, and either must red here.
 *
 * Measured 2,885,375 B (2026-12-22, tree 6b75d97, with the start-up check in the page). The rule:
 * the measured page, rounded up to the next 50,000 (2,900,000), plus 500,000 of room = 3,400,000 —
 * the first gate's own rule (2,750,000 over a measured 2,219,519 B on 2026-09-05), with the room
 * still well under the +1.04 MB signal.
 *
 * Re-baselined ONCE, by the owner's answer of 2026-12-22 to raise the limit and cut nothing
 * (TASK-20261221-proven-updates, Q5.1, slice 16). By then the page had filled the first gate's
 * room (2,755,066 B when that task's first slices landed); what took it from there to this
 * measurement is, but for about 11 KB of ADR-0083's model list, the proven-update path, which the
 * kit is the main surface for and now ships: the
 * framed reply reader, the outcome contract, the app map and workspace tools, the turn harness, the
 * text workspace, and the rehearsal (the start-up check — out of the page between that task's
 * slices 5 and 16, which is the cut the owner declined). A page over this number is a question for
 * the owner, as that one was: find the dead bytes, or re-measure by the rule and say why.
 */
export const KIT_SIZE_CEILING_BYTES = 3_400_000;
export const STAMP_SHAPE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)? [0-9a-f]{7,40}(?:-dirty)?$/;

// ---------------------------------------------------------------------------- tokenizer
//
// The tokenizer lives in scripts/lib/page-blocks.mjs (TASK-20260905-binding-a-artifacts):
// the kit's artifact record, the hand-in, snug-embed and this gate all read a page through
// the SAME top-level tokenizer. Re-exported here for this script's own test.
export { tokenizeTopLevel } from './lib/page-blocks.mjs';

// -------------------------------------------------------------------------------- rules

const isDataUrl = (value) => /^\s*data:/i.test(value);

/** Every problem with the page as a string, on the top-level structure only. Empty = pass. */
export function checkHostKitPage(html, { sizeBytes = Buffer.byteLength(html, 'utf8') } = {}) {
  const problems = [];
  const elements = tokenizeTopLevel(html);

  if (sizeBytes > KIT_HARD_CAP_BYTES) problems.push(`page is ${sizeBytes} bytes, over the 16 MiB artifact cap`);
  if (sizeBytes > KIT_SIZE_CEILING_BYTES) {
    problems.push(`page is ${sizeBytes} bytes, over the ${KIT_SIZE_CEILING_BYTES}-byte ceiling — did the starter swap or the WebLLM stub go dead?`);
  }

  const scripts = elements.filter((e) => e.name === 'script');
  for (const s of scripts) if (s.attrs.src !== undefined) problems.push(`<script src="${s.attrs.src}"> — the page must carry its script inline`);
  const inlineModules = scripts.filter((s) => s.attrs.src === undefined && s.attrs.type === 'module');
  if (inlineModules.length !== 1) problems.push(`expected exactly one inline <script type="module">, found ${inlineModules.length}`);
  for (const s of scripts) if (s.attrs.src === undefined && s.attrs.type !== 'module') problems.push('an inline classic <script> — the page has exactly one module script');

  for (const l of elements.filter((e) => e.name === 'link')) problems.push(`<link rel="${l.attrs.rel ?? ''}"> — the page must carry no link element (${l.attrs.href ?? ''})`);
  for (const b of elements.filter((e) => e.name === 'base')) problems.push(`<base href="${b.attrs.href ?? ''}"> — the page must not rebase`);
  for (const m of elements.filter((e) => e.name === 'meta' && (e.attrs['http-equiv'] ?? '').toLowerCase() === 'refresh')) {
    problems.push(`<meta http-equiv="refresh" content="${m.attrs.content ?? ''}"> — the page must not navigate`);
  }
  for (const e of elements.filter((e) => ['img', 'iframe', 'video', 'audio', 'source', 'object', 'embed', 'track'].includes(e.name))) {
    const ref = e.attrs.src ?? e.attrs.data ?? e.attrs.href;
    if (ref !== undefined && !isDataUrl(ref)) problems.push(`<${e.name}> references ${ref} — every top-level resource is inline`);
  }

  for (const st of elements.filter((e) => e.name === 'style')) {
    for (const ref of externalCssRefs(st.body ?? '')) {
      problems.push(ref.kind === 'import' ? 'top-level <style> uses @import — every stylesheet is inline' : `top-level <style> references url(${ref.url}) — every asset is a data: URL`);
    }
  }

  const stamps = elements.filter((e) => e.name === 'meta' && e.attrs.name === 'snug-host-build');
  if (stamps.length !== 1) problems.push(`expected exactly one <meta name="snug-host-build">, found ${stamps.length}`);
  else if (!STAMP_SHAPE.test(stamps[0].attrs.content ?? '')) problems.push(`build stamp "${stamps[0].attrs.content ?? ''}" is not <version> <sha>[-dirty]`);

  return problems;
}

/** The dist directory: exactly one file, named as the kit. */
export function checkHostKitDist(distDir = KIT_DIST_DIR) {
  if (!existsSync(distDir)) return [`${distDir} does not exist — run \`pnpm --filter host build\` first`];
  const entries = readdirSync(distDir);
  const problems = [];
  if (entries.length !== 1 || entries[0] !== KIT_FILE_NAME) problems.push(`dist/ must contain exactly ${KIT_FILE_NAME}, found: ${entries.join(', ') || '(nothing)'}`);
  const file = path.join(distDir, KIT_FILE_NAME);
  if (!existsSync(file)) return problems;
  const html = readFileSync(file, 'utf8');
  problems.push(...checkHostKitPage(html, { sizeBytes: statSync(file).size }));
  return problems;
}

/**
 * ONE output (TASK-20261003 K1, ADR-0072 §1): `dist/` and no other `dist*` directory beside
 * it. The kit was built twice — a second config wrote the runner's page into its own output
 * directory, which the rule above never saw because it reads `dist/` alone.
 */
export function checkHostKitOutputs(hostDir = KIT_HOST_DIR) {
  if (!existsSync(hostDir)) return [`${hostDir} does not exist`];
  return readdirSync(hostDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('dist') && entry.name !== 'dist')
    .map((entry) => `apps/host/${entry.name}/ exists — the kit has one output, dist/${KIT_FILE_NAME}; a second build of the page was withdrawn (delete the directory, and the config that wrote it)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = [...checkHostKitOutputs(), ...checkHostKitDist()];
  if (problems.length > 0) {
    for (const p of problems) console.error(`check-host-kit: ${p}`);
    process.exit(1);
  }
  const size = statSync(path.join(KIT_DIST_DIR, KIT_FILE_NAME)).size;
  console.log(`check-host-kit: ok (${KIT_FILE_NAME}, ${size} bytes, ceiling ${KIT_SIZE_CEILING_BYTES})`);
}
