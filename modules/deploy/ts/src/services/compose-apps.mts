import { appRelease, type ContainerStatus, type Release } from '../drivers/target/contract.mts';

/** The part of a compose service that says which image and env file it runs. */
interface AppBound {
  app?: string | undefined;
  process?: string | undefined;
}

/** The settings a helper below reads. */
interface AppSettings {
  primaryApp?: string | undefined;
  services: Record<string, AppBound>;
}

/** The image a service runs: the image of its app, or the release image for a service with no app. */
export function serviceRelease(svc: AppBound, release: Release): Pick<Release, 'image' | 'digest'> {
  return svc.app === undefined ? release : appRelease(release, svc.app);
}

/**
 * The env file of a service in the release folder: `.env.<app>.<process>` for a process of an app,
 * `.env.<app>` for another service of an app, else `.env`.
 */
export function envFileOf(svc: AppBound): string {
  if (svc.app === undefined) return '.env';
  return svc.process === undefined ? `.env.${svc.app}` : `.env.${svc.app}.${svc.process}`;
}

/** The env file of extra service `name` in the release folder, beside `.env`. */
export function extraEnvFile(name: string): string {
  return `.env.extra.${name}`;
}

/**
 * The env files of the app services with their values, by file name: the env slice of each process,
 * else the values of the app. Throws `deploy.release.apps` for an app without an image.
 */
export function serviceEnvFiles(s: Pick<AppSettings, 'services'>, release: Release): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const svc of Object.values(s.services)) {
    if (svc.app === undefined) continue;
    const part = appRelease(release, svc.app);
    const env = svc.process === undefined ? part.env : (part.processEnv?.[svc.process] ?? part.env);
    out.set(envFileOf(svc), env ?? {});
  }
  return out;
}

/** The settings that name the extra services with their own env file. */
interface ExtraSettings {
  extraEnv?: Record<string, Record<string, string>> | undefined;
}

/**
 * Every env file a release writes with its values, by file name: `.env` for the primary values,
 * each app and process file, and each `.env.extra.<extra>`. It is the content each service
 * receives, the input of the release env digest.
 */
export function envFileMap(s: Pick<AppSettings, 'services'> & ExtraSettings, release: Release): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>([['.env', release.env ?? {}]]);
  for (const [file, env] of serviceEnvFiles(s, release)) out.set(file, env);
  for (const name of Object.keys(s.extraEnv ?? {})) out.set(extraEnvFile(name), release.extraEnv?.[name] ?? {});
  return out;
}

/** True when a service counts for the node digest: a service of no app or of the primary app. */
export function countsForDigest(s: AppSettings, svc: AppBound): boolean {
  return svc.app === undefined || svc.app === s.primaryApp;
}

/** The apps that the services name, sorted. */
export function serviceApps(s: AppSettings): string[] {
  return [...new Set(Object.values(s.services).flatMap((svc) => (svc.app === undefined ? [] : [svc.app])))].sort();
}

/** Throws `deploy.release.apps` when a service names an app that the release has no image for. */
export function checkServiceApps(s: AppSettings, release: Release): void {
  for (const app of serviceApps(s)) appRelease(release, app);
}

/**
 * The digest the running containers of each app run, by app. An app gets null when its containers
 * differ or none runs.
 */
export function appDigests(s: AppSettings, containers: ContainerStatus[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const app of serviceApps(s)) {
    const mine = containers.filter((c) => s.services[c.service]?.app === app && c.state === 'running');
    const digests = new Set(mine.map((c) => c.digest));
    out[app] = mine.length > 0 && digests.size === 1 ? ([...digests][0] ?? null) : null;
  }
  return out;
}
