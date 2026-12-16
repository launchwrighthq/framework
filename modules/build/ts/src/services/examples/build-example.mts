// `lw example build`: the static demo build of one example with the Vite config of its adapter, and a
// `404.html` copy of `index.html`, so GitHub Pages serves each deep link with the app.
import { copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import type { InlineConfig } from 'vite';
import type { ExampleAdapter } from './adapter.mts';
import type { ExampleEntry } from './entries.mts';

export interface BuildExampleOptions {
  /** The project root. */
  root: string;
  entry: ExampleEntry;
  adapter: ExampleAdapter;
  /** The output folder, relative to the root. Default `dist/examples/<name>`. */
  out?: string;
  /** The URL base path. Default: `base` of the entry. */
  base?: string;
  /** The Vite build call. Default: `build` of Vite, loaded at the call. */
  build?: (config: InlineConfig) => Promise<unknown>;
}

/** The output folder of an example build that names none. */
export function defaultExampleOut(name: string): string {
  return join('dist', 'examples', name);
}

async function viteBuild(config: InlineConfig): Promise<unknown> {
  return (await import('vite')).build(config);
}

/**
 * The config of the build: the adapter config with the app folder as the default root, then the
 * base, the output folder and no env file over it. An example holds no secret, so it reads no `.env`.
 */
export async function exampleViteConfig(opts: BuildExampleOptions & { outDir: string; base: string }): Promise<InlineConfig> {
  const { root, entry, base } = opts;
  const own = await opts.adapter.viteConfig({ root, entry, fixturesDir: resolve(root, entry.fixtures), base });
  return { root: join(root, entry.app), ...own, base, envDir: false, build: { ...own.build, outDir: opts.outDir, emptyOutDir: true } };
}

/** Builds the example and gives the absolute output folder. Throws `build.example.build` with the cause. */
export async function buildExample(opts: BuildExampleOptions): Promise<string> {
  const outDir = resolve(opts.root, opts.out ?? defaultExampleOut(opts.entry.name));
  const base = opts.base ?? opts.entry.base;
  const config = await exampleViteConfig({ ...opts, outDir, base });
  try {
    await (opts.build ?? viteBuild)(config);
  } catch (cause) {
    throw new LaunchwrightError('build.example.build', `Example ${opts.entry.name} did not build: ${messageOf(cause)}`, { cause, context: { name: opts.entry.name } });
  }
  try {
    await copyFile(join(outDir, 'index.html'), join(outDir, '404.html'));
  } catch (cause) {
    throw new LaunchwrightError('build.example.build', `Example ${opts.entry.name} wrote no index.html in ${outDir}.`, { cause, context: { name: opts.entry.name } });
  }
  return outDir;
}
