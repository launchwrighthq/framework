// An unused module adds no code. A variant of the playground server without `renderer` or
// without `telegram` (its imports, provider, routes and features left out, as `lw remove` leaves
// the project) bundles with no file of that module, and the client builds (web and Mini App) have
// none either. Each check has a control that shows it can fail: the full server bundles the
// module, and a client build with a planted telegram import has telegram chunks.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clientEntries } from '@launchwrighthq/build';
import { build as esbuild, type ImportKind, type Metafile, type Plugin } from 'esbuild';
import { build as viteBuild, type Plugin as VitePlugin, type Rolldown } from 'vite';
import solid from 'vite-plugin-solid';
import { describe, expect, it } from 'vitest';
import { PLAYGROUND } from '../support/playground.mts';

const API_SRC = join(PLAYGROUND, 'apps/api/src');
const APP_PROVIDER = join(API_SRC, 'providers/app.provider.mts');
const RENDERER = /\/modules\/renderer\//;
const RENDERER_LINE = /@launchwrighthq\/renderer|rendererProvider|rendererRoutes/;
const TELEGRAM = /\/modules\/telegram\//;
const TELEGRAM_PACKAGE = /^@launchwrighthq\/telegram(\/|$)/;
const TELEGRAM_LINE = /@launchwrighthq\/telegram|@launchwrighthq\/[a-z-]+\/telegram'|telegramProvider|telegramRoutes|TELEGRAM_FEATURES|startFeature|trialFeature|userbots|USERBOTS/;

/** Bundles framework and project code; every other package stays external. */
const ownCodeOnly: Plugin = {
  name: 'own-code-only',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@launchwrighthq/') || args.path.startsWith('@playground/')) return undefined;
      return { path: args.path, external: true };
    });
  },
};

/** A reference to the telegram package from the bundle of a project that does not install it. */
interface Reference {
  path: string;
  kind: ImportKind;
  importer: string;
}

/**
 * A project without `telegram` does not install `@launchwrighthq/telegram`. Each import of it stays
 * outside the bundle and is recorded: an optional `import()` of another module is allowed, a static
 * import is a leak.
 */
function telegramNotInstalled(refs: Reference[]): Plugin {
  return {
    name: 'telegram-not-installed',
    setup(b) {
      b.onResolve({ filter: TELEGRAM_PACKAGE }, (args) => {
        refs.push({ path: args.path, kind: args.kind, importer: args.importer });
        return { path: args.path, external: true };
      });
    },
  };
}

/** Replaces the source of each file in `files` with `edit(source)`. */
function edited(files: Record<string, (source: string) => string>): Plugin {
  return {
    name: 'edited-project-files',
    setup(b) {
      b.onLoad({ filter: /\.mts$/ }, async (args) => {
        const edit = files[args.path];
        if (edit === undefined) return undefined;
        return { contents: edit(await readFile(args.path, 'utf8')), loader: 'ts' };
      });
    },
  };
}

const without = (line: RegExp) => (source: string) =>
  source
    .split('\n')
    .filter((l) => !line.test(l))
    .join('\n');

async function serverInputs(source: string, plugins: Plugin[] = []): Promise<string[]> {
  const result = await esbuild({
    stdin: { contents: source, resolveDir: API_SRC, sourcefile: 'main.mts', loader: 'ts' },
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
    plugins: [...plugins, ownCodeOnly],
  });
  return Object.keys((result.metafile as Metafile).inputs);
}

let fullBundle: Promise<string[]> | undefined;

/** The inputs of the bundle of the full server, the control of both server checks. It bundles once per file. */
function fullServerInputs(): Promise<string[]> {
  fullBundle ??= readFile(join(API_SRC, 'main.mts'), 'utf8').then((main) => serverInputs(main));
  return fullBundle;
}

