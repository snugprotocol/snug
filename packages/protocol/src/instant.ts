/**
 * TASK-20261231-hardening S3 — the one instant the frames and stored records here share. (A shared
 * app bundle's `sharedAt` has its own, narrower rule in `app-bundle.ts`: seconds always, at most
 * three fraction digits. It never came from zod.)
 *
 * A UTC instant in the `new Date().toISOString()` shape: a date that exists, `T`, `HH:MM`, then
 * optionally the seconds and a fraction of any length, then `Z`. An offset is refused, so a stored
 * instant is always UTC.
 *
 * WHY THE RULE IS WRITTEN OUT. This was `z.iso.datetime()`, and the rule below is that call's
 * pattern on zod 4.4.3, character for character. On zod 4.6 the same call makes the seconds
 * mandatory: it would refuse `2026-01-01T10:00Z`, which is valid in every stored record and on
 * the wire, and would change the pattern in `schemas/access-response.json`, a published schema
 * (C3). So the accepted set is stated here and does not follow the installed zod. Narrowing it to
 * the seconds-always shape is a spec change with its own task.
 *
 * `z.stringFormat('datetime', …)` keeps the exported JSON Schema as it was: `format: "date-time"`
 * beside this pattern. `instants-and-urls-stable.test.ts` holds the admitted and the refused set,
 * and refuses a second `z.iso.datetime()` in this package.
 */

import { z } from 'zod';

/** A calendar date that exists: 29 February in a leap year only. */
const DATE = String.raw`(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))`;
/** `HH:MM`, optionally `:SS` and a fraction, then `Z`. */
const TIME = String.raw`(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z)`;
const ISO_INSTANT_RULE = new RegExp(`^${DATE}T(?:${TIME})$`);

export const isoInstantSchema = z.stringFormat('datetime', ISO_INSTANT_RULE);
