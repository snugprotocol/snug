// journal.mjs — reads the entries the slice loop writes into a task's journal.
//
// The headings are the contract (`### <date> — <who and what>`):
//   — verify slice <k>[, second pass] (<model>/<effort>)    a verifier's entry
//   — slice <k> verifier (<model>/<effort>)                 the same, as PR #225 wrote it
//   — slice <k> fix <n> (<model>/<effort>)                  a fix round
// Anything else (a slice, the conductor, a plan review) is not a verdict, whatever it says.

const VERIFIER = /^### \S+ — (?:verify slice (\d+)|slice (\d+) verifier)\b/;
const FIX = /^### \S+ — slice \d+ fix \d+\b/;
const VERDICT = /^(?:- )?(?:\*\*Verdict\*\*: *)?(?:\*\*)?(PASS|FAIL)\b/m;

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

export const countFixRounds = (text) => entries(text).filter(({ heading }) => FIX.test(heading)).length;

/** A field of the task header (`- **Name**: value`), read above the first section only. */
export function headerField(text, name) {
  const header = text.split(/^## /m)[0];
  const line = header.split('\n').find((candidate) => candidate.startsWith(`- **${name}**:`));
  return line?.slice(`- **${name}**:`.length).trim();
}
