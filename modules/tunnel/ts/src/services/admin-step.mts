import { writeFile } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import { HOSTS_BEGIN, HOSTS_END } from './hosts-block.mts';
import type { Platform } from './platform.mts';
import { psq, type ServicePart } from './service-def.mts';

/** The new hosts block of one hosts file. An undefined block removes the old one. */
export interface HostsChange {
  path: string;
  block: string | undefined;
}

/** Each change of one administrator step: the hosts block, and the service parts to write or remove. */
export interface AdminChanges {
  platform: Platform;
  hosts: HostsChange | undefined;
  parts: ServicePart[];
}

/** The line that ends a file text inside the `sh` script. */
const TEXT_END = 'LW_END_OF_TEXT';

/** One line per change, for the developer to read before the prompt. */
export function adminSummary(changes: AdminChanges): string[] {
  const hosts = changes.hosts === undefined ? [] : [`${changes.hosts.block === undefined ? 'removes the launchwright block from' : 'writes the launchwright block in'} ${changes.hosts.path}`];
  return [...hosts, ...changes.parts.map((part) => `${part.text === undefined ? 'removes' : 'writes'} ${part.path}`)];
}

function heredoc(target: string, text: string): string[] {
  const lines = text.replace(/\n$/, '').split('\n');
  if (lines.includes(TEXT_END)) {
    throw new LaunchwrightError('tunnel.tailnet.admin.text', `A file text holds the line ${TEXT_END}, which ends a text in the administrator script.`, { context: { target } });
  }
  return [`cat ${target} <<'${TEXT_END}'`, ...lines, TEXT_END];
}

function shHosts(change: HostsChange): string[] {
  const next = '"$hosts.lw-new"';
  return [
    `hosts=${shq(change.path)}`,
    `if grep -Fxq ${shq(HOSTS_BEGIN)} "$hosts" && ! grep -Fxq ${shq(HOSTS_END)} "$hosts"; then`,
    `  echo "$hosts has the line ${HOSTS_BEGIN} and no line ${HOSTS_END}." >&2`,
    '  exit 1',
    'fi',
    `awk -v b=${shq(HOSTS_BEGIN)} -v e=${shq(HOSTS_END)} '$0 == b { skip = 1 } !skip { print } $0 == e { skip = 0 }' "$hosts" > ${next}`,
    ...(change.block === undefined ? [] : heredoc(`>> ${next}`, change.block)),
    // The copy keeps the owner, the mode and the links of the hosts file.
    `cat ${next} > "$hosts"`,
    `rm -f ${next}`,
  ];
}

function shPart(part: ServicePart): string[] {
  const path = shq(part.path);
  if (part.text === undefined) return [...part.remove.before, `rm -f ${path}`, ...part.remove.after];
  return [...part.install.before, ...heredoc(`> ${path}`, part.text), `chmod 644 ${path}`, ...part.install.after];
}

const psLines = (text: string): string => `@(${text.replace(/\n$/, '').split('\n').map(psq).join(', ')})`;

/** UTF-8 with no byte order mark: the hosts file keeps each line outside the block as it was. */
const PS_UTF8 = '(New-Object System.Text.UTF8Encoding $false)';

function psHosts(change: HostsChange): string[] {
  return [
    `$hosts = ${psq(change.path)}`,
    '$kept = @()',
    '$skip = $false',
    `foreach ($line in [System.IO.File]::ReadAllLines($hosts, ${PS_UTF8})) {`,
    `  if ($line -ceq ${psq(HOSTS_BEGIN)}) { $skip = $true }`,
    '  if (-not $skip) { $kept += $line }',
    `  if ($line -ceq ${psq(HOSTS_END)}) { $skip = $false }`,
    '}',
    ...(change.block === undefined ? [] : [`$kept += ${psLines(change.block)}`]),
    `[System.IO.File]::WriteAllLines($hosts, [string[]]$kept, ${PS_UTF8})`,
  ];
}

function psPart(part: ServicePart): string[] {
  const path = psq(part.path);
  if (part.text === undefined) return [...part.remove.before, `Remove-Item -LiteralPath ${path} -Force -ErrorAction SilentlyContinue`, ...part.remove.after];
  return [...part.install.before, `[System.IO.File]::WriteAllLines(${path}, [string[]]${psLines(part.text)}, ${PS_UTF8})`, ...part.install.after];
}

