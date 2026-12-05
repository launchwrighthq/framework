// The stamp of a build: the bundle gets `import.meta.env.LW_VERSION` and
// `import.meta.env.LW_RELEASE`. The presets run in the build process, so they read the `LW_*`
// variables that CI sets once per run; a module never reads them.
import { resolve } from 'node:path';
import { DEV_RELEASE, projectRoot, projectStamp, type Stamp } from '@launchwrighthq/kernel';
import type { Plugin } from 'vite';

export interface BuildStampOptions {
  /** The build variables `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`. Default: the process environment. */
  vars?: Record<string, string | undefined>;
}

/**
 * The stamp of a build from the Vite root: the `LW_*` variables, else `VERSION` of the project
 * root and release `dev`. A dev server (`command` `serve`) always gets release `dev`.
 */
export function resolveBuildStamp(root: string, command: 'build' | 'serve', vars: Record<string, string | undefined> = process.env): Stamp {
  const stamp = projectStamp({ root: projectRoot(resolve(root)), vars });
  return command === 'serve' ? { ...stamp, release: DEV_RELEASE } : stamp;
}

/** The Vite `define` entries of a stamp. */
export function stampDefines(stamp: Pick<Stamp, 'version' | 'release'>): Record<string, string> {
  return { 'import.meta.env.LW_VERSION': JSON.stringify(stamp.version), 'import.meta.env.LW_RELEASE': JSON.stringify(stamp.release) };
}

/** Defines the bundle stamp. Every preset adds it; `bundleStamp()` of `@launchwrighthq/client` reads it. */
export function buildStamp(opts: BuildStampOptions = {}): Plugin {
  return {
    name: 'lw-build:stamp',
    config(config, env) {
      const stamp = resolveBuildStamp(config.root ?? process.cwd(), env.command, opts.vars);
      return { define: stampDefines(stamp) };
    },
  };
}
