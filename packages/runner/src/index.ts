// @snugprotocol/runner — the sandboxed execution surface for untrusted LLM-authored
// HTML apps (hard constraint C2): CSP injection, the framework-agnostic bridge host,
// the React iframe wrapper, and the transport/db/budget seams other packages implement.

export { RUNNER_CSP, injectCsp } from './csp.js';

// Rehearsing a version before it replaces the running one: the reporter injector, the
// parser for its messages, and the pure judge. No frame is built here — a rehearsal
// mounts the same SnugAppFrame with `bootReport` configured.
export {
  BOOT_REPORTER_ATTRIBUTE,
  BOOT_REPORT_KINDS,
  MAX_BOOT_REPORTS_PER_CATEGORY,
  MAX_BOOT_REPORT_TEXT_CHARS,
  MAX_REHEARSAL_REASONS,
  MAX_REHEARSAL_REASON_CHARS,
  injectBootReporter,
  judgeRehearsal,
  parseBootReport,
  type BootReport,
  type BootReportKind,
  type BootReportOptions,
  type BootReportParse,
  type RehearsalObservation,
  type RehearsalReason,
  type RehearsalReasonCategory,
  type RehearsalUnverifiedCause,
  type RehearsalVerdict,
} from './boot-reporter.js';

export {
  MAX_IN_FLIGHT,
  createRunnerHost,
  type FrameDirection,
  type RunnerHost,
  type RunnerHostBaseOptions,
  type RunnerHostCallbacks,
  type RunnerHostOptions,
  type ThemeName,
} from './host.js';

export {
  type AccessHandler,
  type AccessHandlerResult,
  type AgentTransport,
  type AgentTransportOptions,
  type BudgetStore,
  type DbDriver,
  type DbDriverResult,
  type NetHandler,
  type NetHandlerResult,
  type OpenUrlHandler,
  type TransportResult,
} from './transport.js';

export { SnugAppFrame, type SnugAppFrameProps } from './react/SnugAppFrame.js';

export {
  BROWSER_CSP_CHECKS,
  CSP_VERDICT_MESSAGE_TYPE,
  type BrowserCspCheck,
} from './browser-csp.spec.template.js';
