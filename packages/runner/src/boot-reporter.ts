// The boot reporter: how an embedder REHEARSES an app version before it replaces the one
// that is running (TASK-20261221-proven-updates). Three parts, no frame:
//
//   injectBootReporter  puts one inline script at the start of <head>. The embedder hands
//                       the result to the unmodified SnugAppFrame, whose own injectCsp
//                       then puts the policy meta in front of it — so the frame order is
//                       policy meta, reporter, app, and the rehearsal frame IS the live
//                       frame (same component, same sandbox literal, same policy bytes).
//   parseBootReport     the total parser for what that script posts, plus the intake the
//                       host seats behind its opt-in `bootReport` option.
//   judgeRehearsal      a pure reducer from what a rehearsal observed to a verdict.
//
// What this is NOT: a security control. The reporter runs inside the frame it reports on,
// so app code can read the nonce and post any report it likes — which only lets an app
// pass its own check. C2 (the sandbox and the policy) is what protects the user; the
// verdict only protects the update. Report text is untrusted app output: clamped here,
// and never to be rendered as markup or handed to a model as instructions.

/** The marker field of a report message. Reports are runner-internal — never a `snug:` protocol frame. */
const BOOT_REPORT_MARKER = 'snugBoot';
const BOOT_REPORT_MARKER_VALUE = 1;

/** Marks the injected script element, so a test or a gate can find it in a document. */
export const BOOT_REPORTER_ATTRIBUTE = 'data-snug-boot-reporter';

export const BOOT_REPORT_KINDS = ['error', 'rejection', 'csp', 'load'] as const;
/**
 * What the in-frame script saw: an uncaught script `error`, an unhandled promise
 * `rejection`, a `csp` violation, or the document's `load`.
 */
export type BootReportKind = (typeof BOOT_REPORT_KINDS)[number];

/** Every text field of a report is clamped to this many characters, in the frame and again at the host. */
export const MAX_BOOT_REPORT_TEXT_CHARS = 1000;
/**
 * Reports accepted per category, per host. A cap per CATEGORY rather than one total, so a
 * flood of one kind (forty blocked images) cannot starve the report that decides the
 * verdict (`load`, or the one blocked script).
 */
export const MAX_BOOT_REPORTS_PER_CATEGORY = 16;
/** A verdict carries at most this many reasons, and this many warnings. */
export const MAX_REHEARSAL_REASONS = 5;
/** A reason's message is one line of at most this many characters. */
export const MAX_REHEARSAL_REASON_CHARS = 200;

/** Line and column numbers above this are not positions; they read as 0 (unknown). */
const MAX_POSITION = 10_000_000;
/** How much of a position-stripped message two reasons are compared on. */
const REASON_KEY_CHARS = 500;

/** One report, normalized: only these fields, every string clamped, positions 0 when unknown. */
export interface BootReport {
  readonly kind: BootReportKind;
  /** The error or rejection message. Empty for `csp` and `load`. */
  readonly message: string;
  /** 1-based line in the frame's document, or 0 when the browser gave none (a muted error gives none). */
  readonly line: number;
  readonly col: number;
  /** The violated directive (`script-src-elem`, `img-src`, …). Empty unless `csp`. */
  readonly directive: string;
  /** The blocked URI. Empty unless `csp`. */
  readonly blocked: string;
}

/**
 * The host's opt-in report seat (`RunnerHostOptions.bootReport`). Configure it ONLY on a
 * rehearsal frame, with the nonce given to `injectBootReporter` for that frame's html.
 *
 * One seat hears one rehearsal: the nonce is captured when the host is created and the
 * per-category caps count for the host's lifetime, so mount a fresh frame (a new React
 * `key`, a new nonce) for each version rehearsed — never reuse one for the baseline.
 */
export interface BootReportOptions {
  /**
   * Embedder-minted, one per rehearsal frame. It ties reports to the html they were
   * injected into; it is not a secret from the app (see the header). Empty matches nothing.
   */
  readonly nonce: string;
  /** Called with each accepted report, in arrival order. Report text is untrusted. */
  readonly onReport: (report: BootReport) => void;
}

