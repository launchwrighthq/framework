// `lw apps contract [--check]`: writes or checks `contracts/apps.json` from section `apps` of the
// config. The Python env loader reads that file, so a project without module `api` needs it too.
import { relative } from 'node:path';
import { FORWARD_TARGETS_ENV } from '@launchwrighthq/dev';
import { declaredKey } from '@launchwrighthq/env';
import { type ResolvedApp, sectionApps } from '@launchwrighthq/kernel';
import { appsContractDrift, type ContractSections, contractPath, contractSections, markerPaths, writeAppsContract } from '../services/apps-contract.mts';
import { kindContractLines, projectKindSources, syncKindContracts } from '../services/kind-contracts.mts';
import { catalogueRoot, loadCatalogue } from '../catalogue.mts';
import { probeProjectEnv } from '../env-probe.mts';
import { loadProject, type LoadedProject } from '../loader.mts';
import { findProjectRoot, notFoundMessage, PROJECT_MARKER } from '../project.mts';
import { CliError, type CommandSpec } from '../registry.mts';
import type { ProjectCommandContext } from './new.mts';
import { envRegistry } from './python.mts';

// Keys that `lw dev` and the deploy set on node processes only. Python never gets them by design
// so they get no warning and no second probe.
const NODE_ONLY_KEYS: ReadonlySet<string> = new Set([FORWARD_TARGETS_ENV]);

/**
 * The paths in the Python sections where each key of `keys` lands, by key. A config that fails to
 * load when every key reads as a marker loads once per key, and a key that still fails gets none.
 */
async function undeclaredPaths(root: string, declared: (name: string) => boolean, listed: readonly string[], keys: string[], apps: ResolvedApp[]): Promise<Map<string, string[]>> {
  const locate = async (marked: string[]): Promise<Map<string, string[]> | null> => {
    try {
      return markerPaths(await probeProjectEnv(root, declared, listed, marked), apps, marked);
    } catch (cause) {
      // A parse of a marker throws, such as JSON.parse; the warning then names no path.
      if (cause instanceof CliError) return null;
      throw cause;
    }
  };
  if (keys.length === 0) return new Map();
  const all = await locate(keys);
  if (all !== null || keys.length === 1) return all ?? new Map();
  const found = new Map<string, string[]>();
  for (const key of keys) for (const [k, paths] of (await locate([key])) ?? []) found.set(k, paths);
  return found;
}

/**
 * The sections of the contract, and the overlays of `environments`. A
 * project with no Python app or no env.toml gets none.
 * A config that fails to load with env markers gets none, and the reason goes to stderr. Each env
 * key that the config reads and env.toml does not declare reads as unset. A stderr warning names
 * each such key that a project file reads, with each section path where its value goes.
 */
export async function projectContractSections(project: LoadedProject, apps: ResolvedApp[]): Promise<ContractSections> {
  if (!apps.some((a) => a.runtime === 'python')) return { dropped: [] };
  const registry = await envRegistry(project.root, project.sections);
  if (registry === null) return { dropped: [] };
  try {
    const declared = (name: string): boolean => declaredKey(registry, name) !== undefined;
    const listed = registry.keys.map((k) => k.name);
    const probe = await probeProjectEnv(project.root, declared, listed);
    // Node reads keys such as NODE_V8_COVERAGE while it loads the config, so only a read of a project file is named.
    const named = probe.readByProject.filter((key) => !NODE_ONLY_KEYS.has(key));
    const paths = await undeclaredPaths(project.root, declared, listed, named, apps);
    for (const key of named) {
      const why = `reads env key ${key}, which env.toml does not declare; contracts/apps.json reads it as unset, so Python does not get it`;
      const at = paths.get(key) ?? [];
      if (at.length === 0) process.stderr.write(`warning: the config ${why}\n`);
      for (const path of at) process.stderr.write(`warning: ${contractPath(path)} ${why}\n`);
    }
    return contractSections(probe, apps);
  } catch (cause) {
    if (!(cause instanceof CliError)) throw cause;
    process.stderr.write(`${cause.message}; contracts/apps.json gets no sections\n`);
    return { dropped: [] };
  }
}

export function appsContractCommand(ctx: ProjectCommandContext): CommandSpec {
  return {
    name: 'apps contract',
    summary: 'Write contracts/apps.json from section apps and the module sections of the config, and copy the job kind contracts of the modules; --check writes nothing and exits 1 when the file or a kind contract copy differs',
    options: [{ flags: '--check', summary: 'compare only: name the first difference and exit 1 when the file is stale' }],
    async run(_args, opts) {
      const root = findProjectRoot(ctx.cwd);
      if (root === null) {
        process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
        return 2;
      }
      const project = await loadProject(root);
      const apps = sectionApps(project.sections);
      for (const a of apps) {
        if (a.added !== undefined) process.stdout.write(`apps.${a.name}: added ${a.added.join(', ')} (required by its modules)\n`);
        for (const p of a.processes) if (p.added !== undefined) process.stdout.write(`apps.${a.name}.processes.${p.name}: added ${p.added.join(', ')} (required by its modules)\n`);
      }
      const { sections, environments, dropped } = await projectContractSections(project, apps);
      for (const line of dropped) process.stderr.write(`${contractPath(line)}\n`);
      const catalogue = await loadCatalogue(await catalogueRoot(ctx.frameworkRoot));
      const sources = await projectKindSources(root, catalogue);
      if (opts.check !== true) {
        process.stdout.write(`wrote ${relative(root, await writeAppsContract(root, apps, sections, environments))}\n`);
        for (const line of kindContractLines(await syncKindContracts(root, sources))) process.stdout.write(`${line}\n`);
        return 0;
      }
      const drift = await appsContractDrift(root, apps, sections ?? null, environments);
      const stale = (await syncKindContracts(root, sources, { check: true })).filter((c) => c.state !== 'same');
      if (drift === undefined && stale.length === 0) {
        process.stdout.write('contracts/apps.json and the job kind contracts are current\n');
        return 0;
      }
      if (drift !== undefined) process.stderr.write(`${drift}. Run lw apps contract.\n`);
      for (const c of stale) process.stderr.write(`${c.file} ${c.state === 'written' ? 'is missing' : 'differs from'} the job kind contract of module ${c.module}. Run lw apps contract.\n`);
      return 1;
    },
  };
}
