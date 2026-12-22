// Vite config for the host kit (TASK-20260905-host-kit P1/P4/P5). The UI is the playground's
// own source aliased in, as the desktop does (ADR-0021 D9); what differs is the OUTPUT: one
// self-contained page. Every chunk is inlined (`inlineDynamicImports`), every asset becomes
// a data URL, the entry script and the stylesheet are folded into the html by
// `inlineSingleFile`, and twenty modules are swapped by resolved path (`swapResolved`, whose
// dead-swap guard fails the build if a swap stops being hit): the starter source (the ≈ 1 MB
// of starter bytes load on click — AC14), the sql.js locator (the engine rides as bytes — P4),
// and the chat's data lane — `agent/chatRouter`, `agent/laneTools`, `agent/accessProposeTool`,
// `agent/accessCard` and `access/AccessCard` (TASK-20261010-host-broker PR-2, the owner's
// kit-ceiling cut of 2026-10-11) — the scheduled agent, `schedule/appAgent` (PR-4), the chat's
// cross-app card, `agent/accessWriteCard` and `access/AccessWriteCard` (PR-5, D-PR5-16; the chat's
// write verbs, `access/chatWrite`, are imported only by it and `agent/laneTools`, so no kit byte
// reaches them), and the ChatGPT plan — its keeper `state/chatgptPlan`, the five surfaces
// `views/ChatgptPlanRows`, `views/ChatgptPlanNotice`, `desktop/ChatgptButton`,
// `desktop/ChatgptSignInWait`, `ui/UsageLimitMessage`, and the adapters package's Responses adapter
// `openai-responses.js`, which only the `chatgpt` arm builds (TASK-20261023-siwc-chatgpt-plan, Gate 5 G5-1) — and
// the Claude key option's account list, `state/anthropicModels` (TASK-20261221-claude-key-models, slice 4),
// whose gate is closed on every kit platform (a pinned brain, no brain settings). The
// invariant that cut stands on: every kit binding pins the HOST brain, composed `tools: false`, or
// the DEMO brain, so no kit turn is ever routed to a lane, the data lane — PR-2's chat door and
// the brain's ask on it included — never runs here, and the scheduler's brain gates refuse or
// degrade every *ask* step before the agent is reached; the stubs under `src/stubs/` keep the
// names and fail loudly, and `src/__tests__/kitDeadLanes.test.ts` pins the swaps, the invariant
// and the stubs' surface. The ChatGPT plan is dead for a different reason, pinned there too: the
// mode exists only where the shell hands the page a custody seat (`SnugPlatform.chatgptPlan`,
// ADR-0078 §1), and no kit platform carries one — `availableModes()` never offers it, a stored
// `chatgpt` mode is coerced away, and the keeper's only reachable answers are its no-seat ones,
// which the stubs give inertly (no loud throw: boot and the scheduler DO reach them). The update
// check — `run/rehearse` and its hidden frame `run/RehearsalHost` (TASK-20261221-proven-updates
// slice 5) — is swapped for a third reason: it is REACHED (a kit turn changes apps), but the page
// is at its size ceiling and the check is a quality signal, never a guard, so its stub gives the
// check's own "could not run" answer and a kit commit is `unverified`.
// The knowledge package's content module is rewritten without the prompt files nothing
// shipped reads — everything under `skills/` and the store's `README.md` (`dropPromptFiles`,
// whose dead-rule guard fails the build the same way; TASK-20261010-host-broker PR-3,
// `kitDeadPrompts.test.ts`), and since PR-5 (D-PR5-16) the scheduled agent's three prompt files,
// read only on the swapped `schedule/appAgent` path.
// The playground and the desktop keep the real modules and the whole prompt store — they are
// not built from this config.
// WebLLM is aliased to a stub so the lazily imported 6 MB engine never enters the bundle.
//
// THE ONLY CONFIG, THE ONLY ENTRY, THE ONLY OUTPUT (TASK-20261003 K1, ADR-0072 §1). This
// page is the artifact page, the chat page, the plain file AND the page the local host
// process serves; which of those it is, it finds out at runtime (`src/boot.tsx`). A second
// config used to build the same sources into a second page for the runner — a restatement
// of this file that differed in three lines, the same size, shipped beside it in the plugin.
// A structural test (`src/__tests__/oneKit.test.ts`) fails on a second config or html entry
// here; a second input is refused by `inlineDynamicImports` as well.

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { buildStamp } from './src/plugins/build-stamp.js';
import { dropPromptFiles } from './src/plugins/drop-prompt-files.js';
import { inlineSingleFile } from './src/plugins/inline-single-file.js';
import { startersIndexPlugin } from './src/plugins/starters-index.js';
import { swapResolved } from './src/plugins/swap-resolved.js';

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const playgroundSrc = here('../playground/src');

