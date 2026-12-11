// The tailnet that `setup` records: it adopts the instances that already run on the machine, and
// writes machine keys `tailnet` and `machine` from them.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { instanceRef } from './instance.mts';
import { daemonStatus } from './instance-daemon.mts';
import { instanceNames } from './instances.mts';
import { renderMachineFile, setMachineKey } from './machine-file.mts';
import { privateDir, writeAtomic } from './private-files.mts';
import type { Loaded, Tailnet } from './tailnet.mts';
import { defaultMachine, type Machine, readMachine } from './tailnet-machine.mts';
import { isRunning } from './tailscale.mts';

/** An instance with the MagicDNS suffix of its tailnet. */
export interface TailnetMember {
  name: string;
  suffix: string;
}

/** An instance whose daemon answers with a node on a tailnet. */
export interface AnsweringInstance extends TailnetMember {
  dnsName: string;
}

/** The instances of the machine. `answering`: a daemon answers with a node. `silent`: no daemon answers, or the node has no login. */
export interface MachineInstances {
  answering: AnsweringInstance[];
  silent: string[];
}

/** Asks the daemon of each state folder under the instance root for its node. It starts no daemon. */
export async function answeringInstances(l: Loaded): Promise<MachineInstances> {
  const out: MachineInstances = { answering: [], silent: [] };
  for (const name of await instanceNames(l.instances.root)) {
    const status = await daemonStatus(l.instances.tools, instanceRef(l.instances, name).endpoint);
    if (status !== undefined && isRunning(status) && status.suffix !== undefined) out.answering.push({ name, dnsName: status.dnsName, suffix: status.suffix });
    else out.silent.push(name);
  }
  return out;
}

/** The one suffix of `members`, or undefined for none. Throws `tunnel.tailnet.adopt` for two or more. */
function oneSuffix(t: Tailnet, file: string, members: readonly TailnetMember[]): string | undefined {
  const suffixes = [...new Set(members.map((m) => m.suffix))];
  if (suffixes.length <= 1) return suffixes[0];
  const list = members.map((m) => `${m.name} on ${m.suffix}`).join(', ');
  throw new LaunchwrightError(
    'tunnel.tailnet.adopt',
    `The instances sit on ${suffixes.length} tailnets: ${list}. One machine has one dev tailnet, so ${file} does not change. Run "${t.command} remove <instance>" for each instance of the wrong tailnet, then run setup again.`,
    { context: { file, instances: members.map((m) => ({ name: m.name, suffix: m.suffix })) } },
  );
}

/** The machine part of the node name `<instance>-<machine>`, or undefined for a node name of another form. */
function machinePart(instance: string, dnsName: string): string | undefined {
  const label = dnsName.split('.')[0] ?? '';
  const prefix = `${instance}-`;
  return label.startsWith(prefix) && label.length > prefix.length ? label.slice(prefix.length) : undefined;
}

/**
 * Writes the machine file of a machine with none, and gives it. With instances that answer on one
 * tailnet, it sets `tailnet` and `machine` from them, prints each one and joins nothing. Else each
 * key is a comment with its default. Throws `tunnel.tailnet.adopt`, and writes nothing, for
 * instances on two tailnets. A folder with no answering daemon stays as it is.
 */
export async function writeFirstMachine(t: Tailnet, l: Loaded): Promise<Machine> {
  const { answering, silent } = await answeringInstances(l);
  const file = l.machine.file;
  const suffix = oneSuffix(t, file, answering);
  let text = renderMachineFile(defaultMachine(t.host));
  if (suffix !== undefined) {
    text = setMachineKey(text, 'tailnet', suffix);
    const machine = answering.map((i) => machinePart(i.name, i.dnsName)).find((part) => part !== undefined);
    if (machine !== undefined) text = setMachineKey(text, 'machine', machine);
  }
  await privateDir(t.host.machineDir);
  await writeAtomic(file, text, 0o600);
  if (suffix === undefined) t.err(`wrote ${file}: each key is a comment with its default`);
  else t.err(`wrote ${file}: adopted the tailnet ${suffix} of the instances that run`);
  for (const i of answering) t.out(`adopted\t${i.name}\t${i.dnsName}`);
  for (const name of silent) t.err(`instance ${name}: no daemon answers, so its folder stays as it is. "${t.command} doctor" names it.`);
  return readMachine(t.host, t.readText);
}

/** `keep` writes `tailnet` only when the machine file has none. `retarget` also changes a recorded value. */
export type TailnetRecord = 'keep' | 'retarget';

/**
 * Writes machine key `tailnet` after the instances of a `setup` join: their suffix, else the suffix
 * of the instances that answer. Without `retarget`, a recorded value never changes. Throws
 * `tunnel.tailnet.adopt`, and writes nothing, for instances on two tailnets.
 */
export async function recordTailnet(t: Tailnet, l: Loaded, joined: ReadonlyArray<{ name: string; suffix: string | undefined }>, mode: TailnetRecord): Promise<void> {
  const recorded = l.machine.config.tailnet;
  if (recorded !== undefined && mode === 'keep') return;
  const known = joined.flatMap((i) => (i.suffix === undefined ? [] : [{ name: i.name, suffix: i.suffix }]));
  const suffix = oneSuffix(t, l.machine.file, known.length > 0 ? known : (await answeringInstances(l)).answering);
  if (suffix === undefined) {
    if (mode === 'retarget') t.err(`no instance runs, so the machine file names ${recorded === undefined ? 'no tailnet yet' : `the tailnet ${recorded} still`}`);
    return;
  }
  if (suffix === recorded) return;
  const source = (await t.readText(l.machine.file)) ?? '';
  await writeAtomic(l.machine.file, setMachineKey(source, 'tailnet', suffix), 0o600);
  t.err(recorded === undefined ? `wrote tailnet = "${suffix}" to ${l.machine.file}` : `moved the tailnet of ${l.machine.file} from ${recorded} to ${suffix}`);
}
