import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { devTailnetRoot, instanceSocket, requireSocket } from '../../services/instance.mts';
import { runTool, toolConfig, type ToolSpec, toolTimes } from '../../services/process.mts';
import { ReadinessCheck, type ToolDriverDeps, whenReady } from '../../services/readiness.mts';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { tailscaleSelf, tailscaleServe } from '../../services/tailscale.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

export const tailscaleConfig = toolConfig.extend({
  binary: z.string().min(1).default('tailscale'),
  /** The HTTPS ports on the tailnet name. Each open tunnel of one tailscaled takes the next free one. */
  httpsPorts: z.array(z.number().int().min(1).max(65535)).min(1).default([443, 8443, 10000]),
  /** True uses `tailscale funnel` (public), false uses `tailscale serve` (tailnet only). */
  funnel: z.boolean().default(false),
  /** The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale`. */
  tailnetDir: z.string().min(1).optional(),
});

/** The tailscaled of one tunnel: the system one (no socket), or an instance socket. */
interface Daemon {
  socket: string | undefined;
  instance: string | undefined;
}

/** A user-space instance has no TUN device, so this machine has no route to its tailnet address. */
const NO_CHECK = new ReadinessCheck('tailscale', 'off');

/**
 * Tailscale Serve (or Funnel) through the `tailscale` binary. The URL is the tailnet name of the
 * tailscaled, so it stays the same across runs. `open()` runs
 * `tailscale serve --bg --https=<httpsPort> http://127.0.0.1:<port>`; `close()` turns that port off.
 * With `instance` or `socket`, every call of the tunnel carries `--socket <path>`.
 */
export class TailscaleTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof tailscaleConfig>;
  private readonly tunnels = new OpenTunnels();
  /** The HTTPS ports in use, per socket. The key `''` is the system tailscaled. */
  private readonly used = new Map<string, Set<number>>();
  private readonly readiness: ReadinessCheck;

  constructor(cfg: Record<string, unknown> = {}, deps: ToolDriverDeps = {}) {
    super('tailscale', TUNNEL_SPEC_VERSION, ['stable']);
    this.cfg = tailscaleConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const daemon = await this.daemon(opts);
    const used = this.portsOf(daemon);
    const httpsPort = this.cfg.httpsPorts.find((p) => !used.has(p));
    if (httpsPort === undefined) {
      throw new LaunchwrightError(
        'tunnel.tailscale.ports',
        `tailscale has no free HTTPS port: ${this.cfg.httpsPorts.join(', ')} are in use. Add ports to tunnel.drivers.tailscale.httpsPorts.`,
        { context: { driver: this.name, httpsPorts: this.cfg.httpsPorts } },
      );
    }
    used.add(httpsPort);
    try {
      const fix = daemon.instance === undefined ? undefined : `Log in the tailscaled of instance ${daemon.instance} with tailscale up.`;
      const self = await tailscaleSelf(this.spec(daemon, ['status', '--json']), fix);
      const host = self.dnsName;
      await tailscaleServe(this.spec(daemon, [this.mode(), '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${port}`]));
      const url = httpsPort === 443 ? `https://${host}` : `https://${host}:${httpsPort}`;
      const stop = async (): Promise<void> => {
        await runTool(this.spec(daemon, [this.mode(), `--https=${httpsPort}`, 'off']));
        used.delete(httpsPort);
      };
      // A serve URL is a tailnet name, which public DNS does not hold: the check pins the tailnet address.
      const pin = this.cfg.funnel ? undefined : self.ipv4;
      const check = daemon.socket === undefined ? this.readiness : NO_CHECK;
      return await whenReady(this.tunnels.add({ port, url, ...(opts?.name ? { name: opts.name } : {}) }, stop), check, pin);
    } catch (err) {
      used.delete(httpsPort);
      throw err;
    }
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  /** The tailscaled of `opts`. Throws `tunnel.tailscale.socket` when its socket does not exist. */
  private async daemon(opts: TunnelOpenOptions | undefined): Promise<Daemon> {
    const instance = opts?.instance;
    const socket = opts?.socket ?? (instance === undefined ? undefined : instanceSocket(this.name, instance, this.cfg.tailnetDir ?? devTailnetRoot()));
    if (socket !== undefined) await requireSocket(this.name, socket, instance);
    return { socket, instance };
  }

  private portsOf(daemon: Daemon): Set<number> {
    const key = daemon.socket ?? '';
    let set = this.used.get(key);
    if (set === undefined) {
      set = new Set();
      this.used.set(key, set);
    }
    return set;
  }

  private mode(): 'serve' | 'funnel' {
    return this.cfg.funnel ? 'funnel' : 'serve';
  }

  private spec(daemon: Daemon, args: string[]): ToolSpec {
    const all = daemon.socket === undefined ? args : ['--socket', daemon.socket, ...args];
    return { driver: this.name, binary: this.cfg.binary, args: all, env: this.cfg.env, timeoutMs: this.cfg.timeoutMs, ...toolTimes(this.cfg) };
  }
}
