// e2e/fixtures/proven-apps.ts — the apps the proven-updates browser proof changes
// (TASK-20261221-proven-updates, slice 7). E2E-only; never imported by product code.
//
// Every app here speaks the bridge by hand (protocol frames per packages/protocol/src/frames.ts),
// loads nothing from a CDN, and never calls the agent — so a spec that runs them needs no network
// at all and the only model requests are the chat's own. Each renders what a spec can read from
// INSIDE the running frame: `#title` (what version of the code is on screen), `#status`
// (`ready` once the host has answered), `#count` behind `#inc` (proof the frame still responds:
// its own script is alive, with the state it had before the turn), and `#tables` behind `#probe`
// (the names of the tables the app's REAL database holds, asked through the bridge when pressed —
// how a spec sees that a rehearsed candidate's writes never reached the file).
//
// The strings a scripted edit replaces are exported beside the document that holds them, so a
// spec's `oldString` is the document's own text and cannot drift from it.

/** The heading every app opens with, and what a scripted change makes of it. */
export const heading = (text: string): string => `<h1 id="title">${text}</h1>`;

/** The first statement of every app's script — where a scripted candidate plants a start-up throw. */
export const SCRIPT_OPENING = 'var V = 1, instanceId = null;';
/** The call a throwing candidate adds: a name no document defines, so it throws as the script starts. */
export const MISSING_CALL = 'startUpThatDoesNotExist()';
export const THROWING_OPENING = `${SCRIPT_OPENING} ${MISSING_CALL};`;
/** What Chromium reports for it — the words the not-changed notice must name. */
export const MISSING_CALL_ERROR = 'startUpThatDoesNotExist is not defined';

/** A host outside the runner's CDN allowlist (`.example` is reserved: it resolves nowhere). */
export const OFF_ALLOWLIST_SCRIPT = 'https://cdn.not-on-the-allowlist.example/widget.js';
/** `</head>` of every app, and the same line with a script from that host before it. */
export const HEAD_CLOSE = '</head>';
export const HEAD_CLOSE_WITH_CDN = `<script src="${OFF_ALLOWLIST_SCRIPT}"></script>\n</head>`;

const shell = (opts: { title: string; headingText: string; body: string; script: string }): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${opts.title}</title>
</head>
<body>
${heading(opts.headingText)}
<p id="status">connecting</p>
<button id="inc" type="button">add one</button>
<output id="count">0</output>
<button id="probe" type="button">list tables</button>
<output id="tables"></output>
${opts.body}
<script>
(function () {
  ${SCRIPT_OPENING}
  var count = 0;
  var waiting = {};
  var seq = 0;
  var onFrame = null;
  function setText(id, text) { document.getElementById(id).textContent = text; }
  function cell(row, name) { return row[name] !== undefined ? row[name] : row[0]; }
  function db(sql, params, then) {
    seq += 1;
    var requestId = 'db-' + seq;
    waiting[requestId] = then;
    parent.postMessage({ v: V, type: 'snug:db-request', requestId: requestId, instanceId: instanceId, op: 'exec', sql: sql, params: params || [] }, '*');
  }
  document.getElementById('inc').addEventListener('click', function () {
    count += 1;
    setText('count', String(count));
  });
  // Asked only when pressed: until then this app has made no database call at all.
  document.getElementById('probe').addEventListener('click', function () {
    setText('tables', 'asking');
    db("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name", [], function (r) {
      setText('tables', r.ok ? (r.rows.length === 0 ? 'none' : r.rows.map(function (row) { return cell(row, 'name'); }).join(',')) : 'error');
    });
  });
${opts.script}
})();
</script>
</body>
</html>
`;

/** Announce once on the first host-ready, then run `ready` (a function expression taking no argument). */
const onReady = (appId: string, displayName: string, ready: string): string => `  window.addEventListener('message', function (event) {
    var d = event.data;
    if (event.source !== window.parent || !d || d.v !== V) return;
    if (d.type === 'snug:host-ready' && instanceId === null) {
      instanceId = d.instanceId;
      parent.postMessage({ v: V, type: 'snug:app-announce', appId: '${appId}', displayName: '${displayName}', iconColor: '#3ba36f' }, '*');
      (${ready})();
      return;
    }
    if (d.type === 'snug:db-response' && waiting[d.requestId]) {
      var then = waiting[d.requestId];
      delete waiting[d.requestId];
      then(d);
      return;
    }
    if (typeof onFrame === 'function') onFrame(d);
  });`;

/**
 * TALLY — an app that stores NOTHING: no table, no kv call, before or after a change (its one
 * database call is the `#probe` button's read, made only when a spec presses it). The kind of app
 * (a game, a calculator) that was never rehearsed until slice 17.
 *
 * `asks`: the app also has an `#ask` button that sends ONE message to the agent and shows the
 * reply in `#answer` — a think the spec can hold in flight (the bridge frames are hand-written,
 * so the host's contract synthesis, which looks for the SDK's call, never runs).
 */
