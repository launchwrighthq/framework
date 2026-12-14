// Loads the probe and source files of a status app at boot, and schedules each source.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LaunchwrightError, provider, type Provider } from '@launchwrighthq/kernel';
import { schedule } from '@launchwrighthq/queue';
import { sourceJob } from '../jobs/source.job.mts';
import { OPS_STATUS_ADAPTERS, type StatusAdapters, type StatusProbeDef, type StatusSourceDef } from './adapters.mts';

const PROBE_FILE = /^([a-z][a-z0-9-]*)\.probe\.m?[jt]s$/;
const SOURCE_FILE = /^([a-z][a-z0-9-]*)\.source\.m?[jt]s$/;

/** The schedule name of a project source. */
export function sourceScheduleName(name: string): string {
  return `ops.status.source.${name}`;
}

async function filesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('ops.status.adapter', `cannot read the status adapter folder ${dir}`, { cause: err, context: { dir } });
  }
}

/** The default export of `file`, checked to be of `kind` and named like the file. */
async function adapterOf(dir: string, file: string, kind: 'status-probe' | 'status-source', name: string): Promise<unknown> {
  const ns = (await import(pathToFileURL(join(dir, file)).href)) as { default?: { kind?: unknown; name?: unknown } };
  const def = ns.default;
  if (def?.kind !== kind || def.name !== name) {
    const helper = kind === 'status-probe' ? 'defineStatusProbe' : 'defineStatusSource';
    throw new LaunchwrightError('ops.status.adapter', `${join(dir, file)} needs a default export of ${helper}({ name: '${name}', ... })`, { context: { file, kind } });
  }
  return def;
}

/**
 * The `<name>.probe.mts` and `<name>.source.mts` files directly in `dir`, as the status app loads
 * them at boot. A missing folder gives none. A file without the right default export throws.
 */
export async function loadStatusAdapters(dir: string | URL): Promise<StatusAdapters> {
  const path = typeof dir === 'string' ? dir : fileURLToPath(dir);
  const out: StatusAdapters = { probes: [], sources: [] };
  for (const file of await filesIn(path)) {
    const probe = PROBE_FILE.exec(file);
    if (probe) out.probes.push((await adapterOf(path, file, 'status-probe', probe[1] as string)) as StatusProbeDef);
    const source = SOURCE_FILE.exec(file);
    if (source) out.sources.push((await adapterOf(path, file, 'status-source', source[1] as string)) as StatusSourceDef);
  }
  return out;
}

/**
 * Binds the adapters of the status app. The probe manager adds each probe, and boot schedules each
 * source on its cron. The queue scheduler runs a schedule on one replica under its leader lock.
 */
export function opsStatusAdaptersProvider(adapters: StatusAdapters): Provider {
  const stops: Array<() => void> = [];
  return provider({
    name: 'opsStatusAdapters',
    requires: ['ops', 'opsStatus', 'queue'],
    register(app) {
      app.instance(OPS_STATUS_ADAPTERS, adapters);
    },
    boot() {
      for (const source of adapters.sources) {
        try {
          stops.push(schedule(sourceScheduleName(source.name), source.schedule, sourceJob(source)));
        } catch (cause) {
          throw new LaunchwrightError('ops.status.adapter', `status source "${source.name}" has a bad schedule "${source.schedule}"`, { cause, context: { source: source.name } });
        }
      }
    },
    shutdown() {
      for (const stop of stops.splice(0)) stop();
    },
  });
}
