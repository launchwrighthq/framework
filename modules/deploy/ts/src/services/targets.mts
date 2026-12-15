import { readFile } from 'node:fs/promises';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import type { EarlierStep } from '../drivers/step/contract.mts';
import { pendingOutput, readOutput, walkPath } from './step-values.mts';

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const CURRENCY = /^[A-Z]{3}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A `scale` key: `<app>.<process>`. */
const SCALE_KEY = /^[a-z0-9][a-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9-]*$/;

/**
 * `extraEnv` of a target: by extra service, a map from a container variable to a key of the secret
 * store. The release writes the values to `.env.extra.<extra>`.
 */
export const extraEnvTable = z.record(z.string().regex(NAME), z.record(z.string().regex(ENV_KEY), z.string().regex(ENV_KEY)));
export type ExtraEnvTable = z.infer<typeof extraEnvTable>;

/** A server the project holds: a monthly box, a tailnet host or any SSH host. */
export const serverEntry = z.object({
  /** The provider that bills it (`contabo`, `hetzner`, ...), or `manual`. */
  provider: z.string().min(1).default('manual'),
  /** The provider's id, for status and cancel. */
  id: z.string().min(1).optional(),
  /** The SSH host: an address, a DNS name or a tailnet name. */
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().min(1).optional(),
  pool: z.string().regex(NAME).optional(),
  /** The load balancer weight of this server in its origins. */
  weight: z.number().int().nonnegative().default(1),
});

/** One server type a pool may rent, with its price per hour in the pool currency. */
export const poolType = z.object({
  vcpu: z.number().positive(),
  perHour: z.number().nonnegative(),
});

/**
 * A pool of servers of one provider. An hourly pool can scale: the autoscaler rents and releases
 * its members between `min` and `max`, and never past `maxPerHour` in `currency`.
 * `types` is in order of preference.
 */
export const poolEntry = z
  .object({
    provider: z.string().min(1),
    types: z.record(z.string(), poolType).default({}),
    locations: z.array(z.string().min(1)).default([]),
    image: z.string().min(1).optional(),
    sshKeys: z.array(z.string().min(1)).default([]),
    userData: z.string().optional(),
    min: z.number().int().nonnegative().default(0),
    max: z.number().int().nonnegative().default(0),
    weight: z.number().int().nonnegative().default(1),
    currency: z.string().regex(CURRENCY).default('EUR'),
    /** The spend cap of the pool's rented members, in `currency` per hour. */
    maxPerHour: z.number().nonnegative().optional(),
    /** Added to a member's name to reach it, for example `.tail1234.ts.net`. Empty: its public IPv4. */
    hostSuffix: z.string().default(''),
    user: z.string().min(1).optional(),
    /**
     * The billing step of the provider in minutes, for example 60 for an hourly bill. With it, the
     * autoscaler releases a member only in the last `billingTailMinutes` of its step, the step that
     * ends soonest first. Without it, members go newest first at any time.
     */
    billingStepMinutes: z.number().int().positive().optional(),
    billingTailMinutes: z.number().int().positive().default(10),
  })
  .refine((p) => p.min <= p.max, { message: 'min must not be more than max', path: ['min'] });
export type PoolEntry = z.infer<typeof poolEntry>;

/** A load balancer origin: which pools and servers serve it, with a weight per pool or server. */
export const originEntry = z.object({
  pools: z.array(z.string()).default([]),
  servers: z.array(z.string()).default([]),
  weights: z.record(z.string(), z.number().int().nonnegative()).default({}),
  port: z.number().int().min(1).max(65535).default(443),
  health: z.string().startsWith('/').optional(),
});

/**
 * A node set from an output of an earlier step of the run. `output` names the output, a list of
 * objects. `name`, `host`, `port` and `user` are dotted paths into each entry; a number in a path
 * indexes a list (`ipv4s.0`).
 */
export const nodesFromEntry = z.strictObject({
  output: z.string().min(1),
  name: z.string().min(1),
  host: z.string().min(1),
  port: z.string().min(1).optional(),
  user: z.string().min(1).optional(),
});
export type NodesFrom = z.infer<typeof nodesFromEntry>;

