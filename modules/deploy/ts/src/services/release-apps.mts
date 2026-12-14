// The apps that the release targets of an environment deploy, read from the targets file.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { targetsPath } from './deploy-folder.mts';
import { loadTargets } from './targets.mts';

export interface ReleaseApps {
  /** `project` of the targets file: the image name prefix. */
  project: string;
  /** The apps of each target, by target name: its `apps`, else its `app`. */
  byTarget: Record<string, string[]>;
  /** The extra images of each target, by target name: its `images`. Absent: none. */
  images?: Record<string, string[]>;
}

/** Every extra image of `apps.images` once, in target order. */
export function allExtraImages(apps: ReleaseApps): string[] {
  return [...new Set(Object.values(apps.images ?? {}).flat())];
}

/** Every app of `byTarget` once, in target order. */
export function allApps(apps: ReleaseApps): string[] {
  return [...new Set(Object.values(apps.byTarget).flat())];
}

/** The built-in target drivers with no compose stack. Such a target releases no app, so it asks for no image. */
const STACKLESS_DRIVERS: ReadonlySet<string> = new Set(['ssh-nodes']);

/**
 * The apps of `targets` in the targets file `file` under `root`. A target with no compose stack,
 * such as `ssh-nodes`, has no entry: its default `app` names no image. Throws
 * `deploy.environments.target`.
 */
export async function readReleaseApps(root: string, file: string, targets: readonly string[]): Promise<ReleaseApps> {
  const parsed = await loadTargets(targetsPath(root, file));
  const byTarget: Record<string, string[]> = {};
  const images: Record<string, string[]> = {};
  for (const name of targets) {
    const entry = Object.hasOwn(parsed.targets, name) ? parsed.targets[name] : undefined;
    if (entry === undefined) {
      throw new LaunchwrightError('deploy.environments.target', `the environment names target ${name}, which ${file} lacks (targets: ${Object.keys(parsed.targets).join(', ') || 'none'})`, { context: { target: name } });
    }
    if (STACKLESS_DRIVERS.has(entry.driver)) continue;
    byTarget[name] = entry.apps ?? [entry.app];
    images[name] = entry.images ?? [];
  }
  return { project: parsed.project, byTarget, images };
}
