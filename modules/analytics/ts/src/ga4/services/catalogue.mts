// The GA4 event catalogue: event definitions, the GA4 limits on names and params, the registry
// of strict mode, and the params check that the browser and the server run before a send.
// It imports zod and the kernel error class only, so a browser bundle can load it.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { z } from 'zod';

/** The GA4 collection limits (Measurement Protocol and gtag.js). */
export const GA4_LIMITS = Object.freeze({
  nameLength: 40,
  params: 25,
  paramNameLength: 40,
  valueLength: 100,
  items: 200,
  userProperties: 25,
  eventsPerRequest: 25,
});

/** Params whose value GA4 keeps longer than `GA4_LIMITS.valueLength`, in characters. */
export const GA4_LONG_VALUES: Readonly<Record<string, number>> = Object.freeze({ page_location: 1000, page_referrer: 420, page_title: 300 });

/** Name prefixes that GA4 keeps for itself, for events and params. */
export const GA4_RESERVED_PREFIXES: readonly string[] = Object.freeze(['google_', 'ga_', 'firebase_']);

/** Event names that GA4 collects by itself and refuses from a project. */
export const GA4_RESERVED_NAMES: ReadonlySet<string> = new Set([
  'ad_activeview', 'ad_click', 'ad_exposure', 'ad_impression', 'ad_query', 'ad_reward', 'adunit_exposure',
  'app_background', 'app_clear_data', 'app_exception', 'app_install', 'app_remove', 'app_store_refund',
  'app_store_subscription_cancel', 'app_store_subscription_convert', 'app_store_subscription_renew',
  'app_uninstall', 'app_update', 'app_upgrade', 'dynamic_link_app_open', 'dynamic_link_app_update',
  'dynamic_link_first_open', 'error', 'first_open', 'first_visit', 'in_app_purchase', 'notification_dismiss',
  'notification_foreground', 'notification_open', 'notification_receive', 'notification_send', 'os_update',
  'screen_view', 'session_start', 'user_engagement',
]);

/** A letter, then letters, digits and `_`. */
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The transport of an event: gtag in the page, or the server through `GA4`. */
export type Ga4Via = 'client' | 'server';
export const GA4_VIAS: readonly Ga4Via[] = Object.freeze(['client', 'server']);

/** The params schema of an event. GA4 params are one flat object. */
export type Ga4ParamsSchema = z.ZodObject<z.core.$ZodShape, z.core.$ZodObjectConfig>;

/** One GA4 event. `via` absent: the mode picks the transport. */
export interface Ga4Event<S extends Ga4ParamsSchema = Ga4ParamsSchema, N extends string = string> {
  readonly name: N;
  readonly schema: S;
  readonly via: Ga4Via | undefined;
  /** The same event with another `via`. It replaces this definition in the registry. */
  with(opts: { via?: Ga4Via }): Ga4Event<S, N>;
}

/** The params that a send of `E` takes. */
export type Ga4Params<E extends Ga4Event> = z.input<E['schema']>;

function invalid(field: string, message: string, context: Record<string, unknown> = {}, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('analytics.ga4.invalid', `GA4 ${field}: ${message}`, { ...(cause === undefined ? {} : { cause }), context: { ...context, field } });
}

function reservedPrefix(name: string): string | undefined {
  return GA4_RESERVED_PREFIXES.find((p) => name.toLowerCase().startsWith(p));
}

/** Throws `analytics.ga4.invalid` with field `name` for a name that GA4 refuses or keeps. */
export function checkGa4EventName(name: string): void {
  if (typeof name !== 'string' || !NAME.test(name)) throw invalid('name', `"${String(name)}" must be a letter followed by letters, digits and "_"`, { name });
  if (name.length > GA4_LIMITS.nameLength) throw invalid('name', `"${name}" is ${name.length} characters; the limit is ${GA4_LIMITS.nameLength}`, { name });
  const prefix = reservedPrefix(name);
  if (prefix !== undefined) throw invalid('name', `"${name}" starts with the reserved prefix "${prefix}"`, { name });
  if (GA4_RESERVED_NAMES.has(name)) throw invalid('name', `"${name}" is a name that GA4 collects by itself`, { name });
}

/** Throws `analytics.ga4.invalid` for a param list over the GA4 count, or a param name that GA4 refuses. */
function checkParamNames(event: string, names: readonly string[]): void {
  if (names.length > GA4_LIMITS.params) {
    throw invalid('params', `event "${event}" has ${names.length} params; the limit is ${GA4_LIMITS.params}`, { name: event, count: names.length });
  }
  for (const param of names) {
    const field = `params.${param}`;
    if (!NAME.test(param)) throw invalid(field, `"${param}" must be a letter followed by letters, digits and "_"`, { name: event });
    if (param.length > GA4_LIMITS.paramNameLength) {
      throw invalid(field, `"${param}" is ${param.length} characters; the limit is ${GA4_LIMITS.paramNameLength}`, { name: event });
    }
    const prefix = reservedPrefix(param);
    if (prefix !== undefined) throw invalid(field, `"${param}" starts with the reserved prefix "${prefix}"`, { name: event });
  }
}

