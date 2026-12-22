// Builds the edge app for one compute target with esbuild.
//
// The edge app is one Hono app from `@launchwrighthq/http`. The build wraps it in the runtime
// entry of the target (`entries.workers`, `entries.fastly`, `entries.bunny`) and bundles it into
// one ES module with no imports. The edge runtimes have no Node built-ins (Fastly Compute has
// none, Workers and Bunny have only a part), so the build replaces each Node-only import of the
// framework with a small shim. A shim that is called at run time throws `edge.runtime.unavailable`.
//
// Before the bundle, the build bundles the app module alone. When that bundle calls a Worker
// handler setter (`scheduled`, `email`), the build imports it in Node to read the handlers. So the
// module code of such an app runs once at build time, without the stamp of the build.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { devStamp, LaunchwrightError, type Stamp, STAMP_VARS, stampConfig } from '@launchwrighthq/kernel';
import type { BuildOptions, Plugin } from 'esbuild';
import { stampModuleSource } from '../app/services/edge-stamp.mts';
import { refuseWorkerHandlers, type WorkerTriggers, workerTriggers } from '../app/services/worker-handlers.mts';

/** The compute targets of the edge app. */
export const EDGE_TARGETS = ['workers', 'fastly', 'bunny'] as const;
export type EdgeTarget = (typeof EDGE_TARGETS)[number];

export interface EdgeBuildOptions {
  /** The module that default-exports the Hono app of `createEdgeApp`. */
  entry: string;
  target: EdgeTarget;
  /** The bundle file to write. */
  outfile: string;
  /** Minify the bundle. Default false, so a stack trace stays readable. */
  minify?: boolean;
  /** Extra folders to resolve packages from, for an entry outside a package. */
  nodePaths?: string[];
  /** The stamp of the build. The bundle writes it before the app module runs. Without it, the app runs with `devStamp()`. */
  stamp?: Stamp;
}

export interface EdgeBuildResult {
  target: EdgeTarget;
  outfile: string;
  bytes: number;
  /** Every input file of the bundle, relative to the working directory. */
  inputs: string[];
  /** The cron expressions and the email handler of the app. Only a workers bundle has any. */
  triggers: WorkerTriggers;
}

const SHIM_NAMESPACE = 'lw-edge-shim';
const STAMP_NAMESPACE = 'lw-edge-stamp';

const unavailable = (what: string): string =>
  `() => { throw Object.assign(new Error(${JSON.stringify(`${what} is not available on the edge runtime`)}), { code: 'edge.runtime.unavailable' }); }`;

/**
 * The shim of each module that the framework imports but the edge runtime does not have. Each
 * shim exports the names that the framework imports. A missing name fails the build with the
 * name in the esbuild error, so a new import cannot pass unnoticed.
 */
