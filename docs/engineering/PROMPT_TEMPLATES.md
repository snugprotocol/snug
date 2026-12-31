# Snug — Prompts

Each workflow is one playbook in [`brain/commands/`](../../brain/commands/), written for any agent tool. The process they carry out: [PROCESS.md](PROCESS.md).

| To | Playbook |
|---|---|
| plan a new task (Gates 1 and 2) | [`start-task`](../../brain/commands/start-task.md) |
| run a planned task's slices to merge, in a fresh session (Gates 3 to 6) | [`run-slices`](../../brain/commands/run-slices.md) |
| resume a task | [`pickup`](../../brain/commands/pickup.md) |
| leave a task for someone else | [`handoff`](../../brain/commands/handoff.md) |
| check, record, open the pull request and merge (Gate 6) | [`close-session`](../../brain/commands/close-session.md) |
| record a decision | [`adr`](../../brain/commands/adr.md) |
| learn an area and correct its map | [`learn`](../../brain/commands/learn.md) |
| bring the website's derived pages back in line | [`sync-website`](../../brain/commands/sync-website.md) |

Where a tool offers them as commands, use its form (`/start-task <what>`). In any other tool the prompt is one line:

```
Read brain/commands/<name>.md and follow it. Its argument: <what you would type after the command>.
```

The commands a tool offers are generated from the playbooks: change the playbook, then `pnpm brain shims --write`. `pnpm brain doctor` tells you when a file in your own tool folders has the name of a playbook and may run in its place.
