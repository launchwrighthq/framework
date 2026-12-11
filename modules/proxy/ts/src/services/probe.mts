import { isIP } from 'node:net';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { fetch as undiciFetch } from 'undici';
import type { FaultScope, ProbeResult, ProxyEndpoint } from '../drivers/proxy/contract.mts';
import { proxyAgent } from './agent.mts';
import { scrub } from './redact.mts';

/** The default probe target: it answers `{"ip":"<exit address>"}`. */
export const DEFAULT_PROBE_URL = 'https://api.ipify.org/?format=json';
export const DEFAULT_PROBE_TIMEOUT_MS = 10_000;
/** The default probe fetch reads this many bytes of an answer at most: the answer comes through a third-party proxy. */
export const PROBE_BODY_MAX_BYTES = 4096;

/**
 * Sends one GET to `url` through `proxy`. The default uses the `fetch` of undici with
 * `proxyAgent(proxy)`. Tests replace it with recorded answers.
 */
export type ProbeFetch = (url: string, proxy: ProxyEndpoint, init: { signal: AbortSignal }) => Promise<Response>;

export const defaultProbeFetch: ProbeFetch = async (url, proxy, init) => {
  const dispatcher = proxyAgent(proxy);
  try {
    const res = await undiciFetch(url, { signal: init.signal, dispatcher });
    const body = await readCapped(res.body, PROBE_BODY_MAX_BYTES);
    return new Response(body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'text/plain' } });
  } finally {
    await dispatcher.destroy();
  }
};

/** The reader of a byte stream, in a shape that the Node and the browser stream types both fit. */
interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(): Promise<void>;
}

/** The first `max` bytes of a body. It cancels the rest of the stream. */
async function readCapped(body: { getReader(): ByteReader } | null, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (body === null) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done || value === undefined) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  return new Uint8Array(Buffer.concat(chunks).subarray(0, max));
}

/** The canonical text of an address, so that two forms of one IPv6 address compare equal. */
function canonicalIp(text: string): string {
  if (isIP(text) !== 6 || text.includes('%')) return text;
  return new URL(`http://[${text}]/`).hostname.slice(1, -1);
}

/**
 * What a probe saw, in the same words in both languages (`fixtures/cases/shared.json`).
 * - `exit`: the target answered with an exit address.
 * - `status`: an HTTP status; `via: 'proxy'` when the proxy refused the tunnel.
 * - `refused`: the proxy refused the TCP connection.
 * - `timeout`, `invalid` (the answer had no address), `error` (anything else).
 * - `fault`: a fault token of the driver in the body of a non-2xx answer or in a proxy error.
 *   `status` is the status of the answer that held the token; a token of an error text has none.
 */
export type ProbeObservation =
  | { kind: 'exit'; ip: string; country?: string }
  | { kind: 'status'; status: number; via: 'proxy' | 'origin' }
  | { kind: 'refused' }
  | { kind: 'timeout' }
  | { kind: 'invalid' }
  | { kind: 'error' }
  | { kind: 'fault'; fault: FaultScope; token: string; status?: number };

/** The scopes that a fault token can set. */
export type TokenScope = 'PROVIDER' | 'SESSION' | 'TRANSIENT';

/** Provider error tokens by the scope that each one sets, such as `{ PROVIDER: ['TRAFFIC_EXHAUSTED'] }`. */
export type FaultTokens = { [K in TokenScope]?: readonly string[] | undefined };

/**
 * Per-driver rules. `refused` is the scope of a refused connection to the proxy. A token of
 * `tokens` in the body of a non-2xx answer or in the text of a proxy error sets its scope;
 * the scopes are checked in the order PROVIDER, SESSION, TRANSIENT.
 */
export interface ProbeRules {
  refused: FaultScope;
  tokens?: FaultTokens;
}

const TOKEN_SCOPES: readonly TokenScope[] = ['PROVIDER', 'SESSION', 'TRANSIENT'];

/** The fault observation of the first token that `text` holds as a whole word, in the scope order PROVIDER, SESSION, TRANSIENT. */
export function faultToken(text: string, tokens: FaultTokens | undefined): Extract<ProbeObservation, { kind: 'fault' }> | undefined {
  for (const fault of TOKEN_SCOPES) {
    for (const token of tokens?.[fault] ?? []) {
      const word = new RegExp(`(?<![A-Za-z0-9_])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`);
      if (word.test(text)) return { kind: 'fault', fault, token };
    }
  }
  return undefined;
}

