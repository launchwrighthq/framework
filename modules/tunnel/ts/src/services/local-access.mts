import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import type { AdminChanges } from './admin-step.mts';
import { checkHostsName, hostsBlock, hostsPath, renderHostsBlock } from './hosts-block.mts';
import type { NamedInstance } from './lan-access.mts';
import { checkConfig, type ProgramConfig } from './local-access-program.mjs';
import type { MachineConfig } from './machine-file.mts';
import type { Platform } from './platform.mts';
import { portListens } from './serve-handler.mts';
import { programCommand, SERVICE_PLACES, serviceListeners, serviceParts, servicePaths, serviceRemoval, type ServiceSettings } from './service-def.mts';

/**
 * The program file that ships with this package. `local on` copies it into the machine folder.
 * The file sits beside this module. A bundle of the CLI keeps a copy one folder above its chunks.
 */
export function localAccessProgram(base: string = import.meta.url): URL {
  const beside = new URL('./local-access-program.mjs', base);
  return existsSync(beside) ? beside : new URL('../local-access-program.mjs', base);
}

/** The files of local access in the machine folder. The developer account owns each one. */
export interface LocalAccessPaths {
  /** The copy of the program. */
  program: string;
  /** The JSON config of the program. It holds the instances, so it is also their record. */
  config: string;
  certDir: string;
  log: string;
}

export function localAccessPaths(platform: Platform, machineDir: string): LocalAccessPaths {
  const path = platform === 'win32' ? win32 : posix;
  return {
    program: path.join(machineDir, 'local-access.mjs'),
    config: path.join(machineDir, 'local-access.json'),
    certDir: path.join(machineDir, 'local-access-certs'),
    log: path.join(machineDir, 'local-access.log'),
  };
}

/** One instance that local access answers for: its DNS name and the endpoint of its tailscaled. */
export interface LocalInstance extends NamedInstance {
  endpoint: string;
}

/** The instances of a program config text. An absent file (null) holds none. */
export function recordedInstances(configText: string | null): LocalInstance[] {
  if (configText === null) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(configText);
  } catch (err) {
    throw new LaunchwrightError('tunnel.tailnet.local.config', 'The config file of local access is not JSON. Delete it, then run "lw dev tailnet local on".', { cause: err });
  }
  return checkProgramConfig(raw).instances.map((i) => ({ name: i.name, dnsName: i.dnsName, endpoint: i.endpoint ?? '' }));
}

function checkProgramConfig(raw: unknown): ProgramConfig {
  try {
    return checkConfig(raw);
  } catch (err) {
    throw new LaunchwrightError('tunnel.tailnet.local.config', 'The config file of local access lacks a key. Delete it, then run "lw dev tailnet local on".', { cause: err });
  }
}

/**
 * The instances of the machine with a DNS name. A stopped daemon reports no name, so the name
 * comes from the record of the last sync. An instance with no name in both gets no line.
 */
export function localInstances(states: ReadonlyArray<{ name: string; dnsName: string | undefined; endpoint: string }>, recorded: readonly LocalInstance[]): LocalInstance[] {
  return states.flatMap((state) => {
    const dnsName = state.dnsName ?? recorded.find((r) => r.name === state.name)?.dnsName;
    return dnsName === undefined ? [] : [{ name: state.name, dnsName: checkHostsName(dnsName), endpoint: state.endpoint }];
  });
}

