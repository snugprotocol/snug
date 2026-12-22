// e2e/fixtures/scripted-brain.ts — an E2E-ONLY scripted "local model" (TASK-20261221-proven-updates,
// slice 7; AC11, AC23). Never imported by product code: it lives under e2e/ and ships in no bundle.
//
// WHAT IT IS. A small HTTP server on the loopback that speaks the OpenAI-compatible Chat
// Completions wire the playground's `local` brain uses (`packages/adapters/src/local.ts` →
// `openai.ts`): `POST <base>/chat/completions`, `stream: true`, answered as server-sent events.
// The browser under test reaches it exactly as it would reach Ollama or a llama.cpp server — a
// real cross-origin fetch with a real preflight — so what a spec asserts on is what the app SENT.
//
// WHAT IT DOES.
//   - answers every BUILDER request (a request that offers tools) from a per-test script, in
//     order: text, tool calls, a `finish_reason`, or an error body with a status;
//   - answers the app-chat CLASSIFIER (no tools; its system text asks for an `intent`) with one
//     fixed, replaceable reply — `app_change` by default, so a change request reaches the builder
//     through the routed feature lane as it does for a person;
//   - answers a running app's own THINK (an app-message, no tools) with `think`, when a spec sets it;
//   - RECORDS every request, in arrival order, parsed: the system text, the messages, the tool
//     names, the output cap — so a spec can assert on the handoff note, the workspace tool list,
//     and that a cut reply was never sent back;
//   - can HOLD an answer until the spec releases it (`before`), so a label that is only on screen
//     while a turn runs is observed on a real condition, never a sleep.
//
// A script that runs out is not papered over: the request is answered with a plain sentence that
// says so, and `exhausted` counts it — the harness asserts it is zero after every row, and that
// no scripted step was left unused (`remaining`).
//
// C1: there is no key here. The adapter sends its placeholder (`Bearer local`); the header is
// recorded only as present/absent and its value is never stored.

import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** One tool call of a scripted reply. `input` as text is sent verbatim — a cut call's unfinished JSON. */
export interface ScriptedToolCall {
  name: string;
  input: Record<string, unknown> | string;
}

interface StepBase {
  /** Awaited before the answer is written: the spec's gate (a label to observe, a thread to switch). */
  before?: (request: BrainRequest) => Promise<void> | void;
}

/** A streamed reply. `finish` defaults to `tool_calls` with calls, else `stop`. */
export interface ReplyStep extends StepBase {
  text?: string;
  toolCalls?: ScriptedToolCall[];
  finish?: 'stop' | 'tool_calls' | 'length';
  /** Reported on the final chunk, as some servers do. */
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/** An HTTP error, body as given (a provider's own JSON). */
export interface ErrorStep extends StepBase {
  status: number;
  body: unknown;
}

export type StaticStep = ReplyStep | ErrorStep;
/** A step, or a function of the request it answers (for a reply that depends on what was sent). */
export type Step = StaticStep | ((request: BrainRequest) => StaticStep);

export interface WireToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

export interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

export interface BrainRequest {
  /** Arrival order over every kind, from 0. */
  n: number;
  kind: 'classifier' | 'builder' | 'think' | 'other';
  /** The leading system message's text. */
  system: string;
  /** Every message after the system message, as sent. */
  messages: WireMessage[];
  /** The names of the tools offered, in order. */
  toolNames: string[];
  /** The whole parsed body. */
  body: Record<string, unknown>;
  /** The request body's length in characters — the wire's JSON, escapes and wrappers included. */
  chars: number;
  /**
   * What the HOST's own ruler makes of this request (`requestChars` in `agent/turnHarness.ts`): the
   * system text, every message's text with its tool calls' names and arguments, and the tool
   * definitions as the host holds them (name, description, schema). The budget is computed from
   * THIS number — at three characters a token until a provider counts — never from the wire's.
   */
  measured: number;
  /** The `authorization` header is exactly the local adapter's placeholder (`Bearer local`); the value itself is never kept (C1). */
  placeholderAuth: boolean;
  /** How it was answered. */
  answered: 'reply' | 'error' | 'exhausted';
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '600',
} as const;

const isError = (step: StaticStep): step is ErrorStep => 'status' in step;

/** The classifier's default answer: a confident change request (the feature lane). */
export const CLASSIFY_APP_CHANGE: ReplyStep = { text: '{"intent":"app_change","confidence":0.97}' };

/** llama.cpp's own overflow answer (its server's `exceed_context_size_error`, with the window in `n_ctx`). */
export const llamaOverflow = (nCtx: number, promptTokens: number): ErrorStep => ({
  status: 400,
  body: {
    error: {
      code: 400,
      message: 'the request exceeds the available context size, try increasing it',
      type: 'exceed_context_size_error',
      n_prompt_tokens: promptTokens,
      n_ctx: nCtx,
    },
  },
});

export class ScriptedBrain {
  /** Every request received, in arrival order. */
  readonly requests: BrainRequest[] = [];
  /** Requests for anything but a chat completion (`GET /v1/models`, say), as `METHOD path` — answered 404. */
  readonly strays: string[] = [];
  /** How many builder requests arrived with no step left to answer them. */
  exhausted = 0;
  /** What the app-chat classifier is told. */
  classify: Step = CLASSIFY_APP_CHANGE;
  /** What a running app's own think is told (an app-message's reply); absent → the request counts as `other`. */
  think: Step | undefined;
  /** Answers builder requests once the script is empty (a model that never stops); absent → `exhausted`. */
  fallback: Step | undefined;

