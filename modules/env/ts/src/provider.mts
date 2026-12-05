import { type App, BootError, CONFIG, provider } from '@launchwrighthq/kernel';
import { type EnvConfig, envConfig } from './config.mts';
import { EnvRegistryError, type EnvRegistry, loadEnvRegistry } from './services/registry.mts';
import { ENV_REGISTRY } from './tokens.mts';

/**
 * Loads the env registry of config section `env` and binds it as ENV_REGISTRY, once. A command that
 * only registers the app, such as `lw deploy run`, calls it before it reads the registry.
 */
export async function bindEnvRegistry(app: App): Promise<void> {
  if (app.has(ENV_REGISTRY)) return;
  const cfg = app.get(CONFIG).section<EnvConfig>('env');
  let registry: EnvRegistry;
  try {
    registry = await loadEnvRegistry(cfg.files);
  } catch (cause) {
    if (cause instanceof EnvRegistryError) {
      throw new BootError('env.registry', `env registry is invalid: ${cause.problems.join('; ')}`, { cause, context: { module: 'env', files: cfg.files } });
    }
    throw cause;
  }
  app.instance(ENV_REGISTRY, registry);
}

/** Loads the env registry at boot and binds it as ENV_REGISTRY. */
export const envProvider = provider({
  name: 'env',
  requires: ['kernel'],
  config: { section: 'env', schema: envConfig },
  register() {
    return undefined;
  },
  boot: bindEnvRegistry,
});
