import { LaunchwrightError } from '@launchwrighthq/kernel';

/** An asset prefix: one or more folders, with a `/` at each end, such as `/assets/`. */
export const ASSET_PREFIX = /^\/(?:[^/*!\s]+\/)+$/;

/** The `assets.config` of a Worker script. A type alias, so it fits `ComputeBundle.assetsConfig`. */
export type WorkerAssetsConfig = { not_found_handling: 'none'; run_worker_first: string[] };

/**
 * The Workers static assets config. Every route runs the Worker, a path under `prefix`
 * never does, and a missing file answers 404 from the binding with no Worker request.
 */
export function workerAssetsConfig(prefix = '/assets/'): WorkerAssetsConfig {
  if (!ASSET_PREFIX.test(prefix)) {
    throw new LaunchwrightError('edge.assets.prefix', `The asset prefix "${prefix}" must start and end with / and name a folder, for example /assets/. Fix edge.assets.prefix.`, {
      context: { prefix },
    });
  }
  return { not_found_handling: 'none', run_worker_first: ['/*', `!${prefix}*`] };
}
