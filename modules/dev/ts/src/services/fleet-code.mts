// The code watch of a run: it starts in `local` and `rent` mode unless `dev.fleet.watch`
// is false, and publishes the overlay of each target of a fleet planner that a pool of the run uses.
import { systemClock } from '@launchwrighthq/kernel';
import type { DevContext } from './context.mts';
import type { PreparedFleet } from './fleet.mts';
import type { FleetCodeWatch } from './fleet-planner.mts';
import { fleetRunner } from './fleet-runner.mts';
import { CodeWatch, fsTreeWatcher } from './fleet-watch.mts';
import type { Prepared } from './prepare.mts';

/** The code watch of the first planner of the run that has one, or undefined. Prints the reason a planner gives for none. */
async function plannedWatch(ctx: DevContext, f: PreparedFleet, dir: string): Promise<FleetCodeWatch | undefined> {
  if (f.input === undefined) return undefined;
  const input = f.input;
  for (const { planner, plan } of f.planned) {
    if (planner.codeWatch === undefined) continue;
    const pools = f.mode === 'rent' ? Object.keys(f.rent) : planner.pools(plan);
    const got = await planner.codeWatch({ ...input, section: input.sectionOf(planner.section), plan, pools, dir });
    if (typeof got === 'string') ctx.err(`code watch: ${got}`);
    else if (got !== undefined) return got;
  }
  return undefined;
}

/**
 * Starts the code watch of the run, or gives undefined when the run has none: another mode,
 * `dev.fleet.watch: false`, or no planner with a target that a pool of the run uses.
 * `published` gets the pools of a target and the code of its new overlay.
 */
export async function startCodeWatch(ctx: DevContext, p: Prepared, dir: string, published: (pools: string[], code: string) => Promise<void>): Promise<CodeWatch | undefined> {
  const f = p.fleet;
  if ((f.mode !== 'local' && f.mode !== 'rent') || !f.watch) return undefined;
  const watch = await plannedWatch(ctx, f, dir);
  if (watch === undefined) return undefined;
  const runner = ctx.fleetRunner ?? fleetRunner(f.settings.commandTimeoutMs);
  const run = (args: string[]) => runner(args, { cwd: ctx.root });
  return CodeWatch.start({
    root: ctx.root,
    paths: { code: watch.code, base: watch.base },
    targets: Object.keys(watch.targets),
    debounceMs: f.settings.watchDebounceMs,
    async publish(target) {
      const code = await watch.publish(target, run);
      const pools = watch.targets[target] ?? [];
      ctx.err(`code watch: published ${target} code ${code}; pools ${pools.join(', ')} take it at the next beat`);
      await published(pools, code);
    },
    baseChanged: (target) => watch.baseChanged(target),
    log: ctx.err,
    clock: ctx.clock ?? systemClock,
    watch: ctx.watchTree ?? fsTreeWatcher,
  });
}
