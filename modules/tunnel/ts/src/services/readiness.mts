// The readiness check of a tunnel. A tool can print a URL before its name is in public
// DNS or before the edge routes it. `open()` resolves only after the URL answers over HTTPS.
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { isIP, type LookupFunction, type TcpNetConnectOpts } from 'node:net';
import { type Clock, LaunchwrightError, messageOf, systemClock, z } from '@launchwrighthq/kernel';
import type { Tunnel, TunnelReadiness } from '../drivers/tunnel/contract.mts';

/** The DNS over HTTPS resolver of the check. It answers the JSON API of `dns.google`. */
export const DEFAULT_RESOLVER = 'https://dns.google/resolve';

/** The longest time that one DNS query or one HTTPS request gets: the default of key `attemptMs`. */
const ATTEMPT_MS = 10_000;

/**
 * Config key `readiness` of section `tunnel` and of each tool driver. `off` skips the check.
 * - `resolver`: the DNS over HTTPS endpoint (JSON API).
 * - `timeoutMs`: the time that `open()` waits for the URL to answer.
 * - `intervalMs`: the pause between two attempts.
 * - `attemptMs`: the longest time that one DNS query or one HTTPS request gets.
 * - `retryStatus`: HTTP statuses that mean the tunnel itself is not up yet (530: the edge has no
 *   connection to the tool). Any other status proves the tunnel, also a 502 from a stopped origin.
 */
export const readinessConfig = z.union([
  z.literal('off'),
  z
    .object({
      resolver: z.url().default(DEFAULT_RESOLVER),
      timeoutMs: z.number().int().positive().default(60_000),
      intervalMs: z.number().int().positive().default(1_000),
      attemptMs: z.number().int().positive().default(ATTEMPT_MS),
      retryStatus: z.array(z.number().int().min(100).max(599)).default([530]),
    })
    .strict(),
]);
export type ReadinessConfig = z.infer<typeof readinessConfig>;

/**
 * The options of one request. Node gives `autoSelectFamily` to `net.connect`, but the
 * `RequestOptions` type of `@types/node` 22 does not declare it.
 */
export type PinnedRequestOptions = RequestOptions & Pick<TcpNetConnectOpts, 'autoSelectFamily'>;

/** Sends one request. Default: `https.request`. Tests give a function that reaches a loopback stub. */
export type PinnedRequest = (options: PinnedRequestOptions, onResponse: (res: IncomingMessage) => void) => ClientRequest;

/** What the check needs from outside. Tests give a recorded DoH answer, a loopback request and a fake clock. */
export interface ReadinessDeps {
  /** The DoH request. Default: the global `fetch`. */
  fetch?: typeof fetch;
  /** The HTTPS request to the tunnel URL. Default: `https.request`. */
  request?: PinnedRequest;
  /** The time and the pause between two attempts. Default: `systemClock`. */
  clock?: Clock;
}

/** The second constructor argument of each tool driver. */
export interface ToolDriverDeps {
  readiness?: ReadinessDeps;
  /** Gets the line of a public tunnel at each open. Default: a line on stderr. */
  warn?: (line: string) => void;
}

interface Pin {
  address: string;
  family: 4 | 6;
}

/** The result of one step: a value, or the reason it failed and the error under it. */
type Step<T> = { ok: true; value: T } | { ok: false; reason: string; cause?: unknown };

/** One DoH answer of the JSON API. */
const dohAnswer = z.looseObject({
  Status: z.number(),
  Answer: z.array(z.looseObject({ type: z.number(), data: z.string() })).optional(),
});

const DNS_STATUS: Record<number, string> = { 2: 'SERVFAIL', 3: 'NXDOMAIN', 5: 'REFUSED' };

/** Runs `fn` with a signal that aborts after `ms`, and clears the timer after. */
async function withTimeout<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`no answer within ${ms} ms`)), ms);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A `lookup` that gives `pin` for every name, so the connection goes to the address that DoH gave.
 * It calls back on a later turn, as `dns.lookup` does. A lookup that calls back at once lets a
 * connect error (ENETUNREACH) reach the socket before the request listens on it, and the error
 * then ends the process.
 */
