import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { type DaemonLease, DaemonLeases } from '../../services/daemon.mts';
import type { HostFacts } from '../../services/host.mts';
import { addCommand, devTailnetRoot, type InstanceRef, instanceRef, requireSocket } from '../../services/instance.mts';
import { ensureDaemon, type TailnetTools, tailnetTools } from '../../services/instance-daemon.mts';
import { MACHINE_DEFAULTS, TAILNET_SUFFIX } from '../../services/machine-file.mts';
import { runTool, targetUrl, toolConfig, type ToolSpec, toolTimes } from '../../services/process.mts';
import { ReadinessCheck, whenReady } from '../../services/readiness.mts';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { busyHandler, CONNECT_MS, handlerAction, type HandlerTarget, handlerTarget, portListens } from '../../services/serve-handler.mts';
import { requireTailnet } from '../../services/tailnet-check.mts';
import { tailscaleSelf, tailscaleServe } from '../../services/tailscale.mts';
import type { ToolDriverDeps } from '../../services/tool-deps.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

/** The time that `open()` waits for the backend of a daemon that it starts: the default of key `daemonTimeoutMs`. */
const DAEMON_TIMEOUT_MS = 30_000;

export const tailscaleConfig = toolConfig.extend({
  binary: z.string().min(1).default('tailscale'),
  /** The daemon binary of an instance: a name on `PATH`, or a path. */
  daemonBinary: z.string().min(1).default('tailscaled'),
  /** The time that `open()` waits for backend state `Running` of a daemon that it starts. */
  daemonTimeoutMs: z.number().int().positive().default(DAEMON_TIMEOUT_MS),
  /** The time that one connect to the local target of an old Serve handler gets, to see if a program listens there. */
  handlerConnectMs: z.number().int().positive().default(CONNECT_MS),
  /** The HTTPS ports on the tailnet name. Each open tunnel of one tailscaled takes the next free one. */
  httpsPorts: z.array(z.number().int().min(1).max(65535)).min(1).default([443, 8443, 10000]),
  /** True uses `tailscale funnel` (public), false uses `tailscale serve` (tailnet only). */
  funnel: z.boolean().default(false),
  /** The folder of the dev tailnet instances. Default: `DEV_TAILNET_DIR`, else `${XDG_STATE_HOME:-~/.local/state}/dev-tailscale` (`%LOCALAPPDATA%\dev-tailscale` on Windows). */
  tailnetDir: z.string().min(1).optional(),
  /** The named pipe prefix of an instance on Windows. A dev run sets it from machine key `pipePrefix`. */
  pipePrefix: z.string().min(1).default(MACHINE_DEFAULTS.pipePrefix),
  /** The MagicDNS suffix of the dev tailnet. A dev run sets it from machine key `tailnet`. An instance on another tailnet does not serve. */
  tailnet: z.string().regex(TAILNET_SUFFIX).optional(),
});

/** The command that the fix of an instance on another tailnet names: it runs in any folder. */
const MACHINE_COMMAND = 'lw-tailnet';

/** The tailscaled of one tunnel: the system one (no socket), a socket that the caller named, or an instance. */
interface Daemon {
  socket: string | undefined;
  instance: string | undefined;
  /** The use of the daemon of an instance. `release()` stops a daemon that this driver started. */
  lease: DaemonLease | undefined;
}

/** A user-space instance has no TUN device, so this machine has no route to its tailnet address. */
const NO_CHECK = new ReadinessCheck('tailscale', 'off');

/**
 * Tailscale Serve (or Funnel) through the `tailscale` binary. The URL is the tailnet name of the
 * tailscaled, so it stays the same across runs. `open()` runs
 * `tailscale serve --bg --https=<httpsPort> http://<targetHost>:<port>`; `close()` turns that port off.
 * With `instance` or `socket`, every call of the tunnel carries `--socket <endpoint>`. With
 * `instance`, `open()` starts the tailscaled when none answers, and `close()` stops that one.
 */
