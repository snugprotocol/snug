// Unit tests for `pnpm brain route` (node:test, dependency-free; run by `pnpm run check-brain`).
// The rules are tested on a small routing table of their own, so that tuning the repo's table
// cannot break them; the repo's `brain/routing.json` has its own group, and the last group keeps
// model names out of the process docs.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkRouting, ROLES, route, TIERS } from './commands/route.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const CLI = join(HERE, 'cli.mjs');
const cli = (...args) => spawnSync(process.execPath, [CLI, 'route', ...args], { encoding: 'utf8' });

const ROUTING = JSON.parse(readFileSync(join(REPO, 'brain', 'routing.json'), 'utf8'));

// ------------------------------------------------------------------ the fixture table

/** Every role of every tier answers with `cells[tier]` as plan, build, verify, review. */
const table = (cells) =>
  Object.fromEntries(TIERS.map((tier) => [tier, Object.fromEntries(ROLES.map((role, i) => [role, cells[tier][i]]))]));

const FIXTURE = {
  providers: ['one'],
  profiles: {
    one: {
      models: ['small', 'medium', 'large', 'huge'],
      floor: 'medium',
      idFamily: 'vendor',
      routes: table({
        mechanical: ['medium/low', 'small/low', 'huge/low', 'huge/low'],
        routine: ['large/high', 'medium/medium', 'huge/high', 'huge/high'],
        deep: ['large/high', 'large/high', 'huge/high', 'huge/high'],
        critical: ['huge/xhigh', 'huge/high', 'huge/xhigh', 'huge/xhigh'],
      }),
    },
    two: {
      models: ['t-1', 't-2', 't-3'],
      floor: 't-2',
      routes: table({
        mechanical: ['t-1/low', 't-1/low', 't-3/medium', 't-3/medium'],
        routine: ['t-2/high', 't-2/medium', 't-3/high', 't-3/high'],
        deep: ['t-3/high', 't-2/high', 't-3/high', 't-3/high'],
        critical: ['t-3/xhigh', 't-3/high', 't-3/xhigh', 't-3/xhigh'],
      }),
    },
  },
};

const withProviders = (...providers) => ({ ...FIXTURE, providers });
const pick = (query, config = FIXTURE) => {
  const { provider, model, effort } = route(config, query);
  return `${provider} ${model}/${effort}`;
};

// ------------------------------------------------------------------ the table

test('a tier and a role give the model and effort of the table', () => {
  assert.deepEqual(route(FIXTURE, { tier: 'routine', role: 'build' }), {
    provider: 'one',
    model: 'medium',
    effort: 'medium',
  });
  assert.equal(pick({ tier: 'mechanical', role: 'build' }), 'one small/low');
  assert.equal(pick({ tier: 'critical', role: 'plan' }), 'one huge/xhigh');
});

test('an unknown tier or role is refused, not guessed', () => {
  assert.throws(() => route(FIXTURE, { tier: 'huge', role: 'build' }), /unknown tier "huge"/);
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'fix' }), /unknown role "fix"/);
  assert.throws(() => route(FIXTURE, {}), /unknown tier/);
});

test('one setting switches the provider', () => {
  assert.equal(pick({ tier: 'routine', role: 'build' }), 'one medium/medium');
  assert.equal(pick({ tier: 'routine', role: 'build' }, withProviders('two')), 'two t-2/medium');
});

// ------------------------------------------------------------------ the ceiling

test('no pick is ever above the ceiling, and the effort stays', () => {
  const capped = route(FIXTURE, { tier: 'critical', role: 'build', ceiling: 'large' });
  assert.deepEqual(capped, { provider: 'one', model: 'large', effort: 'high', ceiling: 'large' });
  assert.equal(pick({ tier: 'routine', role: 'build', ceiling: 'large' }), 'one medium/medium');
  assert.equal(pick({ tier: 'deep', role: 'plan', ceiling: 'small' }), 'one small/high');
  for (const tier of TIERS) {
    for (const role of ROLES) {
      const { model } = route(FIXTURE, { tier, role, ceiling: 'medium' });
      assert.ok(['small', 'medium'].includes(model), `${tier}/${role} picked ${model}`);
    }
  }
});

