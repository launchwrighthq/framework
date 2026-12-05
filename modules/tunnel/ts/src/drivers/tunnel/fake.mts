import { BaseDriver, z } from '@launchwrighthq/kernel';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

export const fakeConfig = z.strictObject({
  /** The domain of the URLs that the fake gives: `https://<name>-<port>.<domain>`. */
  domain: z.string().min(1).default('tunnel.test'),
});

/**
 * A tunnel driver for tests. It starts no process and gives `https://<name>-<port>.<domain>`.
 * `drop(port)` ends the tunnels of a port as an exiting tool does. A later open of that port gives
 * `https://<name>-<port>-<n>.<domain>` after the n-th drop, so a reopen gets a new URL.
 */
export class FakeTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof fakeConfig>;
  private readonly tunnels = new OpenTunnels();
  private readonly enders = new Map<number, Array<() => void>>();
  private readonly drops = new Map<number, number>();

  constructor(cfg: Record<string, unknown> = {}) {
    super('fake', TUNNEL_SPEC_VERSION, ['hostname', 'stable']);
    this.cfg = fakeConfig.parse(cfg);
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const drops = this.drops.get(port) ?? 0;
    const url = opts?.hostname ? `https://${opts.hostname}` : `https://${opts?.name ?? 'fake'}-${port}${drops > 0 ? `-${drops}` : ''}.${this.cfg.domain}`;
    const ended = new Promise<void>((resolve) => this.enders.set(port, [...(this.enders.get(port) ?? []), resolve]));
    return this.tunnels.add({ port, url, ...(opts?.name ? { name: opts.name } : {}) }, async () => undefined, ended);
  }

  /** Ends each open tunnel of `port` as if its tool exited. */
  drop(port: number): void {
    const enders = this.enders.get(port) ?? [];
    this.enders.delete(port);
    this.drops.set(port, (this.drops.get(port) ?? 0) + 1);
    for (const end of enders) end();
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }
}
