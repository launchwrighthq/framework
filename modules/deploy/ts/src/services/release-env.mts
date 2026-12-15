import { declaredKey, type EnvKey, type EnvRegistry, familyMember, keyInEnvironment, sliceEnv } from '@launchwrighthq/env';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { SecretsDriver } from '@launchwrighthq/secrets';
import type { EarlierStep } from '../drivers/step/contract.mts';
import { type AppSlice, type NoAppScope, noAppReads, noAppScope, reachesApp } from './app-env.mts';
import { COMPUTE_KIND, computedEnv } from './computed-env.mts';

export interface ReleaseEnvInput {
  /** The env registry of the project. With it, the app's keys come from the registry. */
  registry?: EnvRegistry;
  /** The secret store that holds the values. */
  store: SecretsDriver;
  app: string;
  env: string;
  /** The keys to read when there is no registry. */
  keys?: string[];
  /** For a target with apps: the processes of the app and the keys its modules declare. */
  slice?: AppSlice;
  /** The values of the `[secrets] computed` keys, from `computedKeys`. They win over the store. */
  computed?: Readonly<Record<string, string>>;
}

/**
 * The env values of one app in one environment. A plain value from the registry's
 * `[environments.<env>]` applies first. A value in the store wins, and a computed value wins over
 * both. With a registry, each computed key must be declared. A family member that no
 * `members` list names comes in too. A key whose `environments` list leaves out `env` stays out,
 * with no value and no check. A required key with no value throws `deploy.env.missing`,
 * except a key of scope `operator` or `tool`, which the app never reads. Such a key with a value
 * throws `deploy.env.operator` or `deploy.env.tool`. Each error names the keys and never a value.
 */
export async function releaseEnv(input: ReleaseEnvInput): Promise<Record<string, string>> {
  const { registry, store } = input;
  const computed = input.computed ?? {};
  if (!registry) {
    const out: Record<string, string> = {};
    const missing: string[] = [];
    for (const key of (input.keys ?? []).filter((k) => !Object.hasOwn(computed, k))) {
      const v = await store.get(key);
      if (v === undefined) missing.push(key);
      else out[key] = v;
    }
    if (missing.length > 0) throw missingError(missing, input);
    return { ...out, ...computed };
  }
  checkDeclared(registry, Object.keys(computed), input);
  const plain = registry.environments[input.env] ?? {};
  const forApp = (k: EnvKey): boolean => keyInEnvironment(k, input.env) && reachesApp(k, input.app, input.slice);
  const keys = [...registry.keys, ...(await unlistedMembers(registry, input, plain))].filter(forApp);
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = computed[key.name] ?? (await store.get(key.name)) ?? plain[key.name] ?? key.default;
    if (value !== undefined) values[key.name] = value;
  }
  const carried = keys.filter((k) => values[k.name] !== undefined).map((k) => ({ name: k.name, scope: noAppScope(k, input.slice) }));
  refuseNoAppKeys(carried, `app ${input.app}`, input.env, input.store.name, { app: input.app });
  const missing = keys.filter((k) => k.required && !noAppReads(k, input.slice) && (values[k.name] ?? '') === '').map((k) => k.name);
  if (missing.length > 0) throw missingError(missing, input);
  return input.slice ? values : sliceEnv(registry, input.app, values);
}

/**
 * Throws when a release env would hold a key that no app reads. `deploy.env.operator` names the keys
 * of scope `operator`, which only the deploy run and CI read. `deploy.env.tool` names the keys of
 * scope `tool`, which only the commands of a workstation and CI read. Each names keys, never a value.
 */
function refuseNoAppKeys(keys: readonly { name: string; scope: NoAppScope | undefined }[], who: string, env: string, store: string, context: Record<string, string>): void {
  const of = (scope: NoAppScope): string[] => keys.filter((k) => k.scope === scope).map((k) => k.name);
  const operator = of('operator');
  if (operator.length > 0) {
    throw new LaunchwrightError(
      'deploy.env.operator',
      `${who} in ${env}: the release env holds operator-only keys ${operator.join(', ')}; remove them from the ${store} store and [environments.${env}], or give them scope both in env.toml`,
      { context: { ...context, env, keys: operator } },
    );
  }
  const tool = of('tool');
  if (tool.length > 0) {
    throw new LaunchwrightError(
      'deploy.env.tool',
      `${who} in ${env}: the release env holds tool keys ${tool.join(', ')}, which no app and no deploy reads; remove them from the ${store} store and [environments.${env}]`,
      { context: { ...context, env, keys: tool } },
    );
  }
}