/** A Vite plugin that puts `code` at the top of the Mini App reader page. */
function plantInMiniApp(code: string): VitePlugin {
  return {
    name: 'plant-in-mini-app',
    enforce: 'pre',
    transform(source, id) {
      return id.endsWith('/src/pages/reader.page.tsx') ? `${code}\n${source}` : undefined;
    },
  };
}

type Target = 'web' | 'mini';

/** The module ids of the client chunks of the web or the Mini App build, from the generated client entry. */
async function clientModuleIds(target: Target, plugins: VitePlugin[] = []): Promise<string[]> {
  const root = join(PLAYGROUND, 'apps/client');
  const result = (await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    plugins: [...plugins, clientEntries({ ui: 'solid', mini: target === 'mini' }), solid({ ssr: true })],
    build: { write: false, minify: false, rolldownOptions: { input: join(root, 'index.html') } },
  })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  const chunks = (Array.isArray(result) ? result : [result]).flatMap((o) => o.output).filter((c) => c.type === 'chunk');
  expect(chunks.length, target).toBeGreaterThan(0);
  return chunks.flatMap((c) => c.moduleIds);
}

describe('unused module', () => {
  it('leaves every renderer file out of the server bundle of a project without renderer', async () => {
    const main = await readFile(join(API_SRC, 'main.mts'), 'utf8');
    const full = await fullServerInputs();
    expect(full.some((f) => RENDERER.test(f))).toBe(true);

    const variant = without(RENDERER_LINE)(main);
    expect(variant).not.toMatch(RENDERER_LINE);
    const inputs = await serverInputs(variant);
    expect(inputs.length).toBeGreaterThan(100);
    expect(inputs.filter((f) => RENDERER.test(f))).toEqual([]);
  });

  it('leaves every telegram file out of the server bundle of a project without telegram', async () => {
    const main = await readFile(join(API_SRC, 'main.mts'), 'utf8');
    const full = await fullServerInputs();
    expect(full.some((f) => TELEGRAM.test(f))).toBe(true);

    const variant = without(TELEGRAM_LINE)(main);
    expect(variant).not.toMatch(TELEGRAM_LINE);
    const provider = (source: string): string => without(TELEGRAM_LINE)(source).replace("'telegram', ", '');
    const refs: Reference[] = [];
    const inputs = await serverInputs(variant, [edited({ [APP_PROVIDER]: provider }), telegramNotInstalled(refs)]);
    expect(inputs.length).toBeGreaterThan(100);
    expect(inputs.filter((f) => TELEGRAM.test(f))).toEqual([]);
    expect(refs.filter((r) => r.kind !== 'dynamic-import')).toEqual([]);

    // The control: a static import of telegram in the variant is a leak that the check names.
    const planted: Reference[] = [];
    await serverInputs(`import { telegramProvider } from '@launchwrighthq/telegram';\nconsole.log(telegramProvider);\n${variant}`, [
      edited({ [APP_PROVIDER]: provider }),
      telegramNotInstalled(planted),
    ]);
    expect(planted.filter((r) => r.kind !== 'dynamic-import')).toEqual([expect.objectContaining({ path: '@launchwrighthq/telegram', kind: 'import-statement' })]);
  });

  it('has no renderer or telegram code in the client chunks', async () => {
    for (const target of ['web', 'mini'] as const) {
      const ids = await clientModuleIds(target);
      expect(ids.some((id) => id.includes('/apps/client/src/')), target).toBe(true);
      expect(ids.filter((id) => RENDERER.test(id)), target).toEqual([]);
      expect(ids.filter((id) => TELEGRAM.test(id)), target).toEqual([]);
    }
  });

  it('finds the telegram code of a planted import in the Mini App chunks', async () => {
    const plant = plantInMiniApp("import * as planted from '@launchwrighthq/telegram/miniapp';\nconsole.log(planted);");
    const ids = await clientModuleIds('mini', [plant]);
    expect(ids.filter((id) => TELEGRAM.test(id)).length).toBeGreaterThan(0);
  });
});
