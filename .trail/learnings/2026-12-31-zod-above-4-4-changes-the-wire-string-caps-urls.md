---
title: "zod above 4.4 changes the wire: string caps count code points, URLs lose tab/CR/LF, instants need seconds"
author: Jeetu
date: 2026-12-31
branch: fix/TASK-20261231-hardening
touches:
  - packages/protocol/package.json
  - packages/protocol/src/instant.ts
  - packages/protocol/src/__tests__/instants-and-urls-stable.test.ts
  - apps/playground/src/agent/accessWriteCard.ts
  - apps/playground/package.json
  - apps/server/package.json
  - pnpm-lock.yaml
  - packages/runner/src/host.ts
---

## Decided
- zod is pinned to exactly `4.4.3` in `packages/protocol`, `apps/playground` and `apps/server`. The advisory GHSA-mrhx-c7xc-m3w5 (fixed in 4.6.6) stays open: the fix cannot be taken without changing what the protocol accepts (C3). Measured on 2026-12-31 with 4.4.3, 4.6.6 and 4.6.7 side by side (4.6.4 has the same length change):
  - `.max(n)`, `.min(n)` and `.length(n)` on a string count Unicode code points on zod 4.6, not UTF-16 units (`v4/core/checks.js`, `util.codePointLength`). Every capped string seat admits up to twice the text. On a published frame: `snug:app-announce` with a family emoji as `iconEmoji` (cap 8; 11 units, 7 code points) is MALFORMED on 4.4.3 and accepted on 4.6.7. The exported JSON Schemas do not change (`maxLength: 8` either way), so `schemas-stable.test.ts` cannot see it. No string seat uses `.min(n >= 2)` or `.length`, so the change only widens.
  - `z.iso.datetime()` requires seconds on 4.6: refuses `…T10:00Z`, changes the pattern in `schemas/access-response.json`.
  - `z.url()` returns the text without any tab, CR or LF on 4.6 (4.4.3 returns it as written). With `.max(300)` chained after it, the cap is then counted after the deletion.
  - `z.toJSONSchema` adds `format: "starts_with"` for `.startsWith()`; no published schema has one.
  - Refusals carry other issue lists: an over-`max` array stops before its elements, refinements run after `unrecognized_keys`.
- The instant no longer follows zod: `packages/protocol/src/instant.ts` states the 4.4.3 pattern with `z.stringFormat('datetime', rule)`. Same accepted set, same schema bytes, on 4.4.3 and on 4.6.7. Its refusal issue has no `origin` and no `pattern` key; the message is the same.
- `packages/protocol/src/__tests__/instants-and-urls-stable.test.ts` holds the three behaviours as rows measured on 4.4.3. Run against zod 4.6.7 with today's source, exactly 28 rows fail: 23 URL seats and 5 string caps; no instant row and no schema file.
- How to compare two zods without touching the tree: copy `packages/protocol/dist` into two scratch folders, each with `node_modules/zod` linked to `node_modules/.pnpm/zod@<v>/node_modules/zod`, import both in one node process and feed every exported schema the same inputs. 759,000 generated inputs over the 69 exported schemas found the emoji cap; no test in the repo did.

## Tried and ruled out
- `^4.6.6` with the wire unchanged. The instants can be held (above) and the URL cap can be held (`z.string().trim().max(300).pipe(z.url(…))`), but the string caps cannot: there is no zod setting for the measure, and restating every string cap in UTF-16 units while still emitting `maxLength` is a rewrite of the protocol's source of truth, with `apps/server/src` outside the slice.
- `z.iso.datetime({ pattern })`: both zods' sources honour it (`def.pattern ??`), which would keep the issue shape, but `pattern` is omitted from the parameter type. Not run. `z.stringFormat` is the public call.
- A non-frozen `pnpm install` after pinning `4.4.3`: it also moves `@astrojs/sitemap`'s zod from 4.6.7 down to 4.4.3. Edit the three `specifier:` lines of `pnpm-lock.yaml` by hand and check with `pnpm install --frozen-lockfile`.

## Watch out
- `apps/whatsapp-sidecar/helper-tree.mjs` passes the protocol's zod range to a fresh `npm install`. With `^4` the next helper release would have shipped zod 4.6.7 and its accepted sets; the exact pin is what stops that.
- On zod 4.4.3 an array's `.max()` runs after every element is parsed (`v4/core/schemas.js`, `$ZodArray`), so it does not bound the issue list. Only a size cap before the parse does.
- A frame from an app iframe has no such cap: `packages/runner/src/host.ts` `onMessage` calls `parseFrame(event.data)` directly; `frameWithinLimits` is applied after the parse and on outbound frames. `parseFrame` also picks host-direction schemas (`db-response.rows`, `access-response.grants`: arrays with no `.max`) before `host.ts` drops them.
- Adopting zod 4.6.6 or later is a protocol change with its own task: decide the measure of a string cap (the JSON Schema keyword `maxLength` already means code points) and the URL output, through SPEC_SYNC.
