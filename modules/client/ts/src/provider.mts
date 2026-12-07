import { HTTP_MIDDLEWARE, HTTP_MODULE_ROUTES } from '@launchwrighthq/http';
import { type App, CONFIG, LaunchwrightError, provider, type Stamp } from '@launchwrighthq/kernel';
import { type ClientConfig, clientConfig, settingsOf, withSettingsParts } from './config.mts';
import { clientRoutes } from './routes.mts';
import { MIN_VERSION_KEYS, minimumVersion, MinVersions } from './services/min-version.mts';
import { bindPageRenderers } from './services/ssr-binding.mts';
import { bindSsrMetrics } from './services/ssr-metrics.mts';
import { CLIENT_DEV_SERVERS, CLIENT_MIN_VERSIONS, CLIENT_SETTINGS, CLIENT_SETTINGS_PARTS } from './tokens.mts';

type ConfigPackage = typeof import('@launchwrighthq/config');

/** The token name of `DYNAMIC_CONFIG` of the `config` module. */
const DYNAMIC_CONFIG_NAME = 'config.dynamic';

/**
 * The `config` package of an app that bound `DYNAMIC_CONFIG`. The name is a variable, so a browser
 * build that reaches this file does not bundle `config` and its database drivers.
 */
async function configPackage(): Promise<ConfigPackage> {
  const name = '@launchwrighthq/config';
  try {
    return (await import(/* @vite-ignore */ name)) as ConfigPackage;
  } catch (cause) {
    throw new LaunchwrightError('client.peer.load', `The app binds ${DYNAMIC_CONFIG_NAME}, but client could not load ${name}`, { cause });
  }
}

/**
 * Reads the minimum versions from dynamic config when the app binds `DYNAMIC_CONFIG` and its
 * registry holds the keys of `clientRegistrySchema`. A change needs no deploy.
 */
async function bindMinVersions(app: App): Promise<void> {
  if (!app.bindings().map((b) => b.token).includes(DYNAMIC_CONFIG_NAME)) return;
  const dynamic = app.get((await configPackage()).DYNAMIC_CONFIG);
  app.get(CLIENT_MIN_VERSIONS).use((surface) => {
    const key = MIN_VERSION_KEYS[surface];
    return dynamic.registry.has(key) ? (dynamic.get(key) as string | null | undefined) : undefined;
  });
}

/**
 * Validates config section `client` and binds `CLIENT_SETTINGS` with the release id of the stamp.
 * It adds the minimum version middleware to `HTTP_MIDDLEWARE`: a native or CLI client below
 * `client.min_version.<surface>` of dynamic config gets `426 client.outdated`. At boot it puts the
 * parts of `CLIENT_SETTINGS_PARTS` into `CLIENT_SETTINGS`, adds the hydration report route to
 * `HTTP_MODULE_ROUTES`, binds `CLIENT_SSR_METRICS` to `observe`, and binds `PAGE_RENDERER` for the
 * web apps that this node app serves (`bindPageRenderers`).
 */
export const clientProvider = provider({
  name: 'client',
  requires: ['kernel', 'http'],
  config: { section: 'client', schema: clientConfig },
  register(app) {
    const config = app.get(CONFIG);
    app.instance(CLIENT_SETTINGS, settingsOf(config.section<ClientConfig>('client'), config.section<Stamp>('stamp').release));
    const minimums = new MinVersions();
    app.instance(CLIENT_MIN_VERSIONS, minimums);
    app.instance(HTTP_MIDDLEWARE, [...(app.has(HTTP_MIDDLEWARE) ? app.get(HTTP_MIDDLEWARE) : []), minimumVersion((surface) => minimums.read(surface))]);
  },
  async boot(app) {
    if (app.has(CLIENT_SETTINGS_PARTS)) app.instance(CLIENT_SETTINGS, withSettingsParts(app.get(CLIENT_SETTINGS), app.get(CLIENT_SETTINGS_PARTS)));
    await bindMinVersions(app);
    await bindSsrMetrics(app);
    app.instance(HTTP_MODULE_ROUTES, [...app.get(HTTP_MODULE_ROUTES), clientRoutes]);
    app.instance(CLIENT_DEV_SERVERS, await bindPageRenderers(app));
  },
  async shutdown(app) {
    if (app.has(CLIENT_DEV_SERVERS)) await app.get(CLIENT_DEV_SERVERS).close();
  },
});
