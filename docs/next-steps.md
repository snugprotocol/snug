# Snug — Next Steps

Dated backlog of OPEN work only (ADR-0027: shipped/superseded history lives in git, `docs/spec-changelog.md`, and `docs/tasks/done/INDEX.md`). Append with a date; prune on every touch; work happens in task files.

---

An index. The items are in the pages under `next-steps/`, by area; load the page for the area you touch, not all of them.
A new item goes on the page for its area, under *Now / next* or *Later / parked*; a new page needs a row here.
Code and docs cite an item by its date: `grep -rn "2026-08-18" docs/next-steps/` finds it. Before pruning an item, search the repo for a citation of it.
Budgets, graded by `pnpm run check-context-budget`: 8 KiB for this index, 24 KiB a page.

| Page | Load when the task touches |
|------|----------------------------|
| [builder](next-steps/builder.md) | builder turns, the text workspace, the rehearsal, the held draft |
| [playground](next-steps/playground.md) | the data chat, Settings, the wizard's inferrer, small UI and copy, the SDK's types |
| [brains-and-models](next-steps/brains-and-models.md) | the Claude key, the ChatGPT plan, the demo brain, the in-browser model |
| [access](next-steps/access.md) | one app reading or changing another's tables, the undo journal, discovery |
| [scheduling](next-steps/scheduling.md) | the scheduler, delegated runs, unattended writes and standing approvals |
| [connections-and-starters](next-steps/connections-and-starters.md) | the connection wizard, provider entries, OAuth, a starter app or its release |
| [host-bindings](next-steps/host-bindings.md) | the brain registry, the local page's sign-in, the owner's walks of the bindings |
| [local-host](next-steps/local-host.md) | `apps/host-mcp`, the plugin and its marketplace |
| [host-kit](next-steps/host-kit.md) | `apps/host`, the artifact page, the tool-free brain |
| [desktop-and-helpers](next-steps/desktop-and-helpers.md) | `apps/desktop`, a release, LAN access, the WhatsApp helper |
| [website-and-sharing](next-steps/website-and-sharing.md) | `apps/website`, a deploy, the share relay, feedback links |
| [launch](next-steps/launch.md) | the public repos, legal pages, organization accounts, the spec's publication |
| [process-and-tests](next-steps/process-and-tests.md) | CI, the gates, flaky or slow tests, dependency alerts |
| [security](next-steps/security.md) | the reference server, untrusted imports, the threat model's follow-ups |
