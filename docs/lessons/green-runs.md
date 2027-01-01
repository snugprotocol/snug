# Lessons — Trusting a green run

Part of the [lessons index](../lessons.md).

### Did the checks run?

- **Read the command's exit code, never the summary line: capture `$?` and report it.** Root `pnpm test` runs turbo then root `check-*` scripts, so `Tasks: 30 successful` is not the verdict; vitest can fail the run with every test passed. When editing a `docs/security/threat-model-delta-*.md`, update the consolidated row and ledger pin in the same change. (2026-08-20, 2026-10-03)
- **A pipeline's exit code is its last command's: `pnpm test | tail` reports `tail`'s 0.** Use `set -o pipefail` and print `$?`, or drop the pipe and read the file. (2026-08-22)
- **A harness that fails before writing results is an environment verdict, not a red: ask whether the checks ran.** A stale `snug-desktop` holding the lock killed the desktop gate; a reset cwd made `gate-local.mjs` unfindable. Invoke gates by absolute path, start each command from the repo path, and make harness failure text name its fix. (2026-08-19, 2026-08-24)
- **Classify a tool that cannot start (`ENOENT`, `EACCES`, `ENOEXEC`) as NOT VERIFIED with the command and code, never as a refusal.** Only a validator that ran and said no fails `scripts/check-host-mcp.mjs`. (2026-10-04)
- **This Bash tool runs zsh, which does not word-split an unquoted `$var`: use arrays (`"${arr[@]}"`, `curl "${R[@]}"`), `read -r`, or a script.** Before trusting a gate or a batch of piped checks, run one bare and feed it its failing case; a broken invocation prints the pass value (`grep -c` → `0`). (2026-08-24, 2026-10-24)
- **Run every gate on CI's Node 22, 22.23.4 or later: astro refuses an older one (`export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"`), run `pnpm install --frozen-lockfile` after a pull, and print `node --version` inside the gate.** Native modules (`better-sqlite3`) are built for 22; under 24 a green can be turbo replay. (2026-10-04, 2026-10-24, 2026-12-31)
- **After any subprocess meant to produce a file, stat the file and read its bytes; a success message is not evidence.** `qlmanage -t` reported success, exited non-zero and wrote nothing; the icon generator re-reads each PNG's IHDR. (2026-08-25)
- **An empty search needs a second tool (`grep -a`, ripgrep, Python) or a second place before it means "absent"; until then, say what was searched, not "there is none".** One NUL byte silenced grep; `.gitignore` had no line for a path that `.git/info/exclude` kept out of git. No output is never evidence of absence. (2026-08-10, 2026-12-21)
- **One red package in a turbo run hides the reds behind it: after fixing it, run the whole leg again before calling the cause found.** `main`'s db failure masked 27 playground rows with the same cause; CI had shown one failing test for two weeks. A `main` nobody merges to also goes red unseen — date-dependent rows need no commit to break. (2026-11-28)

### Caches and resolution

- **Turbo replays stale greens and dependents resolve workspace packages via `dist/`: the integrating claim is a forced root run (`turbo run test --force`, `Cached: 0 cached`), repeated.** Mutate `src/` and rebuild, or you prove nothing; a lane's green is a sample of another distribution. (2026-08-10, 2026-08-13)
- **Any change to what a build resolves against (a deleted hoisted tree such as `~/node_modules`, a package-manager switch, a Node major, a moved store) makes every cached build a lie until re-run with `--force`.** Turbo hashes only inputs inside the repo. (2026-08-24)
- **Run turbo from the repo root; inside a package dir it silently scopes to that package.** Keep every package's `test` script tsc-gated, and read the whole backlog when enabling a type gate (`as` casts voided assertions). (2026-08-11)
- **A suite is proven only when shown to run: watch for "no tests" or "failed to load", and verify loadability in isolation on a cold `.vite` cache.** (2026-08-06)
- **Every runtime import needs a dep in that package's own `package.json`: remove a phantom import, but declare a real one at the version that was ambiently resolving and re-run its tests.** When removing an ambient fallback, verify with every cache cold and fix the breakage in the same branch (`apps/playground`'s `zod`). (2026-08-06, 2026-08-24)
- **Prove a newcomer entrypoint with a scripted cold-clone run, and filter build steps by dependency closure (`server...`, `playground^...`), not the bare package.** Stale `dist/` hid a broken root `pnpm dev`. (2026-08-23)
- **Vitest reads a gitignored `.env.local`: pin a build-time constant by `vi.mock` of the config module, and run a deploy's root gate with the file moved aside.** Bit `shareLink.test.tsx`. (2026-09-04)

### Fakes, fields and flakes

- **A stand-in must share the production shape of whatever the code parses or routes (status, content-type, body framing, transport), and a "request reaches X" feature needs one real end-to-end test, mutation-checked.** For Binding B that is `local.spec.ts` S10. (2026-10-02)
- **Assert a parsed field (`JSON.parse(body).effort`), never a substring of a serialized body.** `'max'` matched `max_completion_tokens`. (2026-10-02)
- **A JS default parameter fires when `undefined` is passed explicitly; use a sentinel (`[]`, `null`) for "absent", preferably the one production sends.** (2026-10-03)
- **Diagnose a flake from its failure text and state it as a rate over at least six runs, before and after.** Never keep a config change that did not move the rate; a wait condition must cover every assertion after it. (2026-08-22)
- **An unhandled error after teardown fails the run with every test green.** Judge flake vs. diff by CI history (same code, different outcome means environment); mutation-check a race regression test, and if none can fail, ship the guard with the gap named. (2026-09-03)
- **Under full-workspace parallel load the db crypto suites can time out at 5000 ms; treat that as a rate, not a verdict.** `gate:local`'s workspace leg mirrors ci.yml and runs only some root `check-*` seats, so root `pnpm test` is the evidence for a `scripts/` change. (2026-08-24)

### Proofs about production

- **A rule pinned by calling the fan-out or hook directly proves the fan-out, not that production reaches it: name the caller's test in the AC and scan every call site.** `accessDrift.test.ts` scans `saveAppVersion(` / `revertApp(` / `resetToFactory(` with a planted-call proof; `noteAppVersion` shipped with no callers. (2026-10-09, 2026-10-12)
- **A check that matches lines by vocabulary proves vocabulary, not location.** Prove location with `git diff -U0` hunk spans against the region's span, or record that a reviewer read the diff. (2026-10-12)
- **Measure a capped surface's headroom on the real ruler before designing the change, name the cut in advance, and re-measure after the last change that can move it on a fresh build.** `scripts/check-host-kit.mjs` reads whatever `apps/host/dist/snug-host.html` holds: rebuild the bundled packages, then `pnpm --filter host build`. (2026-10-12)
- **Ask the platform for the setting, not the symptom: read the config API when a doctrine says it is falsifiable by config.** A clean `cdn-cgi` grep hid Email Obfuscation `on` (ADR-0013). (2026-08-24)
- **Treat a managed resource's `status` field as a hint; accept on the real behaviour (an HTTP 200 from the real host).** Pages domains served 200 while `pending`; custom-domain CNAMEs are not auto-created. (2026-08-24)
- **Under squash merges, judge a branch against `gh pr list --state merged` head names, not git ancestry, and record tip SHAs before deleting.** (2026-08-23)
