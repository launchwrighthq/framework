// Console kinds. A console kind is one door of the app: a session audience with its cookie, the host
// that it answers on, the console link kinds that its enter route spends, the principal resolver
// that each request of its sessions runs, and its rate buckets. `auth` registers `operator` on the
// audience `default`; another module registers its own kind at register time.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';
import { type AudienceSettings, DEFAULT_AUDIENCE } from './audiences.mts';
import type { SessionInfo } from './sessions.mts';

/** A console link kind of a console kind. */
export interface ConsoleLinkKind {
  /** The life of a link of this kind, in ms. */
  lifeMs: number;
  /**
   * Set: a link of this kind opens a `login-as` session. The operator who minted the link acts as
   * its user, and the session ends after `idleMs` without a request.
   */
  loginAs?: { idleMs: number };
}

/** What a session acts for in its console kind. A module adds its own fields. */
export interface ConsolePrincipal {
  /** The id of the principal, for example the id of an organisation. */
  id: string;
  /** The leaves that the session holds in the console kind. */
  leaves?: readonly string[];
}

/** The facts of a console session that a principal resolver reads. */
export interface PrincipalQuery {
  tenantId: string;
  userId: string;
  /** The principal that the console link named, or null. */
  principalId: string | null;
  /** The operator of a `login-as` session, else null. */
  actorId: string | null;
  loginAs: boolean;
}

/** Gives the principal of a console session, or null to refuse it with a bare 401. */
export type PrincipalResolver<P extends ConsolePrincipal = ConsolePrincipal> = (query: PrincipalQuery) => Promise<P | null>;

/** The session settings of a console kind whose audience config does not hold. */
export interface ConsoleSessionInput {
  cookie: string;
  idleMs?: number;
  absoluteMs?: number;
  touchMs?: number;
  shortMs?: number;
  totpRequired?: boolean;
}

/** The input of `ConsoleKindRegistry.register`. */
export interface ConsoleKindInput {
  /** A lower-case name, such as `partner`. */
  name: string;
  /** The session audience of the kind. Default: the name. */
  audience?: string;
  /** The audience settings when config `auth.sessions.audiences` does not hold the audience. Config wins. */
  session?: ConsoleSessionInput;
  /** The host of the kind, such as `partners.example.com`. Unset: any host. */
  host?: string;
  /** The console link kinds that the enter route of the kind spends, by name. */
  links?: Record<string, ConsoleLinkKind>;
  resolve?: PrincipalResolver;
  /** Rates such as `20/15m`: `enter` per address, `mint` per rate key of a mint. */
  rates?: { enter?: string; mint?: string };
}

/** A registered console kind. */
export interface ConsoleKind {
  name: string;
  audience: string;
  host?: string;
  links: Readonly<Record<string, ConsoleLinkKind>>;
  resolve?: PrincipalResolver;
  rates: { enter: string; mint: string };
}

/** The console kind of the operator console. It has no links, no resolver and no host. */
export const OPERATOR_KIND = 'operator';

const NAME = /^[a-z][a-z0-9-]*$/;
const LINK_NAME = /^[a-z][a-z0-9_-]*$/;
const DEFAULT_RATES = { enter: '20/15m', mint: '10/15m' };

function kindError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('auth.console.kind', message, { context: { module: 'auth', ...context } });
}

/**
 * The console kinds of the app. It shares the audience record of `SessionService`, so a kind that
 * brings its own session settings adds its audience there. Register before the routes are built.
 */
export class ConsoleKindRegistry {
  private readonly kinds = new Map<string, ConsoleKind>();
  private readonly links = new Map<string, ConsoleKind>();

  constructor(
    private readonly audiences: Record<string, AudienceSettings>,
    private readonly defaults: AuthConfig['sessions'],
  ) {}