/**
 * One deploy target. `driver` picks the driver. `hosts` and `pools` name the nodes of a compose
 * target. Every other key is a setting of the driver.
 */
export const targetEntry = z
  .object({
    driver: z.string().min(1),
    /** The environment: the env file values and the tenant folders it reads. */
    env: z.string().regex(NAME).default('production'),
    /** The app whose env keys the release gets. With `apps`, the app of the primary image. */
    app: z.string().min(1).default('api'),
    /**
     * The apps this target deploys: one image per app, and one service per process.
     * Without it, the target runs one image.
     */
    apps: z.array(z.string().regex(NAME)).min(1).optional(),
    /**
     * The extra images this target runs: names of `extra` of the `images` step. An extra image has
     * no app in `contracts/apps.json`: a web app in its own nginx image, or any product image. A
     * service runs it with `app = "<name>"`. It needs `apps`.
     */
    images: z.array(z.string().regex(NAME)).min(1).optional(),
    hosts: z.array(z.string()).default([]),
    pools: z.array(z.string()).default([]),
    /** The nodes from an output of an earlier step of the run, in place of `hosts` and `pools`. */
    nodesFrom: nodesFromEntry.optional(),
    /** Env key names each node must hold before a rollout, besides the required keys of the env registry. */
    requiredKeys: z.array(z.string().regex(ENV_KEY)).default([]),
    /** The processes this target deploys of an app of `apps`. An app with no entry deploys every process. */
    processes: z.record(z.string().regex(NAME), z.array(z.string().regex(NAME)).min(1)).optional(),
    /**
     * The copy count per process for this target, keyed by `<app>.<process>`, the deploy twin of
     * `lw dev --scale`. It overrides the process `count`. 0 deploys no copy of that process.
     */
    scale: z.record(z.string().regex(SCALE_KEY), z.number().int().min(0).max(16)).optional(),
    /** The store keys of each extra service. The compose driver gets it too, to give the extra its env file. */
    extraEnv: extraEnvTable.optional(),
  })
  .loose()
  .refine((t) => t.images === undefined || t.apps !== undefined, { message: 'images needs apps: the extra images ride with the app images of one release', path: ['images'] })
  .refine((t) => t.nodesFrom === undefined || (t.hosts.length === 0 && t.pools.length === 0), { message: 'nodesFrom gives every node of the target: remove hosts and pools', path: ['nodesFrom'] });
export type TargetEntry = z.infer<typeof targetEntry>;

/** `deploy/targets.toml`: the fleet file. It holds no credential. */
export const targetsFile = z
  .object({
    project: z.string().regex(NAME),
    /** The target that `lw deploy` uses when no target is named. */
    default: z.string().optional(),
    /**
     * Where the env values of a release come from: a driver of the secrets module (`backend`), or
     * one env file on the machine that runs the deploy (`file`, a path from the project root or an
     * absolute path). Name exactly one. `keys` lists the keys to read when there is no env registry.
     * With `file` and no registry or `keys`, the release gets every key of the file except `exclude`.
     */
    secrets: z
      .object({
        backend: z.string().min(1).optional(),
        file: z.string().min(1).optional(),
        keys: z.array(z.string()).optional(),
        exclude: z.array(z.string().regex(ENV_KEY)).default([]),
        /** Keys whose value comes from the `env` of a `compute` step of the same run, not from the store. */
        computed: z.array(z.string().regex(ENV_KEY)).optional(),
      })
      .refine((s) => (s.backend === undefined) !== (s.file === undefined), { message: 'name exactly one of backend and file' })
      .optional(),
    targets: z.record(z.string().regex(NAME), targetEntry).default({}),
    servers: z.record(z.string().regex(NAME), serverEntry).default({}),
    pools: z.record(z.string().regex(NAME), poolEntry).default({}),
    origins: z.record(z.string().regex(NAME), originEntry).default({}),
  })
  .superRefine((f, ctx) => {
    const issue = (path: (string | number)[], message: string): void => ctx.addIssue({ code: 'custom', path, message });
    if (f.default !== undefined && !(f.default in f.targets)) issue(['default'], `names target ${f.default}, which is not in [targets]`);
    for (const [name, t] of Object.entries(f.targets)) {
      t.hosts.forEach((h, i) => h in f.servers || issue(['targets', name, 'hosts', i], `names server ${h}, which is not in [servers]`));
      t.pools.forEach((p, i) => p in f.pools || issue(['targets', name, 'pools', i], `names pool ${p}, which is not in [pools]`));
    }
    for (const [name, s] of Object.entries(f.servers)) {
      if (s.pool !== undefined && !(s.pool in f.pools)) issue(['servers', name, 'pool'], `names pool ${s.pool}, which is not in [pools]`);
    }
    for (const [name, o] of Object.entries(f.origins)) {
      o.pools.forEach((p, i) => p in f.pools || issue(['origins', name, 'pools', i], `names pool ${p}, which is not in [pools]`));
      o.servers.forEach((s, i) => s in f.servers || issue(['origins', name, 'servers', i], `names server ${s}, which is not in [servers]`));
      for (const w of Object.keys(o.weights)) {
        if (!o.pools.includes(w) && !o.servers.includes(w)) issue(['origins', name, 'weights', w], `weighs ${w}, which is not a pool or server of this origin`);
      }
    }
    for (const [name, p] of Object.entries(f.pools)) {
      if (p.max > 0 && Object.keys(p.types).length === 0) issue(['pools', name, 'types'], 'a pool that can rent needs at least one type');
    }
  });
