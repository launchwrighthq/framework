// Console kinds at build time. One allow list of page folders per kind (`console-kinds.json` of the
// console app) feeds three checks: the page discovery of a kind bundle, the bundle guard that fails
// a bundle holding a page of another kind, and the ESLint rule over the imports of a kind page.
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { Plugin, UserConfig } from 'vite';
import { forbiddenIn, modulePath, renderedChunks } from './bundle-guard.mts';

/** The global that a kind bundle defines: the console kind as a JSON string. */
export const KIND_FLAG = '__LW_CONSOLE_KIND__';

/** The allow list of the console app, beside its Vite config. */
export const KINDS_FILE = 'console-kinds.json';

/** The kind of the operator console. Its bundle may hold the pages of every kind. */
export const OPERATOR = 'operator';

/** The page file suffix that the guards read. */
export const PAGE_SUFFIX = '.page.tsx';

/**
 * The page folders of each kind. An entry that starts with `./` is a folder of the app, for example
 * `./src/pages/partner/`. Any other entry is a path part, for example `/partners/ts/src/console/partner/`,
 * so the pages of a package count both in a workspace and in `node_modules`.
 */
export type KindFolders = Readonly<Record<string, readonly string[]>>;

const KIND = /^[a-z][a-z0-9-]*$/;

const posix = (path: string): string => (sep === '/' ? path : path.split(sep).join('/'));

function invalid(file: string, message: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('console.kinds.file', `${file}: ${message}`, { context: { file }, ...(cause !== undefined ? { cause } : {}) });
}

/** Checks the shape of an allow list: kind names and lists of non-empty folder strings. */
export function checkKindFolders(value: unknown, file: string): KindFolders {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid(file, 'the allow list is a JSON object of kind names and folder lists.');
  for (const [kind, folders] of Object.entries(value)) {
    if (!KIND.test(kind) || kind === OPERATOR) throw invalid(file, `"${kind}" is not a console kind such as partner. The operator console needs no entry.`);
    if (!Array.isArray(folders) || folders.length === 0 || folders.some((f) => typeof f !== 'string' || f.trim() === '')) {
      throw invalid(file, `the folders of ${kind} are a non-empty list of folder paths.`);
    }
  }
  return value as KindFolders;
}

/** Reads the allow list `file` of `root`. */
export function readKindFolders(root: string, file: string = KINDS_FILE): KindFolders {
  const path = resolve(root, file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    throw invalid(path, 'cannot be read. A console kind bundle needs the page folders of its kind.', cause);
  }
  try {
    return checkKindFolders(JSON.parse(text), path);
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw invalid(path, 'is not JSON.', cause);
  }
}

/** True when `path` (absolute) is in one of `folders`, read against the app `root`. */
export function inFolders(path: string, root: string, folders: readonly string[]): boolean {
  const own = posix(path);
  return folders.some((f) => (f.startsWith('./') ? own.startsWith(posix(resolve(root, f)).replace(/\/?$/, '/')) : own.includes(f)));
}

/** The folders of `kind`, or `console.kinds.unknown` when the allow list has none. */
export function foldersOf(folders: KindFolders, kind: string): readonly string[] {
  const own = folders[kind];
  if (own === undefined) throw new LaunchwrightError('console.kinds.unknown', `The allow list names no page folder of the console kind ${kind}.`, { context: { kind } });
  return own;
}

/** True for a page file that the bundle of `kind` may not hold: a page outside the folders of the kind. */
export function foreignPage(kind: string, folders: KindFolders, root: string, suffix: string = PAGE_SUFFIX): (path: string) => boolean {
  if (kind === OPERATOR) return () => false;
  const own = foldersOf(folders, kind);
  return (path) => {
    const clean = modulePath(path);
    return clean.endsWith(suffix) && !inFolders(clean, root, own);
  };
}

/** The kind of a bundle from the Vite `define` value, or undefined for a build without `consoleKind()`. */
export function definedKind(define: Record<string, unknown> | undefined): string | undefined {
  const raw = define?.[KIND_FLAG];
  if (typeof raw !== 'string') return undefined;
  const kind: unknown = JSON.parse(raw);
  return typeof kind === 'string' ? kind : undefined;
}

export interface ConsoleKindOptions {
  /** The console kind of the bundle, for example `partner`. */
  kind: string;
  /** The allow list. Default: `console-kinds.json` of the Vite root. */
  folders?: KindFolders;
  /** The allow list file, relative to the Vite root. Default `console-kinds.json`. */
  file?: string;
  /** The page file suffix. Default `.page.tsx`. */
  suffix?: string;
}

/** The guard of a kind bundle: it fails `vite build` when a chunk holds a page outside the folders of the kind. */
export function kindGuard(opts: ConsoleKindOptions): Plugin {
  let foreign: ((path: string) => boolean) | null = null;
  return {
    name: 'lw-console-kind-guard',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      foreign = foreignPage(opts.kind, opts.folders ?? readKindFolders(config.root, opts.file), config.root, opts.suffix);
    },
    generateBundle(_options, bundle) {
      if (foreign === null) throw new LaunchwrightError('console.kinds.root', 'The kind guard ran before Vite resolved the config.');
      const found = forbiddenIn(renderedChunks(bundle), [foreign]);
      if (found.length > 0) this.error(`The ${opts.kind} console carries ${found.length} page(s) of another console kind: ${found.join(', ')}`);
    },
  };
}

/**
 * The Vite config of a kind bundle. Merge it over `consolePreset()`, or let `lw console build
 * --kind <kind>` do it. It defines the kind flag, so `pageDiscovery()` takes only the pages of the
 * kind folders, and adds the kind guard. Render the bundle with `<ConsoleApp kind={kind} />`.
 */
export function consoleKind(opts: ConsoleKindOptions): UserConfig {
  if (!KIND.test(opts.kind)) throw new LaunchwrightError('console.kinds.kind', `"${opts.kind}" is not a console kind such as partner.`);
  return {
    define: { [KIND_FLAG]: JSON.stringify(opts.kind) },
    plugins: opts.kind === OPERATOR ? [] : [kindGuard(opts)],
  };
}
