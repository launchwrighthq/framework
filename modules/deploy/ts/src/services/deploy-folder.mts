import { dirname, isAbsolute, join } from 'node:path';

/** The default of `deploy.file`, relative to the project root. */
export const TARGETS_FILE = 'deploy/targets.toml';

/** The targets file: `file` itself when it is absolute, else `file` under `root`. */
export function targetsPath(root: string, file: string = TARGETS_FILE): string {
  return isAbsolute(file) ? file : join(root, file);
}

/** The folder of the targets file. The release log and `cloudflare-ips.json` sit in it. */
export function deployFolder(root: string, file: string = TARGETS_FILE): string {
  return dirname(targetsPath(root, file));
}