  /** Requests received whose answer has not been fully written yet (a held answer counts). */
  private unanswered = 0;
  private readonly queue: Step[] = [];
  private readonly server: http.Server;
  private port = 0;
  private callSeq = 0;

  private constructor() {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res).catch((err: unknown) => {
        if (!res.headersSent) res.writeHead(500, { ...CORS, 'content-type': 'text/plain' });
        res.end(`scripted brain failed: ${err instanceof Error ? err.message : String(err)}`);
      });
    });
  }

  static async start(): Promise<ScriptedBrain> {
    const brain = new ScriptedBrain();
    await new Promise<void>((resolve) => brain.server.listen(0, '127.0.0.1', resolve));
    brain.port = (brain.server.address() as AddressInfo).port;
    return brain;
  }

  /** The base URL a person would type into Settings' endpoint field. */
  get url(): string {
    return `http://127.0.0.1:${this.port}/v1`;
  }

  get host(): string {
    return `127.0.0.1:${this.port}`;
  }

  /** Append steps: each answers ONE builder request, in order. */
  script(...steps: Step[]): void {
    this.queue.push(...steps);
  }

  /** Every request received so far has been answered in full — nothing is held, nothing is mid-stream. */
  get idle(): boolean {
    return this.unanswered === 0;
  }

  /** Steps not yet used. */
  get remaining(): number {
    return this.queue.length;
  }

  /** The builder requests (the ones that offered tools), in order. */
  get builder(): BrainRequest[] {
    return this.requests.filter((request) => request.kind === 'builder');
  }

  get classifier(): BrainRequest[] {
    return this.requests.filter((request) => request.kind === 'classifier');
  }

  get thinks(): BrainRequest[] {
    return this.requests.filter((request) => request.kind === 'think');
  }

  /** Requests nothing was scripted for: of no known kind, or an app's think with no `think` step. Expected: none. */
  get other(): BrainRequest[] {
    return this.requests.filter((request) => request.kind === 'other' || (request.kind === 'think' && request.answered === 'exhausted'));
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method !== 'POST' || path !== '/v1/chat/completions') {
      this.strays.push(`${req.method ?? '?'} ${path}`);
      res.writeHead(404, { ...CORS, 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `scripted brain: no ${req.method ?? '?'} ${path}` } }));
      return;
    }
    this.unanswered += 1;
    res.once('close', () => {
      this.unanswered -= 1;
    });
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = JSON.parse(raw) as Record<string, unknown>;
    const wire = Array.isArray(body.messages) ? (body.messages as WireMessage[]) : [];
    const system = wire[0]?.role === 'system' && typeof wire[0].content === 'string' ? wire[0].content : '';
    const tools = Array.isArray(body.tools) ? (body.tools as Array<{ function?: { name?: string; description?: string; parameters?: unknown } }>) : [];
    const toolNames = tools.map((tool) => tool.function?.name ?? '');
    const conversation = wire.slice(system === '' ? 0 : 1);
    let measured = system.length;
    for (const message of conversation) {
      measured += (message.content ?? '').length;
      // The host measures a call's arguments as the object it holds; the wire carries them as a string of the same JSON.
      for (const call of message.tool_calls ?? []) measured += call.function.name.length + call.function.arguments.length;
    }
    if (tools.length > 0) measured += JSON.stringify(tools.map((tool) => ({ name: tool.function?.name, description: tool.function?.description, inputSchema: tool.function?.parameters }))).length;
    const firstUser = wire.find((message) => message.role === 'user')?.content ?? '';
    // A builder offers tools; the classifier's system text names its job; an app's own think is
    // the host-built envelope of an app-message (`"snug":1`), with no tools.
    const kind: BrainRequest['kind'] =
      toolNames.length > 0 ? 'builder' : /Classify the user's message/.test(system) ? 'classifier' : firstUser.includes('"snug":1') ? 'think' : 'other';
    const request: BrainRequest = {
      n: this.requests.length,
      kind,
      system,
      messages: conversation,
      toolNames,
      body,
      chars: raw.length,
      measured,
      placeholderAuth: req.headers.authorization === 'Bearer local',
      answered: 'reply',
    };
    this.requests.push(request);

    let chosen: Step | undefined;
    if (kind === 'classifier') chosen = this.classify;
    else if (kind === 'think') chosen = this.think;
    else if (kind === 'builder') chosen = this.queue.shift() ?? this.fallback;
    if (chosen === undefined) {
      // Never silent: the turn gets a sentence, and the spec's `exhausted === 0` fails.
      if (kind === 'builder') this.exhausted += 1;
      request.answered = 'exhausted';
      chosen = { text: `(scripted brain: no step for this ${kind} request)` };
    }
    const step = typeof chosen === 'function' ? chosen(request) : chosen;
    if (step.before !== undefined) await step.before(request);
    if (res.destroyed) return; // the page stopped the turn while the answer was held

    if (isError(step)) {
      request.answered = 'error';
      res.writeHead(step.status, { ...CORS, 'content-type': 'application/json' });
      res.end(JSON.stringify(step.body));
      return;
    }
    this.stream(res, step, typeof body.model === 'string' ? body.model : 'scripted');
  }

  /** One reply as Chat Completions chunks: text in two deltas, each call's arguments in two, then the finish. */
  private stream(res: http.ServerResponse, step: ReplyStep, model: string): void {
    res.writeHead(200, { ...CORS, 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const id = `chatcmpl-scripted-${this.requests.length}`;
    const send = (delta: Record<string, unknown>, finish: string | null, extra: Record<string, unknown> = {}): void => {
      res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
    };
    const halves = (text: string): string[] => (text.length < 2 ? [text] : [text.slice(0, Math.ceil(text.length / 2)), text.slice(Math.ceil(text.length / 2))]);

    send({ role: 'assistant', content: '' }, null);
    if (step.text !== undefined && step.text !== '') for (const part of halves(step.text)) send({ content: part }, null);
    const calls = step.toolCalls ?? [];
    calls.forEach((call, index) => {
      const args = typeof call.input === 'string' ? call.input : JSON.stringify(call.input);
      const [head = '', tail] = halves(args);
      this.callSeq += 1;
      send({ tool_calls: [{ index, id: `call_scripted_${this.callSeq}`, type: 'function', function: { name: call.name, arguments: head } }] }, null);
      if (tail !== undefined) send({ tool_calls: [{ index, function: { arguments: tail } }] }, null);
    });
    send({}, step.finish ?? (calls.length > 0 ? 'tool_calls' : 'stop'), step.usage !== undefined ? { usage: step.usage } : {});
    res.write('data: [DONE]\n\n');
    res.end();
  }
}

/** A gate a step waits on and a spec opens — `before: gate.wait` holds the answer until `gate.open()`. */
export interface Gate {
  /** A request is being held here (poll it: `await expect.poll(() => gate.arrived).toBe(true)`). */
  readonly arrived: boolean;
  wait: () => Promise<void>;
  open: () => void;
}

export function createGate(): Gate {
  let open!: () => void;
  let arrived = false;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return {
    get arrived() {
      return arrived;
    },
    wait: () => {
      arrived = true;
      return opened;
    },
    open,
  };
}
