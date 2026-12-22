// `lw --tenant <slug> <command>`: the run of a module command or a project command as one tenant.
import type { AppLike } from '../commands/modules.mts';
import type { InstalledModule } from '../installed.mts';
import { importFrom } from '../loader.mts';
import { CliError } from '../registry.mts';

/** An app, with the exports of its modules. */
export interface OpenApp {
  app: AppLike;
  namespaces: Map<string, Record<string, unknown>>;
}

type AsTenantSlug = <T>(slug: string, fn: (tenant: { id: string }) => PromiseLike<T> | T, tenants: unknown) => Promise<T>;
type AsTenant = <T>(id: string, fn: () => PromiseLike<T> | T) => Promise<T>;
type RunInAppFrame = <T>(app: AppLike, fn: () => T) => T;

/** Takes a leading `--tenant <slug>` or `--tenant=<slug>` off `argv`. Throws CliError for `--tenant` without a slug. */
export function takeTenantOption(argv: string[]): { tenant?: string; argv: string[] } {
  const first = argv[0];
  if (first === undefined || (first !== '--tenant' && !first.startsWith('--tenant='))) return { argv };
  const tenant = first === '--tenant' ? argv[1] : first.slice('--tenant='.length);
  if (!tenant || tenant.startsWith('-')) throw new CliError('lw --tenant needs the slug of a tenant, for example lw --tenant acme report');
  return { tenant, argv: argv.slice(first === '--tenant' ? 2 : 1) };
}

/** Module `tenancy` of the project. Throws CliError when it is not installed. */
export function tenancyModule(installed: InstalledModule[]): InstalledModule {
  const found = installed.find((m) => m.name === 'tenancy');
  if (found === undefined) throw new CliError('lw --tenant needs module tenancy, which this project does not have; run lw add tenancy', { exitCode: 1 });
  return found;
}

/**
 * The id of the tenant with `slug`. The app of `open` only registers its providers and reads the
 * tenant. It closes before the command opens a database, because a PGlite folder takes one connection.
 */
export async function tenantIdOf(slug: string, open: () => Promise<OpenApp>): Promise<string> {
  const { app, namespaces } = await open();
  try {
    const ns = namespaces.get('tenancy') as { asTenantSlug: AsTenantSlug; TENANTS: unknown };
    return await ns.asTenantSlug(slug, (tenant) => tenant.id, app.get(ns.TENANTS));
  } finally {
    await app.shutdown();
  }
}

/**
 * Runs `fn`, the command itself, as the tenant with `id`. Without an id, a command with an app runs
 * in the frame of that app, whose tenant is the default one under `db.defaultTenant`.
 */
export async function runAsTenant<T>(root: string, id: string | undefined, opened: OpenApp | undefined, fn: () => Promise<T>): Promise<T> {
  if (id !== undefined) {
    const { asTenant } = (await importFrom(root, '@launchwrighthq/db')) as { asTenant: AsTenant };
    return asTenant(id, fn);
  }
  const db = opened?.namespaces.get('db') as { runInAppFrame: RunInAppFrame } | undefined;
  return opened === undefined || db === undefined ? fn() : db.runInAppFrame(opened.app, fn);
}