export function tallyApp(headingText = 'Tally one', opts: { asks?: boolean } = {}): string {
  const asks = opts.asks === true;
  return shell({
    title: 'Tally',
    headingText,
    body: asks ? '<button id="ask" type="button">ask the agent</button>\n<output id="answer"></output>' : '',
    script: `${
      asks
        ? `  var asked = 0;
  document.getElementById('ask').addEventListener('click', function () {
    asked += 1;
    setText('answer', 'thinking');
    parent.postMessage({ v: V, type: 'snug:app-message', requestId: 'ask-' + asked, instanceId: instanceId, appId: 'e2e-tally',
      action: 'ask', payload: { question: 'what is the tally?' }, state: {}, responseSchema: { answer: 'string' } }, '*');
  });
  onFrame = function (d) {
    if (d.type !== 'snug:app-response' || d.streaming) return;
    setText('answer', d.ok ? String(d.data.answer) : 'error: ' + (d.error && d.error.code));
  };
`
        : ''
    }${onReady('e2e-tally', 'Tally', "function () { setText('status', 'ready'); }")}`,
  });
}

/**
 * NOTES — an app WITH a table: on its first open it creates `notes` and stores one row; every
 * open reads the row count back into `#rows`. Its rehearsal runs against a copy of that data.
 */
export function notesApp(headingText = 'Notes one'): string {
  return shell({
    title: 'Notes',
    headingText,
    body: '<p>rows: <output id="rows">?</output></p>',
    script: `  function showCount() {
    db('SELECT COUNT(*) AS n FROM notes', [], function (r) {
      setText('rows', r.ok ? String(cell(r.rows[0], 'n')) : 'error');
      setText('status', r.ok ? 'ready' : 'db error');
    });
  }
${onReady(
  'e2e-notes',
  'Notes',
  `function () {
        db('CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)', [], function () {
          db('SELECT COUNT(*) AS n FROM notes', [], function (r) {
            var n = r.ok ? cell(r.rows[0], 'n') : -1;
            if (n === 0) db('INSERT INTO notes (body) VALUES (?)', ['the first note'], showCount);
            else showCount();
          });
        });
      }`,
)}`,
  });
}

/** A function of the large app, by number — the text a scripted read finds and a scripted edit replaces. */
export const LARGE_APP_TARGET = 'function renderBanner() {';
export const largeBannerLine = (text: string): string => `    return ${JSON.stringify(text)};`;

/**
 * ATLAS — a LARGE table-less app: about `targetChars` characters of real, parseable code (several
 * thousand small named functions), well past any whole-file share this suite's local model has.
 * Its heading is written by `renderBanner()`, a function in the MIDDLE of the file — so changing
 * what the frame shows means finding that function (the map names it; a read shows it) and
 * editing it, never rewriting the file.
 */
export function atlasApp(targetChars = 180_000): string {
  const filler = (from: number, to: number): string => {
    const lines: string[] = [];
    for (let n = from; n < to; n += 1) {
      const id = String(n).padStart(4, '0');
      lines.push(`  function tile${id}(value) {`, `    var label = 'tile ${id} of the atlas grid';`, `    return label + ': ' + String(value * ${n + 1});`, '  }');
    }
    return lines.join('\n');
  };
  // Each tile is about 130 characters; the banner sits half-way.
  const tiles = Math.ceil(targetChars / 130);
  const half = Math.floor(tiles / 2);
  return shell({
    title: 'Atlas',
    headingText: 'Atlas loading',
    body: '<p id="tiles"></p>',
    script: `${filler(0, half)}
  ${LARGE_APP_TARGET}
${largeBannerLine('Atlas one')}
  }
${filler(half, tiles)}
${onReady('e2e-atlas', 'Atlas', `function () { setText('title', renderBanner()); setText('tiles', tile0001(2)); setText('status', 'ready'); }`)}`,
  });
}
