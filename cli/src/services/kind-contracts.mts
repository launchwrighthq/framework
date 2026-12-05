// Copies the job kind contracts that framework modules ship (`<module>/contracts/jobs/kinds/*.json`)
// into `contracts/jobs/kinds/` of a project. The module owns the file, so a changed project copy
// is replaced.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { Catalogue } from '../catalogue.mts';
import { configModules } from '../config-edit.mts';
import { isDir } from '../files.mts';
import { installedModules, manifestDir } from '../installed.mts';
import { PROJECT_MARKER } from '../project.mts';
import { CliError } from '../registry.mts';

/** The folder of the kind contracts, in a module folder and in a project. */
export const KIND_CONTRACTS_DIR = 'contracts/jobs/kinds';

/** A module folder: the folder that holds its `module.toml`. */
export interface KindSource {
  name: string;
  dir: string;
}

export type KindCopyState = 'written' | 'same' | 'replaced';

async function shippedKinds(source: KindSource): Promise<string[]> {
  const dir = join(source.dir, KIND_CONTRACTS_DIR);
  if (!(await isDir(dir))) return [];
  return (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
}

/**
 * Copies each kind contract of `sources` into `<root>/contracts/jobs/kinds/`. Returns each file
 * with its state. Throws CliError when two modules ship one kind. `check` writes nothing.
 */
export async function syncKindContracts(root: string, sources: readonly KindSource[], { check = false }: { check?: boolean } = {}): Promise<Array<{ file: string; module: string; state: KindCopyState }>> {
  const owners = new Map<string, string>();
  const out: Array<{ file: string; module: string; state: KindCopyState }> = [];
  for (const source of sources) {
    for (const name of await shippedKinds(source)) {
      const other = owners.get(name);
      if (other !== undefined) throw new CliError(`modules ${other} and ${source.name} both ship ${KIND_CONTRACTS_DIR}/${name}; a job kind has one owner module`, { exitCode: 1 });
      owners.set(name, source.name);
      const file = `${KIND_CONTRACTS_DIR}/${name}`;
      const text = await readFile(join(source.dir, KIND_CONTRACTS_DIR, name), 'utf8');
      const current = await readTextOrNull(join(root, file));
      if (current === text) {
        out.push({ file, module: source.name, state: 'same' });
        continue;
      }
      if (!check) {
        await mkdir(join(root, KIND_CONTRACTS_DIR), { recursive: true });
        await writeFile(join(root, file), text);
      }
      out.push({ file, module: source.name, state: current === null ? 'written' : 'replaced' });
    }
  }
  return out;
}

/** The catalogue folder of each module of `names`. A name the catalogue lacks is left out. */
export function catalogueKindSources(catalogue: Catalogue, names: readonly string[]): KindSource[] {
  return names.flatMap((name) => {
    const mod = catalogue.modules.get(name);
    return mod === undefined ? [] : [{ name: mod.name, dir: mod.dir }];
  });
}

/**
 * The module folders of the project at `root`: the folder of the `module.toml` of each installed
 * `@launchwrighthq/*` package, then the catalogue folder of each module of the config that has no
 * installed package, such as a Python-only module.
 */
export async function projectKindSources(root: string, catalogue: Catalogue): Promise<KindSource[]> {
  const out: KindSource[] = [];
  for (const mod of await installedModules(root)) {
    const dir = mod.packageDir === null ? null : await manifestDir(mod.packageDir);
    if (dir !== null) out.push({ name: mod.name, dir });
  }
  const config = await readTextOrNull(join(root, PROJECT_MARKER));
  const rest = (config === null ? [] : configModules(config)).filter((name) => !out.some((s) => s.name === name));
  return [...out, ...catalogueKindSources(catalogue, rest)];
}

/** One line per kind contract that a sync wrote or replaced. A current copy prints nothing. */
export function kindContractLines(copies: ReadonlyArray<{ file: string; module: string; state: KindCopyState }>): string[] {
  return copies.filter((c) => c.state !== 'same').map((c) => `${c.state === 'written' ? 'wrote   ' : 'replaced'} ${c.file} (job kind contract of module ${c.module})`);
}
