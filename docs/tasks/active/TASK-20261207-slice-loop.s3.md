### 2026-12-07 — slice 3 (sonnet/medium)

**Changed.** `.claude/commands/{start-task,pickup,adr,handoff,close-session}.md` rewritten per request §3. Each points at `docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner` and carries no stop. start-task: bind id / search / create with no confirmation, item-4 questions only (one batch), Slices table with model/effort capped at the session's model, commit, Status `in-progress`, print plan ≤ 15 lines without waiting, then `/run-slices`; risk-tier escalation and ADR-0079 reading list kept. pickup: no confirmation, lost-context check kept, runs `/run-slices` if rows are open. adr: approval step dropped, ADR-0027 status-line rule added. handoff: no stop; summary mentions Slices rows and next ready row. close-session: AskUserQuestion removed (legs from the diff, D6); dormant-Actions premise replaced with ADR-0058 (CI live, required checks, PR ruleset); merge after `gh pr checks --watch` green then `gh pr merge --squash`; red gate fixed in-branch, stops only under item 2. `model:` pin, journal/lessons/docs/memory/retire/return-to-main/closing sentence kept.

**Checks.**
- `node scripts/check-context-budget.mjs` (slice worktree) — exit 0, 35 targets OK.
- `grep -n -i -E 'STOP|approv|confirm|wait for|sign-off|on confirmation|AskUserQuestion' .claude/commands/{start-task,pickup,adr,handoff,close-session}.md` — surviving hits, all pointers or "not a stop":
  - adr:7, pickup:7, start-task:7, handoff:7, close-session:17 — pointer to the stop list.
  - adr:7 "needs no approval"; start-task:13 "not approved" — says there is no approval.
  - pickup:11 "No confirmation is needed; stating it is not a stop"; start-task:9 "No confirmation either way"; close-session:93 "No confirmation is required" — explicit non-stops.
  - start-task:10 "item 4 questions" — stop-list item 4.
  - start-task:14 "Do NOT wait ... not a stop" — explicit non-stop.
  - close-session:34 "Stop ... item 2" — stop-list item 2.
  - close-session:92 "Wait for CI" — waiting on CI, not on the owner.
  - close-session:100 "Confirm the merge landed" — verification, not owner confirmation.

**Deviations.** None of substance. In close-session the leg list also maps `release` to release config/script changes (the old text had no diff rule for it).

### 2026-12-07 — slice 3 verifier (opus/medium)
PASS

Checks 1–7 hold against request §3, AC4, the S3 bullet and D1/D3/D4/D6. Each of the five commands points at `PROCESS.md#when-the-agent-stops-for-the-owner` (the anchor exists at PROCESS.md:11). Every grep survivor is a pointer to the list, an explicit non-stop, item 2 (close-session:34), item 4 (start-task:10), a wait on CI (:92) or a verification step (:100). No constraint was dropped: C1/C2 auto-escalation, ADR-0079 reading list, TDD test-first, spec-sync, never weakening a test, never pushing to main, journal, lessons, docs, memory, retire-before-commit, the budget gate, return to main, the closing sentence and the `model:` pin are all still there.

Nits (not failures):
1. start-task.md:13 says "Commit the plan and set Status to in-progress". Status should be set before the commit, or the commit misses it. Reorder the words.
2. close-session.md:94: after a red CI check is fixed and pushed, the text does not say to watch CI again before merging. It is implied, but state it.
3. close-session.md:28: the new `release` leg rule ("release config or scripts") has no source in the old text. The builder notes this as a deviation, and it is harmless.
