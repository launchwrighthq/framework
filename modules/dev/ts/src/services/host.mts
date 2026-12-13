// Facts about the machine that `lw dev` runs on: WSL, and a checkout on a Windows drive.
import { readFileSync } from 'node:fs';
import { platform, release } from 'node:os';
import { posix } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type Platform, platformOf } from '@launchwrighthq/tunnel';

/** What `lw dev` reads about the machine. Tests give their own. */
export interface HostFacts {
  platform: NodeJS.Platform;
  /** `os.release()`. A WSL kernel holds `microsoft`. */
  osRelease: string;
  /** The text of `/proc/version`, or empty. */
  procVersion: string;
  /** The text of `/proc/mounts`, or empty. */
  mounts: string;
}

/** The text of a file under `/proc`, or empty when the machine has no such file. */
function procText(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'EACCES') return '';
    throw new LaunchwrightError('dev.host.read', `Cannot read ${path}.`, { cause });
  }
}

/** The facts of this machine. */
export function readHostFacts(): HostFacts {
  const os = platform();
  return {
    platform: os,
    osRelease: release(),
    procVersion: os === 'linux' ? procText('/proc/version') : '',
    mounts: os === 'linux' ? procText('/proc/mounts') : '',
  };
}

/**
 * The platform name that picks the process behavior of `lw dev`: the shell, the stop, the alive
 * check, the identity query and the request to a run. Without `host` it reads this machine.
 */
export function hostPlatform(host?: Pick<HostFacts, 'platform'>): Platform {
  return platformOf(host?.platform ?? platform());
}

/** True on Linux under WSL 1 or WSL 2. */
export function isWsl(host: HostFacts): boolean {
  return host.platform === 'linux' && /microsoft|wsl/i.test(`${host.osRelease} ${host.procVersion}`);
}

/** `/proc/mounts` writes a space as `\040`. */
function unescapeMount(path: string): string {
  return path.replace(/\\([0-7]{3})/g, (_m, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)));
}

/** The file system types of a Windows drive in WSL: `9p` (WSL 2) and `drvfs` (WSL 1). */
const WINDOWS_FS = new Set(['9p', 'drvfs']);

/**
 * The mount point of the Windows drive that holds `root`, or undefined. The longest mount point
 * that holds `root` decides, so a Linux mount inside `/mnt/c` is not a Windows drive. Both are
 * Linux paths, so `/` separates their parts on every host.
 */
export function windowsMount(root: string, mounts: string): string | undefined {
  let best: { point: string; type: string } | undefined;
  for (const line of mounts.split('\n')) {
    const [, point, type] = line.split(' ');
    if (!point || !type) continue;
    const mount = unescapeMount(point);
    const inside = mount === '/' || root === mount || root.startsWith(mount.endsWith(posix.sep) ? mount : `${mount}${posix.sep}`);
    if (inside && (!best || mount.length > best.point.length)) best = { point: mount, type };
  }
  return best && WINDOWS_FS.has(best.type) ? best.point : undefined;
}

/**
 * The env that turns file watchers to polling: chokidar (Vite, tsx), webpack watchpack and `tsc
 * --watch`. `LW_WATCH_POLLING` is for a project watcher that reads none of these.
 */
export const POLLING_ENV: Readonly<Record<string, string>> = {
  CHOKIDAR_USEPOLLING: '1',
  CHOKIDAR_INTERVAL: '1000',
  WATCHPACK_POLLING: 'true',
  TSC_WATCHFILE: 'PriorityPollingInterval',
  TSC_WATCHDIRECTORY: 'DynamicPriorityPolling',
  LW_WATCH_POLLING: '1',
};

export type PollingMode = 'auto' | 'on' | 'off';

/**
 * Whether the surfaces of `root` poll for file changes. `auto` polls only under WSL with the
 * checkout on a Windows drive, where inotify gets no events. `reason` is the warning line.
 */
export function watchPolling(mode: PollingMode, root: string, host: HostFacts): { polling: boolean; reason?: string } {
  if (mode === 'off') return { polling: false };
  if (mode === 'on') return { polling: true };
  if (!isWsl(host)) return { polling: false };
  const mount = windowsMount(root, host.mounts);
  if (mount === undefined) return { polling: false };
  return {
    polling: true,
    reason: `the checkout is on the Windows drive ${mount} under WSL, where file watchers get no events. Watchers poll, which is slower and uses more CPU. Move the checkout into the Linux file system (for example ~/src) to stop polling.`,
  };
}
