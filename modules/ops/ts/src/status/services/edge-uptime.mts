// The uptime part of the status Worker: one check per target, then one signed batch to the app.
import { type Clock, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type ProviderFetch, providerRequest } from '@launchwrighthq/kernel/fetch';
import { ANY_STATUS, EDGE_TIMEOUT_MS, postSigned } from './edge-http.mts';
import { UPTIME_PATH, type UptimeBatch, type UptimeResult } from './wire.mts';

/** One uptime target of the Worker. The deploy sends the list as the Worker var `STATUS_TARGETS`. */
export const edgeTargetSchema = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/i, 'must be letters, digits, ".", "_" and "-"'),
  url: z.url({ protocol: /^https?$/ }),
  /** The expected HTTP status. */
  expect: z.number().int().min(100).max(599).default(200),
  /** A text that the answer body must hold. */
  body: z.string().min(1).optional(),
});
export type EdgeTarget = z.infer<typeof edgeTargetSchema>;

function failure(target: EdgeTarget, ms: number, status: number | null, error: string): UptimeResult {
  return { name: target.name, url: target.url, ok: false, status, ms, error };
}

/** The error line of a request that got no answer. */
function noAnswer(err: LaunchwrightError): string {
  const cause = err.cause as { name?: string } | undefined;
  return cause?.name === 'TimeoutError' ? `timeout after ${EDGE_TIMEOUT_MS} ms` : 'no answer';
}

/** Fetches one target once and compares the status and the body text. */
export async function checkTarget(fetchFn: ProviderFetch, clock: Clock, target: EdgeTarget): Promise<UptimeResult> {
  const started = clock.now();
  let res;
  try {
    res = await providerRequest(fetchFn, { area: 'ops.status.uptime', supplier: target.name, req: { url: target.url }, expect: 'text', accept: '*/*', allow: ANY_STATUS, timeoutMs: EDGE_TIMEOUT_MS });
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    return failure(target, Math.max(0, clock.now() - started), null, noAnswer(err));
  }
  const ms = Math.max(0, clock.now() - started);
  if (res.status !== target.expect) return failure(target, ms, res.status, `status ${res.status}, expected ${target.expect}`);
  if (target.body !== undefined && !String(res.body).includes(target.body)) return failure(target, ms, res.status, 'body text not found');
  return { name: target.name, url: target.url, ok: true, status: res.status, ms };
}

export interface UptimeRun {
  fetch: ProviderFetch;
  clock: Clock;
  appUrl: string;
  secret: string;
  targets: readonly EdgeTarget[];
  /** The planned time of the cron run, in ms. */
  at: number;
}

/** Checks every target at once and posts one signed `UptimeBatch`. Gives the status of the post. */
export async function postUptime(run: UptimeRun): Promise<{ batch: UptimeBatch; status: number }> {
  const results = await Promise.all(run.targets.map((t) => checkTarget(run.fetch, run.clock, t)));
  const batch: UptimeBatch = { at: new Date(run.at).toISOString(), results };
  const status = await postSigned({ fetch: run.fetch, clock: run.clock, url: `${run.appUrl}${UPTIME_PATH}`, body: JSON.stringify(batch), secret: run.secret });
  return { batch, status };
}
