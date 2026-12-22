// updateNotice.test.tsx — TASK-20261221-proven-updates AC5 in the chat log: a turn that tried to
// change the app and did not shows a plain-text notice with its reason and a retry action; the
// reason is TEXT, never markup (it can quote what the app's own code reported); while the
// start-up check runs the log says it is checking.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CHECKING_UPDATE_ACTIVITY, FRESH_CONTEXT_ACTIVITY, READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY } from '../agent/turnOutcome.js';
import type { ChatMessage } from '../agent/useBuilderChat.js';
import { ChatLog, type ChatLogProps } from '../views/ChatLog.js';

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function render(props: ChatLogProps): HTMLDivElement {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <MemoryRouter>
        <ChatLog {...props} />
      </MemoryRouter>,
    );
  });
  return container;
}

afterEach(() => {
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const user: ChatMessage = { id: 1, role: 'user', displayText: 'rename the button' };
const agent = (notice: ChatMessage['notice']): ChatMessage => ({ id: 2, role: 'agent', displayText: 'Done!', ...(notice !== undefined ? { notice } : {}) });

describe('the not-changed notice', () => {
  it('says the app was not changed, with the reason, and offers a retry that names the message', () => {
    const onRetryUpdate = vi.fn();
    const dom = render({
      messages: [user, agent({ kind: 'not-changed', reason: 'held', message: 'your app was not changed — the new version failed its start-up check: x is undefined', retryable: true })],
      onRetryUpdate,
    });
    const notice = dom.querySelector('[data-testid="update-notice"]');
    expect(notice).not.toBeNull();
    expect(notice!.getAttribute('data-kind')).toBe('not-changed');
    expect(notice!.getAttribute('role')).toBe('status');
    expect(notice!.textContent).toContain('your app was not changed — the new version failed its start-up check: x is undefined');
    const retry = notice!.querySelector('button');
    expect(retry?.textContent).toBe('try again');
    act(() => retry!.click());
    expect(onRetryUpdate).toHaveBeenCalledWith(2);
  });

  it('the reason is plain text: markup in it is shown, never interpreted', () => {
    const dom = render({ messages: [user, agent({ kind: 'not-changed', reason: 'held', message: 'not changed — <img src=x onerror=alert(1)> <b>bold</b>', retryable: true })] });
    const notice = dom.querySelector('[data-testid="update-notice"]')!;
    expect(notice.querySelector('img, b')).toBeNull();
    expect(notice.textContent).toContain('<img src=x onerror=alert(1)> <b>bold</b>');
  });

  it('no retry where asking again cannot help, where the surface wired none, or while a turn is running', () => {
    const notice: ChatMessage['notice'] = { kind: 'not-changed', reason: 'held', message: 'your app was not changed — this app was deleted', retryable: false };
    expect(render({ messages: [user, agent(notice)], onRetryUpdate: vi.fn() }).querySelector('[data-testid="update-notice"] button')).toBeNull();
    act(() => root?.unmount());
    expect(render({ messages: [user, agent({ ...notice, retryable: true })] }).querySelector('[data-testid="update-notice"] button')).toBeNull();
    act(() => root?.unmount());
    const busy = render({ messages: [user, agent({ ...notice, retryable: true })], onRetryUpdate: vi.fn(), busy: true });
    expect((busy.querySelector('[data-testid="update-notice"] button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a turn that changed the app but stopped early says so under the same test id, as its own kind', () => {
    const dom = render({ messages: [user, agent({ kind: 'stopped-early', message: 'your app was updated to version 3, but the turn stopped early after 2 edits — ask again to continue', retryable: true })] });
    expect(dom.querySelector('[data-testid="update-notice"]')!.getAttribute('data-kind')).toBe('stopped-early');
  });

  it('a schema-only turn’s line is its own kind and offers no retry — nothing failed (ruling 3)', () => {
    const dom = render({
      messages: [user, agent({ kind: 'schema-only', message: 'your app’s database was changed — its code was not touched', retryable: false })],
      onRetryUpdate: vi.fn(),
    });
    const notice = dom.querySelector('[data-testid="update-notice"]')!;
    expect(notice.getAttribute('data-kind')).toBe('schema-only');
    expect(notice.textContent).toBe('your app’s database was changed — its code was not touched');
    expect(notice.querySelector('button')).toBeNull();
  });

  it('a message without a notice shows none', () => {
    expect(render({ messages: [user, agent(undefined)] }).querySelector('[data-testid="update-notice"]')).toBeNull();
  });
});

describe('while the start-up check runs', () => {
  it('the log says it is checking — only for that activity, only while busy', () => {
    const checking = render({ messages: [user], busy: true, activity: CHECKING_UPDATE_ACTIVITY });
    expect(checking.querySelector('[data-testid="update-checking"]')?.textContent).toContain(CHECKING_UPDATE_ACTIVITY);
    act(() => root?.unmount());
    expect(render({ messages: [user], busy: true, activity: 'writing the app file…' }).querySelector('[data-testid="update-checking"]')).toBeNull();
    act(() => root?.unmount());
    expect(render({ messages: [user], busy: false, activity: CHECKING_UPDATE_ACTIVITY }).querySelector('[data-testid="update-checking"]')).toBeNull();
  });
});

// Slice 14 (AC22): a change kept from an act that ran out of its allowance offers to CONTINUE —
// a new request, not the same words again.
describe('the stopped-early notice’s continue action', () => {
  const continuable: ChatMessage['notice'] = {
    kind: 'stopped-early',
    message: 'your app was updated to version 3, but the turn reached the limit of one request and stopped early after 12 edits — continue to carry on',
    retryable: false,
    continuable: true,
  };

  it('offers "continue" — and no "try again" — and names the message it sits under', () => {
    const onContinueUpdate = vi.fn();
    const onRetryUpdate = vi.fn();
    const dom = render({ messages: [user, agent(continuable)], onContinueUpdate, onRetryUpdate });
    const notice = dom.querySelector('[data-testid="update-notice"]')!;
    expect(notice.getAttribute('data-kind')).toBe('stopped-early');
    expect(notice.textContent).toContain('stopped early after 12 edits');
    const buttons = [...notice.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['continue']);
    act(() => buttons[0]!.click());
    expect(onContinueUpdate).toHaveBeenCalledWith(2);
    expect(onRetryUpdate).not.toHaveBeenCalled();
  });

  it('no continue where the surface wired none, on a notice that is not continuable, or — disabled — while a turn is running', () => {
    expect(render({ messages: [user, agent(continuable)] }).querySelector('[data-testid="update-notice"] button')).toBeNull();
    act(() => root?.unmount());
    const plain = render({
      messages: [user, agent({ kind: 'stopped-early', message: 'your app was updated to version 3, but the turn stopped early after 2 edits — ask again to continue', retryable: true })],
      onContinueUpdate: vi.fn(),
      onRetryUpdate: vi.fn(),
    });
    expect([...plain.querySelectorAll('[data-testid="update-notice"] button')].map((button) => button.textContent)).toEqual(['try again']);
    act(() => root?.unmount());
    const busy = render({ messages: [user, agent(continuable)], onContinueUpdate: vi.fn(), busy: true });
    expect((busy.querySelector('[data-testid="update-notice"] button') as HTMLButtonElement).disabled).toBe(true);
  });
});

// Slice 14 (AC21): the labels of a turn that works through a large app's map, or that the host
// moved to a fresh context, are shown as they are — plain text, only while the turn runs.
describe('what the turn harness is doing is said in the log', () => {
  it.each([READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY, FRESH_CONTEXT_ACTIVITY])('"%s" is shown while the turn is busy, as plain text', (label) => {
    const dom = render({ messages: [user], busy: true, activity: label });
    const line = dom.querySelector('[data-testid="turn-activity"]');
    expect(line?.textContent).toBe(label);
    expect(line?.getAttribute('role')).toBe('status');
    expect(dom.querySelector('[data-testid="update-checking"]')).toBeNull();
  });

  it('the labels are the three the Spec names', () => {
    expect([READING_APP_ACTIVITY, SEARCHING_APP_ACTIVITY, FRESH_CONTEXT_ACTIVITY]).toEqual(['reading the app…', 'searching the app…', 'continuing with a fresh context…']);
  });

  it('not once the turn has ended, and never for a label that is only a signal', () => {
    expect(render({ messages: [user], busy: false, activity: READING_APP_ACTIVITY }).querySelector('[data-testid="turn-activity"]')).toBeNull();
    act(() => root?.unmount());
    expect(render({ messages: [user], busy: true, activity: 'writing the app file…' }).querySelector('[data-testid="turn-activity"]')).toBeNull();
    act(() => root?.unmount());
    expect(render({ messages: [user], busy: true }).querySelector('[data-testid="turn-activity"]')).toBeNull();
  });

  it('the start-up check keeps its own line, once', () => {
    const dom = render({ messages: [user], busy: true, activity: CHECKING_UPDATE_ACTIVITY });
    expect(dom.querySelector('[data-testid="update-checking"]')?.textContent).toContain(CHECKING_UPDATE_ACTIVITY);
    expect(dom.querySelector('[data-testid="turn-activity"]')).toBeNull();
  });
});
