import { BootError, CLOCK, CONFIG, provider } from '@launchwrighthq/kernel';
import { createTargetRegistry, QA_TARGETS } from '@launchwrighthq/qa-engine';
import { ShiftClock } from '@launchwrighthq/qa-engine/world';
import { type QaConfig, qaConfig } from './config.mts';

/**
 * Binds QA_TARGETS of the QA library in a framework app. The library's own `qaProvider` reads its
 * vendored kernel tokens, which a framework container does not hold, so this provider replaces it.
 * With config `qa.routes` on, it wraps CLOCK in the shift clock of `POST /__qa/clock`, and boot
 * fails with `qa.routes.production` in the production environment. Mount the
 * routes with `qaRoutes(app)`.
 */
export const qaProvider = provider({
  name: 'qa',
  requires: ['kernel'],
  config: { section: 'qa', schema: qaConfig },
  register(app) {
    const cfg = app.get(CONFIG).section<QaConfig>('qa');
    if (cfg.routes && app.config.env === 'production') {
      throw new BootError(
        'qa.routes.production',
        `Boot failed in module "qa": key "qa.routes" is on in the production environment. The /__qa routes sign any persona in; turn qa.routes off. Check ${app.config.envFile}.`,
        { context: { module: 'qa', key: 'qa.routes', envFile: app.config.envFile } },
      );
    }
    if (cfg.routes) app.instance(CLOCK, new ShiftClock(app.get(CLOCK)));
    app.singleton(QA_TARGETS, (c) => createTargetRegistry(c.get(CONFIG).section<QaConfig>('qa')));
  },
});