  /**
   * Adds a console kind. A bad name, a second kind of one name or one audience, a link kind of
   * another console kind, and an audience that neither config nor `session` gives throw
   * `auth.console.kind`.
   */
  register(input: ConsoleKindInput): this {
    if (!NAME.test(input.name)) throw kindError(`Console kind "${input.name}" must be a lower-case name such as partner`, { kind: input.name });
    if (this.kinds.has(input.name)) throw kindError(`Console kind "${input.name}" is registered twice`, { kind: input.name });
    const audience = input.audience ?? input.name;
    const other = this.ofAudience(audience);
    if (other !== undefined) throw kindError(`Console kinds "${other.name}" and "${input.name}" share the audience "${audience}"`, { kind: input.name, audience });
    if (audience !== DEFAULT_AUDIENCE && !Object.hasOwn(this.audiences, audience)) this.addAudience(input.name, audience, input.session);
    const links = this.checkLinks(input);
    const kind: ConsoleKind = {
      name: input.name,
      audience,
      ...(input.host !== undefined ? { host: input.host.toLowerCase() } : {}),
      links,
      ...(input.resolve !== undefined ? { resolve: input.resolve } : {}),
      rates: { ...DEFAULT_RATES, ...input.rates },
    };
    this.kinds.set(kind.name, kind);
    for (const name of Object.keys(links)) this.links.set(name, kind);
    return this;
  }

  private addAudience(kind: string, audience: string, session: ConsoleSessionInput | undefined): void {
    if (session === undefined) {
      throw kindError(`Console kind "${kind}" needs config auth.sessions.audiences.${audience} or the session option`, { kind, audience });
    }
    const taken = [this.defaults.cookie, ...Object.values(this.audiences).map((a) => a.cookie)];
    if (taken.includes(session.cookie)) throw kindError(`Console kind "${kind}" uses the cookie "${session.cookie}" of another audience`, { kind, cookie: session.cookie });
    this.audiences[audience] = {
      cookie: session.cookie,
      idleMs: session.idleMs ?? this.defaults.idleMs,
      absoluteMs: session.absoluteMs ?? this.defaults.absoluteMs,
      touchMs: session.touchMs ?? this.defaults.touchMs,
      shortMs: session.shortMs ?? this.defaults.shortMs,
      totpRequired: session.totpRequired ?? false,
    };
  }

  private checkLinks(input: ConsoleKindInput): Record<string, ConsoleLinkKind> {
    const links = { ...input.links };
    for (const [name, link] of Object.entries(links)) {
      if (!LINK_NAME.test(name)) throw kindError(`Console link kind "${name}" must be a lower-case name such as member_invite`, { kind: input.name, link: name });
      const owner = this.links.get(name);
      if (owner !== undefined) throw kindError(`Console link kind "${name}" belongs to console kind "${owner.name}"`, { kind: input.name, link: name });
      if (!(link.lifeMs > 0) || (link.loginAs !== undefined && !(link.loginAs.idleMs > 0))) {
        throw kindError(`Console link kind "${name}" needs a life and an idle time above 0 ms`, { kind: input.name, link: name });
      }
    }
    return links;
  }

  /** The console kind of a name. An unknown name throws `auth.console.unknown`. */
  get(name: string): ConsoleKind {
    const kind = this.kinds.get(name);
    if (kind === undefined) {
      throw new LaunchwrightError('auth.console.unknown', `No console kind "${name}". The kinds are ${this.names().join(', ')}`, { context: { module: 'auth', kind: name } });
    }
    return kind;
  }

  /** The console kind of a session audience, or undefined. */
  ofAudience(audience: string): ConsoleKind | undefined {
    for (const kind of this.kinds.values()) if (kind.audience === audience) return kind;
    return undefined;
  }

  /** The console kind and the settings of a console link kind, or undefined. */
  linkKind(name: string): { kind: ConsoleKind; link: ConsoleLinkKind } | undefined {
    const kind = this.links.get(name);
    const link = kind?.links[name];
    return kind === undefined || link === undefined ? undefined : { kind, link };
  }

  names(): string[] {
    return [...this.kinds.keys()];
  }

  /** The session audiences of the app, `default` first, with the audiences of the console kinds. */
  audienceNames(): string[] {
    return [DEFAULT_AUDIENCE, ...Object.keys(this.audiences)];
  }

  /**
   * The principal of a live session: undefined when the kind of its audience has no resolver,
   * null when the resolver refuses or the session belongs to another console kind.
   */
  async principalOf(session: SessionInfo): Promise<ConsolePrincipal | null | undefined> {
    const kind = this.ofAudience(session.audience);
    if (session.consoleKind !== null && session.consoleKind !== kind?.name) return null;
    if (kind?.resolve === undefined) return undefined;
    const loginAs = session.kind === 'login-as';
    return kind.resolve({ tenantId: session.tenantId, userId: session.userId, principalId: session.principalId, actorId: loginAs ? session.impersonatorId : null, loginAs });
  }
}
