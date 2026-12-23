// Twin routes: one handler mounted twice. The kind route (`/v1/partner-console/<path>`) acts in the
// scope of the signed-in member; the operator route (`/v1/console/partners/:slug/<path>`) acts in
// the scope of the organisation of the path, where the operator holds every leaf of the kind.
import { randomUUID } from 'node:crypto';
import { actorScopes, apiSettings, type AuditOptions, endpoint, rbacActor, scopesAllow, sha256Hex, stableJson } from '@launchwrighthq/api';
import { type ApiBuilder, HttpError, type Method, moduleRoutes, type ModuleRouteTable, type RequestContext } from '@launchwrighthq/http';
import { CLOCK, type Container, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { canInRequest } from '@launchwrighthq/rbac';
import { CONSOLE_KINDS } from '../tokens.mts';
import { dropMarked, marksOf } from './answer-marks.mts';
import type { ConsoleKindDef, TwinCache, TwinOrg, TwinScope } from './console-kinds.mts';
import { consoleSettings } from './info.mts';

type AnyObject = z.ZodObject<z.ZodRawShape>;

/** What `twinEndpoint()` takes. The handler sees the scope and never the route parameter of the organisation. */
export interface TwinEndpointDef<I extends AnyObject, O extends z.ZodType, Org extends TwinOrg> {
  /** The route id after `console.<kind>.` (kind route) and `console.<kind>.operator.` (operator route). */
  id: string;
  /** Default `GET`. A GET answer is cached per scope and query; any other method stamps the scope. */
  method?: Method;
  summary: string;
  description?: string;
  input?: I;
  output?: O;
  audit?: boolean | AuditOptions<z.output<I>, z.output<O>>;
  handle(args: { input: z.output<I>; ctx: RequestContext; scope: TwinScope<Org> }): z.input<O> | Promise<z.input<O>>;
}

/** A twin handler: the definition with its method. */
export interface TwinEndpoint<Org extends TwinOrg = TwinOrg> {
  readonly id: string;
  readonly method: Method;
  readonly def: TwinEndpointDef<AnyObject, z.ZodType, Org>;
  readonly sees?: TwinSees<Org>;
}

/** Whether a scope sees the figure class of a mark (`markedField`, `markedRow`). */
export type TwinSees<Org extends TwinOrg = TwinOrg> = (scope: TwinScope<Org>, mark: string) => boolean;

export interface TwinEndpointOptions<Org extends TwinOrg = TwinOrg> {
  /** Needed when an output holds a mark: an answer leaves out each marked value that the scope does not see. */
  sees?: TwinSees<Org>;
}

/** Declares a twin handler. `mountTwin` mounts it on both routes. `twinEndpoints<Org>()` types the organisation. */
export function twinEndpoint<I extends AnyObject = z.ZodObject<Record<string, never>>, O extends z.ZodType = z.ZodUnknown, Org extends TwinOrg = TwinOrg>(
  def: TwinEndpointDef<I, O, Org>,
  opts: TwinEndpointOptions<Org> = {},
): TwinEndpoint<Org> {
  if (!/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/.test(def.id)) {
    throw new LaunchwrightError('console.twin.id', `Twin route id "${def.id}" is not dotted lower-case words such as links.list.`);
  }
  return Object.freeze({ id: def.id, method: def.method ?? 'GET', def: def as unknown as TwinEndpointDef<AnyObject, z.ZodType, Org>, ...opts });
}

/** `twinEndpoint` for the organisation type of one kind: `const twin = twinEndpoints<Partner>()`. */
export function twinEndpoints<Org extends TwinOrg>(opts: TwinEndpointOptions<Org> = {}): <I extends AnyObject = z.ZodObject<Record<string, never>>, O extends z.ZodType = z.ZodUnknown>(
  def: TwinEndpointDef<I, O, Org>,
) => TwinEndpoint<Org> {
  return (def) => twinEndpoint(def, opts);
}

/** The gates of one twin route. */
export interface TwinLeaves {
  /** The leaf of the kind route, or a list of which any one admits. */
  leaf: string | readonly string[];
  /** The RBAC leaf of the operator route, or a list of which the operator needs each one. */
  operator: string | readonly [string, ...string[]];
  /** A feature switch of the organisation. Off: the kind route answers 404; the operator route still answers. */
  feature?: string;
}

export interface TwinBuilder {
  /** Mounts `handler` at `<prefix><path>` of the kind and at `<operatorPrefix>/:<param><path>`. */
  mountTwin(path: string, handler: TwinEndpoint<any>, leaves: TwinLeaves): void;
}

export interface TwinRoutesOptions {
  /** The console kind, registered in `CONSOLE_KINDS`. */
  kind: string;
  /** The module that owns the routes, for the route table and config `routes`. */
  module: string;
  /** The API version. Default `v1`. */
  version?: string;
}

/** The scope a gate found, for the handler of the same request. */
const SCOPE_VAR = 'console.twin.scope';

/** How long a scope stamp lives: longer than any cached answer, so no answer outlives a write. */
const STAMP_TTL_MS = 3_600_000;

/** The default life of a cached twin answer. */
export const TWIN_CACHE_TTL_MS = 60_000;

const stampKey = (kind: string, orgId: string): string => `console.twin:${kind}:${orgId}:stamp`;

/** Marks a write to the organisation, so the next twin read of it misses the cache. Call it after a write outside a twin route. */
export async function stampTwinScope(cache: TwinCache, kind: string, orgId: string, now: number): Promise<void> {
  await cache.set(stampKey(kind, orgId), `${now}-${randomUUID().slice(0, 8)}`, STAMP_TTL_MS);
}

const holds = (permissions: ReadonlySet<string>, leaf: string | readonly string[]): boolean =>
  typeof leaf === 'string' ? permissions.has(leaf) : leaf.some((l) => permissions.has(l));

/** The marks of the output of `handler` that `scope` sees, sorted. */
const seenMarks = (handler: TwinEndpoint, scope: TwinScope): string[] =>
  handler.def.output === undefined ? [] : [...marksOf(handler.def.output)].filter((mark) => handler.sees?.(scope, mark) === true).sort();

/** The answer without the marked values that the scope does not see. An answer that is hidden as a whole gives 404. */
function visible(handler: TwinEndpoint, scope: TwinScope, out: unknown): unknown {
  if (handler.def.output === undefined || out === undefined || out instanceof Response) return out;
  const kept = dropMarked(handler.def.output, out, (mark) => handler.sees?.(scope, mark) === true);
  if (kept === undefined) throw new HttpError(404, 'http.not_found', 'Not found');
  return kept;
}

/** The cache key of one answer: the route, the organisation stamp, who asks, the leaves, the marks it sees and the query. */
async function answerKey(cache: TwinCache, scope: TwinScope, routeId: string, marks: readonly string[], input: unknown): Promise<string> {
  const stamp = (await cache.get<string>(stampKey(scope.kind, scope.org.id))) ?? '0';
  const leaves = sha256Hex([...scope.permissions].sort().join(',')).slice(0, 16);
  const who = `${scope.operatorView ? 'operator' : 'member'}:${scope.actorId}:${scope.accountId}`;
  return `console.twin:${scope.kind}:${scope.org.id}:${stamp}:${routeId}:${who}:${leaves}:${marks.join('+')}:${sha256Hex(stableJson(input ?? null))}`;
}

/** Runs the handler through the answer cache of the kind. The marks of the output drop on each request, after the cache. */
async function answer(def: ConsoleKindDef, handler: TwinEndpoint, ctx: RequestContext, scope: TwinScope, input: unknown): Promise<unknown> {
  const call = (): Promise<unknown> => Promise.resolve(handler.def.handle({ input: input as z.output<AnyObject>, ctx, scope }));
  const cache = def.cache;
  if (cache === undefined) return visible(handler, scope, await call());
  if (handler.method !== 'GET') {
    const out = await call();
    await stampTwinScope(cache, scope.kind, scope.org.id, ctx.get(CLOCK).now());
    return visible(handler, scope, out);
  }
  const key = await answerKey(cache, scope, handler.id, seenMarks(handler, scope), input);
  const hit = await cache.get(key);
  if (hit !== undefined) return visible(handler, scope, hit);
  const out = await call();
  if (out !== undefined && !(out instanceof Response)) await cache.set(key, out, def.cacheTtlMs ?? TWIN_CACHE_TTL_MS);
  return visible(handler, scope, out);
}

const scopeOf = (ctx: RequestContext): TwinScope => {
  const scope = ctx.vars.get(SCOPE_VAR);
  if (scope === undefined) throw new LaunchwrightError('console.twin.scope', 'A twin handler ran without the scope of its gate.');
  return scope as TwinScope;
};

/** The gate of the kind route: the session scope (401), the leaf (403), then the feature switch (404). */
function kindGate(def: ConsoleKindDef, leaves: TwinLeaves) {
  return async (ctx: RequestContext): Promise<void> => {
    const session = await def.session(ctx);
    if (session === null) throw new HttpError(401, 'auth.required', 'Authentication is required.');
    if (!holds(session.permissions, leaves.leaf)) throw new HttpError(403, 'api.permission.denied', `This call needs the permission ${String(leaves.leaf)}`);
    if (leaves.feature !== undefined && !(await def.feature!(session.org, leaves.feature))) throw new HttpError(404, 'http.not_found', 'Not found');
    ctx.vars.set(SCOPE_VAR, { ...session, kind: def.kind, operatorView: false } satisfies TwinScope);
  };
}

/** 403 for an operator, or a key or token of one, that lacks a leaf: the rule of `endpoint()` for its `permission`. A `gate` uses it for a second leaf. */
export async function needsEach(ctx: RequestContext, leaves: readonly string[]): Promise<void> {
  const cfg = apiSettings(ctx.container);
  const scopes = actorScopes(ctx);
  for (const leaf of leaves) {
    const inScope = scopes === undefined || scopesAllow(scopes, leaf, cfg.scopes.aliases);
    const scopeOnly = scopes !== undefined && cfg.authorize === 'scopes';
    if (!inScope || (!scopeOnly && !(await canInRequest(ctx, rbacActor(ctx), leaf)))) throw new HttpError(403, 'api.permission.denied', `This call needs the permission ${leaf}`);
  }
}

/** The gate of the operator route: the leaves after the first (403), then the organisation of the path (404). The operator holds every leaf of the kind. */
function operatorGate(def: ConsoleKindDef, param: string, leaves: readonly string[]) {
  return async (ctx: RequestContext): Promise<void> => {
    await needsEach(ctx, leaves);
    const org = await def.org(ctx, ctx.params[param] ?? '');
    if (org === null) throw new HttpError(404, 'http.not_found', 'Not found');
    const operator = rbacActor(ctx).userId;
    const scope: TwinScope = { kind: def.kind, org, actorId: operator, accountId: operator, operatorView: true, permissions: new Set(def.leaves()) };
    ctx.vars.set(SCOPE_VAR, scope);
  };
}

/** The input of the operator route: the handler input with the organisation parameter. */
function operatorInput(input: AnyObject | undefined, param: string): AnyObject {
  const base = input ?? z.object({});
  if (param in base.shape) throw new LaunchwrightError('console.twin.param', `A twin input may not hold the field ${param}: the operator route takes it from the path.`);
  return base.extend({ [param]: z.string().min(1) });
}

interface Mount {
  path: string;
  handler: TwinEndpoint;
  leaves: TwinLeaves;
}

function mountKind(a: ApiBuilder, def: ConsoleKindDef, m: Mount): void {
  const ep = m.handler.def;
  const made = endpoint({
    summary: ep.summary,
    ...(ep.description !== undefined ? { description: ep.description } : {}),
    tags: [def.kind],
    ...(ep.input !== undefined ? { input: ep.input } : {}),
    ...(ep.output !== undefined ? { output: ep.output } : {}),
    permission: null,
    ...(ep.audit !== undefined ? { audit: ep.audit } : {}),
    meta: { twin: { kind: def.kind, leaf: m.leaves.leaf } },
    gate: kindGate(def, m.leaves),
    handle: ({ input, ctx }) => answer(def, m.handler, ctx, scopeOf(ctx), input) as Promise<z.input<z.ZodType>>,
  });
  add(a, m.handler.method)(m.path, made, { id: `console.${def.kind}.${m.handler.id}` });
}

function mountOperator(a: ApiBuilder, def: ConsoleKindDef, param: string, m: Mount): void {
  const ep = m.handler.def;
  const { operator } = m.leaves;
  const [first, ...rest] = typeof operator === 'string' ? ([operator] as const) : operator;
  const made = endpoint({
    summary: ep.summary,
    ...(ep.description !== undefined ? { description: ep.description } : {}),
    tags: [`console.${def.kind}`],
    input: operatorInput(ep.input, param),
    ...(ep.output !== undefined ? { output: ep.output } : {}),
    permission: first,
    ...(ep.audit !== undefined ? { audit: ep.audit as AuditOptions<unknown, unknown> } : {}),
    meta: { twin: { kind: def.kind, operator } },
    gate: operatorGate(def, param, rest),
    handle: ({ input, ctx }) => {
      const own: Record<string, unknown> = { ...(input as Record<string, unknown>) };
      delete own[param];
      return answer(def, m.handler, ctx, scopeOf(ctx), own) as Promise<z.input<z.ZodType>>;
    },
  });
  add(a, m.handler.method)(`/:${param}${m.path === '/' ? '' : m.path}`, made, { id: `console.${def.kind}.operator.${m.handler.id}` });
}

function add(a: ApiBuilder, method: Method): ApiBuilder['get'] {
  const by: Record<Method, ApiBuilder['get']> = { GET: a.get, POST: a.post, PUT: a.put, PATCH: a.patch, DELETE: a.delete };
  return by[method];
}

/**
 * The twin routes of a console kind. Call it after `app.boot()`, once the module of the kind has
 * registered it in `CONSOLE_KINDS`. The kind routes take the auth and the audience of the kind;
 * the operator routes take config `console.routes.auth`.
 */
export function twinRoutes(app: Container, opts: TwinRoutesOptions, build: (t: TwinBuilder) => void): ModuleRouteTable {
  const def = app.get(CONSOLE_KINDS).get(opts.kind);
  const param = def.param ?? 'slug';
  const mounts: Mount[] = [];
  build({
    mountTwin(path, handler, leaves) {
      if (leaves.feature !== undefined && def.feature === undefined) {
        throw new LaunchwrightError('console.twin.feature', `Twin route ${handler.id} names the feature ${leaves.feature}, and the console kind ${def.kind} has no feature().`);
      }
      if (handler.sees === undefined && handler.def.output !== undefined && marksOf(handler.def.output).size > 0) {
        throw new LaunchwrightError('console.twin.mark', `The output of twin route ${handler.id} holds marks, and its handler has no sees rule. Declare it with twinEndpoints({ sees }).`);
      }
      mounts.push({ path, handler, leaves });
    },
  });
  const operatorAuth = consoleSettings(app).routes.auth;
  return moduleRoutes(opts.module, (r) => {
    r.api({ version: opts.version ?? 'v1', name: `${opts.module}.twin` }, (v) => {
      v.group({ prefix: def.prefix, ...(def.auth !== undefined ? { auth: [...[def.auth].flat()] } : {}), ...(def.audience !== undefined ? { audience: def.audience } : {}) }, (a) => {
        for (const m of mounts) mountKind(a, def, m);
      });
      v.group({ prefix: def.operatorPrefix, ...(operatorAuth !== undefined ? { auth: operatorAuth } : {}) }, (a) => {
        for (const m of mounts) mountOperator(a, def, param, m);
      });
    });
  });
}
