import { EventEmitter } from 'node:events';
import { homedir } from 'node:os';
import { platformOf } from '@launchwrighthq/tunnel';
import type { GpuProbe, HostFacts, LockProcess } from '../../src/index.mts';

/** The mode bits that `stat` gives for an owner-only file and folder. NTFS keeps no such bits, so Node gives 0o666 for both on Windows. */
export const PRIVATE_FILE_MODE = process.platform === 'win32' ? 0o666 : 0o600;
export const PRIVATE_DIR_MODE = process.platform === 'win32' ? 0o666 : 0o700;

/** The machine facts that a test gives the tool drivers of `tunnelManager`: this platform, and an env with no tailnet key. */
export const TUNNEL_MACHINE = { host: { platform: platformOf(process.platform), env: {}, home: homedir() } };

/** The host name of the test machine: its fleet environment is `dev-test-box`. */
export const TEST_HOST = 'Test.Box';

/** A machine without `nvidia-smi`. */
export const NO_GPU: GpuProbe = {
  hostname: () => TEST_HOST,
  nvidiaSmi: async () => {
    throw new Error('spawn nvidia-smi ENOENT');
  },
  dockerRuntimes: async () => ['runc'],
};

/** A machine with two 24 GB GPUs and Docker with the NVIDIA runtime. */
export const TWO_GPUS: GpuProbe = {
  hostname: () => TEST_HOST,
  nvidiaSmi: async () => 'NVIDIA A10, 24564\nNVIDIA A10, 24564\n',
  dockerRuntimes: async () => ['io.containerd.runc.v2', 'nvidia', 'runc'],
};

export const LINUX: HostFacts = { platform: 'linux', osRelease: '6.1.0-10-generic', procVersion: 'Linux version 6.1.0-10-generic', mounts: '' };
/** Native Windows: no `/proc`, and a run gets request files in place of signals. */
export const WIN32: HostFacts = { platform: 'win32', osRelease: '10.0.26100', procVersion: '', mounts: '' };
export const WSL2: HostFacts = {
  platform: 'linux',
  osRelease: '6.6.0-microsoft-standard-WSL2',
  procVersion: 'Linux version 6.6.0-microsoft-standard-WSL2',
  mounts: ['/dev/sdc / ext4 rw,relatime 0 0', 'C:\\134 /mnt/c 9p rw,noatime,aname=drvfs 0 0', 'D:\\134 /mnt/my\\040drive 9p rw 0 0', '/dev/sdd /mnt/c/linux ext4 rw 0 0'].join('\n'),
};

export class FakeLock extends EventEmitter implements LockProcess {
  killed: NodeJS.Signals[] = [];
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed.push(signal);
    return true;
  }
}

export function fakeSpawner() {
  const spawned: Array<{ cmd: string; args: string[]; child: FakeLock }> = [];
  return {
    spawned,
    spawn: (cmd: string, args: string[]) => {
      const child = new FakeLock();
      spawned.push({ cmd, args, child });
      return child;
    },
  };
}
