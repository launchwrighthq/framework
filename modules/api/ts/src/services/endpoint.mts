// `endpoint()`: one API route declared once. The catalogue reads the same object for
// OpenAPI, the docs, `llms.txt`, MCP tools and the typed client.
import { AUDIT, withAudit } from '@launchwrighthq/audit';
import { HttpError, type HandlerArgs, type InlineRate, isRateSpec, type RequestContext, withInlineRates } from '@launchwrighthq/http';
import { CONFIG, type Container, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { UNSAFE_METHODS } from '@launchwrighthq/kernel/fetch';
import { canInRequest } from '@launchwrighthq/rbac';
import { type ApiConfig, apiConfig } from '../config.mts';
import { actorScopes, rbacActor } from './actor.mts';
import { ApiError, errorResponse, errorsMapped, markMapped } from './errors.mts';
import { type IdempotentResult, withIdempotency } from './idempotency.mts';
import type { JsonSchema } from './openapi.mts';
import { callerBucket, charge, chargeAll, type EndpointRate, type RateCharge, rateCharges, rateText } from './rates.mts';
import { scopesAllow } from './scopes.mts';
import { coerceText } from './text-input.mts';

export { ApiError } from './errors.mts';
export { charge, chargePolicy, DEFAULT_POLICY } from './rates.mts';
export { objectShape } from './text-input.mts';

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
  /**
   * A per-caller rate such as `60/min`, or the name of a `ratelimit` policy. A list charges each
   * entry in order. The first one over its limit refuses the call, and the policies before it get
   * their takes back. `{ policy, cost }` makes one call cost more than one take.
   */
  rateLimit?: EndpointRate;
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
   * `{ keepRefusals: true }`: a 4xx `HttpError` of the handler is the answer of the key too, so a
   * repeat replays it. A 408, 425 or 429 and a refusal before the handler still free the key.
   */
  idempotency?: false | IdempotencyOptions;
  /**
   * The request body is a file, not JSON: `binary` for one file as the whole body, `multipart` for
   * a form with files. The server parses no body, so `input` holds the query and the path values
   * and the handler reads `ctx.req`. Only for POST, PUT and PATCH, without `mcp`. The module keeps
   * no `Idempotency-Key`, because its hash does not cover the file.
   */
  upload?: UploadKind;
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
  /** The rate limits as text, for example `60/min` or `notes.write, tenant.write (cost 5)`. */
  readonly rateLimit?: string;
  /** The charges of one call, in order. */
  readonly rateCharges: readonly RateCharge[];
  readonly audit: false | AuditOptions<any, any>;
  readonly mcp: false | McpOptions;
  readonly deprecated: boolean;
  readonly authorize?: 'rbac' | 'scopes';
  readonly status: number;
  /** False when the endpoint leaves `Idempotency-Key` to its handler. */
  readonly idempotency: boolean;
  /** The length of an `Idempotency-Key` that the endpoint takes. */
  readonly idempotencyLength: Required<IdempotencyLength>;
  /** True when a repeat replays a 4xx refusal of the handler. */
  readonly idempotencyKeepsRefusals: boolean;
  /** The kind of file body, when the endpoint takes one. */
  readonly upload?: UploadKind;
  readonly examples: readonly EndpointExample[];
  readonly errors: readonly EndpointErrorDoc[];
  readonly meta?: Readonly<Record<string, unknown>>;
}

/** The length of an idempotency key, in characters. */
export interface IdempotencyLength {
  minLength?: number;
  maxLength?: number;
}

/** The idempotency options of an endpoint. */
export interface IdempotencyOptions extends IdempotencyLength {
  /** Default: false, so each failed call frees its key. */
  keepRefusals?: boolean;
}

/** A file body: one file as the whole body, or a form with files. */
export type UploadKind = 'binary' | 'multipart';

/** The key length that the `api_idempotency` rows take: 1 to 255 visible ASCII characters. */
export const IDEMPOTENCY_LENGTH: Required<IdempotencyLength> = { minLength: 1, maxLength: 255 };

