---
description: Resume a task (yours or a teammate's) from its saved state
---

Argument: the task's id, or a part of it. The only stops are the [stop list](../../docs/engineering/PROCESS.md#when-the-agent-stops-for-the-owner).

1. **Find it**, from any checkout: `docs/tasks/active/` here; else its branch (`git branch -a --list '*<id>*'`; those that end in `-s<k>` are slices of it) and worktree (`git worktree list`; missing: `git worktree add <main checkout>-<slug> <branch>`, then `pnpm install`). Several match: take the clearest and say which. Work in that worktree.
2. **Read the state**: `pnpm brain task rows <id>`, then `task.md`, and the record `s<k>.md` of the slice you continue; no other slice's.
3. **Check it against the branch**: `git status`, `git log --oneline main..HEAD`, `git diff main...HEAD --stat`, and `pnpm test:affected`.
4. **Say** where the task stands: what was done last, what is next, what the tests say, and anything in the diff that no record explains. Write that last part under Decisions before going on. This waits for no reply.
5. **Go on.** Taking over: put your developer's name in the **Owner** line. If this session planned the task, print the start line (`cd <worktree>`, then run-slices with the id) and end. Slices open: follow `brain/commands/run-slices.md`. Otherwise continue test-first, and close with `brain/commands/close-session.md`.

**A task that is one file**, `docs/tasks/active/<id>.md`, is older than the task folders, and `pnpm brain task` does not read it. Read its header, plan, slices table and last two journal entries. Take its open slices one at a time and in order, each with a fresh agent where your tool can start one, on the model and effort of its row; then run the test commands its entry names yourself, once, and write the result down: there is no ledger. At medium and high risk a fresh verifier then judges it (Gate 5), and a FAIL is fixed before the next. The briefs of `brain/commands/run-slices.md` fit, with the task's file for `task.md` and the records. Keep its table and journal by hand, in the form they have. To finish it, run the full suite and review the diff, then add its line to `docs/tasks/done/INDEX.md` and delete the file in the same pull request.
