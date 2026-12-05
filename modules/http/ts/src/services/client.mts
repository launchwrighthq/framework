import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { retryAfterMs, safeUrl } from '@launchwrighthq/kernel/fetch';

/** The methods that the client retries. RFC 9110 section 9.2.2 names them idempotent. */
export const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'PUT', 'DELETE']);

/** The statuses that the client retries. */
export const RETRY_STATUSES: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504]);

export interface HttpClientOptions {
  /** The fetch under the client, for example `safeFetch`. Default: the global `fetch`. */
  fetch?: (input: Request) => Promise<Response>;
  /** Retries after the first attempt. Default: 3. */
  retries?: number;
  /** The first backoff. Each retry doubles it, with full jitter. Default: 200 ms. */
  baseDelayMs?: number;
  /** The longest backoff. Default: 5 s. */
  maxDelayMs?: number;
  /** The longest time for all attempts and waits together. Default: 30 s. */
  deadlineMs?: number;
  /** The clock of the backoff waits and the deadline check. Default: `systemClock`; the provider binds `CLOCK`. */
  clock?: Clock;
  /** For tests. */
  random?: () => number;
}

/** A `fetch` with retry. `init.deadlineMs` overrides the deadline of one call. */
export type HttpClient = (input: string | URL | Request, init?: RequestInit & { deadlineMs?: number }) => Promise<Response>;

export { retryAfterMs, safeUrl };

/**
 * The shared HTTP client. It retries an idempotent method after a network error or a
 * status of `RETRY_STATUSES`, with exponential backoff and full jitter. A `Retry-After` header sets
 * the wait instead. All attempts and waits end at the deadline: a wait past it returns the last
 * response, and an attempt past it throws `http.client.deadline`. A POST or PATCH is sent once.
 */
export function createHttpClient(opts: HttpClientOptions = {}): HttpClient {
  const send = opts.fetch ?? ((req: Request) => fetch(req));
  const retries = opts.retries ?? 3;
  const base = opts.baseDelayMs ?? 200;
  const max = opts.maxDelayMs ?? 5_000;
  const clock = opts.clock ?? systemClock;
  const random = opts.random ?? Math.random;

  return async (input, init = {}) => {
    const { deadlineMs = opts.deadlineMs ?? 30_000, ...rest } = init;
    let request: Request;
    try {
      request = new Request(input, rest);
    } catch (err) {
      // The fetch message repeats the whole URL, with a user name and a password, so it is not the cause.
      if (!(err instanceof TypeError)) throw err;
      const where = safeUrl(input instanceof Request ? input.url : String(input));
      throw new LaunchwrightError('http.client.request', `Cannot build a request to ${where}. A URL must not hold a user name or a password.`);
    }
    const target = `${request.method} ${safeUrl(request.url)}`;
    const retryable = IDEMPOTENT_METHODS.has(request.method);
    const end = clock.now() + deadlineMs;
    const deadline = new AbortController();
    // A Request follows its signal through a weak reference, and nothing else holds the request in
    // flight while `send` waits. The timer holds it, so that a garbage collection does not drop the
    // abort and leave the call waiting for ever.
    let inFlight: Request | undefined;
    const timer = setTimeout(() => {
      deadline.abort(new LaunchwrightError('http.client.deadline', `${target} passed its deadline of ${deadlineMs} ms.`));
      inFlight = undefined;
    }, deadlineMs);
    const signal = AbortSignal.any([deadline.signal, ...(rest.signal ? [rest.signal] : [])]);
    try {
      for (let attempt = 0; ; attempt += 1) {
        const last = !retryable || attempt >= retries;
        let res: Response;
        try {
          // A clone per attempt keeps the body of `request` for the next attempt.
          inFlight = new Request(request.clone(), { signal });
          res = await send(inFlight);
        } catch (err) {
          if (signal.aborted) throw signal.reason;
          if (last) throw new LaunchwrightError('http.client.failed', `${target} failed after ${attempt + 1} attempts.`, { cause: err });
          await clock.sleep(backoff(attempt), signal);
          continue;
        }
        if (last || !RETRY_STATUSES.has(res.status)) return res;
        const wait = retryAfterMs(res.headers.get('retry-after'), clock.now()) ?? backoff(attempt);
        if (clock.now() + wait >= end) return res;
        await res.body?.cancel();
        await clock.sleep(wait, signal);
      }
    } finally {
      clearTimeout(timer);
    }
  };

  function backoff(attempt: number): number {
    return Math.floor(random() * Math.min(max, base * 2 ** attempt));
  }
}
