// The guard of the `gpu.` keys in module `config`: it runs `checkGpuWrite` in the transaction of
// each save, from the GPU page, the Settings page or project code.
import type { FleetStates } from './fleet-states.mts';
import { savedRows } from './live-rows.mts';
import type { OverridesTable, SettingGuard } from './peers.mts';
import { withLiveRows } from './setting-change.mts';
import { checkGpuWrite, knowsKey } from './write-check.mts';

/**
 * Checks a write of scope `environment` against the state of that environment, and a write of
 * another scope against every environment that has a state. The saved values go on top of the
 * state, because the last pass can be older than the last save. No state lets the write through.
 *
 * A global value does nothing in an environment whose plan has no such group, or that has its own
 * value. So those environments do not judge it, unless none of them knows the name.
 */
export function settingGuard(states: () => FleetStates, overrides: OverridesTable): SettingGuard {
  return async (change, { tx }) => {
    if (change.reset) return;
    const { key, scope, scopeId, newValue } = change;
    if (scope === 'environment') {
      const state = await states().read(scopeId, { tx });
      if (state !== undefined) checkGpuWrite(withLiveRows(state, await savedRows(tx, overrides, scopeId)), key, newValue);
      return;
    }
    const all = await states().all({ tx });
    const judges = all.filter((state) => knowsKey(state, key));
    for (const state of judges.length > 0 ? judges : all) {
      const rows = await savedRows(tx, overrides, state.environment);
      if (rows.some((row) => row.key === key && row.scope === 'environment')) continue;
      checkGpuWrite(withLiveRows(state, rows), key, newValue);
    }
  };
}
