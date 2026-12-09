import { cp, mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { build, createBuilder, mergeConfig, type InlineConfig, type Plugin, type UserConfig } from 'vite';

export const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'fixtures');

/** The fake of the `@launchwrighthq/client` entry points that the generated entries import. */
export const CLIENT_STUB = join(FIXTURES, 'client-stub');

/**
 * Resolves each bare import of a fixture app, such as `solid-js/web`, from this package. No
 * `node_modules` folder sits on the path of `fixtures/` or of a temp copy, as the workspace
 * hoists no package. `scopes` are the other folders whose files get this resolution.
 */
function packageImports(scopes: readonly string[] = []): Plugin {
  const from = join(import.meta.dirname, '..', '..', 'package.json');
  const inScope = (file: string): boolean => [FIXTURES, ...scopes].some((dir) => file.startsWith(dir));
  return {
    name: 'lw-fixture-package-imports',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (importer === undefined || !inScope(importer) || !/^[\w@]/.test(source) || source.includes(':')) return null;
      return this.resolve(source, from, { ...options, skipSelf: true });
    },
  };
}

/**
 * The config that a fixture app needs over its app config: the package imports, and
 * `@launchwrighthq/client` from `CLIENT_STUB`. With `bundle`, the server bundle holds every
 * package, so a plain Node process loads it from a temp folder.
 */
export function fixtureConfig(opts: { scopes?: string[]; bundle?: boolean } = {}): InlineConfig {
  return {
    logLevel: 'silent',
    plugins: [packageImports(opts.scopes)],
    resolve: {
      alias: [
        { find: /^@launchwrighthq\/client\/(solid|react)(?:\/server)?$/, replacement: `${CLIENT_STUB}/$1.mts` },
        { find: /^@launchwrighthq\/client$/, replacement: `${CLIENT_STUB}/index.mts` },
      ],
    },
    ...(opts.bundle === true ? { ssr: { noExternal: true } } : {}),
  };
}

/** Runs `fn` with `NODE_ENV=production`, as a deploy build runs. Vitest sets `test`. */
export async function inProduction<T>(fn: () => Promise<T>): Promise<T> {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    return await fn();
  } finally {
    process.env.NODE_ENV = before;
  }
}

/** A copy of fixture app `name` in a new temp folder, so a test may change its files. */
export async function copyFixture(name: string): Promise<string> {
  const dir = join(await outDir(), name);
  await cp(join(FIXTURES, name), dir, { recursive: true });
  return dir;
}

/** A new empty output folder under the OS temp folder. */
export async function outDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'lw-build-'));
}

/**
 * Runs one real `vite build` of a fixture app. `NODE_ENV` is `production` for the build, as on a
 * real deploy: vitest sets it to `test`, and Vite reads it to decide `isProduction`.
 * With `app: true` it builds every environment, as `vite build --app` does.
 */
export async function viteBuild(fixture: string, config: UserConfig, opts: { app?: boolean; nodeEnv?: string } = {}): Promise<void> {
  const inline: InlineConfig = mergeConfig(config, {
    root: join(FIXTURES, fixture),
    configFile: false,
    logLevel: 'silent',
    plugins: [packageImports()],
  } satisfies InlineConfig);
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = opts.nodeEnv ?? 'production';
  try {
    if (opts.app) await (await createBuilder(inline)).buildApp();
    else await build(inline);
  } finally {
    process.env.NODE_ENV = before;
  }
}

/** Every file under `dir`, relative to it, sorted. */
export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else out.push(relative(dir, p));
    }
  }
  await walk(dir);
  return out.sort();
}

export async function text(path: string): Promise<string> {
  return readFile(path, 'utf8');
}

/** The error that a promise rejects with. Fails when it resolves. */
export async function rejection(p: Promise<unknown>): Promise<Error & { code?: string; cause?: unknown }> {
  return p.then(
    () => {
      throw new Error('expected a rejection');
    },
    (e: unknown) => e as Error & { code?: string; cause?: unknown },
  );
}
