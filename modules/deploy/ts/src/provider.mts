import { CONFIG, provider } from '@launchwrighthq/kernel';
import { type DeployConfig, deployConfig } from './config.mts';
import { configApps } from './services/apps.mts';
import { DeployService } from './services/deployer.mts';
import { DeployStepManager, ServerManager, TargetManager } from './services/managers.mts';
import { DEPLOY, DEPLOY_SERVERS, DEPLOY_STEPS, DEPLOY_TARGETS } from './tokens.mts';

/**
 * Binds the target, server and step managers and the deploy service. boot() builds every configured
 * driver, so a missing credential fails at boot. The secrets and env modules are optional at run
 * time: the service uses them when they are bound. The service reads the apps from config section
 * `apps` (`resolveApps` of the kernel), else from `contracts/apps.json`.
 */
export const deployProvider = provider({
  name: 'deploy',
  requires: ['kernel'],
  config: { section: 'deploy', schema: deployConfig },
  register(app) {
    const section = (): DeployConfig => app.get(CONFIG).section<DeployConfig>('deploy');
    app.singleton(DEPLOY_TARGETS, (c) => new TargetManager(section().target, c));
    app.singleton(DEPLOY_SERVERS, (c) => new ServerManager(section().server, c));
    app.singleton(DEPLOY_STEPS, (c) => new DeployStepManager({ default: 'fake', drivers: {} }, c));
    app.singleton(DEPLOY, (c) => {
      const apps = configApps(c.get(CONFIG));
      return new DeployService(c, section(), c.get(DEPLOY_TARGETS), c.get(DEPLOY_SERVERS), apps ? { apps: async () => apps } : {});
    });
  },
  boot(app) {
    app.get(DEPLOY_TARGETS).checkDrivers();
    app.get(DEPLOY_SERVERS).checkDrivers();
  },
});
