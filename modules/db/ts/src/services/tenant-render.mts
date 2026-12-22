// SQL chunks that read the ambient tenant when drizzle renders a query, never when it builds one.
// So a query that one tenant built and another tenant runs takes the tenant of the run.
import { Param, type SQL, sql } from 'drizzle-orm';
import { type Ambient, ambientTenant } from './tenant-context.mts';

/** The tenant of a Db outside a bound frame: undefined takes the one of the app, null means none. */
export type TenantFallback = string | null | undefined;

/** The tenant of `db` outside a bound frame, for code that reads the ambient tenant for a query of `db`. */
export function fallbackOf(db: { orm: unknown }): TenantFallback {
  return (db.orm as { dialect?: { fallback?: TenantFallback } } | undefined)?.dialect?.fallback;
}

/** The ambient tenants that the render in progress used. Drizzle renders a query in one synchronous call. */
let rendering: Set<string> | undefined;

function textOf(ambient: Ambient): string {
  if (ambient.kind === 'one') return ambient.tenant;
  return ambient.kind === 'many' ? `many:${ambient.tenants.join(',')}` : ambient.kind;
}

/** The ambient tenant as text. Two equal texts give one query the same rows. */
export function ambientKey(fallback: TenantFallback): string {
  return textOf(ambientTenant(fallback));
}

/** Runs `render` and gives its result, with the `ambientKey` that it used, if it used one. */
export function trackTenant<T>(render: () => T): { result: T; tenant: string | undefined } {
  const before = rendering;
  const used = new Set<string>();
  rendering = used;
  try {
    const result = render();
    return { result, tenant: used.values().next().value };
  } finally {
    rendering = before;
  }
}

/** The params of `late()`. They hold SQL of the dialect, never of a caller. */
const lateParams = new WeakSet<object>();

/** True for the param of a `late()` chunk. */
export function isLate(param: object): boolean {
  return lateParams.has(param);
}

/** A chunk that `make` fills at render time. Drizzle renders the SQL that the encoder of a param gives. */
export function late(fallback: TenantFallback, make: (ambient: Ambient) => SQL): SQL {
  const encoder = {
    mapToDriverValue(): SQL {
      const ambient = ambientTenant(fallback);
      rendering?.add(textOf(ambient));
      return make(ambient);
    },
  };
  const param = new Param(true, encoder);
  lateParams.add(param);
  return sql`${param}`;
}
