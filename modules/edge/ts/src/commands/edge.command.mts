// `lw edge plan|apply|purge|build|deploy|probe|tokens`.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { devStamp, LaunchwrightError, STAMP_VARS, type Stamp, stampConfig } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { edgeConfig } from '../config.mts';
import type { ComputeBundle, Deployment } from '../drivers/compute/contract.mts';
import type { PurgeTarget } from '../drivers/purge/contract.mts';
import { workerAssetsConfig } from '../services/asset-config.mts';
import { buildEdgeApp, EDGE_TARGETS, type EdgeTarget } from '../services/build.mts';
import { type ArchiveTarget, beginRetention, probeDeploy, probeLines, type RetentionReport, retentionLine, type RetentionSetup, type SiteRetention } from '../services/client-deploy.mts';
import { type DesiredStack, readDesiredStacks } from '../services/desired.mts';
import type { EdgeManager } from '../services/manager.mts';
import { applyStack, formatPlan, planStack, summarize } from '../services/plan.mts';
import { type ProbeResult, probeSite } from '../services/probe.mts';
import { readStaticFolder } from '../services/static-folder.mts';

export interface EdgeCommandOptions {
  /** The directory that `lw` runs in. Relative paths resolve against it. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The edge manager of the booted project app. `build` does not need it. */
  edge?: EdgeManager;
  /** The config sections of the project. `build` and `deploy` write section `stamp` into the bundle. */
  config?: Record<string, unknown>;
  /** The archive of chunk retention for `deploy --assets`. The CLI passes it. Without it, no retention runs. */
  archive?: ArchiveTarget;
  /** The fetch of the probe. Default: the global fetch. */
  fetch?: typeof fetch;
}

/** The stamp of the project config, or `devStamp()` when the CLI gave none. Throws `edge.stamp.invalid`. */
function stampOf(opts: EdgeCommandOptions): Stamp {
  const raw = opts.config?.stamp;
  if (raw === undefined) return devStamp();
  const parsed = stampConfig.safeParse(raw);
  if (!parsed.success) throw new LaunchwrightError('edge.stamp.invalid', `config section stamp is invalid: ${parsed.error.message}`, { cause: parsed.error });
  return parsed.data;
}

/** The Worker variables of a stamp: `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`. */
function stampVars(stamp: Stamp): Record<string, string> {
  return {
    [STAMP_VARS.version]: stamp.version,
    [STAMP_VARS.release]: stamp.release,
    ...(stamp.commit !== null ? { [STAMP_VARS.commit]: stamp.commit } : {}),
    [STAMP_VARS.builtAt]: stamp.builtAt,
  };
}

const USAGE = [
  'usage: lw edge plan  [--stack NAME] [--dir DIR]',
  '                     print the diff of deploy/edge/<stack>.toml against each provider',
  '       lw edge apply [--stack NAME] [--dir DIR]',
  '                     write the diff; refused when a capability names a provider without it',
  '       lw edge purge (--url URL | --tag TAG | --all) [--stack NAME] [--provider NAME]',
  '                     purge the CDN cache; --url and --tag repeat or take a comma list',
  '       lw edge build --target workers|fastly|bunny --entry FILE [--out FILE] [--minify]',
  '                     bundle the edge app for one compute target',
  '       lw edge deploy --entry FILE --name NAME [--assets DIR] [--tenant SLUG | --all-tenants] [--provider NAME] [--workers-dev] [--no-retain] [--json]',
  '                     build the Workers bundle and deploy it with its static assets, one Worker per tenant',
  '       lw edge probe [URL ...] [--prefix /assets/] [--json]',
  '                     check the shell and the asset 404 of each URL (default: edge.assets.probe)',
  '       lw edge tokens list | create NAME --permission NAME [--zone ID] [--account ID] [--expires TIME] | roll ID | delete ID',
  '                     manage Cloudflare API tokens; create and roll write the value to standard output only',
];

const FLAGS: Record<string, { values: string[]; lists?: string[]; switches?: string[] }> = {
  plan: { values: ['stack', 'dir'] },
  apply: { values: ['stack', 'dir'] },
  purge: { values: ['stack', 'dir', 'provider'], lists: ['url', 'tag'], switches: ['all'] },
  build: { values: ['target', 'entry', 'out'], switches: ['minify'] },
  deploy: { values: ['entry', 'name', 'assets', 'provider', 'out'], lists: ['tenant'], switches: ['all-tenants', 'minify', 'workers-dev', 'no-retain', 'json'] },
  'tokens create': { values: ['account', 'expires'], lists: ['permission', 'zone'] },
};

