# Code map — `apps/share-relay`

Part of the [code map](../code-map.md). One row per concept: what it is, where it lives, which tests cover it.

| Area / concept | Location | Tests |
|---|---|---|
| **The share relay** (ADR-0064): one Worker + R2, blind — server-minted ids, size cap, expiry = the uploader's closed-set choice (`?expires=` 1d, 7d or 30d, default 7d) under the `TTL_DAYS` ceiling (refused above it, never clamped) enforced at read (an expired read deletes), hashed revoke tokens, CORS allowlist, bodiless 404s; `deploy-relay.mjs` refuses a config that grew a second binding and `ratelimit [--apply]` writes the WAF per-IP rule through the rulesets API (`CLOUDFLARE_WAF_TOKEN`, plan-clamped); the relay origin is a pinned build invariant in `deploy-web.mjs` and `release-desktop.mjs`, and `apps/desktop/vite.config.ts` defaults it for `tauri dev`; runbook `docs/runbooks/deploy-share-relay.md` | `apps/share-relay/{handler,worker}.mjs` · `wrangler.jsonc` · `scripts/deploy-relay.mjs` ✅ | `apps/share-relay/handler.node-test.mjs` · `scripts/deploy-relay.test.mjs` (root `check-deploy-relay`) · `shareRelayDefault.test.ts` |
