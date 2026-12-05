// The project of a dev run: its config file, its checkout and its name.
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError, moduleSections, unknownKeyError } from '@launchwrighthq/kernel';
import { type DevConfig, devConfig } from '../config.mts';

export const PROJECT_FILE = 'launchwright.config.ts';

/**
 * One checkout of a project.
 * - `root`: the folder that holds `launchwright.config.ts`.
 * - `commonDir`: the git common dir, the same for the main checkout and each worktree. The root
 *   when the checkout is not in git.
 */
export interface Checkout {
  root: string;
  commonDir: string;
}

/** The project config: the default export of `launchwright.config.ts`, or `module.exports`. */
export async function loadProjectConfig(root: string): Promise<Record<string, unknown>> {
  const file = join(root, PROJECT_FILE);
  let mod: { default?: unknown };
  try {
    mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  } catch (cause) {
    throw new LaunchwrightError('dev.config.load', `Cannot load ${file}.`, { cause, context: { file } });
  }
  const config = mod.default;
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new LaunchwrightError('dev.config.shape', `${file} must export a config object as default.`, { context: { file } });
  }
  return config as Record<string, unknown>;
}

/**
 * The config of a dev command: `config` of the context, else `launchwright.config.ts`, with each
 * module section merged over `modules.<name>` by `moduleSections` of the kernel, the first step of
 * `projectSections`. So `dev`, `tunnel` and `db` in a `modules` block configure `lw dev`.
 */
export async function projectConfig(c: Checkout & { config?: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const raw = c.config ?? (await loadProjectConfig(c.root));
  return { ...raw, ...moduleSections(raw) };
}

/** The `dev` section, parsed. Throws `config.key.unknown` for an unknown key, else `dev.config.invalid` that names each bad key. */
export function parseDevConfig(config: Record<string, unknown>): DevConfig {
  const result = devConfig.safeParse(config.dev ?? {});
  if (result.success) return result.data;
  const unknown = unknownKeyError({ module: 'dev', section: 'dev', schema: devConfig }, result.error, 'launchwright.config.ts');
  if (unknown) throw unknown;
  const keys = result.error.issues.map((i) => `dev.${i.path.map(String).join('.')} ${i.message}`);
  throw new LaunchwrightError('dev.config.invalid', `Config section dev is invalid: ${keys.join('; ')}`, { context: { keys } });
}

/** Section `dev` of the project config of a dev command, parsed. */
export async function devConfigOf(c: Checkout & { config?: Record<string, unknown> }): Promise<DevConfig> {
  return parseDevConfig(await projectConfig(c));
}

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The modules that the project enables: the keys of section `modules`, in config order. */
export function installedModules(config: Record<string, unknown>): string[] {
  return isTable(config.modules) ? Object.keys(config.modules) : [];
}

/**
 * The config section of `module`: its options in `modules.<module>`, with the top-level section of
 * the same name over them, as `projectSections` of the kernel merges them. Undefined without both.
 */
export function moduleSection(config: Record<string, unknown>, module: string): unknown {
  const options = isTable(config.modules) ? config.modules[module] : undefined;
  const top = config[module];
  if (isTable(options) && isTable(top)) return { ...options, ...top };
  return top ?? options;
}

/**
 * The project name: `dev.project`, else the folder of the main checkout (the parent of a `.git`
 * common dir), else the checkout folder. Worktrees of one project get the same name.
 */
export function projectName(cfg: DevConfig, checkout: Checkout): string {
  if (cfg.project) return cfg.project;
  const main = basename(checkout.commonDir) === '.git' ? dirname(checkout.commonDir) : checkout.root;
  return slug(basename(main));
}

/** Lower case letters, digits and `-` only, as Compose wants for a project name. */
export function slug(text: string): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+|-+$/g, '');
  return s === '' ? 'app' : s;
}