export type TargetsFile = z.infer<typeof targetsFile>;

/** Parses the text of a targets file. Throws `deploy.targets.invalid` with one line per problem, by key path. */
export function parseTargets(text: string, path = 'deploy/targets.toml'): TargetsFile {
  let raw: unknown;
  try {
    raw = parseToml(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.targets.invalid', `${path} is not valid TOML: ${messageOf(cause).split('\n')[0]}`, { cause, context: { file: path } });
  }
  const parsed = targetsFile.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
    throw new LaunchwrightError('deploy.targets.invalid', `${path} is invalid: ${problems.join('; ')}`, {
      cause: parsed.error,
      context: { file: path, problems, key: parsed.error.issues[0]?.path.map(String).join('.') },
    });
  }
  return parsed.data;
}

/** Reads and parses the targets file. A missing file throws `deploy.targets.missing` that names the path. */
export async function loadTargets(path: string): Promise<TargetsFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LaunchwrightError('deploy.targets.missing', `no targets file at ${path}. Create it, or set deploy.file in the project config.`, { cause, context: { file: path } });
    }
    throw new LaunchwrightError('deploy.targets.read', `cannot read ${path}`, { cause, context: { file: path } });
  }
  return parseTargets(text, path);
}

/** The target name to use: the one given, else `default`, else the only target. */
export function pickTarget(file: TargetsFile, name?: string): string {
  if (name !== undefined) {
    if (!(name in file.targets)) {
      throw new LaunchwrightError('deploy.target.unknown', `no target ${name} in deploy/targets.toml (known: ${Object.keys(file.targets).join(', ') || 'none'})`, { context: { target: name } });
    }
    return name;
  }
  if (file.default) return file.default;
  const names = Object.keys(file.targets);
  if (names.length === 1) return names[0] as string;
  throw new LaunchwrightError('deploy.target.ambiguous', `name a target: deploy/targets.toml has ${names.length ? names.join(', ') : 'no targets'} and no default`, { context: { targets: names } });
}

/** A compose node from a server entry. */
export interface FileNode {
  name: string;
  host: string;
  port: number;
  user?: string;
}

/** The fixed servers of a target: its `hosts`, then the servers of its `pools`, without repeats. */
export function fixedNodes(file: TargetsFile, entry: TargetEntry): FileNode[] {
  const names = [...entry.hosts, ...Object.entries(file.servers).filter(([, s]) => s.pool !== undefined && entry.pools.includes(s.pool)).map(([n]) => n)];
  return [...new Set(names)].map((name) => {
    const s = file.servers[name]!;
    return { name, host: s.host, port: s.port, ...(s.user ? { user: s.user } : {}) };
  });
}