const pkg = JSON.parse(readFileSync(here('./package.json'), 'utf8')) as { version: string };
const git = (args: string): string => execSync(`git ${args}`, { cwd: here('.'), encoding: 'utf8' }).trim();
const stamp = buildStamp({
  version: pkg.version,
  sha: process.env.SNUG_HOST_BUILD_SHA ?? git('rev-parse --short=7 HEAD'),
  dirty: process.env.SNUG_HOST_BUILD_SHA === undefined && git('status --porcelain') !== '',
});

export default defineConfig({
  plugins: [
    swapResolved({
      // The ONE owner of the examples globs → the on-demand loader (AC14, A3).
      [`${playgroundSrc}/starter/starterSource.ts`]: here('./src/starterSource.ts'),
      // The ?url engine asset → a locator that must never run (P4/AC8).
      [`${playgroundSrc}/run/wasm.ts`]: here('./src/stubs/wasm-locator.ts'),
      // The chat's data lane and the brain's ask on it → stubs that name the fact (the header;
      // TASK-20261010-host-broker PR-2, `kitDeadLanes.test.ts`).
      [`${playgroundSrc}/agent/chatRouter.ts`]: here('./src/stubs/chatRouter.ts'),
      [`${playgroundSrc}/agent/laneTools.ts`]: here('./src/stubs/laneTools.ts'),
      [`${playgroundSrc}/agent/accessProposeTool.ts`]: here('./src/stubs/accessProposeTool.ts'),
      [`${playgroundSrc}/agent/accessCard.ts`]: here('./src/stubs/accessCard.ts'),
      [`${playgroundSrc}/access/AccessCard.tsx`]: here('./src/stubs/AccessCard.tsx'),
      // The scheduled agent → a stub that names the fact: every kit brain is refused or degraded
      // before the executors' lazy import reaches it (TASK-20261010-host-broker PR-4, D-PR4-15).
      [`${playgroundSrc}/schedule/appAgent.ts`]: here('./src/stubs/appAgent.ts'),
      // The update check → its own "could not run" answer and a host that renders nothing: the page
      // is at its size ceiling, and the rehearsal is a quality signal, never a guard
      // (TASK-20261221-proven-updates slice 5). A kit commit is `unverified`, as every update was.
      [`${playgroundSrc}/run/rehearse.ts`]: here('./src/stubs/rehearse.ts'),
      [`${playgroundSrc}/run/RehearsalHost.tsx`]: here('./src/stubs/RehearsalHost.tsx'),
      // The chat's cross-app card → stubs that render no card and refuse the apply by name: no kit
      // turn reaches the data lane that stages one (TASK-20261010-host-broker PR-5, D-PR5-16).
      [`${playgroundSrc}/agent/accessWriteCard.ts`]: here('./src/stubs/accessWriteCard.ts'),
      [`${playgroundSrc}/access/AccessWriteCard.tsx`]: here('./src/stubs/AccessWriteCard.tsx'),
      // The ChatGPT plan → stubs that give the no-seat answers and render nothing: no kit platform
      // carries the custody seat the mode is built on, so it is never offered here
      // (TASK-20261023-siwc-chatgpt-plan G5-1, ADR-0078 §1; `kitDeadLanes.test.ts` §7). The keeper
      // swap keeps `@snugprotocol/auth`'s ChatGPT-plan session out of the page; the button swap keeps
      // OpenAI's two SVGs out (a single-file page would carry them as dead data URLs).
      [`${playgroundSrc}/state/chatgptPlan.ts`]: here('./src/stubs/chatgptPlan.ts'),
      [`${playgroundSrc}/views/ChatgptPlanRows.tsx`]: here('./src/stubs/ChatgptPlanRows.tsx'),
      [`${playgroundSrc}/views/ChatgptPlanNotice.tsx`]: here('./src/stubs/ChatgptPlanNotice.tsx'),
      [`${playgroundSrc}/desktop/ChatgptButton.tsx`]: here('./src/stubs/ChatgptButton.tsx'),
      [`${playgroundSrc}/desktop/ChatgptSignInWait.tsx`]: here('./src/stubs/ChatgptSignInWait.tsx'),
      [`${playgroundSrc}/ui/UsageLimitMessage.tsx`]: here('./src/stubs/UsageLimitMessage.tsx'),
      // The adapters package's Responses adapter → a loud stub: `agent/adapter.ts` imports it for the
      // `chatgpt` arm alone, which `adapterKindFor` names for `mode: 'chatgpt'` only — a mode no kit
      // platform offers (above). Swapped at the package's OWN module, by resolved path, as the
      // knowledge package's content module is rewritten below; the index re-export keeps its names.
      [here('../../packages/adapters/dist/openai-responses.js')]: here('./src/stubs/openaiResponsesAdapter.ts'),
      // The Claude key option's account list → a stub that holds no list and asks for none: the real
      // module's gate needs the file's own brain and the brain settings, and every kit platform pins
      // its brain and hides them — so the kit could only ever hold "idle", and the Models-API client
      // behind the fetch was dead bytes (TASK-20261221-claude-key-models; `kitDeadLanes.test.ts` §9).
      [`${playgroundSrc}/state/anthropicModels.ts`]: here('./src/stubs/anthropicModels.ts'),
    }),
    // The prompt files nothing shipped reads (everything under `skills/`, the store's README, and
    // the scheduled agent's three — PR-5, D-PR5-16) → out of the page (the header;
    // TASK-20261010-host-broker PR-3, `kitDeadPrompts.test.ts`).
    dropPromptFiles({ contentModule: here('../../packages/knowledge/dist/generated/content.js') }),
    startersIndexPlugin(here('./starters-pkg/index.json')),
    react(),
    inlineSingleFile({ stamp, fileName: 'snug-host.html' }),
  ],
  resolve: {
    alias: {
      '@playground': playgroundSrc,
      '@mlc-ai/web-llm': here('./src/stubs/webllm.ts'),
    },
  },
  base: './',
  clearScreen: false,
  // No `esbuild.supported['inline-script']` override: by DEFAULT esbuild escapes `</script`
  // inside string literals (`<\/script`) because the output may be inlined — setting the
  // feature to `false` switches that protection OFF (measured 2026-09-05). The inliner
  // refuses any `</script` that survives, so the default is load-bearing and pinned there.
  // Vite 6 does not count `.wasm` as an asset type (it reserves `?init`/`?url` for it), so
  // the `?inline` import in wasmBytes.ts needs the engine admitted as an asset explicitly.
  assetsInclude: ['**/*.wasm'],
  build: {
    target: 'es2022',
    // Every asset inline — the opposite of the playground's `.wasm`-never-inlined rule,
    // here and only here (the engine itself comes through `?inline` in wasmBytes.ts).
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    // One chunk, nothing to preload. (The lazy RunView import's `__VITE_PRELOAD__` marker
    // is resolved by Vite's own generateBundle — the inliner must run AFTER it, see its
    // `order: 'post'`; the inliner refuses a surviving marker.)
    modulePreload: false,
    sourcemap: false,
    reportCompressedSize: false,
    rollupOptions: {
      output: { inlineDynamicImports: true },
    },
  },
});