const WHAT = 'It changes the hosts block, the files of the local access service and its firewall rules, and nothing else.';

/**
 * The one script of an administrator step: POSIX `sh` on Linux and macOS, PowerShell on Windows.
 * It writes the hosts block and writes or removes each service part with its lines. It stops at
 * the first failed line.
 */
export function adminScript(changes: AdminChanges): string {
  if (changes.platform === 'win32') {
    const body = [...(changes.hosts === undefined ? [] : psHosts(changes.hosts)), ...changes.parts.flatMap(psPart)];
    return `${[`# Written by "lw dev tailnet". ${WHAT}`, "$ErrorActionPreference = 'Stop'", ...body].join('\r\n')}\r\n`;
  }
  const body = [...(changes.hosts === undefined ? [] : shHosts(changes.hosts)), ...changes.parts.flatMap(shPart)];
  return `${['#!/bin/sh', `# Written by "lw dev tailnet". ${WHAT}`, 'set -eu', ...body].join('\n')}\n`;
}

/** The file name of the script on a platform. */
export function adminScriptName(platform: Platform): string {
  return platform === 'win32' ? 'lw-tailnet-admin.ps1' : 'lw-tailnet-admin.sh';
}

/** Writes the script of `changes` into `dir` with mode `0700`, and gives its path. The caller makes `dir` as a private temp folder. */
export async function writeAdminScript(dir: string, changes: AdminChanges): Promise<string> {
  const path = (changes.platform === 'win32' ? win32 : posix).join(dir, adminScriptName(changes.platform));
  await writeFile(path, adminScript(changes), { mode: 0o700 });
  return path;
}

/** What decides how the script runs. The command layer reads each value. */
export interface AdminFacts {
  platform: Platform;
  /** True when the command has a terminal, so `sudo` can ask for the password there. */
  isTTY: boolean;
  /** True when `SUDO_ASKPASS` is set. */
  askpass: boolean;
}

export interface AdminCommand {
  file: string;
  args: string[];
}

/**
 * The command that runs the script as the administrator: `sudo sh` with a terminal, `sudo -A sh`
 * with `SUDO_ASKPASS`, and PowerShell behind the UAC prompt on Windows. Undefined on Linux and
 * macOS with no terminal and no `SUDO_ASKPASS`: nothing can ask for the password.
 */
export function adminCommand(facts: AdminFacts, script: string): AdminCommand | undefined {
  if (facts.platform === 'win32') {
    const inner = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', `"${script}"`].map(psq).join(',');
    return { file: 'powershell.exe', args: ['-NoProfile', '-Command', `$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList ${inner}; exit $p.ExitCode`] };
  }
  if (facts.isTTY) return { file: 'sudo', args: ['sh', script] };
  return facts.askpass ? { file: 'sudo', args: ['-A', 'sh', script] } : undefined;
}

/** Runs a command with the terminal of the caller and resolves with its exit code. */
export type AdminRunner = (file: string, args: string[]) => Promise<number>;

/**
 * Runs the script at `script` as the administrator, behind one prompt. Throws
 * `tunnel.tailnet.admin` when nothing can ask for the password, and `tunnel.tailnet.admin.failed`
 * when the script exits with a code other than 0. The script stays in both cases, and each
 * message holds its path.
 */
export async function runAdminStep(script: string, facts: AdminFacts, run: AdminRunner): Promise<void> {
  const command = adminCommand(facts, script);
  if (command === undefined) {
    throw new LaunchwrightError(
      'tunnel.tailnet.admin',
      `The administrator step did not run: this command has no terminal, and SUDO_ASKPASS is not set. Run the script yourself: sudo sh ${shq(script)}`,
      { context: { script } },
    );
  }
  const code = await run(command.file, command.args);
  if (code !== 0) {
    throw new LaunchwrightError('tunnel.tailnet.admin.failed', `The administrator step failed with code ${code}. The script stays at ${script}.`, { context: { script, code } });
  }
}
