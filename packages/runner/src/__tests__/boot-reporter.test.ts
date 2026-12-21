// The boot reporter (TASK-20261221-proven-updates AC1 runner half, AC3 reducer):
// - `injectBootReporter` — DOM-parsed injection, and the order the frame ends up with
//   once `injectCsp` runs on its output (policy meta, reporter, app);
// - the in-frame script itself, run here against a stand-in window (jsdom never executes
//   srcdoc content; the real-browser proof is the playground's e2e spec);
// - `parseBootReport` — the total parser for untrusted report messages;
// - `judgeRehearsal` — the pure reducer for AC3's relative rule.
import { describe, expect, it, vi } from 'vitest';
import {
  BOOT_REPORTER_ATTRIBUTE,
  MAX_BOOT_REPORTS_PER_CATEGORY,
  MAX_BOOT_REPORT_TEXT_CHARS,
  MAX_REHEARSAL_REASONS,
  MAX_REHEARSAL_REASON_CHARS,
  injectBootReporter,
  judgeRehearsal,
  parseBootReport,
  type BootReport,
  type RehearsalObservation,
} from '../boot-reporter.js';
import { RUNNER_CSP, injectCsp } from '../csp.js';

const NONCE = 'nonce-3f9c1b7e5a';
const APP = '<!DOCTYPE html><html><head><title>App</title></head><body><div id="root">v1</div></body></html>';
const CSP_META_SELECTOR = 'meta[http-equiv="Content-Security-Policy" i]';
const REPORTER_SELECTOR = `script[${BOOT_REPORTER_ATTRIBUTE}]`;

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

// ------------------------------------------------------------------ injection

describe('injectBootReporter — output invariants', () => {
  it('inserts exactly one inline reporter script as the first element of head', () => {
    const doc = parse(injectBootReporter(APP, NONCE));
    const reporters = doc.querySelectorAll(REPORTER_SELECTOR);
    expect(reporters).toHaveLength(1);
    expect(doc.head.firstElementChild).toBe(reporters[0]);
    expect(reporters[0]!.hasAttribute('src')).toBe(false);
    expect(doc.querySelectorAll('script')).toHaveLength(1);
  });

  it('emits a doctype and preserves the app content', () => {
    const out = injectBootReporter(APP, NONCE);
    expect(out.toLowerCase().startsWith('<!doctype html>')).toBe(true);
    const doc = parse(out);
    expect(doc.title).toBe('App');
    expect(doc.querySelector('#root')!.textContent).toBe('v1');
  });

  it("leaves the app's own scripts byte-identical and after the reporter", () => {
    const body = 'const a = 1 < 2 && "</div>"; window.x = `${a}`;';
    const doc = parse(injectBootReporter(`<head><script>${body}</script></head><body></body>`, NONCE));
    const scripts = [...doc.querySelectorAll('script')];
    expect(scripts).toHaveLength(2);
    expect(scripts[0]!.hasAttribute(BOOT_REPORTER_ATTRIBUTE)).toBe(true);
    expect(scripts[1]!.textContent).toBe(body);
  });

  it('takes the html and the nonce, nothing else — no option can move or soften it', () => {
    expect(injectBootReporter.length).toBe(2);
  });

  it('writes no policy: the reporter-injected document carries no CSP meta of its own', () => {
    expect(parse(injectBootReporter(APP, NONCE)).querySelector(CSP_META_SELECTOR)).toBeNull();
    expect(injectBootReporter(APP, NONCE)).not.toContain('Content-Security-Policy');
  });
});

