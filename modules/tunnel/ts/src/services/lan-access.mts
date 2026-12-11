import { messageOf } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { checkHostsName } from './hosts-block.mts';
import { ipv4Number, parseLanEntry } from './local-access-program.mjs';
import type { LanAccess } from './machine-file.mts';

/**
 * The values of `lan on <address> <allow...>` as LAN access. Throws a `UsageError`, which a
 * command turns into exit 2, for an address that is not IPv4, for no allowed entry, and for an
 * entry that is no IPv4 address or CIDR.
 */
export function checkLanAccess(address: string, allow: readonly string[]): LanAccess {
  if (ipv4Number(address) === undefined) throw new UsageError(`The LAN address "${address}" is not an IPv4 address.`, { context: { address } });
  if (allow.length === 0) throw new UsageError('Give one allowed IPv4 address or CIDR, or more.');
  for (const entry of allow) {
    if (parseLanEntry(entry) === undefined) throw new UsageError(`The allowed entry "${entry}" is not an IPv4 address or a CIDR.`, { context: { entry } });
  }
  return { address, allow: [...allow] };
}

/** One instance with the DNS name of its node. */
export interface NamedInstance {
  name: string;
  dnsName: string;
}

/** The DNS record of each instance for the gateway: `<dns name> A <address>`. */
export function dnsRecords(instances: readonly NamedInstance[], address: string): string[] {
  return instances.map((instance) => `${checkHostsName(instance.dnsName)} A ${address}`);
}

/** One change that the DNS hook gets. A removal has no address. */
export type DnsChange = { verb: 'add'; dnsName: string; address: string } | { verb: 'remove'; dnsName: string };

/** Runs a program and resolves with its exit code and its output. Rejects when it does not start. */
export type HookRunner = (file: string, args: string[]) => Promise<{ code: number; output: string }>;

/** The arguments of the DNS hook: `add <dns name> <address>` or `remove <dns name>`. */
export function dnsHookArgs(change: DnsChange): string[] {
  const name = checkHostsName(change.dnsName);
  return change.verb === 'add' ? ['add', name, change.address] : ['remove', name];
}

/** The result of one hook call. `lines` is empty for a hook that passed. */
export interface DnsHookResult {
  ok: boolean;
  /** For a failed hook: what it printed, then the record for the developer to change by hand. */
  lines: string[];
}

/**
 * Runs `<hook> add <dns name> <address>` or `<hook> remove <dns name>`. A hook that fails or
 * does not start never throws: the result holds its output and the record, and the verb goes on.
 */
export async function runDnsHook(hook: string, change: DnsChange, run: HookRunner): Promise<DnsHookResult> {
  const args = dnsHookArgs(change);
  const record = change.verb === 'add' ? `Add the record by hand: ${args[1]} A ${change.address}` : `Remove the record by hand: ${args[1]}`;
  let result: { code: number; output: string };
  try {
    result = await run(hook, args);
  } catch (err) {
    return { ok: false, lines: [`The DNS hook ${hook} did not start: ${messageOf(err)}`, record] };
  }
  if (result.code === 0) return { ok: true, lines: [] };
  const output = result.output.split('\n').filter((line) => line.trim() !== '');
  return { ok: false, lines: [`The DNS hook ${hook} failed with code ${result.code}.`, ...output, record] };
}