const SHIMS: Record<string, string> = {
  'node:crypto': [
    '// A constant-time compare in plain JS, for safeEqual of the kernel.',
    'export function timingSafeEqual(a, b) {',
    '  if (a.byteLength !== b.byteLength) throw new RangeError("Input buffers must have the same byte length");',
    '  let diff = 0;',
    '  for (let i = 0; i < a.byteLength; i += 1) diff |= a[i] ^ b[i];',
    '  return diff === 0;',
    '}',
    `export const createHash = ${unavailable('node:crypto createHash')};`,
    `export const createHmac = ${unavailable('node:crypto createHmac')};`,
    `export const createPublicKey = ${unavailable('node:crypto createPublicKey')};`,
    `export const verify = ${unavailable('node:crypto verify')};`,
    'export const randomUUID = () => crypto.randomUUID();',
  ].join('\n'),
  // runCluster of `http` loads node:cluster on demand. The edge app never starts a cluster.
  'node:cluster': [
    `const fail = ${unavailable('node:cluster')};`,
    'export default { get isPrimary() { return fail(); }, setupPrimary: fail, fork: fail, on: fail };',
  ].join('\n'),
  'node:dns': `export const promises = { lookup: ${unavailable('node:dns')} };`,
  // The lw logs and lw errors commands of `observe` parse their flags. The edge app runs no command.
  'node:util': `export const parseArgs = ${unavailable('node:util parseArgs')};`,
  // The vitals line of `observe` is off unless observe.vitals.intervalMs is set, and the edge app never sets it.
  'node:process': `export const memoryUsage = ${unavailable('node:process memoryUsage')};`,
  'node:perf_hooks': [
    'export const constants = {};',
    `export const monitorEventLoopDelay = ${unavailable('node:perf_hooks')};`,
    `export class PerformanceObserver { constructor() { (${unavailable('node:perf_hooks')})(); } }`,
  ].join('\n'),
  'node:fs/promises': ['readFile', 'stat'].map((name) => `export const ${name} = ${unavailable(`node:fs ${name}`)};`).join('\n'),
  // The stamp loader of the kernel reads VERSION and .git. The edge app gets its stamp from the bundle.
  // resolveImport of the kernel finds a package of a project for a CLI tool, never on the edge.
  'node:fs': ['createReadStream', 'existsSync', 'readFileSync', 'realpathSync', 'statSync'].map((name) => `export const ${name} = ${unavailable(`node:fs ${name}`)};`).join('\n'),
  'node:path': [
    'export const join = (...parts) => parts.join("/").replace(/\\/+/g, "/");',
    `export const dirname = ${unavailable('node:path dirname')};`,
    `export const isAbsolute = ${unavailable('node:path isAbsolute')};`,
    `export const resolve = ${unavailable('node:path resolve')};`,
  ].join('\n'),
  'node:readline': `export const createInterface = ${unavailable('node:readline createInterface')};`,
  'node:url': ['fileURLToPath', 'pathToFileURL'].map((name) => `export const ${name} = ${unavailable(`node:url ${name}`)};`).join('\n'),
  'node:stream': `export class Readable { static from() { (${unavailable('node:stream')})(); } static fromWeb() { (${unavailable('node:stream')})(); } }`,
  '@hono/node-server': `export const serve = ${unavailable('@hono/node-server')};\nexport const getRequestListener = ${unavailable('@hono/node-server')};`,
  // safeFetch of `http` loads undici on demand. The edge app uses the runtime fetch.
  undici: `export class Agent { constructor() { (${unavailable('undici')})(); } }\nexport const fetch = ${unavailable('undici')};`,
  '@hono/aws-lambda': `export const handle = ${unavailable('@hono/aws-lambda')};`,
  // The provider of `http` loads observe on demand. The edge app runs no provider, so METRICS is never bound.
  '@launchwrighthq/observe': 'export const METRICS = Object.freeze({ id: "observe.edge-shim" });',
  '@launchwrighthq/storage': [
    '// The edge app has no storage module: STORAGE is never bound, so the storage route is not mounted.',
    'export const STORAGE = Object.freeze({ id: "storage.edge-shim" });',
    'export class LocalStorageDriver {}',
    `export const verifyLocalSignature = ${unavailable('@launchwrighthq/storage')};`,
  ].join('\n'),
};

/** The module that writes the stamp. ES module imports run in order, so it runs before the app module. */
const STAMP_MODULE = 'lw-edge:stamp';

/** The module of the Worker handlers, which the entry of each target imports. */
const HANDLERS_MODULE = join(dirname(new URL(import.meta.url).pathname), '..', 'app', 'services', 'worker-handlers.mts');

/**
 * The entry module of each target: it imports the app and hands it to the runtime entry. The
 * workers entry adds the `scheduled` and `email` handlers. The other entries refuse an app with one.
 */
function entrySource(appPath: string, target: EdgeTarget, stamped: boolean): string {
  const app = JSON.stringify(appPath);
  const handlers = JSON.stringify(HANDLERS_MODULE);
  const lines = [...(stamped ? [`import ${JSON.stringify(STAMP_MODULE)};`] : []), `import app from ${app};`, "import { entries } from '@launchwrighthq/http';"];
  lines.push(`import { refuseWorkerHandlers, workersEntry } from ${handlers};`);
  if (target === 'workers') lines.push('export default workersEntry(app);');
  if (target === 'fastly') lines.push("refuseWorkerHandlers(app, 'fastly');", 'entries.fastly(app);');
  if (target === 'bunny') lines.push("refuseWorkerHandlers(app, 'bunny');", 'entries.bunny(app);');
  return `${lines.join('\n')}\n`;
}

