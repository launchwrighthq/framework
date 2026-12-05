// Builds the edge app for one compute target with esbuild.
//
// The edge app is one Hono app from `@launchwrighthq/http`. The build wraps it in the runtime
// entry of the target (`entries.workers`, `entries.fastly`, `entries.bunny`) and bundles it into
// one ES module with no imports. The edge runtimes have no Node built-ins (Fastly Compute has
// none, Workers and Bunny have only a part), so the build replaces each Node-only import of the
// framework with a small shim. A shim that is called at run time throws `edge.runtime.unavailable`.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { LaunchwrightError, type Stamp } from '@launchwrighthq/kernel';
import type { Plugin } from 'esbuild';
import { stampModuleSource } from '../app/services/edge-stamp.mts';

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
  'node:fs/promises': `export const readFile = ${unavailable('node:fs readFile')};`,
  // The stamp loader of the kernel reads VERSION and .git. The edge app gets its stamp from the bundle.
  // resolveImport of the kernel finds a package of a project for a CLI tool, never on the edge.
  'node:fs': ['existsSync', 'readFileSync', 'realpathSync', 'statSync'].map((name) => `export const ${name} = ${unavailable(`node:fs ${name}`)};`).join('\n'),
  'node:path': [
    'export const join = (...parts) => parts.join("/").replace(/\\/+/g, "/");',
    `export const dirname = ${unavailable('node:path dirname')};`,
    `export const resolve = ${unavailable('node:path resolve')};`,
  ].join('\n'),
  'node:stream': `export class Readable { static from() { (${unavailable('node:stream')})(); } static fromWeb() { (${unavailable('node:stream')})(); } }`,
  '@hono/node-server': `export const serve = ${unavailable('@hono/node-server')};`,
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

/** The entry module of each target: it imports the app and hands it to the runtime entry of `http`. */
function entrySource(appPath: string, target: EdgeTarget, stamped: boolean): string {
  const app = JSON.stringify(appPath);
  const lines = [...(stamped ? [`import ${JSON.stringify(STAMP_MODULE)};`] : []), `import app from ${app};`, "import { entries } from '@launchwrighthq/http';"];
  if (target === 'workers') lines.push('export default entries.workers(app);');
  if (target === 'fastly') lines.push('entries.fastly(app);');
  if (target === 'bunny') lines.push('entries.bunny(app);');
  return `${lines.join('\n')}\n`;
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
        if (found.errors.length > 0) return { errors: found.errors };
        return { ...found, sideEffects: false };
      });
      build.onLoad({ filter: /.*/, namespace: SHIM_NAMESPACE }, (args) => ({ contents: SHIMS[args.path] ?? '', loader: 'js' }));
      if (stamp !== undefined) build.onLoad({ filter: /.*/, namespace: STAMP_NAMESPACE }, () => ({ contents: stampModuleSource(stamp), loader: 'js' }));
    },
  };
}

/**
 * Bundles the edge app for one target into `outfile`. The bundle is one ES module with no
 * imports. Throws `edge.build.failed` with the esbuild messages.
 */
export async function buildEdgeApp(opts: EdgeBuildOptions): Promise<EdgeBuildResult> {
  if (!EDGE_TARGETS.includes(opts.target)) {
    throw new LaunchwrightError('edge.build.target', `Unknown edge target "${opts.target}". Use one of: ${EDGE_TARGETS.join(', ')}.`, {
      context: { target: opts.target },
    });
  }
  const { build } = await import('esbuild');
  const entry = resolve(opts.entry);
  const outfile = resolve(opts.outfile);
  const here = dirname(new URL(import.meta.url).pathname);
  let result;
  try {
    result = await build({
      stdin: { contents: entrySource(entry, opts.target, opts.stamp !== undefined), resolveDir: dirname(entry), sourcefile: `lw-edge-${opts.target}.mjs`, loader: 'js' },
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
      plugins: [edgePlugin(opts.stamp)],
    });
  } catch (err) {
    const errors = (err as { errors?: Array<{ text: string; location?: { file: string; line: number } | null }> }).errors ?? [];
    const lines = errors.map((e) => (e.location ? `${e.location.file}:${e.location.line}: ${e.text}` : e.text));
    throw new LaunchwrightError('edge.build.failed', `The ${opts.target} build of ${opts.entry} failed:\n${lines.join('\n') || String(err)}`, {
      cause: err,
      context: { target: opts.target, entry: opts.entry },
    });
  }
  const output = result.outputFiles[0];
  if (output === undefined) throw new LaunchwrightError('edge.build.failed', `The ${opts.target} build of ${opts.entry} wrote no file`);
  await mkdir(dirname(outfile), { recursive: true });
  await writeFile(outfile, output.contents);
  const inputs = Object.keys(result.metafile.inputs).map((p) => (isAbsolute(p) ? relative(process.cwd(), p) : p));
  return { target: opts.target, outfile, bytes: output.contents.byteLength, inputs };
}
