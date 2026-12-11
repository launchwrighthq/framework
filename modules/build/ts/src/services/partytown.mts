// The Partytown library in the client output. The GA4 worker loader of `analytics` loads
// `partytown.js` from `<base>~partytown/` as a normal script of the origin.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { copyLibFiles, libDirPath } from '@qwik.dev/partytown/utils';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';
import type { BuildTarget } from './build-app.mts';
import { isBrowserEnvironment, outputDir } from './output.mts';

/** The folder of the library files in the client output and below the Vite `base`. */
export const PARTYTOWN_DIR = '~partytown';

/** One file name of the library, or of its `debug/` folder. */
const LIB_FILE = /^(debug\/)?[\w-]+\.(js|html)$/;

/**
 * Copies the Partytown library files, the debug build excepted, to `<outDir>/~partytown/` after a
 * browser build writes its bundle. `outDir` is relative to the Vite root. Default: the output
 * folder of the environment. The dev server serves the same files from the package, debug build
 * included, with `Cache-Control: no-cache`.
 */
export function partytownLib(outDir?: string): Plugin {
  let base = '/';
  return {
    name: 'lw-build:partytown',
    applyToEnvironment: (env) => isBrowserEnvironment(env.name, env.config.consumer),
    configResolved(config) {
      base = config.base.startsWith('/') ? config.base : '/';
    },
    configureServer(server) {
      const prefix = `${base}${PARTYTOWN_DIR}/`;
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').replace(/[?#].*$/, '');
        const rel = path.startsWith(prefix) ? path.slice(prefix.length) : '';
        if (!LIB_FILE.test(rel)) return next();
        readFile(join(libDirPath(), rel)).then(
          (bytes) => {
            res.writeHead(200, { 'content-type': rel.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
            res.end(bytes);
          },
          (cause: unknown) => next(new LaunchwrightError('build.partytown.read', `The dev server cannot read the Partytown file ${rel}.`, { cause, context: { file: rel } })),
        );
      });
    },
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(out) {
        const config = this.environment.config;
        const dir = join(outDir === undefined ? outputDir(config.root, out, config.build.outDir) : resolve(config.root, outDir), PARTYTOWN_DIR);
        try {
          await copyLibFiles(dir, { debugDir: false });
        } catch (cause) {
          throw new LaunchwrightError('build.partytown.copy', `The build cannot copy the Partytown library to ${dir}.`, { cause, context: { dir } });
        }
      },
    },
  };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const SURFACE_LOADER_DEFAULTS: Readonly<Record<BuildTarget, string>> = { web: 'worker', mini: 'main' };
const SURFACES: readonly BuildTarget[] = ['web', 'mini'];

interface SurfaceTag {
  surfaces: readonly unknown[];
  loader: unknown;
}

/** The tags of `analytics.ga4`: the short form `measurementId` is one tag on every surface. */
function surfaceTags(ga4: Record<string, unknown>): SurfaceTag[] {
  if (typeof ga4.measurementId === 'string') return [{ surfaces: SURFACES, loader: undefined }];
  return Object.values(record(ga4.tags)).map((t) => {
    const tag = record(t);
    return { surfaces: Array.isArray(tag.surfaces) ? tag.surfaces : SURFACES, loader: tag.loader };
  });
}

/**
 * The build targets whose surface loads the GA4 tag in the Partytown worker, from the raw config
 * sections of the project. It reads `analytics.ga4` as the `analytics` module resolves it, without
 * an import of that module: a surface with a tag, outside mode `server`, whose loader is `worker`.
 * The loader of a surface is the loader that one of its tags sets, else `loader.<surface>` (default
 * `web: worker`, `mini: main`). `modules/analytics/fixtures/ga4/partytown-cases.json` holds the
 * cases that the tests of both modules run, so a rule change in `analytics` fails here too.
 */
export function partytownTargets(sections: Record<string, unknown>): BuildTarget[] {
  const ga4 = record(record(sections.analytics).ga4);
  if (ga4.mode === 'server') return [];
  const loaders = record(ga4.loader);
  const tags = surfaceTags(ga4);
  return SURFACES.filter((surface) => {
    const own = tags.filter((t) => t.surfaces.includes(surface));
    if (own.length === 0) return false;
    const picked = own.find((t) => typeof t.loader === 'string')?.loader;
    return (picked ?? loaders[surface] ?? SURFACE_LOADER_DEFAULTS[surface]) === 'worker';
  });
}