export function pinnedLookup(pin: Pin): LookupFunction {
  return (_hostname, options, callback) => {
    setImmediate(() => {
      if (options.all) callback(null, [{ address: pin.address, family: pin.family }]);
      else callback(null, pin.address, pin.family);
    });
  };
}

/**
 * The readiness check of one driver. `wait(url)` resolves the host name through DoH, then sends
 * `GET <url>` with the connection pinned to that address, until the URL answers or `timeoutMs` ends.
 * A resolver may cache a failed lookup (negative caching), so the check never asks the local resolver.
 */
export class ReadinessCheck {
  constructor(
    private readonly driver: string,
    private readonly cfg: ReadinessConfig,
    private readonly deps: ReadinessDeps = {},
  ) {}

  /**
   * Waits until `url` answers over HTTPS. `address` pins the connection without a DoH query (a
   * tailnet name is not in public DNS). Resolves with undefined when the check is `off`.
   * Rejects with `tunnel.not-ready` after `timeoutMs`.
   */
  async wait(url: string, address?: string): Promise<TunnelReadiness | undefined> {
    if (this.cfg === 'off') return undefined;
    const cfg = this.cfg;
    const target = new URL(url);
    const clock = this.deps.clock ?? systemClock;
    const now = (): number => clock.now();
    const until = now() + cfg.timeoutMs;
    const fixed = address ?? (isIP(target.hostname) ? target.hostname : undefined);
    let attempts = 0;
    let stage: 'dns' | 'https' = 'dns';
    let last: Step<unknown> = { ok: false, reason: 'no attempt' };
    for (;;) {
      attempts += 1;
      const ms = Math.max(1, Math.min(cfg.attemptMs, until - now()));
      stage = 'dns';
      const pin: Step<Pin> = fixed !== undefined ? { ok: true, value: { address: fixed, family: isIP(fixed) === 6 ? 6 : 4 } } : await this.resolve(target.hostname, cfg.resolver, ms);
      last = pin;
      if (pin.ok) {
        stage = 'https';
        const answer = await this.probe(target, pin.value, ms);
        last = answer;
        if (answer.ok) {
          if (!cfg.retryStatus.includes(answer.value)) return { address: pin.value.address, status: answer.value, attempts };
          last = { ok: false, reason: `HTTP ${answer.value}` };
        }
      }
      const left = until - now();
      if (left <= 0) break;
      await clock.sleep(Math.min(cfg.intervalMs, left));
      if (now() >= until) break;
    }
    const reason = last.ok ? 'no answer' : last.reason;
    throw new LaunchwrightError(
      'tunnel.not-ready',
      `${this.driver}: ${url} did not answer over HTTPS within ${cfg.timeoutMs} ms (${attempts} attempt${attempts === 1 ? '' : 's'}). Last ${stage === 'dns' ? 'DNS over HTTPS' : 'HTTPS'} check: ${reason}.`,
      {
        ...(last.ok || last.cause === undefined ? {} : { cause: last.cause }),
        context: { driver: this.driver, url, resolver: new URL(cfg.resolver).origin, stage, attempts, timeoutMs: cfg.timeoutMs },
      },
    );
  }