export type BootReportParse =
  | { readonly ok: true; readonly report: BootReport }
  /**
   * `not-addressed`: not a report for this nonce — the caller treats the message as if
   * the seat did not exist. `malformed`: it carries the marker and the nonce but no usable
   * report — consumed and dropped.
   */
  | { readonly ok: false; readonly reason: 'not-addressed' | 'malformed' };

// ------------------------------------------------------------------ injection

/** A JS string literal that is safe inside an inline <script>: no `<`, `>`, `&` or line separator survives raw. */
function scriptStringLiteral(value: string): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/**
 * The script that runs inside the rehearsal frame. It touches `window` and `document`
 * only, never calls preventDefault (the app's own handlers and the console see every
 * event as before), and can never throw into the app.
 *
 * - `error` is heard in the BUBBLE phase on window: an uncaught script error targets the
 *   window, while a resource that failed to load fires a non-bubbling `error` on its
 *   element — so a missing image never counts as a script error.
 * - `securitypolicyviolation` is heard on the document, where it bubbles to.
 * - A muted error arrives as `Script error.` with no line — a cross-origin script's in
 *   Chromium, EVERY script's in WebKit (an opaque-origin frame matches no script). It is
 *   posted as the browser gives it and counted apart, so a flood cannot hide a real one.
 *
 * Written readably here and collapsed to ONE line below: an error's line is what the host cuts
 * the model's failing window by, so the reporter must not push the app's lines down. Every line therefore
 * ends a statement or a block — no comment, no line that leans on a line break.
 */
const NONCE_SLOT = '__SNUG_BOOT_NONCE__';
const REPORTER_SOURCE = `(function () {
  var nonce = ${NONCE_SLOT};
  var target = window.parent;
  var counts = {};
  function text(read) {
    try {
      var value = read();
      return value == null ? '' : String(value).slice(0, ${MAX_BOOT_REPORT_TEXT_CHARS});
    } catch (ignored) {
      return '';
    }
  }
  function position(read) {
    try {
      var value = read();
      return typeof value === 'number' && isFinite(value) && value > 0 ? value : 0;
    } catch (ignored) {
      return 0;
    }
  }
  function report(kind, bucket, message, line, col, directive, blocked) {
    counts[bucket] = (counts[bucket] || 0) + 1;
    if (counts[bucket] > ${MAX_BOOT_REPORTS_PER_CATEGORY}) return;
    try {
      target.postMessage({ ${BOOT_REPORT_MARKER}: ${BOOT_REPORT_MARKER_VALUE}, nonce: nonce, kind: kind, message: message, line: line, col: col, directive: directive, blocked: blocked }, '*');
    } catch (ignored) {}
  }
  window.addEventListener('error', function (event) {
    var message = text(function () { return event.message; });
    var line = position(function () { return event.lineno; });
    var muted = line === 0 && message === 'Script error.';
    report('error', muted ? 'muted' : 'error', message, line, position(function () { return event.colno; }), '', '');
  });
  window.addEventListener('unhandledrejection', function (event) {
    var message = text(function () {
      var reason = event.reason;
      return reason && reason.message !== undefined ? reason.message : reason;
    });
    report('rejection', 'rejection', message, 0, 0, '', '');
  });
  document.addEventListener('securitypolicyviolation', function (event) {
    var directive = text(function () { return event.effectiveDirective || event.violatedDirective; });
    var line = position(function () { return event.lineNumber; });
    var col = position(function () { return event.columnNumber; });
    report('csp', directive.indexOf('script-src') === 0 ? 'csp-script' : 'csp', '', line, col, directive, text(function () { return event.blockedURI; }));
  });
  window.addEventListener('load', function () {
    report('load', 'load', '', 0, 0, '', '');
  });
})();`
  .split('\n')
  .map((line) => line.trim())
  .join(' ');

function reporterSource(nonce: string): string {
  // A replacer function, so no `$` sequence in the nonce is read as a replacement pattern.
  return REPORTER_SOURCE.replace(NONCE_SLOT, () => scriptStringLiteral(nonce));
}

