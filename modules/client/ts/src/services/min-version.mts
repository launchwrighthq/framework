// The minimum client version: the dynamic config keys
// `client.min_version.<surface>` and the server middleware that answers `426 client.outdated`.
import { CLIENT_HEADER, HttpError, type Middleware, parseClientHeader } from '@launchwrighthq/http';
import { SEMVER, z } from '@launchwrighthq/kernel';
import { type ClientSurface, compareVersions, isClientSurface, OUTDATED_CODE } from './client-version.mts';

/** The dynamic config key of the minimum version of each surface. */
export const MIN_VERSION_KEYS: Readonly<Record<ClientSurface, string>> = Object.freeze({
  ios: 'client.min_version.ios',
  android: 'client.min_version.android',
  cli: 'client.min_version.cli',
});

const minimum = (surface: string) =>
  z
    .string()
    .regex(SEMVER, 'must be semver MAJOR.MINOR.PATCH[-pre]')
    .nullable()
    .default(null)
    .describe(`The oldest ${surface} client version that the API serves. Null: no minimum.`);

/**
 * The `client` section of the dynamic config registry. A project merges it into its own:
 * `defineConfigRegistry(z.object({ client: clientRegistrySchema, ... }))`.
 */
export const clientRegistrySchema = z.object({
  min_version: z.object({ ios: minimum('iOS'), android: minimum('Android'), cli: minimum('CLI') }),
});

/** Reads the minimum version of a surface on each request. Null or undefined: no minimum. */
export type MinVersionReader = (surface: ClientSurface) => string | null | undefined;

/** The minimum versions of one app. Boot gives it the dynamic config reader; until then no surface has a minimum. */
export class MinVersions {
  private reader: MinVersionReader = () => undefined;

  /** Sets the reader. The last call wins. */
  use(reader: MinVersionReader): void {
    this.reader = reader;
  }

  /** The minimum version of `surface`, or undefined for none. */
  read(surface: ClientSurface): string | undefined {
    return this.reader(surface) ?? undefined;
  }
}

/**
 * Server middleware: a request whose `x-lw-client` version is below the minimum of its surface
 * gets `426` with code `client.outdated` and `minVersion`. A request with no header, a malformed
 * header or another surface passes.
 */
export function minimumVersion(read: MinVersionReader): Middleware {
  return async (ctx, next) => {
    const client = parseClientHeader(ctx.req.headers.get(CLIENT_HEADER));
    if (client === undefined || !isClientSurface(client.surface)) return next();
    const min = read(client.surface);
    if (min === null || min === undefined || compareVersions(client.version, min) >= 0) return next();
    throw new HttpError(426, OUTDATED_CODE, `The ${client.surface} app ${client.version} is older than ${min}, the oldest version that the API serves. Update the app.`, {
      context: { surface: client.surface, version: client.version, minVersion: min },
      fields: { minVersion: min },
    });
  };
}
