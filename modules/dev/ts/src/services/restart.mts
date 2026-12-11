// `lw dev restart`: the request file that names the surfaces, the names it accepts, and the
// request to the running `lw dev` of the checkout.
import { join } from 'node:path';
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { DevContext } from './context.mts';
import { removeFile, writeAtomic } from './files.mts';
import { hostPlatform } from './host.mts';
import { askRun } from './run-requests.mts';
import { parseDevConfig, projectConfig } from './project.mts';
import { standsFor } from './replicas.mts';
import { checkoutRuns, readRun, runAlive, RunRegistry } from './runs.mts';

/** The request file of `lw dev restart` for the run of `root` with env `env`. */
export function restartFile(root: string, env: string): string {
  return join(root, '.lw', 'run', `dev-${env}.restart`);
}

/**
 * The surfaces that `names` stand for among `surfaces`: a surface name, an app or module name
 * (`<app>.*`), or a surface with a count (`<surface>-<i>`). Throws `dev.surface.unknown` that names
 * each name that stands for no surface.
 */
export function restartTargets(names: string[], surfaces: string[]): string[] {
  const out = new Set<string>();
  const unknown: string[] = [];
  for (const name of names) {
    const hits = surfaces.includes(name) ? [name] : surfaces.filter((s) => standsFor(name, s));
    if (hits.length === 0) unknown.push(name);
    for (const h of hits) out.add(h);
  }
  if (unknown.length > 0) {
    throw new LaunchwrightError('dev.surface.unknown', `Unknown surface ${unknown.join(', ')}. The run has: ${surfaces.join(', ') || 'none'}.`, { context: { unknown } });
  }
  return surfaces.filter((s) => out.has(s));
}

/** Writes the surface names of a restart request, one per line. */
export async function writeRestartRequest(file: string, surfaces: string[]): Promise<void> {
  await writeAtomic(file, `${surfaces.join('\n')}\n`, 0o600);
}

/** Reads and removes the restart request. Null when there is none: the run then ignores the SIGHUP. */
export async function takeRestartRequest(file: string): Promise<string[] | null> {
  const text = await readTextOrNull(file);
  if (text === null) return null;
  await removeFile(file);
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/** The longest `stopTimeoutMs` of the config, or the default 10 000. */
async function longestStop(c: DevContext): Promise<number> {
  const dev = parseDevConfig(await projectConfig(c));
  const all = [...Object.values(dev.surfaces), ...Object.values(dev.processes)].map((s) => s.stopTimeoutMs ?? 10_000);
  return Math.max(10_000, ...all);
}

/**
 * `lw dev restart`: finds the run of `env` of this checkout in the run registry, writes the request
 * file and sends SIGHUP to the run, or a hangup request file on Windows. A group of `dev.groups` stands for its members. Resolves with
 * the restarted surfaces once each has a new pid. Throws `dev.run.none`, `dev.surface.unknown` (before the signal), `dev.restart.failed` when the
 * run ends first, or `dev.restart.timeout`.
 */
export async function requestRestart(c: DevContext, names: string[], env: string): Promise<string[]> {
  const registry = new RunRegistry(c.configDir);
  const live = (await checkoutRuns(c.root, registry)).find((r) => r.run.env === env);
  if (live === undefined) throw new LaunchwrightError('dev.run.none', `This checkout runs no lw dev with env ${env}. Start it with lw dev.`, { context: { env } });
  const current = (await readRun(live.file)) ?? live.run;
  const run = current.surfaces.map((s) => s.name);
  const { groups } = parseDevConfig(await projectConfig(c));
  // A group stands for its members that the run has. A group with none stays, so the error names it.
  const members = (n: string): string[] => groups[n]?.filter((m) => run.some((s) => standsFor(m, s))) ?? [];
  const targets = restartTargets(names.flatMap((n) => (members(n).length > 0 ? members(n) : [n])), run);
  const before = new Map(current.surfaces.map((s) => [s.name, s.pid]));
  await writeRestartRequest(restartFile(c.root, env), targets);
  await askRun(live.run, 'hangup', { platform: hostPlatform(c.host), configDir: c.configDir, ...(c.kill ? { kill: c.kill } : {}) });
  const clock = c.clock ?? systemClock;
  const until = clock.now() + (await longestStop(c)) + (c.stopWaitMs ?? 30_000);
  for (;;) {
    const now = await readRun(live.file);
    const waiting = targets.filter((t) => {
      const pid = now?.surfaces.find((s) => s.name === t)?.pid;
      return pid === undefined || pid === before.get(t);
    });
    if (waiting.length === 0) break;
    if (!runAlive(live.run) || now === null) {
      throw new LaunchwrightError('dev.restart.failed', `lw dev pid ${live.run.pid} ended before ${waiting.join(', ')} started again.`, { context: { surfaces: waiting } });
    }
    if (clock.now() > until) {
      throw new LaunchwrightError('dev.restart.timeout', `${waiting.join(', ')} did not start again. A surface that rents machines restarts only at its next start.`, { context: { surfaces: waiting } });
    }
    await clock.sleep(100);
  }
  return targets;
}