interface Flags {
  values: Record<string, string>;
  lists: Record<string, string[]>;
  switches: Set<string>;
  positionals: string[];
}

/**
 * The flags of a subcommand, and at most `max` positionals. A list flag repeats or takes commas, and
 * it is absent when not given. A subcommand that `FLAGS` does not name takes no flag.
 */
function parseFlags(sub: string, args: string[], max = 0): Flags {
  const spec = FLAGS[sub] ?? { values: [] };
  const parsed = parseCommandArgs({ values: spec.values, switches: spec.switches ?? [], repeated: spec.lists ?? [] }, args);
  const extra = parsed.positionals[max];
  if (extra !== undefined) throw new UsageError(`unknown argument ${extra}`);
  const out: Flags = { values: {}, lists: {}, switches: new Set(parsed.switches), positionals: parsed.positionals };
  for (const [name, value] of Object.entries(parsed.values)) {
    if (value === undefined || value === '') throw new UsageError(`--${name} needs a value`);
    out.values[name] = value;
  }
  for (const [name, given] of Object.entries(parsed.lists)) {
    if (given.length === 0) continue;
    if (given.includes('')) throw new UsageError(`--${name} needs a value`);
    out.lists[name] = given.flatMap((v) => v.split(',').map((x) => x.trim()).filter((x) => x !== ''));
  }
  return out;
}

function needEdge(opts: EdgeCommandOptions): EdgeManager {
  if (opts.edge === undefined) {
    throw new LaunchwrightError('edge.command.app', 'lw edge needs the booted project app with the edge module. Add edgeProvider to the project providers.');
  }
  return opts.edge;
}

function resolvePath(cwd: string, p: string): string {
  return isAbsolute(p) ? p : join(cwd, p);
}

async function stacks(flags: Flags, opts: EdgeCommandOptions, edge: EdgeManager): Promise<DesiredStack[]> {
  return readDesiredStacks(resolvePath(opts.cwd, flags.values.dir ?? edge.config.dir), flags.values.stack);
}

async function plan(flags: Flags, opts: EdgeCommandOptions): Promise<number> {
  const edge = needEdge(opts);
  let failed = false;
  for (const stack of await stacks(flags, opts, edge)) {
    const p = await planStack(edge, stack);
    for (const line of formatPlan(p)) opts.out(line);
    const s = summarize(p);
    if (s.unsupported > 0 || s.errors > 0) failed = true;
  }
  return failed ? 1 : 0;
}

async function apply(flags: Flags, opts: EdgeCommandOptions): Promise<number> {
  const edge = needEdge(opts);
  const list = await stacks(flags, opts, edge);
  if (list.length > 1 && flags.values.stack === undefined) throw new UsageError(`apply writes one stack; pass --stack (${list.map((s) => s.name).join(', ')})`);
  for (const stack of list) {
    opts.out(`apply ${stack.name} (${stack.file})`);
    const { written } = await applyStack(edge, stack, opts.out);
    opts.out(`  done: ${written} written`);
  }
  return 0;
}

