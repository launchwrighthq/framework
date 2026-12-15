// The sets that a command acts on, and the rule that a set folder holds no tracked file.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import type { AssetSet, AssetsConfig } from '../config.mts';
import { type Checkout, trackedFiles } from './checkout.mts';
import { matchFolders } from './discover.mts';

export interface NamedSet {
  name: string;
  set: AssetSet;
}

/**
 * The sets that `names` select: every set when `names` is empty, else each named one in order. With
 * `mode`, only sets of that mode. An unknown name, or a named set of another mode, throws UsageError.
 */
export function selectSets(cfg: AssetsConfig, names: readonly string[], mode?: AssetSet['mode']): NamedSet[] {
  const all = Object.entries(cfg.sets).map(([name, set]) => ({ name, set }));
  const known = all.length === 0 ? 'the config has no set' : `sets: ${all.map((s) => `${s.name} (${s.set.mode})`).join(', ')}`;
  const unknown = names.filter((n) => !Object.hasOwn(cfg.sets, n));
  if (unknown.length > 0) throw new UsageError(`no set ${unknown.join(', ')}; ${known}`, { context: { unknown } });
  const chosen = names.length === 0 ? all : names.map((name) => ({ name, set: cfg.sets[name] as AssetSet }));
  if (mode === undefined) return chosen;
  const other = chosen.filter((s) => s.set.mode !== mode);
  if (names.length > 0 && other.length > 0) throw new UsageError(`set ${other.map((s) => s.name).join(', ')} is no ${mode} set; ${known}`, { context: { sets: other.map((s) => s.name) } });
  return chosen.filter((s) => s.set.mode === mode);
}

/** Throws `assets.set.tracked` when a folder of a set holds a file that git tracks. */
export async function refuseTracked(checkout: Checkout, sets: readonly NamedSet[]): Promise<void> {
  if (!checkout.git) return;
  for (const { name, set } of sets) {
    for (const glob of set.paths) {
      for (const folder of await matchFolders(checkout.root, glob)) {
        const tracked = trackedFiles(checkout, folder);
        if (tracked.length === 0) continue;
        throw new LaunchwrightError('assets.set.tracked', `set ${name}: path ${glob} holds the tracked file ${tracked[0]}; git keeps it, so a set must not`, { context: { set: name, path: glob, file: tracked[0] } });
      }
    }
  }
}
