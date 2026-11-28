# Lessons — Diagnosis and stream forensics

Part of the [lessons index](../lessons.md).

### Read and reproduce before theorising

- **Reproduce the failure before fixing it; when a symptom persists after a fix, first observe whether the fix actually ran.** Two misdiagnoses were real problems, but not the reported one, and each cost the user an attempt. (2026-08-17)
- **Before asking "what could cause this?", list the artifacts that hold the answer (the DB, the state file on disk, the producing function, the live process's reply) and read them first.** A cause you can name is not evidence. (2026-08-17)
- **A causal chain or ranked hypothesis is fiction until the suspect input runs through the real code; pin every refutation as a characterization test so the dead theory is not re-inherited.** A 3-line probe of `balancedObjects` refuted the top theory. (2026-08-12)
- **Diagnose "nothing happens" from the user's first visible surface inward; an error state is not surfaced until something renders it, so grep for the subscriber.** The Coinbase CTA died at `openConnectionWizardForApp`'s zero-row guard. (2026-08-12)
- **When a symptom rides shared state, grep the flag for every writer before claiming a fix, and state which producers you closed.** The pending-ticker had three producers. (2026-08-14)
- **Read the app's own state strings before theorising, then reproduce on the real page with the real brain before fixing.** Chess's "pending" meant the think returned an error, not a hang. (2026-10-02)
- **If a dev server starts cleanly but 404s `/index.html`, read the process's argv (`ps -o command`) before its config; reproduce on your own instance.** zsh passed a mid-line `#` to vite as its root. (2026-08-23)

### Processes, lifecycles and deploy targets

- **Every spawn owes a reap with a real caller, and a supervised child must also die when its parent does (watch for a changed ppid, not `ppid === 1`).** An exit hook runs only on a clean quit. When a child outlives its parent, suspect the lifecycle before the data layer. (2026-08-18, 2026-08-19)
- **A parent that reaps orphans it did not spawn must verify the target's command line, never the pid alone.** Pids are recycled, and older builds already leaked orphans a child-side fix cannot retire. (2026-08-19)
- **Before claiming an exit-path flush runs, read which signal the reaper sends, and pin it with a test whose child can only produce the artifact from the handler.** Rust `Child::kill` is SIGKILL; no handler runs. (2026-08-18)
- **Enumerate every copy of the code (repo, installed artifact such as `~/Snug/helpers`, live process) and verify each moved when deploying.** A running process keeps the code it loaded at spawn; a spawner-checked version stamp is the durable fix. (2026-08-18)
- **Ask what every piece of durable state survives: a restart and an interruption.** An in-memory token store and a half-finished link both wedged retries. (2026-08-17)

### Detectors, parsers and failure classes

- **Before wiring a detector to anything that deletes, resets or re-prompts, grep the producing library for every site that writes the field and test the predicate on a real healthy artifact.** (2026-08-18)
- **Detect on the material a state needs (`account` + non-empty `signalIdentities`), not on a flag that happens to correlate (`registered`).** (2026-08-18)
- **Never `catch { return null }` around deserialization: keep "absent" meaning ENOENT only; use atomic writes, salvage the parseable prefix, quarantine the rest.** A swallowed parse error reads as a missing key. The chat artifact's `window.storage.get` throws for a never-written key, so establish absence with `list()` in the real runtime. (2026-08-22, 2026-09-05)
- **Classify failures before charging a retry budget: a throttle pauses the whole sweep and charges nobody; a definitive refusal writes off after one attempt.** Persist failure classes durably, and re-tune guards when the cadence changes. (2026-08-18)
- **When two spellings identify one entity, recording the pairing must copy values both ways (or consult a reverse index); test lookups from each spelling.** `resolveIdentity` maps LID→phone only. (2026-08-18)
- **When repointing a surface at existing state, re-ask what it means at start, mid, end, error and abort, and prefer the signal whose name matches the question (`busy`).** Drive one test through a full turn. (2026-08-05)
- **Replacing a bound means re-deriving it: enumerate every retained field and every event that can grow a record, with one adversarial test per growth path.** (2026-08-05)

### Streams, prompts and model tooling

- **Decide "stream or body" by status and bytes, never `content-type`: a 2xx is a stream unless the body says otherwise.** The ChatGPT-plan `/v1/responses` route sends SSE with no content-type. (2026-10-23)
- **When a stream looks truncated but `stop_reason` says finished, compare `usage.output_tokens` to delivered chars; a big gap convicts delivery, and no parser change may make corrupt bytes parse.** (2026-08-12)
- **To clear a framing layer, replay a real captured stream split at every byte boundary and assert byte-identical assembly; keep the suite as a tripwire — a red is P0, not flake.** (2026-08-12)
- **Any source-authored text that lands outside a data delimiter in a prompt needs an allow-list, not a regex.** Column types reached the chat prompt as DDL framing (`DUMP_TYPE_ALLOW`). (2026-10-11)
- **A host-composed prompt must not contradict the tool definition the model reads at the call; give a variant tool its own definition and schema.** See `tools/data-propose-write-scheduled.md`. (2026-10-12)
- **Know the `claude` CLI's quirks (2.1.278): `system/init` arrives at spawn and echoes a refused model id, effort is reported nowhere, the catalogue is `~/.claude/cache/model-catalog/*.json`, and `--setting-sources local` ignores the user's `"model"`.** (2026-09-22)
