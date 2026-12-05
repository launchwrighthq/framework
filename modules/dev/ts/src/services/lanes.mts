// The lane check of a run: each lane of `queue.lanes` that no surface of the run consumes.
import type { ProjectSurfaces } from './app-surfaces.mts';
import { moduleSection } from './project.mts';

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The lanes that a surface consumes. An app process consumes the `lanes` of its process. A module
 * process consumes its `lanes`, and a module worker with no `lanes` consumes `every`: the
 * `queue.worker.lanes` of the config, else every lane. A surface of `dev.surfaces` consumes none.
 */
function consumed(name: string, s: Pick<ProjectSurfaces, 'targets' | 'processes'>, every: string[]): string[] {
  const target = s.targets[name];
  if (target !== undefined) return target.app.processes.find((p) => p.name === target.process)?.lanes ?? [];
  const proc = s.processes[name];
  if (proc === undefined) return [];
  const lanes = proc.config.lanes ?? [];
  return lanes.length === 0 && proc.config.worker ? every : lanes;
}

/** The lanes of `queue.lanes` that no surface of `names` consumes, in config order. */
export function unconsumedLanes(config: Record<string, unknown>, names: string[], s: Pick<ProjectSurfaces, 'targets' | 'processes'>): string[] {
  const queue = moduleSection(config, 'queue');
  if (!isTable(queue) || !isTable(queue.lanes)) return [];
  const lanes = Object.keys(queue.lanes);
  const fallback = isTable(queue.worker) && Array.isArray(queue.worker.lanes) ? (queue.worker.lanes as string[]) : lanes;
  const used = new Set(names.flatMap((n) => consumed(n, s, fallback)));
  return lanes.filter((l) => !used.has(l));
}

/**
 * True for a worker surface, which a reload drains first: an app process with `lanes`,
 * or a module process with `lanes` or `worker = true`.
 */
export function isWorker(name: string, s: Pick<ProjectSurfaces, 'targets' | 'processes'>): boolean {
  const target = s.targets[name];
  if (target !== undefined) return (target.app.processes.find((p) => p.name === target.process)?.lanes ?? []).length > 0;
  const proc = s.processes[name];
  return proc !== undefined && (proc.config.worker || (proc.config.lanes ?? []).length > 0);
}

/** The warning line of one lane with no consumer. */
export function laneWarning(lane: string): string {
  return `dev.lane.unconsumed: lane ${lane} has no consumer in this run`;
}
