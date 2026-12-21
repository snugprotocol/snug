// React wrapper ACs: exact sandbox attribute, CSP-injected srcDoc assigned after host
// creation, StrictMode double-mount safety, html-change = reset flow (same host), theme
// passthrough, controlsRef, and unmount teardown.
import { FRAME_TYPES, PROTOCOL_VERSION } from '@snugprotocol/protocol';
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Frame, HostReadyFrame } from '@snugprotocol/protocol';
import { BOOT_REPORTER_ATTRIBUTE, injectBootReporter, type BootReport } from '../boot-reporter.js';
import { injectCsp } from '../csp.js';
import type { RunnerHost } from '../host.js';
import type { AccessHandler } from '../transport.js';
import { SnugAppFrame, type SnugAppFrameProps } from '../react/SnugAppFrame.js';
import type { FrameDirection } from '../host.js';
import { announceFrame, flush, jsonReply, postFromApp } from './harness.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const APP_HTML = '<!DOCTYPE html><html><head><title>App</title></head><body><div id="root">v1</div></body></html>';

interface Rendered {
  container: HTMLDivElement;
  root: Root;
  iframe: HTMLIFrameElement;
  posted: Frame[];
  observed: Array<{ direction: FrameDirection; type: string }>;
  controls: { current: RunnerHost | null };
  rerender(over?: Partial<SnugAppFrameProps>): Promise<void>;
  unmount(): void;
}

const rendered: Rendered[] = [];
afterEach(() => {
  while (rendered.length > 0) rendered.pop()!.unmount();
  vi.restoreAllMocks();
});

