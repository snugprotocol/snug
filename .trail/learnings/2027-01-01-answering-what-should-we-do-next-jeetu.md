---
title: "Answering 'what should we do next': where the backlog lives and which entries are stale"
author: Jeetu
date: 2027-01-01
branch: main
cost: { minutes: 3, tokens: 183192 }
touches:
  - docs/next-steps.md
  - apps/playground/src/views/SettingsView.tsx
  - apps/host/src/probe.ts
  - docs/next-steps/security.md
  - docs/runbooks/enable-google-sso.md
---

## Decided
- Read `docs/next-steps.md` (an index), then its pages under `docs/next-steps/`. They total well over 150 KB and the lines are very long: print them with `cut -c1-900`, a few pages per call, or the output is cut to a preview.
- Check an old entry against the code or the live service before ranking it. Checked 2026-12-31 and still open: Settings' "import snug file" calls `importUserFile` with no confirmation (`apps/playground/src/views/SettingsView.tsx` `onImport`); the host kit's brain has `tools: false` (`apps/host/src/probe.ts`); the core packages are `private` at `0.0.0` and not on npm, only `@snugprotocol/starters` is; the `snugprotocol/snug-skill` repo does not exist; the GitHub social preview image is not uploaded.
- Checked and already done, though `docs/next-steps/security.md` still lists it: the `/invoke` caveat is in `docs/runbooks/enable-google-sso.md`.

## Tried and ruled out
- The issue tracker as a source of Snug work: the one team there is shared with other projects, and the recent list held a single open Snug ticket. The backlog is in the repo.
- GitHub issues as a source of priorities: the open ones are the good-first-issue list, all filed by the owner.
- `gh api .../dependabot/alerts` without `per_page=100`: it returns the first 30 only and undercounts.

## Watch out
- This repo is public (C4). A priority ranking may draw on the owner's private notes in a chat reply, but nothing from them goes into a learning, a doc or a commit.
- `docs/tasks/active/` still holds TASK-20260904-skill-only-snug: it is a program record waiting on the owner's walks, not work in progress.
