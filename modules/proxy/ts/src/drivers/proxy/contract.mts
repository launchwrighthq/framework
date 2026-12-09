import { inspect } from 'node:util';
import { type Driver, LaunchwrightError } from '@launchwrighthq/kernel';

/** The version of the ProxyProvider interface. A breaking change bumps it. */
export const PROXY_SPEC_VERSION = '1';

/**
 * What a failed probe or a failed call affects.
 * - `SESSION`: this one proxy or session. The pool bans the exit for the task.
 * - `PROVIDER`: the whole provider account (a refused account, no balance, a dead gateway). The
 *   circuit breaker skips the profile for `cooldownMs`.
 * - `TRANSIENT`: nothing is known. Try again later.
 */
export type FaultScope = 'SESSION' | 'PROVIDER' | 'TRANSIENT';
export const FAULT_SCOPES: readonly FaultScope[] = ['SESSION', 'PROVIDER', 'TRANSIENT'];

export type ProxyScheme = 'http' | 'https' | 'socks5';
export const PROXY_SCHEMES: readonly ProxyScheme[] = ['http', 'https', 'socks5'];

/**
 * Optional abilities of a proxy provider.
 * - `inventory`: `inventory()` lists the static proxies of the account.
 * - `country`: `lease()` honors `opts.country`.
 * - `rotate`: `rotate()` gives the same endpoint a new exit address.
 * - `replace`: `replace()` asks the provider to swap proxies for new ones.
 */
export type ProxyCapability = 'inventory' | 'country' | 'rotate' | 'replace';
export const PROXY_CAPABILITIES: readonly ProxyCapability[] = ['inventory', 'country', 'rotate', 'replace'];

/** The text that replaces a password in a URL, a log line or an error. */
export const MASK = '***';

export interface ProxyFields {
  /** Unique inside one profile. */
  id: string;
  /** The profile that gave the proxy. */
  profile: string;
  /** The driver kind of the profile, for example `webshare`. */
  driver: string;
  scheme: ProxyScheme;
  host: string;
  port: number;
  username?: string;
  password?: string;
  /** ISO 3166-1 alpha-2, upper case. */
  country?: string;
  /** The public address that traffic leaves from, when the provider tells it. A probe compares it. */
  exitIp?: string;
}

