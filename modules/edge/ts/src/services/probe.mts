// The deploy probe: the shell at `/` and at a route, and a 404 for a missing asset.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';

export interface ProbeCheck {
  path: string;
  /** `0` when the request failed before an answer. */
  status: number;
  contentType: string;
  location?: string;
  ok: boolean;
  problem?: string;
}

export interface ProbeResult {
  url: string;
  ok: boolean;
  checks: ProbeCheck[];
}

export interface ProbeOptions {
  /** The asset prefix. Default `/assets/`. */
  prefix?: string;
  fetch?: typeof fetch;
  /** The time limit of each request (config `edge.assets.probeTimeoutMs`). Default 15000. */
  timeoutMs?: number;
}

const ROUTE = '/lw-probe-route';
const MISSING = 'lw-probe-missing.js';
/** The time limit of one probe request: the default of `edge.assets.probeTimeoutMs`. */
export const PROBE_TIMEOUT_MS = 15_000;

/** Sends the three probe requests to `url` with redirects off. A failed request is a failed check. */
export async function probeSite(url: string, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const base = url.replace(/\/+$/, '');
  const prefix = assetPrefix(opts.prefix ?? '/assets/');
  const send = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? PROBE_TIMEOUT_MS;
  const checks = await Promise.all([
    probePath(send, base, '/', shellProblem, timeoutMs),
    probePath(send, base, ROUTE, shellProblem, timeoutMs),
    probePath(send, base, `${prefix}${MISSING}`, missingAssetProblem, timeoutMs),
  ]);
  return { url, ok: checks.every((c) => c.ok), checks };
}

function assetPrefix(prefix: string): string {
  if (!/^\/([^/]+\/)*$/.test(prefix)) {
    throw new LaunchwrightError('edge.probe.prefix', `The asset prefix ${prefix} must start and end with "/", for example /assets/`, { context: { prefix } });
  }
  return prefix;
}

type Judge = (status: number, contentType: string) => string | undefined;

async function probePath(send: typeof fetch, base: string, path: string, judge: Judge, timeoutMs: number): Promise<ProbeCheck> {
  let res: Response;
  try {
    res = await send(`${base}${path}`, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
  } catch (err) {
    return { path, status: 0, contentType: '', ok: false, problem: `request failed: ${messageOf(err)}` };
  }
  const contentType = res.headers.get('content-type') ?? '';
  const location = res.headers.get('location');
  const problem = judge(res.status, contentType);
  return {
    path,
    status: res.status,
    contentType,
    ...(location === null ? {} : { location }),
    ok: problem === undefined,
    ...(problem === undefined ? {} : { problem }),
  };
}

const isRedirect = (status: number): boolean => status >= 300 && status < 400;
const isHtml = (contentType: string): boolean => contentType.toLowerCase().startsWith('text/html');

function shellProblem(status: number, contentType: string): string | undefined {
  if (isRedirect(status)) return 'redirect loop risk';
  return status === 200 && isHtml(contentType) ? undefined : 'not the shell';
}

function missingAssetProblem(status: number, contentType: string): string | undefined {
  if (status === 200 && isHtml(contentType)) return 'shell served for a missing asset';
  return status === 404 ? undefined : 'missing asset not 404';
}
