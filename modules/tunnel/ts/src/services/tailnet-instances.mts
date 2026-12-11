// The instance verbs of the dev tailnet: add, remove and status.
import { stat } from 'node:fs/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { checkHostsName } from './hosts-block.mts';
import { instanceRef } from './instance.mts';
import { type InstanceState, instanceState, joinInstance, type JoinOptions, listInstances, removeInstance, renderNodeName } from './instances.mts';
import { dnsRecords, runDnsHook } from './lan-access.mts';
import type { LocalInstance } from './local-access.mts';
import type { MachineConfig } from './machine-file.mts';
import { servicePaths } from './service-def.mts';
import { checkInstanceNames, type Loaded, loadTailnet, machineScope, type Tailnet, type TailnetInstance } from './tailnet.mts';
import { lanRecords, namedInstances, resolvedInstances, syncAccess } from './tailnet-access.mts';
import { requireTailnet } from './tailnet-check.mts';
import { secretFile } from './tailnet-machine.mts';

/**
 * What `tailscale up` gets for one instance from the machine keys: the login server, the node
 * name, and the tags of its role. Throws `tunnel.tailnet.node-name` for a name that is no DNS label.
 */
export function joinOptions(machine: MachineConfig, instance: TailnetInstance, authKeyFile?: string): JoinOptions {
  return {
    loginServer: machine.loginServer,
    hostname: renderNodeName(machine.nodeName, instance.name, machine.machine),
    tags: instance.broker ? machine.fleet.brokerTags : machine.tags,
    ...(authKeyFile === undefined ? {} : { authKeyFile }),
  };
}

/** Throws `dev.tailnet.mode` when another account can read `file`. The message holds the mode. */
async function requirePrivate(t: Tailnet, file: string, what: string): Promise<'missing' | 'private' | 'unchecked'> {
  const found = await secretFile(file, t.host.platform);
  if (found.state !== 'wide') return found.state;
  throw new LaunchwrightError('dev.tailnet.mode', `The ${what} file ${file} has mode ${found.mode}, so another account can read it. Run "chmod 600 ${file}".`, { context: { file, mode: found.mode } });
}

/**
 * The path of machine key `authKeyFile`, or undefined without the file or with an empty one.
 * `tailscale up` then prints a login link. No verb reads the key itself.
 */
async function authKeyFileOf(t: Tailnet, machine: MachineConfig): Promise<string | undefined> {
  if ((await requirePrivate(t, machine.authKeyFile, 'auth key')) === 'missing') return undefined;
  return (await stat(machine.authKeyFile)).size === 0 ? undefined : machine.authKeyFile;
}

/** The instances of an `add`: the named ones with the role that the scope gives each, or each instance of a project. */
function wantedInstances(t: Tailnet, scoped: readonly TailnetInstance[], names: readonly string[]): TailnetInstance[] {
  if (names.length === 0) {
    if (machineScope(t)) throw new UsageError(`usage: ${t.command} add <instance> [<instance> ...]`);
    return [...scoped];
  }
  return [...new Set(names)].map((name) => scoped.find((i) => i.name === name) ?? { name, broker: false });
}

/** An instance that `add` joined or found running, with the MagicDNS suffix of its tailnet. */
export interface AddedInstance extends LocalInstance {
  suffix: string | undefined;
}

/** The exit code of an `add`, and its instances. */
export interface AddResult {
  code: number;
  added: AddedInstance[];
}

/**
 * The `add` of `names` with the scope `l`. `tailnet` is the suffix that each instance must have:
 * an instance on another tailnet throws `tunnel.tailnet.other` before local access or LAN access
 * changes. Undefined checks nothing.
 */
export async function addWith(t: Tailnet, l: Loaded, names: readonly string[], tailnet: string | undefined): Promise<AddResult> {
  const machine = l.machine.config;
  const wanted = wantedInstances(t, l.scoped, names);
  if (wanted.length === 0) {
    t.err(`${t.command} add: the project config names no tunnelInstance. Name an instance, or set tunnelInstance of a surface or a process.`);
    return { code: 1, added: [] };
  }
  const authKeyFile = await authKeyFileOf(t, machine);
  if (wanted.some((w) => w.broker)) await requirePrivate(t, machine.fleet.credentialFile, 'API credential');
  // Each node name is checked before the first join, so a bad one changes nothing.
  const joins = wanted.map((instance) => ({ instance, options: joinOptions(machine, instance, authKeyFile) }));
  const added: AddedInstance[] = [];
  for (const { instance, options } of joins) {
    const onLine = (line: string): void => t.err(line);
    const node = await joinInstance(instance.name, { ...options, upTimeoutMs: l.loginMs, onLine }, l.instances);
    requireTailnet(t.command, instance.name, node.suffix, tailnet);
    const dnsName = checkHostsName(node.dnsName);
    t.out(`${instance.name}\t${dnsName}${node.joined ? '' : '\talready joined'}`);
    added.push({ name: instance.name, dnsName, endpoint: instanceRef(l.instances, instance.name).endpoint, suffix: node.suffix });
  }
  const known = added.map(({ name, dnsName, endpoint }): LocalInstance => ({ name, dnsName, endpoint }));
  await syncAccess(t, l, { goal: 'sync', known });
  await lanRecords(t, machine, known);
  return { code: 0, added };
}