export class TailscaleTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof tailscaleConfig>;
  private readonly tunnels = new OpenTunnels();
  /** The HTTPS ports in use, per endpoint. The key `''` is the system tailscaled. */
  private readonly used = new Map<string, Set<number>>();
  private readonly leases = new DaemonLeases();
  private readonly readiness: ReadinessCheck;
  private readonly host: HostFacts;
  private readonly tools: TailnetTools;
  private readonly listens: (target: HandlerTarget) => Promise<boolean>;

  constructor(cfg: Record<string, unknown>, deps: ToolDriverDeps) {
    super('tailscale', TUNNEL_SPEC_VERSION, ['stable']);
    this.cfg = tailscaleConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
    this.host = deps.host;
    this.tools = tailnetTools(this.cfg, this.host.platform);
    this.listens = deps.listens ?? ((target) => portListens(target, this.cfg.handlerConnectMs));
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const daemon = await this.daemon(opts);
    const used = this.portsOf(daemon);
    const httpsPort = this.cfg.httpsPorts.find((p) => !used.has(p));
    try {
      if (httpsPort === undefined) {
        throw new LaunchwrightError(
          'tunnel.tailscale.ports',
          `tailscale has no free HTTPS port: ${this.cfg.httpsPorts.join(', ')} are in use. Add ports to tunnel.drivers.tailscale.httpsPorts.`,
          { context: { driver: this.name, httpsPorts: this.cfg.httpsPorts } },
        );
      }
      used.add(httpsPort);
      return await this.serve(daemon, port, httpsPort, opts?.name);
    } catch (err) {
      if (httpsPort !== undefined) used.delete(httpsPort);
      await daemon.lease?.release();
      throw err;
    }
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  /** Serves `port` on `httpsPort` of `daemon` and gives the tunnel. Its close turns the port off, then releases the daemon. */
  private async serve(daemon: Daemon, port: number, httpsPort: number, name: string | undefined): Promise<Tunnel> {
    const fix = daemon.instance === undefined ? undefined : `Run "${addCommand(daemon.instance)}".`;
    const self = await tailscaleSelf(this.spec(daemon, ['status', '--json']), fix);
    if (daemon.instance !== undefined) requireTailnet(MACHINE_COMMAND, daemon.instance, self.suffix, this.cfg.tailnet);
    await this.clearHandler(daemon, port, httpsPort);
    await tailscaleServe(this.spec(daemon, [this.mode(), '--bg', `--https=${httpsPort}`, targetUrl(this.cfg.targetHost, port)]));
    const url = httpsPort === 443 ? `https://${self.dnsName}` : `https://${self.dnsName}:${httpsPort}`;
    const stop = async (): Promise<void> => {
      try {
        // A daemon that this driver started and that is gone took its handler with it.
        if (!daemon.lease?.gone()) await runTool(this.spec(daemon, [this.mode(), `--https=${httpsPort}`, 'off']));
      } finally {
        this.portsOf(daemon).delete(httpsPort);
        await daemon.lease?.release();
      }
    };
    const info: TunnelInfo = { port, url, ...(daemon.lease?.pid === undefined ? {} : { pid: daemon.lease.pid }), ...(name ? { name } : {}) };
    // A serve URL is a tailnet name, which public DNS does not hold: the check pins the tailnet address.
    const pin = this.cfg.funnel ? undefined : self.ipv4;
    const check = daemon.socket === undefined ? this.readiness : NO_CHECK;
    return whenReady(this.tunnels.add(info, stop, daemon.lease?.exit), check, pin);
  }

  /**
   * Reads the Serve handler of `httpsPort` before the serve. A handler of another local port goes
   * when nothing listens there. With a listener it throws `tunnel.tailscale.busy`.
   */
  private async clearHandler(daemon: Daemon, port: number, httpsPort: number): Promise<void> {
    const out = await runTool(this.spec(daemon, ['serve', 'status', '--json']));
    const target = handlerTarget(out, httpsPort, this.name);
    const action = await handlerAction(target, port, this.listens);
    if (action === 'serve' || target === undefined) return;
    const where = daemon.instance !== undefined ? `instance ${daemon.instance}` : daemon.socket !== undefined ? `the tailscaled at ${daemon.socket}` : 'the system tailscaled';
    if (action === 'busy') throw busyHandler(this.name, where, httpsPort, target);
    await runTool(this.spec(daemon, [this.mode(), `--https=${httpsPort}`, 'off']));
  }

  /**
   * The tailscaled of `opts`. An instance gets its daemon: one that answers, else a new one.
   * Throws `tunnel.tailscale.socket` for an instance with no state folder and for a socket that does not exist.
   */
  private async daemon(opts: TunnelOpenOptions | undefined): Promise<Daemon> {
    const instance = opts?.instance;
    if (opts?.socket !== undefined) {
      if (this.host.platform !== 'win32') await requireSocket(this.name, opts.socket);
      return { socket: opts.socket, instance, lease: undefined };
    }
    if (instance === undefined) return { socket: undefined, instance, lease: undefined };
    const ref = this.ref(instance);
    const lease = await this.leases.acquire(ref.endpoint, () => ensureDaemon(ref, this.tools, { platform: this.host.platform, goal: 'running', driver: this.name, lockWaitMs: 2 * this.cfg.daemonTimeoutMs }));
    return { socket: ref.endpoint, instance, lease };
  }

  private ref(instance: string): InstanceRef {
    const root = this.cfg.tailnetDir ?? devTailnetRoot(this.host.env, this.host.home, this.host.platform);
    return instanceRef({ platform: this.host.platform, root, pipePrefix: this.cfg.pipePrefix }, instance, this.name);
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
    return { driver: this.name, binary: this.cfg.binary, args: all, env: this.cfg.env, timeoutMs: this.cfg.timeoutMs, platform: this.host.platform, ...toolTimes(this.cfg) };
  }
}