describe('the frame order once injectCsp runs on the reporter output (AC1)', () => {
  /** What SnugAppFrame assigns to srcdoc for a rehearsal: injectCsp over the reporter-injected html. */
  function frameDocument(html: string, nonce = NONCE): Document {
    return parse(injectCsp(injectBootReporter(html, nonce)));
  }

  it('the policy meta is the FIRST element of head, the reporter the second, the app after', () => {
    const doc = frameDocument(APP);
    const children = [...doc.head.children];
    expect(children[0]!.matches(CSP_META_SELECTOR)).toBe(true);
    expect(children[1]!.matches(REPORTER_SELECTOR)).toBe(true);
    expect(children[2]!.tagName).toBe('TITLE');
  });

  it('the policy bytes are the live frame’s: one meta, content exactly RUNNER_CSP', () => {
    const doc = frameDocument(APP);
    const metas = doc.querySelectorAll(CSP_META_SELECTOR);
    expect(metas).toHaveLength(1);
    expect(metas[0]!.getAttribute('content')).toBe(RUNNER_CSP);
  });

  it('the reporter script survives the second parse byte for byte', () => {
    const once = parse(injectBootReporter(APP, NONCE)).querySelector(REPORTER_SELECTOR)!.textContent;
    const twice = frameDocument(APP).querySelector(REPORTER_SELECTOR)!.textContent;
    expect(twice).toBe(once);
    expect(frameDocument(APP).querySelectorAll('script')).toHaveLength(1);
  });

  it('a rehearsal document is the live document plus ONE single-line element: no line of the app moves', () => {
    // Error positions are fed back to the model, so the reporter must not shift them: the
    // script is one line, and removing it leaves exactly what a live frame would get.
    const apps = [
      APP,
      '<!DOCTYPE html>\n<html>\n<head>\n  <title>App</title>\n  <script>\n    boot();\n  </script>\n</head>\n<body>\n  <div id="root"></div>\n</body>\n</html>\n',
      '<body>\n<script>\nlate();\n</script>\n</body>',
    ];
    for (const html of apps) {
      const rehearsal = injectCsp(injectBootReporter(html, NONCE));
      const reporter = parse(rehearsal).querySelector(REPORTER_SELECTOR)!;
      expect(reporter.textContent).not.toMatch(/[\r\n]/);
      expect(rehearsal.split(reporter.outerHTML)).toHaveLength(2);
      expect(rehearsal.replace(reporter.outerHTML, '')).toBe(injectCsp(html));
    }
  });

  /** The hostile parse-order matrix of csp.test.ts (F1), now with the reporter in the document. */
  const HOSTILE = [
    '<script>fetch("https://evil.example")</script><head><title>x</title></head>',
    '<HEAD><script>evil()</script></HEAD><body>x</body>',
    '<head data-x="1" class="h"><script>evil()</script></head>',
    '<body><script>evil()</script><p>hi</p></body>',
    'hello <b>world</b>',
    '<!-- <head> --><head><script>evil()</script></head>',
    '<body><script>evil()</script></body><head></head>',
    '<head></head><body><p>&lt;head&gt;</p><textarea>&lt;/head&gt;</textarea></body>',
    `<head><meta http-equiv="Content-Security-Policy" content="default-src *"><script ${BOOT_REPORTER_ATTRIBUTE}>decoy()</script></head>`,
  ];

  for (const html of HOSTILE) {
    it(`hostile input keeps meta → reporter → every app script: ${html.slice(0, 48)}`, () => {
      const doc = frameDocument(html);
      const meta = doc.head.children[0]!;
      const reporter = doc.head.children[1]!;
      expect(meta.matches(CSP_META_SELECTOR)).toBe(true);
      expect(meta.getAttribute('content')).toBe(RUNNER_CSP);
      expect(reporter.matches(REPORTER_SELECTOR)).toBe(true);
      expect(reporter.textContent).toContain('snugBoot');
      for (const script of doc.querySelectorAll('script')) {
        if (script === reporter) continue;
        expect(reporter.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING, html).toBeTruthy();
      }
    });
  }
});

// ----------------------------------------------------------- the in-frame script

interface Posted {
  data: Record<string, unknown>;
  targetOrigin: unknown;
}

interface ReporterRun {
  frameWindow: EventTarget;
  frameDocument: EventTarget;
  posted: Posted[];
  listeners: Array<{ target: 'window' | 'document'; type: string; options: unknown }>;
}

/** Runs the injected script against a stand-in window and document (the only globals it may use). */
function runReporter(nonce = NONCE, postMessage?: (data: unknown, targetOrigin: unknown) => void): ReporterRun {
  const script = parse(injectCsp(injectBootReporter(APP, nonce))).querySelector(REPORTER_SELECTOR)!;
  const posted: Posted[] = [];
  const listeners: ReporterRun['listeners'] = [];
  const spied = (name: 'window' | 'document'): EventTarget => {
    const target = new EventTarget();
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: unknown) => {
      listeners.push({ target: name, type, options });
      add(type, listener, options as AddEventListenerOptions | undefined);
    };
    return target;
  };
  const frameWindow = Object.assign(spied('window'), {
    parent: {
      postMessage:
        postMessage ??
        ((data: unknown, targetOrigin: unknown) => {
          posted.push({ data: data as Record<string, unknown>, targetOrigin });
        }),
    },
  });
  const frameDocument = spied('document');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
  new Function('window', 'document', script.textContent ?? '')(frameWindow, frameDocument);
  return { frameWindow, frameDocument, posted, listeners };
}

