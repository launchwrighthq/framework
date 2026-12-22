// The wire form of an API error: the code through `api.errorCodes` and the body shape of the route
// group (`api.errorBody`). Without those keys, the body is the `http` default.
import { type ErrorBodyShaper, type ErrorFacts, HttpError, type RequestContext, type RouteEntry } from '@launchwrighthq/http';
import type { ApiConfig } from '../config.mts';

/** An error with field errors. The response body is `{ error: { code, message, fields } }`. */
export class ApiError extends HttpError {
  readonly fields: Record<string, string[]>;

  constructor(status: number, code: string, message: string, fields: Record<string, string[]>, opts?: { cause?: unknown }) {
    super(status, code, message, opts);
    this.fields = fields;
  }
}

/** `nested`: `{ error: { code, message, ...fields } }`. `flat`: `{ ...fields, error: code }`. */
export type ErrorBodyShape = 'nested' | 'flat';

/**
 * The extra fields of an error. An input error (`ApiError`) gives `{ fields }`. An `HttpError`
 * with an object `fields` property (the `http` extension of `HttpError.fields`) gives it as it is.
 */
export function errorFields(err: HttpError): Record<string, unknown> {
  if (err instanceof ApiError) return { fields: err.fields };
  const fields = (err as { fields?: unknown }).fields;
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return {};
  return fields as Record<string, unknown>;
}

/** The wire code of a module code. */
export function wireCode(cfg: Pick<ApiConfig, 'errorCodes'>, code: string): string {
  return Object.hasOwn(cfg.errorCodes, code) ? (cfg.errorCodes[code] as string) : code;
}

/** The body shape of a route: its innermost group name in `errorBody.groups`, then its version, then the default. */
export function bodyShape(cfg: Pick<ApiConfig, 'errorBody'>, route: Pick<RouteEntry, 'groups' | 'version'> | undefined): ErrorBodyShape {
  const groups = cfg.errorBody.groups;
  for (const name of [...(route?.groups ?? [])].reverse()) if (Object.hasOwn(groups, name)) return groups[name] as ErrorBodyShape;
  if (route?.version !== undefined && Object.hasOwn(groups, route.version)) return groups[route.version] as ErrorBodyShape;
  return cfg.errorBody.default;
}

/** True when the config changes a code or a body shape, so the module renders its own errors. */
export function errorsMapped(cfg: Pick<ApiConfig, 'errorCodes' | 'errorBody'>): boolean {
  return Object.keys(cfg.errorCodes).length > 0 || cfg.errorBody.default !== 'nested' || Object.keys(cfg.errorBody.groups).length > 0;
}

/** The error body of `facts` in the shape of the route. `facts.code` is the wire code. */
function wireBody(cfg: Pick<ApiConfig, 'errorBody'>, facts: Omit<ErrorFacts, 'status'>, route: Pick<RouteEntry, 'groups' | 'version'> | undefined): Record<string, unknown> {
  const { code, message, fields } = facts;
  return bodyShape(cfg, route) === 'flat' ? { ...fields, error: code } : { error: { code, message, ...fields } };
}

/** The `ctx.vars` key that says the error of the request holds its wire code already. */
const MAPPED = 'api.error.mapped';

/** Records that the error answer of `ctx` is mapped, so `apiErrorShaper` leaves it as it is. */
export function markMapped(ctx: RequestContext): void {
  ctx.vars.set(MAPPED, true);
}

/** True for a route of an `api()` group, of a group that `errorBody.groups` names, or with an endpoint. */
function isApiRoute(cfg: Pick<ApiConfig, 'errorBody'>, route: RouteEntry | undefined, isEndpoint: (handler: unknown) => boolean): boolean {
  if (route === undefined) return false;
  return route.version !== undefined || route.groups.some((name) => Object.hasOwn(cfg.errorBody.groups, name)) || isEndpoint(route.handler);
}

/**
 * The `HTTP_ERROR_BODY` of the module: the wire code and the body shape for each error of an API
 * route that no endpoint, guard or tool mapped, such as the error of a plain handler or a rate limit.
 */
export function apiErrorShaper(cfg: Pick<ApiConfig, 'errorCodes' | 'errorBody'>, isEndpoint: (handler: unknown) => boolean): ErrorBodyShaper {
  return (facts, ctx) => {
    if (ctx.vars.has(MAPPED) || !isApiRoute(cfg, ctx.route, isEndpoint)) return undefined;
    return wireBody(cfg, { ...facts, code: wireCode(cfg, facts.code) }, ctx.route);
  };
}

/** The response of an error in the shape of the route and with the wire code. */
export function errorResponse(cfg: Pick<ApiConfig, 'errorCodes' | 'errorBody'>, err: HttpError, route: Pick<RouteEntry, 'groups' | 'version'> | undefined): Response {
  const body = wireBody(cfg, { code: wireCode(cfg, err.code), message: err.message, fields: errorFields(err) }, route);
  return Response.json(body, { status: err.status, headers: err.headers });
}

/**
 * Runs `fn`. When the config maps errors, an `HttpError` becomes the mapped response; else it goes
 * on to the `http` error handler. Any other error goes on.
 */
export async function mappedErrors<T>(ctx: RequestContext, cfg: Pick<ApiConfig, 'errorCodes' | 'errorBody'>, fn: () => Promise<T>): Promise<T | Response> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof HttpError) || !errorsMapped(cfg)) throw err;
    markMapped(ctx);
    return errorResponse(cfg, err, ctx.route);
  }
}