test('the ceiling may be the full model id a session reports', () => {
  assert.equal(pick({ tier: 'critical', role: 'build', ceiling: 'vendor-large-4-1[1m]' }), 'one large/high');
});

test('an unknown ceiling is refused: nothing runs above a model that cannot be ranked', () => {
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'build', ceiling: 'enormous' }), /unknown model "enormous"/);
  // Not the family's vendor, and not a listed id: the word alone is not enough.
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'build', ceiling: 'other-large' }), /unknown model/);
  // A versioned id of an exact-name profile is another model, not the listed one.
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'build', ceiling: 't-3-nano' }), /unknown model/);
});

test('a ceiling from another provider caps by the same distance from the top', () => {
  assert.equal(pick({ tier: 'critical', role: 'build', ceiling: 't-2' }), 'one large/high');
  assert.equal(pick({ tier: 'critical', role: 'build', ceiling: 'large' }, withProviders('two')), 'two t-2/high');
  // Further down than the other profile goes: its lowest model.
  assert.equal(pick({ tier: 'critical', role: 'build', ceiling: 'small' }, withProviders('two')), 'two t-1/high');
});

// ------------------------------------------------------------------ the one-rank fallback

test('an unavailable ceiling model drops the ceiling one rank', () => {
  const fallen = route(FIXTURE, { tier: 'critical', role: 'build', ceiling: 'huge', unavailable: ['huge'] });
  assert.deepEqual(fallen, { provider: 'one', model: 'large', effort: 'high', ceiling: 'large' });
  // Handing the lowered ceiling back with the same failure does not drop it a second time.
  assert.equal(pick({ tier: 'critical', role: 'build', ceiling: 'large', unavailable: ['huge'] }), 'one large/high');
  // It holds for every pick made with it, not only the one that failed.
  assert.equal(pick({ tier: 'routine', role: 'plan', ceiling: 'huge', unavailable: ['huge'] }), 'one large/high');
});

test('two models gone drop it twice, in either order', () => {
  for (const unavailable of [['huge', 'large'], ['large', 'huge']]) {
    assert.equal(pick({ tier: 'critical', role: 'build', unavailable }), 'one medium/high');
  }
});

test('a model that failed below the ceiling takes the ceiling under it', () => {
  const fallen = route(FIXTURE, { tier: 'deep', role: 'build', ceiling: 'huge', unavailable: ['large'] });
  assert.equal(fallen.model, 'medium');
  assert.equal(fallen.ceiling, 'medium');
});

test('the fallback never goes under the floor: then no model is available', () => {
  assert.throws(
    () => route(FIXTURE, { tier: 'routine', role: 'build', unavailable: ['medium'] }),
    /no model available/,
  );
  assert.throws(
    () => route(FIXTURE, { tier: 'critical', role: 'build', ceiling: 'medium', unavailable: ['medium'] }),
    /no model available/,
  );
});

test('a model below the floor that is gone moves the pick up, and drops no ceiling', () => {
  const moved = route(FIXTURE, { tier: 'mechanical', role: 'build', unavailable: ['small'] });
  assert.equal(moved.model, 'medium');
  assert.equal(pick({ tier: 'deep', role: 'build', unavailable: ['small'] }), 'one large/high');
  assert.throws(
    () => route(FIXTURE, { tier: 'mechanical', role: 'build', ceiling: 'small', unavailable: ['small'] }),
    /no model available/,
  );
});

test('an unavailable model that is not in any profile is refused', () => {
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'build', unavailable: ['enormous'] }), /unknown model/);
});

// ------------------------------------------------------------------ the verifier

test('the verifier is a model other than the builder’s, the strongest one', () => {
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'large' }), 'one huge/high');
  assert.equal(pick({ tier: 'critical', role: 'verify', builder: 'huge' }), 'one large/xhigh');
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'large', ceiling: 'large' }), 'one medium/high');
});

