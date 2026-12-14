import { LaunchwrightError } from '@launchwrighthq/kernel';

/** An image reference a build pushed (`repo:tag`) and the digest it reported. */
export interface ImageRef {
  image: string;
  digest: string;
}

/** The images of one release: the release id, the primary image and, for a target with apps, one image per app. */
export interface ReleaseImages extends ImageRef {
  id: string;
  /** The app of `image` for a target with apps. */
  primary?: string;
  apps?: Record<string, ImageRef>;
}

/** The release id of a build: the tag of the image, or `d-` and the first 12 hex of the digest. */
export function releaseIdOf(input: ImageRef & { id?: string | undefined }): string {
  if (input.id) return input.id;
  const noDigest = input.image.split('@')[0] as string;
  const slash = noDigest.lastIndexOf('/');
  const colon = noDigest.lastIndexOf(':');
  if (colon > slash) return noDigest.slice(colon + 1);
  return `d-${input.digest.replace(/^sha256:/, '').slice(0, 12)}`;
}

function invalid(target: string, message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('deploy.release.apps', `target ${target}: ${message}`, { context: { target, ...context } });
}

/** One image per app of `names`: `apps` as given, or `image` for a target with one app. */
function imagesOf(target: string, names: string[], input: { image?: string | undefined; digest?: string | undefined; apps?: Record<string, ImageRef> | undefined }): Record<string, ImageRef> {
  if (input.apps) return input.apps;
  if (names.length === 1 && input.image && input.digest) return { [names[0] as string]: { image: input.image, digest: input.digest } };
  throw invalid(target, `it deploys apps ${names.join(', ')}: pass one image per app (--app-image <app>=<repo:tag>@<digest>)`, { apps: names });
}

/**
 * The images of a release for one target. A target without `apps` takes `image` and
 * `digest`, or the one app image of its `app`. A target with `apps` takes one image per app it names, no other app, and one release id:
 * the `id` given, or the tag that every app image shares. Its `images` are extra images, which add no env and no release id. The primary image is the image of the
 * target's `app` when it deploys that app, else of its first app.
 */
export function releaseImages(
  target: string,
  entry: { app: string; apps?: string[] | undefined; images?: string[] | undefined },
  input: { id?: string | undefined; image?: string | undefined; digest?: string | undefined; apps?: Record<string, ImageRef> | undefined },
): ReleaseImages {
  if (!entry.apps) {
    const own = input.apps?.[entry.app];
    if (input.apps && Object.keys(input.apps).length === 1 && own) return { id: releaseIdOf({ ...own, id: input.id }), image: own.image, digest: own.digest };
    if (input.apps) throw invalid(target, `the release names apps ${Object.keys(input.apps).join(', ')}, and the target runs one image, of app ${entry.app}`);
    if (!input.image || !input.digest) throw new LaunchwrightError('deploy.release.invalid', `target ${target}: a release needs an image and a digest`, { context: { target } });
    return { id: releaseIdOf({ image: input.image, digest: input.digest, id: input.id }), image: input.image, digest: input.digest };
  }
  const names = entry.apps;
  const all = [...names, ...(entry.images ?? [])];
  const apps = imagesOf(target, names, input);
  const missing = all.filter((n) => !Object.hasOwn(apps, n));
  const extra = Object.keys(apps).filter((n) => !all.includes(n));
  if (missing.length > 0) throw invalid(target, `no image for app ${missing.join(', ')}`, { missing });
  if (extra.length > 0) throw invalid(target, `app ${extra.join(', ')} is not an app or an extra image of the target (apps: ${all.join(', ')})`, { extra });
  const ids = [...new Set(names.map((n) => releaseIdOf(apps[n] as ImageRef)))];
  if (!input.id && ids.length > 1) {
    throw new LaunchwrightError('deploy.release.id', `target ${target}: the app images name releases ${ids.join(', ')}; one release has one id`, { context: { target, ids } });
  }
  const primary = names.includes(entry.app) ? entry.app : (names[0] as string);
  const main = apps[primary] as ImageRef;
  return { id: input.id ?? (ids[0] as string), image: main.image, digest: main.digest, primary, apps: Object.fromEntries(all.map((n) => [n, apps[n] as ImageRef])) };
}
