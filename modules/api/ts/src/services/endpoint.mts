// `endpoint()`: one API route declared once. The catalogue reads the same object for
// OpenAPI, the docs, `llms.txt`, MCP tools and the typed client.
import { AUDIT, withAudit } from '@launchwrighthq/audit';
import { HttpError, type HandlerArgs, type InlineRate, isRateSpec, parseRate, RATE_POLICIES, RATE_STORE, type RequestContext, withInlineRates } from '@launchwrighthq/http';
import { CLOCK, CONFIG, type Container, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { UNSAFE_METHODS } from '@launchwrighthq/kernel/fetch';
import { canInRequest } from '@launchwrighthq/rbac';
import { type ApiConfig, apiConfig } from '../config.mts';
import { actorScopes, callerKey, rbacActor } from './actor.mts';
import { ApiError, errorResponse, errorsMapped, markMapped } from './errors.mts';
import { withIdempotency } from './idempotency.mts';
import type { JsonSchema } from './openapi.mts';
import { scopesAllow } from './scopes.mts';

export { ApiError } from './errors.mts';

/** Marks an endpoint object. A symbol survives the spread of `{ ...meta, handle }`. */
export const ENDPOINT = Symbol.for('launchwright.api.endpoint');

export interface AuditOptions<I, R> {
  /** A dotted verb. Default: the permission, else the route id or `<METHOD> <path>`. */
  action?: string;
  /** Default: the action without its last part, for example `notes` of `notes.publish`. */
  entity?: string;
  /** Default: `input.id`, then `result.id`. */
  entityId?: (input: I, result: R) => string;
  /** Loads the state before the call. Absent: `before` is null. */
  before?: (input: I, ctx: RequestContext) => unknown;
}

/** A request and answer of an endpoint, for the docs and the OpenAPI document. */
export interface EndpointExample {
  title?: string;
  /** The input: the query, the body and the path parameters in one object. */
  input?: unknown;
  /** The path parameters of a request shown by its parts. The docs fill them into the path. */
  params?: Record<string, string>;
  /** The query of a request shown by its parts. */
  query?: Record<string, string>;
  /** The body of a request shown by its parts. `input` wins on the OpenAPI request body. */
  body?: unknown;
  /** The answer body. */
  output?: unknown;
  /** The answer status. Default: the status of the endpoint. */
  status?: number;
}

/** An error that an endpoint can answer, for the docs and the OpenAPI document. */
export interface EndpointErrorDoc {
  status: number;
  /** The code as the caller sees it. */
  code: string;
  description: string;
}

export interface McpOptions {
  /** The tool name. Default: the route id, else the method and the path. */
  name?: string;
  /** The tool needs the argument `confirm: true`. */
  confirm?: boolean;
  /**
   * The hints of a tool that is not GET. Default: `destructive` for DELETE, `idempotent` for PUT
   * and DELETE. A GET tool is read-only and refuses them (`api.mcp.annotations`).
   */
  annotations?: { destructive?: boolean; idempotent?: boolean };
  /**
   * The JSON Schema of the tool input as it is, in place of the one that zod gives for `input`.
   * Its `type` must be `object`. The tool still adds `confirm` and `idempotencyKey` where they apply.
   */
  inputSchema?: JsonSchema;
}

/** What `endpoint()` takes. */
export interface EndpointDef<I extends z.ZodType, O extends z.ZodType> {
  /** The MCP tool title and the docs heading. Default: `summary`. */
  title?: string;
  summary: string;
  description?: string;
  /** Docs groups. Default: the first path part after the version. */
  tags?: string[];
  /** The input of the query, the body and the path parameters. Default: an empty object. */
  input?: I;
  /** The result. Absent: the result is not checked and the docs show no schema. */
  output?: O;
  /** A permission leaf, or null for a public endpoint. */
  permission: string | null;
  /** A per-caller rate such as `60/min`, or the name of a `ratelimit` policy. */
  rateLimit?: string;
  /** Writes an audit row with the state before and after. */
  audit?: boolean | AuditOptions<z.output<I>, z.output<O>>;
  /** Exposes the endpoint as an MCP tool. */
  mcp?: boolean | McpOptions;
  /** Marks the endpoint deprecated in the docs and with a `Deprecation` header. */
  deprecated?: boolean;
  /**
   * `scopes`: a key or token caller needs only the scope, not the RBAC leaf. A session caller
   * still needs the leaf. Default: config `api.authorize` (`rbac`).
   */
  authorize?: 'rbac' | 'scopes';
  /** The status of a successful answer with a body. Default: 200. */
  status?: number;
  /**
   * `false`: the module stores and replays nothing for `Idempotency-Key`, and the MCP tool takes
   * no `idempotencyKey` argument. The handler reads the header or the argument itself.
   * `{ minLength, maxLength }`: the module keeps the keys, and a key outside that length gives 400
   * `api.idempotency.key`. Default: 1 to 255 characters.
   */
  idempotency?: false | IdempotencyLength;
  /** Requests and answers for the docs. */
  examples?: EndpointExample[];
  /** The errors the endpoint answers, for the docs. */
  errors?: EndpointErrorDoc[];
  /** Free data for an app's own docs generator. `EndpointMeta.meta` holds it as it is. */
  meta?: Record<string, unknown>;
  /**
   * Runs after the scope and permission checks and before the input parse, on HTTP and MCP calls.
   * It refuses a call with an `HttpError`, for example an account that is not approved yet.
   */
  gate?(ctx: RequestContext): void | Promise<void>;
  handle(args: { input: z.output<I>; ctx: RequestContext }): z.input<O> | Promise<z.input<O>>;
}

/** The metadata of an endpoint. */
export interface EndpointMeta {
  readonly [ENDPOINT]: true;
  readonly title?: string;
  readonly summary: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly input: z.ZodType;
  readonly output?: z.ZodType;
  readonly permission: string | null;
  readonly rateLimit?: string;
  readonly audit: false | AuditOptions<any, any>;
  readonly mcp: false | McpOptions;
  readonly deprecated: boolean;
  readonly authorize?: 'rbac' | 'scopes';
  readonly status: number;
  /** False when the endpoint leaves `Idempotency-Key` to its handler. */
  readonly idempotency: boolean;
  /** The length of an `Idempotency-Key` that the endpoint takes. */
  readonly idempotencyLength: Required<IdempotencyLength>;
  readonly examples: readonly EndpointExample[];
  readonly errors: readonly EndpointErrorDoc[];
  readonly meta?: Readonly<Record<string, unknown>>;
}

/** The length of an idempotency key, in characters. */
export interface IdempotencyLength {
  minLength?: number;
  maxLength?: number;
}

/** The key length that the `api_idempotency` rows take: 1 to 255 visible ASCII characters. */
export const IDEMPOTENCY_LENGTH: Required<IdempotencyLength> = { minLength: 1, maxLength: 255 };

/** How `run` reads the input. */
export interface RunOptions {
  /** Keys whose values came as text (query and path). A number or boolean field is parsed from text. */
  textKeys?: ReadonlySet<string>;
}

/** An endpoint: its metadata, `handle` for the http module and `run` for the MCP server. */
export interface Endpoint<I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType> extends EndpointMeta {
  /** The http handler: idempotency, the pipeline of `run`, field errors and the `Deprecation` header. */
  handle(args: HandlerArgs<unknown>): Promise<unknown>;
  /** Rate buckets, permission, gate, input, handler with audit, output check. */
  run(ctx: RequestContext, raw: unknown, opts?: RunOptions): Promise<unknown>;
  /** The typed handler of the definition. */
  readonly def: EndpointDef<I, O>;
}

/** True for an object that `endpoint()` made. */
export function isEndpoint(h: unknown): h is Endpoint {
  return typeof h === 'object' && h !== null && (h as Record<symbol, unknown>)[ENDPOINT] === true;
}

/** Config section `api`, or its defaults when the app has no `api` provider. */
export function apiSettings(c: Container): ApiConfig {
  if (!c.has(CONFIG)) return apiConfig.parse({});
  try {
    return c.get(CONFIG).section<ApiConfig>('api');
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return apiConfig.parse({});
    throw err;
  }
}

function shouldValidateOutput(c: Container, cfg: ApiConfig): boolean {
  if (cfg.validateOutput !== undefined) return cfg.validateOutput;
  return !c.has(CONFIG) || c.get(CONFIG).env !== 'production';
}

/** The policy that the per-caller bucket uses when config `api.rateLimit` is absent. */
export const DEFAULT_POLICY = 'api.default';

/**
 * The subject of a named policy: `api-key` is the caller key (the key, the OAuth client and user,
 * the user, or the address), so each caller gets its own bucket. `route` is the route id.
 */
function apiSubject(ctx: RequestContext, scope: string): Record<string, string | undefined> {
  const a = ctx.actor as Record<string, unknown> | undefined;
  const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
  return { 'api-key': callerKey(ctx), user: text(a?.userId ?? a?.id), tenant: text(a?.tenantId), ip: ctx.ip ?? ctx.remoteAddr, route: scope };
}

/** Charges the named policy `name` of the `ratelimit` module. Over the limit: 429 `api.rate.limited`. */
export async function chargePolicy(ctx: RequestContext, name: string, scope: string): Promise<void> {
  const policies = ctx.container.has(RATE_POLICIES) ? ctx.get(RATE_POLICIES) : undefined;
  if (policies === undefined || !policies.has(name)) {
    throw new LaunchwrightError('api.rate.policy', `Rate limit "${name}" is not a rate such as 600/min, and no ratelimit policy has this name.`, {
      context: { policy: name },
    });
  }
  const take = await policies.take(name, apiSubject(ctx, scope));
  if (!take.ok) {
    throw new HttpError(429, 'api.rate.limited', `Over the rate limit ${name} for this caller`, {
      headers: {
        'retry-after': String(Math.max(1, Math.ceil(take.retryAfterMs / 1000))),
        'x-ratelimit-limit': String(take.limit),
        'x-ratelimit-remaining': String(take.remaining),
        'x-ratelimit-reset': String(Math.ceil(take.resetAt / 1000)),
      },
    });
  }
}

/** The per-caller bucket of all endpoints: config `api.rateLimit`, else policy `api.default` when it exists. */
function callerBucket(ctx: RequestContext, cfg: ApiConfig): string | undefined {
  if (cfg.rateLimit !== undefined) return cfg.rateLimit;
  return ctx.container.has(RATE_POLICIES) && ctx.get(RATE_POLICIES).has(DEFAULT_POLICY) ? DEFAULT_POLICY : undefined;
}

/**
 * Charges one bucket of the caller. An inline rate (`60/min`) counts in `RATE_STORE`, and a
 * container without it throws `kernel.unbound`; any other text names a `ratelimit` policy. Over
 * the limit: 429 `api.rate.limited` with `Retry-After`.
 */
export async function charge(ctx: RequestContext, spec: string, scope: string): Promise<void> {
  if (!isRateSpec(spec)) return chargePolicy(ctx, spec, scope);
  const rate = parseRate(spec);
  const store = ctx.get(RATE_STORE);
  const now = ctx.get(CLOCK).now();
  const hit = await store.hit(`api:${spec}:${scope}:${callerKey(ctx)}`, rate.windowMs, now);
  if (hit.count > rate.limit) {
    const wait = Math.max(1, Math.ceil((hit.resetAt - now) / 1000));
    throw new HttpError(429, 'api.rate.limited', `At most ${spec} for this caller`, { headers: { 'retry-after': String(wait) } });
  }
}

/** The rates of an endpoint that count in `RATE_STORE`: its own `rateLimit` and config `api.rateLimit`, each when it is a rate such as `60/min`. */
function endpointRates(own: string | undefined, c: Container): InlineRate[] {
  return [own, apiSettings(c).rateLimit].filter((s): s is string => s !== undefined && isRateSpec(s)).map((spec) => ({ spec }));
}

/** The schema that a wrapper (optional, nullable, default) or the input side of a pipe holds, or undefined. */
function innerSchema(schema: z.ZodType): z.ZodType | undefined {
  const def: object = schema.def;
  const inner = 'innerType' in def ? def.innerType : schema.def.type === 'pipe' && 'in' in def ? def.in : undefined;
  return inner instanceof z.ZodType ? inner : undefined;
}

/** The zod type name of a schema, without optional, nullable and default wrappers. */
function baseType(schema: z.ZodType): string {
  let current = schema;
  for (let i = 0; i < 10; i += 1) {
    const inner = innerSchema(current);
    if (inner === undefined) break;
    current = inner;
  }
  return current.def.type;
}

/** The fields of an object schema, or undefined. */
export function objectShape(schema: z.ZodType): Record<string, z.ZodType> | undefined {
  if (schema instanceof z.ZodObject) return schema.shape;
  const inner = innerSchema(schema);
  return inner === undefined ? undefined : objectShape(inner);
}

/** Parses number and boolean fields that came as text from the query or the path. */
function coerceText(schema: z.ZodType, raw: unknown, keys: ReadonlySet<string>): unknown {
  const shape = objectShape(schema);
  if (shape === undefined || typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const [key, field] of Object.entries(shape)) {
    const value = out[key];
    if (!keys.has(key) || typeof value !== 'string') continue;
    const type = baseType(field);
    if ((type === 'number' || type === 'int') && value.trim() !== '' && Number.isFinite(Number(value))) out[key] = Number(value);
    else if (type === 'boolean' && (value === 'true' || value === 'false')) out[key] = value === 'true';
  }
  return out;
}

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.length === 0 ? '_' : issue.path.map(String).join('.');
    (fields[path] ??= []).push(issue.message);
  }
  return fields;
}