  /**
   * The first A record of `host` from the DoH resolver. The AAAA record counts only when the A query
   * answers NOERROR with no A record (a name with no IPv4 address). An NXDOMAIN or a SERVFAIL on A is
   * a failed attempt: a new quick tunnel name gives NXDOMAIN for a while, and a pin to its AAAA
   * record fails on a host with no IPv6 route.
   */
  private async resolve(host: string, resolver: string, ms: number): Promise<Step<Pin>> {
    const doFetch = this.deps.fetch ?? globalThis.fetch;
    const reasons: string[] = [];
    for (const [type, code, family] of [['A', 1, 4], ['AAAA', 28, 6]] as const) {
      const query = new URL(resolver);
      query.searchParams.set('name', host);
      query.searchParams.set('type', type);
      let raw: unknown;
      try {
        raw = await withTimeout(ms, async (signal) => {
          const res = await doFetch(query, { headers: { accept: 'application/dns-json' }, signal });
          if (!res.ok) throw new LaunchwrightError('tunnel.readiness.resolver', `the resolver answered HTTP ${res.status}`, { context: { status: res.status } });
          return (await res.json()) as unknown;
        });
      } catch (err) {
        return { ok: false, reason: `${type} query failed: ${messageOf(err)}`, cause: err };
      }
      const parsed = dohAnswer.safeParse(raw);
      if (!parsed.success) return { ok: false, reason: `the resolver gave no DoH JSON for ${type}`, cause: parsed.error };
      const record = parsed.data.Answer?.find((a) => a.type === code && isIP(a.data) === family);
      if (parsed.data.Status === 0 && record) return { ok: true, value: { address: record.data, family } };
      reasons.push(`${type} ${DNS_STATUS[parsed.data.Status] ?? (parsed.data.Status === 0 ? 'no record' : `status ${parsed.data.Status}`)}`);
      if (parsed.data.Status !== 0) break;
    }
    return { ok: false, reason: `${host}: ${reasons.join(', ')}` };
  }

  /** `GET <target>` with the connection pinned to `pin`. Resolves with the HTTP status. */
  private probe(target: URL, pin: Pin, ms: number): Promise<Step<number>> {
    const send = this.deps.request ?? httpsRequest;
    const host = target.hostname;
    const options: PinnedRequestOptions = {
      protocol: 'https:',
      hostname: host,
      port: target.port === '' ? 443 : Number(target.port),
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      lookup: pinnedLookup(pin),
      family: pin.family,
      autoSelectFamily: false,
      agent: false,
      headers: { 'user-agent': 'launchwright-tunnel-readiness', accept: '*/*' },
      ...(isIP(host) ? {} : { servername: host }),
    };
    return new Promise((resolve) => {
      let done = false;
      const settle = (step: Step<number>): void => {
        if (done) return;
        done = true;
        resolve(step);
      };
      let req: ClientRequest;
      try {
        req = send(options, (res) => {
          settle({ ok: true, value: res.statusCode ?? 0 });
          res.resume();
          res.destroy();
        });
      } catch (err) {
        settle({ ok: false, reason: messageOf(err), cause: err });
        return;
      }
      req.setTimeout(ms, () => req.destroy(new Error(`no answer within ${ms} ms`)));
      const fail = (err: Error): void => settle({ ok: false, reason: messageOf(err), cause: err });
      req.on('error', fail);
      // The request stops forwarding socket errors when it frees the socket. This listener stays.
      req.on('socket', (socket) => socket.on('error', fail));
      req.end();
    });
  }
}

/**
 * Runs the readiness check on a tunnel that has just opened, and gives the tunnel with its result.
 * When the check fails, the tunnel closes and the `tunnel.not-ready` error goes up.
 */
export async function whenReady(tunnel: Tunnel, check: ReadinessCheck, address?: string): Promise<Tunnel> {
  let result: TunnelReadiness | undefined;
  try {
    result = await check.wait(tunnel.url, address);
  } catch (err) {
    try {
      await tunnel.close();
    } catch (closeErr) {
      const base = err instanceof LaunchwrightError ? err : new LaunchwrightError('tunnel.not-ready', messageOf(err), { cause: err });
      throw new LaunchwrightError(base.code, `${base.message} Closing the tunnel also failed: ${messageOf(closeErr)}`, { cause: closeErr, context: base.context });
    }
    throw err;
  }
  if (result === undefined) return tunnel;
  return { url: tunnel.url, ...(tunnel.pid === undefined ? {} : { pid: tunnel.pid }), readiness: result, closed: tunnel.closed, close: () => tunnel.close() };
}