/**
 * Injects the boot reporter into untrusted app HTML as the FIRST element of <head>, via
 * DOM parsing — the same discipline as `injectCsp`, for the same reason (a `<script>`
 * before `<head>`, uppercase tags and comment decoys all defeat string insertion).
 *
 * This writes no policy and is not a substitute for `injectCsp`: hand the result to
 * `SnugAppFrame` as its `html`, whose own `injectCsp` then prepends the policy meta. The
 * frame's head therefore starts: policy meta, reporter, then the app — the reporter runs
 * under the policy and before any app script.
 *
 * `nonce` is embedded as data (escaped for an inline script) and comes back in every
 * report; pass the same value as `bootReport.nonce`. Two arguments, no options: nothing
 * can move the reporter or change what it listens for.
 */
export function injectBootReporter(html: string, nonce: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // The text/html parser guarantees html/head/body exist regardless of input.
  const script = doc.createElement('script');
  script.setAttribute(BOOT_REPORTER_ATTRIBUTE, '');
  script.textContent = reporterSource(nonce);
  doc.head.insertBefore(script, doc.head.firstChild);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

// --------------------------------------------------------------------- parsing

const NOT_ADDRESSED: BootReportParse = { ok: false, reason: 'not-addressed' };
const MALFORMED: BootReportParse = { ok: false, reason: 'malformed' };

function isBootReportKind(value: unknown): value is BootReportKind {
  return typeof value === 'string' && (BOOT_REPORT_KINDS as readonly string[]).includes(value);
}

function clampedText(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_BOOT_REPORT_TEXT_CHARS) : '';
}

function sanePosition(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_POSITION ? Math.floor(value) : 0;
}

/**
 * Total parser for a message that may be a boot report. Never throws. A report is
 * addressed to a seat only by the marker AND the exact nonce; unknown fields are ignored
 * and only the six known ones are returned, each clamped.
 */
export function parseBootReport(input: unknown, nonce: string): BootReportParse {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return NOT_ADDRESSED;
  const candidate = input as Record<string, unknown>;
  if (candidate[BOOT_REPORT_MARKER] !== BOOT_REPORT_MARKER_VALUE) return NOT_ADDRESSED;
  if (typeof nonce !== 'string' || nonce.length === 0 || candidate.nonce !== nonce) return NOT_ADDRESSED;
  const kind = candidate.kind;
  if (!isBootReportKind(kind)) return MALFORMED;
  return {
    ok: true,
    report: {
      kind,
      message: clampedText(candidate.message),
      line: sanePosition(candidate.line),
      col: sanePosition(candidate.col),
      directive: clampedText(candidate.directive),
      blocked: clampedText(candidate.blocked),
    },
  };
}

// --------------------------------------------------------------------- reasons

/**
 * Why a start-up was worse, or what the model should hear about it.
 * Blocking (can fail a candidate): `script-error`, `muted-script-error`, `script-blocked`,
 * `no-announce`. Warnings (fed back, never a block): `unhandled-rejection`, `resource-blocked`.
 */
export type RehearsalReasonCategory =
  | 'script-error'
  | 'muted-script-error'
  | 'script-blocked'
  | 'no-announce'
  | 'unhandled-rejection'
  | 'resource-blocked';

/** One reason, as plain text: a single line, clamped, with control characters removed. Still untrusted. */
export interface RehearsalReason {
  readonly category: RehearsalReasonCategory;
  readonly message: string;
  /** Present when the browser reported where. */
  readonly line?: number;
  readonly col?: number;
}

type ReportCategory = Exclude<RehearsalReasonCategory, 'no-announce'> | 'load';

function isMuted(report: BootReport): boolean {
  return report.line === 0 && /^script error\.?$/i.test(report.message.trim());
}

function categoryOf(report: BootReport): ReportCategory {
  switch (report.kind) {
    case 'load':
      return 'load';
    case 'rejection':
      return 'unhandled-rejection';
    case 'csp':
      // script-src, script-src-elem, script-src-attr: the app's code did not run.
      return report.directive.startsWith('script-src') ? 'script-blocked' : 'resource-blocked';
    case 'error':
      return isMuted(report) ? 'muted-script-error' : 'script-error';
  }
}

/**
 * The host's intake behind `bootReport`: answers whether a message from the frame was a
 * report for this seat (and therefore consumed). A matching report goes to `onReport`
 * unless its category is over the cap; a malformed one is consumed and dropped. Anything
 * else is "not mine" — the host carries on exactly as if no seat were configured.
 */
