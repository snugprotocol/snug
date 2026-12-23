# TASK-20261222-desktop-v0.1.5: Snug desktop v0.1.5 — release

- **Status**: in-progress — slice 1 done (the notes are on `main`, `a518765`); slice 2: the build worktree is prepared and the owner has the build command — nothing is built, signed or published yet
- **Owner**: Jeetu (publishes); agent (notes, preparation, verification, record)
- **Risk tier**: high (a GitHub Release with desktop binaries and `latest.json` — every installed client trusts these; ADR-0047; PROCESS.md stop-list item 1)
- **Branch**: `feat/TASK-20261222-desktop-v0.1.5` (worktree `/Users/jeetu/SnugProtocol/snug-desktop-v0.1.5`)
- **Packages touched**: `apps/playground` (the notes file the app bundles; one function renamed for the public-scrub check — see Decisions), `docs/` (the same name in four pages), `apps/desktop` (the three version declarations and `Cargo.lock`, written by the release script and committed after publishing)
- **Spec impact**: none
- **Related**: ADR-0047 (distribution and the update channel), ADR-0021 (macOS only), ADR-0082 and ADR-0083 (what this version ships), `scripts/release-desktop.mjs`, TASK-20261024-desktop-v0.1.4 (the last release, in `docs/tasks/done/INDEX.md`)

## Spec (what & why)

