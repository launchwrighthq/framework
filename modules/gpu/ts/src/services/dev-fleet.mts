// The fleet planner of module `gpu` for a `lw dev` run: the plan of section `gpu`,
// its refusals, the section of the run in the `{config}` of the fleet processes, and the code
// watch of the `gpu-image` targets. `module.toml` names it in `[contributes.dev_fleet] planner`.
// The types match the `FleetPlanner` contract of `@launchwrighthq/dev` by shape, because `dev`
// tests this planner and so cannot be a dependency of `gpu`.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse, TomlError } from 'smol-toml';
import { type CardTables, cardTables, withLocalCard } from './dev-fleet-cards.mts';
import { type FleetCodeWatch, imageCodeWatch } from './dev-fleet-watch.mts';
import { isTable, type Table, tables } from './dev-fleet-table.mts';

/** A fleet mode of a run: `off`, `serve`, `local` or `rent`. */
export type FleetMode = 'off' | 'serve' | 'local' | 'rent';

/** The `local-docker` host of this machine. `vramGb` is the VRAM of one GPU in GB of 1000 MB. */
export interface LocalHost {
  name: string;
  vramGb: number;
  gpuCount: number;
  gpuName: string;
}

/** The tables of the plan that a run reads: `planFile`, with the inline `plan` over it by name. */
export interface PlanTables extends CardTables {
  shapes: Record<string, Table>;
  pools: Record<string, Table>;
}

/**
 * What the planner reads at the start of a run: the project root, the mode, the rent counts,
 * section `gpu` of the project config, the modules that the project enables, and the section of
 * another module (an empty table without one).
 */
export interface FleetPlanInput {
  root: string;
  mode: FleetMode;
  rent: Record<string, number>;
  section: Table;
  installed: string[];
  sectionOf(module: string): Table;
}

/** The fleet facts of a run that change section `gpu`. `codes` holds the code half `C` of a pool after a code watch publish. */
export interface FleetRun {
  mode: FleetMode;
  rent: Record<string, number>;
  environment: string;
  brokerUrl?: string;
  localHost?: LocalHost;
  codes: Record<string, string>;
  /** The resume grace when section `gpu` sets no `placement.resumeGraceSeconds`. */
  resumeGraceSeconds: number;
  /**
   * The host join of a run whose broker is on a tailnet: the values of the machine file. With
   * it, the section selects the join driver `tailscale`. `apiUrl` is optional.
   */
  join?: { credentialFile: string; loginServer: string; tags: string[]; keyTtlSeconds: number; apiUrl?: string };
}

/** Reads the plan of section `gpu`. A `planFile` path is relative to the project root. Throws `gpu.fleet.plan`. */
export async function readPlan(root: string, gpu: Table): Promise<PlanTables> {
  let file: Table = {};
  if (typeof gpu.planFile === 'string' && gpu.planFile !== '') {
    const path = isAbsolute(gpu.planFile) ? gpu.planFile : join(root, gpu.planFile);
    try {
      file = parse(await readFile(path, 'utf8')) as Table;
    } catch (cause) {
      if (!(cause instanceof TomlError) && (cause as NodeJS.ErrnoException).code === undefined) throw cause;
      throw new LaunchwrightError('gpu.fleet.plan', `Cannot read the fleet plan ${path} (gpu.planFile).`, { cause, context: { path } });
    }
  }
  const inline = isTable(gpu.plan) ? gpu.plan : {};
  return {
    shapes: { ...tables(file.shapes), ...tables(inline.shapes) },
    pools: { ...tables(file.pools), ...tables(inline.pools) },
    ...cardTables(file, inline),
  };
}

/**
 * Throws `gpu.fleet.budget` when section `gpu` does not answer the question of a daily cap: `rent`
 * mode needs an amount, or `none` for a run with no limit.
 */
export function checkBudget(gpu: Table): void {
  const budget = isTable(gpu.budget) ? gpu.budget : {};
  if (budget.daily === 'none' || (isTable(budget.daily) && Object.keys(budget.daily).length > 0)) return;
  throw new LaunchwrightError('gpu.fleet.budget', 'Fleet mode rent needs a daily cap. Set gpu.budget.daily, for example { USD: 500 } for 5 dollars a day, or "none" for no limit.', { context: { key: 'gpu.budget.daily' } });
}

/** `fleet.join` of the run: the driver `tailscale` with the keys of `join` over those of the project. */
function joinSection(fleet: Table, join: NonNullable<FleetRun['join']>): Table {
  const given = isTable(fleet.join) ? fleet.join : {};
  const drivers = isTable(given.drivers) ? given.drivers : {};
  const own = isTable(drivers.tailscale) ? drivers.tailscale : {};
  const keys: Table = { credentialFile: join.credentialFile, loginServer: join.loginServer, tags: [...join.tags], keyTtlSeconds: join.keyTtlSeconds };
  if (join.apiUrl !== undefined) keys.apiUrl = join.apiUrl;
  return { ...given, default: 'tailscale', drivers: { ...drivers, tailscale: { ...own, ...keys } } };
}