function hostPart(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

/**
 * One proxy address. The password is a private field: `JSON.stringify`, the logger, spread and
 * `util.inspect` never show it. `url()` gives it to a client; `redactedUrl()` is for logs.
 */
export class ProxyEndpoint {
  readonly id: string;
  readonly profile: string;
  readonly driver: string;
  readonly scheme: ProxyScheme;
  readonly host: string;
  readonly port: number;
  readonly username?: string;
  readonly country?: string;
  readonly exitIp?: string;
  readonly #password?: string | undefined;

  constructor(f: ProxyFields) {
    if (!PROXY_SCHEMES.includes(f.scheme)) {
      throw new LaunchwrightError('proxy.endpoint.invalid', `Unknown proxy scheme "${String(f.scheme)}"`, { context: { profile: f.profile } });
    }
    if (!f.host || !Number.isInteger(f.port) || f.port < 1 || f.port > 65535) {
      throw new LaunchwrightError('proxy.endpoint.invalid', `Proxy ${f.profile}/${f.id} needs a host and a port 1 to 65535`, {
        context: { profile: f.profile, id: f.id },
      });
    }
    this.id = f.id;
    this.profile = f.profile;
    this.driver = f.driver;
    this.scheme = f.scheme;
    this.host = f.host;
    this.port = f.port;
    if (f.username !== undefined) this.username = f.username;
    if (f.country !== undefined) this.country = f.country.toUpperCase();
    if (f.exitIp !== undefined) this.exitIp = f.exitIp;
    this.#password = f.password;
  }

  /** The password. Give it only to a client; never log it. */
  get password(): string | undefined {
    return this.#password;
  }

  /** The proxy URL with the credentials, for a client. Never log it. */
  url(): string {
    return this.format(this.#password);
  }

  /** The proxy URL with the password replaced by `***`, for logs and errors. */
  redactedUrl(): string {
    return this.format(this.#password === undefined ? undefined : MASK);
  }

  /** A copy with some fields changed. */
  with(changes: Partial<ProxyFields>): ProxyEndpoint {
    return new ProxyEndpoint({ ...this.fields(), ...changes });
  }

  /** Every field, the password included. */
  fields(): ProxyFields {
    return {
      id: this.id,
      profile: this.profile,
      driver: this.driver,
      scheme: this.scheme,
      host: this.host,
      port: this.port,
      ...(this.username !== undefined ? { username: this.username } : {}),
      ...(this.#password !== undefined ? { password: this.#password } : {}),
      ...(this.country !== undefined ? { country: this.country } : {}),
      ...(this.exitIp !== undefined ? { exitIp: this.exitIp } : {}),
    };
  }

  toJSON(): Record<string, unknown> {
    return { ...this.fields(), ...(this.#password !== undefined ? { password: MASK } : {}) };
  }

  [inspect.custom](): string {
    return `ProxyEndpoint(${this.profile}/${this.id} ${this.redactedUrl()})`;
  }

  private format(password: string | undefined): string {
    const user = this.username !== undefined ? encodeURIComponent(this.username) : '';
    const pass = password === undefined ? '' : `:${password === MASK ? MASK : encodeURIComponent(password)}`;
    const auth = user || pass ? `${user}${pass}@` : '';
    return `${this.scheme}://${auth}${hostPart(this.host)}:${this.port}`;
  }
}

/** A proxy given to one identity. */
export interface Lease {
  /** Unique inside one profile. */
  id: string;
  profile: string;
  identity: string;
  /** A sticky lease keeps one exit for its life; a rotating lease may change it per request. */
  sticky: boolean;
  proxy: ProxyEndpoint;
  createdAt: Date;
  /** After this time the provider ends the session. */
  expiresAt?: Date;
}

export interface LeaseOptions {
  /** ISO 3166-1 alpha-2. Needs the capability `country`. */
  country?: string;
  /** Proxy ids that the lease must not use, for example the proxy of a rebind. */
  exclude?: readonly string[];
}

/** One lease request. A sticky lease keeps its proxy for the identity; a rotating one does not. */
export interface LeaseRequest extends LeaseOptions {
  sticky: boolean;
}

export interface ProbeResult {
  ok: boolean;
  /** Set when `ok` is false. */
  fault?: FaultScope;
  /** The exit address that the probe saw. */
  exitIp?: string;
  /** The exit country, when the probe target names one. ISO 3166-1 alpha-2, upper case. */
  country?: string;
  /** A short reason without secrets. */
  reason?: string;
  /** The fault token that the answer or the error held, when a token set the fault. */
  token?: string;
  /** The HTTP status that set the fault, or the status of the answer that held `token`. */
  status?: number;
}

/** The answer of a `replace()` request. */
export interface Replacement {
  id: string;
  /** For example `validating`, `processing`, `completed`, `failed`. */
  state: string;
  removed: number | null;
  added: number | null;
}

/**
 * Where proxy addresses come from. One driver object serves one profile: `name` is
 * the driver kind and `profile` the profile name that every endpoint and lease carries.
 */
export interface ProxyProvider extends Driver {
  readonly profile: string;
  /** The plan that `inventory()` lists, for example the Webshare `planId`. */
  readonly plan?: string | undefined;
  /** The countries that a gateway serves. Undefined: every country, or the provider decides. */
  readonly countries?: readonly string[];
  /** The static proxies of the account. Without the capability `inventory`, an empty list. */
  inventory(): Promise<ProxyEndpoint[]>;
  /** Drops a kept list, so the next `inventory()` reads the provider. The sync calls it first. */
  invalidate?(): void;
  /**
   * A proxy for `identity`. A sticky lease for an identity that holds one gives the same proxy
   * until `release()`. Throws `ProxyFault`.
   */
  lease(identity: string, opts: LeaseRequest): Promise<Lease>;
  /** Ends a lease. A second release is not an error. */
  release(lease: Lease): Promise<void>;
  /** Checks one proxy. A probe never throws for a network failure: it gives `ok: false` and a fault. */
  probe(proxy: ProxyEndpoint): Promise<ProbeResult>;
  /** Capability `rotate`: the same endpoint with a new exit address. */
  rotate?(lease: Lease): Promise<Lease>;
  /** Capability `replace`: asks the provider to swap these proxies for new ones. */
  replace?(proxies: readonly ProxyEndpoint[], opts?: { country?: string }): Promise<Replacement>;
}

/** A provider error with the scope that it affects. Codes are `proxy.<driver>.<what>`. */
export class ProxyFault extends LaunchwrightError {
  readonly scope: FaultScope;

  constructor(code: string, message: string, scope: FaultScope, opts?: { cause?: unknown; context?: Record<string, unknown> }) {
    super(code, message, { ...opts, context: { ...opts?.context, scope } });
    this.scope = scope;
  }
}

/** The scope of any thrown value: a ProxyFault keeps its scope, everything else is TRANSIENT. */
export function faultOf(err: unknown): FaultScope {
  return err instanceof ProxyFault ? err.scope : 'TRANSIENT';
}

/** The error `proxy.capability.missing`. */
export function missingCapability(driver: string, cap: ProxyCapability): LaunchwrightError {
  return new LaunchwrightError('proxy.capability.missing', `Proxy driver "${driver}" lacks the capability "${cap}"`, {
    context: { driver, capability: cap },
  });
}