/** Throws `analytics.ga4.invalid` for a string value over its GA4 length, in the params and in each item. */
function checkValues(event: string, params: Record<string, unknown>, path = 'params'): void {
  for (const [key, value] of Object.entries(params)) {
    const field = `${path}.${key}`;
    if (typeof value === 'string') {
      const limit = path === 'params' ? (GA4_LONG_VALUES[key] ?? GA4_LIMITS.valueLength) : GA4_LIMITS.valueLength;
      if (value.length > limit) throw invalid(field, `the value is ${value.length} characters; the limit is ${limit}`, { name: event });
    } else if (Array.isArray(value)) {
      if (key === 'items' && value.length > GA4_LIMITS.items) throw invalid(field, `${value.length} items; the limit is ${GA4_LIMITS.items}`, { name: event });
      value.forEach((entry, i) => {
        if (entry !== null && typeof entry === 'object') checkValues(event, entry as Record<string, unknown>, `${field}.${i}`);
      });
    }
  }
}

/** The definitions of strict mode, one per event name. The last definition of a name wins. */
export class Ga4Registry {
  private readonly defs = new Map<string, Ga4Event>();

  register(def: Ga4Event): void {
    this.defs.set(def.name, def);
  }

  get(name: string): Ga4Event | undefined {
    return this.defs.get(name);
  }

  list(): Ga4Event[] {
    return [...this.defs.values()];
  }
}

const SLOT = Symbol.for('launchwright.analytics.ga4.registry');

/** The registry of this process. Two copies of the package in one bundle share it. */
export const ga4Registry: Ga4Registry = ((globalThis as Record<symbol, unknown>)[SLOT] ??= new Ga4Registry()) as Ga4Registry;

function build<S extends Ga4ParamsSchema, N extends string>(name: N, schema: S, via: Ga4Via | undefined): Ga4Event<S, N> {
  const def: Ga4Event<S, N> = Object.freeze({
    name,
    schema,
    via,
    with: (opts: { via?: Ga4Via }) => build(name, schema, opts.via),
  });
  ga4Registry.register(def);
  return def;
}

/**
 * Defines a GA4 event and registers it for strict mode. Throws `analytics.ga4.invalid` with the
 * field for a name or a param list that breaks a GA4 limit.
 */
export function defineGa4Event<N extends string, S extends Ga4ParamsSchema>(name: N, schema: S, opts: { via?: Ga4Via } = {}): Ga4Event<S, N> {
  checkGa4EventName(name);
  // A shape check, not instanceof: a project can hold a second copy of zod.
  if (schema === null || typeof schema !== 'object' || typeof schema.safeParse !== 'function' || typeof schema.shape !== 'object') {
    throw invalid('params', `event "${name}" needs a z.object schema of its params`, { name });
  }
  checkParamNames(name, Object.keys(schema.shape));
  if (opts.via !== undefined && !GA4_VIAS.includes(opts.via)) throw invalid('via', `"${String(opts.via)}" must be "client" or "server"`, { name });
  return build(name, schema, opts.via);
}

export interface Ga4CheckOptions {
  /** Refuse a name that no definition registered (`analytics.ga4.strict`). */
  strict?: boolean;
  registry?: Ga4Registry;
}

/**
 * The params of one send, checked. A registered event parses its params with its schema, and
 * the result is what goes on the wire. An unknown name passes the name and param rules only,
 * or throws `analytics.ga4.unknown` in strict mode. A bad value throws `analytics.ga4.invalid`
 * with the field.
 */
export function checkGa4Params(event: string | Ga4Event, params: Record<string, unknown> = {}, opts: Ga4CheckOptions = {}): Record<string, unknown> {
  const name = typeof event === 'string' ? event : event.name;
  const def = typeof event === 'string' ? (opts.registry ?? ga4Registry).get(event) : event;
  let out: Record<string, unknown>;
  if (def === undefined) {
    checkGa4EventName(name);
    if (opts.strict === true) {
      throw new LaunchwrightError('analytics.ga4.unknown', `GA4 event "${name}" has no definition. Call defineGa4Event, or set analytics.ga4.strict to false.`, { context: { name } });
    }
    if (params === null || typeof params !== 'object' || Array.isArray(params)) throw invalid('params', `event "${name}" needs a plain object of params`, { name });
    checkParamNames(name, Object.keys(params));
    out = params;
  } else {
    const parsed = def.schema.safeParse(params);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = ['params', ...(issue?.path ?? []).map(String)].join('.');
      throw invalid(field, `${issue?.message ?? 'invalid value'} (event "${name}")`, { name, issues: parsed.error.issues.map((i) => i.path.join('.')) }, parsed.error);
    }
    out = parsed.data as Record<string, unknown>;
  }
  checkValues(name, out);
  return out;
}
