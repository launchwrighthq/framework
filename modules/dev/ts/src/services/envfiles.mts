// The env file of a run, and the env of each surface. No function here prints or logs a value.
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { type EnvRegistry, loadEnvRegistry, type SliceOptions, sliceEnv } from '@launchwrighthq/env';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import type { Platform } from '@launchwrighthq/tunnel';
import type { DevConfig } from '../config.mts';
import { hostPlatform } from './host.mts';

/** The env name of a run: `local` without `--env`. It names the pid file `dev-<env>.pid`. */
export function envName(name: string | undefined): string {
  return name === undefined || name === '' ? 'local' : name;
}

/** The env file of a run: `envFiles.local` without a name, `envFiles.named` with `{name}` replaced. */
export function envFilePath(root: string, files: DevConfig['envFiles'], name: string | undefined): string {
  if (name !== undefined && !/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    throw new LaunchwrightError('dev.env.name', `Env name "${name}" is not valid. Use lower case letters, digits, "-" and "_".`);
  }
  const file = name === undefined || name === 'local' ? files.local : files.named.replaceAll('{name}', name);
  return isAbsolute(file) ? file : join(root, file);
}

const KEY_LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** The `KEY=value` pairs of env file text. The last line of a key wins. One pair of quotes is removed. */
export function parseEnvText(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = KEY_LINE.exec(line.trim());
    if (!match) continue;
    let value = match[2]!;
    const first = value[0];
    if (value.length >= 2 && (first === '"' || first === "'") && value.endsWith(first)) value = value.slice(1, -1);
    values[match[1]!] = value;
  }
  return values;
}

/**
 * The values of the env file. A missing file gives no values when `required` is false (a project
 * without `.env.local`), and fails with `dev.env.missing` when it is true (`--env <name>`).
 */
export async function readEnvFile(path: string, required: boolean): Promise<Record<string, string>> {
  const text = await readTextOrNull(path);
  if (text === null) {
    if (required) throw new LaunchwrightError('dev.env.missing', `The env file ${path} does not exist.`, { context: { path } });
    return {};
  }
  return parseEnvText(text);
}

/** The env registry from the project config section `env.files` (default `env.toml`), or null without one. */
export async function projectRegistry(root: string, config: Record<string, unknown>): Promise<EnvRegistry | null> {
  const section = (config.env ?? {}) as { files?: string[] };
  const files = (section.files ?? ['env.toml']).map((f) => (isAbsolute(f) ? f : join(root, f)));
  const present: string[] = [];
  for (const f of files) if ((await readTextOrNull(f)) !== null) present.push(f);
  if (present.length === 0) return null;
  return loadEnvRegistry(present);
}

/**
 * The values that a surface gets. With `envSlice`, only the keys of that app in env.toml
 * (`sliceEnv` of @launchwrighthq/env). Without it, every value of the env file. An app process
 * surface passes `slice` with its process and the keys of its app modules.
 */
export function surfaceValues(
  registry: EnvRegistry | null,
  surface: string,
  envSlice: string | undefined,
  values: Record<string, string>,
  slice: SliceOptions = {},
): Record<string, string> {
  if (envSlice === undefined) return { ...values };
  if (registry === null) {
    throw new LaunchwrightError('dev.env.registry', `Surface ${surface} has envSlice "${envSlice}", but the project has no env.toml.`, { context: { surface } });
  }
  return sliceEnv(registry, envSlice, values, slice);
}

/**
 * The env of a surface process: `base`, without every env file key that the slice leaves out,
 * plus the slice and `extra`. So a key that the shell exported does not leak into a surface that must not see it.
 * With `root`, the tool folders come first on `PATH`, each one only when it exists:
 * `<cwd>/node_modules/.bin`, `<root>/node_modules/.bin`, then `<root>/.venv/bin` (`.venv\Scripts`
 * on Windows). So a Node or Python command of the project, such as `vite`, runs without `pnpm exec`
 * or `uv run`. On Windows the variable keeps the name it has in `base`, such as `Path`: a second
 * `PATH` key would hide it from the child.
 */
export function childEnv(
  base: Record<string, string | undefined>,
  fileValues: Record<string, string>,
  slice: Record<string, string>,
  extra: Record<string, string>,
  root?: string,
  cwd?: string,
  platform: Platform = hostPlatform(),
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value;
  for (const key of Object.keys(fileValues)) if (!Object.hasOwn(slice, key)) delete env[key];
  const out = { ...env, ...slice, ...extra };
  if (root === undefined) return out;
  const folders = [cwd, root].filter((dir) => dir !== undefined).map((dir) => join(dir, 'node_modules', '.bin'));
  folders.push(join(root, '.venv', platform === 'win32' ? 'Scripts' : 'bin'));
  const tools = [...new Set(folders)].filter((dir) => existsSync(dir));
  if (tools.length === 0) return out;
  const key = (platform === 'win32' ? Object.keys(out).find((k) => k.toUpperCase() === 'PATH') : undefined) ?? 'PATH';
  out[key] = [...tools, ...(out[key] ? [out[key]] : [])].join(platform === 'win32' ? ';' : ':');
  return out;
}

function quote(value: string): string {
  return /^[A-Za-z0-9_./:@%+,-]*$/.test(value) ? value : `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`;
}

/** A private temp folder (0700) with one env file (0600) per surface. `remove()` deletes it. */
export class SliceDir {
  private constructor(readonly dir: string) {}

  static async create(): Promise<SliceDir> {
    const dir = await mkdtemp(join(tmpdir(), 'lw-dev-env-'));
    await chmod(dir, 0o700);
    return new SliceDir(dir);
  }

  /** Writes the values of `surface` to `<dir>/<surface>.env` with mode 0600 and gives the path. */
  async write(surface: string, values: Record<string, string>): Promise<string> {
    const file = join(this.dir, `${surface}.env`);
    const text = Object.entries(values)
      .map(([k, v]) => `${k}=${quote(v)}\n`)
      .join('');
    try {
      await writeFile(file, text, { mode: 0o600 });
    } catch (cause) {
      throw new LaunchwrightError('dev.env.write', `Cannot write the env file of surface ${surface}.`, { cause, context: { surface } });
    }
    return file;
  }

  async remove(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }
}
