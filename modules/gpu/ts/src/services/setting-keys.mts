// The `gpu.*` keys of module `config`. Pure, so the console page reads it too.
import type { FleetState, SettingRow } from './state.mts';

export type SettingLevel = 'limit' | 'defaults' | 'group' | 'pool' | 'card' | 'supplier' | 'service';

export interface SettingKey {
  level: SettingLevel;
  /** The group, pool, card, supplier or service. Empty for `limit` and `defaults`. */
  name: string;
  field: string;
}

/** The levels whose key holds no name. */
const UNNAMED: readonly string[] = ['limit', 'defaults'];
const NAMED: readonly string[] = ['group', 'pool', 'card', 'supplier', 'service'];

/** The parts of a `gpu.*` key, or undefined for another key. */
export function parseSettingKey(key: string): SettingKey | undefined {
  const [module, level = '', ...rest] = key.split('.');
  if (module !== 'gpu') return undefined;
  if (UNNAMED.includes(level) && rest.length === 1) return { level: level as SettingLevel, name: '', field: rest[0] as string };
  if (NAMED.includes(level) && rest.length === 2) return { level: level as SettingLevel, name: rest[0] as string, field: rest[1] as string };
  return undefined;
}

/** The key of one field, for example `gpu.group.video.daily`. */
export function settingKey(level: SettingLevel, name: string, field: string): string {
  return UNNAMED.includes(level) ? `gpu.${level}.${field}` : `gpu.${level}.${name}.${field}`;
}

/** The resolved value of a key with its source. */
export function settingRow(state: Pick<FleetState, 'values'>, key: string): SettingRow | undefined {
  return state.values.find((row) => row.key === key);
}

/** The card types of a list that can also name card sets, each once. */
export function expandCards(state: Pick<FleetState, 'cardSets'>, list: readonly string[]): string[] {
  return [...new Set(list.flatMap((name) => state.cardSets[name] ?? [name]))];
}
