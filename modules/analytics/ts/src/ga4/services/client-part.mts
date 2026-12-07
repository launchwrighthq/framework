// Puts the public GA4 settings into the client settings of each page. The `client` module
// depends on `analytics` through i18n, llm and console, so this package cannot import it. The
// part list token of `client` has a global symbol key that both packages build.
import type { App, Token } from '@launchwrighthq/kernel';
import { type Ga4Config, ga4Tags } from '../config.mts';
import { GA4_SETTINGS_PART, ga4PublicSettings } from './settings.mts';

/** One public settings part, as `CLIENT_SETTINGS_PARTS` of `@launchwrighthq/client` holds it. */
interface SettingsPart {
  name: string;
  value: unknown;
}

/** The key and name of `CLIENT_SETTINGS_PARTS` of `@launchwrighthq/client`. */
const PARTS: Token<readonly SettingsPart[]> = Object.freeze({ key: Symbol.for('launchwright.client.settingsParts'), name: 'client.settingsParts' });

/**
 * Adds part `ga4` with `ga4PublicSettings` to the client settings parts, when the config has a
 * tag. Call it in `register`: the `client` provider reads the parts at its boot.
 */
export function addGa4SettingsPart(app: Pick<App, 'has' | 'get' | 'instance'>, cfg: Ga4Config): void {
  if (ga4Tags(cfg).length === 0) return;
  const parts = app.has(PARTS) ? app.get(PARTS) : [];
  app.instance(PARTS, [...parts, { name: GA4_SETTINGS_PART, value: ga4PublicSettings(cfg) }]);
}
