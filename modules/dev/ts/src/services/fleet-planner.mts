// The fleet planner of a module (`[contributes.dev_fleet] planner`): the part of a run with a fleet
// that knows the config section of that module. The run keeps the generic steps: the mode, the
// refusals of a shared database, the host of this machine, the stop hooks and the code watch.
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, resolveImport } from '@launchwrighthq/kernel';
import type { FleetMode } from '../config.mts';
import type { RunnerResult } from './compose.mts';
import type { LocalGpu } from './fleet-host.mts';
import type { FleetJoin } from './fleet-tailnet.mts';

export type Table = Record<string, unknown>;

export function isTable(value: unknown): value is Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What a planner reads at the start of a run: the project root, the mode, the rent counts, the
 * section of the planner, the modules that the project enables, and the section of any module (an
 * empty table without one).
 */
export interface FleetPlanInput {
  root: string;
  mode: FleetMode;
  rent: Record<string, number>;
  section: Table;
  installed: string[];
  sectionOf(module: string): Table;
}

/** The fleet facts of a run that change the section of the planner. `codes` holds the code of a pool after a code watch publish. */
export interface FleetRun {
  mode: FleetMode;
  rent: Record<string, number>;
  environment: string;
  brokerUrl?: string;
  localHost?: LocalGpu;
  codes: Record<string, string>;
  /** `dev.fleet.resumeGraceSeconds`: the resume grace of a planner whose section does not set one. */
  resumeGraceSeconds: number;
  /** The host join of a run whose broker opens on a dev tailnet instance: each rented host joins the tailnet with its own key. */
  join?: FleetJoin;
}

/**
 * The code watch of a run: a change under `code` publishes each target, a change under `base`
 * prints `baseChanged` of each target. `publish` runs its command through `run` and gives the code
 * of the new overlay. `targets` holds the pools of each target.
 */
export interface FleetCodeWatch {
  code: string[];
  base: string[];
  targets: Record<string, string[]>;
  publish(target: string, run: (args: string[]) => Promise<RunnerResult>): Promise<string>;
  baseChanged(target: string): string;
}

/**
 * The planner of one fleet module.
 * - `section`: the config section that the fleet processes read; the run writes its version there.
 * - `broker`: the process of the module whose URL the section of the run gets, if any.
 * - `plan`: reads the plan of the run, and throws the refusals of the plan before anything starts.
 * - `pools`: the pool names of the plan, for the check of `--rent`.
 * - `sectionFor`: the section of the run.
 * - `codeWatch`: the code watch, the reason when the run has none, or undefined.
 */
export interface FleetPlanner<Plan = unknown> {
  section: string;
  broker?: string;
  plan(input: FleetPlanInput): Promise<Plan>;
  pools(plan: Plan): string[];
  sectionFor(section: Table, plan: Plan, run: FleetRun): Table;
  codeWatch?(input: FleetPlanInput & { plan: Plan; pools: string[]; dir: string }): Promise<FleetCodeWatch | string | undefined>;
}

/** Loads the planner that `spec` (a package export such as `@launchwrighthq/<module>/<entry>`) gives as `fleetPlanner`. Tests give their own. */
export type PlannerLoader = (spec: string, root: string) => Promise<FleetPlanner>;

function isPlanner(value: unknown): value is FleetPlanner {
  if (!isTable(value)) return false;
  return typeof value.section === 'string' && typeof value.plan === 'function' && typeof value.pools === 'function' && typeof value.sectionFor === 'function';
}

/** The real loader: the export of the project package, resolved from the project root. Throws `dev.fleet.planner`. */
export const importPlanner: PlannerLoader = async (spec, root) => {
  let loaded: { fleetPlanner?: unknown };
  try {
    loaded = (await import(pathToFileURL(resolveImport(spec, root)).href)) as { fleetPlanner?: unknown };
  } catch (cause) {
    throw new LaunchwrightError('dev.fleet.planner', `Cannot load the fleet planner ${spec}.`, { cause, context: { spec } });
  }
  if (!isPlanner(loaded.fleetPlanner)) {
    throw new LaunchwrightError('dev.fleet.planner', `${spec} exports no fleetPlanner with section, plan, pools and sectionFor.`, { context: { spec } });
  }
  return loaded.fleetPlanner;
};

/** Throws `dev.fleet.pool` for a pool of `rent` that no plan names. */
export function checkRentPools(known: string[], rent: Record<string, number>): void {
  const unknown = Object.keys(rent).filter((p) => !known.includes(p));
  if (unknown.length === 0) return;
  throw new LaunchwrightError('dev.fleet.pool', `The fleet plan has no pool ${unknown.join(', ')}. Pools: ${known.join(', ') || 'none'}.`, { context: { unknown, known } });
}
