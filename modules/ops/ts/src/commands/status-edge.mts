// `lw ops status edge build|deploy`: the status Worker of the status app. It builds with the edge
// build and deploys through the compute driver of the edge module, as `lw edge deploy` does.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEdgeApp, type ComputeBundle, configStamp, type Deployment, type EdgeBuildResult, type EdgeManager, stampVars, triggerLines } from '@launchwrighthq/edge';
import { LaunchwrightError, type Stamp, z } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { STATUS_EDGE_ENV } from '../status/services/edge-worker.mts';
import { type EdgeTarget, edgeTargetSchema } from '../status/services/edge-uptime.mts';
import { deployHealthTargets, mergeTargets } from '../status/services/deploy-targets.mts';

export interface StatusEdgeOptions {
  /** The project root. */
  cwd?: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project: `opsStatus` and `stamp`. */
  config?: Record<string, unknown>;
  /** The edge manager of the booted app. `deploy` without `--dry-run` needs it. */
  edge?: EdgeManager;
  /** The values of the env file of `--env`. The deploy reads the Worker secrets here. */
  envFileValues?: Record<string, string>;
}

/** The entry module of the status Worker, inside this package. */
export const STATUS_WORKER_ENTRY = fileURLToPath(new URL('../status/services/edge-entry.mts', import.meta.url));

export const STATUS_EDGE_USAGE = [
  '       lw ops status edge build [--out FILE] [--app-url URL] [--name NAME] [--minify]',
  '                     bundle the status Worker (uptime cron and alert mail)',
  '       lw ops status edge deploy [--dry-run] [--app-url URL] [--name NAME] [--provider NAME] [--workers-dev] [--minify]',
  '                     deploy the status Worker <project>-status with its secrets, cron and target list',
];

const SECRET_KEYS = [STATUS_EDGE_ENV.secret, STATUS_EDGE_ENV.botToken, STATUS_EDGE_ENV.chatId] as const;
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

interface Settings {
  name: string;
  appUrl: string;
  targets: EdgeTarget[];
  /** `opsStatus.mail.address`: the alert address that Email Routing sends to the Worker. */
  mailAddress: string | undefined;
}

function record(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}