test('with no builder named, the builder is the tier’s build pick', () => {
  assert.equal(pick({ tier: 'critical', role: 'verify' }), 'one large/xhigh');
  assert.equal(pick({ tier: 'routine', role: 'verify', ceiling: 'medium' }), 'one small/high');
});

test('only a preference: with no other model under the ceiling, the builder’s verifies', () => {
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'small', ceiling: 'small' }), 'one small/high');
});

test('a builder is only meaningful when verifying', () => {
  assert.throws(() => route(FIXTURE, { tier: 'deep', role: 'build', builder: 'large' }), /verify/);
});

test('with two providers configured, the other one verifies', () => {
  const both = withProviders('one', 'two');
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'large' }, both), 'two t-3/high');
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 't-2' }, both), 'one huge/high');
  // The first provider does everything else.
  assert.equal(pick({ tier: 'deep', role: 'build' }, both), 'one large/high');
  assert.equal(pick({ tier: 'deep', role: 'review' }, both), 'one huge/high');
});

test('the other provider is under the same ceiling', () => {
  const both = withProviders('one', 'two');
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'large', ceiling: 'large' }, both), 'two t-2/high');
});

test('when the other provider has no model left, the builder’s own verifies', () => {
  const both = withProviders('one', 'two');
  const query = { tier: 'deep', role: 'verify', builder: 'large', unavailable: ['t-3', 't-2'] };
  assert.equal(pick(query, both), 'one huge/high');
  // And a failure over there lowers nothing over here.
  assert.equal(route(both, { ...query, ceiling: 'huge' }).ceiling, 'huge');
});

test('when the first provider has no model left, the second can still verify', () => {
  const query = { tier: 'deep', role: 'verify', builder: 'large', unavailable: ['huge', 'large', 'medium'] };
  assert.equal(route(withProviders('one', 'two'), query).provider, 'two');
  assert.throws(() => route(FIXTURE, query), /no model available/);
});

// ------------------------------------------------------------------ a table that is wrong

test('a routing table that cannot answer is refused when it is read', () => {
  const broken = (change) => {
    const config = structuredClone(FIXTURE);
    change(config);
    return () => checkRouting(config);
  };
  assert.equal(checkRouting(FIXTURE), FIXTURE);
  assert.throws(broken((c) => (c.providers = [])), /providers/);
  assert.throws(broken((c) => (c.providers = ['three'])), /"three"/);
  assert.throws(broken((c) => delete c.profiles.one.routes.deep.verify), /one.*deep.*verify/);
  assert.throws(broken((c) => (c.profiles.one.routes.deep.build = 'enormous/high')), /enormous/);
  assert.throws(broken((c) => (c.profiles.one.routes.deep.build = 'large/extreme')), /extreme/);
  assert.throws(broken((c) => (c.profiles.two.floor = 'medium')), /floor/);
  assert.throws(broken((c) => (c.profiles.two.models[0] = 'small')), /"small"/);
});

// ------------------------------------------------------------------ this repo's table

test('brain/routing.json answers every tier and role for every provider', () => {
  assert.deepEqual(Object.keys(ROUTING.profiles).sort(), ['anthropic', 'google', 'local', 'openai']);
  checkRouting(ROUTING);
  for (const provider of Object.keys(ROUTING.profiles)) {
    for (const tier of TIERS) {
      for (const role of ROLES) {
        const picked = route({ ...ROUTING, providers: [provider] }, { tier, role });
        assert.equal(picked.provider, provider);
        assert.ok(ROUTING.profiles[provider].models.includes(picked.model), `${provider} ${tier}/${role}`);
      }
    }
  }
});

