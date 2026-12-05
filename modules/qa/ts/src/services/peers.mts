// The optional peers that the `/__qa` handlers use: `http` for HttpError, `auth` to sign the persona
// in, `db` for the default tenant. They load on the first request through `optionalPeer` with a
// variable specifier, so a consumer `tsc` never resolves a peer the project lacks. The types are
// local copies of the parts the handlers read.
import { LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';

/** The request facts a QA route handler reads. A local copy of the http module's RequestContext. */
export interface RequestContext {
  req: Request;
  readonly url: URL;
  params: Record<string, string>;
  ip?: string;
  get<T>(token: Token<T>): T;
}

/** What a QA route handler gets. */
export interface HandlerArgs<I = unknown> {
  ctx: RequestContext;
  input: I;
}

interface HttpPeer {
  HttpError: new (status: number, code: string, message: string, options?: { cause?: unknown; context?: Record<string, unknown> }) => Error;
}

interface UsersService {
  resolve(
    tenantId: string,
    identity: { provider: string; subject: string },
    options: { mergeVerifiedEmail: boolean; signUp: boolean },
  ): Promise<{ user: { id: string; status: string } }>;
}

interface SessionsService {
  create(options: { tenantId: string; userId: string; method: string; place: unknown }): Promise<{ token: string; session: unknown }>;
  settings: { cookie: string };
  cookie(token: string, session: unknown): string;
}

interface AuthPeer {
  USERS: Token<UsersService>;
  SESSIONS: Token<SessionsService>;
  placeOf(request: Request, ip?: string): unknown;
  requestTenant(ctx: RequestContext): string | null | undefined;
}

interface DbPeer {
  DEFAULT_TENANT_ID: string;
}

/** Optional peer `spec`, imported from this package. Throws `code` with `message` when it is not installed. */
export async function requirePeer<T>(spec: string, code: string, message: string): Promise<T> {
  const mod = await optionalPeer<T>(spec, () => import(/* @vite-ignore */ spec) as Promise<T>);
  if (!mod) throw new LaunchwrightError(code, message, { context: { package: spec } });
  return mod;
}

function loadPeer<T>(spec: string, module: string): Promise<T> {
  return requirePeer<T>(spec, `qa.${module}.module`, `The /__qa routes need the ${module} module. Run lw add ${module}.`);
}

const HTTP = '@launchwrighthq/http';
const AUTH = '@launchwrighthq/auth';
const DB = '@launchwrighthq/db';

export const loadHttp = (): Promise<HttpPeer> => loadPeer<HttpPeer>(HTTP, 'http');
export const loadAuth = (): Promise<AuthPeer> => loadPeer<AuthPeer>(AUTH, 'auth');
export const loadDb = (): Promise<DbPeer> => loadPeer<DbPeer>(DB, 'db');