function purgeTarget(flags: Flags): PurgeTarget {
  const urls = flags.lists.url ?? [];
  const tags = flags.lists.tag ?? [];
  const all = flags.switches.has('all');
  if ([urls.length > 0, tags.length > 0, all].filter(Boolean).length !== 1) throw new UsageError('purge needs exactly one of --url, --tag or --all');
  for (const u of urls) {
    if (!/^https?:\/\//.test(u)) throw new UsageError(`--url ${u} must be an absolute http or https URL`);
  }
  return all ? { all: true } : urls.length > 0 ? { urls } : { tags };
}

async function purge(flags: Flags, opts: EdgeCommandOptions): Promise<number> {
  const target = purgeTarget(flags);
  const edge = needEdge(opts);
  let provider = flags.values.provider;
  let options: Record<string, unknown> | undefined;
  if (flags.values.stack !== undefined) {
    const [stack] = await stacks(flags, opts, edge);
    const entry = stack?.entries.find((e) => e.capability === 'purge');
    if (entry === undefined) throw new UsageError(`${stack?.file ?? flags.values.stack} has no [purge] table`);
    provider ??= entry.provider;
    options = entry.options;
  }
  const driver = edge.capability('purge', provider, options);
  await driver.purge(target);
  const what = 'urls' in target ? `${target.urls.length} URLs` : 'tags' in target ? `${target.tags.length} tags` : 'everything';
  opts.out(`purged ${what} on ${driver.provider}`);
  return 0;
}

async function build(flags: Flags, opts: EdgeCommandOptions): Promise<number> {
  const target = flags.values.target;
  const entry = flags.values.entry;
  if (target === undefined || !(EDGE_TARGETS as readonly string[]).includes(target)) throw new UsageError(`--target must be one of: ${EDGE_TARGETS.join(', ')}`);
  if (entry === undefined) throw new UsageError('--entry FILE is required');
  const outfile = resolvePath(opts.cwd, flags.values.out ?? join('dist', 'edge', `${target}.mjs`));
  const entryPath = resolvePath(opts.cwd, entry);
  try {
    await readFile(entryPath);
  } catch (err) {
    throw new LaunchwrightError('edge.build.entry', `Cannot read the edge app entry ${entryPath}`, { cause: err, context: { entry: entryPath } });
  }
  const result = await buildEdgeApp({ entry: entryPath, target: target as EdgeTarget, outfile, minify: flags.switches.has('minify'), stamp: stampOf(opts) });
  opts.out(`wrote ${result.outfile} (${target}, ${result.bytes} bytes)`);
  return 0;
}

interface WorkerSite {
  name: string;
  tenant?: string;
  retention?: SiteRetention;
}

interface WorkerRow {
  name: string;
  tenant?: string;
  version?: string;
  assets?: number;
  url?: string;
  retention?: RetentionReport;
}

/**
 * `lw edge deploy`: builds the Workers bundle and deploys it with its static assets, as one Worker
 * or as one Worker per tenant (`--tenant`, `--all-tenants`; the tenants of `edge.tenants`). The
 * bundle carries the stamp of the project, and the Worker gets it as the `LW_*` variables too.
 * With `--assets`, the bundle sends the Workers static assets config, and each Worker gets its own
 * retention run: every merge runs before the first upload, each archive after its own upload.
 */
async function deploy(flags: Flags, opts: EdgeCommandOptions): Promise<number> {
  const edge = needEdge(opts);
  const entry = flags.values.entry;
  const name = flags.values.name;
  if (entry === undefined) throw new UsageError('--entry FILE is required');
  if (name === undefined || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new UsageError('--name must be lower case letters, digits and dashes');
  const tenantMode = flags.lists.tenant !== undefined || flags.switches.has('all-tenants');
  const sites: WorkerSite[] = tenantMode ? edge.tenantSlugs(flags.lists.tenant).map((slug) => ({ name: `${name}-${slug}`, tenant: slug })) : [{ name }];
  const outfile = resolvePath(opts.cwd, flags.values.out ?? join('dist', 'edge', 'workers.mjs'));
  const stamp = stampOf(opts);
  const built = await buildEdgeApp({ entry: resolvePath(opts.cwd, entry), target: 'workers', outfile, minify: flags.switches.has('minify'), stamp });
  const assetsDir = flags.values.assets === undefined ? undefined : resolvePath(opts.cwd, flags.values.assets);
  const bundle: ComputeBundle = {
    name,
    code: await readFile(built.outfile, 'utf8'),
    vars: stampVars(stamp),
    ...(assetsDir !== undefined ? { assetsConfig: workerAssetsConfig(edge.config.assets.prefix) } : {}),
    ...(flags.switches.has('workers-dev') ? { workersDev: true } : {}),
  };
  const json = flags.switches.has('json');
  try {
    if (assetsDir !== undefined && opts.archive !== undefined) {
      const setup = retentionSetup(edge, opts.archive, flags, opts);
      for (const site of sites) site.retention = await beginRetention(setup, site.name, assetsDir);
    }
    const rows: WorkerRow[] = [];
    let archiveFailed = false;
    for (const site of sites) {
      const row = await deployWorker(edge, bundle, site, assetsDir, flags, opts);
      if (site.retention !== undefined && !(await site.retention.finish())) archiveFailed = true;
      if (site.retention !== undefined) row.retention = site.retention.report;
      rows.push(row);
      if (!json) for (const line of deployLines(row)) opts.out(line);
    }
    if (!json && tenantMode && rows.length === 0) opts.out('no tenant in edge.tenants');
    const probe = await probeDeploy(edge.config.assets, opts.fetch);
    for (const result of probe) for (const line of probeLines(result)) (json ? opts.err : opts.out)(line);
    if (json) opts.out(JSON.stringify({ deployments: rows, probe }));
    return deployVerdict(edge, rows, archiveFailed, probe, flags, opts);
  } finally {
    for (const site of sites) await site.retention?.close();
  }
}

/** Uploads one Worker with the assets of its retention copy, or of the `--assets` folder. */
async function deployWorker(edge: EdgeManager, bundle: ComputeBundle, site: WorkerSite, assetsDir: string | undefined, flags: Flags, opts: EdgeCommandOptions): Promise<WorkerRow> {
  const assets = assetsDir === undefined ? undefined : await readStaticFolder(site.retention?.folder ?? assetsDir, { warn: opts.err });
  const full = { ...bundle, ...(assets !== undefined ? { assets } : {}) };
  const provider = flags.values.provider;
  const d: Deployment = site.tenant === undefined ? await edge.capability('compute', provider).deploy(full) : await edge.deployTenant(full, site.tenant, provider !== undefined ? { provider } : {});
  return { name: d.name, ...(site.tenant !== undefined ? { tenant: site.tenant } : {}), ...(d.version !== undefined ? { version: d.version } : {}), ...(assets !== undefined ? { assets: assets.length } : {}), ...(d.url !== undefined ? { url: d.url } : {}) };
}

function retentionSetup(edge: EdgeManager, archive: ArchiveTarget, flags: Flags, opts: EdgeCommandOptions): RetentionSetup {
  return { config: edge.config.retention, archive, off: flags.switches.has('no-retain'), now: edge.now(), warn: opts.err };
}

function deployLines(row: WorkerRow): string[] {
  const version = row.version !== undefined ? ` (${row.version})` : '';
  const head = row.tenant !== undefined ? `deployed ${row.name} for tenant ${row.tenant}${version}` : `deployed ${row.name}${version}${row.assets !== undefined ? ` with ${row.assets} assets` : ''}`;
  const retained = retentionLine(row.name, row.retention);
  return [head, ...(row.url !== undefined ? [`url ${row.url}`] : []), ...(retained !== undefined ? [retained] : [])];
}

/**
 * Exit 1 when an archive failed with `edge.retention.required`, or when the probe failed. Each
 * message names the live Workers and the rollback: the hint of the compute driver, else a new
 * deploy of the previous build.
 */
function deployVerdict(edge: EdgeManager, rows: WorkerRow[], archiveFailed: boolean, probe: ProbeResult[], flags: Flags, opts: EdgeCommandOptions): number {
  const names = rows.map((r) => r.name).join(', ');
  const probeFailed = probe.some((p) => !p.ok);
  if (archiveFailed) opts.err(`lw edge deploy: the archive failed and edge.retention.required is true; ${names} is live`);
  if (probeFailed) {
    const hint = edge.capability('compute', flags.values.provider).rollbackHint?.('<worker>') ?? 'deploy the previous build of each Worker again with lw edge deploy';
    opts.err(`lw edge deploy: the probe failed and ${names} is live. Roll back each Worker to its previous version: ${hint}`);
  }
  return archiveFailed || probeFailed ? 1 : 0;
}

/** `lw edge probe [URL ...]`: the deploy probe on each URL, else on `edge.assets.probe`. One line per request; exit 1 on a failure. */
async function probe(args: string[], opts: EdgeCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: ['prefix'], switches: ['json'] }, args);
  const { prefix } = parsed.values;
  const json = parsed.switches.has('json');
  if (prefix === '') throw new UsageError('--prefix needs a value');
  const urls = parsed.positionals;
  for (const url of urls) if (!/^https?:\/\//.test(url)) throw new UsageError(`${url} must be an absolute http or https URL`);
  const assets = assetSettings(opts);
  const targets = urls.length > 0 ? urls : assets.probe;
  if (targets.length === 0) throw new UsageError('probe needs a URL, or URLs in edge.assets.probe');
  const results: ProbeResult[] = [];
  for (const url of targets) results.push(await probeSite(url, { prefix: prefix ?? assets.prefix, ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}) }));
  if (json) opts.out(JSON.stringify(results));
  else for (const result of results) for (const line of probeLines(result)) opts.out(line);
  return results.every((r) => r.ok) ? 0 : 1;
}

