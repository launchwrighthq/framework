import { DB } from '@launchwrighthq/db';
import { CLOCK, provider } from '@launchwrighthq/kernel';
import { FleetStates } from './services/fleet-states.mts';
import { SETTING_PREFIX } from './services/live-rows.mts';
import { configPeer } from './services/peers.mts';
import { settingGuard } from './services/setting-guard.mts';
import { FLEET_STATES } from './tokens.mts';

/**
 * The TS provider of `gpu`. The fleet, broker and agent run on the Python side. The TS side gives
 * the Drizzle tables (`@launchwrighthq/gpu/schema`), reads the fleet state for the console
 * (`FLEET_STATES`), and refuses a bad `gpu.*` setting when the app has module `config`.
 */
export const gpuProvider = provider({
  name: 'gpu',
  requires: ['kernel'],
  register(app) {
    app.singleton(FLEET_STATES, (c) => new FleetStates(c.get(DB)));
  },
  async boot(app) {
    const config = await configPeer();
    if (config === undefined || !app.has(config.DYNAMIC_CONFIG)) return;
    app.get(config.DYNAMIC_CONFIG).guard(SETTING_PREFIX, settingGuard(() => app.get(FLEET_STATES), config.configOverrides, app.get(CLOCK)));
  },
});
