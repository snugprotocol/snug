// run/RehearsalHost.tsx — the ONE hidden frame an update is rehearsed in before it replaces the
// running app (TASK-20261221-proven-updates AC1, AC2; `rehearse.ts` drives it).
//
// WHAT IT IS. The SAME `SnugAppFrame` the run view mounts — the same component, unmodified, so
// its isolation attribute and its injected policy are the live frame's by construction and this
// file writes neither. The html it is handed already carries the runner's boot reporter; the
// component's own `injectCsp` then puts the policy meta in front of it, so the frame's document
// is policy, reporter, app. Rendered 1×1 with `visibility: hidden` — NEVER `display: none`: a
// display-none frame gets no layout and its `requestAnimationFrame` stalls, so an app that paints
// before it announces would never announce (the scheduled-run host's lesson, feasibility F14).
//
// WHAT IT IS NOT. It is not the app's live host: it never touches the live-host registry and
// forwards no app-event anywhere (ADR-0077 §1 — the rehearsal shares no connection with the
// instance). It has no open-url seat (a hidden frame has no user to confirm an open: every
// request is the runner's named refusal). Its transport and its net/access handlers never answer
// (`rehearse.ts`), and its database is a throwaway.
//
// ONE FRAME, ONE VERSION. The frame is keyed by the mount's nonce: the report seat hears one
// rehearsal (its per-category caps and its nonce last as long as the host), so the candidate and
// the current version each get a fresh frame. The effect cleanup reports the frame gone to the
// mount that owned it — only once the store has moved on, never on StrictMode's extra cleanup.
// Mounted ONCE in `App.tsx`, beside `ScheduledRunHost`, so a chat on any route can prove an update.

import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactElement } from 'react';

import { SnugAppFrame } from '@snugprotocol/runner';

import { useStore } from '../state/store.js';
import { hostReadyStreaming, useBrain } from '../state/webllm.js';
import { registerRehearsalHost, rehearsalMountStore } from './rehearse.js';

/** The wrapper keeps the frame out of the flow and out of sight; the frame itself is 1×1 and hidden, never display:none. */
const WRAP_STYLE: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', visibility: 'hidden', pointerEvents: 'none' };
const FRAME_STYLE: CSSProperties = { width: 1, height: 1, border: 0, visibility: 'hidden' };

export const REHEARSAL_HOST_TEST_ID = 'rehearsal-host';

export function RehearsalHost(): ReactElement | null {
  const mount = useStore(rehearsalMountStore);
  // What the live frame's `host-ready` says about streaming, so the app takes the same start-up path.
  const streaming = hostReadyStreaming(useBrain());
  const wrapRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef(mount);
  mountRef.current = mount;
  const nonce = mount?.nonce;

  // The rehearsal asks whether a host is on the page before it exports anything.
  useEffect(() => registerRehearsalHost(), []);

  // Out of the tab order as well as out of sight (`inert` on the wrapper; `tabindex` is the belt
  // for a browser without it), and the frame reported gone to the mount that owned it.
  useEffect(() => {
    wrapRef.current?.querySelector('iframe')?.setAttribute('tabindex', '-1');
    const owner = mountRef.current;
    if (owner === undefined) return;
    return () => {
      if (rehearsalMountStore.get() !== owner) owner.onUnmounted();
    };
  }, [nonce]);

  if (mount === undefined) return null;
  return (
    <div ref={wrapRef} data-testid={REHEARSAL_HOST_TEST_ID} aria-hidden="true" style={WRAP_STYLE} {...{ inert: '' }}>
      <SnugAppFrame
        key={mount.nonce}
        html={mount.html}
        transport={mount.transport}
        budgetKey={`rehearsal:${mount.appId}`}
        {...mount.frameProps}
        {...(streaming !== undefined ? { streaming } : {})}
        bootReport={{ nonce: mount.nonce, onReport: (report) => mount.onReport(report) }}
        title="update check"
        style={FRAME_STYLE}
        onAnnounce={() => mount.onAnnounce()}
      />
    </div>
  );
}
