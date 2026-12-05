// The work list of `lw i18n check`: source keys that drifted since the manifest, keys that a
// locale is missing, and messages that are not valid ICU.
import { driftedKeys, flattenNamespaces, missingKeys, sourceHashes } from './hashes.mts';
import { messageSyntaxError } from './messages.mts';
import type { CatalogSet } from './files.mts';

export interface CheckReport {
  /** Source keys whose text changed, appeared or disappeared since the manifest. */
  drifted: string[];
  /** Per target locale: the source keys it has no text for. Only locales with missing keys. */
  missing: Record<string, string[]>;
  /** Messages that the ICU parser refuses. */
  invalid: Array<{ locale: string; key: string; reason: string }>;
}

export interface CheckOptions {
  sourceLocale: string;
  /** The committed manifest, or undefined when there is none yet. */
  manifest: Record<string, string> | undefined;
  /** The target locales. The catalog folders when not set. */
  locales?: string[];
}

export function checkCatalogs(catalogs: CatalogSet, options: CheckOptions): CheckReport {
  const source = catalogs[options.sourceLocale] ?? {};
  const drifted = driftedKeys(options.manifest ?? {}, sourceHashes(source));
  const targets = (options.locales ?? Object.keys(catalogs)).filter((l) => l !== options.sourceLocale).sort();
  const missing: Record<string, string[]> = {};
  for (const locale of targets) {
    const keys = missingKeys(source, catalogs[locale] ?? {});
    if (keys.length > 0) missing[locale] = keys;
  }
  const invalid: CheckReport['invalid'] = [];
  for (const locale of [options.sourceLocale, ...targets]) {
    for (const [key, message] of flattenNamespaces(catalogs[locale] ?? {})) {
      const reason = messageSyntaxError(locale, message);
      if (reason !== undefined) invalid.push({ locale, key, reason });
    }
  }
  return { drifted, missing, invalid };
}
