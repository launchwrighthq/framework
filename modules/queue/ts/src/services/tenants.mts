// The tenant of a job, an event and a schedule.
import { asTenant, currentTenant, runInAppFrame, runInTenantFrame } from '@launchwrighthq/db';
import { type Container, LaunchwrightError } from '@launchwrighthq/kernel';

/** The container of the app that runs a job, an event or a schedule. Its default tenant holds where no tenant is stored. */
export type AppContainer = Pick<Container, 'getOr'>;

/** Gives the ids of the active tenants. The `tenancy` module binds one as `ACTIVE_TENANTS`. */
export type ActiveTenants = () => Promise<readonly string[]>;

/** The tenant that a job or an event row stores: the one the caller gives, null included, else the ambient tenant. */
export function rowTenant(given: string | null | undefined): string | null {
  return given === undefined ? (currentTenant() ?? null) : given;
}

/** `fn` in a new frame. Without `app`, the default tenant is the one that all booted apps share. */
function newFrame<T>(app: AppContainer | undefined, fn: () => T): T {
  return app === undefined ? runInTenantFrame(fn) : runInAppFrame(app, fn);
}

/** Runs `fn` in the frame of a stored tenant. A null tenant gives a new frame of `app`, never the tenant of the caller. */
export function inTenantOf<T>(app: AppContainer | undefined, tenantId: string | null, fn: () => PromiseLike<T> | T): Promise<T> {
  // The await inside the frame also runs a lazy query that `fn` returns.
  return tenantId === null ? newFrame(app, async () => await fn()) : asTenant(tenantId, fn);
}

/**
 * The tenants of a schedule with `tenants: 'each'`: the ones of `active`. Without `active`, an app
 * with config `db.defaultTenant` has its default tenant. Throws `queue.schedule.tenants` for any other app.
 */
export async function scheduleTenants(app: AppContainer | undefined, schedule: string, active: ActiveTenants | undefined): Promise<readonly string[]> {
  if (active !== undefined) return active();
  const only = newFrame(app, currentTenant);
  if (only !== undefined) return [only];
  throw new LaunchwrightError(
    'queue.schedule.tenants',
    `Schedule "${schedule}" runs for each tenant, but nothing gives the tenants. Add the tenancy module, or set db.defaultTenant to true.`,
    { context: { schedule } },
  );
}
