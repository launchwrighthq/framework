import { hostname as machineName } from 'node:os';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { toolConfig, type ToolSpec } from '../../services/process.mts';
import { ReadinessCheck, type ToolDriverDeps, whenReady } from '../../services/readiness.mts';
import { checkHostname, checkPort, OpenTunnels } from '../../services/registry.mts';
import { tailscaleSelf } from '../../services/tailscale.mts';
import { TUNNEL_SPEC_VERSION, type Tunnel, type TunnelDriver, type TunnelInfo, type TunnelOpenOptions } from './contract.mts';

const caddyTailscaleConfig = toolConfig.extend({
  /** The tailscale binary. The driver runs `tailscale status --json` to find this machine's address. */
  binary: z.string().min(1).default('tailscale'),
  /** The time that one admin API call or one tailscale run gets. */
  timeoutMs: z.number().int().positive().default(10_000),
  /**
   * The admin API of the shared Caddy server, reached over the tailnet, such as `http://100.64.0.1:2019`.
   * The URL must not hold a user or a password: errors print the URL, so credentials go in `auth`.
   */
  admin: z.url().refine((u) => !hasUserinfo(u), { message: 'must not hold a user or a password; set auth instead' }),
  /**
   * The credentials of the admin API when a proxy in front of it asks for them: a header
   * (`{ header, value }`, default header `authorization`) or basic auth (`{ username, password }`).
   * Fill the values from secret env keys. The driver never prints them.
   */
  auth: z
    .union([
      z.object({ username: z.string().min(1), password: z.string().min(1) }).strict(),
      z.object({ header: z.string().min(1).default('authorization'), value: z.string().min(1) }).strict(),
    ])
    .optional(),
  /** The Caddy HTTP server that gets the routes (`apps.http.servers.<server>`). */
  server: z.string().min(1).default('srv0'),
  /** The domain of the public hosts: each route answers on `<label>.<domain>`. */
  domain: z.string().min(1),
  /** The machine part of every label. Default: this machine's host name. */
  prefix: z.string().min(1).optional(),
  /** The host that Caddy dials. Default: this machine's tailnet IPv4 address. */
  dialHost: z.string().min(1).optional(),
});

/** What the driver needs from outside. Tests give a recorded `fetch` for the admin API. */
export interface CaddyTailscaleDeps extends ToolDriverDeps {
  fetch?: typeof fetch;
}

/** True when the URL holds a user or a password. A text that is not a URL gives false (`z.url()` refuses it). */
function hasUserinfo(text: string): boolean {
  try {
    const u = new URL(text);
    return u.username !== '' || u.password !== '';
  } catch (err) {
    if (err instanceof TypeError) return false;
    throw err;
  }
}