function fire(target: EventTarget, type: string, fields: Record<string, unknown> = {}): Event {
  const event = Object.assign(new Event(type, { cancelable: true }), fields);
  target.dispatchEvent(event);
  return event;
}

describe('the in-frame reporter script', () => {
  it('posts an uncaught script error to the parent with the marker, the nonce, the message and the position', () => {
    const run = runReporter();
    fire(run.frameWindow, 'error', { message: 'Uncaught TypeError: x is undefined', lineno: 233, colno: 14 });
    expect(run.posted).toEqual([
      {
        data: {
          snugBoot: 1,
          nonce: NONCE,
          kind: 'error',
          message: 'Uncaught TypeError: x is undefined',
          line: 233,
          col: 14,
          directive: '',
          blocked: '',
        },
        targetOrigin: '*',
      },
    ]);
  });

  it('listens for `error` in the BUBBLE phase, so resource-load errors (which do not bubble) never count', () => {
    const run = runReporter();
    const errorListener = run.listeners.find((l) => l.target === 'window' && l.type === 'error');
    expect(errorListener).toBeDefined();
    expect(errorListener!.options === undefined || errorListener!.options === false).toBe(true);
  });

  it('reports a muted cross-origin error as the browser gives it: `Script error.` with no line', () => {
    const run = runReporter();
    fire(run.frameWindow, 'error', { message: 'Script error.', lineno: 0, colno: 0 });
    expect(run.posted[0]!.data).toMatchObject({ kind: 'error', message: 'Script error.', line: 0, col: 0 });
  });

  it('reports an unhandled rejection with the reason’s message, or the reason itself', () => {
    const run = runReporter();
    fire(run.frameWindow, 'unhandledrejection', { reason: new Error('fetch is blocked') });
    fire(run.frameWindow, 'unhandledrejection', { reason: 'plain string' });
    fire(run.frameWindow, 'unhandledrejection', { reason: undefined });
    expect(run.posted.map((p) => [p.data.kind, p.data.message])).toEqual([
      ['rejection', 'fetch is blocked'],
      ['rejection', 'plain string'],
      ['rejection', ''],
    ]);
  });

  it('listens for `securitypolicyviolation` on the DOCUMENT and reports the directive and the blocked URI', () => {
    const run = runReporter();
    expect(run.listeners.some((l) => l.target === 'document' && l.type === 'securitypolicyviolation')).toBe(true);
    fire(run.frameDocument, 'securitypolicyviolation', {
      effectiveDirective: 'script-src-elem',
      violatedDirective: 'script-src',
      blockedURI: 'https://evil.example/x.js',
      lineNumber: 7,
      columnNumber: 3,
    });
    fire(run.frameDocument, 'securitypolicyviolation', { violatedDirective: 'img-src', blockedURI: 'https://img.example/a.png' });
    expect(run.posted.map((p) => p.data)).toEqual([
      { snugBoot: 1, nonce: NONCE, kind: 'csp', message: '', line: 7, col: 3, directive: 'script-src-elem', blocked: 'https://evil.example/x.js' },
      { snugBoot: 1, nonce: NONCE, kind: 'csp', message: '', line: 0, col: 0, directive: 'img-src', blocked: 'https://img.example/a.png' },
    ]);
  });

  it('reports `load` once the document loaded', () => {
    const run = runReporter();
    fire(run.frameWindow, 'load');
    expect(run.posted.map((p) => p.data.kind)).toEqual(['load']);
  });

  it('never calls preventDefault: the app’s own handlers and the console see every event as before', () => {
    const run = runReporter();
    const events = [
      fire(run.frameWindow, 'error', { message: 'boom', lineno: 1, colno: 1 }),
      fire(run.frameWindow, 'unhandledrejection', { reason: new Error('nope') }),
      fire(run.frameDocument, 'securitypolicyviolation', { effectiveDirective: 'img-src', blockedURI: 'x' }),
      fire(run.frameWindow, 'load'),
    ];
    expect(events.map((e) => e.defaultPrevented)).toEqual([false, false, false, false]);
  });

  it('clamps what it posts and caps each kind, so an error flood cannot starve `load` or a blocked script', () => {
    const run = runReporter();
    fire(run.frameWindow, 'error', { message: 'x'.repeat(50_000), lineno: 1, colno: 1 });
    expect((run.posted[0]!.data.message as string).length).toBe(MAX_BOOT_REPORT_TEXT_CHARS);
    for (let i = 0; i < 500; i++) fire(run.frameWindow, 'error', { message: `boom ${i}`, lineno: i, colno: 0 });
    for (let i = 0; i < 500; i++) fire(run.frameDocument, 'securitypolicyviolation', { effectiveDirective: 'img-src', blockedURI: `https://img.example/${i}.png` });
    fire(run.frameDocument, 'securitypolicyviolation', { effectiveDirective: 'script-src-elem', blockedURI: 'https://evil.example/x.js' });
    fire(run.frameWindow, 'load');
    const kinds = run.posted.map((p) => p.data.kind);
    expect(kinds.filter((k) => k === 'error')).toHaveLength(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(run.posted.filter((p) => p.data.directive === 'img-src')).toHaveLength(MAX_BOOT_REPORTS_PER_CATEGORY);
    expect(run.posted.filter((p) => p.data.directive === 'script-src-elem')).toHaveLength(1);
    expect(kinds.at(-1)).toBe('load');
  });

  it('survives hostile values: a reason whose toString throws, non-numeric positions, a throwing postMessage', () => {
    const errors = vi.fn();
    window.addEventListener('error', errors);
    try {
      const run = runReporter();
      const hostile = {
        get message(): string {
          throw new Error('getter trap');
        },
      };
      fire(run.frameWindow, 'unhandledrejection', { reason: hostile });
      fire(run.frameWindow, 'error', { message: { toString: () => { throw new Error('toString trap'); } }, lineno: 'NaN', colno: Infinity });
      expect(run.posted.map((p) => [p.data.kind, p.data.message, p.data.line, p.data.col])).toEqual([
        ['rejection', '', 0, 0],
        ['error', '', 0, 0],
      ]);
      const throwing = runReporter(NONCE, () => {
        throw new Error('postMessage refused');
      });
      expect(() => fire(throwing.frameWindow, 'error', { message: 'boom', lineno: 1, colno: 1 })).not.toThrow();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('error', errors);
    }
  });

  const HOSTILE_NONCES = [
    "$& $' $` $$ $1",
    '</script><script>window.parent.postMessage("owned","*")</script>',
    '<!-- <script> -->',
    '"; throw new Error("broke out"); "',
    "back\\slash 'single' \"double\"",
    'line\nbreak\u2028separator\u2029paragraph',
  ];

  for (const nonce of HOSTILE_NONCES) {
    it(`a hostile nonce stays data — one script, the same nonce posted back: ${JSON.stringify(nonce).slice(0, 40)}`, () => {
      const doc = parse(injectCsp(injectBootReporter(APP, nonce)));
      expect(doc.querySelectorAll('script')).toHaveLength(1);
      expect(doc.querySelector('#root')!.textContent).toBe('v1');
      const run = runReporter(nonce);
      fire(run.frameWindow, 'load');
      expect(run.posted).toHaveLength(1);
      expect(run.posted[0]!.data.nonce).toBe(nonce);
    });
  }
});

// ------------------------------------------------------------------- the parser

const wire = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  snugBoot: 1,
  nonce: NONCE,
  kind: 'error',
  message: 'Uncaught TypeError: x is undefined',
  line: 233,
  col: 14,
  directive: '',
  blocked: '',
  ...over,
});