/** One line per Worker trigger of a build: each cron, and the email handler. */
export function triggerLines(triggers: WorkerTriggers): string[] {
  return [...triggers.crons.map((cron) => `cron ${cron}`), ...(triggers.email ? ['email handler'] : [])];
}

/** The stamp of config section `stamp`, or `devStamp()` when the config has none. Throws `edge.stamp.invalid`. */
export function configStamp(config: Record<string, unknown> | undefined): Stamp {
  const raw = config?.stamp;
  if (raw === undefined) return devStamp();
  const parsed = stampConfig.safeParse(raw);
  if (!parsed.success) throw new LaunchwrightError('edge.stamp.invalid', `config section stamp is invalid: ${parsed.error.message}`, { cause: parsed.error });
  return parsed.data;
}

/** The Worker variables of a stamp: `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`. */
export function stampVars(stamp: Stamp): Record<string, string> {
  return {
    [STAMP_VARS.version]: stamp.version,
    [STAMP_VARS.release]: stamp.release,
    ...(stamp.commit !== null ? { [STAMP_VARS.commit]: stamp.commit } : {}),
    [STAMP_VARS.builtAt]: stamp.builtAt,
  };
}

/**
 * Marks every module free of side effects, so esbuild drops a module whose exports the app does
 * not use, replaces the modules in `SHIMS`, and gives the stamp module of `stamp`.
 */
function edgePlugin(stamp: Stamp | undefined): Plugin {
  return {
    name: 'launchwright-edge',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.path === STAMP_MODULE && stamp !== undefined) return { path: STAMP_MODULE, namespace: STAMP_NAMESPACE, sideEffects: true };
        if (Object.hasOwn(SHIMS, args.path)) return { path: args.path, namespace: SHIM_NAMESPACE, sideEffects: false };
        if (args.pluginData === 'lw-edge-resolved' || args.namespace === SHIM_NAMESPACE) return undefined;
        if (args.kind === 'entry-point') return undefined;
        const found = await build.resolve(args.path, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: args.resolveDir,
          namespace: args.namespace,
          pluginData: 'lw-edge-resolved',
        });
        // A compiled package can name a builtin without the prefix. An npm package of that name wins.
        if (found.errors.length > 0 && Object.hasOwn(SHIMS, `node:${args.path}`)) return { path: `node:${args.path}`, namespace: SHIM_NAMESPACE, sideEffects: false };
        if (found.errors.length > 0) return { errors: found.errors };
        return { ...found, sideEffects: false };
      });
      build.onLoad({ filter: /.*/, namespace: SHIM_NAMESPACE }, (args) => ({ contents: SHIMS[args.path] ?? '', loader: 'js' }));
      if (stamp !== undefined) build.onLoad({ filter: /.*/, namespace: STAMP_NAMESPACE }, () => ({ contents: stampModuleSource(stamp), loader: 'js' }));
    },
  };
}

