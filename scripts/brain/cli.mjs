#!/usr/bin/env node
// cli.mjs — `pnpm brain <command>`: the entry point of the repo's engineering tooling.
//
// It holds no command of its own. Every module in `commands/` is one: the file name is the
// command's name, and it exports `summary` (one line) and `run(args)`, which returns the exit
// code (nothing means 0) and throws to fail. Adding a command is adding a file.
//
// Exit codes: 0 done · 1 the command failed · 2 no such command.

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const COMMANDS = join(dirname(fileURLToPath(import.meta.url)), 'commands');

const load = (name) => import(pathToFileURL(join(COMMANDS, `${name}.mjs`)).href);

async function main([name, ...args]) {
  const names = readdirSync(COMMANDS)
    .filter((file) => file.endsWith('.mjs'))
    .map((file) => file.slice(0, -'.mjs'.length))
    .sort();

  if (name === undefined || name === '--help') {
    const width = Math.max(...names.map((known) => known.length));
    console.log('usage: pnpm brain <command> [options]\n');
    for (const known of names) console.log(`  ${known.padEnd(width)}  ${(await load(known)).summary}`);
    return 0;
  }
  // Matched against the listing, so a name can never be a path out of `commands/`.
  if (!names.includes(name)) {
    console.error(`brain: unknown command "${name}"; known: ${names.join(', ')}`);
    return 2;
  }
  try {
    return (await (await load(name)).run(args)) ?? 0;
  } catch (error) {
    console.error(`brain ${name}: ${error.message}`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
