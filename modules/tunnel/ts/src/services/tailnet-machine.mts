// The machine file `<machine folder>/tailnet.toml` of the dev tailnet, and the mode of a file
// that holds a key or a credential.
import { stat } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { parse } from 'smol-toml';
import { devTailnetRoot, type InstancePlace } from './instance.mts';
import { MACHINE_FILE, type MachineConfig, type MachineFacts, readMachineFile } from './machine-file.mts';
import type { Platform } from './platform.mts';
import type { TailnetHost } from './tailnet-host.mts';

/** The machine file as a command reads it. `source` is null when the file does not exist. */
export interface Machine {
  file: string;
  source: string | null;
  config: MachineConfig;
}

function facts(host: TailnetHost): MachineFacts {
  return { machineDir: host.machineDir, hostName: host.hostName, nodeBinary: host.nodeBinary, platform: host.platform };
}

/** The path of the machine file of `host`. */
export function machineFile(host: Pick<TailnetHost, 'platform' | 'machineDir'>): string {
  return (host.platform === 'win32' ? win32 : posix).join(host.machineDir, MACHINE_FILE);
}

/** The machine config of a machine with no machine file: the default of each key. */
export function defaultMachine(host: TailnetHost): MachineConfig {
  return readMachineFile(null, facts(host), parse);
}

/**
 * Reads the machine file of `host`. `read` gives the text of a file, or null without the file.
 * Throws `tunnel.tailnet.config` for an unknown key or a bad value.
 */
export async function readMachine(host: TailnetHost, read: (path: string) => Promise<string | null> = readTextOrNull): Promise<Machine> {
  const file = machineFile(host);
  const source = await read(file);
  return { file, source, config: readMachineFile(source, facts(host), parse) };
}

/** Where the instances of the machine live. `tailnetDir` is driver key `tunnel.drivers.tailscale.tailnetDir`. */
export function tailnetPlace(host: TailnetHost, machine: MachineConfig, tailnetDir: string | undefined): InstancePlace {
  return { platform: host.platform, root: tailnetDir ?? devTailnetRoot(host.env, host.home, host.platform), pipePrefix: machine.pipePrefix };
}

/**
 * A file that holds a key: absent, private, readable by another account with its mode such as
 * `0644`, or `unchecked` on Windows.
 */
export type SecretFile = { state: 'missing' } | { state: 'private' } | { state: 'wide'; mode: string } | { state: 'unchecked' };

/**
 * The state of a key file or a credential file. On Linux and macOS a mode with a group or other
 * bit is `wide`. Windows has no such mode and no ACL is read, so a file there is `unchecked`.
 */
export async function secretFile(file: string, platform: Platform): Promise<SecretFile> {
  let mode: number;
  try {
    mode = (await stat(file)).mode & 0o777;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing' };
    throw new LaunchwrightError('dev.tailnet.file', `Cannot read the mode of ${file}.`, { cause, context: { file } });
  }
  if (platform === 'win32') return { state: 'unchecked' };
  if ((mode & 0o077) === 0) return { state: 'private' };
  return { state: 'wide', mode: `0${mode.toString(8)}` };
}
