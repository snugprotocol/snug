# Snug — Architecture

An index. The text is in the pages under `architecture/`. When planning, read
[Components](architecture/components.md), the [Dependency graph](architecture/dependency-graph.md) and the page
for the area you touch, not all of them. New text goes on the page for its area; a new page needs a row here.
Budgets, graded by `pnpm run check-context-budget`: 8 KiB for this index, 24 KiB a page.

| Page | Sections | Load when the task touches |
|------|----------|----------------------------|
| [status](architecture/status.md) | Status | what is implemented and what each wave added: lean runtime turns, intent-routed data chat |
| [components](architecture/components.md) | Components; External dependencies; North-star | any structural change (read when planning) |
| [dependency-graph](architecture/dependency-graph.md) | Dependency graph | choosing which packages and checks a change must run (read when planning) |
| [connections](architecture/connections.md) | Who may propose a connection (the trust ladder); Token-claim connections, Ledger, open-url | connections, credentials, consent to connect |
| [host-kit](architecture/host-kit.md) | Host kit — the third shell | `apps/host`, the single-file runner page |
| [binding-b](architecture/binding-b.md) | The local host process (Binding B); Bindings and brains are two axes | `apps/host-mcp`, the plugin, brains and the brain registry |
| [desktop](architecture/desktop.md) | Desktop shell; distribution and updates; desktop-aware auth; the ChatGPT plan | `apps/desktop`, releases, LAN providers |
| [linked-device](architecture/linked-device.md) | Linked-device helpers and the host live pump; on-demand helper distribution | helpers that bridge a device or account |
| [app-runtime](architecture/app-runtime.md) | Per-app model selection; Build thread sessions; A change asked for in chat is a transaction | the builder chat, build turns, app versions, model picks |
| [sharing-and-feedback](architecture/sharing-and-feedback.md) | Feedback channel and the hubAuth gate; App sharing | sharing an app, the share relay, feedback |
| [scheduled-tasks](architecture/scheduled-tasks.md) | Scheduled tasks: the engine, *Ask*, the honesty seat | the scheduler |
| [scheduled-tasks-runs](architecture/scheduled-tasks-runs.md) | Scheduled tasks, continued: *Run*, the proposal ladder, desktop notifications | scheduled runs, enabling a schedule |
| [access](architecture/access.md) | Access between apps: the scoped read, the engine, consent, version drift | one app reading another’s tables |
| [access-doors-and-wire](architecture/access-doors-and-wire.md) | Access between apps, continued: policy and service, the wire ops, host-native jobs | access frames, spec 1.1 → 1.2, jobs with tools |
| [access-writes-and-discovery](architecture/access-writes-and-discovery.md) | Access between apps, continued: the task write authority, own writes, discovery, declarations | writes across apps, the chat changing another app |
