// protected.mjs — `pnpm brain protected`: whether what only the owner changes is still what
// `brain/protected.json` pinned (ADR-0084).
//
// A pin is `{ what, path, section?, sha256 }`:
//   a file      every byte of it;
//   a section   of a file, from the one line that starts with `section`. Under a heading it
//               runs to the next heading of that level or above; under any other line (a bold
//               lead line over a list) to the next blank line. Blank lines at its end are left out;
//   a folder    every file under it, by path and content.
// `list` pins the pins themselves (what, path and section, in order), so taking one out shows.
//
// A tripwire, not a lock: a change to a pinned thing needs a second, deliberate edit here, which
// the diff then shows. It proves the change was noticed, not who approved it. `--write` makes
// that second edit; nothing else in the repo calls it.
//
//   pnpm brain protected [--write] [--root <dir>]

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const FILE = 'brain/protected.json';

export const summary = 'whether what only the owner changes still matches its pins (--write re-pins)';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

const staysInside = (rel) => typeof rel === 'string' && rel.length > 0 && !isAbsolute(rel) && !rel.split(/[\\/]/).includes('..');

const PIN_KEYS = ['what', 'path', 'section', 'sha256'];
const FILE_KEYS = ['about', 'pins', 'list'];

/** The pins as given, or a throw: a typo in this file must never read as a pass. */
export function readPins(root) {
  let config;
  try {
    config = JSON.parse(readFileSync(join(root, FILE), 'utf8'));
  } catch (error) {
    throw new Error(`${FILE} cannot be read: ${error.message}`);
  }
  const unknown = (keys, allowed) => keys.find((key) => !allowed.includes(key));
  const stray = unknown(Object.keys(config), FILE_KEYS);
  if (stray !== undefined) throw new Error(`${FILE}: "${stray}" is no part of it; it holds ${FILE_KEYS.join(', ')}`);
  if (!Array.isArray(config.pins) || config.pins.length === 0) throw new Error(`${FILE} names no pin`);
  for (const pin of config.pins) {
    const label = JSON.stringify(pin);
    const strayKey = unknown(Object.keys(pin), PIN_KEYS);
    if (strayKey !== undefined) throw new Error(`${FILE}: "${strayKey}" is no part of a pin (${PIN_KEYS.join(', ')}): ${label}`);
    if (!staysInside(pin.path)) throw new Error(`${FILE}: a pin's path is a relative one inside the repo: ${label}`);
    if (typeof pin.what !== 'string' || pin.what.trim() === '') throw new Error(`${FILE}: a pin says what it is: ${label}`);
    if (pin.section !== undefined && (typeof pin.section !== 'string' || pin.section.trim() === '')) {
      throw new Error(`${FILE}: a pin's section is the start of its first line, or is left out: ${label}`);
    }
  }
  return config;
}

/** The lines of one section, as the header of this file defines it. Throws when it is not there once. */
function sectionOf(text, start) {
  const lines = text.split('\n');
  // A line inside a code fence is never a heading: `# a comment` there ends nothing.
  let fenced = false;
  const inFence = lines.map((line) => {
    const fence = /^\s*(?:```|~~~)/.test(line);
    if (fence) fenced = !fenced;
    return fenced || fence;
  });
  const starts = lines.flatMap((line, i) => (line.startsWith(start) && !inFence[i] ? [i] : []));
  if (starts.length !== 1) throw new Error(starts.length === 0 ? `no line starts with "${start}"` : `${starts.length} lines start with "${start}"`);
  const [first] = starts;
  const level = /^(#+) /.exec(lines[first])?.[1].length;
  const ends = (line, i) => (level === undefined ? line.trim() === '' : !inFence[i] && new RegExp(`^#{1,${level}} `).test(line));
  let end = first + 1;
  while (end < lines.length && !ends(lines[end], end)) end += 1;
  while (lines[end - 1].trim() === '') end -= 1;
  return lines.slice(first, end).join('\n');
}

/** Every file under a folder as "<hash>  <path>" lines, sorted; a link by where it points. */
function listingOf(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== '.DS_Store')
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      const name = `${prefix}${entry.name}`;
      if (entry.isDirectory()) return listingOf(path, `${name}/`);
      return [`${sha256(entry.isSymbolicLink() ? `link to ${readlinkSync(path)}` : readFileSync(path))}  ${name}`];
    });
}

