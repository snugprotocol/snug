# Anthropic Models API fixtures — provenance (TASK-20261221-claude-key-models, plan A4)

**TRANSCRIBED, not recorded.** No real key and no real network call made these: recording one needs a key in an agent's hands, which C1 forbids. The owner is asked (docs/next-steps.md) to capture a real `GET /v1/models` page and swap it in; the tests run on whatever is here.

| File | What it is | Transcribed from |
|---|---|---|
| `models-list.json` | one `GET /v1/models` page (`data`, `has_more`, `first_id`, `last_id`) holding one model per capability SHAPE the adapter must handle | the page shape: platform.claude.com/docs/en/api/models/list (read 2026-12-21, plan F1/F2); the model object and its `capabilities` tree: the Claude API reference's raw-HTTP example for `GET /v1/models/claude-opus-4-8` (`anthropic-version: 2026-10-21`); which model rejects which thinking type: /docs/en/build-with-claude/thinking/reference/configuration (plan F4) |

**The shapes, not the models, are what the tests pin.** Each entry stands for one shape of F4 — adaptive with every level and `disabled` refused (Opus 5.5); adaptive with `disabled` accepted (Sonnet 5); adaptive with `xhigh: null` (Opus 4.6 — `xhigh` arrived with 4.7); effort without adaptive (Opus 4.5 — `low`/`medium`/`high`); no effort, `enabled` only (Haiku 4.5). The ids and `display_name`s are real; `created_at`, `max_input_tokens` and the `between_tools` leaves are illustrative; `max_tokens` follows the reference's model table (128K; 64K on Haiku 4.5) and is illustrative for Opus 4.5. The model object's `lifecycle` field is left out — F1 names it but documents no shape the adapter reads. Edge shapes the docs do not show by example (`capabilities: null`, an unknown future level, a malformed id) are built inline in the tests, not here.

The file holds no key, no account identifier and no organization id.