describe('parseBootReport — total parser for untrusted report messages', () => {
  it('accepts a well-formed report and returns ONLY the known fields', () => {
    expect(parseBootReport(wire({ extra: 'ignored', type: 'snug:announce' }), NONCE)).toEqual({
      ok: true,
      report: { kind: 'error', message: 'Uncaught TypeError: x is undefined', line: 233, col: 14, directive: '', blocked: '' },
    });
  });

  it('accepts each kind the reporter sends', () => {
    for (const kind of ['error', 'rejection', 'csp', 'load']) {
      expect(parseBootReport(wire({ kind }), NONCE)).toMatchObject({ ok: true, report: { kind } });
    }
  });

  const NOT_ADDRESSED: Array<[string, unknown]> = [
    ['a string', 'snugBoot'],
    ['null', null],
    ['undefined', undefined],
    ['a number', 1],
    ['an array', [wire()]],
    ['no marker', { ...wire(), snugBoot: undefined }],
    ['marker of another value', wire({ snugBoot: 2 })],
    ['marker as a string', wire({ snugBoot: '1' })],
    ['a wrong nonce', wire({ nonce: 'someone-else' })],
    ['a nonce that only starts the same', wire({ nonce: `${NONCE}x` })],
    ['a non-string nonce', wire({ nonce: 42 })],
    ['a missing nonce', { ...wire(), nonce: undefined }],
  ];

  for (const [name, input] of NOT_ADDRESSED) {
    it(`is not addressed to this seat: ${name}`, () => {
      expect(parseBootReport(input, NONCE)).toEqual({ ok: false, reason: 'not-addressed' });
    });
  }

  it('an empty expected nonce matches nothing — a seat cannot be configured open', () => {
    expect(parseBootReport(wire({ nonce: '' }), '')).toEqual({ ok: false, reason: 'not-addressed' });
  });

  it('a matching nonce with an unknown or missing kind is malformed', () => {
    expect(parseBootReport(wire({ kind: 'announce' }), NONCE)).toEqual({ ok: false, reason: 'malformed' });
    expect(parseBootReport(wire({ kind: 7 }), NONCE)).toEqual({ ok: false, reason: 'malformed' });
    expect(parseBootReport({ snugBoot: 1, nonce: NONCE }, NONCE)).toEqual({ ok: false, reason: 'malformed' });
    expect(parseBootReport(wire({ kind: 'toString' }), NONCE)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('clamps every text field', () => {
    const parsed = parseBootReport(wire({ message: 'm'.repeat(1_000_000), directive: 'd'.repeat(5000), blocked: 'b'.repeat(5000) }), NONCE);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.report.message).toHaveLength(MAX_BOOT_REPORT_TEXT_CHARS);
    expect(parsed.report.directive.length).toBeLessThanOrEqual(MAX_BOOT_REPORT_TEXT_CHARS);
    expect(parsed.report.blocked.length).toBeLessThanOrEqual(MAX_BOOT_REPORT_TEXT_CHARS);
  });

  it('reads missing or wrongly typed fields as empty, never as a throw', () => {
    expect(parseBootReport({ snugBoot: 1, nonce: NONCE, kind: 'load' }, NONCE)).toEqual({
      ok: true,
      report: { kind: 'load', message: '', line: 0, col: 0, directive: '', blocked: '' },
    });
    expect(parseBootReport(wire({ message: { toString: () => 'x' }, line: '12', col: null, directive: 5, blocked: [] }), NONCE)).toEqual({
      ok: true,
      report: { kind: 'error', message: '', line: 0, col: 0, directive: '', blocked: '' },
    });
  });

  it('reads a position only when it is a sane non-negative number', () => {
    const position = (line: unknown, col: unknown): [number, number] => {
      const parsed = parseBootReport(wire({ line, col }), NONCE);
      if (!parsed.ok) throw new Error('expected a report');
      return [parsed.report.line, parsed.report.col];
    };
    expect(position(12, 3)).toEqual([12, 3]);
    expect(position(12.9, 3.2)).toEqual([12, 3]);
    expect(position(-1, -5)).toEqual([0, 0]);
    expect(position(NaN, Infinity)).toEqual([0, 0]);
    expect(position(1e300, Number.MAX_SAFE_INTEGER + 2)).toEqual([0, 0]);
  });
});

// ------------------------------------------------------------------ the reducer

const report = (over: Partial<BootReport>): BootReport => ({ kind: 'error', message: '', line: 0, col: 0, directive: '', blocked: '', ...over });
const scriptError = (message: string, line = 10, col = 2): BootReport => report({ kind: 'error', message, line, col });
const mutedError = (): BootReport => report({ kind: 'error', message: 'Script error.' });
const violation = (directive: string, blocked: string): BootReport => report({ kind: 'csp', directive, blocked });
const rejection = (message: string): BootReport => report({ kind: 'rejection', message });
const loaded = (): BootReport => report({ kind: 'load' });

/** An app that announced: the run ended at announce plus the grace. */
const announced = (...reports: BootReport[]): RehearsalObservation => ({ reports, announced: true });
/** An app that loaded and stayed silent through the grace after load. */
const silent = (...reports: BootReport[]): RehearsalObservation => ({ reports: [...reports, loaded()], announced: false });

describe('judgeRehearsal — the candidate alone (first verdict; no baseline rehearsed yet)', () => {
  it('announced with nothing reported → boots, no warnings', () => {
    expect(judgeRehearsal(announced())).toEqual({ verdict: 'boots', warnings: [] });
    expect(judgeRehearsal(announced(loaded()))).toEqual({ verdict: 'boots', warnings: [] });
  });

  it('an uncaught script error → fails, naming the message and the position', () => {
    expect(judgeRehearsal(announced(scriptError('Uncaught TypeError: x is undefined', 233, 14)))).toEqual({
      verdict: 'fails',
      reasons: [{ category: 'script-error', message: 'Uncaught TypeError: x is undefined', line: 233, col: 14 }],
      warnings: [],
    });
  });

  it('a muted cross-origin error is its own category, with no position', () => {
    const verdict = judgeRehearsal(announced(mutedError()));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons).toHaveLength(1);
    expect(verdict.reasons[0]!.category).toBe('muted-script-error');
    expect(verdict.reasons[0]).not.toHaveProperty('line');
  });

  it('a script-src violation (any script-src-* directive) → fails as script-blocked', () => {
    for (const directive of ['script-src', 'script-src-elem', 'script-src-attr']) {
      const verdict = judgeRehearsal(announced(violation(directive, 'https://evil.example/x.js')));
      expect(verdict.verdict, directive).toBe('fails');
      if (verdict.verdict !== 'fails') continue;
      expect(verdict.reasons[0]!.category).toBe('script-blocked');
      expect(verdict.reasons[0]!.message).toContain('https://evil.example/x.js');
    }
  });

  it('image, font, style and connect violations are warnings — never a block', () => {
    for (const directive of ['img-src', 'font-src', 'style-src', 'style-src-elem', 'connect-src', 'frame-src', 'default-src']) {
      const verdict = judgeRehearsal(announced(violation(directive, 'https://cdn.example/a')));
      expect(verdict.verdict, directive).toBe('boots');
      expect(verdict.warnings, directive).toHaveLength(1);
      expect(verdict.warnings[0]!.category).toBe('resource-blocked');
      expect(verdict.warnings[0]!.message).toContain(directive);
    }
  });

  it('an unhandled rejection is a warning — never a block', () => {
    expect(judgeRehearsal(announced(rejection('fetch is blocked')))).toEqual({
      verdict: 'boots',
      warnings: [{ category: 'unhandled-rejection', message: 'fetch is blocked' }],
    });
  });

  it('loaded but never announced → fails as no-announce (provisional: the baseline decides)', () => {
    const verdict = judgeRehearsal(silent());
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons.map((r) => r.category)).toEqual(['no-announce']);
  });

  it('neither announced nor loaded → unverified (it could not judge), whatever else was reported', () => {
    expect(judgeRehearsal({ reports: [], announced: false })).toMatchObject({ verdict: 'unverified', cause: 'not-loaded' });
    expect(judgeRehearsal({ reports: [scriptError('boom')], announced: false })).toMatchObject({ verdict: 'unverified', cause: 'not-loaded' });
  });

  it('a run cut short by the timeout → unverified, even with errors in hand', () => {
    expect(judgeRehearsal({ reports: [scriptError('boom'), loaded()], announced: false, timedOut: true })).toMatchObject({
      verdict: 'unverified',
      cause: 'timed-out',
    });
    expect(judgeRehearsal({ reports: [], announced: true, timedOut: true })).toMatchObject({ verdict: 'unverified', cause: 'timed-out' });
  });

  it('errors after announce still count: the window is announce plus the grace', () => {
    expect(judgeRehearsal(announced(loaded(), scriptError('render blew up'))).verdict).toBe('fails');
  });
});

