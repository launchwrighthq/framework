// The command shape that `lw` registers, and the error report of every dev command.
import { EnvRegistryError } from '@launchwrighthq/env';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { DevContext } from './context.mts';

/** The same shape as the CLI's `CommandSpec`: `lw` registers it as is. */
export interface DevCommandSpec {
  /** Space-separated words, for example `dev services up`. */
  name: string;
  summary: string;
  options?: Array<{ flags: string; summary: string }>;
  args?: Array<{ name: string; summary: string; required?: boolean; variadic?: boolean }>;
  /** Left out of `lw --help` and of shell completion: an old name that still runs. */
  hidden?: boolean;
  run(args: string[], opts: Record<string, unknown>): Promise<number>;
}

/**
 * Where a command family registers: as a subcommand of `lw dev`, or under its old
 * top-level name, hidden. `prefix` comes before each name, and messages name the command so.
 */
export interface Placement {
  prefix: '' | 'dev ';
  hidden: boolean;
}

export const UNDER_DEV: Placement = { prefix: 'dev ', hidden: false };
export const OLD_NAME: Placement = { prefix: '', hidden: true };

/** The spec of `name` at placement `at`. */
export function placed(at: Placement, spec: DevCommandSpec): DevCommandSpec {
  return { ...spec, name: `${at.prefix}${spec.name}`, ...(at.hidden ? { hidden: true } : {}) };
}

/** The second words of the `dev <word> ...` specs: the subcommands of `lw dev`, in order. */
export function subcommandWords(specs: DevCommandSpec[]): string[] {
  const words = specs.map((s) => s.name.split(' ')).filter((w) => w[0] === 'dev' && w[1] !== undefined).map((w) => w[1] as string);
  return [...new Set(words)];
}

/** Builds the context when a command runs, not when `lw` registers it. */
export type ContextFactory = () => Promise<DevContext>;

/** The messages of an error and its causes, one per line. */
function describe(error: unknown): string[] {
  const lines: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && depth < 5; depth += 1) {
    if (current instanceof LaunchwrightError) lines.push(depth === 0 ? `${current.code}: ${current.message}` : `  cause ${current.code}: ${current.message}`);
    else if (current instanceof Error) lines.push(depth === 0 ? current.message : `  cause: ${current.message}`);
    else lines.push(String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return lines;
}

/**
 * Runs `fn` and reports a LaunchwrightError as lines on stderr, with exit code 1. An
 * `EnvRegistryError` is a LaunchwrightError too; it gives one line per problem, so its branch
 * comes first.
 */
export async function guarded(ctx: ContextFactory, name: string, fn: (c: DevContext) => Promise<number>): Promise<number> {
  const c = await ctx();
  try {
    return await fn(c);
  } catch (error) {
    if (error instanceof EnvRegistryError) {
      for (const problem of error.problems) c.err(`lw ${name}: ${problem}`);
      return 1;
    }
    if (!(error instanceof LaunchwrightError)) throw error;
    for (const line of describe(error)) c.err(`lw ${name}: ${line}`);
    return 1;
  }
}

/** A comma or space separated option value as a list of names. */
export function names(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter((v) => v !== '');
}
