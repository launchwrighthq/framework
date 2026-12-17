import { win32 } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { shq } from '@launchwrighthq/kernel/text';
import { ipv4Number, parseLanEntry } from './local-access-program.mjs';
import type { Platform } from './platform.mts';

/** The name of the systemd unit, the Scheduled Task, the firewall rule and the iptables comment. */
export const SERVICE_NAME = 'launchwright-tailnet';

/** The places that an operating system fixes. No other file of the module holds one. */
export const SERVICE_PLACES = {
  systemdUnit: `/etc/systemd/system/${SERVICE_NAME}.service`,
  /** The folder that exists while systemd runs the machine. */
  systemdMarker: '/run/systemd/system',
  launchdProgram: { label: 'dev.launchwright.tailnet', path: '/Library/LaunchDaemons/dev.launchwright.tailnet.plist' },
  launchdAddress: { label: 'dev.launchwright.tailnet.address', path: '/Library/LaunchDaemons/dev.launchwright.tailnet.address.plist' },
  ifconfig: '/sbin/ifconfig',
  launchctl: '/bin/launchctl',
  netstat: '/usr/sbin/netstat',
  loopback: 'lo0',
  taskRecord: `${SERVICE_NAME}-task.xml`,
  firewallRecord: `${SERVICE_NAME}-firewall.ps1`,
} as const;

/** What a service definition needs. The command layer reads each value from the machine. */
export interface ServiceSettings {
  platform: Platform;
  /** The account of the developer. The program runs as this account. */
  user: string;
  /** The Node binary, from `local.node`. */
  node: string;
  /** The copy of the program in the machine folder. */
  program: string;
  /** The JSON config file of the program. */
  configFile: string;
  /** The log file of the program where no service manager keeps its output. */
  logFile: string;
  /** The loopback address, from `local.address`. */
  address: string;
  /** The HTTPS ports of the tunnels. */
  ports: readonly number[];
  lan: { address: string | undefined; allow: readonly string[]; firewall: 'auto' | 'none' };
  /** The absolute path of `iptables` on Linux. Undefined when the machine has none, which gives no rule. */
  iptables: string | undefined;
  /** The machine folder. Windows keeps the task and the firewall rule as record files there. */
  machineDir: string;
}

/** Script lines of the platform shell: `sh` on Linux and macOS, PowerShell on Windows. */
export interface PartSteps {
  /** Lines before the file is written or deleted. */
  before: string[];
  /** Lines after it. */
  after: string[];
}

/** One file of the service with the lines that make it active and the lines that take it away. */
export interface ServicePart {
  path: string;
  /** The wanted text. Undefined means that the file must not exist. */
  text: string | undefined;
  install: PartSteps;
  remove: PartSteps;
}

function bad(key: string, value: unknown, need: string): LaunchwrightError {
  return new LaunchwrightError('tunnel.tailnet.service.value', `The service definition needs ${need} for ${key}, not ${JSON.stringify(value)}.`, { context: { key } });
}

