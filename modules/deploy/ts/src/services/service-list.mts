import type { ComposeSettings } from './compose.mts';
import type { FileNode } from './targets.mts';

/** The drivers whose targets run compose services. */
export const COMPOSE_DRIVERS: ReadonlySet<string> = new Set(['compose-ssh', 'digitalocean']);

/**
 * What `lw deploy services` prints: the parsed services of a compose target, each
 * extra with its image and the variable names of its `extraEnv`, the fixed nodes and the pools
 * whose members it does not list. No store value.
 */
export interface ServiceList {
  target: string;
  driver: string;
  nodes: FileNode[];
  pools: string[];
  services: ComposeSettings['services'];
  extras: Record<string, { image: string; env: string[] }>;
}

const byName = <T,>(record: Record<string, T>): Array<[string, T]> => Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1));

export function serviceList(target: string, driver: string, s: ComposeSettings, nodes: FileNode[], pools: string[]): ServiceList {
  const extras = Object.fromEntries(byName(s.extras).map(([name, extra]) => [name, { image: extra.image as string, env: Object.keys(s.extraEnv[name] ?? {}) }]));
  return { target, driver, nodes, pools, services: Object.fromEntries(byName(s.services)), extras };
}

/** The text of `lw deploy services`: one line per service, extra, node and pool. */
export function renderServiceList(list: ServiceList): string[] {
  const lines: string[] = [];
  for (const [name, svc] of byName(list.services)) {
    const fields = [
      name,
      ...(svc.app === undefined ? [] : [svc.process === undefined ? svc.app : `${svc.app}.${svc.process}`]),
      ...(svc.port === undefined ? [] : [`port=${svc.port}`]),
      ...(svc.publish.length === 0 ? [] : [`publish=${svc.publish.join(',')}`]),
      ...(svc.volumes.length === 0 ? [] : [`volumes=${svc.volumes.length}`]),
      ...(svc.health === undefined ? [] : [`health=${svc.health}`]),
      ...(svc.domain === undefined ? [] : [`domain=${svc.domain}`]),
    ];
    lines.push(fields.join(' '));
  }
  for (const [name, extra] of byName(list.extras)) lines.push(`${name} extra image=${extra.image}${extra.env.length > 0 ? ` env=${extra.env.length}` : ''}`);
  for (const n of list.nodes) lines.push(`node ${n.name} host=${n.host} port=${n.port}${n.user ? ` user=${n.user}` : ''}`);
  for (const pool of list.pools) lines.push(`pool ${pool}: members not listed`);
  return lines;
}
