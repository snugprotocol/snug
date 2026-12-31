// journal.mjs — reads the entries the slice loop writes into a task's journal.
//
// The headings are the contract (`### <date> — <who and what>`; a time after the date is read too):
//   — verify slice <k>[, second pass] (<model>/<effort>)    a verifier's entry
//   — slice <k> verifier (<model>/<effort>)                 the same, as PR #225 wrote it
//   — slice <k> (<model>/<effort>)                          what the slice did
//   — slice <k> fix <n> (<model>/<effort>)                  a fix round
// Anything else (the conductor, a plan review) is none of these, whatever it says. In the
// entries of a slice, a `- **Tests**: `<command>`` line names a check, and in the close-out's a
// `- **Full suite**: `<command>` · tree <sha> · exit <n>` line is a run of the whole suite.

const VERIFIER = /^### \S+(?: \d\d:\d\d)? — (?:verify slice (\d+)|slice (\d+) verifier)\b/;
const FIX = /^### \S+(?: \d\d:\d\d)? — slice \d+ fix \d+\b/;
const BUILD = /^### \S+(?: \d\d:\d\d)? — slice (\d+)(?: fix \d+)? \(/;
const VERDICT = /^(?:- )?(?:\*\*Verdict(?:\*\*:|:\*\*) *)?(?:\*\*)?(PASS|FAIL)\b/m;

/** The journal's `### ` entries: [{ heading, body }]. */
function entries(text) {
  return text
    .split(/^(?=###? )/m)
    .filter((part) => part.startsWith('### '))
    .map((part) => {
      const end = part.indexOf('\n');
      return end === -1 ? { heading: part, body: '' } : { heading: part.slice(0, end), body: part.slice(end + 1) };
    });
}

/** Every verifier entry in order: { slice, verdict }, `UNREAD` where it states neither. */
export function readVerdicts(text) {
  return entries(text).flatMap(({ heading, body }) => {
    const match = VERIFIER.exec(heading);
    if (match === null) return [];
    return [{ slice: Number(match[1] ?? match[2]), verdict: VERDICT.exec(body)?.[1] ?? 'UNREAD' }];
  });
}

/**
 * What the verifiers said of slice `k` as it now stands: { verdict } of the last entry, undefined
 * when the slice or a fix wrote one after it, and whether the slice was ever `judged`.
 */
export function standingVerdict(text, k) {
  let verdict;
  let judged = false;
  for (const { heading, body } of entries(text)) {
    if (Number(BUILD.exec(heading)?.[1]) === k) verdict = undefined;
    const [said] = readVerdicts(`${heading}\n${body}`);
    if (said?.slice !== k) continue;
    verdict = said.verdict;
    judged = true;
  }
  return { verdict, judged };
}

export const countFixRounds = (text) => entries(text).filter(({ heading }) => FIX.test(heading)).length;

/** A field of the task header (`- **Name**: value`), read above the first section only. */
export function headerField(text, name) {
  const header = text.split(/^## /m)[0];
  const line = header.split('\n').find((candidate) => candidate.startsWith(`- **${name}**:`));
  return line?.slice(`- **${name}**:`.length).trim();
}

/** What slice `k` and its fix rounds wrote: the bodies of their entries, in order. */
const buildEntries = (text, k) =>
  entries(text)
    .filter(({ heading }) => Number(BUILD.exec(heading)?.[1]) === k)
    .map(({ body }) => body);

export const hasSliceEntry = (text, k) => buildEntries(text, k).length > 0;

/** The commands slice `k` and its fix rounds say prove it, each once, in the order first named. */
export const readTestCommands = (text, k) => [
  ...new Set(buildEntries(text, k).flatMap((body) => [...body.matchAll(/^- \*\*Tests\*\*: *`([^`\n]+)`/gm)].map((match) => match[1]))),
];

/**
 * What a slice's record leaves for the slices after it: the text under each heading `## For
 * later slices`, sub-headings included, up to the next section or entry. A heading that says
 * more, or has nothing under it, gives an empty text: something was meant, and cannot be read.
 */
export const readNotes = (text) =>
  text
    .split(/^(?=## |### \S+(?: \d\d:\d\d)? — )/m)
    .filter((part) => /^## For later slices\b/i.test(part))
    .map((part) => /^## For later slices *\n([\s\S]*)/i.exec(part)?.[1].trim() ?? '');

/** The last full-suite run slice `k` recorded: { tree, exit }, or undefined. */
export function readFullSuite(text, k) {
  const runs = buildEntries(text, k).flatMap((body) => [...body.matchAll(/^- \*\*Full suite\*\*: *`[^`\n]+` · tree ([0-9a-f]+) · exit (\d+)/gm)]);
  const last = runs.at(-1);
  return last && { tree: last[1], exit: Number(last[2]) };
}
