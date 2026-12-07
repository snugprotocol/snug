### 2026-12-07 — slice 4 (opus/medium)
- **Changed**: new `docs/decisions/0080-slice-loop.md` (Context, seven-point Decision, Alternatives, Consequences; the stop list is linked by anchor, not restated). Added the 0080 index line to `docs/decisions/README.md`.
- **Amended ADRs** (status line only, ADR-0027 rule; index lines given a status):
  - **0001**: the process. Verification and the merge are no longer a human beat. The PROCESS.md intro "humans own … verification" and Gate 5 "AI first, human second" derive from it.
  - **0041**: §2 "the user selects legs per merge at `/close-session` … under direct human control". The agent now picks the legs from the diff (D6).
- **Checked, not amended**:
  - 0058 has no human-merge or leg-selection rule. 0080 relies on its required CI.
  - 0047, 0054, 0064 and other "explicit ask" release rules stay, as stop-list items 1 and 3 (D7).
  - "Owner approved the plan" in 0004–0079 status lines records history, not a standing rule.
  - The "human review" in 0017 and 0022 is about product templates, not process.
  - 0027's retirement rule is unchanged.
- **Tests**: `node scripts/check-context-budget.mjs` · tree s4 HEAD · exit 0
- **Tests**: `git diff 174f937 --stat` → only `docs/decisions/{0001,0041,0080,README}` + this side file
- **Tests**: `git diff 174f937 -- docs/decisions/0001* docs/decisions/0041*` → one status line each
- **Deviations**:
  - The brief's `git diff d35bd01 --stat` also lists slices 1–2, which merged after d35bd01. The check was run against this sub-branch's base, 174f937.
  - 0041's status is a multi-line block. The amendment is appended to its last status line, so only that line changes.
  - The 0001 index line now also names the earlier 0027 amendment, which was missing.
  - ADR-0080 carries an `Amends:` header line. The template has none; it follows 0076/0077 practice.

### 2026-12-07 — slice 4 verifier (sonnet/medium)
PASS

1. No gaps. Check 1: ADR-0080 has Status/Date/Task, Context, Decision, Alternatives, Consequences (32 lines, 4.8 KB). Decision points 1-7 cover fresh agent per slice, model/effort with ceiling and fallback, sequence or parallel, thin conductor, stop list (linked by anchor to PROCESS.md, not restated), merge on green CI, High-tier fresh-context plan review, and an `Amends:` line (0001, 0041).
2. Check 2: 0001 and 0041 each change one status line only. Both are justified: 0001 for the human-merge process, 0041:47 "direct human control" for the leg selection. In the grep of docs/decisions, "owner approved the plan" in 0018/0019/0026/0028/0029/0038/0039/0061/0065/0068/0078 is history, and "human review" in 0017/0022 concerns product templates. 0076:125 (owner pushes the spec) stays as stop-list item 1 or 3. No missed amendment.
3. Check 3: README 0080 line sits in order after 0079. The 0001 and 0041 annotations match their files.
4. Check 4: `node scripts/check-context-budget.mjs` exits 0.

Nits: (a) 0041's amendment is appended inside a long status block, so its README annotation is the more visible one. (b) The `Amends:` header is not in the template, per the builder's deviation note.