/** 403 when the scopes of a key or token caller, or the RBAC leaves of the actor, lack `permission`. */
async function checkPermission(ctx: RequestContext, permission: string, authorize: 'rbac' | 'scopes' | undefined, cfg: ApiConfig): Promise<void> {
  const scopes = actorScopes(ctx);
  if (scopes !== undefined && !scopesAllow(scopes, permission, cfg.scopes.aliases)) {
    throw new HttpError(403, 'api.scope.missing', `This key or token lacks the scope ${permission}`);
  }
  const scopeOnly = scopes !== undefined && (authorize ?? cfg.authorize) === 'scopes';
  if (!scopeOnly && !(await canInRequest(ctx, rbacActor(ctx), permission))) {
    throw new HttpError(403, 'api.permission.denied', `This call needs the permission ${permission}`);
  }
}

function routeName(ctx: RequestContext): string {
  return ctx.route?.id ?? (ctx.route ? `${ctx.route.method} ${ctx.route.path}` : ctx.url.pathname);
}

/** The default audit entity id: `input.id`, then `result.id`. */
function defaultEntityId(input: unknown, result: unknown): string {
  for (const v of [input, result]) {
    const id = (v as { id?: unknown } | null | undefined)?.id;
    if (typeof id === 'string' || typeof id === 'number') return String(id);
  }
  throw new LaunchwrightError('api.audit.entity', 'audit: true needs input.id or result.id. Pass audit.entityId.');
}