export function createBootReportIntake(options: BootReportOptions): (data: unknown) => boolean {
  const accepted = new Map<ReportCategory, number>();
  return (data) => {
    const parsed = parseBootReport(data, options.nonce);
    if (!parsed.ok) return parsed.reason === 'malformed';
    const category = categoryOf(parsed.report);
    const seen = accepted.get(category) ?? 0;
    if (seen >= MAX_BOOT_REPORTS_PER_CATEGORY) return true; // flood: consumed, dropped
    accepted.set(category, seen + 1);
    options.onReport(parsed.report);
    return true;
  };
}

/** One line of plain text: control characters and line breaks become spaces, then clamped. */
function displayText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > MAX_REHEARSAL_REASON_CHARS ? `${line.slice(0, MAX_REHEARSAL_REASON_CHARS - 1)}…` : line;
}

/**
 * A message with its POSITIONS removed, for comparing two start-ups: the same error a few
 * lines further down is the same error. Only position spellings are stripped — `(12:3)`,
 * `:12:3`, `line 12`, `column 3`, and the gutter numbers of a code frame — never digits
 * at large, so `error #130` and `error #31` stay different.
 */
function comparableText(text: string): string {
  return text
    .replace(/(^|\n)[ \t]*>?[ \t]*\d+[ \t]*\|/g, '$1|')
    .replace(/\(\d+:\d+\)/g, '()')
    .replace(/:\d+:\d+/g, '')
    .replace(/\b(line|column|col|position|pos)\b[ \t]*:?[ \t]*\d+/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, REASON_KEY_CHARS);
}

interface Finding {
  readonly reason: RehearsalReason;
  /** Identity for "does the baseline show this too": the category, plus the message with positions stripped. */
  readonly key: string;
  readonly blocking: boolean;
}

const MUTED_MESSAGE = 'a script threw an error, and the browser withheld its message and line';
const NO_ANNOUNCE: Finding = {
  blocking: true,
  key: 'no-announce',
  reason: { category: 'no-announce', message: 'the app loaded but never announced itself to the host' },
};

function findingOf(report: BootReport): Finding | undefined {
  const category = categoryOf(report);
  switch (category) {
    case 'load':
      return undefined;
    case 'muted-script-error':
      // No message and no line to compare: every muted error is the same reason.
      return { blocking: true, key: category, reason: { category, message: MUTED_MESSAGE } };
    case 'script-error':
      return {
        blocking: true,
        key: `${category}\n${comparableText(report.message)}`,
        reason: {
          category,
          message: displayText(report.message) || 'uncaught script error',
          ...(report.line > 0 ? { line: report.line, ...(report.col > 0 ? { col: report.col } : {}) } : {}),
        },
      };
    case 'script-blocked':
      return {
        blocking: true,
        key: `${category}\n${report.blocked}`,
        reason: { category, message: displayText(`${report.directive} blocked ${report.blocked || 'a script'}`) },
      };
    case 'resource-blocked':
      return {
        blocking: false,
        key: `${category}\n${report.directive}\n${report.blocked}`,
        reason: { category, message: displayText(`${report.directive || 'the content policy'} blocked ${report.blocked || 'a resource'}`) },
      };
    case 'unhandled-rejection':
      return {
        blocking: false,
        key: `${category}\n${comparableText(report.message)}`,
        reason: { category, message: displayText(report.message) || 'unhandled promise rejection' },
      };
  }
}

// --------------------------------------------------------------------- verdict

/** What one rehearsal run observed. The embedder fills this from the report seat and the host's `onAnnounce`. */
export interface RehearsalObservation {
  /** The reports `bootReport.onReport` delivered for this run, in arrival order. */
  readonly reports: readonly BootReport[];
  /** Whether the app announced (the host's `onAnnounce` fired) before the run ended. */
  readonly announced: boolean;
  /**
   * True when the embedder's overall timeout ended the run — before announce plus the
   * grace, and before load plus the grace. A timed-out run proves nothing either way.
   */
  readonly timedOut?: boolean;
}

/**
 * Why no verdict could be reached. `not-run` is the embedder's own (no frame was mounted,
 * no data copy could be taken); the judge answers the other three.
 */
