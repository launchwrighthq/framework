// The processes of the module `[dev]` tables that a run starts: `when`, and the tunnel of the fleet mode.
import type { ModuleProcessConfig, TunnelMode } from '../config.mts';
import type { FleetMode } from './fleet-mode.mts';
import type { ModuleDev } from './module-dev.mts';
import { moduleSection } from './project.mts';

/**
 * One process of a module, as the surface `<module>.<name>`.
 * - `tunnel`: the mode of the run. `fleet` is `required` in `rent` mode, else `never`.
 * - `requires`: the modules that the module requires, for the env slice and `{config}`.
 */
export interface ModuleProcess {
  module: string;
  name: string;
  surface: string;
  config: ModuleProcessConfig;
  tunnel: TunnelMode;
  requires: string[];
}

/** What a `when` reads: the fleet mode of the run and the project config. */
export interface WhenFacts {
  fleet: FleetMode;
  config: Record<string, unknown>;
}

/** The value at a dotted config key such as `<module>.<key>.<part>`. The first part is a module section. */
function configValue(config: Record<string, unknown>, key: string): unknown {
  const [section, ...rest] = key.split('.');
  let value = moduleSection(config, section!);
  for (const part of rest) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

/** True when the `when` of a module process holds: `always`, `fleet != <mode>`, `fleet = <mode>` or `<config key> is set`. */
export function whenHolds(when: string, facts: WhenFacts): boolean {
  if (when === 'always') return true;
  const fleet = /^fleet (!=|=) ([a-z]+)$/.exec(when);
  if (fleet) return (facts.fleet === fleet[2]) === (fleet[1] === '=');
  const value = configValue(facts.config, when.slice(0, -' is set'.length));
  return value !== undefined && value !== null && value !== '';
}

/**
 * The module processes of a run. `active`: each process whose `when` holds, in module order.
 * `declared`: the surface of every process, so `dev.processes` may name one whose `when` is false.
 */
export function moduleProcesses(modules: ModuleDev[], facts: WhenFacts): { active: ModuleProcess[]; declared: string[] } {
  const active: ModuleProcess[] = [];
  const declared: string[] = [];
  for (const m of modules) {
    for (const [name, config] of Object.entries(m.dev.processes)) {
      const surface = `${m.module}.${name}`;
      declared.push(surface);
      if (!whenHolds(config.when, facts)) continue;
      const tunnel = config.tunnel === 'fleet' ? (facts.fleet === 'rent' ? 'required' : 'never') : config.tunnel;
      active.push({ module: m.module, name, surface, config, tunnel, requires: m.requires });
    }
  }
  return { active, declared };
}
