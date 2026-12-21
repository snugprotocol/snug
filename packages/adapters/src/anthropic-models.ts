// anthropic-models.ts — the account's model list over the user's own key
// (TASK-20261221-claude-key-models, plan §1/§10; AC1/AC5/AC6). Raw HTTP over the injected
// fetch (the browser's, or the desktop's tauri fetch) — no SDK, no `packages/auth`.
//
// C1 on this path: the key goes ONLY to `https://api.anthropic.com` — the base is pinned and
// there is no option to move it; a redirect is refused on both transports (`redirect: 'error'`
// on the web; the desktop's transport returns a 3xx unfollowed, refused here) and a response
// whose final URL left Anthropic is refused before its status is believed. Every failure is a
// named result with a fixed sentence and NO provider text — a 401 body can echo the key.

import { type AnthropicModel, parseAnthropicModel } from './anthropic-capabilities.js';
import { ANTHROPIC_ERROR_CODES, anthropicErrorResult, anthropicKeyFailure, cancelledResult, isAbortError } from './errors.js';
import { isModelId } from './model-id.js';
import type { AdapterError, FetchLike } from './types.js';

/** Pinned: never an option a caller could point elsewhere. */
const MODELS_ORIGIN = 'https://api.anthropic.com';
const MODELS_URL = `${MODELS_ORIGIN}/v1/models`;
/** The version whose model object the docs describe (plan F2); the Messages call keeps its own. */
export const ANTHROPIC_MODELS_API_VERSION = '2026-10-21';
/** The API's maximum page size (plan F1: "Ranges from `1` to `1000`"). */
const PAGE_LIMIT = 1000;
/** 20 pages of 1000 is far beyond any account; past it a `has_more` that never ends is a fault. */
const MAX_PAGES = 20;

export interface ListAnthropicModelsOptions {
  /** The user's key, read at call time by the caller and never kept here. */
  apiKey: string;
  /** The platform's fetch — `getPlatform().fetchImpl` in the page; a fake in tests. */
  fetch: FetchLike;
  /** Aborts a superseded fetch (a newer key, a file swap); the result is then `CANCELLED`. */
  signal?: AbortSignal;
}

export type AnthropicModelsResult = { ok: true; models: AnthropicModel[] } | AdapterError;

type Page = { kind: 'page'; data: unknown[]; next?: string } | { kind: 'failed'; result: AdapterError };

const unavailable = (retryable: boolean): AdapterError =>
  anthropicErrorResult(ANTHROPIC_ERROR_CODES.MODELS_UNAVAILABLE, retryable);

/** An empty `url` is what a constructed `Response` (a fake, a polyfill) reports — nothing was followed. */
function cameFromAnthropic(url: string): boolean {
  if (url === '') return true;
  try {
    return new URL(url).origin === MODELS_ORIGIN;
  } catch {
    return false;
  }
}

/** Free the connection of a response whose body we will not read; never throws. */
function discard(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

async function fetchPage(options: ListAnthropicModelsOptions, afterId: string | undefined): Promise<Page> {
  const url = `${MODELS_URL}?limit=${PAGE_LIMIT}${afterId === undefined ? '' : `&after_id=${encodeURIComponent(afterId)}`}`;
  let response: Response;
  try {
    response = await options.fetch(url, {
      method: 'GET',
      headers: {
        'x-api-key': options.apiKey,
        'anthropic-version': ANTHROPIC_MODELS_API_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      redirect: 'error',
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
  } catch (err) {
    // Offline, DNS, a CORS refusal, `redirect: 'error'` tripping — the error's text is dropped.
    const aborted = isAbortError(err) || options.signal?.aborted === true;
    return { kind: 'failed', result: aborted ? cancelledResult() : unavailable(true) };
  }

  if (!cameFromAnthropic(response.url)) {
    discard(response);
    return { kind: 'failed', result: unavailable(false) };
  }
  const { status } = response;
  // 401 → the key is rejected, 403 → it is not permitted this: the same two named results a send
  // answers (one mapping, `anthropicKeyFailure`), the body unread either way.
  const keyFailure = anthropicKeyFailure(status);
  if (keyFailure !== undefined) {
    discard(response);
    return { kind: 'failed', result: keyFailure };
  }
  if (status < 200 || status > 299) {
    // 3xx (the desktop's unfollowed redirect), 0 (an opaque redirect), 4xx, 429, 5xx.
    discard(response);
    return { kind: 'failed', result: unavailable(status === 429 || status >= 500) };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (err) {
    const aborted = isAbortError(err) || options.signal?.aborted === true;
    return { kind: 'failed', result: aborted ? cancelledResult() : unavailable(false) };
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { kind: 'failed', result: unavailable(false) };
  const { data, has_more: hasMore, last_id: lastId } = body as Record<string, unknown>;
  if (!Array.isArray(data) || typeof hasMore !== 'boolean') return { kind: 'failed', result: unavailable(false) };
  if (!hasMore) return { kind: 'page', data };
  // The cursor goes back into a URL: it must be a model id, nothing a query string could be bent by.
  if (!isModelId(lastId)) return { kind: 'failed', result: unavailable(false) };
  return { kind: 'page', data, next: lastId };
}

/**
 * Every model the key may use, in the API's order (more recent first, plan F1), walking every
 * page. Entries whose id Snug would not store are dropped; a repeated id keeps its first place.
 * Any page failing fails the whole list — a half list is never presented as the account's.
 */
export async function listAnthropicModels(options: ListAnthropicModelsOptions): Promise<AnthropicModelsResult> {
  const models: AnthropicModel[] = [];
  const seen = new Set<string>();
  let afterId: string | undefined;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    if (options.signal?.aborted === true) return cancelledResult();
    const page = await fetchPage(options, afterId);
    if (page.kind === 'failed') return page.result;
    for (const raw of page.data) {
      const model = parseAnthropicModel(raw);
      if (model === undefined || seen.has(model.id)) continue;
      seen.add(model.id);
      models.push(model);
    }
    if (page.next === undefined) return { ok: true, models };
    afterId = page.next;
  }
  return unavailable(false);
}