/** The esbuild options of one bundle of `contents`, an entry module beside the app module `entry`. */
function bundleOptions(contents: string, entry: string, opts: EdgeBuildOptions, stamp: Stamp | undefined): BuildOptions & { write: false; metafile: true } {
  const here = dirname(new URL(import.meta.url).pathname);
  return {
    stdin: { contents, resolveDir: dirname(entry), sourcefile: `lw-edge-${opts.target}.mjs`, loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    mainFields: ['module', 'main'],
    conditions: opts.target === 'workers' ? ['workerd', 'worker', 'import', 'default'] : ['worker', 'import', 'default'],
    // The package folder of this module, so the generated entry finds `@launchwrighthq/http`.
    nodePaths: [...(opts.nodePaths ?? []), join(here, '..', '..', 'node_modules')],
    minify: opts.minify ?? false,
    write: false,
    metafile: true,
    logLevel: 'silent',
    legalComments: 'none',
    plugins: [edgePlugin(stamp)],
  };
}

/** Runs esbuild. Throws `edge.build.failed` with the esbuild messages. */
async function runBuild(options: BuildOptions & { write: false; metafile: true }, opts: EdgeBuildOptions) {
  const { build } = await import('esbuild');
  try {
    return await build(options);
  } catch (err) {
    const errors = (err as { errors?: Array<{ text: string; location?: { file: string; line: number } | null }> }).errors ?? [];
    const lines = errors.map((e) => (e.location ? `${e.location.file}:${e.location.line}: ${e.text}` : e.text));
    throw new LaunchwrightError('edge.build.failed', `The ${opts.target} build of ${opts.entry} failed:\n${lines.join('\n') || String(err)}`, {
      cause: err,
      context: { target: opts.target, entry: opts.entry },
    });
  }
}

/**
 * A call of the `scheduled` setter, or of the `email` setter with a handler, in the unminified
 * bundle. The setter definitions assign and never call, and `z.email()` of a schema has no handler.
 */
const HANDLER_CALL = /\.scheduled\(|\.email\(\s*(?:async\b|function\b|\(|[A-Za-z_$][\w$]*\s*\))/;

/**
 * The Worker handlers of the app module. An app whose bundle calls no handler setter has none, and
 * its module does not run at build time: it may use an API that only the edge runtime has. Else
 * the build imports a bundle of the app alone in Node. Throws `edge.build.handlers` for a handler
 * that the target cannot run, and `edge.build.triggers` when the app module fails to load.
 */
async function readTriggers(entry: string, opts: EdgeBuildOptions): Promise<WorkerTriggers> {
  const result = await runBuild({ ...bundleOptions(`import app from ${JSON.stringify(entry)};\nexport default app;\n`, entry, opts, undefined), minify: false }, opts);
  const code = result.outputFiles[0]?.contents;
  if (code === undefined) throw new LaunchwrightError('edge.build.failed', `The ${opts.target} build of ${opts.entry} wrote no file`);
  if (!HANDLER_CALL.test(new TextDecoder().decode(code))) return { crons: [], email: false };
  const dir = await mkdtemp(join(tmpdir(), 'lw-edge-triggers-'));
  let app: unknown;
  try {
    const file = join(dir, 'app.mjs');
    await writeFile(file, code);
    try {
      app = ((await import(pathToFileURL(file).href)) as { default?: unknown }).default;
    } catch (cause) {
      throw new LaunchwrightError('edge.build.triggers', `The edge app module ${opts.entry} failed to load in Node, so its Worker handlers are unknown`, {
        cause,
        context: { entry: opts.entry },
      });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  if (opts.target !== 'workers') refuseWorkerHandlers(app, opts.target);
  return workerTriggers(app);
}

/**
 * Bundles the edge app for one target into `outfile`. The bundle is one ES module with no
 * imports. Throws `edge.build.failed` with the esbuild messages, and `edge.build.handlers` for a
 * `scheduled` or `email` handler on a target other than workers.
 */
export async function buildEdgeApp(opts: EdgeBuildOptions): Promise<EdgeBuildResult> {
  if (!EDGE_TARGETS.includes(opts.target)) {
    throw new LaunchwrightError('edge.build.target', `Unknown edge target "${opts.target}". Use one of: ${EDGE_TARGETS.join(', ')}.`, {
      context: { target: opts.target },
    });
  }
  const entry = resolve(opts.entry);
  const outfile = resolve(opts.outfile);
  const triggers = await readTriggers(entry, opts);
  const result = await runBuild(bundleOptions(entrySource(entry, opts.target, opts.stamp !== undefined), entry, opts, opts.stamp), opts);
  const output = result.outputFiles[0];
  if (output === undefined) throw new LaunchwrightError('edge.build.failed', `The ${opts.target} build of ${opts.entry} wrote no file`);
  await mkdir(dirname(outfile), { recursive: true });
  await writeFile(outfile, output.contents);
  const inputs = Object.keys(result.metafile.inputs).map((p) => (isAbsolute(p) ? relative(process.cwd(), p) : p));
  return { target: opts.target, outfile, bytes: output.contents.byteLength, inputs, triggers };
}
