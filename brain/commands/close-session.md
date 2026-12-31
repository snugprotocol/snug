---
description: Close the session (Gate 6) — checks, records, docs, pull request, merge
---

Argument: the task, if it is not the one in hand. Every step applies; never push to `main`; no task for this session: say why, and if code changed, make one now (`pnpm brain task new`). The only stops are the [stop list](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner). As the close-out of run-slices, leave out steps 8 and 9.

1. **Review.** If the task ends here: your tool's code review, or a fresh agent (`pnpm brain route --tier <tier> --role review --ceiling <your own model>`), over `git diff main...HEAD` and `task.md`, one area at a time and the seams between them. Fix what holds; note what you reject, and why.
2. **Lessons.** A surprise, a wrong assumption, a trap: one bullet on its page under `docs/lessons/`, the rule in bold, where it bit, the date. Sharpen the bullet that is already there rather than add a second. None: say so.
3. **Docs.** Correct what no longer holds: architecture, the code-map page of each package touched, conventions, glossary, `docs/next-steps.md` (dated; take out what shipped). An ADR if something was decided. If `packages/protocol` changed: `docs/spec-changelog.md` and the spec-sync step. A changed source of the website: `brain/commands/sync-website.md`. If your tool keeps a memory of its own, leave no task status in it.
4. **Checks.** `pnpm run check-context-budget`: if red, shorten the page or split it, never raise a budget. Commit by file name, others' changes left out. Then, on that commit:
   - the task ends here: `pnpm run gate:local --legs=workspace,smoke,<others>`, the others being what `pnpm brain affected` names beside those two, then `pnpm test`;
   - it goes on: `pnpm test:affected`.

   Red: fix it on the branch and run again; never delete or weaken a test.
5. **Record**, in `s<k>.md` of the slice in hand: what changed, the test lines, deviations, and the gate's verdict word for word, the legs it did **not** run included. In the last slice's, this line too. Commit.

       - **Full suite**: `pnpm test` · tree <sha> · exit 0
6. **Retire**, if the task ends here: `pnpm brain task close <id>`, commit, `pnpm brain task retire <id> --line "<title> · PR · ADRs · <outcome>"`, commit. This is before the merge: afterwards it would need a pull request of its own. If the task goes on: `pnpm brain task set <id> --status in-progress` and the one next step in the record, under `## Handoff` when the slice is half done.
7. **Pull request.** Push the branch and open it, with the gate's verdict in its body, what was not verified included.
8. **Merge**, if the task ended: wait for `gh pr checks <pr> --required`; green: `gh pr merge <pr> --squash`, no confirmation needed. Red: fix it on the branch, never by weakening a test or a workflow, and run `pnpm test` again on the new head before the merge: CI does not run `check-brain`. Report a conflict or a network error plainly. If you have a Linear tool, set the issue that names the task id to completed.
9. **Back to main**: `git switch main && git pull` in the main checkout; the merge is there and the tree is clean.

End with: **"Nothing about this session's state exists only in this chat."** Make it true first.