/**
 * The pool of the run: `min`, `max` and `warm` of the mode, and the code of a publish. In `local`
 * mode, a pool that takes its suppliers from itself, its group or the defaults gets `local-docker`.
 */
function runPool(name: string, pool: Table, run: FleetRun): Table {
  const out: Table = { ...pool, min: 0, warm: 0 };
  if (run.mode === 'local' && (pool.shape === undefined || pool.suppliers !== undefined)) out.suppliers = ['local-docker'];
  const count = run.rent[name];
  if (run.mode === 'serve' || (run.mode === 'rent' && count === undefined)) out.max = 0;
  if (count !== undefined) {
    out.min = count;
    out.max = Math.max(typeof pool.max === 'number' ? pool.max : 1, count);
  }
  if (run.codes[name] !== undefined) out.code = run.codes[name];
  return out;
}

/** The keys of a shape that name GPUs of a supplier. The GPU of this machine has another name. */
const SHAPE_GPU_NAMES: readonly string[] = ['gpuNames', 'gpu_names', 'gpu-names'];

/** The plan of `local` mode: the GPU of this machine as a card type, and `local-docker` as the supplier of each shape. */
function localPlan(plan: PlanTables, host: LocalHost | undefined): Partial<PlanTables> & Pick<PlanTables, 'pools'> {
  const shapes = Object.fromEntries(
    Object.entries(plan.shapes).map(([name, shape]) => [name, { ...Object.fromEntries(Object.entries(shape).filter(([key]) => !SHAPE_GPU_NAMES.includes(key))), suppliers: ['local-docker'] }]),
  );
  return { ...(host === undefined ? { pools: plan.pools } : withLocalCard(plan, host)), shapes };
}

/**
 * Section `gpu` of the run: `fleet.environment`, `fleet.brokerUrl`, each pool with the
 * `min`, `max` and `warm` of the mode, and the `local-docker` host of this machine. `local` mode
 * gives each shape the supplier `local-docker` only, so it rents no machine of a supplier.
 * `placement.resumeGraceSeconds` is `run.resumeGraceSeconds` (`dev.fleet.resumeGraceSeconds`)
 * unless the project sets it. In `serve` and `local` mode the live settings are off (`live`) unless
 * the project sets it, because a saved `max` or supplier would rent a machine. With `run.join`, `fleet.join` selects the driver `tailscale` with
 * the keys of the run. Without it, `fleet.join` stays as the project gives it.
 */
export function fleetSection(gpu: Table, plan: PlanTables, run: FleetRun): Table {
  const fleet: Table = { ...(isTable(gpu.fleet) ? gpu.fleet : {}), environment: run.environment };
  if (run.brokerUrl !== undefined) fleet.brokerUrl = run.brokerUrl;
  if (run.join !== undefined) fleet.join = joinSection(fleet, run.join);
  if (run.localHost !== undefined) {
    const drivers = isTable(fleet.drivers) ? fleet.drivers : {};
    const local = isTable(drivers['local-docker']) ? drivers['local-docker'] : {};
    const h = run.localHost;
    fleet.drivers = { ...drivers, 'local-docker': { ...local, hosts: [{ name: h.name, vramGb: h.vramGb, gpuCount: h.gpuCount, gpuName: h.gpuName, network: 'host' }] } };
  }
  const inline = isTable(gpu.plan) ? gpu.plan : {};
  const { shapes, pools: planned, ...cards } = run.mode === 'local' ? localPlan(plan, run.localHost) : { pools: plan.pools };
  const pools = Object.fromEntries(Object.entries(planned).map(([name, pool]) => [name, runPool(name, pool, run)]));
  const placement = { resumeGraceSeconds: run.resumeGraceSeconds, ...(isTable(gpu.placement) ? gpu.placement : {}) };
  const live = run.mode === 'rent' ? {} : { live: false };
  return { ...live, ...gpu, fleet, placement, plan: { ...inline, ...cards, pools, ...(shapes ? { shapes } : {}) } };
}

/**
 * The planner that `dev` loads: section `gpu`, the broker process `broker`, the plan with the
 * refusal `gpu.fleet.budget` for `rent` without a daily cap or `none`, and the code watch of `gpu-image`.
 */
export const fleetPlanner = {
  section: 'gpu',
  broker: 'broker',
  async plan(input: FleetPlanInput): Promise<PlanTables> {
    if (input.mode === 'rent') checkBudget(input.section);
    return readPlan(input.root, input.section);
  },
  pools: (plan: PlanTables): string[] => Object.keys(plan.pools),
  sectionFor: (section: Table, plan: PlanTables, run: FleetRun): Table => fleetSection(section, plan, run),
  codeWatch: (input: FleetPlanInput & { plan: PlanTables; pools: string[]; dir: string }): Promise<FleetCodeWatch | string | undefined> => imageCodeWatch(input),
};
