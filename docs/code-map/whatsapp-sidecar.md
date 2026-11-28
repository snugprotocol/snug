# Code map — `apps/whatsapp-sidecar`

Part of the [code map](../code-map.md). One row per concept: what it is, where it lives, which tests cover it.

| Area / concept | Location | Tests |
|---|---|---|
| **Telepath linking & background sync** (ADR-0037): QR linking (`beginDeviceLink` polls `/pair/qr`); contact names ranked by tier (contact > verified > push) and `chatDisplayName` in the app; avatar lookups through a limiter; `createThreadCache` persists the thread store + history state atomically beside the session keys; the helper resumes a completed pairing at boot (`isResumableStore`) and the shell autostarts it; a background roster sweep with backoff feeds the names directory and the header's sync capsule. **Helper singleton**: `watchParent` exits when the ppid changes, and the shell reaps a stale helper before spawning (`stale_helper_verdict`) | `apps/whatsapp-sidecar/src/{thread-cache,thread-store,baileys-socket,parent-watch,cli}.ts` + `apps/desktop/src-tauri/src/sidecar.rs` (+ `lib.rs` setup hook) + `apps/playground/src/{state/connectionWizard.ts,state/sidecarLive.ts,run/RunHeaderActions.tsx,connections/ConnectionWizardSheet.tsx}` + `examples/whatsapp/app.html` ✅ | whatsapp-sidecar `thread-cache` (8) / `baileys-socket` (12) / `thread-store` (+9) / `message-mapping` (+3) / `parent-watch` (6) · cargo (+3; +8 orphan-reap) · playground `linkedDeviceWizard` (+4) / `linkedDeviceSheet` (+3) / `sidecarLive` (+7) / `runHeaderIcons` (+4) · examples `whatsapp-analysis` (+5) |
| **Self-healing WhatsApp auth store**: `createFileAuthState` replaces Baileys' `useMultiFileAuthState` in the same on-disk format — unique-tmp + fsync + rename at 0600, trailing-garbage salvage healed in place (`salvageParse`, shared with `isResumableStore`), unsalvageable files quarantined under a content-hash name and never deleted (`creds.json` by copy), only ENOENT means absent; persist failures log and continue. The socket's logger has a `warn` floor | `apps/whatsapp-sidecar/src/{auth-state,baileys-socket}.ts` ✅ | whatsapp-sidecar `auth-state` (16) + `baileys-socket` (+2) + `session-reset` (+1) |

## See also — rows on other pages that touch this package

- App delete → [db.md](db.md)
- On-demand helper download → [desktop.md](desktop.md)
- Linked-device connections + the WhatsApp sidecar → [protocol.md](protocol.md)
- Telepath: sidecar surface v2 + the host live pump + doc ingestion → [protocol.md](protocol.md)
