import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { runTool, toolConfig, type ToolSpec } from '../../services/process.mts';
import { ReadinessCheck, type ToolDriverDeps, whenReady } from '../../services/readiness.mts';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { tailscaleSelf, tailscaleServe } from '../../services/tailscale.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

const tailscaleConfig = toolConfig.extend({
  binary: z.string().min(1).default('tailscale'),
  /** The HTTPS ports on the tailnet name. Each open tunnel takes the next free one. */
  httpsPorts: z.array(z.number().int().min(1).max(65535)).min(1).default([443, 8443, 10000]),
  /** True uses `tailscale funnel` (public), false uses `tailscale serve` (tailnet only). */
  funnel: z.boolean().default(false),
});

/**
 * Tailscale Serve (or Funnel) through the `tailscale` binary. The URL is the machine's tailnet
 * name, so it stays the same across runs. `open()` runs
 * `tailscale serve --bg --https=<httpsPort> http://127.0.0.1:<port>`; `close()` turns that port off.
 */
export class TailscaleTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof tailscaleConfig>;
  private readonly tunnels = new OpenTunnels();
  private readonly used = new Set<number>();
  private readonly readiness: ReadinessCheck;

  constructor(cfg: Record<string, unknown> = {}, deps: ToolDriverDeps = {}) {
    super('tailscale', TUNNEL_SPEC_VERSION, ['stable']);
    this.cfg = tailscaleConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const httpsPort = this.cfg.httpsPorts.find((p) => !this.used.has(p));
    if (httpsPort === undefined) {
      throw new LaunchwrightError(
        'tunnel.tailscale.ports',
        `tailscale has no free HTTPS port: ${this.cfg.httpsPorts.join(', ')} are in use. Add ports to tunnel.drivers.tailscale.httpsPorts.`,
        { context: { driver: this.name, httpsPorts: this.cfg.httpsPorts } },
      );
    }
    this.used.add(httpsPort);
    try {
      const self = await tailscaleSelf(this.spec(['status', '--json']));
      const host = self.dnsName;
      await tailscaleServe(this.spec([this.mode(), '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${port}`]));
      const url = httpsPort === 443 ? `https://${host}` : `https://${host}:${httpsPort}`;
      const stop = async (): Promise<void> => {
        await runTool(this.spec([this.mode(), `--https=${httpsPort}`, 'off']));
        this.used.delete(httpsPort);
      };
      // A serve URL is a tailnet name, which public DNS does not hold: the check pins the tailnet address.
      const pin = this.cfg.funnel ? undefined : self.ipv4;
      return await whenReady(this.tunnels.add({ port, url, ...(opts?.name ? { name: opts.name } : {}) }, stop), this.readiness, pin);
    } catch (err) {
      this.used.delete(httpsPort);
      throw err;
    }
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  private mode(): 'serve' | 'funnel' {
    return this.cfg.funnel ? 'funnel' : 'serve';
  }

  private spec(args: string[]): ToolSpec {
    return { driver: this.name, binary: this.cfg.binary, args, env: this.cfg.env, timeoutMs: this.cfg.timeoutMs };
  }
}
