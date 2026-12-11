// Local access and LAN access of the dev tailnet: the sync of the hosts block and the service with
// the instances, behind one administrator step, and the DNS hook.
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { UsageError } from '@launchwrighthq/kernel/args';
import { type AdminChanges, adminSummary, runAdminStep, writeAdminScript } from './admin-step.mts';
import { checkHostsName, hostsPath } from './hosts-block.mts';
import { instanceRef } from './instance.mts';
import { daemonStatus, ensureDaemon } from './instance-daemon.mts';
import { listInstances } from './instances.mts';
import { checkLanAccess, dnsRecords, type NamedInstance, runDnsHook } from './lan-access.mts';
import {
  checkPortsFree,
  hasSystemd,
  localAccessProgram,
  type LocalAccessGoal,
  localAccessPaths,
  type LocalAccessSettings,
  type LocalInstance,
  localInstances,
  localUnsupported,
  planLocalAccess,
  programConfig,
  recordedInstances,
  serviceSettings,
} from './local-access.mts';
import { type MachineConfig, setLanAccess } from './machine-file.mts';
import type { Platform } from './platform.mts';
import { privateDir, writeAtomic } from './private-files.mts';
import { servicePaths } from './service-def.mts';
import { type Loaded, loadTailnet, type Tailnet } from './tailnet.mts';

/** Where a Linux distribution keeps `iptables`. */
const IPTABLES_PATHS = ['/usr/sbin/iptables', '/sbin/iptables', '/usr/bin/iptables'];

export interface SyncOptions {
  goal: LocalAccessGoal;
  /** The machine config to sync to, when a verb changes it. Default: the machine file. */
  machine?: MachineConfig;
  /** Instances whose DNS name the verb just read. A stopped daemon reports none. */
  known?: readonly LocalInstance[];
}

/** `changed`: one administrator step ran. `same`: nothing differs. `off`: local access is not installed, so a sync has nothing to do. */
export type SyncResult = 'changed' | 'same' | 'off';

/** Prints what the script changes, then runs it as the administrator. A script that fails or cannot run stays in its temp folder. */
async function adminStep(t: Tailnet, changes: AdminChanges): Promise<void> {
  for (const line of adminSummary(changes)) t.err(`administrator step: ${line}`);
  const dir = await mkdtemp(join(tmpdir(), 'lw-tailnet-'));
  const script = await writeAdminScript(dir, changes);
  await runAdminStep(script, { platform: t.host.platform, isTTY: t.host.isTTY, askpass: Boolean(t.host.env.SUDO_ASKPASS) }, (file, args) => t.admin(file, args, changes));
  await rm(dir, { recursive: true, force: true });
}

/** The instances of the machine with a DNS name: from each daemon that answers, from `known`, then from the record of the last sync. */
export async function namedInstances(t: Tailnet, l: Loaded, known: readonly LocalInstance[] = []): Promise<LocalInstance[]> {
  const recorded = recordedInstances(await t.readText(localAccessPaths(t.host.platform, t.host.machineDir).config));
  return localInstances(await listInstances(l.instances), [...known, ...recorded]);
}

/** The DNS name of the node of an instance whose daemon is stopped: the daemon starts for the question and stops again. */
async function askDnsName(l: Loaded, name: string): Promise<string | undefined> {
  const ref = instanceRef(l.instances, name);
  const daemon = await ensureDaemon(ref, l.instances.tools, { platform: l.instances.platform, goal: 'answers' });
  try {
    const dnsName = (await daemonStatus(l.instances.tools, ref.endpoint))?.dnsName;
    return dnsName === undefined || dnsName === '' ? undefined : checkHostsName(dnsName);
  } finally {
    await daemon.stop();
  }
}

/**
 * `namedInstances`, and each other instance of the machine after a question to its daemon. So a
 * sync never drops the hosts line of an instance that has no record yet. A node with no login gets no name.
 */
export async function resolvedInstances(t: Tailnet, l: Loaded, known: readonly LocalInstance[] = []): Promise<LocalInstance[]> {
  const out = await namedInstances(t, l, known);
  for (const state of await listInstances(l.instances)) {
    if (out.some((i) => i.name === state.name)) continue;
    const dnsName = await askDnsName(l, state.name);
    if (dnsName !== undefined) out.push({ name: state.name, dnsName, endpoint: state.endpoint });
  }
  return out;
}

/**
 * The absolute path of `binary` on the `PATH` of `env`, or `binary` when no folder holds it. The
 * service of local access runs with the short `PATH` of its service manager, which lacks a
 * folder such as the Homebrew one.
 */
export function absoluteBinary(binary: string, platform: Platform, env: Record<string, string | undefined>, exists: (path: string) => boolean): string {
  const path = platform === 'win32' ? win32 : posix;
  if (path.isAbsolute(binary)) return binary;
  const names = platform === 'win32' && path.extname(binary) === '' ? [`${binary}.exe`, binary] : [binary];
  const folders = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : ':').filter((dir) => dir !== '');
  for (const dir of folders) for (const name of names) if (exists(path.join(dir, name))) return path.join(dir, name);
  return binary;
}

