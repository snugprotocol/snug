# Code map — `packages/knowledge`

Part of the [code map](../code-map.md). One row per concept: what it is, where it lives, which tests cover it.

| Area / concept | Location | Tests |
|---|---|---|
| **KB teaching for useConnectedFetch + auth directives**: `90-auth-and-connected-apis.md` teaches the two-part contract — app code via `useConnectedFetch` with a designed pre-connection state, declaration via one fenced-json `auth_wizard` directive — plus app-called-hosts doctrine; the app-builder tool description carries the auth wording; `AUTH_WIZARD_DIRECTIVE_KIND` is single-homed; paste-box wire copy comes from `inferenceWireCopy` | `packages/knowledge/prompts/knowledge-base/app-authoring/90-auth-and-connected-apis.md` + `packages/knowledge/prompts/tools/app-builder.md` + `apps/playground/src/agent/inferrerAdapter.ts` ✅ | knowledge `auth-kb` (17) + `auth-inferrer-prompt` · playground `authKbEmission` (2) + `inferrerAdapter` |
| **Central prompt store** (ADR-0004: system/KB/tools/skills/templates/ui layers) + typed loaders, assembly, search, centralization lint (primitives in `__tests__/helpers.ts`). Per `knowledge` delivery (ADR-0066) the builder's 30-slot holds `'tool'` (30 + the KB summary), `'inline'` (35 + `INLINE_KNOWLEDGE_CORE_FILES`) or `'none'` (36); `ui/build-app-prompt.md` has one template per delivery; `appContext.ts` takes `{ toolFree }`; `getInlineKnowledgeCore()` cuts KB 20 via `inlineTemplate` (`src/layers.ts`) to fit the 44 KiB ceiling | `packages/knowledge/prompts` + `packages/knowledge/src` ✅ | `packages/knowledge` vitest (220: `tool-free-assembly` 16 + goldens for both deliveries) · `inline-template.test.ts` · `centralization-lint-marker.test.ts` · host `brains.test.ts` · playground `toolFreeBuilderPrompt` (3) + `chips` (10) |
| **Platform truth in prompts + inference**: `HostSystemPromptOptions.platform?` (`'web'` or `'desktop'`); KB layer `95-platform-desktop` appended last on desktop only, so web assemblies stay byte-identical; the inferrer's user slot carries platform facts (the system slot stays static); the extract-never-invent rule restated as binding security copy | `packages/knowledge/prompts/system/95-platform-desktop.md` + `packages/knowledge/src/{assemble,layers}.ts` + `apps/playground/src/agent/{builder,transport,connectionInferrerAdapter}.ts` ✅ | knowledge `platform-truth` (+ snapshots) · playground `platformPromptWiring` |

## See also — rows on other pages that touch this package

- Schema/doc tools → [playground-agent.md](playground-agent.md)
- Scheduled tasks — the proposal channels → [playground-schedules-access.md](playground-schedules-access.md)
- Access between apps — the doors → [playground-schedules-access.md](playground-schedules-access.md)
- Scheduled tasks — the host-native agent → [playground-schedules-access.md](playground-schedules-access.md)
- Connection wizard + requirement inferrer + directive → [protocol.md](protocol.md)
- Connection-relative addressing → [protocol.md](protocol.md)
- Host-kit seams across packages → [runner.md](runner.md)
- Access between apps — the app-side hook → [sdk.md](sdk.md)
