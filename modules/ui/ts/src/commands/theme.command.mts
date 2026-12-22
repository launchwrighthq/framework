// `lw theme`: new theme packages and their generated CSS. `lw theme brand` is an alias of the
// theme brand build, which moved to the `brand` module.
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { loadThemePackage, syncThemeFiles, type SyncResult } from '../brand/services/files.mts';
import { themeSkeleton } from '../brand/services/skeleton.mts';
import type { Variant } from '../services/scheme.mts';

export interface ThemeCommandOptions {
  /** The directory that `lw` runs in. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw theme new <name> [--dir DIR] [--seed #rrggbb] [--variant V] [--package NAME]',
  '                                  write a theme package (default DIR: themes/<name>)',
  '       lw theme build [DIR] [--check]',
  '                                  write css/theme.css, css/kit.css and css/tailwind.css of the theme package in DIR',
  '       lw theme brand [DIR] --text TEXT --font FILE [--out OUT] [--check]',
  '                                  alias of the brand module: write the wordmark, mark, favicon, app and maskable icons',
  '                                  and og base (default OUT: DIR/brand); lw brand build builds the brands of a project',
];

async function uiVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return `^${pkg.version}`;
}

function report(result: SyncResult, check: boolean, base: string, opts: ThemeCommandOptions): number {
  if (check) {
    for (const s of result.stale) opts.out(`${join(base, s.path)}: ${s.reason}; run lw theme build`);
    return result.stale.length === 0 ? 0 : 1;
  }
  for (const path of result.written) opts.out(`wrote ${join(base, path)}`);
  return 0;
}

async function runNew(args: string[], opts: ThemeCommandOptions): Promise<number> {
  const { values, positionals } = parseCommandArgs({ values: ['dir', 'seed', 'variant', 'package'] }, args);
  const [name] = positionals;
  if (name === undefined || positionals.length > 1) return usage(opts);
  const dir = resolve(opts.cwd, values.dir ?? join('themes', name));
  if (existsSync(dir) && readdirSync(dir).length > 0) {
    opts.err(`${dir} exists and is not empty; pick another --dir`);
    return 1;
  }
  const files = themeSkeleton({
    name,
    uiVersion: await uiVersion(),
    ...(values.seed === undefined ? {} : { seed: values.seed }),
    ...(values.variant === undefined ? {} : { variant: values.variant as Variant }),
    ...(values.package === undefined ? {} : { packageName: values.package }),
  });
  for (const file of files) {
    const path = join(dir, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.text);
    opts.out(`wrote ${path}`);
  }
  return 0;
}

async function runBuild(args: string[], opts: ThemeCommandOptions): Promise<number> {
  const { switches, positionals } = parseCommandArgs({ switches: ['check'] }, args);
  if (positionals.length > 1) return usage(opts);
  const dir = resolve(opts.cwd, positionals[0] ?? '.');
  const theme = await loadThemePackage(dir);
  const check = switches.has('check');
  return report(await syncThemeFiles(dir, theme, { check }), check, dir, opts);
}

type ThemeBrand = (args: string[], opts: { cwd: string; out: (line: string) => void }) => Promise<number | null>;

/**
 * The brand module's `runThemeBrand`, as the project in `cwd` resolves it, else as this package
 * resolves it. `ui` does not depend on `brand` (brand depends on ui), so the import is dynamic.
 */
async function themeBrand(cwd: string): Promise<ThemeBrand> {
  const specifier = '@launchwrighthq/brand/build';
  let file: string | undefined;
  for (const from of [join(cwd, 'package.json'), import.meta.url]) {
    try {
      file = createRequire(from).resolve(specifier);
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'MODULE_NOT_FOUND') {
        throw new LaunchwrightError('ui.brand.module', `cannot resolve ${specifier}`, { cause });
      }
    }
  }
  if (file === undefined) {
    throw new LaunchwrightError('ui.brand.module', 'lw theme brand moved to the brand module; run lw add brand', { context: { specifier } });
  }
  const mod = (await import(pathToFileURL(file).href)) as { runThemeBrand?: ThemeBrand };
  if (typeof mod.runThemeBrand !== 'function') throw new LaunchwrightError('ui.brand.module', `${specifier} exports no runThemeBrand`, { context: { file } });
  return mod.runThemeBrand;
}

/** `lw theme brand`: an alias of `runThemeBrand` in `@launchwrighthq/brand/build`. */
async function runBrand(args: string[], opts: ThemeCommandOptions): Promise<number> {
  const code = await (await themeBrand(opts.cwd))(args, { cwd: opts.cwd, out: opts.out });
  return code ?? usage(opts);
}

function usage(opts: ThemeCommandOptions): number {
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const themeCommand = {
  name: 'theme',
  summary: 'Create theme packages and build their CSS; lw theme brand calls the brand module',
  async run(args: string[], opts: ThemeCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    const run = subcommand === 'new' ? runNew : subcommand === 'build' ? runBuild : subcommand === 'brand' ? runBrand : undefined;
    if (run === undefined) return usage(opts);
    try {
      return await run(rest, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(error.message);
        return usage(opts);
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw theme ${subcommand}: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default themeCommand;
