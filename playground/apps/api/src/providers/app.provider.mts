import { ABTEST_CATALOG } from '@launchwrighthq/abtests';
import { CONFIG_REGISTRY } from '@launchwrighthq/config';
import { provider } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { TELEGRAM_FEATURES } from '@launchwrighthq/telegram';
import { abtestsCatalog } from '../domain/abtests/catalog.mts';
import { playgroundConfig } from '../modules/settings/index.mts';
import notesPermissions from '../permissions.mts';
import startFeature from '../telegram/start.feature.mts';
import trialFeature from '../telegram/trial.feature.mts';

/**
 * The bindings of playground: the product permission leaves, the dynamic config registry, the A/B
 * test catalog and the Telegram features. The `tenancy` provider mounts the tenant middleware itself, before the guards.
 * A project replaces a module binding or extends a driver manager here.
 */
export default provider({
  name: 'app',
  requires: ['kernel', 'http', 'rbac', 'telegram', 'config'],
  register(app) {
    app.get(PERMISSIONS).register(notesPermissions);
    app.instance(CONFIG_REGISTRY, playgroundConfig);
    app.instance(ABTEST_CATALOG, abtestsCatalog);
  },
  boot(app) {
    app.get(TELEGRAM_FEATURES).add(startFeature, trialFeature);
  },
});