const PROVIDER_STATUSES = new Set([401, 402, 403, 407]);

/**
 * The result of an observation. 407 anywhere and 401, 402, 403 from the proxy are PROVIDER
 * (the account is refused); 429 and 5xx are TRANSIENT; another proxy status is SESSION;
 * an exit that is not `expectedExit` is SESSION; an origin status is TRANSIENT.
 */
export function classifyProbe(obs: ProbeObservation, rules: ProbeRules, expectedExit?: string): ProbeResult {
  switch (obs.kind) {
    case 'exit':
      if (expectedExit !== undefined && obs.ip !== canonicalIp(expectedExit)) {
        return { ok: false, fault: 'SESSION', exitIp: obs.ip, reason: `exit ${obs.ip} is not ${expectedExit}` };
      }
      return { ok: true, exitIp: obs.ip, ...(obs.country !== undefined ? { country: obs.country } : {}) };
    case 'status': {
      const s = obs.status;
      let fault: FaultScope;
      if (s === 407 || (obs.via === 'proxy' && PROVIDER_STATUSES.has(s))) fault = 'PROVIDER';
      else if (s === 429 || s >= 500 || obs.via === 'origin') fault = 'TRANSIENT';
      else fault = 'SESSION';
      return { ok: false, fault, reason: `${obs.via} status ${s}`, status: s };
    }
    case 'refused':
      return { ok: false, fault: rules.refused, reason: 'connection refused' };
    case 'timeout':
      return { ok: false, fault: 'TRANSIENT', reason: 'timeout' };
    case 'invalid':
      return { ok: false, fault: 'TRANSIENT', reason: 'no exit address in the answer' };
    case 'error':
      return { ok: false, fault: 'TRANSIENT', reason: 'request failed' };
    case 'fault':
      return { ok: false, fault: obs.fault, reason: `fault token ${obs.token}`, token: obs.token, ...(obs.status !== undefined ? { status: obs.status } : {}) };
  }
}

function chain(err: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (let e: unknown = err, depth = 0; e !== null && typeof e === 'object' && depth < 6; depth++) {
    out.push(e as Record<string, unknown>);
    e = (e as { cause?: unknown }).cause;
  }
  return out;
}

/** The observation of an error that a fetch through a proxy threw. A fault token comes first. */
export function observeError(err: unknown, tokens?: FaultTokens): ProbeObservation {
  const token = faultToken(chain(err).map((e) => String(e.message ?? '')).join('\n'), tokens);
  if (token) return token;
  for (const e of chain(err)) {
    const name = String(e.name ?? '');
    const code = String(e.code ?? '');
    const message = String(e.message ?? '');
    if (name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT' || code === 'UND_ERR_HEADERS_TIMEOUT') {
      return { kind: 'timeout' };
    }
    if (code === 'ECONNREFUSED' || /\bECONNREFUSED\b/.test(message)) return { kind: 'refused' };
    // undici: "Proxy response (407) !== 200 when HTTP Tunneling", "Proxy Authentication Required (407)".
    const tunnel = /\bProxy\b[^()]*\((\d{3})\)/.exec(message);
    if (tunnel) return { kind: 'status', status: Number(tunnel[1]), via: 'proxy' };
    if (/Socks5 Authentication failed/i.test(message)) return { kind: 'status', status: 407, via: 'proxy' };
  }
  return { kind: 'error' };
}

/** The exit country that a JSON answer names in `country`, `country_code` or `countryCode`. */
function countryOf(parsed: Record<string, unknown>): string | undefined {
  const value = parsed.country ?? parsed.country_code ?? parsed.countryCode;
  return typeof value === 'string' && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : undefined;
}

/** The values of a `loc=` line that name no country. */
const NO_COUNTRY = new Set(['XX', 'T1']);