/** What a pin covers in this tree, and its hash: `{ text, sha256 }`. Throws when it is not there. */
export function pinned(root, { path, section }) {
  const full = join(root, path);
  if (!existsSync(full)) throw new Error(`the ${section === undefined ? 'file or folder' : 'file'} is gone`);
  if (lstatSync(full).isDirectory()) {
    if (section !== undefined) throw new Error('a folder has no sections');
    const text = listingOf(full).join('\n');
    return { text, sha256: sha256(text) };
  }
  if (section === undefined) {
    const bytes = readFileSync(full);
    return { text: bytes.toString('utf8'), sha256: sha256(bytes) };
  }
  const text = sectionOf(readFileSync(full, 'utf8'), section);
  return { text, sha256: sha256(text) };
}

/** The hash of the list itself: what is pinned, not what it hashed to. */
export function listHash(pins) {
  return sha256(JSON.stringify(pins.map(({ what, path, section }) => [what, path, section ?? null])));
}

const nameOf = ({ what, path, section }) => `${path}${section === undefined ? '' : ` § "${section}"`} (${what})`;

/** Every pin that no longer matches, one line each; [] when all do. Throws on a malformed file. */
export function checkPins(root) {
  const { pins, list } = readPins(root);
  const problems = pins.flatMap((pin) => {
    try {
      return pinned(root, pin).sha256 === pin.sha256 ? [] : [`${nameOf(pin)}: changed`];
    } catch (error) {
      return [`${nameOf(pin)}: ${error.message}`];
    }
  });
  if (listHash(pins) !== list) problems.push(`${FILE}: its list of pins changed (one was added, taken out, moved or reworded)`);
  return problems;
}

/** The same pins, hashed from the tree as it is. Throws when one of them is not there. */
export function repin(root, config) {
  const pins = config.pins.map((pin) => {
    try {
      return { ...pin, sha256: pinned(root, pin).sha256 };
    } catch (error) {
      throw new Error(`${nameOf(pin)}: ${error.message}; nothing was written`);
    }
  });
  return { ...config, pins, list: listHash(pins) };
}

/** The file's text: one pin a line, so a re-pin is a one-line diff. */
export function format({ about, pins, list }) {
  const row = ({ what, path, section, sha256: hash }) =>
    `    { ${[['what', what], ['path', path], ['section', section], ['sha256', hash]]
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      .join(', ')} }`;
  return `{\n  "about": ${JSON.stringify(about)},\n  "pins": [\n${pins.map(row).join(',\n')}\n  ],\n  "list": ${JSON.stringify(list)}\n}\n`;
}

const WHAT_TO_DO = [
  'These are what only the owner changes (docs/engineering/PROCESS.md, "The protected set").',
  '  Not meant: undo the change.',
  '  Meant, and named in the task\'s plan or its Decisions: `pnpm brain protected --write`, commit',
  `  ${FILE} with the change, and say in the pull request what changed and why.`,
  '  Never re-pin to get a check green.',
].join('\n');

export function run(args) {
  const { values } = parseArgs({ args, options: { write: { type: 'boolean' }, root: { type: 'string' } } });
  const root = values.root ? resolve(values.root) : REPO;
  if (values.write) {
    const config = repin(root, readPins(root));
    writeFileSync(join(root, FILE), format(config));
    console.log(`protected: ${config.pins.length} pins written to ${FILE}; commit it with the change it follows`);
    return 0;
  }
  const { pins } = readPins(root);
  const problems = checkPins(root);
  if (problems.length === 0) {
    console.log(`protected: ${pins.length} pins match`);
    return 0;
  }
  console.error(`protected: ${problems.length} of ${pins.length + 1} checks failed\n${problems.map((line) => `  ${line}`).join('\n')}\n${WHAT_TO_DO}`);
  return 1;
}
