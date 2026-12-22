// What the settings panel edits, and the name of it in the URL (`?edit=group.video`).
import { type SettingLevel, settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';

export interface Target {
  level: SettingLevel;
  /** Empty for the environment and the defaults. */
  name: string;
}

export function targetText(target: Target): string {
  return target.name === '' ? target.level : `${target.level}.${target.name}`;
}

/** The target of a URL value. Undefined when the plan does not have it. */
export function parseTarget(state: FleetState, text: string | null): Target | undefined {
  if (text === 'limit' || text === 'defaults') return { level: text, name: '' };
  const [level = '', ...rest] = (text ?? '').split('.');
  const name = rest.join('.');
  const names: Partial<Record<string, readonly string[]>> = {
    group: state.groups.map((group) => group.name),
    pool: state.pools.map((pool) => pool.name),
    card: state.cards.map((card) => card.name),
    supplier: state.suppliers,
    service: state.services,
  };
  return names[level]?.includes(name) ? { level: level as SettingLevel, name } : undefined;
}

/** The words for a target inside a sentence. */
export function targetName(state: FleetState, target: Target): string {
  if (target.level === 'limit') return state.environment;
  if (target.level === 'defaults') return 'the defaults';
  return target.name;
}

/** The mode that the setting of a target holds. */
export function modeOf(state: FleetState, target: Target): string {
  const value = settingRow(state, settingKey(target.level, target.name, 'mode'))?.value;
  return typeof value === 'string' ? value : 'run';
}