/** The address and the country of `key=value` lines, as `https://1.1.1.1/cdn-cgi/trace` gives. */
function traceFields(text: string): { ip: string; country?: string } {
  const pairs = text.split('\n').flatMap((line) => {
    const eq = line.indexOf('=');
    return eq > 0 ? [[line.slice(0, eq).trim(), line.slice(eq + 1).trim()] as const] : [];
  });
  const fields = new Map(pairs);
  const loc = fields.get('loc')?.toUpperCase();
  const country = loc !== undefined && /^[A-Z]{2}$/.test(loc) && !NO_COUNTRY.has(loc) ? loc : undefined;
  return { ip: fields.get('ip') ?? '', ...(country !== undefined ? { country } : {}) };
}

/**
 * The observation of a target answer: `{"ip":"...", "country"?:"..."}`, `key=value` lines with
 * `ip=` and `loc=`, or a plain address. A fault token in the body of a non-2xx answer comes first.
 */
export async function observeResponse(res: Response, tokens?: FaultTokens): Promise<ProbeObservation> {
  const failed = res.status < 200 || res.status > 299;
  if (failed && tokens !== undefined) {
    const token = faultToken((await res.text()).slice(0, 4096), tokens);
    if (token) return { ...token, status: res.status };
  }
  if (res.status === 407) return { kind: 'status', status: 407, via: 'proxy' };
  if (failed) return { kind: 'status', status: res.status, via: 'origin' };
  const text = (await res.text()).slice(0, 4096).trim();
  let ip = text;
  let country: string | undefined;
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      ip = typeof parsed.ip === 'string' ? parsed.ip : '';
      country = countryOf(parsed);
    } catch {
      // A body that is not JSON has no exit address: the observation says so.
      return { kind: 'invalid' };
    }
  } else if (text.includes('=')) {
    ({ ip, country } = traceFields(text));
  }
  if (!isIP(ip)) return { kind: 'invalid' };
  ip = canonicalIp(ip);
  return country !== undefined ? { kind: 'exit', ip, country } : { kind: 'exit', ip };
}

export interface ProbeThroughOptions {
  fetch: ProbeFetch;
  /** One target, or 1 to 3 targets that the probe asks in order through the same proxy. */
  url: string | readonly string[];
  timeoutMs: number;
  rules: ProbeRules;
  /** The exit that the proxy must show; a different exit is a SESSION fault. */
  expectedExit?: string;
  /** True: an IPv6 exit is a SESSION fault. */
  ipv4?: boolean;
}

async function probeOne(proxy: ProxyEndpoint, url: string, o: ProbeThroughOptions): Promise<ProbeResult> {
  let obs: ProbeObservation;
  try {
    const res = await o.fetch(url, proxy, { signal: AbortSignal.timeout(o.timeoutMs) });
    obs = await observeResponse(res, o.rules.tokens);
  } catch (err) {
    obs = observeError(err, o.rules.tokens);
  }
  const result = classifyProbe(obs, o.rules, o.expectedExit);
  if (result.ok && o.ipv4 === true && isIP(result.exitIp ?? '') === 6) {
    return { ok: false, fault: 'SESSION', exitIp: result.exitIp!, reason: `exit ${result.exitIp} is not IPv4` };
  }
  return result;
}

/**
 * Probes one proxy: one GET per target in order, each through `classifyProbe`. The first failed
 * answer ends the probe. Answers that pass must give one exit address, else the result is
 * SESSION; the first answer that names a country gives the country. A fault that a token of
 * `rules.tokens` set names the token in `token`, and a fault of an HTTP status names it in
 * `status`. Never throws for a network failure.
 */
export async function probeThrough(proxy: ProxyEndpoint, o: ProbeThroughOptions): Promise<ProbeResult> {
  const urls = typeof o.url === 'string' ? [o.url] : o.url;
  if (urls.length === 0) throw new LaunchwrightError('proxy.probe.invalid', 'probeThrough needs at least one target URL');
  const exits: string[] = [];
  let country: string | undefined;
  for (const url of urls) {
    const result = await probeOne(proxy, url, o);
    if (!result.ok) return result.reason !== undefined ? { ...result, reason: scrub(result.reason, [proxy.password]) } : result;
    exits.push(result.exitIp!);
    country ??= result.country;
  }
  const [first] = exits;
  const other = exits.find((ip) => ip !== first);
  if (other !== undefined) return { ok: false, fault: 'SESSION', reason: `origins disagree: ${first}, ${other}` };
  return { ok: true, exitIp: first!, ...(country !== undefined ? { country } : {}) };
}
