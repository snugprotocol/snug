## Feedback channel + the hubAuth gate (TASK-20260822, ADR-0052)

**There is no hosted feedback receiver, and that is the decision, not a gap.** ADR-0013's
zero-endpoint claim keeps its strongest form through launch: in-product feedback is
**prefilled GitHub deep-links** — inline "report this" affordances inside the error
surfaces that already render (build failure, wizard connect-error, run install/export
failures, boot load-failure), one quiet header menu + a Settings card (bug / feature /
open feedback), all assembling issue-form field-id prefills or a Discussions composer
(`src/feedback/`, URLs single-homed in `config/site.ts`). Because a prefilled URL
transmits its query string ON OPEN, every path shows an in-product preview of the exact
fields first and navigates only on confirm (desktop rides the system opener); error text
passes a pattern-based credential-shape scrub BEFORE assembly (patterns, deliberately not
credential-store knowledge — a new reader of `snug_secrets` for a non-custody purpose was
refused), and the required `repro` form field is left empty on purpose so GitHub's own
validation asks the reporter for the reproduction. A hosted anonymous channel (Worker+D1
design, first ADR-0052 draft in git history) is parked to 1.1, evidence-gated. Ratings
(👍/👎) were cut with it.

**Sign-in is hidden structurally.** `capabilities.hubAuth` (optional platform seat,
absence = off) gates the `/auth/me` probe itself — the default build never fires it and
pins `unavailable`, so a static host answering 401 can no longer conjure the sign-in
button; web builds opt in with `VITE_SNUG_HUB_AUTH=1` (runbook updated, incl. the
measured caveat that server login gates `/auth/*` + `/userdb` only, never `/invoke`).

## App sharing — a shared app is a starter that travels (TASK-20260904, ADR-0063 / ADR-0064)

An owned app's run header carries a **share** control (between the connections door and the theme toggle). It opens a sheet that builds a `snug-app-bundle/1` — strict JSON, still a `.snug` file: the app's identity, the **current** version's html, its runtime contract, the registered schema as `CREATE …` DDL (structure, never rows), the wiki docs the sharer ticks (each with size and first line; `memory` off by default — it is what the app learned about the user), and every non-revoked connection's **requirement half** (a registry-known provider travels as the bare borrower so the recipient's registry substitutes its own pinned seats; a `lanHost` row exports without the sharer's collected address). Nothing personal has a seat: no secrets, grants, versions, chat, data rows or settings — the C1 test is a byte scan. A credential-shaped literal raises a named warning with "share anyway" (the sharer owns the code; the share scan is a third mode of the single-homed `credentialShapes`, digit-guarded so the shipped starters pass).

**Two transports, one bundle.** The attachment path has no server: download through the one `downloadBlob` dispatch (or the OS share sheet where `navigator.canShare` allows — AirDrop on a Mac), receive by double-click (the desktop's one Rust delivery is unchanged; the platform seat is now `onOpenSnugFile` and a TS dispatcher sniffs the FIRST BYTES — SQLite / `SNUGENC1` / `{` — so a bundle can never reach the replace-your-file confirm and a user file can never land on the shelf) or by Settings → **add shared app** (both pickers sniff and point at each other). The link path (phase 2) encrypts the same bytes in the browser (AES-256-GCM), uploads the ciphertext to the **blind relay** — `apps/share-relay`, a Cloudflare Worker + R2 bucket, the one hosted endpoint since ADR-0013, deployed only by `scripts/deploy-relay.mjs --deploy` on an explicit ask (runbook `docs/runbooks/deploy-share-relay.md`) — and puts the key in the URL fragment: `https://playground.snugprotocol.org/s/<id>#<key>`. The `/s/:id` page strips the fragment, fetches, decrypts and opens the preview FROM MEMORY; on a macOS browser it offers **open in Snug for Mac** (the `snug://s/<id>#<key>` scheme, delivered through `tauri-plugin-deep-link`'s own seats — a URL is data, not a read capability, so there is no allowlist command). The sharer's link records split by sensitivity: `shareLink:<appId>:<id>` in settings, the revoke token + key in `snug_secrets` under `share:<id>`.

**The receiving side reuses the starter machinery.** A received bundle sits on the **"shared with you"** shelf between "your apps" and "starter apps" (`share/sharedInbox.ts`: memory-first — persisted as `sharedApp:<bundleId>` only on an explicit act, an opened file or "keep"; the 13th is refused with a note, never evicted; `bundleId` is recomputed from the bytes). Its card opens `/run/shared--<bundleId>` — read-only like `starter--<folder>` (`isUnownedId` is the one predicate for the branches both share), opening on a docs tab that shows the bundle's docs and "what this app tells the AI" as text, and running **without the LLM transport** until "run with AI" is armed (a consent-gate transport answers `CONSENT_REQUIRED`; a starter keeps the real transport). **Install** is the starter chain under the `shared` provenance — `installAppFromBundle` in packages/db: `installApp` on `share:<lineage>` (a UUID-charset field, so a bundle can never spell `starter:<folder>` and `starterDeclaration`'s vouch is unreachable), v1 pinned, contract, DDL replay (a failure removes the half-made app), docs absent-only through the same `seedDocsAbsentOnly` starters use, and every connection through `putDeclaredConnection(…, 'shared')`, where the composition root's injected gate runs the borrow ban; a refused slot is dropped with a note, never the install. A later bundle of an installed lineage is detected by **identity** (`sharedBundle:<appId>`), and the installed app's header offers "update · keeps your data" — ADR-0045's act with a bundle as source. `CONNECTION_PROVENANCES`/`ADMISSION_CHANNELS` gained `shared` with **no `USERDB_SCHEMA_VERSION` bump** (a write-time enum widening; a bump would have stranded every fielded v6 hub). Threat surface: `docs/security/threat-model-delta-app-sharing.md` (model v3.1, R-34..R-38).
