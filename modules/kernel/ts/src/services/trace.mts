// The trace context of one unit of work: a W3C `traceparent` (https://www.w3.org/TR/trace-context/)
// and a request id. A request, a job run and an outbox delivery each run inside one.

/** The trace of the running work. `spanId` is the span of this process; a child call gets it as its parent. */
export interface TraceContext {
  /** 32 lowercase hex characters, the same in every process of the trace. */
  readonly traceId: string;
  /** 16 lowercase hex characters. */
  readonly spanId: string;
  /** The trace flags byte as 2 hex characters. `01` is sampled. */
  readonly flags: string;
  /** The id of the request that started the work, or undefined for work that no request started. */
  readonly requestId: string | undefined;
}

/** The parts of a valid `traceparent` header. */
export interface Traceparent {
  traceId: string;
  parentId: string;
  flags: string;
}

/**
 * The trace of a job row or an event row (column `trace`): the `traceparent` of the producer
 * and its request id. The keys are snake case, as in the event envelope.
 */
export interface TraceCarrier {
  traceparent: string;
  request_id?: string;
}

const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})(?:-.*)?$/;
const ZERO_TRACE = '0'.repeat(32);
const ZERO_SPAN = '0'.repeat(16);

/** `bytes` random bytes as lowercase hex, from Web Crypto, which Node, browsers and edge runtimes share. */
function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A request id that a peer may send: 1 to 128 visible characters without spaces or quotes. */
export const REQUEST_ID = /^[A-Za-z0-9._:/+=@-]{1,128}$/;

/**
 * The parts of a `traceparent` value, or undefined for an absent or invalid value. Version `ff`
 * and an all-zero id are invalid. A version above `00` may carry more fields after the flags.
 */
export function parseTraceparent(value: string | null | undefined): Traceparent | undefined {
  const m = TRACEPARENT.exec(value?.trim() ?? '');
  if (!m) return undefined;
  const [, version = '', traceId = '', parentId = '', flags = ''] = m;
  if (version === 'ff' || traceId === ZERO_TRACE || parentId === ZERO_SPAN) return undefined;
  if (version === '00' && value?.trim().length !== 55) return undefined;
  return { traceId, parentId, flags };
}

/** The `traceparent` header of `t`, with version `00`. */
export function formatTraceparent(t: TraceContext): string {
  return `00-${t.traceId}-${t.spanId}-${t.flags}`;
}

/**
 * A new span. With a valid `parent` traceparent it continues that trace, else it starts a new
 * one. `requestId` is kept when it is valid, else a new UUID takes its place when `newRequestId` is set.
 */
export function startTrace(opts: { parent?: string | null | undefined; requestId?: string | null | undefined; newRequestId?: boolean } = {}): TraceContext {
  const parent = parseTraceparent(opts.parent);
  const given = opts.requestId !== null && opts.requestId !== undefined && REQUEST_ID.test(opts.requestId) ? opts.requestId : undefined;
  return {
    traceId: parent?.traceId ?? randomHex(16),
    spanId: randomHex(8),
    flags: parent?.flags ?? '01',
    requestId: given ?? (opts.newRequestId === true ? crypto.randomUUID() : undefined),
  };
}

interface TraceStore {
  run<T>(trace: TraceContext, fn: () => T): T;
  getStore(): TraceContext | undefined;
}

/**
 * Node's `AsyncLocalStorage`, loaded at run time so an edge bundle never imports `node:async_hooks`.
 * An edge runtime without it keeps the trace for the synchronous part of `fn` only.
 */
function traceStore(): TraceStore {
  const load = (globalThis as { process?: NodeJS.Process }).process?.getBuiltinModule;
  const hooks = typeof load === 'function' ? load('node:async_hooks') : undefined;
  if (hooks !== undefined) return new hooks.AsyncLocalStorage<TraceContext>();
  let current: TraceContext | undefined;
  return {
    run(trace, fn) {
      const outer = current;
      current = trace;
      try {
        return fn();
      } finally {
        current = outer;
      }
    },
    getStore: () => current,
  };
}

const store = traceStore();

/** Runs `fn` with `trace` as the current trace. The code that `fn` awaits sees it too. */
export function runWithTrace<T>(trace: TraceContext, fn: () => T): T {
  return store.run(trace, fn);
}

/** The trace of the running work, or undefined outside one. */
export function currentTrace(): TraceContext | undefined {
  return store.getStore();
}

/** The log fields of the current trace: `requestId` and `traceId`. Empty outside a trace. */
export function traceFields(): { requestId?: string; traceId?: string } {
  const t = store.getStore();
  if (t === undefined) return {};
  return t.requestId === undefined ? { traceId: t.traceId } : { requestId: t.requestId, traceId: t.traceId };
}

/** The carrier of `trace` (default the current trace) for a job or event row, or null outside a trace. */
export function traceCarrier(trace: TraceContext | undefined = store.getStore()): TraceCarrier | null {
  if (trace === undefined) return null;
  return trace.requestId === undefined ? { traceparent: formatTraceparent(trace) } : { traceparent: formatTraceparent(trace), request_id: trace.requestId };
}

/**
 * The trace of work that a row started: a child span of the carrier, with its request id. A null
 * or invalid carrier starts a new trace, so each line of the work still has a `traceId`.
 */
export function traceFromCarrier(carrier: unknown): TraceContext {
  const c = typeof carrier === 'object' && carrier !== null ? (carrier as Record<string, unknown>) : {};
  return startTrace({
    parent: typeof c.traceparent === 'string' ? c.traceparent : undefined,
    requestId: typeof c.request_id === 'string' ? c.request_id : undefined,
  });
}
