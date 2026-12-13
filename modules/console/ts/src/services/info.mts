// What the console knows about the app it runs in: the environment, the release and the installed modules.
import { actorScopes, rbacActor } from '@launchwrighthq/api';
import type { RequestContext } from '@launchwrighthq/http';
import { CONFIG, type Container, devStamp, LaunchwrightError, type Stamp } from '@launchwrighthq/kernel';
import { PERMISSIONS, RBAC } from '@launchwrighthq/rbac';
import { type ConsoleConfig, consoleConfig } from '../config.mts';
import type { Me } from './wire.mts';

export interface ConsoleInfo {
  environment: string;
  /** The version and the release id of config section `stamp`. */
  version: string;
  release: string;
  modules: string[];
}

/** Bindings that no module makes: the kernel and the project itself. */
const NOT_MODULES = new Set(['kernel', 'app']);

/** Config section `console`, or its defaults when the app has no `console` provider. */
export function consoleSettings(c: Container): ConsoleConfig {
  if (!c.has(CONFIG)) return consoleConfig.parse({});
  try {
    return c.get(CONFIG).section<ConsoleConfig>('console');
  } catch (err) {
    if (err instanceof LaunchwrightError && err.code === 'kernel.config.missing') return consoleConfig.parse({});
    throw err;
  }
}

/**
 * The installed modules: each provider that bound a token, plus config `console.modules`. A
 * generic page registers only when its module is in this list.
 */
export function installedModules(app: Container, extra: readonly string[] = []): string[] {
  const names = new Set<string>(extra);
  for (const b of app.bindings()) if (!NOT_MODULES.has(b.boundBy)) names.add(b.boundBy);
  return [...names].sort();
}

/**
 * The modules whose generic page reads only the endpoints of an extension that console itself
 * gives (`queueConsole`). Such a module is in `me.modules` only when its extension is mounted.
 */
export const MOUNTED_ONLY_MODULES: readonly string[] = ['queue'];

/** The installed modules, less each module of `MOUNTED_ONLY_MODULES` whose extension `mounted` does not name. */
export function consoleModules(installed: readonly string[], mounted: readonly string[]): string[] {
  const names = new Set(installed.filter((m) => !MOUNTED_ONLY_MODULES.includes(m)));
  for (const m of mounted) if (MOUNTED_ONLY_MODULES.includes(m)) names.add(m);
  return [...names].sort();
}

/** The console info of a booted app. `mounted` names the module of each extension that `consoleRoutes` mounts. */
export function consoleInfo(app: Container, mounted: readonly string[] = []): ConsoleInfo {
  const cfg = consoleSettings(app);
  const env = (app.has(CONFIG) ? app.get(CONFIG).env : undefined) ?? 'local';
  const stamp = app.has(CONFIG) ? app.get(CONFIG).section<Stamp>('stamp') : devStamp();
  const modules = consoleModules(installedModules(app, cfg.modules), mounted);
  return { environment: cfg.environment ?? env, version: stamp.version, release: stamp.release, modules };
}

/** The name and the email of an operator, from the module that keeps the users. */
export interface OperatorProfile {
  name: string | null;
  email: string | null;
}

/** Reads the profile of the actor of a request. Null when the module does not know the user. */
export type OperatorProfileSource = (ctx: RequestContext, actor: { userId: string; tenantId: string }) => Promise<OperatorProfile | null>;

/** The text, or null when it is empty. */
function present(text: string | null | undefined): string | null {
  return text === null || text === undefined || text.trim() === '' ? null : text;
}

/**
 * The `me` answer for the actor of the request. The leaves are those the user holds in the
 * actor's tenant. A system actor holds every leaf. A key or token with scopes gives the scopes
 * that the user still holds, so the console never shows a page that its calls would refuse.
 * `operator` takes the name and the email from `profile`, and the role label of the first role.
 */
export async function meOf(ctx: RequestContext, info: ConsoleInfo, profile?: OperatorProfileSource): Promise<Me> {
  const actor = rbacActor(ctx);
  const system = actor.via === 'system';
  const rbac = ctx.get(RBAC);
  const [held, roles, person] = await Promise.all([
    system ? new Set(ctx.get(PERMISSIONS).all()) : rbac.permissionsOf(actor.userId, actor.tenantId),
    system ? [] : rbac.rolesOf(actor.userId, actor.tenantId),
    system || profile === undefined ? null : profile(ctx, { userId: actor.userId, tenantId: actor.tenantId }),
  ]);
  const scopes = actorScopes(ctx);
  const permissions = [...held].filter((p) => scopes === undefined || scopes.includes(p)).sort();
  return {
    actor: { userId: actor.userId, tenantId: actor.tenantId, via: actor.via ?? null, impersonatorId: actor.impersonatorId ?? null },
    permissions,
    tenant: { id: actor.tenantId },
    environment: info.environment,
    version: info.version,
    release: info.release,
    modules: info.modules,
    operator: { name: present(person?.name), email: present(person?.email), role: present(roles[0]?.label) },
  };
}
