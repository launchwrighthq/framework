// What a compose service needs of its host: the private addresses that publish
// its port and the host paths and named volumes that it mounts. The prepare step checks both on
// each node before the pull.
import { isIP } from 'node:net';
import { z } from '@launchwrighthq/kernel';

/** One mount of a compose service. */
export const composeMount = z.object({
  /** An absolute host path, or a name of the target's `volumes` table. */
  source: z.string().min(1),
  /** An absolute path in the container. */
  target: z.string().startsWith('/'),
  /** A writable mount says `readOnly = false`. */
  readOnly: z.boolean().default(true),
});
export type ComposeMount = z.infer<typeof composeMount>;

/** True for an address that publishes on every interface: `0.0.0.0`, `::` and its long forms. */
function wildcard(ip: string): boolean {
  return isIP(ip) === 4 ? ip === '0.0.0.0' : ip.split(':').every((group) => /^0*$/.test(group));
}

/**
 * The private addresses that publish the port of a service beside `127.0.0.1`. A wildcard is
 * refused: Docker writes its own firewall rules, so a host firewall does not stop the port.
 */
export const publishList = z
  .array(z.string())
  .default([])
  .superRefine((ips, ctx) => {
    const seen = new Set<string>();
    for (const ip of ips) {
      const key = ip.toLowerCase();
      if (isIP(ip) === 0) ctx.addIssue({ code: 'custom', message: `${ip} is not an IPv4 or IPv6 address` });
      else if (wildcard(ip)) ctx.addIssue({ code: 'custom', message: `${ip} publishes on every address; a public port goes through domain and Caddy` });
      else if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `${ip} is listed twice` });
      seen.add(key);
    }
  });

/** The part of a compose service that this file reads. */
interface HostBound {
  port?: number | undefined;
  /** The host port of the published ports. `false`: none. Unset: the container port. */
  hostPort?: number | false | undefined;
  publish: string[];
  volumes: ComposeMount[];
}

/** True for a mount source that is a host path. Any other source is a named volume. */
export function isHostPath(source: string): boolean {
  return source.startsWith('/');
}

/** The port of the node that reaches the service: `hostPort`, else the container port. Undefined: the service publishes none. */
export function hostPortOf(svc: Pick<HostBound, 'port' | 'hostPort'>): number | undefined {
  if (svc.port === undefined || svc.hostPort === false) return undefined;
  return svc.hostPort ?? svc.port;
}

/** The `ports` of a service: `127.0.0.1:<host port>:<port>`, then one entry per publish address. None with `hostPort = false`. */
export function portsOf(svc: HostBound): string[] {
  const host = hostPortOf(svc);
  if (host === undefined || svc.port === undefined) return [];
  return [`127.0.0.1:${host}:${svc.port}`, ...svc.publish.map((ip) => `${isIP(ip) === 6 ? `[${ip}]` : ip}:${host}:${svc.port}`)];
}

/** The services that publish the same address and host port, as `address:port` with the names. */
export function publishClashes(services: Record<string, HostBound>): string[] {
  const owners = new Map<string, string[]>();
  for (const [name, svc] of Object.entries(services)) {
    const host = hostPortOf(svc);
    if (host === undefined) continue;
    for (const address of ['127.0.0.1', ...svc.publish.map((ip) => ip.toLowerCase())]) owners.set(`${address}:${host}`, [...(owners.get(`${address}:${host}`) ?? []), name]);
  }
  return [...owners].filter(([, names]) => names.length > 1).map(([key, names]) => `${key} (${names.join(', ')})`);
}

/** The Compose long form of each mount. A bind never creates a missing host path. */
export function mountsOf(svc: HostBound): Record<string, unknown>[] {
  return svc.volumes.map((m) =>
    isHostPath(m.source)
      ? { type: 'bind', source: m.source, target: m.target, read_only: m.readOnly, bind: { create_host_path: false } }
      : { type: 'volume', source: m.source, target: m.target, read_only: m.readOnly },
  );
}

/** Each publish address of the services, with its service. */
export function publishAddresses(services: Record<string, HostBound>): Array<{ service: string; address: string }> {
  return Object.entries(services).flatMap(([service, svc]) => svc.publish.map((address) => ({ service, address })));
}

/** The host paths that the services mount, sorted, without repeats. */
export function hostPaths(services: Record<string, HostBound>): string[] {
  return [...new Set(Object.values(services).flatMap((svc) => svc.volumes.map((m) => m.source).filter(isHostPath)))].sort();
}

/** The command that lists the addresses of a node, one interface address per line. */
export const ADDRESSES_COMMAND = 'ip -o addr show';

/** The addresses in the output of `ip -o addr show`, in lower case. */
export function parseAddresses(text: string): Set<string> {
  return new Set([...text.matchAll(/\binet6?\s+([0-9A-Fa-f.:]+)/g)].map((m) => (m[1] as string).toLowerCase()));
}
