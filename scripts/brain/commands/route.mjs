// route.mjs — `pnpm brain route`: the model and effort for one agent start, from
// `brain/routing.json`, under the ceiling and the one-rank fallback of ADR-0080.
//
// The table: `providers` is the one setting (the first does the work; a second, when there is
// one, verifies). Each profile lists its `models` lowest first, the `floor` a fallback may not
// go under, and a `model/effort` cell for every tier and role. `idFamily` marks a profile
// whose names are aliases: `opus` then also means a full id that holds that word and `claude`.
//
// Ceilings are compared across providers by their distance from the top of each list.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const summary =
  'the model and effort for --tier and --role (--ceiling, --unavailable, --builder, --json)';

export const TIERS = ['mechanical', 'routine', 'deep', 'critical'];
export const ROLES = ['plan', 'build', 'verify', 'review'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const ROUTING = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'brain', 'routing.json');

const cellOf = (profile, tier, role) => {
  const [model, effort] = String(profile.routes?.[tier]?.[role]).split('/');
  return { model, effort };
};

/** The table as given, or a throw that says which part of it cannot answer. */
export function checkRouting(config) {
  const { providers, profiles = {} } = config;
  if (!Array.isArray(providers) || providers.length === 0) throw new Error('routing: "providers" names no provider');
  for (const name of providers) {
    if (!Object.hasOwn(profiles, name)) throw new Error(`routing: no profile for the provider "${name}"`);
  }
  const listed = new Set();
  for (const [name, profile] of Object.entries(profiles)) {
    for (const model of profile.models) {
      if (listed.has(model)) throw new Error(`routing: "${model}" is listed twice`);
      listed.add(model);
    }
    if (!profile.models.includes(profile.floor)) throw new Error(`routing: the floor of ${name} is not one of its models`);
    for (const tier of TIERS) {
      for (const role of ROLES) {
        const { model, effort } = cellOf(profile, tier, role);
        if (!profile.models.includes(model) || !EFFORTS.includes(effort)) {
          throw new Error(`routing: ${name} ${tier} ${role} is "${model}/${effort}", not a listed model and an effort`);
        }
      }
    }
  }
  return config;
}

/** Where a model sits: by its listed name, else by an alias inside a full id of the family. */
function findModel({ profiles }, id) {
  const word = (text) => new RegExp(`(^|[^a-z])${text}($|[^a-z])`, 'i').test(id);
  const all = Object.entries(profiles).flatMap(([provider, profile]) =>
    profile.models.map((model, rank) => ({ provider, model, rank, family: profile.idFamily })),
  );
  const found =
    all.find((entry) => entry.model === id) ??
    all
      .filter((entry) => entry.family && word(entry.family) && word(entry.model))
      .sort((a, b) => b.model.length - a.model.length)[0]; // the longer alias is the closer one
  if (found) return found;
  throw new Error(`unknown model "${id}"; brain/routing.json lists ${all.map((entry) => entry.model).join(', ')}`);
}

/**
 * The pick for one agent start: `{ provider, model, effort, ceiling? }`. `ceiling` and
 * `builder` are model names or ids, `unavailable` the ones out of credits or gone. The
 * returned `ceiling` is what the run is now held to, in the first provider's names.
 */
export function route(config, { tier, role, ceiling, builder, unavailable = [] }) {
  if (!TIERS.includes(tier)) throw new Error(`unknown tier "${tier}"; one of ${TIERS.join(', ')}`);
  if (!ROLES.includes(role)) throw new Error(`unknown role "${role}"; one of ${ROLES.join(', ')}`);
  if (builder !== undefined && role !== 'verify') throw new Error('--builder only applies to the role verify');

  const primary = config.providers[0];
  const modelsOf = (provider) => config.profiles[provider].models;
  const floorOf = (provider) => modelsOf(provider).indexOf(config.profiles[provider].floor);
  const depthOf = ({ provider, rank }) => modelsOf(provider).length - 1 - rank;

  const gone = unavailable.map((id) => findModel(config, id));
  // A failed model at or above its floor takes the ceiling one rank below itself. One below
  // the floor is only skipped: losing the cheapest model is no reason to lower the others.
  const fallen = gone.filter((entry) => entry.rank >= floorOf(entry.provider));
  // How far under the top the whole run is held: by the ceiling, and by what failed in the
  // first provider.
  const depth = Math.max(
    ceiling === undefined ? 0 : depthOf(findModel(config, ceiling)),
    ...fallen.filter((entry) => entry.provider === primary).map((entry) => depthOf(entry) + 1),
  );

  /** The highest rank a provider may use, or null when the fallback went under its floor. */
  const capOf = (provider) => {
    const own = fallen.filter((entry) => entry.provider === provider);
    const top = modelsOf(provider).length - 1;
    // A ceiling further down than a shorter list goes stops at its lowest model; only a
    // failure takes the cap below it.
    const cap = Math.min(Math.max(0, top - depth), ...own.map((entry) => entry.rank - 1));
    return own.length > 0 && cap < floorOf(provider) ? null : cap;
  };
  const isGone = (provider, rank) => gone.some((entry) => entry.provider === provider && entry.rank === rank);

  /** What one provider answers for a role, or null when it has no model left for it. */
  const pickFrom = (provider, as, not) => {
    const cap = capOf(provider);
    if (cap === null) return null;
    const { model, effort } = cellOf(config.profiles[provider], tier, as);
    let rank = Math.min(modelsOf(provider).indexOf(model), cap);
    while (rank <= cap && isGone(provider, rank)) rank += 1;
    if (rank > cap) return null;
    // The verifier: the strongest model that is not the builder's, if there is one.
    if (not?.provider === provider && not.rank === rank) {
      for (let other = cap; other >= 0; other -= 1) {
        if (other !== not.rank && !isGone(provider, other)) {
          rank = other;
          break;
        }
      }
    }
    return { provider, model: modelsOf(provider)[rank], effort, rank };
  };

  let built;
  let candidates = [primary];
  if (role === 'verify') {
    built = builder === undefined ? (pickFrom(primary, 'build') ?? undefined) : findModel(config, builder);
    // Providers other than the builder's come first.
    candidates = [...config.providers].sort((a, b) => (a === built?.provider) - (b === built?.provider));
  }

  for (const provider of candidates) {
    const picked = pickFrom(provider, role, built);
    if (!picked) continue;
    const { rank, ...answer } = picked;
    const held = ceiling !== undefined || depth > 0 ? modelsOf(primary)[capOf(primary)] : undefined;
    return held === undefined ? answer : { ...answer, ceiling: held };
  }
  throw new Error(`no model available for ${tier} ${role}`);
}

export function run(args) {
  const { values } = parseArgs({
    args,
    options: {
      tier: { type: 'string' },
      role: { type: 'string' },
      ceiling: { type: 'string' },
      builder: { type: 'string' },
      unavailable: { type: 'string', multiple: true },
      json: { type: 'boolean' },
    },
  });
  const { json, ...query } = values;
  const picked = route(checkRouting(JSON.parse(readFileSync(ROUTING, 'utf8'))), query);
  console.log(
    json
      ? JSON.stringify(picked)
      : Object.entries(picked)
          .map(([key, value]) => `${key}=${value}`)
          .join(' '),
  );
}