/** A node of a target in one run: its index from 1, and with `nodesFrom` its whole output entry. */
export interface RunNode extends FileNode {
  index: number;
  entry?: Record<string, unknown>;
}

/** The fixed nodes of a target as run nodes. */
export function fixedRunNodes(file: TargetsFile, entry: TargetEntry): RunNode[] {
  return fixedNodes(file, entry).map((n, i) => ({ ...n, index: i + 1 }));
}

function nodesFromError(target: string, message: string, context: Record<string, unknown> = {}, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.target.nodes_from', `target ${target}: nodesFrom ${message}`, { ...(cause !== undefined ? { cause } : {}), context: { target, ...context } });
}

/** The text of a scalar field of an entry, or undefined when the path holds none. */
function fieldText(entry: Record<string, unknown>, path: string): string | undefined {
  const value = walkPath(entry, path.split('.'));
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

/** One node of an output entry. Throws `deploy.target.nodes_from` for an entry without a name or a host, or a bad port. */
function nodeOfEntry(target: string, spec: NodesFrom, entry: unknown, i: number): RunNode {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw nodesFromError(target, `entry ${i} of ${spec.output} is not an object`, { index: i });
  const fields = entry as Record<string, unknown>;
  const name = fieldText(fields, spec.name);
  const host = fieldText(fields, spec.host);
  if (name === undefined || host === undefined) {
    throw nodesFromError(target, `entry ${i} of ${spec.output} has no ${name === undefined ? `name at ${spec.name}` : `host at ${spec.host}`}`, { index: i });
  }
  const portText = spec.port === undefined ? undefined : fieldText(fields, spec.port);
  const port = portText === undefined ? 22 : Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw nodesFromError(target, `entry ${i} of ${spec.output} has no port 1 to 65535 at ${spec.port}`, { index: i });
  const user = spec.user === undefined ? undefined : fieldText(fields, spec.user);
  return { name, host, port, ...(user !== undefined ? { user } : {}), index: i + 1, entry: fields };
}

/**
 * The nodes of `nodesFrom` from the outputs of the earlier steps of a run. The output must be a
 * list of objects. An empty list gives no node. Throws `deploy.target.nodes_from` for a missing
 * output, an entry without a name or a host, and two entries of one name. Throws
 * `deploy.target.nodes_from_waits` for an output that an earlier step declared pending.
 */
export function resolveNodesFrom(target: string, spec: NodesFrom, earlier: readonly EarlierStep[]): RunNode[] {
  let list: unknown;
  try {
    list = readOutput(earlier, spec.output);
  } catch (cause) {
    const waits = pendingOutput(earlier, spec.output);
    if (waits !== undefined) {
      throw new LaunchwrightError('deploy.target.nodes_from_waits', `target ${target}: nodesFrom waits for ${waits}, which only the apply of that step gives`, { cause, context: { target, waits } });
    }
    throw nodesFromError(target, `names output ${spec.output}, and no earlier step of this run gives it`, { output: spec.output }, cause);
  }
  if (!Array.isArray(list)) throw nodesFromError(target, `names output ${spec.output}, which is not a list`, { output: spec.output });
  const nodes = list.map((entry, i) => nodeOfEntry(target, spec, entry, i));
  const twice = nodes.map((n) => n.name).find((n, i, all) => all.indexOf(n) !== i);
  if (twice !== undefined) throw nodesFromError(target, `gives two nodes named ${twice} from ${spec.output}`, { output: spec.output, node: twice });
  return nodes;
}

/** The keys of a target entry that the deploy service reads. The rest are driver settings. */
const TARGET_KEYS = new Set(['driver', 'env', 'app', 'apps', 'images', 'hosts', 'pools', 'nodesFrom', 'requiredKeys', 'processes', 'scale']);

/** The driver settings of a target: its own keys plus `target`, `project` and the resolved `nodes`. */
export function targetSettings(file: TargetsFile, name: string, nodes: FileNode[]): Record<string, unknown> {
  const own = Object.entries(file.targets[name]!).filter(([k]) => !TARGET_KEYS.has(k));
  return { ...Object.fromEntries(own), target: name, project: file.project, ...(nodes.length > 0 ? { nodes } : {}) };
}