/** How `run` reads the input. */
export interface RunOptions {
  /** Keys whose values came as text (query and path). A number or boolean field is parsed from text. */
  textKeys?: ReadonlySet<string>;
  /** Called after every check passed, right before the handler starts. */
  onHandle?: () => void;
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

/** The rates of an endpoint that count in `RATE_STORE`: its own `rateLimit` and config `api.rateLimit`, each when it is a rate such as `60/min`. */
function endpointRates(own: readonly RateCharge[], c: Container): InlineRate[] {
  return [...own.map((r) => r.policy), apiSettings(c).rateLimit].filter((s): s is string => s !== undefined && isRateSpec(s)).map((spec) => ({ spec }));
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
  if (def.permission !== null && !/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/.test(def.permission)) {
    throw new LaunchwrightError('api.endpoint.permission', `Endpoint "${def.summary}": permission "${def.permission}" is not a leaf such as area.verb.`);
  }
  const input: z.ZodType = def.input ?? z.object({});
  const auditOpts: false | AuditOptions<any, any> = def.audit === true ? {} : def.audit === undefined || def.audit === false ? false : def.audit;
  const mcpOpts: false | McpOptions = def.mcp === true ? {} : def.mcp === undefined || def.mcp === false ? false : def.mcp;
  const status = def.status ?? 200;
  const rates = rateCharges(def.rateLimit);
  if (def.upload !== undefined) checkUpload(def);

  const run = async (ctx: RequestContext, raw: unknown, opts: RunOptions = {}): Promise<unknown> => {
    const cfg = apiSettings(ctx.container);
    const bucket = callerBucket(ctx, cfg);
    if (bucket !== undefined) await charge(ctx, bucket, 'all');
    await chargeAll(ctx, rates, routeName(ctx));
    if (def.permission !== null) await checkPermission(ctx, def.permission, def.authorize, cfg);
    if (def.gate !== undefined) await def.gate(ctx);
    const parsed = input.safeParse(opts.textKeys ? coerceText(input, raw, opts.textKeys) : raw);
    if (!parsed.success) throw new ApiError(400, 'api.input.invalid', 'The input is not valid', fieldErrors(parsed.error), { cause: parsed.error });
    const call = async (value: unknown): Promise<unknown> => {
      opts.onHandle?.();
      return def.handle({ input: value as z.output<I>, ctx });
    };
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
    checkOutput(def, result, ctx.container, cfg);
    return result;
  };

  const handle = async ({ ctx, input: raw }: HandlerArgs<unknown>): Promise<unknown> => {
    const textKeys = new Set([...Object.keys(ctx.query), ...Object.keys(ctx.params)]);
    const headers: Record<string, string> = def.deprecated ? { deprecation: 'true' } : {};
    try {
      const key = made.idempotency ? ctx.req.headers.get('idempotency-key') : null;
      if (key !== null && UNSAFE_METHODS.has(ctx.req.method)) {
        const done = await runKeyed(made, ctx, key, `${ctx.req.method} ${ctx.url.pathname}`, raw, { textKeys });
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
    ...metaOf(def, input, status, rates),
    audit: auditOpts,
    mcp: mcpOpts,
    def,
    run,
    handle,
  };
  return withInlineRates(made, (c) => endpointRates(rates, c));
}

/** The metadata of a definition, without its audit and MCP options. */
function metaOf(def: EndpointDef<any, any>, input: z.ZodType, status: number, rates: readonly RateCharge[]): Omit<EndpointMeta, 'audit' | 'mcp'> {
  const { title, description, tags, output, authorize, meta, upload } = def;
  return {
    [ENDPOINT]: true,
    ...(title !== undefined ? { title } : {}),
    summary: def.summary,
    ...(description !== undefined ? { description } : {}),
    ...(tags !== undefined ? { tags } : {}),
    input,
    ...(output !== undefined ? { output } : {}),
    permission: def.permission,
    ...(rates.length > 0 ? { rateLimit: rateText(rates) } : {}),
    rateCharges: rates,
    deprecated: def.deprecated ?? false,
    ...(authorize !== undefined ? { authorize } : {}),
    status,
    idempotency: def.idempotency !== false && upload === undefined,
    idempotencyLength: idempotencyLengthOf(def),
    idempotencyKeepsRefusals: def.idempotency !== undefined && def.idempotency !== false && def.idempotency.keepRefusals === true,
    // `http` reads `body: 'raw'` of a handler object and leaves the file unread.
    ...(upload !== undefined ? { upload, body: 'raw' as const } : {}),
    examples: def.examples ?? [],
    errors: def.errors ?? [],
    ...(meta !== undefined ? { meta } : {}),
  };
}

/** Refuses an upload with an option that needs a JSON body: an MCP tool or a stored idempotency key. */
function checkUpload(def: { summary: string; mcp?: boolean | McpOptions; idempotency?: false | IdempotencyOptions }): void {
  const option = def.mcp !== undefined && def.mcp !== false ? 'mcp' : def.idempotency !== undefined && def.idempotency !== false ? 'idempotency' : undefined;
  if (option === undefined) return;
  throw new LaunchwrightError('api.endpoint.upload', `Endpoint "${def.summary}": an upload cannot set ${option}. Remove it.`, { context: { option } });
}

/** Throws `api.output.invalid` when the result does not match the output schema and the config asks for the check. */
function checkOutput(def: { summary: string; output?: z.ZodType }, result: unknown, c: Container, cfg: ApiConfig): void {
  if (def.output === undefined || result instanceof Response || !shouldValidateOutput(c, cfg)) return;
  const out = def.output.safeParse(result);
  if (out.success) return;
  throw new LaunchwrightError('api.output.invalid', `Endpoint "${def.summary}" returned a value that does not match its output schema`, {
    cause: out.error,
    context: { fields: fieldErrors(out.error) },
  });
}

/** The 4xx answers that ask the caller to try the same call again. */
const TRY_AGAIN: ReadonlySet<number> = new Set([408, 425, 429]);

/**
 * Runs an endpoint once per caller and key, for HTTP and MCP. With `keepRefusals`, a 4xx refusal
 * of the handler is the stored answer. A refusal before the handler (rate, permission, gate,
 * input) can change without a new key, so it frees the key.
 */
export function runKeyed(ep: Endpoint<any, any>, ctx: RequestContext, key: string, scope: string, raw: unknown, opts: RunOptions = {}): Promise<IdempotentResult> {
  let handling = false;
  const run = (): Promise<unknown> => ep.run(ctx, raw, { ...opts, onHandle: () => void (handling = true) });
  const keep = (err: HttpError): boolean => handling && err.status >= 400 && err.status < 500 && !TRY_AGAIN.has(err.status);
  return withIdempotency(ctx, key, scope, raw, run, ep.idempotencyLength, ep.idempotencyKeepsRefusals ? keep : undefined);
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