test('the anthropic profile is wired to today’s aliases and today’s rules', () => {
  assert.deepEqual(ROUTING.providers, ['anthropic']);
  assert.deepEqual(ROUTING.profiles.anthropic.models, ['haiku', 'sonnet', 'opus', 'fable']);
  assert.equal(pick({ tier: 'mechanical', role: 'build' }, ROUTING), 'anthropic haiku/low');
  assert.equal(pick({ tier: 'routine', role: 'build' }, ROUTING), 'anthropic sonnet/medium');
  assert.equal(pick({ tier: 'deep', role: 'build' }, ROUTING), 'anthropic opus/high');
  assert.equal(pick({ tier: 'critical', role: 'build' }, ROUTING), 'anthropic fable/high');
  assert.equal(pick({ tier: 'deep', role: 'plan' }, ROUTING), 'anthropic opus/high');
  assert.equal(pick({ tier: 'deep', role: 'verify', builder: 'claude-opus-5' }, ROUTING), 'anthropic fable/high');
  // "If even the second rank is unavailable, the slice is blocked."
  assert.throws(() => route(ROUTING, { tier: 'routine', role: 'build', unavailable: ['sonnet'] }), /no model available/);
});

// ------------------------------------------------------------------ the command

test('pnpm brain route prints the pick on one line', () => {
  const run = cli('--tier', 'deep', '--role', 'build');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'provider=anthropic model=opus effort=high\n');
});

test('the command takes the ceiling, what is unavailable, and --json', () => {
  const args = ['--tier', 'critical', '--role', 'build', '--ceiling', 'claude-fable-5-1'];
  assert.equal(cli(...args).stdout, 'provider=anthropic model=fable effort=high ceiling=fable\n');
  const fallen = cli(...args, '--unavailable', 'fable', '--json');
  assert.deepEqual(JSON.parse(fallen.stdout), {
    provider: 'anthropic',
    model: 'opus',
    effort: 'high',
    ceiling: 'opus',
  });
  const verify = cli('--tier', 'critical', '--role', 'verify', '--builder', 'fable');
  assert.match(verify.stdout, /model=opus effort=xhigh/);
});

test('the command fails loudly, with nothing on stdout', () => {
  for (const args of [
    [],
    ['--tier', 'deep'],
    ['--tier', 'deep', '--role', 'build', '--ceiling', 'enormous'],
    ['--tier', 'deep', '--role', 'build', '--model', 'opus'],
  ]) {
    const run = cli(...args);
    assert.equal(run.status, 1, args.join(' '));
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^brain route: /);
  }
});

// ------------------------------------------------------------------ no model names in the process

/** Names of real models, however written. The tools' own names are not model names. */
const MODEL_NAME =
  /\b(?:haiku|sonnet|opus|fable|flash-lite|gpt-\d[\w.-]*|gemini-\d[\w.-]*|claude-\d[\w.-]*|(?:qwen|llama)\d[\w.:-]*)/i;

/** The process docs, the task template and every playbook: files and whole folders. */
const MODEL_FREE = ['docs/engineering/PROCESS.md', 'docs/tasks/TEMPLATE.md', 'docs/tasks/TEMPLATE', 'brain/commands'];

const filesUnder = (path) => {
  if (!existsSync(path)) return [];
  return statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesUnder(join(path, name))) : [path];
};

test('the detector sees every model the table lists', () => {
  const listed = Object.values(ROUTING.profiles).flatMap((profile) => profile.models);
  // Two of one provider's aliases are ordinary words; its full ids carry its name.
  for (const name of listed.filter((model) => !['pro', 'flash'].includes(model))) {
    assert.match(`run it on ${name} today`, MODEL_NAME, name);
  }
  for (const name of ['claude-sonnet-5', 'gemini-2.5-pro', 'Opus']) assert.match(name, MODEL_NAME);
  assert.doesNotMatch('CLAUDE.md, the Claude Code and Gemini CLI tools, a pro tip', MODEL_NAME);
});

test('no model name in PROCESS.md, the task template or a playbook', () => {
  const files = MODEL_FREE.flatMap((path) => filesUnder(join(REPO, path)));
  assert.ok(files.length >= 2, 'PROCESS.md and the task template are always there');
  const found = files.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line, i) => [line.match(MODEL_NAME)?.[0], `${relative(REPO, file)}:${i + 1}`])
      .filter(([name]) => name !== undefined)
      .map(([name, at]) => `${at} names ${name}`),
  );
  assert.deepEqual(found, []);
});