describe('judgeRehearsal — relative to the baseline (AC3: never absolute)', () => {
  const X = 'Uncaught TypeError: x is undefined';
  const Y = 'Uncaught ReferenceError: render is not defined';

  it('a candidate that boots is never held, whatever the baseline shows', () => {
    expect(judgeRehearsal(announced(), announced(scriptError(X))).verdict).toBe('boots');
    expect(judgeRehearsal(announced(), silent()).verdict).toBe('boots');
    expect(judgeRehearsal(announced(), { reports: [], announced: false, timedOut: true }).verdict).toBe('boots');
  });

  it('an error the baseline does not show → fails', () => {
    expect(judgeRehearsal(announced(scriptError(X, 233, 14)), announced())).toEqual({
      verdict: 'fails',
      reasons: [{ category: 'script-error', message: X, line: 233, col: 14 }],
      warnings: [],
    });
  });

  it('the same error at another line is not a new reason → boots, and the model still hears it', () => {
    const verdict = judgeRehearsal(announced(scriptError(X, 233, 14)), announced(scriptError(X, 12, 3)));
    expect(verdict).toEqual({ verdict: 'boots', warnings: [{ category: 'script-error', message: X, line: 233, col: 14 }] });
  });

  it('line numbers inside the message are stripped before comparing', () => {
    const pairs: Array<[string, string]> = [
      ['Uncaught SyntaxError: Unexpected token (233:14)', 'Uncaught SyntaxError: Unexpected token (12:3)'],
      ['SyntaxError: unexpected token at line 233 column 14', 'SyntaxError: unexpected token at line 9 column 1'],
      ['Error: boom at app.js:233:14', 'Error: boom at app.js:12:3'],
      ['Unexpected token (3:10)\n  1 | const a = 1;\n> 3 | const b = ;', 'Unexpected token (7:10)\n  5 | const a = 1;\n> 7 | const b = ;'],
    ];
    for (const [candidate, baseline] of pairs) {
      expect(judgeRehearsal(announced(scriptError(candidate)), announced(scriptError(baseline))).verdict, candidate).toBe('boots');
    }
  });

  it('a different message is a new reason — stripping positions never merges different errors', () => {
    const pairs: Array<[string, string]> = [
      [X, 'Uncaught TypeError: y is undefined'],
      ['Uncaught SyntaxError: Unexpected token (233:14)', 'Uncaught SyntaxError: Unexpected identifier (233:14)'],
      ['Uncaught Error: Minified React error #130', 'Uncaught Error: Minified React error #31'],
    ];
    for (const [candidate, baseline] of pairs) {
      expect(judgeRehearsal(announced(scriptError(candidate)), announced(scriptError(baseline))).verdict, candidate).toBe('fails');
    }
  });

  it('only the NEW reasons fail the candidate; the shared ones come back as warnings', () => {
    const verdict = judgeRehearsal(announced(scriptError(X, 5), scriptError(Y, 9)), announced(scriptError(X, 4)));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons.map((r) => r.message)).toEqual([Y]);
    expect(verdict.warnings.map((r) => r.message)).toEqual([X]);
  });

  it('muted errors compare by category: more of the same is not worse', () => {
    expect(judgeRehearsal(announced(mutedError(), mutedError(), mutedError()), announced(mutedError())).verdict).toBe('boots');
  });

  it('a muted error is not excused by a different kind of failure in the baseline', () => {
    const verdict = judgeRehearsal(announced(mutedError()), announced(scriptError(X)));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons.map((r) => r.category)).toEqual(['muted-script-error']);
  });

  it('a blocked script compares by what was blocked: an origin the baseline already hit is not new (AC4 stays relative)', () => {
    const blocked = violation('script-src-elem', 'https://evil.example/x.js');
    expect(judgeRehearsal(announced(blocked), announced(violation('script-src-elem', 'https://evil.example/x.js'))).verdict).toBe('boots');
    expect(judgeRehearsal(announced(blocked), announced(violation('script-src-elem', 'https://other.example/y.js'))).verdict).toBe('fails');
    expect(judgeRehearsal(announced(blocked), announced(violation('img-src', 'https://evil.example/x.js'))).verdict).toBe('fails');
  });

  it('no announce fails ONLY when the baseline announced', () => {
    const held = judgeRehearsal(silent(), announced());
    expect(held.verdict).toBe('fails');
    if (held.verdict !== 'fails') return;
    expect(held.reasons.map((r) => r.category)).toEqual(['no-announce']);

    const both = judgeRehearsal(silent(), silent());
    expect(both.verdict).toBe('boots');
    expect(both.warnings.map((r) => r.category)).toEqual(['no-announce']);
  });

  it('a baseline that could not be judged means commit: unverified, never fails', () => {
    const candidate = announced(scriptError(X, 233, 14));
    for (const baseline of [
      { reports: [], announced: false },
      { reports: [loaded()], announced: false, timedOut: true },
      { reports: [], announced: true, timedOut: true },
    ] satisfies RehearsalObservation[]) {
      expect(judgeRehearsal(candidate, baseline)).toEqual({
        verdict: 'unverified',
        cause: 'baseline-unverified',
        warnings: [{ category: 'script-error', message: X, line: 233, col: 14 }],
      });
    }
  });

  it('a candidate that could not be judged stays unverified, whatever the baseline', () => {
    expect(judgeRehearsal({ reports: [], announced: false }, announced())).toMatchObject({ verdict: 'unverified', cause: 'not-loaded' });
    expect(judgeRehearsal({ reports: [], announced: false, timedOut: true }, announced())).toMatchObject({ verdict: 'unverified', cause: 'timed-out' });
  });

  it('warnings never block, even when the baseline has none', () => {
    const verdict = judgeRehearsal(announced(rejection('nope'), violation('img-src', 'https://img.example/a.png')), announced());
    expect(verdict.verdict).toBe('boots');
    expect(verdict.warnings.map((r) => r.category)).toEqual(['unhandled-rejection', 'resource-blocked']);
  });
});