/** Section `edge.assets` of the booted manager, else of the project config: `lw edge probe` runs without the app. */
function assetSettings(opts: EdgeCommandOptions): { prefix: string; probe: string[] } {
  if (opts.edge !== undefined) return opts.edge.config.assets;
  const raw = (opts.config?.edge as { assets?: unknown } | undefined)?.assets;
  const parsed = edgeConfig.shape.assets.safeParse(raw);
  if (!parsed.success) throw new LaunchwrightError('edge.config.assets', `config section edge.assets is invalid: ${parsed.error.message}`, { cause: parsed.error });
  return parsed.data;
}

/**
 * `lw edge tokens list|create|roll|delete`: the Cloudflare API tokens. `create` and `roll` write
 * the token value as the only line of standard output, so it can go straight into the secret store
 * (`lw edge tokens roll deploy | lw env set CLOUDFLARE_API_TOKEN -`). Every message goes to
 * standard error.
 */
async function tokens(args: string[], opts: EdgeCommandOptions): Promise<number> {
  const edge = needEdge(opts);
  const [action, ...words] = args;
  const manager = edge.cloudflareTokens();
  if (action === 'list') {
    parseFlags('tokens list', words);
    for (const t of await manager.list()) opts.out(`${t.id}  ${t.status}  ${t.name}${t.expiresOn !== undefined ? `  expires ${t.expiresOn}` : ''}`);
    return 0;
  }
  if (action === undefined || !['create', 'roll', 'delete'].includes(action)) {
    throw new UsageError(action === undefined ? 'tokens needs list, create, roll or delete' : `unknown tokens action ${action}`);
  }
  const flags = parseFlags(`tokens ${action}`, words, 1);
  const target = flags.positionals[0];
  if (target === undefined) throw new UsageError(`tokens ${action} needs a token name or id`);
  if (action === 'create') {
    const permissions = flags.lists.permission ?? [];
    if (permissions.length === 0) throw new UsageError('tokens create needs --permission (for example --permission "Workers Scripts Write")');
    const cf = edge.config.providers.cloudflare ?? {};
    const accountId = flags.values.account ?? (typeof cf.accountId === 'string' ? cf.accountId : undefined);
    const zoneIds = flags.lists.zone ?? (typeof cf.zoneId === 'string' ? [cf.zoneId] : []);
    const out = await manager.create({ name: target, permissions, zoneIds, ...(accountId !== undefined ? { accountId } : {}), ...(flags.values.expires !== undefined ? { expiresOn: flags.values.expires } : {}) });
    opts.out(out.value);
    opts.err(`created token ${out.id} "${target}"; the value went to standard output`);
    return 0;
  }
  if (action === 'roll') {
    const out = await manager.roll(target);
    opts.out(out.value);
    opts.err(`rolled token ${out.id}; the old value stops working; the new value went to standard output`);
    return 0;
  }
  opts.err(`deleted token ${await manager.delete(target)}`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const edgeCommand = {
  name: 'edge',
  summary: 'Plan and apply the edge desired state, purge the CDN, build, deploy and probe the edge app',
  app: 'boot' as const,
  needs: ['edge', 'archive'],
  subcommands: {
    build: { app: 'none' as const, needs: [] },
    probe: { app: 'none' as const, needs: [] },
    deploy: { optionalModules: ['storage'] },
  },
  async run(args: string[], opts: EdgeCommandOptions): Promise<number> {
    const [sub, ...rest] = args;
    const handlers: Record<string, (flags: Flags, opts: EdgeCommandOptions) => Promise<number>> = { plan, apply, purge, build, deploy };
    try {
      if (sub === 'tokens') return await tokens(rest, opts);
      if (sub === 'probe') return await probe(rest, opts);
      const handler = sub !== undefined && Object.hasOwn(handlers, sub) ? handlers[sub] : undefined;
      if (sub === undefined || handler === undefined) throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
      return await handler(parseFlags(sub, rest), opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw edge: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw edge: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default edgeCommand;
