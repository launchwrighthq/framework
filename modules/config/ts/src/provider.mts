import { hostname } from 'node:os';
import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, LaunchwrightError, projectRoot, provider, z } from '@launchwrighthq/kernel';
import { type ConfigSectionConfig, configSection } from './config.mts';
import { configChanged } from './events.mts';
import { pgListen } from './services/listener.mts';
import { queuePeer } from './services/peers.mts';
import { withPythonKeys } from './services/python-registry.mts';
import { defineConfigRegistry } from './services/registry.mts';
import { ConfigService } from './services/service.mts';
import { CONFIG_REGISTRY, DYNAMIC_CONFIG, FLAGS } from './tokens.mts';

/**
 * When the `queue` module is installed and the app binds its `OUTBOX`, every `set` and `reset`
 * writes a `config.changed` event through the outbox in its own transaction. `queue` is an
 * optional peer, so a missing package is not an error.
 */
/** The outbox `tenant_id` column is a uuid. A tenant scope id that is not one stays in the payload only. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function bindChangeEvents(app: App, service: ConfigService): Promise<void> {
  const queue = await queuePeer();
  if (queue === undefined || !app.has(queue.OUTBOX)) return;
  service.useChangeEvents((tx, event) =>
    queue.writeOutbox(tx, {
      name: configChanged.name,
      payload: event,
      tenantId: event.scope === 'tenant' && UUID.test(event.scopeId) ? event.scopeId : null,
      actor: { type: 'admin', id: event.actor },
    }),
  );
}

/** A `LaunchwrightError` of `step` becomes a `BootError` that names module `config` and the env file. */
async function bootStep<T>(app: App, step: () => T | Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    const envFile = app.config.envFile;
    throw new BootError(cause.code, `Boot failed in module "config": ${cause.message} Check ${envFile}.`, {
      cause,
      context: { ...cause.context, module: 'config', key: cause.context.key ?? 'db.tables.config', envFile },
    });
  }
}

/**
 * Binds `DYNAMIC_CONFIG`, `FLAGS`, and an empty `CONFIG_REGISTRY` when no provider bound one before.
 * A project binds its registry in any provider. The service reads that registry joined with the
 * Python keys of the config document (`withPythonKeys`). `boot` loads the overrides, so missing
 * tables fail at boot, and sends the `config.changed` events to the queue outbox when the app has one.
 */
export const configProvider = provider({
  name: 'config',
  requires: ['kernel', 'db'],
  config: { section: 'config', schema: configSection },
  register(app) {
    if (!app.has(CONFIG_REGISTRY)) app.instance(CONFIG_REGISTRY, defineConfigRegistry(z.object({})));
    app.singleton(DYNAMIC_CONFIG, (c) => {
      const cfg = c.get(CONFIG).section<ConfigSectionConfig>('config');
      const db = c.get(DB);
      return new ConfigService({
        db,
        registry: withPythonKeys(c.get(CONFIG_REGISTRY), { root: projectRoot(process.cwd()), section: cfg }),
        machineId: cfg.machineId ?? hostname(),
        environment: cfg.environment ?? c.get(CONFIG).env,
        log: app.log.child({ module: 'config' }),
        refreshMs: cfg.refreshMs,
        channel: cfg.channel,
        listen: cfg.listen ? pgListen(db) : undefined,
        clock: c.get(CLOCK),
        scopes: cfg.scopes,
        precedence: cfg.precedence,
      });
    });
    app.singleton(FLAGS, (c) => c.get(DYNAMIC_CONFIG).flags);
  },
  async boot(app) {
    const service = await bootStep(app, () => app.get(DYNAMIC_CONFIG));
    await bindChangeEvents(app, service);
    await bootStep(app, () => service.start());
  },
  async shutdown(app) {
    await app.get(DYNAMIC_CONFIG).stop();
  },
});
