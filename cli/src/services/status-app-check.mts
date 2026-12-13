// The `status app` check of `lw doctor`: an app other than the status app that loads
// `opsStatusProvider` still works, and the check names the separate status app.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { configApps } from '../config-apps.mts';
import { appDir } from '../commands/check.mts';
import type { Check } from '../commands/doctor.mts';
import { isDir, isFile, walkFiles } from '../files.mts';
import { PROJECT_MARKER } from '../project.mts';

/** The app name of the status app that `lw add app status --template status` writes. */
const STATUS_APP = 'status';
const SOURCE = /\.(m?ts|tsx)$/;
const LOADS = /\bopsStatusProvider\b/;

/** The source files under `<app folder>/src` that name `opsStatusProvider`, relative to `root`. */
async function filesLoading(root: string, dir: string): Promise<string[]> {
  const src = join(root, dir, 'src');
  if (!(await isDir(src))) return [];
  const out: string[] = [];
  for (const file of (await walkFiles(src)).filter((f) => SOURCE.test(f))) {
    if (LOADS.test(await readFile(join(src, file), 'utf8'))) out.push(`${dir}/src/${file}`);
  }
  return out;
}

/**
 * `warn` when a node app other than `status` loads `opsStatusProvider`: that wiring keeps working,
 * and the separate status app keeps the alerts alive when that app stops. `ok` otherwise.
 */
export async function statusAppCheck(root: string): Promise<Check> {
  const configFile = join(root, PROJECT_MARKER);
  if (!(await isFile(configFile))) return { name: 'status app', status: 'skip', detail: `no ${PROJECT_MARKER}` };
  const apps = Object.entries(configApps(await readFile(configFile, 'utf8'))).filter(([name, a]) => name !== STATUS_APP && a.runtime === 'node');
  const found: string[] = [];
  for (const [name, a] of apps) found.push(...(await filesLoading(root, appDir(name, a.path))));
  if (found.length === 0) return { name: 'status app', status: 'ok', detail: 'no app other than the status app loads opsStatusProvider' };
  return {
    name: 'status app',
    status: 'warn',
    detail: `${found.join(', ')} loads opsStatusProvider; it keeps working, and the status app runs it apart so a crash of that app does not stop the alerts: lw add app status --template status`,
  };
}
