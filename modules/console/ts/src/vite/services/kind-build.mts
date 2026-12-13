// The build of one console kind bundle: `vite build` of the console app with its own Vite config,
// merged with `consoleKind()`, into `dist-<kind>`.
import { resolve } from 'node:path';
import { build } from 'vite';
import { consoleKind } from './kinds.mts';

export interface KindBuildOptions {
  /** The console app folder, the Vite root. */
  root: string;
  kind: string;
  /** The output folder, relative to `root`. Default `dist-<kind>`. */
  outDir?: string;
  /** The Vite config file. Default: the one Vite finds in `root`. */
  configFile?: string;
}

/** Builds the bundle and gives the absolute output folder. A page of another kind fails the build. */
export async function buildConsoleKind(opts: KindBuildOptions): Promise<string> {
  const outDir = resolve(opts.root, opts.outDir ?? `dist-${opts.kind}`);
  await build({
    root: opts.root,
    ...(opts.configFile !== undefined ? { configFile: resolve(opts.root, opts.configFile) } : {}),
    ...consoleKind({ kind: opts.kind }),
    build: { outDir, emptyOutDir: true },
  });
  return outDir;
}