/**
 * `add [instance...]`: joins each instance with the machine keys and prints its DNS name. A node
 * that already runs stays as it is. Then local access follows the new instances, and LAN access
 * prints its records. With no name, a project adds each of its instances; with no project, it
 * is a `UsageError`. An instance on another tailnet than machine key `tailnet` throws
 * `tunnel.tailnet.other`.
 */
export async function addVerb(t: Tailnet, names: readonly string[]): Promise<number> {
  checkInstanceNames(names);
  const l = await loadTailnet(t);
  return (await addWith(t, l, names, l.machine.config.tailnet)).code;
}

/**
 * `remove <instance>`: runs the DNS hook, logs the node out, deletes the state folder, then syncs
 * local access. Throws `tunnel.tailscale.socket` for an instance that does not exist.
 */
export async function removeVerb(t: Tailnet, name: string): Promise<number> {
  checkInstanceNames([name]);
  const l = await loadTailnet(t);
  const hook = l.machine.config.lan.dnsHook;
  const exists = (await pathKind(instanceRef(l.instances, name).stateDir)) === 'dir';
  const dnsName = hook !== undefined && exists ? (await resolvedInstances(t, l)).find((i) => i.name === name)?.dnsName : undefined;
  if (hook !== undefined && dnsName !== undefined) {
    const result = await runDnsHook(hook, { verb: 'remove', dnsName }, t.run);
    for (const line of result.lines) t.err(line);
  }
  await removeInstance(name, l.instances);
  t.out(`removed ${name}`);
  await syncAccess(t, l, { goal: 'sync' });
  return 0;
}

/** The data of `status`. */
export interface TailnetStatus {
  machineFile: { path: string; present: boolean };
  machine: MachineConfig;
  local: { installed: boolean; address: string; ports: number[] };
  lan: { address: string | undefined; allow: string[] };
  instances: InstanceState[];
  /** One `<dns name> A <lan.address>` line per instance while LAN access is on. */
  records: string[];
}

/** Each key of the machine config as a `<dotted key> <value>` line. */
function machineLines(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, v]) => {
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return machineLines(v, `${prefix}${key}.`);
    const text = Array.isArray(v) ? v.join(', ') || 'none' : v === undefined ? 'none' : String(v);
    return [`${prefix}${key} ${text}`];
  });
}

function statusLines(s: TailnetStatus): string[] {
  const or = (text: string | undefined): string => (text === undefined || text === '' ? '-' : text);
  return [
    `machine file ${s.machineFile.path}${s.machineFile.present ? '' : ' (absent: each key has its default)'}`,
    ...machineLines(s.machine),
    s.local.installed ? `local access on at ${s.local.address}, ports ${s.local.ports.join(', ')}` : 'local access off',
    s.lan.address === undefined ? 'LAN access off' : `LAN access on at ${s.lan.address} for ${s.lan.allow.join(', ')}`,
    ...(s.instances.length === 0 ? ['no instances'] : s.instances.map((i) => [i.name, i.daemon, or(i.backendState), or(i.dnsName), i.endpoint, or(i.tags.join(','))].join('\t'))),
    ...s.records,
  ];
}

async function readStatus(t: Tailnet, l: Loaded, name: string | undefined): Promise<TailnetStatus> {
  const machine = l.machine.config;
  const { platform, machineDir } = t.host;
  const instances = name === undefined ? await listInstances(l.instances) : [await instanceState(name, l.instances)];
  const services = await Promise.all(servicePaths(platform, machineDir).map((path) => t.readText(path)));
  const named = (await namedInstances(t, l)).filter((i) => name === undefined || i.name === name);
  return {
    machineFile: { path: l.machine.file, present: l.machine.source !== null },
    machine,
    local: { installed: services.some((text) => text !== null), address: machine.local.address, ports: l.settings.httpsPorts },
    lan: { address: machine.lan.address, allow: machine.lan.allow },
    instances,
    records: machine.lan.address === undefined ? [] : dnsRecords(named, machine.lan.address),
  };
}

/** `status [instance] [--json]`: the machine keys, local access, LAN access, then each instance of the machine. It starts and stops nothing. */
export async function statusVerb(t: Tailnet, name: string | undefined, format: 'text' | 'json'): Promise<number> {
  if (name !== undefined) checkInstanceNames([name]);
  const l = await loadTailnet(t);
  if (name !== undefined && (await pathKind(instanceRef(l.instances, name).stateDir)) !== 'dir') {
    t.err(`${t.command} status: no instance ${name}. Instances: ${(await listInstances(l.instances)).map((i) => i.name).join(', ') || 'none'}.`);
    return 1;
  }
  const status = await readStatus(t, l, name);
  if (format === 'json') t.out(JSON.stringify(status, null, 2));
  else for (const line of statusLines(status)) t.out(line);
  return 0;
}
