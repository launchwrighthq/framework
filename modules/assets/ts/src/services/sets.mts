// The sets that a command acts on.
import { UsageError } from '@launchwrighthq/kernel/args';
import type { AssetSet, AssetsConfig } from '../config.mts';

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
