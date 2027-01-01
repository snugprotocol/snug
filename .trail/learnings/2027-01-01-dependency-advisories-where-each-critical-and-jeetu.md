---
title: "Dependency advisories: where each critical and high one comes from, and how Settings import reaches the replace confirm"
author: Jeetu
date: 2027-01-01
branch: fix/TASK-20261231-hardening
touches:
  - docs/tasks/active/TASK-20261231-hardening/slices.json
  - docs/tasks/active/TASK-20261231-hardening/task.md
  - package.json
  - apps/desktop/src-tauri/Cargo.lock
  - scripts/audit-allowlist.json
  - apps/playground/src/views/SettingsView.tsx
  - apps/host/e2e/kit.spec.ts
  - docs/lessons/process.md
---

## Decided
- Measure with `gh api --paginate 'repos/<owner>/<repo>/dependabot/alerts?state=open&per_page=100'` and `pnpm audit:deps`. On 2026-12-31: 138 open alerts (6 critical, 42 high); the audit gate reports 47 blocking findings and does not see Cargo.
- Find the parent of each advisory with `pnpm why <pkg> -r --json`, not from the alert's "runtime" scope label, which is wrong for most of them. On 2026-12-31: tinypool comes only from vitest 3 (dev); cross-spawn and body-parser only from the MCP SDK, which `apps/host-mcp` uses in tests alone (a devDependency that drives the shipped bundle); undici from wrangler, jsdom, vitest and astro (no shipped runtime path); devalue, domutils, js-yaml, http-cache-semantics, parse5 7.x and vite 8 from astro and Starlight (static site build); ws and sharp from baileys (`apps/whatsapp-sidecar`) and wrangler; brace-expansion from `@fastify/static` (`apps/server`); zod, vite 6 and react-router are direct.
- zod is declared `^4` in `packages/protocol`, `apps/playground` and `apps/server`, so the patched 4.6.x is a lockfile change, with no package.json edit.
- The Cargo `zip` alerts: `zip` 4.6.1 is in `apps/desktop/src-tauri/Cargo.lock` only under `tauri-plugin-updater`, and `cargo tree -i zip` on macOS prints nothing, so it is not compiled into the macOS build. Same class as the existing glib entry in `scripts/audit-allowlist.json`.
- Settings' "import snug file" (`DataCard.onImport` in `apps/playground/src/views/SettingsView.tsx`) is the only caller of `importUserFile` outside `platform/openFile.ts` and tests. The host kit (`apps/host`) renders the Playground's `App`, so it has the same button and the same app-level `OpenUserFileConfirmDialog`; its e2e specs (`apps/host/e2e/kit.spec.ts`, `artifact.spec.ts`) drive that button and must click the dialog once a confirm exists.

## Tried and ruled out
- Passing a Settings-picked file straight to `handleOpenedUserFile`: its path gate (`looksLikeUserFilePath`) and magic gate are silent by design for untrusted OS input. The Settings picker accepts `.json`, and a picked file that is refused must say why, so Settings needs the part after the gates, not the gates.
- A native `confirm()` for the Settings import: the host kit runs inside a sandboxed artifact frame. The in-page dialog already mounted in `App.tsx` is the one to reuse; `confirmViaDialog` in `openFile.ts` is not exported yet.

## Watch out
- `.trail/` is in `.git/info/exclude` (shared by every worktree), so a learning needs `git add -f` to be committed, and `git status` never lists it as untracked.
- The app renders a lock screen or a recovery screen instead of Settings while the database is locked or failed to open, so those two states are tested at the function level, not through the Settings view.
- `pnpm.overrides` targets are pinned with `^` (docs/lessons/process.md): `>=` installs the newest major.