/** `<package name>-status`, from the `package.json` of the project root, without its scope. */
async function defaultName(cwd: string): Promise<string | undefined> {
  let raw: string;
  try {
    raw = await readFile(join(cwd, 'package.json'), 'utf8');
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return undefined;
    throw new LaunchwrightError('ops.status.edge.name', `Cannot read ${join(cwd, 'package.json')}`, { cause: err });
  }
  const name = String(record(JSON.parse(raw)).name ?? '').replace(/^@[^/]+\//, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return name === '' ? undefined : `${name}-status`.slice(0, 63);
}

/** The target list of `opsStatus.uptime.targets`. Each entry keeps the fields that the Worker reads. */
function configTargets(status: Record<string, unknown>): EdgeTarget[] {
  const raw = record(status.uptime).targets ?? [];
  if (!Array.isArray(raw)) throw new UsageError('opsStatus.uptime.targets must be a list');
  return raw.map((entry, i) => {
    const e = record(entry);
    const parsed = edgeTargetSchema.safeParse({ name: e.name, url: e.url, ...(e.expect !== undefined ? { expect: e.expect } : {}), ...(e.body !== undefined ? { body: e.body } : {}) });
    if (!parsed.success) throw new UsageError(`opsStatus.uptime.targets[${i}] is not a target: ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  });
}

async function settings(values: Record<string, string | undefined>, opts: StatusEdgeOptions): Promise<Settings> {
  const status = record(opts.config?.opsStatus);
  const name = values.name ?? (await defaultName(opts.cwd ?? '.'));
  if (name === undefined || !NAME.test(name)) throw new UsageError('--name must be lower case letters, digits and dashes (default: <package name>-status)');
  const appUrl = values['app-url'] ?? (typeof status.appUrl === 'string' ? status.appUrl : undefined);
  if (appUrl === undefined || !URL.canParse(appUrl) || !/^https?:$/.test(new URL(appUrl).protocol)) throw new UsageError('the status app URL is missing: pass --app-url URL or set opsStatus.appUrl');
  // The health URL of each deploy environment joins as `<app>-<env>`; a config target of the same name or URL wins.
  const deployRoot = record(opts.config?.deploy).root;
  const deployed = await deployHealthTargets(opts.cwd ?? '.', typeof deployRoot === 'string' ? deployRoot : '.');
  const mail = z.looseObject({ address: z.email().optional() }).safeParse(record(status.mail));
  if (!mail.success) throw new UsageError('opsStatus.mail.address must be a mail address');
  return { name, appUrl: appUrl.replace(/\/+$/, ''), targets: mergeTargets(configTargets(status), deployed), mailAddress: mail.data.address };
}

/** The Worker secrets from the env file. The home chat falls back to `opsStatus.chatId`. */
function secrets(opts: StatusEdgeOptions): { values: Record<string, string>; missing: string[] } {
  const env = opts.envFileValues ?? {};
  const chatId = record(opts.config?.opsStatus).chatId;
  const values: Record<string, string> = {};
  for (const key of SECRET_KEYS) {
    const value = env[key] ?? (key === STATUS_EDGE_ENV.chatId && (typeof chatId === 'string' || typeof chatId === 'number') ? String(chatId) : undefined);
    if (value !== undefined && value !== '') values[key] = value;
  }
  return { values, missing: SECRET_KEYS.filter((k) => values[k] === undefined) };
}

function bundleOf(s: Settings, built: EdgeBuildResult, code: string, stamp: Stamp, secretValues: Record<string, string>, workersDev: boolean): ComputeBundle {
  return {
    name: s.name,
    code,
    vars: { ...stampVars(stamp), [STATUS_EDGE_ENV.appUrl]: s.appUrl, [STATUS_EDGE_ENV.targets]: JSON.stringify(s.targets) },
    secrets: secretValues,
    crons: built.triggers.crons,
    kvNamespaces: { [STATUS_EDGE_ENV.kv]: `${s.name}-kv` },
    ...(s.mailAddress !== undefined ? { emailRoutes: [s.mailAddress] } : {}),
    ...(workersDev ? { workersDev: true } : {}),
  };
}

/** The Email Routing rule of each address of the bundle. */
function emailRuleLines(bundle: ComputeBundle): string[] {
  return (bundle.emailRoutes ?? []).map((address) => `email rule to ${address} -> worker ${bundle.name}`);
}

const SUBDOMAIN_NOTE = 'account needs a workers.dev subdomain for the cron trigger; deploy checks it before the upload';

/** Deploy errors that name their fix: exit 1 with the message, no stack. */
const DEPLOY_REFUSALS = new Set(['edge.compute.emailRouting', 'edge.compute.subdomain']);

/** The dry run lines: the bundle, its triggers, the bindings, the targets, the mail rule, and each secret as set or missing. */
function planLines(s: Settings, bundle: ComputeBundle, built: EdgeBuildResult, missing: string[]): string[] {
  return [
    `worker ${bundle.name}`,
    `bundle ${built.outfile} (${built.bytes} bytes)`,
    ...triggerLines(built.triggers),
    ...(built.triggers.crons.length > 0 ? [SUBDOMAIN_NOTE] : []),
    `kv ${STATUS_EDGE_ENV.kv} -> namespace ${bundle.kvNamespaces?.[STATUS_EDGE_ENV.kv] ?? ''}`,
    `var ${STATUS_EDGE_ENV.appUrl} ${s.appUrl}`,
    `var ${STATUS_EDGE_ENV.targets}: ${s.targets.length} targets`,
    ...s.targets.map((t) => `  target ${t.name} ${t.url} expect ${t.expect}`),
    ...emailRuleLines(bundle),
    ...SECRET_KEYS.map((k) => `secret ${k} ${missing.includes(k) ? 'MISSING' : 'set'}`),
  ];
}

/**
 * `lw ops status edge build|deploy`. Exit 0 on success. A missing secret, Email Routing off for the
 * zone of the mail address, or an account without a workers.dev subdomain fails the deploy with exit 1.
 */
export async function statusEdge(args: string[], opts: StatusEdgeOptions): Promise<number> {
  const [sub, ...rest] = args;
  if (sub !== 'build' && sub !== 'deploy') throw new UsageError(sub === undefined ? 'status edge needs build or deploy' : `unknown status edge subcommand ${sub}`);
  const parsed = parseCommandArgs({ values: ['out', 'app-url', 'name', 'provider'], switches: ['minify', 'dry-run', 'workers-dev'] }, rest);
  if (parsed.positionals[0] !== undefined) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
  const s = await settings(parsed.values, opts);
  const cwd = opts.cwd ?? '.';
  const out = parsed.values.out ?? join('dist', 'edge', `${s.name}.mjs`);
  const stamp = configStamp(opts.config);
  const built = await buildEdgeApp({ entry: STATUS_WORKER_ENTRY, target: 'workers', outfile: isAbsolute(out) ? out : join(cwd, out), minify: parsed.switches.has('minify'), stamp });
  const { values, missing } = secrets(opts);
  const bundle = bundleOf(s, built, await readFile(built.outfile, 'utf8'), stamp, values, parsed.switches.has('workers-dev'));
  if (sub === 'build' || parsed.switches.has('dry-run')) {
    for (const line of planLines(s, bundle, built, missing)) opts.out(line);
    return 0;
  }
  if (missing.length > 0) {
    opts.err(`lw ops status edge deploy: the env file has no value for ${missing.join(', ')}; set each one with lw env set`);
    return 1;
  }
  if (opts.edge === undefined) throw new LaunchwrightError('ops.status.edge.app', 'lw ops status edge deploy needs the edge module in the project. Run lw add edge and set its Cloudflare account.');
  let d: Deployment;
  try {
    d = await opts.edge.capability('compute', parsed.values.provider).deploy(bundle);
  } catch (err) {
    if (!(err instanceof LaunchwrightError) || !DEPLOY_REFUSALS.has(err.code)) throw err;
    opts.err(`lw ops status edge deploy: ${err.message}`);
    return 1;
  }
  opts.out(`deployed ${d.name}${d.version !== undefined ? ` (${d.version})` : ''}`);
  for (const line of triggerLines(built.triggers)) opts.out(line);
  for (const r of d.emailRules ?? []) opts.out(`email rule to ${r.address} -> worker ${d.name}: ${r.rule}`);
  if (d.url !== undefined) opts.out(`url ${d.url}`);
  return 0;
}
