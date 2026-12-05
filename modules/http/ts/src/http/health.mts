import { APP, type HealthResult, type Stamp } from '@launchwrighthq/kernel';
import type { HandlerArgs } from '../services/context.mts';

type Results = Record<string, HealthResult>;

/**
 * `GET /health`: the kernel health checks, the lifecycle state, and the version and release id of
 * the stamp. 200 when every check passes
 * and the app runs; 503 during the lame-duck window and the drain, so a load balancer moves
 * traffic away before the server stops accepting. The route is public, so the body names each
 * check with its result and never the detail of a failed check.
 *
 * The check results are kept for `cacheMs`, and calls at the same time share one run, so a flood
 * of health calls runs the checks once per window. The lifecycle state is read on each call, so
 * the answer turns 503 at the start of the lame-duck window.
 */
export function healthCheck(cacheMs: number, now: () => number = Date.now): (args: HandlerArgs) => Promise<Response> {
  let cached: { at: number; results: Promise<Results> } | undefined;
  return async ({ ctx }) => {
    const app = ctx.get(APP);
    const t = now();
    if (cached === undefined || t - cached.at >= cacheMs) {
      const run = app.health.run();
      cached = { at: t, results: run };
      // A failed run is not kept, so the next call runs the checks again.
      run.catch(() => {
        if (cached?.results === run) cached = undefined;
      });
    }
    const results = await cached.results;
    const state = app.lifecycle.state;
    const ok = state === 'running' && Object.values(results).every((c) => c.ok);
    const checks = Object.fromEntries(Object.entries(results).map(([name, r]) => [name, r.ok]));
    const { version, release } = app.config.section<Stamp>('stamp');
    return Response.json({ ok, state, version, release, checks }, { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
  };
}
