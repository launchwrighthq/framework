// The calls of the console to the `auth` routes: `GET /options`, `POST /password`,
// `POST /totp/verify`, `POST /enter` (a magic link) and `POST /sign-out`. `auth` sets the session cookie and the second-factor
// cookie. The console does not import `auth`, so a console bundle holds no server code.
import { type ConsoleClient, ConsoleApiError, createConsoleClient } from './client.mts';

/** The end of the password step: a session, or the TOTP step that `auth` asks for. */
export type PasswordStep = 'session' | 'totp';

/** The proof of the TOTP step: a code of the app, or one recovery code. */
export type TotpProof = { code: string } | { recoveryCode: string };

/** What the sign-in route reads from `GET /auth/options`. */
export interface ConsoleSignInOptions {
  /** The sign-in methods that are on. */
  methods: string[];
  /** True when the password method takes a user name (`auth.methods.drivers.password.nameDomain`). */
  names: boolean;
}

export interface ConsoleSignInClient {
  /** The sign-in methods that are on. The read also sets the CSRF cookie of `http`. */
  methods(): Promise<string[]>;
  /** The methods and the user name flag. The route calls `methods()` when a client has no `options`. */
  options?(): Promise<ConsoleSignInOptions>;
  password(email: string, password: string): Promise<PasswordStep>;
  /** Ends the TOTP step. `auth` sets the session cookie. */
  totp(proof: TotpProof): Promise<void>;
  /** Ends the session of this browser. A 401 answer means that no session was live, so it resolves too. */
  signOut?(): Promise<void>;
  /** Spends a magic link token. `auth` sets the session cookie of the console kind of the link. */
  enter?(token: string): Promise<void>;
}

export interface ConsoleSignInClientOptions {
  /** The origin and prefix of the auth routes, config `auth.routes.prefix`. Default `/auth`. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** The cookie text to read the CSRF token from. Default: `document.cookie`. */
  cookies?: () => string;
  /** The CSRF cookie and header of `http` (double submit). Default `__Host-lw_csrf` and `x-csrf-token`. */
  csrf?: { cookie: string; header: string };
}

export { cookieValue } from './client.mts';

/** The client of `createConsoleSignInClient`: every member, `options` and `signOut` included. */
export type DefaultConsoleSignInClient = Required<ConsoleSignInClient>;

export function createConsoleSignInClient(opts: ConsoleSignInClientOptions = {}): DefaultConsoleSignInClient {
  const client: ConsoleClient = createConsoleClient({
    baseUrl: (opts.baseUrl ?? '/auth').replace(/\/+$/, ''),
    ...(opts.cookies !== undefined ? { cookies: opts.cookies } : {}),
    ...(opts.csrf !== undefined ? { csrf: opts.csrf } : {}),
    ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
  });
  const options = async (): Promise<ConsoleSignInOptions> => {
    const body = await client.get<{ methods?: string[]; password?: { names?: boolean } }>('/options');
    return { methods: body.methods ?? [], names: body.password?.names === true };
  };
  return {
    methods: async () => (await options()).methods,
    options,
    password: async (email, password) => {
      const body = await client.post<{ secondFactor?: string }>('/password', { email, password });
      return body.secondFactor === 'totp' ? 'totp' : 'session';
    },
    totp: async (proof) => void (await client.post('/totp/verify', proof)),
    enter: async (token) => void (await client.post('/enter', { token })),
    signOut: async () => {
      try {
        await client.post('/sign-out');
      } catch (err) {
        if (err instanceof ConsoleApiError && err.status === 401) return;
        throw err;
      }
    },
  };
}
