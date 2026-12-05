// The version of this package. The import reads package.json, so `lw release` moves it.
import pkg from '../../package.json' with { type: 'json' };

/** The version of `@launchwrighthq/observe`. Every framework package has the same version. */
export const PACKAGE_VERSION: string = pkg.version;
