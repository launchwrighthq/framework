// Real `vite build` runs of the fixture apps in `fixtures/`, with the console preset of `build`.
import { join } from 'node:path';
import { consolePreset } from '@launchwrighthq/build';
import { tmpDir } from '@launchwrighthq/testing';
import { build, type InlineConfig, mergeConfig, type Plugin, type UserConfig } from 'vite';
import { modulePath } from '../../src/vite/index.mts';

export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

/**
 * Resolves each bare import of a fixture app, such as `react-dom/client`, from this package. No
 * `node_modules` folder sits on the path of `fixtures/`, as the workspace hoists no package.
 */
function packageImports(): Plugin {
  const from = join(import.meta.dirname, '..', '..', 'package.json');
  return {
    name: 'lw-fixture-package-imports',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (importer === undefined || !importer.startsWith(FIXTURES) || !/^[\w@]/.test(source) || source.includes(':')) return null;
      return this.resolve(source, from, { ...options, skipSelf: true });
    },
  };
}

/** Records the module ids of every chunk of a build. */
export function recorder(into: string[]): Plugin {
  return {
    name: 'test-recorder',
    generateBundle(_o, bundle) {
      for (const out of Object.values(bundle)) if (out.type === 'chunk') into.push(...out.moduleIds.map(modulePath));
    },
  };
}

export interface ChunkFiles {
  /** The module ids of the chunk, with their query. */
  ids: string[];
  /** True for a chunk that the entry loads with static imports. */
  first: boolean;
}

/** Records the files of every chunk of a build, and which chunks load first. */
export function chunkRecorder(into: ChunkFiles[]): Plugin {
  return {
    name: 'test-chunk-recorder',
    generateBundle(_o, bundle) {
      const chunks = Object.values(bundle).filter((out) => out.type === 'chunk');
      const first = new Set(chunks.filter((c) => c.isEntry).map((c) => c.fileName));
      for (const name of first) for (const next of chunks.find((c) => c.fileName === name)?.imports ?? []) first.add(next);
      into.push(...chunks.map((c) => ({ ids: c.moduleIds, first: first.has(c.fileName) })));
    },
  };
}

/** Builds `fixtures/<fixture>` into a temp folder, with `extra` merged over the console preset. */
export async function viteBuild(fixture: string, extra: UserConfig): Promise<void> {
  const outDir = await tmpDir();
  const config: InlineConfig = mergeConfig(mergeConfig(consolePreset({ outDir, budget: false }), extra), {
    root: join(FIXTURES, fixture),
    configFile: false,
    logLevel: 'silent',
    plugins: [packageImports()],
  } satisfies InlineConfig);
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build(config);
  } finally {
    process.env.NODE_ENV = before;
  }
}
