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