async function render(over: Partial<SnugAppFrameProps> = {}, wrap?: (el: JSX.Element) => JSX.Element): Promise<Rendered> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const observed: Array<{ direction: FrameDirection; type: string }> = [];
  const controls: { current: RunnerHost | null } = { current: null };

  const build = (extra: Partial<SnugAppFrameProps>): JSX.Element => {
    // Spreading Partial<> over a DISCRIMINATED-UNION props type (db+dbNamespace travel
    // together or not at all) defeats TS's narrowing, so the harness asserts the union
    // once, after composition. Runtime behavior is identical; the component's own
    // callers keep the full union check. (Surfaced when the package's test script
    // gained its tsc gate — TASK-20260812 P3 audit.)
    const props = {
      html: APP_HTML,
      transport: { send: async () => jsonReply({ message: 'ok' }) },
      budgetKey: 'react-test',
      onFrame: (direction: FrameDirection, frame: Frame) => observed.push({ direction, type: frame.type }),
      controlsRef: controls,
      ...over,
      ...extra,
    } as SnugAppFrameProps;
    const el = <SnugAppFrame {...props} />;
    return wrap ? wrap(el) : el;
  };

  await act(async () => {
    root.render(build({}));
  });
  await act(flush); // let jsdom's natural iframe load (delivered async via React's commit) settle
  const iframe = container.querySelector('iframe');
  if (!iframe) throw new Error('no iframe rendered');
  const posted: Frame[] = [];
  vi.spyOn(iframe.contentWindow!, 'postMessage').mockImplementation((data: unknown) => {
    posted.push(data as Frame);
  });

  const result: Rendered = {
    container,
    root,
    iframe,
    posted,
    observed,
    controls,
    rerender: async (extra = {}) => {
      await act(async () => {
        root.render(build(extra));
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
  rendered.push(result);
  return result;
}

describe('SnugAppFrame', () => {
  it('renders an iframe with exactly sandbox="allow-scripts" and passes className/style/title through', async () => {
    const r = await render({ className: 'app-frame', title: 'Chess app', style: { height: 480 } });
    expect(r.iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(r.iframe.className).toBe('app-frame');
    expect(r.iframe.title).toBe('Chess app');
    expect(r.iframe.style.height).toBe('480px');
  });

  it('assigns CSP-injected srcDoc: policy meta first in head, app content preserved', async () => {
    const r = await render();
    const doc = new DOMParser().parseFromString(r.iframe.srcdoc, 'text/html');
    const meta = doc.querySelector('meta[http-equiv="Content-Security-Policy" i]');
    expect(meta).not.toBeNull();
    expect(doc.head.firstElementChild).toBe(meta);
    expect(doc.body.textContent).toContain('v1');
  });

  it('attaches the host before srcDoc: an immediate announce is acked with host-ready', async () => {
    const r = await render();
    postFromApp(r.iframe, announceFrame());
    await act(flush);
    const readies = r.posted.filter((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady);
    expect(readies).toHaveLength(1); // the announce ack (any proactive on-load ready pre-dates the spy)
    const sequence = r.observed.map((o) => `${o.direction}:${o.type}`);
    const announceAt = sequence.indexOf(`inbound:${FRAME_TYPES.announce}`);
    expect(announceAt).toBeGreaterThanOrEqual(0);
    expect(sequence.slice(announceAt + 1)).toContain(`outbound:${FRAME_TYPES.hostReady}`);
  });

  it('forwards `streaming` to the host it creates: the ready ack advertises exactly what the prop declares (TASK-20260905-host-kit AC6)', async () => {
    // SnugAppFrame enumerates the host options one by one, so a missing forward is
    // SILENT: the host would default to true while the embedder believed it had said
    // false. Both arms pinned — the declaration and the default.
    const declared = await render({ streaming: false });
    postFromApp(declared.iframe, announceFrame());
    await act(flush);
    const ready = declared.posted.find((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady) as HostReadyFrame | undefined;
    expect(ready?.capabilities.streaming).toBe(false);

    const absent = await render();
    postFromApp(absent.iframe, announceFrame());
    await act(flush);
    const defaulted = absent.posted.find((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady) as HostReadyFrame | undefined;
    expect(defaulted?.capabilities.streaming).toBe(true);
  });

  it('forwards `access` + `accessAppId` as a PAIR: the ready advertises access and a request reaches the handler with the host-assigned id (TASK-20261010-cross-app-access AC3)', async () => {
    // The explicit-forward pin: SnugAppFrame enumerates host options one by one, so a
    // dropped `access` (or a dropped `accessAppId`) would be SILENT — the app would see
    // access: false, or the handler would be called with an undefined binding.
    const handle = vi.fn<AccessHandler['handle']>(async () => ({ ok: true as const, op: 'list' as const, grants: [] }));
    const withAccess = await render({ access: { handle }, accessAppId: 'host-assigned-reader' });
    postFromApp(withAccess.iframe, announceFrame({ appId: 'evil' }));
    await act(flush);
    const ready = withAccess.posted.find((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady) as HostReadyFrame | undefined;
    expect(ready?.capabilities.access).toBe(true);
    postFromApp(withAccess.iframe, {
      v: PROTOCOL_VERSION,
      type: FRAME_TYPES.accessRequest,
      requestId: 'acc-1',
      instanceId: ready!.instanceId,
      op: 'list',
    });
    await act(flush);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle.mock.calls[0]![0]).toBe('host-assigned-reader');
    expect(withAccess.posted.find((f) => (f as { type?: string }).type === FRAME_TYPES.accessResponse)).toMatchObject({
      requestId: 'acc-1',
      ok: true,
      op: 'list',
    });

    // Twin: without the pair the ready says access: false.
    const absent = await render();
    postFromApp(absent.iframe, announceFrame());
    await act(flush);
    const bare = absent.posted.find((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady) as HostReadyFrame | undefined;
    expect(bare?.capabilities.access).toBe(false);
  });

  it('forwards `bootReport` to the host it creates: a report with the nonce reaches the LATEST onReport; without the prop the same message is plain traffic (TASK-20261221-proven-updates AC1)', async () => {
    // The explicit-forward pin: SnugAppFrame enumerates host options one by one, so a
    // dropped `bootReport` would be SILENT — every rehearsal would answer "unverified".
    const reportMessage = { snugBoot: 1, nonce: 'frame-nonce', kind: 'error', message: 'Uncaught Error: boom', line: 3, col: 1, directive: '', blocked: '' };
    const first = vi.fn<(report: BootReport) => void>();
    const latest = vi.fn<(report: BootReport) => void>();
    const rehearsal = await render({ bootReport: { nonce: 'frame-nonce', onReport: first } });
    const quiet = { posted: rehearsal.posted.length, observed: rehearsal.observed.length };
    postFromApp(rehearsal.iframe, reportMessage);
    await act(flush);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first.mock.calls[0]![0]).toEqual({ kind: 'error', message: 'Uncaught Error: boom', line: 3, col: 1, directive: '', blocked: '' });

    // Callbacks dispatch to the latest props (like onAnnounce); the nonce is mount-captured.
    const hostBefore = rehearsal.controls.current;
    await rehearsal.rerender({ bootReport: { nonce: 'a-later-nonce', onReport: latest } });
    expect(rehearsal.controls.current).toBe(hostBefore);
    postFromApp(rehearsal.iframe, reportMessage);
    postFromApp(rehearsal.iframe, { ...reportMessage, nonce: 'a-later-nonce' });
    await act(flush);
    expect(first).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(1);
    // A report is consumed: nothing is posted back and `onFrame` never sees it.
    expect(rehearsal.posted.length).toBe(quiet.posted);
    expect(rehearsal.observed.length).toBe(quiet.observed);

    // Twin: a live frame (no prop) gives the same message to nobody.
    const live = await render();
    const liveQuiet = { posted: live.posted.length, observed: live.observed.length };
    postFromApp(live.iframe, reportMessage);
    await act(flush);
    expect(first).toHaveBeenCalledTimes(1);
    expect(latest).toHaveBeenCalledTimes(1);
    expect(live.posted.length).toBe(liveQuiet.posted);
    expect(live.observed.length).toBe(liveQuiet.observed);
  });

  it('a rehearsal frame is the live frame: same sandbox literal, srcDoc = injectCsp(html) with the policy meta first and the reporter second (C2)', async () => {
    const candidate = injectBootReporter(APP_HTML, 'frame-nonce');
    const rehearsal = await render({ html: candidate, bootReport: { nonce: 'frame-nonce', onReport: () => undefined } });
    expect(rehearsal.iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(rehearsal.iframe.getAttributeNames().sort()).toEqual(['sandbox', 'srcdoc', 'title']);
    expect(rehearsal.iframe.srcdoc).toBe(injectCsp(candidate));
    const doc = new DOMParser().parseFromString(rehearsal.iframe.srcdoc, 'text/html');
    expect(doc.head.children[0]!.matches('meta[http-equiv="Content-Security-Policy" i]')).toBe(true);
    expect(doc.head.children[1]!.matches(`script[${BOOT_REPORTER_ATTRIBUTE}]`)).toBe(true);
    expect(doc.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')).toHaveLength(1);

    // The frame never injects a reporter on its own — configuring the seat adds no script,
    // and a live frame's document is exactly what injectCsp makes of the app html.
    const seatOnly = await render({ bootReport: { nonce: 'frame-nonce', onReport: () => undefined } });
    const live = await render();
    expect(seatOnly.iframe.srcdoc).toBe(injectCsp(APP_HTML));
    expect(live.iframe.srcdoc).toBe(injectCsp(APP_HTML));
    expect(live.iframe.srcdoc).not.toContain(BOOT_REPORTER_ATTRIBUTE);
    expect(live.iframe.getAttributeNames().sort()).toEqual(['sandbox', 'srcdoc', 'title']);
  });

  it('is StrictMode-safe: double-mounted effects leave exactly ONE live host', async () => {
    const r = await render({}, (el) => <StrictMode>{el}</StrictMode>);
    postFromApp(r.iframe, announceFrame());
    await act(flush);
    // A leaked first host would double-handle the announce and double-ack.
    const readies = r.posted.filter((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady);
    expect(readies).toHaveLength(1);
    expect(r.controls.current).not.toBeNull();
  });

  it('html change flows through reset semantics: same host, new CSP-injected srcDoc, no navigation cutoff', async () => {
    const onNavigatedAway = vi.fn();
    const r = await render({ onNavigatedAway });
    const hostBefore = r.controls.current;
    await r.rerender({ html: APP_HTML.replace('v1', 'v2') });
    expect(r.controls.current).toBe(hostBefore); // no host recreation
    expect(r.iframe.srcdoc).toContain('v2');
    expect(r.iframe.srcdoc).toContain('Content-Security-Policy');
    await act(flush); // deliver the srcdoc mutation record
    act(() => r.iframe.dispatchEvent(new Event('load'))); // the reload the reassignment causes
    await act(flush);
    expect(onNavigatedAway).not.toHaveBeenCalled();
    const readiesBefore = r.posted.filter((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady).length;
    postFromApp(r.iframe, announceFrame());
    await act(flush);
    const readiesAfter = r.posted.filter((f) => (f as { type?: string }).type === FRAME_TYPES.hostReady).length;
    expect(readiesAfter).toBe(readiesBefore + 1); // the reloaded document's announce is acked
  });

  it('theme prop change posts theme-change and later readies carry it', async () => {
    const r = await render();
    await r.rerender({ theme: 'dark' });
    expect(r.posted.at(-1)).toMatchObject({ type: FRAME_TYPES.hostEvent, event: 'theme-change', data: { theme: 'dark' } });
    postFromApp(r.iframe, announceFrame());
    await act(flush);
    const ready = r.posted.filter((f): f is HostReadyFrame => (f as { type?: string }).type === FRAME_TYPES.hostReady).at(-1);
    expect(ready?.theme).toBe('dark');
  });

  it('setTheme with the current theme posts nothing — no mount-time inspector noise (Gate-5)', async () => {
    const r = await render({ theme: 'dark' });
    const before = r.posted.length;
    r.controls.current!.setTheme('dark'); // unchanged — must be a silent no-op
    await r.rerender({ theme: 'dark' }); // prop-driven path with the same value: also silent
    expect(r.posted.length).toBe(before);
    r.controls.current!.setTheme('light'); // a genuine change still posts
    expect(r.posted.at(-1)).toMatchObject({
      type: FRAME_TYPES.hostEvent,
      event: 'theme-change',
      data: { theme: 'light' },
    });
  });

  it('exposes host controls via controlsRef (reset for the R6 explicit user reset)', async () => {
    const r = await render();
    expect(r.controls.current).not.toBeNull();
    expect(() => r.controls.current!.reset()).not.toThrow();
  });

  it('unmount destroys the host: frames after unmount are neither handled nor posted', async () => {
    const r = await render();
    const iframe = r.iframe;
    r.unmount();
    expect(r.controls.current).toBeNull();
    const postedBefore = r.posted.length;
    const observedBefore = r.observed.length;
    postFromApp(iframe, announceFrame());
    await flush();
    expect(r.posted.length).toBe(postedBefore);
    expect(r.observed.length).toBe(observedBefore);
  });
});
