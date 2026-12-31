// edges.mjs — finds the paths in a file's source that lead out of its package: what the file
// reads and the workspace graph cannot know.
//
// It reads text, not syntax. A path is a string literal, or a run of literals passed side by
// side (`join(HERE, '..', 'docs')`). It is resolved the way this repo's code resolves paths:
//   - against the directory held by the name it is joined to, where the file (or a module of
//     the same package that it imports the name from) assigns that name a directory;
//   - else, when it holds a `..`, against the file's own directory, then the package's (a
//     test's working directory), whichever has something there;
//   - and in a file that takes the repo root, a literal with a `/` that names a path of the repo.
// A file that joins the repo root to anything else (a variable, a list, git's own output) reads
// what no text scan can say. It is reported as `dynamic`, and a person writes down what it reads.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

import { git } from './git.mjs';
import { dependenciesOf, isUnder, ownerOf } from './workspace.mjs';

const SCANNED = /\.(?:[cm]?[jt]sx?|jsonc?|astro|mdx|css|html|rs|toml|ya?ml|py)$/;
const LITERAL = /(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/;
const RUN = new RegExp(`${LITERAL.source}(?:\\s*,\\s*${LITERAL.source.replaceAll('\\1', '\\3')})*`, 'g');
const COMMENT_LINE = /^[ \t]*(?:\/\/|\/\*|\*).*$/gm;
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.d.mts', '/index.ts', '/index.tsx'];

const hasParent = (path) => /(?:^|\/)\.\.(?:\/|$)/.test(path);

/** The tracked files of a repo, and whether a path is one of them, or a directory of them. */
export function readTree(root) {
  const files = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
  const known = new Set(files);
  for (const file of files) {
    for (let dir = posix.dirname(file); dir !== '.' && !known.has(dir); dir = posix.dirname(dir)) known.add(dir);
  }
  /** The path as the tree has it: itself, or the source file an import names; or undefined. */
  const find = (path) => {
    if (known.has(path)) return path;
    const bare = path.replace(/\.[cm]?jsx?$/, '');
    const extension = SOURCE_EXTENSIONS.find((candidate) => known.has(bare + candidate));
    return extension && bare + extension;
  };
  return { files, find };
}

/** `../x/*.json?raw#y` → `../x`: the part of a path before a pattern, a query or a hole. */
function plainPart(text) {
  const path = text.replace(/^\$\{[^}]*\}\//, '').replace(/[?#].*$/, '');
  const hole = path.search(/[*{$[(<]/);
  return hole < 0 ? path : path.slice(0, Math.max(path.lastIndexOf('/', hole), 0));
}

/** The names a file gives to directories, given the ones it imports: Map(name → directory). */
function namedDirectories({ path, source, home, imported, tree }) {
  const names = new Map([['__dirname', posix.dirname(path)]]);
  for (const [name, dir] of imported) {
    if (new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*['"]\\.`).test(source)) names.set(name, dir);
  }
  for (const [, name, value] of source.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*([^;]{1,300})/g)) {
    const run = value.match(RUN)?.[0];
    if (run === undefined) {
      if (/^process\.cwd\(\)/.test(value) && home !== undefined) names.set(name, home);
      else if (/^[\w.(]*dirname\(/.test(value) && value.includes('import.meta.url')) {
        const climbs = value.slice(0, value.indexOf('import.meta.url')).match(/dirname\(/g).length;
        names.set(name, under(path, '../'.repeat(climbs)));
      }
      continue;
    }
    // Only a value that is nothing but a path is a directory: `read(join(X, 'y'))` is not.
    if (!/^(?:[\w.]*(?:resolve|join|fileURLToPath|dirname)|new URL)\(/.test(value)) continue;
    const base = baseOf(value.slice(0, value.indexOf(run)), names, home) ?? posix.dirname(path);
    const target = under(base, literals(run).join('/'));
    if (target === '.' || tree.find(target) !== undefined) names.set(name, target);
  }
  return names;
}

const literals = (run) => [...run.matchAll(new RegExp(LITERAL.source, 'g'))].map((part) => part[2]);
const under = (base, path) => posix.normalize(posix.join(base, path)).replace(/(?<=.)\/$/, '');

/** The directory that the text just before a literal joins it to, where that is known. */
function baseOf(before, names, home) {
  if (/process\.cwd\(\)\s*,\s*$/.test(before)) return home;
  return names.get(before.match(/([A-Za-z_$][\w$]*)\s*,\s*$/)?.[1]);
}

const withoutComments = (text) => text.replace(COMMENT_LINE, (line) => ' '.repeat(line.length));

/** The directory names a file exports, for the modules that import them. */
export function exportedDirectories({ path, text, home, tree }) {
  const source = withoutComments(text);
  const names = namedDirectories({ path, source, home, imported: [], tree });
  return [...names].filter(([name]) => new RegExp(`export\\s+(?:const|let|var)\\s+${name.replaceAll('$', '\\$')}\\b`).test(source));
}

/**
 * What a file's text names outside `home`: `paths` ([{ to, line }]), and the lines where it
 * joins the repo root to something that is not a literal (`dynamic`).
 */
export function pathsLeaving({ path, text, home, packages, tree, imported = [] }) {
  const source = withoutComments(text);
  const names = namedDirectories({ path, source, home, imported, tree });
  const starts = [0];
  for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1)) starts.push(at + 1);
  const lineAt = (index) => {
    let low = 0;
    for (let high = starts.length; high - low > 1; ) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= index) low = middle;
      else high = middle;
    }
    return low + 1;
  };
  const isHome = (target) => home !== undefined && isUnder(target, home);
  const settle = (target) => {
    const owner = ownerOf(packages, target);
    if (owner && target !== owner.dir) {
      const [first] = target.slice(owner.dir.length + 1).split('/');
      if (first === 'dist') return `${owner.dir}/dist`;
      if (first === 'node_modules') return `${owner.dir}/package.json`;
    }
    return tree.find(target);
  };

  const paths = [];
  const rootNames = [...names].filter(([, dir]) => dir === '.').map(([name]) => name);
  let takesRoot = rootNames.length > 0;
  const slashed = [];
  for (const match of source.matchAll(RUN)) {
    const line = lineAt(match.index);
    const parts = literals(match[0]);
    const joined = plainPart(parts.join('/'));
    const base = baseOf(source.slice(Math.max(0, match.index - 200), match.index), names, home);
    if (base !== undefined && joined !== '' && !/\s/.test(joined)) {
      const target = under(base, joined);
      const stepsOnly = /^[./]+$/.test(joined);
      if (target === '.') takesRoot = true;
      else if (!stepsOnly && !target.startsWith('..') && !isHome(target)) {
        const to = settle(target);
        if (to !== undefined) paths.push({ to, line });
      }
      if (base !== posix.dirname(path) && base !== home) continue;
    }
    // A script line in a manifest holds paths among words.
    for (const candidate of new Set([...parts.flatMap((part) => part.split(/\s+/)).map(plainPart), joined])) {
      if (candidate === '' || candidate.startsWith('/') || /\s/.test(candidate)) continue;
      if (!hasParent(candidate)) {
        if (candidate.includes('/') && !candidate.startsWith('.')) slashed.push({ candidate, line });
        continue;
      }
      const tries = [posix.dirname(path), ...(home === undefined ? [] : [home])].map((from) => under(from, candidate));
      const target = tries.find((at) => at === '.' || (!at.startsWith('..') && (settle(at) !== undefined || packages.some(({ dir }) => posix.dirname(dir) === at))));
      if (target === '.') takesRoot = true;
      if (target === undefined || target === '.' || isHome(target) || /^[./]+$/.test(candidate)) continue;
      paths.push({ to: settle(target), line });
    }
  }
  if (takesRoot) {
    for (const { candidate, line } of slashed) {
      const target = under('.', candidate);
      const to = isHome(target) ? undefined : settle(target);
      if (to !== undefined) paths.push({ to, line });
    }
  }

  const dynamic = rootNames.flatMap((name) => {
    const escaped = name.replaceAll('$', '\\$');
    const uses = new RegExp(`(?:\\b(?:join|resolve)\\(\\s*|\\bcwd:\\s*|\\bURL\\([^)]*,\\s*)${escaped}\\b(?!\\s*,\\s*['"\`])|\\$\\{${escaped}\\}/\\$\\{`, 'g');
    return [...source.matchAll(uses)].map((match) => lineAt(match.index));
  });
  return { paths, dynamic };
}

/** What a file is to its package: part of what it ships, or read by its tests, or by a gate leg. */
export function kindOf(path) {
  if (/\/e2e\/|\/playwright\.config\./.test(path)) return 'e2e';
  if (/\/gate\//.test(path)) return 'desktop';
  if (/\/src-tauri\//.test(path)) return 'rust';
  if (/\/(?:__tests__|tests?)\/|\.(?:node-)?test(?:-hooks)?\.|\/vitest\.config\.|\/tsconfig\.test\.json$/.test(path)) return 'test';
  return 'source';
}

/** `files` and every module they import by a relative path, as far as the tree has them. */
export function importClosure(root, files, tree) {
  const seen = new Set(files);
  for (const file of seen) {
    if (!/\.[cm]?[jt]s$/.test(file) || !existsSync(join(root, file))) continue;
    for (const [, specifier] of readFileSync(join(root, file), 'utf8').matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const target = tree.find(under(posix.dirname(file), specifier));
      if (target !== undefined) seen.add(target);
    }
  }
  return [...seen];
}

/**
 * Every package's source and config, read: the `references` out of a package that the
 * workspace graph does not already hold ([{ from, to, kind, file, line }]), and the `dynamic`
 * files. A script outside the packages brings the modules it imports.
 */
export function scanPackages(root, packages, tree = readTree(root)) {
  const references = [];
  const dynamic = [];
  for (const { dir } of packages) {
    const reachable = dependenciesOf(packages, dir);
    const sources = tree.files
      .filter((path) => isUnder(path, dir) && SCANNED.test(path) && existsSync(join(root, path)))
      .map((path) => ({ path, text: readFileSync(join(root, path), 'utf8'), home: dir, packages, tree }));
    const imported = sources.flatMap(exportedDirectories);
    for (const file of sources) {
      const found = pathsLeaving({ ...file, imported });
      if (found.dynamic.length > 0) dynamic.push(file.path);
      for (const { to: named, line } of found.paths) {
        if (reachable.has(ownerOf(packages, named)?.dir)) continue;
        const all = ownerOf(packages, named) ? [named] : importClosure(root, [named], tree);
        for (const to of all) references.push({ from: dir, to, kind: kindOf(file.path), file: file.path, line });
      }
    }
  }
  return { references, dynamic };
}

/**
 * What the root checks read: [{ from: check, to, file, line }]. The files a check's script
 * names, the modules they import, and the paths those name.
 */
export function scanChecks(root, scripts, names, packages, tree = readTree(root)) {
  return names.flatMap((name) => {
    const words = (scripts[name] ?? '').split(/\s+/).filter((word) => /\.[cm]?js$/.test(word));
    const entries = words.flatMap((word) => {
      if (!word.includes('*')) return [word];
      const [before, after] = word.split('*');
      return tree.files.filter((file) => file.startsWith(before) && file.endsWith(after) && !file.slice(before.length).includes('/'));
    });
    const files = importClosure(root, entries, tree);
    const own = files.map((file) => ({ from: name, to: file, file, line: 1 }));
    const named = files.flatMap((file) =>
      pathsLeaving({ path: file, text: readFileSync(join(root, file), 'utf8'), home: undefined, packages, tree })
        .paths.map(({ to, line }) => ({ from: name, to, file, line })),
    );
    return [...own, ...named];
  });
}
