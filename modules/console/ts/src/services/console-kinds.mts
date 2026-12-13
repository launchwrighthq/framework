// The console kinds of the server: a second console audience, such as `partner`, that a module
// registers. The console reads each kind from this registry, so it imports no module that owns one.
import type { RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The organisation that one scope of a kind acts for. A slug or a name are extra fields. */
export interface TwinOrg {
  readonly id: string;
  readonly [field: string]: unknown;
}

/** The scope of a twin route call: the organisation, who acts, and the leaves the call holds. */
export interface TwinScope<O extends TwinOrg = TwinOrg> {
  readonly kind: string;
  readonly org: O;
  /** The user that the audit names: the member, or the operator. */
  readonly actorId: string;
  /** The account the call acts as: the member, the owner in a Log in as session, or the operator. */
  readonly accountId: string;
  /** True on the operator route: the operator holds every leaf of the kind. */
  readonly operatorView: boolean;
  readonly permissions: ReadonlySet<string>;
}

/** What the session resolver of a kind gives: the scope without `kind` and `operatorView`. */
export type KindSession<O extends TwinOrg = TwinOrg> = Omit<TwinScope<O>, 'kind' | 'operatorView'>;

/** The `cache` manager, or any store with its `get` and `set`. The console does not import `cache`. */
export interface TwinCache {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
}

/** One console kind. The module that owns the audience registers it at boot. */
export interface ConsoleKindDef<O extends TwinOrg = TwinOrg> {
  /** Lower-case words joined by "-", for example `partner`. `operator` is the console itself. */
  readonly kind: string;
  /** The path of the kind routes under the API version, for example `/partner-console`. */
  readonly prefix: string;
  /** The path of the operator twin routes under the API version, for example `/console/partners`. */
  readonly operatorPrefix: string;
  /** The path parameter after `operatorPrefix` that names the organisation. Default `slug`. */
  readonly param?: string;
  /** The auth methods of the kind routes, for example `session`. */
  readonly auth?: string | readonly string[];
  /** The session audience of the kind routes, for example `partner`. */
  readonly audience?: string;
  /** The host of the kind console. Set: the kind routes answer only there, and the host answers nothing else. */
  readonly host?: string;
  /** More path prefixes that the kind host answers, for example `/auth/`. A prefix ends in `/`; any other entry is one path. */
  readonly paths?: readonly string[];
  /** Every leaf of the kind, read at each call, so a leaf that a product adds later counts. */
  leaves(): readonly string[];
  /** The scope of the signed-in member. Null: the session, the member or the organisation is not live (401). */
  session(ctx: RequestContext): Promise<KindSession<O> | null>;
  /** The organisation of the operator route parameter. Null: no such organisation (404). */
  org(ctx: RequestContext, key: string): Promise<O | null>;
  /** Whether a feature switch is on for the organisation. Absent: a route with a `feature` fails to mount. */
  feature?(org: O, name: string): boolean | Promise<boolean>;
  /** The answer cache of the twin reads. Absent: no cache. */
  readonly cache?: TwinCache;
  /** How long a twin read stays in the cache, in milliseconds. Default 60 000. */
  readonly cacheTtlMs?: number;
}

const KIND = /^[a-z][a-z0-9-]*$/;
const PREFIX = /^(\/[a-z0-9-]+)+$/;

/** A host in lower case, without spaces and without a trailing dot. */
const cleanHost = (host: string): string => host.trim().toLowerCase().replace(/\.$/, '');

/** A host without its port. An IPv6 host keeps its brackets. */
const hostName = (host: string): string => (host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : (host.split(':')[0] ?? host));

/** True when the request host is the configured host. A configured host without a port matches every port. */
export function sameHost(requestHost: string, configured: string): boolean {
  const want = cleanHost(configured);
  const got = cleanHost(requestHost);
  return /:\d+$/.test(want) ? got === want : hostName(got) === hostName(want);
}

function kindError(def: ConsoleKindDef, message: string): LaunchwrightError {
  return new LaunchwrightError('console.kind.invalid', `Console kind ${def.kind}: ${message}`, { context: { kind: def.kind } });
}

/**
 * The console kinds of the app. `consoleProvider` binds it as `CONSOLE_KINDS` with the operator
 * host of config `console.host`. A register throws for a bad kind, a second kind of one name,
 * and a host that equals the operator host or the host of another kind.
 */
export class ConsoleKinds {
  private readonly kinds = new Map<string, ConsoleKindDef>();

  constructor(readonly operatorHost: string | undefined = undefined) {}

  register<O extends TwinOrg>(def: ConsoleKindDef<O>): void {
    const any = def as unknown as ConsoleKindDef;
    if (!KIND.test(def.kind) || def.kind === 'operator') throw kindError(any, 'the name is lower-case words joined by "-", and not operator.');
    if (this.kinds.has(def.kind)) throw new LaunchwrightError('console.kind.duplicate', `Console kind ${def.kind} is registered twice.`, { context: { kind: def.kind } });
    if (!PREFIX.test(def.prefix) || !PREFIX.test(def.operatorPrefix)) throw kindError(any, 'prefix and operatorPrefix are paths such as /partner-console.');
    if (def.host !== undefined) this.checkHost(any, def.host);
    this.kinds.set(def.kind, any);
  }

  private checkHost(def: ConsoleKindDef, host: string): void {
    if (host.trim() === '' || host.includes('/')) throw kindError(def, `host "${host}" is not a host name such as partners.example.com.`);
    if (this.operatorHost !== undefined && sameHost(host, this.operatorHost)) {
      throw new LaunchwrightError('console.kind.host', `Console kind ${def.kind}: host ${host} is the operator console host (console.host). Give the kind its own host.`, {
        context: { kind: def.kind, host },
      });
    }
    for (const other of this.kinds.values()) {
      if (other.host !== undefined && sameHost(host, other.host)) {
        throw new LaunchwrightError('console.kind.host', `Console kinds ${other.kind} and ${def.kind} share the host ${host}. Give each kind its own host.`, {
          context: { kind: def.kind, host },
        });
      }
    }
  }

  /** The kind, or `console.kind.unknown` when no module registered it. */
  get<O extends TwinOrg = TwinOrg>(kind: string): ConsoleKindDef<O> {
    const def = this.kinds.get(kind);
    if (def === undefined) throw new LaunchwrightError('console.kind.unknown', `No module registered the console kind ${kind}.`, { context: { kind } });
    return def as unknown as ConsoleKindDef<O>;
  }

  has(kind: string): boolean {
    return this.kinds.has(kind);
  }

  list(): readonly ConsoleKindDef[] {
    return [...this.kinds.values()];
  }
}