export type RehearsalUnverifiedCause = 'not-run' | 'timed-out' | 'not-loaded' | 'baseline-unverified';

/**
 * `boots`: the start-up is at least as good as the baseline's (or clean, with none given).
 * `fails`: it shows `reasons` the baseline does not. `unverified`: no judgement — commit.
 * `warnings` never decide anything. They are for the model's ears: the playground sends them
 * with a held draft's report, and does not yet read them on a version it installed.
 */
export type RehearsalVerdict =
  | { readonly verdict: 'boots'; readonly warnings: readonly RehearsalReason[] }
  | { readonly verdict: 'fails'; readonly reasons: readonly RehearsalReason[]; readonly warnings: readonly RehearsalReason[] }
  | { readonly verdict: 'unverified'; readonly cause: RehearsalUnverifiedCause; readonly warnings: readonly RehearsalReason[] };

interface Assessment {
  readonly cause?: 'timed-out' | 'not-loaded';
  readonly blocking: readonly Finding[];
  readonly warnings: readonly Finding[];
}

function assess(observation: RehearsalObservation): Assessment {
  const blocking = new Map<string, Finding>();
  const warnings = new Map<string, Finding>();
  let loaded = false;
  for (const report of observation.reports) {
    const finding = findingOf(report);
    if (finding === undefined) {
      loaded = true;
      continue;
    }
    const bucket = finding.blocking ? blocking : warnings;
    if (!bucket.has(finding.key)) bucket.set(finding.key, finding); // repeats collapse; the first keeps its position
  }
  // Loaded, waited out the grace, and still silent. Whether that is WORSE is the baseline's to say.
  if (!observation.announced && loaded) blocking.set(NO_ANNOUNCE.key, NO_ANNOUNCE);
  const cause = observation.timedOut === true ? 'timed-out' : !observation.announced && !loaded ? 'not-loaded' : undefined;
  return { ...(cause !== undefined ? { cause } : {}), blocking: [...blocking.values()], warnings: [...warnings.values()] };
}

function reasons(findings: readonly Finding[]): RehearsalReason[] {
  return findings.slice(0, MAX_REHEARSAL_REASONS).map((finding) => finding.reason);
}

/**
 * The relative rule (AC3), as a pure function of what was observed.
 *
 * Call it with the candidate alone first. `boots` and `unverified` are final. `fails`
 * with NO baseline is provisional: for an update, rehearse the current version on the
 * same data and call again with both; for a first build there is nothing to compare, and
 * the reasons are feedback.
 *
 * With a baseline, a candidate fails only for a blocking reason the baseline does not
 * also show — same category, same message once positions are stripped. Blocking reasons
 * are an uncaught script error, a `script-src` violation, and "loaded but never
 * announced" (which therefore fails only when the baseline announced). Unhandled
 * rejections and every other violation are warnings. A baseline that could not be judged
 * means commit: the answer is `unverified`, never `fails`.
 *
 * Reasons the baseline shares come back as warnings, so a caller can still tell the model.
 */
export function judgeRehearsal(candidate: RehearsalObservation, baseline?: RehearsalObservation): RehearsalVerdict {
  const own = assess(candidate);
  if (own.cause !== undefined) {
    return { verdict: 'unverified', cause: own.cause, warnings: reasons([...own.blocking, ...own.warnings]) };
  }
  if (own.blocking.length === 0) return { verdict: 'boots', warnings: reasons(own.warnings) };
  if (baseline === undefined) return { verdict: 'fails', reasons: reasons(own.blocking), warnings: reasons(own.warnings) };

  const current = assess(baseline);
  if (current.cause !== undefined) {
    return { verdict: 'unverified', cause: 'baseline-unverified', warnings: reasons([...own.blocking, ...own.warnings]) };
  }
  const known = new Set(current.blocking.map((finding) => finding.key));
  const fresh = own.blocking.filter((finding) => !known.has(finding.key));
  const shared = own.blocking.filter((finding) => known.has(finding.key));
  if (fresh.length === 0) return { verdict: 'boots', warnings: reasons([...shared, ...own.warnings]) };
  return { verdict: 'fails', reasons: reasons(fresh), warnings: reasons([...shared, ...own.warnings]) };
}