/** The text of the program config file. `tailscale` is the CLI binary of the project config. */
export function programConfig(tailscale: string, paths: LocalAccessPaths, machine: MachineConfig, instances: readonly LocalInstance[]): string {
  const lan = machine.lan.address === undefined ? {} : { lan: { address: machine.lan.address, allow: machine.lan.allow } };
  const config: ProgramConfig = {
    tailscale,
    certDir: paths.certDir,
    certMaxAgeHours: machine.local.certMaxAgeHours,
    instances: instances.map((i) => ({ name: i.name, dnsName: checkHostsName(i.dnsName), endpoint: i.endpoint })),
    ...lan,
  };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** The facts of the machine that the service needs beside `tailnet.toml`. The command layer reads each one. */
export interface LocalAccessSettings {
  platform: Platform;
  /** The account of the developer. */
  user: string;
  machineDir: string;
  /** The HTTPS ports of the tunnels. */
  ports: readonly number[];
  /** The absolute path of `iptables` on Linux, or undefined when the machine has none. */
  iptables: string | undefined;
  /** The env that holds `SystemRoot` on Windows. */
  env?: Record<string, string | undefined>;
}

/** The settings of the service definition from the machine config and the machine facts. */
export function serviceSettings(machine: MachineConfig, on: LocalAccessSettings): ServiceSettings {
  const paths = localAccessPaths(on.platform, on.machineDir);
  return {
    platform: on.platform,
    user: on.user,
    node: machine.local.node,
    program: paths.program,
    configFile: paths.config,
    logFile: paths.log,
    address: machine.local.address,
    ports: on.ports,
    lan: { address: machine.lan.address, allow: machine.lan.allow, firewall: machine.lan.firewall },
    iptables: on.iptables,
    machineDir: on.machineDir,
  };
}

/** `on` installs, `off` removes, and `sync` updates local access only where it is installed. */
export type LocalAccessGoal = 'on' | 'off' | 'sync';

export interface LocalAccessInput {
  goal: LocalAccessGoal;
  settings: LocalAccessSettings;
  machine: MachineConfig;
  instances: readonly NamedInstance[];
  /** The text of the hosts file at `hostsPath`, or null when it does not exist. */
  hosts: string | null;
  /** The text of each file of `servicePaths`, by path. Null or no entry means that the file does not exist. */
  installed: Readonly<Record<string, string | null>>;
}

/** A file text without the parts that a writer of another platform changes: the mark, the line ends, the last blank. */
const plain = (text: string | null | undefined): string | undefined => (text === null || text === undefined ? undefined : text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trimEnd());

/**
 * What one administrator step must change so that the hosts block and the service match the
 * instances and the machine config. Undefined means that both match, and nothing asks for the
 * administrator.
 */
export function planLocalAccess(input: LocalAccessInput): AdminChanges | undefined {
  const { settings, machine } = input;
  const service = serviceSettings(machine, settings);
  const present = servicePaths(settings.platform, settings.machineDir).some((path) => (input.installed[path] ?? null) !== null);
  const on = input.goal === 'on' || (input.goal === 'sync' && present);
  const block = on ? renderHostsBlock(machine.local.address, input.instances.map((i) => i.dnsName)) : undefined;
  const hosts = plain(hostsBlock(input.hosts ?? '')) === block ? undefined : { path: hostsPath(settings.platform, settings.env), block };
  const parts = (on ? serviceParts(service) : serviceRemoval(service)).filter((part) => plain(input.installed[part.path]) !== plain(part.text));
  return hosts === undefined && parts.length === 0 ? undefined : { platform: settings.platform, hosts, parts };
}

/** A program that holds an address and a port. `pid` is undefined when the platform does not give it. */
export interface PortHolder {
  address: string;
  port: number;
  pid: number | undefined;
}

/** Says if a program listens on an address and a port, with its pid when the platform gives it. */
export type PortProbe = (address: string, port: number) => Promise<{ held: boolean; pid?: number | undefined }>;

/** The first address and port of the service that a program already holds, or undefined when each is free. */
export async function heldPort(listeners: ReadonlyArray<{ address: string; port: number }>, probe: PortProbe): Promise<PortHolder | undefined> {
  for (const { address, port } of listeners) {
    const found = await probe(address, port);
    if (found.held) return { address, port, pid: found.pid };
  }
  return undefined;
}

/**
 * Throws `tunnel.tailnet.local.held` when a program holds an address and a port of the service.
 * Call it before the first install only: after that, the service itself holds them.
 */
export async function checkPortsFree(service: ServiceSettings, probe: PortProbe): Promise<void> {
  const holder = await heldPort(serviceListeners(service), probe);
  if (holder === undefined) return;
  const who = holder.pid === undefined ? 'A program' : `The program with pid ${holder.pid}`;
  throw new LaunchwrightError('tunnel.tailnet.local.held', `${who} holds ${holder.address} port ${holder.port}, so local access cannot listen there. Stop that program, or change local.address.`, {
    context: { address: holder.address, port: holder.port, ...(holder.pid === undefined ? {} : { pid: holder.pid }) },
  });
}

/** The command that lists the listener of a TCP port with its pid, per platform. */
export function holderLookup(platform: Platform, port: number): { file: string; args: string[] } {
  if (platform === 'linux') return { file: 'ss', args: ['-H', '-ltnp', `sport = :${port}`] };
  if (platform === 'darwin') return { file: 'lsof', args: ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpn'] };
  return { file: 'netstat', args: ['-ano', '-p', 'TCP'] };
}

/** The pid of the listener on `address` and `port` in the output of `holderLookup`, or undefined when the output names none. */
export function holderPid(platform: Platform, out: string, address: string, port: number): number | undefined {
  const local = [`${address}:${port}`, `0.0.0.0:${port}`, `*:${port}`];
  const pid = (text: string | undefined): number | undefined => (text === undefined ? undefined : Number(text));
  if (platform === 'darwin') {
    // lsof prints one `p<pid>` line, then one `n<address>:<port>` line per socket of that process.
    let current: string | undefined;
    for (const line of out.split('\n')) {
      if (line.startsWith('p')) current = line.slice(1);
      else if (line.startsWith('n') && local.includes(line.slice(1))) return pid(current);
    }
    return undefined;
  }
  for (const line of out.split('\n')) {
    const words = line.trim().split(/\s+/);
    if (!words.some((word) => local.includes(word))) continue;
    if (platform === 'linux') return pid(/pid=(\d+)/.exec(line)?.[1]);
    if (words.includes('LISTENING')) return pid(words.at(-1));
  }
  return undefined;
}

/** The probe of this machine: a connect says if a program listens, and `pidOf` gives the pid when it can. */
export function connectProbe(pidOf: (address: string, port: number) => Promise<number | undefined> = async () => undefined): PortProbe {
  return async (address, port) => ((await portListens({ host: address, port })) ? { held: true, pid: await pidOf(address, port) } : { held: false });
}

/** True on a machine that systemd runs. `exists` says if a path exists. */
export function hasSystemd(exists: (path: string) => boolean): boolean {
  return exists(SERVICE_PLACES.systemdMarker);
}

/** The error of `local on` on a Linux machine without systemd. The message holds the command that starts the program by hand. */
export function localUnsupported(service: ServiceSettings): LaunchwrightError {
  const command = programCommand(service).map(shq).join(' ');
  return new LaunchwrightError(
    'tunnel.tailnet.local.unsupported',
    `This Linux machine has no systemd, so lw cannot install the local access service. Start the program by hand, as root for a port below 1024: ${command}`,
    { context: { command } },
  );
}
