// What every `lw lab` subcommand reads: the options that `lw` passes, the project root and the
// parsed config section `lab`.
import { relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type LabConfig, labConfig } from '../config.mts';
import type { LabServerOptions } from '../services/server.mts';
import type { KitBuildOptions, KitBuildResult } from '../ui/services/kit-build.mts';

export interface LabCommandOptions {
  /** The directory that `lw` runs in: the project root. */
  cwd: string;
  /** `--root DIR`: the folder whose `lab/` the command reads, relative to `cwd`. Default: `cwd`. */
  root?: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. Sections `lab`, `llm`, `qa` and `i18n` are read. */
  config?: Record<string, unknown>;
  /** The values of the project env file. `lw lab run` takes the API key of each `llm` `keyRef` from them. */
  envValues?: Record<string, string>;
  /** The test names of `abtests`, when the project has the module. */
  abtestNames?: string[];
  /** Resolves when `lw lab open` stops serving. Default: on SIGINT or SIGTERM. */
  untilStop?: () => Promise<void>;
  /** The port registry folder and the bind check of the Lab server. */
  server?: Pick<LabServerOptions, 'configDir' | 'isFree'>;
  /** The build of `lw lab kit build`. Default: `buildKit`, a Vite build. */
  buildKit?: (options: KitBuildOptions) => Promise<KitBuildResult>;
}

export interface LabCtx {
  root: string;
  cfg: LabConfig;
  opts: LabCommandOptions;
}

export function labCtx(opts: LabCommandOptions): LabCtx {
  const parsed = labConfig.safeParse(opts.config?.lab ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = `lab.${issue?.path.map(String).join('.') ?? ''}`;
    throw new LaunchwrightError('lab.config', `config key "${key}" ${issue?.message ?? 'is invalid'}`, { cause: parsed.error, context: { key } });
  }
  return { root: resolve(opts.cwd, opts.root ?? '.'), cfg: parsed.data, opts };
}

/**
 * `args` without `--root DIR` (or `--root=DIR`), and that folder. Every subcommand takes it, so
 * the dispatcher reads it once.
 */
export function rootFlag(args: readonly string[]): { args: string[]; root?: string } {
  const rest: string[] = [];
  let root: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const word = args[i] as string;
    if (word === '--') {
      rest.push(...args.slice(i));
      break;
    }
    if (word === '--root' && args[i + 1] !== undefined) root = args[++i];
    else if (word.startsWith('--root=')) root = word.slice('--root='.length);
    else rest.push(word);
  }
  return root === undefined ? { args: rest } : { args: rest, root };
}

/** A path of the project as `lw` prints it: relative to the root. */
export function shown(ctx: LabCtx, path: string): string {
  return relative(ctx.root, resolve(ctx.root, path)) || '.';
}
