# Code map — `apps/website`

Part of the [code map](../code-map.md). One row per concept: what it is, where it lives, which tests cover it.

| Area / concept | Location | Tests |
|---|---|---|
| **Public website** (ADR-0048, ADR-0061): Astro + Starlight static site — the marketing landing (`pickTeaserSource`, the wire demo, `components/PersonalSoftware.astro`), `/download` (URLs from `releaseChannel.ts`), `/architecture/` ("How it works", inline-SVG figures), and the `/docs` hub with spec pages generated from `docs/spec-drafts/SPEC.md` + `packages/protocol/schemas/` by `sync-spec.mjs`. `docs-sync.json` + `check-website-sync` red on source drift (remedy `/sync-website`); `PUBLIC_SITE_MODE=local` for local E2E (`stage-local-desktop.mjs`). Social cards: `components/SocialMeta.astro`, `components/Head.astro`, `config/socialImage.ts`; claims pinned by `positioning.test.ts` | `apps/website/` (`astro.config.mjs`, `src/{pages,components,layouts,content/docs,config/site.ts,config/socialImage.ts,lib/teaser.ts,components/HeaderSocialIcons.astro,components/SocialMeta.astro,components/Head.astro,pages/architecture.astro,components/ArchitectureFigures.astro}`, `scripts/{sync-spec,stage-local-desktop}.mjs`, `docs-sync.json`) + `scripts/check-website-sync.mjs` + `scripts/build-social-previews.mjs` + `.claude/commands/sync-website.md` ✅ | website vitest (573: teaser 5 · siteLinks 10 · buildOutput 13 · marketingNav 14 · architecturePage 19 · navIntegrity 6 · legalPages 7 · externalLinkTargets 2 · socialMeta 215 + socialAssets 226) + `scripts/check-website-sync.test.mjs` (7, node:test via root `check-website-sync`) |

## See also — rows on other pages that touch this package

- Legal surfaces + consent bands → [playground-shell.md](playground-shell.md)