/**
 * Makes the hosts block and the service match the instances and the machine config. A difference
 * runs one administrator step, and no difference asks for nothing. Throws the errors of the
 * administrator step, `tunnel.tailnet.local.held` and `tunnel.tailnet.local.unsupported`.
 */
export async function syncAccess(t: Tailnet, l: Loaded, o: SyncOptions): Promise<SyncResult> {
  const { platform, machineDir } = t.host;
  const machine = o.machine ?? l.machine.config;
  const paths = localAccessPaths(platform, machineDir);
  const installed: Record<string, string | null> = {};
  for (const path of servicePaths(platform, machineDir)) installed[path] = await t.readText(path);
  const present = Object.values(installed).some((text) => text !== null);
  if (o.goal === 'sync' && !present) return 'off';
  const instances = await resolvedInstances(t, l, o.known);
  const settings: LocalAccessSettings = { platform, user: t.host.user, machineDir, ports: l.settings.httpsPorts, iptables: platform === 'linux' ? IPTABLES_PATHS.find(t.exists) : undefined, env: t.host.env };
  if (platform === 'linux' && o.goal !== 'off' && machine.lan.address !== undefined && machine.lan.firewall === 'auto' && settings.iptables === undefined) {
    t.err(`${t.command}: lan.firewall is "auto", but no iptables is at ${IPTABLES_PATHS.join(', ')}, so LAN access gets no firewall rule. Install iptables, or set lan.firewall to "none".`);
  }
  if (o.goal === 'on' && !present) {
    const service = serviceSettings(machine, settings);
    if (platform === 'linux' && !hasSystemd(t.exists)) throw localUnsupported(service);
    await checkPortsFree(service, t.probe);
  }
  const changes = planLocalAccess({ goal: o.goal, settings, machine, instances, hosts: await t.readText(hostsPath(platform, t.host.env)), installed });
  const config = programConfig(absoluteBinary(l.settings.binary, platform, t.host.env, t.exists), paths, machine, instances);
  if (o.goal === 'on') {
    // The service starts in the administrator step, so its program and config are in place first.
    await privateDir(machineDir);
    await copyFile(localAccessProgram(), paths.program);
    await writeFile(paths.config, config, { mode: 0o600 });
  }
  if (changes !== undefined) await adminStep(t, changes);
  if (o.goal === 'sync') await writeAtomic(paths.config, config, 0o600);
  if (o.goal === 'off') {
    for (const path of [paths.program, paths.config, paths.log]) await rm(path, { force: true });
    await rm(paths.certDir, { recursive: true, force: true });
  }
  return changes === undefined ? 'same' : 'changed';
}

/**
 * With LAN access on: runs `<hook> add <dns name> <address>` for each instance when the machine
 * file names a DNS hook, then prints one `<dns name> A <address>` line per instance. A hook that
 * fails prints its output and the record, and the verb goes on.
 */
export async function lanRecords(t: Tailnet, machine: MachineConfig, instances: readonly NamedInstance[]): Promise<void> {
  const address = machine.lan.address;
  if (address === undefined) return;
  if (machine.lan.dnsHook !== undefined) {
    for (const instance of instances) {
      const result = await runDnsHook(machine.lan.dnsHook, { verb: 'add', dnsName: instance.dnsName, address }, t.run);
      for (const line of result.lines) t.err(line);
    }
  }
  for (const line of dnsRecords(instances, address)) t.out(line);
}

function stateOf(t: Tailnet, verb: string, state: string | undefined): 'on' | 'off' {
  if (state === 'on' || state === 'off') return state;
  throw new UsageError(`usage: ${t.command} ${verb} on|off`);
}

/** `local on|off`: installs or removes local access. */
export async function localVerb(t: Tailnet, state: string | undefined): Promise<number> {
  const goal = stateOf(t, 'local', state);
  const l = await loadTailnet(t);
  const result = await syncAccess(t, l, { goal });
  const address = l.machine.config.local.address;
  t.out(goal === 'on' ? `local access is on at ${address}${result === 'same' ? ' (nothing to change)' : ''}` : `local access is off${result === 'same' ? ' (nothing to change)' : ''}`);
  return 0;
}

/**
 * `lan on <address> <allow...>` and `lan off`. The machine file changes only after the
 * administrator step passes, so a failed step leaves it as it was.
 */
export async function lanVerb(t: Tailnet, state: string | undefined, values: readonly string[]): Promise<number> {
  const goal = stateOf(t, 'lan', state);
  const lan = goal === 'on' ? checkLanAccess(values[0] ?? '', values.slice(1)) : { address: undefined, allow: [] };
  const l = await loadTailnet(t);
  const machine: MachineConfig = { ...l.machine.config, lan: { ...l.machine.config.lan, address: lan.address, allow: [...lan.allow] } };
  const result = await syncAccess(t, l, { goal: 'sync', machine });
  if (goal === 'on' || l.machine.source !== null) await writeAtomic(l.machine.file, setLanAccess(l.machine.source ?? '', lan), 0o600);
  if (goal === 'off') {
    t.out('LAN access is off');
    return 0;
  }
  t.out(`LAN access is on at ${lan.address} for ${lan.allow.join(', ')}`);
  if (result === 'off') t.err(`local access is off, so nothing listens on that address: run "${t.command} local on"`);
  await lanRecords(t, machine, await namedInstances(t, l));
  return 0;
}
