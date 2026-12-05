// The IPv4 dial address of a gateway lease (`dialIpv4`): the first global address of the host.
import { lookup } from 'node:dns/promises';
import { BlockList, isIPv4 } from 'node:net';
import { ProxyFault } from '../drivers/proxy/contract.mts';

/**
 * The IPv4 ranges that a dial address skips: this network, private, shared, loopback,
 * link-local, multicast and reserved. `fixtures/cases/shared.json` holds the same list.
 */
export const NON_GLOBAL_IPV4: readonly string[] = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

const SKIPPED = new BlockList();
for (const range of NON_GLOBAL_IPV4) {
  const [network, bits] = range.split('/');
  SKIPPED.addSubnet(network!, Number(bits), 'ipv4');
}

/** Gives the IPv4 addresses of a host in the answer order. Tests pass a fake. */
export type DialResolve = (host: string) => Promise<readonly string[]>;

/** The system resolver: `dns.promises.lookup` with `family: 4`. */
export const systemResolve: DialResolve = async (host) => (await lookup(host, { family: 4, all: true })).map((a) => a.address);

/** The first global unicast IPv4 address of `addresses`, in their order. */
export function pickDialIpv4(addresses: readonly string[]): string | undefined {
  return addresses.find((a) => isIPv4(a) && !SKIPPED.check(a, 'ipv4'));
}

/**
 * The dial address of `host`. Throws `proxy.gateway.resolve`: TRANSIENT when the resolver gives no
 * answer, PROVIDER when it gives only addresses that are not global.
 */
export async function dialAddress(host: string, resolve: DialResolve): Promise<string> {
  let addresses: readonly string[];
  try {
    addresses = await resolve(host);
  } catch (cause) {
    throw new ProxyFault('proxy.gateway.resolve', `The gateway ${host} has no IPv4 address`, 'TRANSIENT', { cause, context: { host } });
  }
  if (addresses.length === 0) {
    throw new ProxyFault('proxy.gateway.resolve', `The gateway ${host} has no IPv4 address`, 'TRANSIENT', { context: { host } });
  }
  const picked = pickDialIpv4(addresses);
  if (picked === undefined) {
    throw new ProxyFault('proxy.gateway.resolve', `The gateway ${host} has no global IPv4 address`, 'PROVIDER', { context: { host, addresses: addresses.length } });
  }
  return picked;
}