/** Refuses a value that a script, a unit or an XML file cannot hold as one word. */
function checkSettings(s: ServiceSettings): void {
  for (const key of ['user', 'node', 'program', 'configFile', 'logFile', 'machineDir'] as const) {
    // A control character breaks a unit line and a script line.
    if (s[key] === '' || /[\u0000-\u001f"]/.test(s[key])) throw bad(key, s[key], 'text with no control character and no double quote');
  }
  if (ipv4Number(s.address) === undefined) throw bad('local.address', s.address, 'an IPv4 address');
  if (s.lan.address !== undefined && ipv4Number(s.lan.address) === undefined) throw bad('lan.address', s.lan.address, 'an IPv4 address');
  for (const entry of s.lan.allow) if (parseLanEntry(entry) === undefined) throw bad('lan.allow', entry, 'an IPv4 address or a CIDR');
  for (const port of s.ports) if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('ports', port, 'a TCP port');
  if (s.ports.length === 0) throw bad('ports', [], 'one port or more');
}

/** Each address and port that the program listens on: loopback first, then the LAN address. */
export function serviceListeners(s: ServiceSettings): Array<{ address: string; port: number }> {
  const addresses = [s.address, ...(s.lan.address === undefined ? [] : [s.lan.address])];
  return addresses.flatMap((address) => s.ports.map((port) => ({ address, port })));
}

/** The command line of the program as a service that listens by itself (Linux and Windows). */
export function programCommand(s: ServiceSettings): string[] {
  const log = s.platform === 'win32' ? ['--log', s.logFile] : [];
  return [s.node, s.program, '--config', s.configFile, ...serviceListeners(s).flatMap((l) => ['--listen', `${l.address}:${l.port}`]), ...log];
}

/** The arguments of one iptables rule after the chain verb: source, destination address, TCP port and the comment. */
function iptablesRule(s: ServiceSettings, entry: string): string[] {
  const ports = s.ports.length === 1 ? ['--dport', String(s.ports[0])] : ['-m', 'multiport', '--dports', s.ports.join(',')];
  return ['INPUT', '-p', 'tcp', '-s', entry, '-d', s.lan.address as string, ...ports, '-m', 'comment', '--comment', SERVICE_NAME, '-j', 'ACCEPT'];
}

/** A PowerShell literal string: single quotes, with each inner one doubled. */
export const psq = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/**
 * The firewall rules of LAN access. Linux gives one `iptables -I INPUT` line per allowed entry,
 * and Windows gives one Defender Firewall rule. Each limits source, destination address and TCP
 * port. No line comes back for macOS, for `lan.firewall = "none"`, with LAN access off, or on a
 * Linux machine with no iptables.
 */
export function firewallRules(s: ServiceSettings): string[] {
  checkSettings(s);
  if (s.lan.firewall === 'none' || s.lan.address === undefined || s.lan.allow.length === 0) return [];
  if (s.platform === 'linux') return s.iptables === undefined ? [] : s.lan.allow.map((entry) => [s.iptables as string, '-I', ...iptablesRule(s, entry)].join(' '));
  if (s.platform === 'darwin') return [];
  return [
    `New-NetFirewallRule -DisplayName ${psq(SERVICE_NAME)} -Direction Inbound -Action Allow -Protocol TCP -LocalAddress ${psq(s.lan.address)} -LocalPort ${s.ports.join(',')} -RemoteAddress ${s.lan.allow.map(psq).join(',')} | Out-Null`,
  ];
}

/** One word of a systemd command line: `%` and `$` doubled, and quotes around a word with a space. */
function unitWord(value: string): string {
  const escaped = value.replaceAll('%', '%%').replaceAll('$', '$$$$').replaceAll('\\', '\\\\');
  return /[\s']/.test(escaped) ? `"${escaped}"` : escaped;
}

/**
 * The systemd system unit. Only the iptables lines run as root (the `+` prefix). At boot the
 * tailnet address comes up after the unit starts, so each bind fails until tailscaled adds it:
 * the unit retries every 5 seconds with no start limit.
 */
export function systemdUnit(s: ServiceSettings): string {
  const rules = firewallRules(s).length === 0 ? [] : s.lan.allow.map((entry) => iptablesRule(s, entry).map(unitWord).join(' '));
  const iptables = unitWord(s.iptables ?? '');
  return [
    '[Unit]',
    'Description=Launchwright dev tailnet local access',
    'After=network-online.target',
    'Wants=network-online.target',
    'StartLimitIntervalSec=0',
    '',
    '[Service]',
    `User=${s.user}`,
    'AmbientCapabilities=CAP_NET_BIND_SERVICE',
    'NoNewPrivileges=true',
    ...rules.map((rule) => `ExecStartPre=+${iptables} -I ${rule}`),
    `ExecStart=${programCommand(s).map(unitWord).join(' ')}`,
    ...rules.map((rule) => `ExecStopPost=+-${iptables} -D ${rule}`),
    'Restart=on-failure',
    'RestartSec=5',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n');
}

const xml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function plist(body: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    ...body.map((line) => `  ${line}`),
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

const plistArray = (key: string, values: readonly string[]): string[] => [`<key>${key}</key>`, '<array>', ...values.map((value) => `  <string>${xml(value)}</string>`), '</array>'];

/**
 * The launchd daemon of the program. launchd holds each socket and starts the program once per
 * connection as the developer, because macOS refuses a user the bind of a low port on loopback.
 */
export function launchdProgramPlist(s: ServiceSettings): string {
  const sockets = serviceListeners(s).flatMap((l) => [
    `<key>${l.address}:${l.port}</key>`,
    '<dict>',
    `  <key>SockNodeName</key><string>${l.address}</string>`,
    `  <key>SockServiceName</key><string>${l.port}</string>`,
    '</dict>',
  ]);
  return plist([
    `<key>Label</key><string>${SERVICE_PLACES.launchdProgram.label}</string>`,
    `<key>UserName</key><string>${xml(s.user)}</string>`,
    ...plistArray('ProgramArguments', [s.node, s.program, '--config', s.configFile, '--inetd', '--log', s.logFile]),
    '<key>inetdCompatibility</key>',
    '<dict>',
    '  <key>Wait</key><false/>',
    '</dict>',
    '<key>Sockets</key>',
    '<dict>',
    ...sockets.map((line) => `  ${line}`),
    '</dict>',
  ]);
}

/**
 * The launchd daemon that adds the loopback address to `lo0`, then loads the program daemon
 * again. launchd binds the sockets of a daemon when it loads it, and a bind to an address that
 * `lo0` does not hold yet leaves the daemon with no listener. At boot launchd loads both files in
 * no fixed order.
 */
export function launchdAddressPlist(s: ServiceSettings): string {
  const program = SERVICE_PLACES.launchdProgram;
  const steps = [
    `${SERVICE_PLACES.ifconfig} ${SERVICE_PLACES.loopback} alias ${s.address}`,
    `${SERVICE_PLACES.launchctl} bootout system/${program.label} 2>/dev/null`,
    `${SERVICE_PLACES.launchctl} bootstrap system ${program.path}`,
  ].join('; ');
  return plist([
    `<key>Label</key><string>${SERVICE_PLACES.launchdAddress.label}</string>`,
    ...plistArray('ProgramArguments', ['/bin/sh', '-c', steps]),
    '<key>RunAtLoad</key><true/>',
  ]);
}

/** The Task Scheduler definition: the program starts at logon of the developer, with no raised privilege. */
export function logonTask(s: ServiceSettings): string {
  const [command, ...args] = programCommand(s);
  const words = args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ');
  return [
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo><Description>Launchwright dev tailnet local access</Description></RegistrationInfo>',
    `  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(s.user)}</UserId></LogonTrigger></Triggers>`,
    `  <Principals><Principal id="Author"><UserId>${xml(s.user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>`,
    '  <Settings>',
    '    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Hidden>true</Hidden>',
    '  </Settings>',
    `  <Actions Context="Author"><Exec><Command>${xml(command as string)}</Command><Arguments>${xml(words)}</Arguments></Exec></Actions>`,
    '</Task>',
    '',
  ].join('\n');
}

const quiet = (line: string): string => `${line} 2>/dev/null || true`;

function linuxParts(s: ServiceSettings): ServicePart[] {
  const unit = `${SERVICE_NAME}.service`;
  const path = SERVICE_PLACES.systemdUnit;
  return [
    {
      path,
      text: systemdUnit(s),
      // The stop runs the old unit, so the rules of the old allowlist go before the new unit loads.
      install: { before: [quiet(`systemctl stop ${unit}`)], after: ['systemctl daemon-reload', `systemctl enable ${unit}`, `systemctl restart ${unit}`] },
      remove: { before: [quiet(`systemctl disable --now ${unit}`)], after: ['systemctl daemon-reload'] },
    },
  ];
}

function darwinParts(s: ServiceSettings): ServicePart[] {
  const part = (place: { label: string; path: string }, text: string, after: string[], removed: string[]): ServicePart => {
    const bootout = quiet(`launchctl bootout system/${place.label}`);
    return { path: place.path, text, install: { before: [bootout], after }, remove: { before: [bootout], after: removed } };
  };
  const address = SERVICE_PLACES.launchdAddress;
  const alias = quiet(`${SERVICE_PLACES.ifconfig} ${SERVICE_PLACES.loopback} -alias ${s.address}`);
  // The program file comes first: the address daemon loads it. The script then waits up to 10 s
  // for the listener, so the command after it finds the service ready.
  const listener = shq(`${s.address}.${s.ports[0] ?? 443} `);
  const ready = `for i in 1 2 3 4 5 6 7 8 9 10; do ${SERVICE_PLACES.netstat} -an -p tcp | grep -q ${listener} && break; sleep 1; done`;
  return [
    part(SERVICE_PLACES.launchdProgram, launchdProgramPlist(s), [], []),
    part(address, launchdAddressPlist(s), [`launchctl bootstrap system ${shq(address.path)}`, ready], [alias]),
  ];
}

function windowsParts(s: ServiceSettings): ServicePart[] {
  const task = win32.join(s.machineDir, SERVICE_PLACES.taskRecord);
  const name = psq(SERVICE_NAME);
  const stop = `Stop-ScheduledTask -TaskName ${name} -ErrorAction SilentlyContinue`;
  const rule = firewallRules(s);
  const noRule = `Remove-NetFirewallRule -DisplayName ${name} -ErrorAction SilentlyContinue`;
  return [
    {
      path: task,
      text: logonTask(s),
      install: { before: [], after: [`Register-ScheduledTask -TaskName ${name} -Xml (Get-Content -Raw -LiteralPath ${psq(task)}) -Force | Out-Null`, stop, `Start-ScheduledTask -TaskName ${name}`] },
      remove: { before: [stop, `Unregister-ScheduledTask -TaskName ${name} -Confirm:$false -ErrorAction SilentlyContinue`], after: [] },
    },
    {
      path: win32.join(s.machineDir, SERVICE_PLACES.firewallRecord),
      text: rule.length === 0 ? undefined : `${rule.join('\n')}\n`,
      install: { before: [noRule], after: rule },
      remove: { before: [noRule], after: [] },
    },
  ];
}

/**
 * The files of the local access service on one platform, in the order that the administrator
 * script writes them: the systemd unit, the two launchd daemons, or the logon task with the
 * record of the Defender Firewall rule. A part with no `text` must not exist.
 */
export function serviceParts(s: ServiceSettings): ServicePart[] {
  checkSettings(s);
  if (s.platform === 'linux') return linuxParts(s);
  return s.platform === 'darwin' ? darwinParts(s) : windowsParts(s);
}

/** The parts of `serviceParts` with no text: what `local off` asks for. */
export function serviceRemoval(s: ServiceSettings): ServicePart[] {
  return serviceParts(s).map((part) => ({ ...part, text: undefined }));
}

/** The path of each file that the service of a platform can hold. The command reads them before a sync. */
export function servicePaths(platform: Platform, machineDir: string): string[] {
  if (platform === 'linux') return [SERVICE_PLACES.systemdUnit];
  if (platform === 'darwin') return [SERVICE_PLACES.launchdProgram.path, SERVICE_PLACES.launchdAddress.path];
  return [win32.join(machineDir, SERVICE_PLACES.taskRecord), win32.join(machineDir, SERVICE_PLACES.firewallRecord)];
}