/** A DNS label: lower case `a-z`, `0-9` and `-`, with no `-` at the ends. */
function label(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * A route on a shared Caddy server that this machine reaches over the tailnet. `open()` puts the
 * route `<label>.<domain> -> <tailnet address>:<port>` at index 0 of the server's routes through the
 * Caddy admin API, and `close()` deletes it by its `@id`. Index 0 puts the route before a catch-all
 * route of the server (a POST appends after it). The label is `<machine>-<name>` with no port, so
 * two machines that run one project never share a route, and a port change keeps the URL. Without
 * a name, the label is `<machine>-<port>`. Each `open()` first deletes a
 * route with the same `@id`, because Caddy refuses a duplicate id and a killed run leaves its route.
 */
export class CaddyTailscaleTunnelDriver extends BaseDriver implements TunnelDriver {
  private readonly cfg: z.infer<typeof caddyTailscaleConfig>;
  private readonly tunnels = new OpenTunnels();
  private readonly readiness: ReadinessCheck;
  private readonly fetch: typeof fetch | undefined;
  /** The origin of the admin API, the only part of it that messages and context show. */
  private readonly adminOrigin: string;
  private readonly authHeaders: Record<string, string>;

  constructor(cfg: Record<string, unknown> = {}, deps: CaddyTailscaleDeps = {}) {
    super('caddy-tailscale', TUNNEL_SPEC_VERSION, ['hostname', 'stable']);
    this.cfg = caddyTailscaleConfig.parse(cfg);
    this.readiness = new ReadinessCheck(this.name, this.cfg.readiness, deps.readiness);
    this.fetch = deps.fetch;
    this.adminOrigin = new URL(this.cfg.admin).origin;
    const auth = this.cfg.auth;
    this.authHeaders =
      auth === undefined
        ? {}
        : 'username' in auth
          ? { authorization: `Basic ${Buffer.from(`${auth.username}:${auth.password}`).toString('base64')}` }
          : { [auth.header]: auth.value };
  }

  async open(port: number, opts?: TunnelOpenOptions): Promise<Tunnel> {
    checkPort(this.name, port);
    checkHostname(this.name, opts, this.supports('hostname'));
    const host = opts?.hostname ?? `${label(`${this.cfg.prefix ?? machineName()}-${opts?.name ?? port}`)}.${this.cfg.domain}`;
    const id = `lw-tunnel-${label(host)}`;
    const dial = `${await this.dialHost()}:${port}`;
    await this.removeRoute(id);
    const route = {
      '@id': id,
      match: [{ host: [host] }],
      handle: [{ handler: 'reverse_proxy', upstreams: [{ dial }] }],
      terminal: true,
    };
    const res = await this.call('PUT', `/config/apps/http/servers/${encodeURIComponent(this.cfg.server)}/routes/0`, route);
    if (!res.ok) throw await this.refused(res, `add the route for ${host}`);
    const url = `https://${host}`;
    return whenReady(this.tunnels.add({ port, url, ...(opts?.name ? { name: opts.name } : {}) }, () => this.removeRoute(id)), this.readiness);
  }

  async status(): Promise<TunnelInfo[]> {
    return this.tunnels.list();
  }

  closeAll(): Promise<void> {
    return this.tunnels.closeAll();
  }

  /** Deletes the route with this `@id`. A route that does not exist (HTTP 404) is not an error. */
  private async removeRoute(id: string): Promise<void> {
    const res = await this.call('DELETE', `/id/${encodeURIComponent(id)}`);
    if (!res.ok && res.status !== 404) throw await this.refused(res, `delete the route ${id}`);
  }

  private async dialHost(): Promise<string> {
    if (this.cfg.dialHost !== undefined) return this.cfg.dialHost;
    const self = await tailscaleSelf(this.spec(['status', '--json']));
    if (self.ipv4 === undefined) {
      throw new LaunchwrightError('tunnel.tailscale.address', `${this.name}: tailscale gives no IPv4 address for this machine. Set dialHost.`, {
        context: { driver: this.name },
      });
    }
    return self.ipv4;
  }

  private async call(method: 'PUT' | 'DELETE', path: string, body?: unknown): Promise<Response> {
    const url = `${this.cfg.admin.replace(/\/+$/, '')}${path}`;
    const doFetch = this.fetch ?? globalThis.fetch;
    try {
      return await doFetch(url, {
        method,
        // A 3xx is never followed, so the auth header reaches no other host. Callers refuse it.
        redirect: 'manual',
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
        // Node fetch sends `Sec-Fetch-Mode: cors`, and Caddy then refuses a request with no Origin
        // (HTTP 403). The admin origin is in Caddy's default allow list.
        headers: { origin: this.adminOrigin, ...this.authHeaders, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (err) {
      throw new LaunchwrightError('tunnel.caddy.unreachable', `${this.name}: cannot reach the Caddy admin API at ${this.adminOrigin} (${method} ${path}).`, {
        cause: err,
        context: { driver: this.name, admin: this.adminOrigin, method, path },
      });
    }
  }

  /** `tunnel.caddy.refused` with the HTTP status and the `error` text of the Caddy response. */
  private async refused(res: Response, what: string): Promise<LaunchwrightError> {
    const text = await res.text();
    let reason = text.trim();
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === 'string') reason = parsed.error;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
    }
    return new LaunchwrightError('tunnel.caddy.refused', `${this.name}: the Caddy admin API refused to ${what} (HTTP ${res.status}): ${reason.slice(0, 500)}`, {
      context: { driver: this.name, admin: this.adminOrigin, status: res.status },
    });
  }

  private spec(args: string[]): ToolSpec {
    return { driver: this.name, binary: this.cfg.binary, args, env: this.cfg.env, timeoutMs: this.cfg.timeoutMs };
  }
}
