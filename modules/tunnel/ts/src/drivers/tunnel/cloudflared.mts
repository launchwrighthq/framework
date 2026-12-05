import { BaseDriver, z } from '@launchwrighthq/kernel';
import { startTool, toolConfig, type ToolSpec } from '../../services/process.mts';
import { ReadinessCheck, type ToolDriverDeps, whenReady } from '../../services/readiness.mts';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

/** Strict: an unknown key, such as `hostname` or `tunnel`, fails boot. */
const cloudflaredConfig = toolConfig
  .extend({
    binary: z.string().min(1).default('cloudflared'),
  })
  .strict();

/**
 * The URL of a quick tunnel in cloudflared's log. `api.trycloudflare.com` is the service that mints
 * quick tunnels, and an error line names it, so it is never a tunnel URL.
 */
const QUICK_URL = /https:\/\/(?!api\.)[a-z0-9][a-z0-9-]*\.trycloudflare\.com/;

/**
 * A Cloudflare quick tunnel through the `cloudflared` binary. It never opens a named tunnel.
 * `cloudflared tunnel --url http://127.0.0.1:<port>` gives a random `*.trycloudflare.com` URL and
 * needs no account. A fixed hostname gives `tunnel.hostname.unsupported`.
 */
export class CloudflaredTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof cloudflaredConfig>;
  private readonly tunnels = new OpenTunnels();
  private readonly readiness: ReadinessCheck;

  constructor(cfg: Record<string, unknown> = {}, deps: ToolDriverDeps = {}) {
    super('cloudflared', TUNNEL_SPEC_VERSION, []);
    this.cfg = cloudflaredConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const { url, proc } = await startTool(this.spec(['tunnel', '--url', `http://127.0.0.1:${port}`]), {
      match: (line) => QUICK_URL.exec(line)?.[0],
    });
    return whenReady(this.tunnels.add({ port, url, pid: proc.pid, ...(opts?.name ? { name: opts.name } : {}) }, () => proc.stop(), proc.exit), this.readiness);
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  private spec(args: string[]): ToolSpec {
    return { driver: this.name, binary: this.cfg.binary, args, env: this.cfg.env, timeoutMs: this.cfg.timeoutMs };
  }
}
