import { CLOCK, LaunchwrightError, LOGGER, messageOf } from '@launchwrighthq/kernel';
import { errorBody } from './context.mts';
import type { Middleware } from './middleware.mts';

const SIZE_UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };

/** Parses a byte count: a number, or a string such as `512kb`, `1mb` or `5gb` (1 kb = 1024 bytes). */
export function parseSize(size: number | string): number {
  if (typeof size === 'number') {
    if (Number.isInteger(size) && size > 0) return size;
  } else {
    const m = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(b|kb|mb|gb)?\s*$/i.exec(size);
    if (m !== null) {
      const bytes = Math.floor(Number(m[1]) * SIZE_UNITS[(m[2] ?? 'b').toLowerCase()]!);
      if (bytes > 0) return bytes;
    }
  }
  throw new LaunchwrightError('http.size.invalid', `"${String(size)}" is not a size. Use a byte count or a value such as 1mb`, {
    context: { size },
  });
}

function tooLarge(max: number): Response {
  return errorBody(413, 'http.body.too_large', `The request body is larger than ${max} bytes`);
}

/**
 * Refuses a body larger than `size` with 413. A larger `Content-Length` fails at once. A body
 * without a length is counted while the handler reads it.
 */
export function bodyLimit(size: number | string): Middleware {
  const max = parseSize(size);
  return async (ctx, next) => {
    const length = ctx.req.headers.get('content-length');
    if (length !== null && Number(length) > max) return tooLarge(max);
    const source = ctx.req.body;
    if (source === null) return next();
    let seen = 0;
    let exceeded = false;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) {
          exceeded = true;
          controller.error(new LaunchwrightError('http.body.too_large', `The request body is larger than ${max} bytes`));
          return;
        }
        controller.enqueue(chunk);
      },
    });
    const original = ctx.req;
    ctx.req = new Request(original, { body: source.pipeThrough(counter), duplex: 'half' } as RequestInit);
    try {
      const res = await next();
      return exceeded ? tooLarge(max) : res;
    } catch (err) {
      if (exceeded) return tooLarge(max);
      throw err;
    }
  };
}

/** The `ctx.vars` key of the promise that settles when the handler chain behind `timeout` ends. */
export const WORK = 'http.work';

/**
 * Answers 504 when the rest of the chain takes longer than `ms` milliseconds. `ctx.signal` aborts
 * at that time, so a handler can stop its work. A late error is logged.
 */
export function timeout(ms: number): Middleware {
  if (!Number.isInteger(ms) || ms <= 0) {
    throw new LaunchwrightError('http.timeout.invalid', `Timeout ${ms} must be a positive whole number of milliseconds`, { context: { ms } });
  }
  return async (ctx, next) => {
    let timedOut = false;
    const abort = new AbortController();
    const done = new AbortController();
    ctx.signal = abort.signal;
    const pending = next();
    // The real work: admission keeps its place until it ends, also after a 504.
    ctx.vars.set(WORK, pending.then(
      () => undefined,
      () => undefined,
    ));
    // race() below holds a handler on this promise, so the rejection of `done.abort()` is handled.
    const expired = ctx.get(CLOCK).sleep(ms, done.signal).then(() => {
      timedOut = true;
      abort.abort(new LaunchwrightError('http.timeout', `No response within ${ms} ms`));
      return errorBody(504, 'http.timeout', `No response within ${ms} ms`);
    });
    try {
      return await Promise.race([pending, expired]);
    } finally {
      done.abort();
      // Before the timeout, race() gives the error to the caller. After it, only this log line reports it.
      pending.catch((err: unknown) => {
        if (timedOut && ctx.container.has(LOGGER)) {
          ctx.container.get(LOGGER).warn('http.timeout.late_error', { error: messageOf(err), path: ctx.url.pathname });
        }
      });
    }
  };
}
