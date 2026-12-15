import { declaredKey, type EnvKeyScope, type EnvRegistry } from '@launchwrighthq/env';
import { type DeployApp, processesOf } from './apps.mts';

/**
 * Who gets an env key in a target with apps: the processes of the app,
 * and `moduleKeys`, the key and family names that the modules of the app declare. A key reaches a
 * process when it is in `moduleKeys`, or when its `apps` list names the app or `<app>.<process>`.
 * Every other key is absent.
 */
export interface AppSlice {
  processes: string[];
  moduleKeys: ReadonlySet<string>;
  /** The key and family names that the modules of the app give scope `operator` (`appOperatorKeys`). */
  operatorKeys?: ReadonlySet<string>;
  /** The key and family names that the modules of the app give scope `tool` (`appOperatorKeys` with `tool`). */
  toolKeys?: ReadonlySet<string>;
}

/** The scopes of the module keys of an app that no app reads. */
export type ModuleScopes = Pick<AppSlice, 'operatorKeys' | 'toolKeys'>;

/** The part of an env key or family that says who gets it. */
interface KeyReach {
  name: string;
  family?: string | undefined;
  apps?: string[] | undefined;
}

/**
 * True when the key reaches a process of `app`. Without a slice (a target with no `apps`), a key
 * reaches the app when it has no `apps` list or the list names the app.
 */
export function reachesApp(key: KeyReach, app: string, slice?: AppSlice): boolean {
  if (!slice) return key.apps === undefined || key.apps.includes(app);
  if (slice.moduleKeys.has(key.family ?? key.name)) return true;
  const apps = key.apps;
  if (apps === undefined) return false;
  return apps.includes(app) || slice.processes.some((p) => apps.includes(`${app}.${p}`));
}

/**
 * The slice of `app`. `moduleKeys` holds the names that the modules of the app declare
 * (`appModuleKeys`). `processes` are the processes that the target deploys, by default every one.
 * `scopes` takes a set as the `operatorKeys` alone, the form of the published API before `toolKeys`.
 */
export function appSlice(app: DeployApp, moduleKeys: ReadonlySet<string>, processes: string[] = processesOf(app).map((p) => p.name), scopes: ModuleScopes | ReadonlySet<string> = {}): AppSlice {
  if (isKeySet(scopes)) return appSlice(app, moduleKeys, processes, { operatorKeys: scopes });
  const out: AppSlice = { processes, moduleKeys };
  if (scopes.operatorKeys !== undefined) out.operatorKeys = scopes.operatorKeys;
  if (scopes.toolKeys !== undefined) out.toolKeys = scopes.toolKeys;
  return out;
}

function isKeySet(value: ModuleScopes | ReadonlySet<string>): value is ReadonlySet<string> {
  return typeof (value as ReadonlySet<string>).has === 'function';
}

/** A scope that no app reads: `operator` (the deploy run and CI) or `tool` (the commands of a workstation and CI). */
export type NoAppScope = 'operator' | 'tool';

/**
 * The scope of a key that no app may get, or undefined when an app may get it. It is the key's
 * `scope`, else the scope that a module of the app gives it. The project `env.toml` overrides the
 * scope of a module.
 */
export function noAppScope(key: KeyReach & { scope?: EnvKeyScope | undefined }, slice?: AppSlice): NoAppScope | undefined {
  const name = key.family ?? key.name;
  const scope = key.scope ?? (slice?.toolKeys?.has(name) ? 'tool' : slice?.operatorKeys?.has(name) ? 'operator' : 'app');
  return scope === 'operator' || scope === 'tool' ? scope : undefined;
}

/** True when the key has scope `operator`, or no scope and a module of the app gives it scope `operator`. */
export function operatorOnly(key: KeyReach & { scope?: EnvKeyScope | undefined }, slice?: AppSlice): boolean {
  return noAppScope(key, slice) === 'operator';
}

/** True when no app may get the key: its scope is `operator` or `tool` (`noAppScope`). */
export function noAppReads(key: KeyReach & { scope?: EnvKeyScope | undefined }, slice?: AppSlice): boolean {
  return noAppScope(key, slice) !== undefined;
}

/**
 * The apps that check each target-level required key (`requiredKeys` of the target, the backup
 * key): every app of `apps` whose slice holds the key. A key that no slice holds, or that the
 * registry does not declare, goes to `primary`, so the check still covers it.
 */
export function targetKeyApps(keys: string[], registry: EnvRegistry | undefined, apps: string[], primary: string, slices: ReadonlyMap<string, AppSlice>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (app: string, key: string): void => void (out[app] ??= []).push(key);
  for (const key of keys) {
    const declared = registry ? declaredKey(registry, key) : undefined;
    const holders = declared ? apps.filter((a) => reachesApp(declared, a, slices.get(a))) : [];
    for (const app of holders.length > 0 ? holders : [primary]) add(app, key);
  }
  return out;
}
