---
description: Bring the public website's derived pages back in line after a docs, spec or whitepaper change
---

Argument: what changed, if you know. `apps/website/docs-sync.json` maps each derived page to its sources, by content hash; `pnpm run check-website-sync`, part of `pnpm test`, is red once a source has moved on. This is the remedy.

1. `node scripts/check-website-sync.mjs` lists each page, the source that changed, and the kind of the entry.
2. **Generated** entries (spec pages, schema reference, whitepaper PDF) need no thought: step 4 rewrites them.
3. **Authored** entries: read what changed in the source (`git diff main -- <source>`), then edit the page by hand where it no longer agrees. Often nothing on the page is affected; say so.
   - Never paraphrase a requirement: link to the spec page. No MUST, never or always that the spec does not have.
   - Copy and positioning follow `docs/product-vision.md`, what it says the product is not included.
   - Nothing from the private strategy material (C4).
4. `pnpm --filter website sync-docs` regenerates the generated pages and renews every hash, those of authored pages too. So do step 3 first: after this the check can no longer tell you.
5. `pnpm --filter website build && pnpm --filter website test`, then `pnpm run check-website-sync`.
6. A new derived page, or a page with a new source: add it to `AUTHORED_PAGES` in `apps/website/scripts/sync-spec.mjs`, the one home of the mapping, and repeat step 4.

Commit the pages and the manifest together, on the task's branch.
