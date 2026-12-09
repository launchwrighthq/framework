// Session audiences. An audience is one kind of session of the app, with its own cookie and
// lifetimes. The top-level keys of `auth.sessions` are the audience `default`, and
// `auth.sessions.audiences.<name>` adds one. A route picks its audience with `sessionAudience`.
import type { Middleware, RouteEntry } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';

/** The audience of a route that names none, and of a session row made before audiences. */
export const DEFAULT_AUDIENCE = 'default';

/** The settings of one audience, with every fallback applied. */
export interface AudienceSettings {
  cookie: string;
  idleMs: number;
  absoluteMs: number;
  touchMs: number;
  /** The absolute life of a session with `remember: false`. */
  shortMs: number;
  /** True: a session of a user without a second factor reaches only the TOTP enrollment routes. */
  totpRequired: boolean;
}

function configError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('auth.config', message, { context: { module: 'auth', ...context } });
}

/**
 * The audiences of config `auth.sessions.audiences`, by name, without `default`. A missing
 * lifetime takes the top-level value. An audience named `default` and a cookie name that two
 * audiences share throw `auth.config`.
 */
export function namedAudiences(sessions: AuthConfig['sessions']): Record<string, AudienceSettings> {
  const cookies = new Map<string, string>([[sessions.cookie, DEFAULT_AUDIENCE]]);
  const out: Record<string, AudienceSettings> = {};
  for (const [name, a] of Object.entries(sessions.audiences)) {
    if (name === DEFAULT_AUDIENCE) {
      throw configError('auth.sessions.audiences.default is not allowed: the top-level keys of auth.sessions are the audience "default"', { audience: name });
    }
    const other = cookies.get(a.cookie);
    if (other !== undefined) {
      throw configError(`Audiences "${other}" and "${name}" of auth.sessions share the cookie name "${a.cookie}". Give each audience its own cookie`, {
        audiences: [other, name],
        cookie: a.cookie,
      });
    }
    cookies.set(a.cookie, name);
    out[name] = {
      cookie: a.cookie,
      idleMs: a.idleMs ?? sessions.idleMs,
      absoluteMs: a.absoluteMs ?? sessions.absoluteMs,
      touchMs: a.touchMs ?? sessions.touchMs,
      shortMs: a.shortMs ?? sessions.shortMs,
      totpRequired: a.totpRequired,
    };
  }
  return out;
}

/** The error of an audience name that config does not hold. */
export function unknownAudience(name: string, known: Iterable<string>): LaunchwrightError {
  return new LaunchwrightError('auth.audience.unknown', `auth.sessions has no audience "${name}". The audiences are ${[...known].join(', ')}`, {
    context: { module: 'auth', audience: name },
  });
}

const marked = new WeakMap<Middleware, string>();

/**
 * Gives a route group its session audience: `r.group({ middleware: [sessionAudience('operator')] }, ...)`.
 * The session guard and the handlers of `auth` read the name from the route. With two of them on
 * one route, the inner group wins.
 */
export function sessionAudience(name: string): Middleware {
  const pass: Middleware = (_ctx, next) => next();
  marked.set(pass, name);
  return pass;
}

/** The audience of a route: the `audience` of its group, else the last `sessionAudience` of its middleware, else `default`. */
export function routeAudience(route: Pick<RouteEntry, 'middleware' | 'audience'> | undefined): string {
  if (route?.audience !== undefined) return route.audience;
  const found = route?.middleware.findLast((m) => marked.has(m));
  return found === undefined ? DEFAULT_AUDIENCE : (marked.get(found) ?? DEFAULT_AUDIENCE);
}

/** The name of a cookie that each audience keeps for itself: `base` for `default`, else `base_<audience>`. */
export function audienceCookie(base: string, audience: string): string {
  return audience === DEFAULT_AUDIENCE ? base : `${base}_${audience}`;
}
