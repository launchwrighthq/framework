import { type Token, token } from '@launchwrighthq/kernel/tokens';
import type { ClientSettings, ClientSettingsPart } from './config.mts';
import type { MinVersions } from './services/min-version.mts';
import type { DevServers } from './services/ssr-binding.mts';
import type { SsrMetrics } from './services/ssr-metrics.mts';

/** The public client settings of config section `client`. The page renderer puts them into each page. */
export const CLIENT_SETTINGS = token<ClientSettings>('client.settings');

/**
 * The public settings parts of other modules. A provider appends its part in `register`, and the
 * client provider puts each part into `CLIENT_SETTINGS` at boot. The key is a global symbol, so a
 * package that cannot depend on `client`, such as `analytics`, builds the same token.
 */
export const CLIENT_SETTINGS_PARTS: Token<readonly ClientSettingsPart[]> = Object.freeze({
  key: Symbol.for('launchwright.client.settingsParts'),
  name: 'client.settingsParts',
});

/** The minimum client version of each surface. Boot reads it from dynamic config `client.min_version.<surface>`. */
export const CLIENT_MIN_VERSIONS = token<MinVersions>('client.minVersions');

/** The metrics of server renders and hydration reports. Boot binds the `observe` metrics when the app has them. */
export const CLIENT_SSR_METRICS = token<SsrMetrics>('client.ssrMetrics');

/** The Vite servers of a dev process that renders on the server. The provider closes them at shutdown. */
export const CLIENT_DEV_SERVERS = token<DevServers>('client.devServers');
