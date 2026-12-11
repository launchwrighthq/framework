import { CONFIG, type ManagerConfig, provider } from '@launchwrighthq/kernel';
import { tunnelConfig } from './config.mts';
import { hostFacts } from './services/host.mts';
import { TunnelManager } from './services/manager.mts';
import { TUNNEL } from './tokens.mts';

/** Binds TUNNEL. Boot checks every configured driver. Shutdown closes every open tunnel. */
export const tunnelProvider = provider({
  name: 'tunnel',
  requires: ['kernel'],
  config: { section: 'tunnel', schema: tunnelConfig },
  register(app) {
    app.singleton(TUNNEL, (c) => new TunnelManager(c.get(CONFIG).section<ManagerConfig>('tunnel'), c, { host: hostFacts() }));
  },
  boot(app) {
    app.get(TUNNEL).checkDrivers();
  },
  async shutdown(app) {
    await app.get(TUNNEL).closeAll();
  },
});
