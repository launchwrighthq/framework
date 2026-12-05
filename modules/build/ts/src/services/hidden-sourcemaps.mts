/**
 * Hidden source maps: emitted, uploaded to the error tracker, then deleted from the output.
 *
 * With `sourcemap: 'hidden'` no chunk names its map, so the browser never asks for one. The map
 * files still sit in the output folder, and a static host serves whatever it gets: a map that
 * ships publishes the source. So the plugin deletes each map after the upload hook, and also
 * when the upload fails or when a `dev` build skips it.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DEV_RELEASE, LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';
import { resolveBuildStamp } from './build-stamp.mts';
import { outputDir } from './output.mts';

export interface SourceMapFile {
  /** The path relative to the output folder, for example `assets/index-abc123.js.map`. */
  fileName: string;
  /** The absolute path on disk. The file exists while the upload hook runs. */
  path: string;
}

export interface SourceMapUploadContext {
  /** The absolute output folder of the environment. */
  dir: string;
  /** The Vite environment name, for example `client`. */
  environment: string;
  /** The release id of the build stamp. The error tracker keys the maps by it. */
  release: string;
}

export interface HiddenSourcemapsOptions {
  /** Sends the maps to the error tracker. The plugin knows no tracker; a project passes its own call. */
  upload: (files: SourceMapFile[], ctx: SourceMapUploadContext) => Promise<void>;
  /** The environments whose maps are hidden and uploaded. Default `['client']`. */
  environments?: readonly string[];
  /** The build variables that give the release id (`LW_RELEASE`). Default: the process environment. */
  vars?: Record<string, string | undefined>;
}

/**
 * Sets `build.sourcemap: 'hidden'` for the chosen environments, calls `upload` with every map of the
 * bundle after Vite wrote it, and deletes the maps. A build with release `dev` uploads nothing. An upload that rejects fails the build with
 * LaunchwrightError('build.sourcemaps.upload'), and the maps are still deleted.
 */
export function hiddenSourcemaps(opts: HiddenSourcemapsOptions): Plugin {
  const environments = opts.environments ?? ['client'];
  return {
    name: 'lw-build:hidden-sourcemaps',
    apply: 'build',
    applyToEnvironment: (env) => environments.includes(env.name),
    configEnvironment(name, config) {
      if (!environments.includes(name)) return;
      config.build ??= {};
      config.build.sourcemap = 'hidden';
    },
    writeBundle: {
      order: 'post',
      sequential: true,
      async handler(out, bundle) {
        const config = this.environment.config;
        const dir = outputDir(config.root, out, config.build.outDir);
        const files = Object.keys(bundle)
          .filter((f) => f.endsWith('.map'))
          .sort()
          .map((fileName) => ({ fileName, path: join(dir, fileName) }));
        if (files.length === 0) return;
        const { release } = resolveBuildStamp(config.root, 'build', opts.vars);
        try {
          if (release !== DEV_RELEASE) await opts.upload(files, { dir, environment: this.environment.name, release });
        } catch (cause) {
          throw new LaunchwrightError('build.sourcemaps.upload', `the source map upload failed for ${files.length} files in ${dir}`, {
            cause,
            context: { environment: this.environment.name, files: files.map((f) => f.fileName) },
          });
        } finally {
          await Promise.all(files.map((f) => rm(f.path, { force: true })));
        }
      },
    },
  };
}