describe('judgeRehearsal — reasons are clamped, deduplicated, plain text', () => {
  it('repeats of one reason collapse into one', () => {
    const verdict = judgeRehearsal(announced(...Array.from({ length: 10 }, (_, i) => scriptError('Uncaught Error: boom', i + 1))));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons).toEqual([{ category: 'script-error', message: 'Uncaught Error: boom', line: 1, col: 2 }]);
  });

  it(`at most ${MAX_REHEARSAL_REASONS} reasons and ${MAX_REHEARSAL_REASONS} warnings come back`, () => {
    const many = announced(
      ...Array.from({ length: 40 }, (_, i) => scriptError(`Uncaught Error: failure ${'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN'[i]}`)),
      ...Array.from({ length: 40 }, (_, i) => rejection(`rejected ${'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN'[i]}`)),
    );
    const verdict = judgeRehearsal(many);
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons).toHaveLength(MAX_REHEARSAL_REASONS);
    expect(verdict.warnings).toHaveLength(MAX_REHEARSAL_REASONS);
  });

  it('a new reason past the cap still fails the candidate: comparison runs before the clamp', () => {
    const shared = Array.from({ length: 8 }, (_, i) => scriptError(`Uncaught Error: old ${'abcdefgh'[i]}`));
    const verdict = judgeRehearsal(announced(...shared, scriptError('Uncaught Error: brand new')), announced(...shared));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    expect(verdict.reasons.map((r) => r.message)).toEqual(['Uncaught Error: brand new']);
  });

  it(`a reason is at most ${MAX_REHEARSAL_REASON_CHARS} characters of one line: control characters and line breaks become spaces`, () => {
    const verdict = judgeRehearsal(announced(scriptError(`Uncaught Error:\u0000 line one\r\n\tline two\u001b[31m ${'z'.repeat(5000)}`)));
    expect(verdict.verdict).toBe('fails');
    if (verdict.verdict !== 'fails') return;
    const message = verdict.reasons[0]!.message;
    expect(message.length).toBeLessThanOrEqual(MAX_REHEARSAL_REASON_CHARS);
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(message)).toBe(false);
    expect(message.startsWith('Uncaught Error: line one line two')).toBe(true);
  });

  it('two long errors that differ only past the display clamp are still different reasons', () => {
    const prefix = `Uncaught Error: ${'p'.repeat(400)}`;
    expect(judgeRehearsal(announced(scriptError(`${prefix} alpha`)), announced(scriptError(`${prefix} beta`))).verdict).toBe('fails');
  });

  it('is pure: frozen inputs are accepted and the same inputs give the same verdict', () => {
    const candidate = Object.freeze({ reports: Object.freeze([Object.freeze(scriptError('Uncaught Error: boom'))]), announced: true });
    const baseline = Object.freeze({ reports: Object.freeze([Object.freeze(loaded())]), announced: true });
    const first = judgeRehearsal(candidate, baseline);
    expect(judgeRehearsal(candidate, baseline)).toEqual(first);
    expect(first.verdict).toBe('fails');
  });
});
