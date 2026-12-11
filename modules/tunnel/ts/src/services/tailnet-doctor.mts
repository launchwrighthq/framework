// `doctor`: the checks of the machine and of the instances of the scope, each with its fix.
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { instanceRef } from './instance.mts';
import { daemonStatus } from './instance-daemon.mts';
import type { Platform } from './platform.mts';
import { type Loaded, loadWith, machineScope, type Tailnet } from './tailnet.mts';
import { otherTailnetFix } from './tailnet-check.mts';
import { defaultMachine, type Machine, machineFile, readMachine, secretFile } from './tailnet-machine.mts';

/** One check. A failed line names what is wrong and the fix. */
export interface DoctorLine {
  ok: boolean;
  what: string;
  fix?: string;
  /** True for a check that this platform cannot make. The line prints `skip` and does not fail. */
  skipped?: true;
  /** True for a passed check with a fix to make. The line prints `warn` and does not fail. */
  warn?: true;
}

/** `machine`: the platform, both binaries and the machine file. `instances`: also each instance of the scope and each key file. */
export type DoctorScope = 'machine' | 'instances';

/** The command that installs `tailscale` and `tailscaled` on a platform, as the supplier documents it. */
export function installCommand(platform: Platform): string {
  if (platform === 'darwin') return 'brew install --formula tailscale';
  if (platform === 'win32') return 'winget install --id Tailscale.Tailscale';
  return 'curl -fsSL https://tailscale.com/install.sh | sh';
}

/** The backend state of a node that serves. */
const RUNNING = 'Running';

async function binaryLine(t: Tailnet, key: string, binary: string, args: string[]): Promise<DoctorLine> {
  const where = machineScope(t) ? 'or put it on PATH' : `or set tunnel.drivers.tailscale.${key} to its path`;
  const fix = `Install it with "${installCommand(t.host.platform)}", ${where}.`;
  let result: { code: number; output: string };
  try {
    result = await t.run(binary, args);
  } catch (cause) {
    return { ok: false, what: `${binary} did not start: ${messageOf(cause)}`, fix };
  }
  if (result.code !== 0) return { ok: false, what: `${binary} ${args.join(' ')} failed with code ${result.code}`, fix };
  return { ok: true, what: `${binary} ${result.output.trim().split('\n')[0] ?? ''}`.trimEnd() };
}

/** The machine file, or its defaults with the failed line when the file has an unknown key or a bad value. */
async function machineLine(t: Tailnet): Promise<{ machine: Machine; line: DoctorLine }> {
  try {
    const machine = await readMachine(t.host, t.readText);
    return { machine, line: { ok: true, what: `machine file ${machine.file}${machine.source === null ? ' is absent, and each key has its default' : ''}` } };
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError) || cause.code !== 'tunnel.tailnet.config') throw cause;
    const file = machineFile(t.host);
    return { machine: { file, source: null, config: defaultMachine(t.host) }, line: { ok: false, what: cause.message, fix: `Correct ${file}.` } };
  }
}

async function instanceLine(t: Tailnet, l: Loaded, name: string): Promise<DoctorLine> {
  const ref = instanceRef(l.instances, name);
  const fix = `Run "${t.command} add ${name}".`;
  if ((await pathKind(ref.stateDir)) !== 'dir') return { ok: false, what: `instance ${name} has no state folder at ${ref.stateDir}`, fix };
  const status = await daemonStatus(l.instances.tools, ref.endpoint);
  const starter = machineScope(t) ? 'a tunnel open starts it' : 'lw dev starts it';
  if (status === undefined) return { ok: true, what: `instance ${name}: its daemon is stopped, and ${starter}` };
  if (status.state !== RUNNING) return { ok: false, what: `instance ${name} is not connected (state ${status.state})`, fix };
  const tailnet = l.machine.config.tailnet;
  const on = `instance ${name} runs as ${status.dnsName} on the tailnet ${status.suffix ?? '(unknown)'}`;
  if (tailnet !== undefined && status.suffix !== tailnet) return { ok: false, what: `${on}, and the machine file names the tailnet ${tailnet} (tunnel.tailnet.other)`, fix: otherTailnetFix(t.command, name) };
  return { ok: true, what: on };
}

/** The line of a machine file that names no tailnet: no command then checks the tailnet of an instance. */
function tailnetLine(t: Tailnet, machine: Machine): DoctorLine[] {
  if (machine.config.tailnet !== undefined) return [{ ok: true, what: `the machine file names the tailnet ${machine.config.tailnet}` }];
  return [{ ok: true, warn: true, what: 'the machine file names no tailnet, so no command checks the tailnet of an instance', fix: `Run "${t.command} setup": it writes the tailnet of the instances.` }];
}

/** A key file or a credential file. `required` makes a missing file a failure. */
async function secretLine(t: Tailnet, what: string, file: string, required: string | undefined): Promise<DoctorLine[]> {
  const found = await secretFile(file, t.host.platform);
  if (found.state === 'wide') return [{ ok: false, what: `the ${what} file ${file} has mode ${found.mode}`, fix: `Run "chmod 600 ${file}".` }];
  if (found.state === 'private') return [{ ok: true, what: `the ${what} file ${file}` }];
  if (found.state === 'unchecked') return [{ ok: true, skipped: true, what: `the ${what} file ${file}: its access is not checked on Windows; keep it under your user profile` }];
  return required === undefined ? [] : [{ ok: false, what: `the ${what} file ${file} does not exist`, fix: required }];
}

/** The checks of `scope`, in order. It starts and stops nothing. */
export async function doctorLines(t: Tailnet, scope: DoctorScope): Promise<DoctorLine[]> {
  const { machine, line } = await machineLine(t);
  const l = await loadWith(t, machine);
  const lines: DoctorLine[] = [
    { ok: true, what: `platform ${t.host.platform}` },
    await binaryLine(t, 'binary', l.settings.binary, ['version']),
    await binaryLine(t, 'daemonBinary', l.settings.daemonBinary, ['--version']),
    line,
  ];
  if (scope === 'machine') return lines;
  lines.push(...tailnetLine(t, machine));
  for (const instance of l.scoped) lines.push(await instanceLine(t, l, instance.name));
  lines.push(...(await secretLine(t, 'auth key', machine.config.authKeyFile, undefined)));
  if (l.scoped.some((i) => i.broker)) {
    const fix = `Make an OAuth client of the tailnet that creates keys for ${machine.config.fleet.hostTags.join(', ')}, and write its secret into that file with mode 0600.`;
    lines.push(...(await secretLine(t, 'API credential', machine.config.fleet.credentialFile, fix)));
  }
  return lines;
}

/** Prints each line and gives true when no check failed. */
export function printDoctor(t: Tailnet, lines: readonly DoctorLine[]): boolean {
  for (const l of lines) {
    if (l.skipped) t.out(`skip  ${l.what}`);
    else if (l.ok && !l.warn) t.out(`ok    ${l.what}`);
    else t.out(`${l.ok ? 'warn' : 'fail'}  ${l.what}. ${l.fix ?? ''}`.trimEnd());
  }
  return lines.every((l) => l.ok);
}

/** `doctor`: exit 1 when a check fails. */
export async function doctorVerb(t: Tailnet): Promise<number> {
  return printDoctor(t, await doctorLines(t, 'instances')) ? 0 : 1;
}