/**
 * The env slice of each process of an app, by process name, from `values`, the
 * values of the app. Without a registry, each process gets every value.
 */
export function processEnv(registry: EnvRegistry | undefined, app: string, values: Record<string, string>, slice: AppSlice): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const p of slice.processes) out[p] = registry ? sliceEnv(registry, app, values, { process: p, moduleKeys: slice.moduleKeys }) : { ...values };
  return out;
}

/**
 * The members of the registry families of the app that no `members` list names, such as
 * `BOT_TOKEN_EAST`: the store keys with the family prefix and the plain values. A store without
 * `list` cannot show them, so a family of the app then throws `deploy.env.family`.
 */
async function unlistedMembers(registry: EnvRegistry, input: ReleaseEnvInput, plain: Record<string, string>): Promise<EnvKey[]> {
  const listed = new Set(registry.keys.map((k) => k.name));
  const names = new Set<string>();
  for (const family of registry.families ?? []) {
    if (!keyInEnvironment(family, input.env) || !reachesApp(family, input.app, input.slice)) continue;
    if (input.store.list === undefined) {
      throw new LaunchwrightError(
        'deploy.env.family',
        `app ${input.app} in ${input.env}: the ${input.store.name} store cannot list keys, so it cannot find the members of family ${family.name}. Use a store with list.`,
        { context: { app: input.app, env: input.env, family: family.name, store: input.store.name } },
      );
    }
    const prefix = family.name.slice(0, family.name.indexOf('<'));
    for (const name of [...(await input.store.list(prefix)), ...Object.keys(plain)]) {
      if (!listed.has(name) && familyMember(family.name, name) !== undefined) names.add(name);
    }
  }
  return [...names].sort().flatMap((name) => declaredKey(registry, name) ?? []);
}

export interface ExtraEnvInput {
  store: SecretsDriver;
  env: string;
  registry?: EnvRegistry;
  /** `extraEnv` of the target: by extra, a map from a container variable to a store key. */
  table: Record<string, Record<string, string>>;
}

/**
 * The values of each extra service, by extra and then by container variable. A store key takes its
 * value from the store, else from `[environments.<env>]` of the registry, else from the key default.
 * A key with no value throws `deploy.env.missing`, which names the extra and the keys, never a value.
 * A key of scope `operator` or `tool` throws `deploy.env.operator` or `deploy.env.tool`.
 */
export async function extraServiceEnv(input: ExtraEnvInput): Promise<Record<string, Record<string, string>>> {
  const { store, registry } = input;
  const plain = registry?.environments[input.env] ?? {};
  const out: Record<string, Record<string, string>> = {};
  for (const [extra, map] of Object.entries(input.table)) {
    const declared = Object.values(map).flatMap((key) => {
      const found = registry ? declaredKey(registry, key) : undefined;
      return found === undefined ? [] : [{ name: key, scope: noAppScope(found) }];
    });
    refuseNoAppKeys(declared, `extra service ${extra}`, input.env, store.name, { extra });
    const values: Record<string, string> = {};
    const missing: string[] = [];
    for (const [variable, key] of Object.entries(map)) {
      const value = (await store.get(key)) ?? plain[key] ?? (registry ? declaredKey(registry, key)?.default : undefined);
      if (value === undefined || value === '') missing.push(key);
      else values[variable] = value;
    }
    if (missing.length > 0) {
      throw new LaunchwrightError('deploy.env.missing', `extra service ${extra} in ${input.env}: no value for ${missing.join(', ')} in the ${store.name} store`, {
        context: { extra, env: input.env, keys: missing },
      });
    }
    out[extra] = values;
  }
  return out;
}

/** The values of the `[secrets] computed` keys in a run, and the `<step>.env` outputs that they still wait for. */
export interface ComputedKeys {
  values: Record<string, string>;
  waits: string[];
}

/**
 * The value of each key of `[secrets] computed` from the `env` of the compute steps of the run. A
 * listed key with no value waits when a compute step of the run waits for its apply. Else it
 * throws `deploy.env.computed`, which names the keys and never a value.
 */
export function computedKeys(listed: readonly string[], earlier: readonly EarlierStep[]): ComputedKeys {
  const run = runComputedKeys(listed, earlier);
  if (run.missing.length === 0 || run.waits.length > 0) return { values: run.values, waits: run.waits };
  throw noComputedValue(run.missing, earlier, 'no compute step of this run gives a value');
}

