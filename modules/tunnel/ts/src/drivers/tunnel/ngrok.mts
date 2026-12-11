import { BaseDriver, z } from '@launchwrighthq/kernel';
import { hostFacts } from '../../services/host.mts';
import type { Platform } from '../../services/platform.mts';
import { startTool, targetAddress, toolConfig, type ToolSpec, toolTimes } from '../../services/process.mts';
import { ReadinessCheck, whenReady } from '../../services/readiness.mts';
import type { ToolDriverDeps } from '../../services/tool-deps.mts';
import { checkHostname, checkPort, OpenTunnels, warnPublic } from '../../services/registry.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

export const ngrokConfig = toolConfig.extend({
  binary: z.string().min(1).default('ngrok'),
  /** The ngrok authtoken. The driver passes it as `NGROK_AUTHTOKEN` and redacts it from errors. */
  authtoken: z.string().min(1).optional(),
  /** A fixed public hostname, such as the account's static domain. */
  hostname: z.string().min(1).optional(),
  /** The tunnels that one account holds at a time. A dev run with more ngrok tunnels fails before a tool starts. */
  maxTunnels: z.number().int().positive().default(1),
});

/** One line of `ngrok --log-format json`. */
const logLine = z.looseObject({ lvl: z.string().optional(), msg: z.string().optional(), url: z.string().optional(), err: z.string().optional() });

function parse(line: string): z.infer<typeof logLine> | undefined {
  if (!line.startsWith('{')) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch (err) {
    if (err instanceof SyntaxError) return undefined;
    throw err;
  }
  const r = logLine.safeParse(raw);
  return r.success ? r.data : undefined;
}

/**
 * ngrok through the `ngrok` binary: `ngrok http <targetHost>:<port> --log stdout --log-format json`.
 * The URL comes from the `started tunnel` log line. A log line at level `eror` or `crit` goes into
 * the error message when ngrok exits first.
 */
export class NgrokTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof ngrokConfig>;
  private readonly tunnels = new OpenTunnels();
  private readonly readiness: ReadinessCheck;
  private readonly warn: ((line: string) => void) | undefined;
  private readonly platform: Platform;

  constructor(cfg: Record<string, unknown> = {}, deps: ToolDriverDeps = {}) {
    super('ngrok', TUNNEL_SPEC_VERSION, ['hostname']);
    this.cfg = ngrokConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
    this.warn = deps.warn;
    this.platform = (deps.host ?? hostFacts()).platform;
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const hostname = opts?.hostname ?? this.cfg.hostname;
    const args = ['http', targetAddress(this.cfg.targetHost, port), '--log', 'stdout', '--log-format', 'json'];
    if (hostname !== undefined) args.push('--url', `https://${hostname}`);
    const { url, proc } = await startTool(this.spec(args), {
      match: (line, stream) => {
        if (stream !== 'stdout') return undefined;
        const entry = parse(line);
        return entry?.msg === 'started tunnel' && entry.url?.startsWith('https://') ? entry.url : undefined;
      },
      note: (line, stream) => {
        if (stream !== 'stdout') return undefined;
        const entry = parse(line);
        if (entry?.lvl !== 'eror' && entry?.lvl !== 'crit') return undefined;
        return `${entry.msg ?? 'error'}: ${(entry.err ?? '').replace(/\s+/g, ' ').trim()}`;
      },
    });
    const tunnel = await whenReady(this.tunnels.add({ port, url, pid: proc.pid, ...(opts?.name ? { name: opts.name } : {}) }, () => proc.stop(), proc.exit), this.readiness);
    return warnPublic(this.name, port, tunnel, this.warn);
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  private spec(args: string[]): ToolSpec {
    const env = { ...this.cfg.env, ...(this.cfg.authtoken ? { NGROK_AUTHTOKEN: this.cfg.authtoken } : {}) };
    return { driver: this.name, binary: this.cfg.binary, args, env, timeoutMs: this.cfg.timeoutMs, platform: this.platform, ...toolTimes(this.cfg) };
  }
}
