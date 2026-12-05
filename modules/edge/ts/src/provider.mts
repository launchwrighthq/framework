import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type EdgeConfig, edgeConfig } from './config.mts';
import { EdgeManager } from './services/manager.mts';
import { EDGE } from './tokens.mts';

/** Binds EDGE. Boot builds the driver of every capability in `edge.capabilities`, so a bad key fails boot. */
export const edgeProvider = provider({
  name: 'edge',
  requires: ['kernel'],
  config: { section: 'edge', schema: edgeConfig },
  register(app) {
    app.singleton(EDGE, (c) => new EdgeManager(c.get(CONFIG).section<EdgeConfig>('edge'), c));
  },
  boot(app) {
    app.get(EDGE).checkDrivers();
  },
});