/** The computed keys that the compute steps of the run give, the listed keys that none gives, and the `<step>.env` outputs that wait. Never throws for a missing key. */
export function runComputedKeys(listed: readonly string[], earlier: readonly EarlierStep[]): ComputedKeys & { missing: string[] } {
  const given = computedEnv(earlier);
  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const key of listed) {
    if (Object.hasOwn(given, key)) values[key] = given[key] as string;
    else missing.push(key);
  }
  const waits = missing.length === 0 ? [] : earlier.filter((s) => s.kind === COMPUTE_KIND && s.pending?.includes('env')).map((s) => `${s.name}.env`);
  return { values, waits, missing };
}

/**
 * Reads `keys` from the release env that runs on a node of the target, or gives null when no node
 * runs a release.
 */
export type ReleaseEnvReader = (keys: readonly string[]) => Promise<Record<string, string> | null>;

/**
 * The value of each `[secrets] computed` key for a release. A compute step of the run gives a key
 * first. A key that no compute step gives comes from the release env that runs on the node, so a
 * rollback run, `lw deploy plan`, `apply` and `rollback` keep the last value. Throws
 * `deploy.env.computed` for a key that neither gives. It names keys, never a value.
 */
export async function releaseComputedKeys(listed: readonly string[], earlier: readonly EarlierStep[], fromNode?: ReleaseEnvReader): Promise<Record<string, string>> {
  const run = runComputedKeys(listed, earlier);
  if (run.missing.length === 0 || run.waits.length > 0) return run.values;
  // A run with a compute step owns the keys: a key that it stops giving must fail, not keep the node value.
  if (earlier.some((s) => s.kind === COMPUTE_KIND)) throw noComputedValue(run.missing, earlier, 'no compute step of this run gives a value');
  const onNode = fromNode === undefined ? null : await fromNode(run.missing);
  const absent = run.missing.filter((k) => onNode?.[k] === undefined);
  if (absent.length > 0) {
    const why = fromNode === undefined ? 'the target driver cannot read the release env of a node' : onNode === null ? 'no node runs a release' : 'the release env of the node lacks them';
    throw noComputedValue(absent, earlier, `no compute step of this run gives a value, and ${why}`);
  }
  return { ...run.values, ...Object.fromEntries(run.missing.map((k) => [k, onNode?.[k] as string])) };
}

/**
 * The listed computed keys that some app of a target reads. Without a registry every app reads
 * every key. A key that the registry does not declare stays, so `releaseEnv` names it.
 */
export function targetComputedKeys(listed: readonly string[], registry: EnvRegistry | undefined, env: string, apps: readonly string[], slices: ReadonlyMap<string, AppSlice>): string[] {
  if (!registry) return [...listed];
  return listed.filter((name) => {
    const key = declaredKey(registry, name);
    return key === undefined || (keyInEnvironment(key, env) && apps.some((app) => reachesApp(key, app, slices.get(app))));
  });
}

/** `deploy.env.computed` for listed keys with no value. It names the keys and the compute steps, never a value. */
function noComputedValue(keys: readonly string[], earlier: readonly EarlierStep[], why: string): LaunchwrightError {
  const compute = earlier.filter((s) => s.kind === COMPUTE_KIND).map((s) => s.name);
  return new LaunchwrightError('deploy.env.computed', `[secrets] computed lists ${keys.join(', ')}, and ${why} (compute steps: ${compute.join(', ') || 'none'})`, { context: { keys: [...keys] } });
}

/** Throws `deploy.env.computed` for a computed key that the env registry does not declare: the registry gives each key its apps. */
function checkDeclared(registry: EnvRegistry, names: readonly string[], input: ReleaseEnvInput): void {
  const unknown = names.filter((name) => declaredKey(registry, name) === undefined);
  if (unknown.length === 0) return;
  throw new LaunchwrightError('deploy.env.computed', `app ${input.app} in ${input.env}: declare the computed keys ${unknown.join(', ')} in an env.toml, so the env registry gives them their apps`, {
    context: { app: input.app, env: input.env, keys: unknown },
  });
}

function missingError(missing: string[], input: ReleaseEnvInput): LaunchwrightError {
  return new LaunchwrightError('deploy.env.missing', `app ${input.app} in ${input.env}: no value for ${missing.join(', ')} in the ${input.store.name} store`, {
    context: { app: input.app, env: input.env, keys: missing },
  });
}
