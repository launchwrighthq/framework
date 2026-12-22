// The guard of the `gpu.` keys in module `config`: it runs `checkGpuWrite` in the transaction of
// each save, from the GPU page, the Settings page or project code.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import type { FleetStates } from './fleet-states.mts';
import { savedRows } from './live-rows.mts';
import type { OverridesTable, SettingGuard } from './peers.mts';
import { withLiveRows } from './setting-change.mts';
import { checkGpuWrite, knowsKey } from './write-check.mts';

/** A fleet with no pass for 24 hours has stopped. */
const STOPPED_AFTER_MS = 24 * 3_600_000;

function refuseEnvironment(key: string, environment: string, running: readonly string[]): never {
  throw new LaunchwrightError(
    'gpu.environment.unknown',
    `No GPU fleet runs in environment "${environment}", so ${key} would change nothing. A fleet runs in ${running.join(', ')}. Name that environment, or set config.environment to it.`,
    { context: { key, environment, running } },
  );
}

/**
 * Checks a write of scope `environment` against the state of that environment, and a write of
 * another scope against every environment that has a state. The saved values go on top of the
 * state, because the last pass can be older than the last save. With no running fleet, the write
 * goes through. With one, an environment without a state is refused.
 *
 * A global value does nothing in an environment whose plan has no such group, or that has its own
 * value. So those environments do not judge it, unless none of them knows the name. The state of a
 * stopped fleet judges no global value.
 */
export function settingGuard(states: () => FleetStates, overrides: OverridesTable, clock: Clock): SettingGuard {
  const runs = (at: Date): boolean => clock.now() - at.getTime() < STOPPED_AFTER_MS;
  return async (change, { tx }) => {
    if (change.reset) return;
    const { key, scope, scopeId, newValue } = change;
    if (scope === 'environment') {
      const state = await states().read(scopeId, { tx });
      if (state !== undefined) return checkGpuWrite(withLiveRows(state, await savedRows(tx, overrides, scopeId, change)), key, newValue);
      const running = (await states().environments({ tx })).filter((row) => runs(row.at)).map((row) => row.environment);
      if (running.length > 0) refuseEnvironment(key, scopeId, running);
      return;
    }
    const all = (await states().all({ tx })).filter((state) => runs(new Date(state.at)));
    const judges = all.filter((state) => knowsKey(state, key));
    for (const state of judges.length > 0 ? judges : all) {
      const rows = await savedRows(tx, overrides, state.environment, change);
      if (rows.some((row) => row.key === key && row.scope === 'environment')) continue;
      checkGpuWrite(withLiveRows(state, rows), key, newValue);
    }
  };
}
