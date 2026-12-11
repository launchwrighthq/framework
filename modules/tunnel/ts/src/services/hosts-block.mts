import { LaunchwrightError } from '@launchwrighthq/kernel';
import { ipv4Number } from './local-access-program.mjs';
import type { Platform } from './platform.mts';

/** The first and the last line of the block that `lw` owns in the hosts file. */
export const HOSTS_BEGIN = '# launchwright tailnet begin';
export const HOSTS_END = '# launchwright tailnet end';

const HOST_NAME = /^[a-z0-9.-]+$/;

/** The hosts file of the platform. `env` gives `SystemRoot` on Windows. */
export function hostsPath(platform: Platform, env: Record<string, string | undefined> = {}): string {
  return platform === 'win32' ? `${env.SystemRoot ?? 'C:\\Windows'}\\System32\\drivers\\etc\\hosts` : '/etc/hosts';
}

/** A DNS name without its last dot. Throws `tunnel.tailnet.hosts.name` for a character outside `[a-z0-9.-]`. */
export function checkHostsName(dnsName: string): string {
  const name = dnsName.replace(/\.$/, '');
  if (!HOST_NAME.test(name)) {
    throw new LaunchwrightError('tunnel.tailnet.hosts.name', `The DNS name "${dnsName}" has a character outside [a-z0-9.-], so the hosts block refuses it.`, { context: { dnsName } });
  }
  return name;
}

/**
 * The hosts block: one `<address> <dns name>` line per name between the two marker lines.
 * Undefined for no name, which means no block. Throws for a bad name or an address that is not IPv4.
 */
export function renderHostsBlock(address: string, dnsNames: readonly string[]): string | undefined {
  if (ipv4Number(address) === undefined) {
    throw new LaunchwrightError('tunnel.tailnet.hosts.address', `The hosts block needs an IPv4 address, not "${address}". Correct local.address.`, { context: { address } });
  }
  const names = [...new Set(dnsNames.map(checkHostsName))].sort();
  if (names.length === 0) return undefined;
  return [HOSTS_BEGIN, ...names.map((name) => `${address} ${name}`), HOSTS_END].join('\n');
}

const linesOf = (text: string): string[] => text.split(/\r?\n/);

/** The range of the block in the lines of a hosts text, or undefined when the text has none. */
function blockRange(lines: readonly string[]): { begin: number; end: number } | undefined {
  const begin = lines.indexOf(HOSTS_BEGIN);
  if (begin < 0) return undefined;
  const end = lines.indexOf(HOSTS_END, begin);
  if (end < 0) {
    throw new LaunchwrightError('tunnel.tailnet.hosts.block', `The hosts file has "${HOSTS_BEGIN}" on line ${begin + 1} and no "${HOSTS_END}" after it. Add that line, or delete the first one.`, {
      context: { line: begin + 1 },
    });
  }
  return { begin, end };
}

/** The block of a hosts text with its marker lines, or undefined when the text has none. */
export function hostsBlock(hosts: string): string | undefined {
  const lines = linesOf(hosts);
  const range = blockRange(lines);
  return range === undefined ? undefined : lines.slice(range.begin, range.end + 1).join('\n');
}

/**
 * The hosts text with its block replaced by `block`, or without a block for undefined. The new
 * block goes at the end, as the administrator script writes it. Each other line stays as it is.
 */
export function replaceHostsBlock(hosts: string, block: string | undefined): string {
  const eol = hosts.includes('\r\n') ? '\r\n' : '\n';
  const lines = linesOf(hosts);
  const range = blockRange(lines);
  if (range !== undefined) lines.splice(range.begin, range.end - range.begin + 1);
  if (lines.at(-1) === '') lines.pop();
  if (block !== undefined) lines.push(...block.split('\n'));
  return lines.length === 0 ? '' : `${lines.join(eol)}${eol}`;
}
