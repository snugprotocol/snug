// workspace.mjs — the pnpm workspace as this repo declares it: which directory each package
// is, and which packages it depends on. The same graph turbo builds; `affected.test.mjs` holds
// the two together. Read from the working tree.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The `packages:` entries of pnpm-workspace.yaml: a directory, or a directory and `/*`. */
function memberDirs(root) {
  const text = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [...text.matchAll(/^\s+-\s+["']?([^"'\n]+?)["']?\s*$/gm)].map((match) => match[1]);
  return globs.flatMap((glob) => {
    if (!glob.includes('*')) return [glob];
    const parent = glob.slice(0, -'/*'.length);
    // A pattern read wrongly would drop packages from every selection, without a sound.
    if (!glob.endsWith('/*') || parent.includes('*')) throw new Error(`pnpm-workspace.yaml: cannot read the pattern "${glob}"`);
    return readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`);
  });
}

/** Every package: { name, dir, scripts, dependsOn: [dir] }, in directory order. */
export function readWorkspace(root) {
  const members = memberDirs(root)
    .filter((dir) => existsSync(join(root, dir, 'package.json')))
    .sort()
    .map((dir) => ({ dir, manifest: readJson(join(root, dir, 'package.json')) }));
  const dirOf = new Map(members.map(({ dir, manifest }) => [manifest.name, dir]));
  return members.map(({ dir, manifest }) => {
    const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...manifest.optionalDependencies });
    return {
      name: manifest.name,
      dir,
      scripts: manifest.scripts ?? {},
      dependsOn: names.filter((name) => dirOf.has(name)).map((name) => dirOf.get(name)),
    };
  });
}

export const isUnder = (path, parent) => path === parent || path.startsWith(`${parent}/`);

/** The package a path belongs to, or undefined. */
export const ownerOf = (packages, path) => packages.find(({ dir }) => isUnder(path, dir));

/** The directories a package depends on, directly or through another package. */
export function dependenciesOf(packages, dir) {
  const byDir = new Map(packages.map((pkg) => [pkg.dir, pkg]));
  const seen = new Set();
  const visit = (at) => {
    for (const next of byDir.get(at).dependsOn) {
      if (seen.has(next)) continue;
      seen.add(next);
      visit(next);
    }
  };
  visit(dir);
  return seen;
}
