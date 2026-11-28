# Code map — `apps/server`

Part of the [code map](../code-map.md). One row per concept: what it is, where it lives, which tests cover it.

| Area / concept | Location | Tests |
|---|---|---|
| **Reference backend**: /invoke SSE + model override, C1 boundary, artifact cache, Google OIDC + sessions/CSRF + `picture` claim, /userdb CAS endpoints incl. revision-on-412, static hosting, fail-closed config, 30-min lifetimes + `step` progress events, prompt caching on the builder path only, `done` SSE carries `stopReason`; a `responseSchema` envelope is never bound by the contract's `maxOutputTokens` | `apps/server/src` ✅ | `apps/server` vitest (126) |