/**
 * Declares an endpoint. `handle` gets the parsed input and the request context. The result object
 * is a handler for the route table: `a.post('/notes/:id/publish', publishNote)`.
 */
export function endpoint<I extends z.ZodType = z.ZodObject<Record<string, never>>, O extends z.ZodType = z.ZodUnknown>(def: EndpointDef<I, O>): Endpoint<I, O> {
  if (def.rateLimit !== undefined && isRateSpec(def.rateLimit)) parseRate(def.rateLimit);
  if (def.permission !== null && !/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/.test(def.permission)) {
    throw new LaunchwrightError('api.endpoint.permission', `Endpoint "${def.summary}": permission "${def.permission}" is not a leaf such as area.verb.`);
  }
  const input: z.ZodType = def.input ?? z.object({});
  const auditOpts: false | AuditOptions<any, any> = def.audit === true ? {} : def.audit === undefined || def.audit === false ? false : def.audit;
  const mcpOpts: false | McpOptions = def.mcp === true ? {} : def.mcp === undefined || def.mcp === false ? false : def.mcp;
  const status = def.status ?? 200;
  const keyLength = idempotencyLengthOf(def);

  const run = async (ctx: RequestContext, raw: unknown, opts: RunOptions = {}): Promise<unknown> => {
    const cfg = apiSettings(ctx.container);
    const bucket = callerBucket(ctx, cfg);
    if (bucket !== undefined) await charge(ctx, bucket, 'all');
    if (def.rateLimit !== undefined) await charge(ctx, def.rateLimit, routeName(ctx));
    if (def.permission !== null) await checkPermission(ctx, def.permission, def.authorize, cfg);
    if (def.gate !== undefined) await def.gate(ctx);
    const parsed = input.safeParse(opts.textKeys ? coerceText(input, raw, opts.textKeys) : raw);
    if (!parsed.success) throw new ApiError(400, 'api.input.invalid', 'The input is not valid', fieldErrors(parsed.error), { cause: parsed.error });
    const call = (value: unknown): Promise<unknown> => Promise.resolve(def.handle({ input: value as z.output<I>, ctx }));
    let result: unknown;
    if (auditOpts === false) {
      result = await call(parsed.data);
    } else {
      const actor = rbacActor(ctx);
      if (!ctx.container.has(AUDIT)) throw new LaunchwrightError('api.audit.unbound', 'audit: true needs the audit provider.');
      const action = auditOpts.action ?? def.permission ?? routeName(ctx);
      const dot = action.lastIndexOf('.');
      const before = auditOpts.before;
      const audited = withAudit(async (value: unknown) => call(value), {
        action,
        entity: auditOpts.entity ?? (dot > 0 ? action.slice(0, dot) : action),
        entityIdFrom: auditOpts.entityId ?? defaultEntityId,
        ...(before ? { before: (value: unknown) => before(value, ctx) } : {}),
      });
      const ip = ctx.ip ?? ctx.remoteAddr;
      result = await audited(parsed.data, { actor, get: (t) => ctx.get(t), ...(ip !== undefined ? { ip } : {}) });
    }
    if (def.output !== undefined && !(result instanceof Response) && shouldValidateOutput(ctx.container, cfg)) {
      const out = def.output.safeParse(result);
      if (!out.success) {
        throw new LaunchwrightError('api.output.invalid', `Endpoint "${def.summary}" returned a value that does not match its output schema`, {
          cause: out.error,
          context: { fields: fieldErrors(out.error) },
        });
      }
    }
    return result;
  };

  const handle = async ({ ctx, input: raw }: HandlerArgs<unknown>): Promise<unknown> => {
    const textKeys = new Set([...Object.keys(ctx.query), ...Object.keys(ctx.params)]);
    const headers: Record<string, string> = def.deprecated ? { deprecation: 'true' } : {};
    try {
      const key = def.idempotency === false ? null : ctx.req.headers.get('idempotency-key');
      if (key !== null && UNSAFE_METHODS.has(ctx.req.method)) {
        const done = await withIdempotency(ctx, key, `${ctx.req.method} ${ctx.url.pathname}`, raw, () => run(ctx, raw, { textKeys }), keyLength);
        if (done.value instanceof Response) return done.value;
        if (done.replayed) headers['idempotent-replayed'] = 'true';
        return respond(done.value, done.status === 200 ? status : done.status, headers);
      }
      const value = await run(ctx, raw, { textKeys });
      if (value instanceof Response || (Object.keys(headers).length === 0 && status === 200)) return value;
      return respond(value, value === undefined || value === null ? 204 : status, headers);
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      const cfg = apiSettings(ctx.container);
      if (!(err instanceof ApiError) && !errorsMapped(cfg)) throw err;
      markMapped(ctx);
      return errorResponse(cfg, err, ctx.route);
    }
  };

  const made: Endpoint<I, O> = {
    [ENDPOINT]: true,
    ...(def.title !== undefined ? { title: def.title } : {}),
    summary: def.summary,
    ...(def.description !== undefined ? { description: def.description } : {}),
    ...(def.tags !== undefined ? { tags: def.tags } : {}),
    input,
    ...(def.output !== undefined ? { output: def.output } : {}),
    permission: def.permission,
    ...(def.rateLimit !== undefined ? { rateLimit: def.rateLimit } : {}),
    audit: auditOpts,
    mcp: mcpOpts,
    deprecated: def.deprecated ?? false,
    ...(def.authorize !== undefined ? { authorize: def.authorize } : {}),
    status,
    idempotency: def.idempotency !== false,
    idempotencyLength: keyLength,
    examples: def.examples ?? [],
    errors: def.errors ?? [],
    ...(def.meta !== undefined ? { meta: def.meta } : {}),
    def,
    run,
    handle,
  };
  return withInlineRates(made, (c) => endpointRates(def.rateLimit, c));
}

/** The key length of an endpoint. A bound outside 1 to 255, or a minimum over the maximum, throws `api.endpoint.idempotency`. */
function idempotencyLengthOf(def: { summary: string; idempotency?: false | IdempotencyLength }): Required<IdempotencyLength> {
  const own = def.idempotency === false || def.idempotency === undefined ? {} : def.idempotency;
  const length = { minLength: own.minLength ?? IDEMPOTENCY_LENGTH.minLength, maxLength: own.maxLength ?? IDEMPOTENCY_LENGTH.maxLength };
  const fits = (n: number): boolean => Number.isInteger(n) && n >= IDEMPOTENCY_LENGTH.minLength && n <= IDEMPOTENCY_LENGTH.maxLength;
  if (!fits(length.minLength) || !fits(length.maxLength) || length.minLength > length.maxLength) {
    throw new LaunchwrightError('api.endpoint.idempotency', `Endpoint "${def.summary}": the Idempotency-Key length must be within 1 to 255, with minLength not over maxLength.`);
  }
  return length;
}

function respond(value: unknown, status: number, headers: Record<string, string>): Response {
  if (status === 204) return new Response(null, { status, headers });
  if (typeof value === 'string') return new Response(value, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });
  return Response.json(value, { status, headers });
}
