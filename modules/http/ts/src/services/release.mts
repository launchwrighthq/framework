// The release headers of a response.
import { DEV_RELEASE, RELEASE_ID, SEMVER } from '@launchwrighthq/kernel';
import { withHeaders } from './context.mts';

/** The release id of the server, on every answer. */
export const RELEASE_HEADER = 'x-lw-release';

/** The client of a native or pinned app: `<surface>/<version>/<release>`, for example `ios/1.4.0/1842-a1b2c3d`. */
export const CLIENT_HEADER = 'x-lw-client';

/** The parts of a valid `x-lw-client` header. */
export interface ClientHeader {
  surface: string;
  version: string;
  release: string;
}

const SURFACE = /^[a-z][a-z0-9-]{0,31}$/;

/** The parts of an `x-lw-client` value, or undefined for an absent or malformed value. It never throws. */
export function parseClientHeader(value: string | null | undefined): ClientHeader | undefined {
  if (value === null || value === undefined || value.length > 128) return undefined;
  const parts = value.split('/');
  if (parts.length !== 3) return undefined;
  const [surface = '', version = '', release = ''] = parts;
  if (!SURFACE.test(surface) || !SEMVER.test(version)) return undefined;
  if (release !== DEV_RELEASE && !RELEASE_ID.test(release)) return undefined;
  return { surface, version, release };
}

/** The response with `x-lw-release`. A response with immutable headers, such as `Response.redirect`, becomes a copy. */
export function withRelease(res: Response, release: string): Response {
  try {
    res.headers.set(RELEASE_HEADER, release);
    return res;
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    return withHeaders(res, { [RELEASE_HEADER]: release });
  }
}