The owner asked for the next desktop version to be released (his words, 2026-12-22, given in another of his sessions and relayed here verbatim: "can you release the next version for desktop"). The desktop app is at 0.1.4; `apps/desktop` itself has not changed since, but the app bundles the playground and the packages, and two user-visible changes have merged: with a Claude key, the models and thinking levels the account offers (#228), and proven updates — a change asked for in an app's chat is tried in a hidden copy before it replaces the running app, large apps are worked through a map, and a provider's error text can no longer carry a key into an app (#229). The next version is 0.1.5.

A release reaches every installed client the moment it exists (`latest.json` on the `releases/latest` address), the version number cannot be reused, and it needs the owner's Developer ID identity, his notarization password and the updater key on his Mac. So the agent does everything that needs no credential, and the owner runs the one command that builds, signs, notarizes and publishes.

**Acceptance criteria**:
1. `apps/playground/src/desktop/desktop-releases.json` has a `0.1.5` entry, newest first, in the form its validator wants; every sentence in it is true of the code on `main`; `pnpm run check-release-desktop`, `pnpm --filter playground test` and `pnpm --filter desktop test` are green; merged by PR on green CI.
2. A clean checkout at `origin/main` is prepared for the build (dependencies installed, every package rebuilt, both Rust targets present, no `.env` under `apps/desktop`), and the owner is given the exact command and what it will ask him for.
3. The release `v0.1.5` on `snugprotocol/snug` is published BY THE OWNER, and verified from the published release: `latest.json` says 0.1.5 and points both architectures at `v0.1.5`; the published DMG is the staged one, notarized and stapled; the updater signature matches.
4. The record: the bumps the script wrote (the three version declarations and `Cargo.lock`), a dated next-steps entry, one line in `docs/tasks/done/INDEX.md`, this file removed — by PR on green CI.

**Out of scope**: any change of behaviour (the one rename in Decisions changes none); a Playground deploy; npm publishing; the helper release; Windows.

## Plan

1. **Notes (agent).** The `0.1.5` entry; the three suites; a fresh-context review of every sentence against the code and of this plan; PR; merge on green CI.
2. **Prepare (agent).** After the notes are on `main` and CI on `main` is green: a clean worktree at `origin/main` (not the owner's main checkout, which has his own uncommitted work and a leftover 0.1.4 disk image that could trip the script's "exactly one DMG" check); `pnpm install --frozen-lockfile`; `pnpm -r --filter "./packages/**" build` (found necessary at v0.1.4: the build only rebuilds the web bundle, so a stale package build would ship); confirm both Rust targets and no `apps/desktop/.env*`.
3. **Build, sign and notarize WITHOUT publishing (OWNER).** In the prepared worktree, in his own terminal: `node scripts/release-desktop.mjs 0.1.5` — no `--publish`. It writes the version into the three declarations, runs the release gate, builds the universal app, signs, notarizes and staples the app and the disk image, checks them, stages `apps/desktop/release-out/` (the disk image, the updater archive and its signature, `latest.json`, the notes) and PRINTS the `gh release create` command. It asks once, hidden, for the app-specific password of his Apple ID; it finds the signing identity in the keychain and the updater key under `~/.tauri` itself.
4. **Walk the staged build (OWNER)** — the owner's answer to Q2.1. Keep a copy of the v0.1.4 disk image first (installing 0.1.5 replaces 0.1.4, and the 0.1.4 → 0.1.5 in-app update is a walk of its own). Install `apps/desktop/release-out/Snug.dmg`, then with a real provider: one change to a running app that lands (the app restarts on the new version in place); one change that breaks at start-up, to read the "not changed" notice as WebKit words it; a change asked while the app is waiting on its AI (the update ready strip, "apply now"); and, with a Claude key, that the model list fills from the account, a thinking level can be picked and a change that uses tools completes. An app's data stays readable by 0.1.4 if the walk fails (nothing in this version changes the stored schema; the new settings and chat fields are additions 0.1.4 ignores).
5. **Publish (OWNER) — the printed command, never a second run of the script.** A re-run with `--publish` rebuilds, re-notarizes and re-signs everything, so what would be published is not the binary that was walked; nothing in the script refuses that. Run the command exactly as the first run printed it, from the worktree root (it starts with `cd apps/desktop`; its `release-out/` paths are relative to that folder), with `--target <the build worktree's HEAD commit>` added so the tag names the commit that was built whatever has merged since (the script passes no target, so `gh` would tag `main`'s head at publish time).
6. **Before publishing (agent):** the local public-scrub check (`scripts/check-public-scrub.mjs`, kept out of git with its token file, run by hand before any release) is run over the tree that holds the merged notes.
7. **Verify from the release (agent)**: `latest.json` on the `releases/latest` address says 0.1.5 and points both architectures at `v0.1.5`; the re-downloaded disk image is byte-identical to the staged one, stapled, and accepted as "Notarized Developer ID"; the published signature equals the staged one and the one in `latest.json`; `releases/latest` resolves to v0.1.5 with the helper pre-release still beneath it. Then **the record** (AC4): the bumps are committed FROM the build worktree (the three declarations the script wrote, and `Cargo.lock` as the build left it), so that worktree is kept until that PR is made.

What the owner should know before publishing is under Owner questions.

## Slices

| # | Goal | After | Model | Effort | Status | Commit |
|---|------|-------|-------|--------|--------|--------|
| 1 | The 0.1.5 notes entry, checked and merged (AC1) | — | fable | high | done | 98ec014 (PR #230 → `a518765`) |
| 2 | The build checkout prepared; the owner builds, signs, notarizes and publishes (AC2, AC3 — the publish is the owner's) | 1 | fable | high | in-progress — waiting for the owner's build and walk | |
| 3 | CLOSE-OUT: verified from the published release; the bumps, next-steps, the done-index line, this file removed; PR; the conductor merges (AC3, AC4) | 2 | fable | high | open | |

## Owner questions

Q2.1 (slice 2): Publish v0.1.5 now, or walk the notarized build on your Mac first? | (a) build without `--publish`, install the DMG it stages, try one live change to a running app with a real provider, then publish with the command the script prints; (b) publish in one step with `--publish` | (a). Reasons, all from the record: the start-up check this version adds has never run in WebKit, which is the desktop's webview (ADR-0082, *Accepted*; `docs/next-steps.md`), and no test called a real provider; the walk for the Claude key option on the desktop is also still owed. A release cannot be taken back without another release.
  - Answer (owner, 2026-12-22): "1"
  - What that answers (conductor, 2026-12-22): written in another of the owner's sessions in reply to that session's two options, where option 1 read "Test first: it builds the signed app, you try one live update with a real AI provider, then you publish" and option 2 "Publish in one step"; his word was relayed here verbatim. It is this question's option (a).

## Decisions & surprises

- **The plan and the run are in one session.** ADR-0081 has a planning session save the plan and a fresh session run it. This task was asked for at the end of a long conductor session, its only agent-run step before the owner's is a notes entry, and the owner's step cannot start without it; the precedent (TASK-20261024-desktop-v0.1.4) ran the same way. Recorded as a departure.
- **The build runs in a clean worktree, not the owner's main checkout.** The script checks neither a clean tree nor that the checkout equals `origin/main`; the owner's checkout has uncommitted work of his own and the last release's disk image under `src-tauri/target`. A fresh worktree has neither. Cost: a cold Rust build.
- **What the notes do not say.** The two Settings fields for a local model's limits are not in the desktop notes: local mode with its DEFAULT address (`http://localhost:11434`) is refused on the Mac — the desktop's network rules admit `127.0.0.1`, not `localhost` (`docs/next-steps.md`, 2026-10-09) — so the notes do not promote local mode; a person who typed a `127.0.0.1`, LAN or https endpoint does get the new fields. The hole "an app that stored nothing was never tried" was found and closed inside the same change that added the check, so it is not a fix a user ever had.

- **The public-scrub check failed on `main`, and one function was renamed for it.** Plan step 6 was run early, over this tree: the check (kept out of git with its token file, run by hand before a release) reported 27 violations, every one the same — the name of the sink's draft-opening function, added by the proven-updates change, holds across a word boundary a five-letter run that matches one of the check's hashed identifiers. A coincidence of spelling, not a reference; but the check's rule is "nowhere in the tree", and a release is exactly when it must pass. The function is now `openDraft` (ten files: three source, three test, four docs; 27 occurrences; no behaviour change — the type check, the whole playground, host and desktop suites, the kit page's check and the browser proof are green on the renamed tree, and the scrub reports OK). Why it reached `main`: the check is in no CI job and was not run at the close-out of that task. For the record PR (slice 3): one next-steps line — run the scrub at every close-out that adds identifiers, not only before a release.

## Session journal (append-only, newest last)

### 2026-12-22 — conductor — the owner's ask; the task file; the notes entry
- Done: the owner's ask recorded (Spec); the release procedure read from ADR-0047, `scripts/release-desktop.mjs` and the v0.1.4 record in git history; this file; the `0.1.5` entry added to `desktop-releases.json` (an addition only — no existing line changed).
- State: the three suites and the fresh-context review are next; nothing is built, signed or published; `latest.json` serves 0.1.4.
- Next step: slice 1's checks, review, PR.
- Open questions: Q2.1.

### 2026-12-22 — conductor — the notes checked and reviewed; the owner chose to test first
- **Tests**: `pnpm run check-release-desktop` · tree 01350a1 + the notes entry · exit 0
- **Tests**: `pnpm --filter playground test` · the same tree · exit 0 on the second run (371 files, 9,200 passed, 3 skipped). The first run exited 1 on nine 5-second timeouts, all in `hostSettings.test.tsx`, at a machine load average of 58; that file alone passed 16 of 16. The load-sensitive file `docs/next-steps.md` already names.
- **Tests**: `pnpm --filter desktop test` · the same tree · exit 0 (26 files, 328)
- **Tests**: `pnpm run check-context-budget` · the same tree · exit 0
- **Review** (a fresh-context reader on a different model, read-only): every sentence of the first draft checked against the code — nine of ten changed, each to the reviewer's replacement, because the draft over-claimed (a change is installed UNCHECKED when no verdict can be reached; the in-place swap restarts the app and clears unsaved input; "one version" holds for an app that already existed; "saves what works" only when edits were made and pass; "removes keys" claimed more than the scrub does; the notice appears where an attempt was detected). One line added for the Mac (a script error may be reported without its message). Form, voice and the public-docs constraints: nothing found. The plan: corrected in six places (above all: publish with the PRINTED command, never a second run of the script, and pin the tag with `--target`).
- **The owner's answer to Q2.1**: "1" — test first (recorded under the question).
- State: nothing is built, signed or published; `latest.json` serves 0.1.4.
- Next step: this branch's PR (the notes and this file); merge on green CI; prepare the build worktree; hand the owner the build command.

### 2026-12-22 — conductor — the public-scrub check run early: one rename; everything green on the renamed tree
- Done: the scrub check run over this tree (Decisions): 27 violations, one cause, fixed by renaming the sink's draft-opening function to `openDraft` in ten files. After the rename: the scrub reports OK.
- **Tests**: `pnpm --filter playground exec tsc -p tsconfig.test.json` · this tree · exit 0
- **Tests**: `pnpm run check-context-budget && pnpm run check-website-sync && pnpm run check-threat-model && pnpm run check-release-desktop` · this tree · exit 0
- **Tests**: `pnpm --filter playground build && pnpm --filter playground test` · this tree · exit 0 (371 files, 9,200 passed, 3 skipped)
- **Tests**: `pnpm --filter host build && pnpm --filter host test` · this tree · exit 0 (30 files, 814)
- **Tests**: `node scripts/check-host-kit.mjs` · this tree · exit 0 — 2,899,392 B of 3,400,000 (the notes entry rides in the page)
- **Tests**: `pnpm --filter desktop test` · this tree · exit 0 (26 files, 328)
- **Tests**: `pnpm --filter playground exec playwright test e2e/proven-updates.spec.ts --trace off` · this tree · exit 0 (20 passed)
- State: slice 1 is ready for its PR (the rename, the notes, this file). Nothing is built, signed or published.
- Next step: PR; merge on green CI; slice 2.

### 2026-12-23 — conductor — slice 1 merged; the build worktree prepared; the owner's commands
- **Slice 1**: PR #230 — CI green at the first try (`workspace` 10m13s, `desktop-shell (macos-latest)` 5m7s); squash-merged at its checked head as `a518765` (2026-12-23T00:02:16Z). `main` now carries the 0.1.5 notes and the rename.
- **The build worktree** is this one (`/Users/jeetu/SnugProtocol/snug-desktop-v0.1.5`), its branch restarted from `origin/main` (`a518765a4d33572bb20b731ff6f1d66657fc8960`): `pnpm install --frozen-lockfile` exit 0; `pnpm -r --filter "./packages/**" build` exit 0; no `apps/desktop/.env*`; both Rust targets installed; the updater key file is present under `~/.tauri`; exactly one "Developer ID Application" identity in the keychain; `gh` is logged in; no `apps/desktop/release-out` and no `src-tauri/target` (a cold build). The three version declarations still say 0.1.4 — the script writes 0.1.5.
- **Handed to the owner** (his answer to Q2.1: test first):
  1. Build, sign, notarize, do NOT publish: `cd /Users/jeetu/SnugProtocol/snug-desktop-v0.1.5 && node scripts/release-desktop.mjs 0.1.5` — asks once, hidden, for the app-specific password of the Apple ID the script takes from `git config user.email`.
  2. Walk `apps/desktop/release-out/Snug.dmg` (Plan step 4).
  3. Publish the SAME staged files: `cd /Users/jeetu/SnugProtocol/snug-desktop-v0.1.5/apps/desktop && gh release create v0.1.5 --repo snugprotocol/snug --title "Snug desktop v0.1.5" --notes "See desktop-releases.json / the in-app release notes." release-out/<the five staged files, exactly as the script's last lines print them> --target a518765a4d33572bb20b731ff6f1d66657fc8960` — the script's printed command with `--target` added. Never a second run of the script.
- State: nothing is built, signed or published; `latest.json` serves 0.1.4.
- Next step: after the owner publishes — verify from the release, then the record PR (the bumps committed from this worktree).

### 2026-12-23 — conductor — the owner's first build stopped at the disk image: Finder does not answer scripts on this Mac
- **What the owner ran**: Plan step 3 (`node scripts/release-desktop.mjs 0.1.5`). It ended `failed to bundle project: error running bundle_dmg.sh`.
- **What is on disk** (read, nothing rebuilt): the three version declarations and `Cargo.lock` say 0.1.5 (the script wrote them); `…/bundle/macos/Snug.app` is built, signed with the Developer ID identity at 16:42:25 local and `stapler validate` accepts it — so the build, the app's signing and its notarization all WORKED; the disk-image script started at 16:42:58, left a read-write temporary image last touched at 16:45:07, and no final image under `…/bundle/dmg/`. Nothing was staged; nothing was published; `latest.json` still serves 0.1.4.
- **Cause, as far as it can be shown**: Tauri's disk-image script (create-dmg) makes the image, mounts it, and asks FINDER by AppleScript to lay out its window; if that fails the script exits (its line "Failed running AppleScript"). The two minutes between the script's start and its last write are the time an Apple event to Finder takes to time out. And Finder does not answer now: from Apple Terminal, `osascript -e 'tell application "Finder" to get name of startup disk'` under a 12-second limit answers "Finder got an error: AppleEvent timed out. (-1712)". Finder has been running for 34 days. Not shown: the owner's terminal lines above the error (the system log kept nothing for that window), and whether a consent dialog ("Terminal wants access to control Finder") is waiting on screen — the permission store cannot be read from here.
- **Done by the conductor**: the leftover temporary image removed from the build output (it was not attached). Nothing else touched; Finder was NOT relaunched (that would stop any copy in progress — the owner's to do).
- **Handed to the owner**: answer any dialog on screen; relaunch Finder; check Finder answers (the one-line probe); run the same build command again (the Rust build is now warm). Fallback if Finder still will not answer: the same command with `CI=true` in front — this Tauri version then passes `--skip-jenkins` to the disk-image script (read from the tool's own binary: `TAURI_BUNDLER_DMG_IGNORE_CI`, `--skip-jenkins`), which skips only the Finder layout; the image is complete and signed the same way but opens as a plain window. The release script itself does not read `CI`.
- For the record PR's next-steps: the release script should check that Finder answers before it starts a twenty-minute build, and say so if it does not.

