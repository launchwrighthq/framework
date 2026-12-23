// The arguments of `lw test`: the flags, the selection words, and the flags that name a place.
// `lw test`, the devbox targets and `lw verify` read them here.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';

const VALUE_FLAGS = ['tier', 'base', 'repeat', 'seed', 'shard', 'target', 'live'] as const;
const BOOL_FLAGS = ['all', 'gate', 'failed', 'stress', 'list', 'count', 'record', 'update-golden', 'coverage', 'args-from-env', 'local', 'devbox', 'direct'] as const;

/** The flags that name where the run goes. They never reach a target. */
const PLACE_FLAGS: ReadonlySet<string> = new Set(['local', 'devbox', 'direct', 'target', 'args-from-env']);

/** The flags of the runners themselves. devbox selects steps and files, and knows none of them. */
const RUNNER_FLAGS = ['tier', 'repeat', 'stress', 'seed', 'shard', 'live', 'record', 'update-golden', 'coverage'] as const;

/** The parsed words of one `lw test` call. */
export interface TestArgs {
  /** The selection words: paths and names. */
  words: string[];
  values: Map<string, string[]>;
  bools: ReadonlySet<string>;
}

/** Each value flag may repeat in the parse, so `one` can refuse a second value with its own message. */
export function parseTestArgs(args: string[]): TestArgs {
  const parsed = parseCommandArgs({ switches: BOOL_FLAGS, repeated: VALUE_FLAGS }, args);
  return { words: parsed.positionals, values: new Map(Object.entries(parsed.lists)), bools: parsed.switches };
}

/** The value of `--<name>`, or undefined. A second value is a usage error. */
export function one(p: TestArgs, name: string): string | undefined {
  const list = p.values.get(name);
  if (list && list.length > 1) throw new UsageError(`--${name} is given more than once`);
  return list?.[0];
}

/** The runner flags in `p`, such as `--tier`. A run with one needs `lw test` itself, not the devbox selector. */
export function runnerFlags(p: TestArgs): string[] {
  return RUNNER_FLAGS.filter((name) => p.bools.has(name) || (p.values.get(name) ?? []).length > 0).map((name) => `--${name}`);
}

const POSIX = (path: string): string => path.split(sep).join('/');

export interface SelectionWords {
  /** The words that exist, as paths from the root. */
  paths: string[];
  /** The other words. */
  names: string[];
  /** True when a word is the root itself. */
  whole: boolean;
}

/** Splits `words`, which resolve from the folder `here`. A path outside `root` is a usage error. */
export function selectionOf(words: readonly string[], root: string, here: string): SelectionWords {
  const paths: string[] = [];
  const names: string[] = [];
  let whole = false;
  for (const word of words) {
    const abs = resolve(here, word);
    if (!existsSync(abs)) {
      names.push(word);
      continue;
    }
    const rel = relative(root, abs);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new UsageError(`${word} is outside the project ${root}`);
    if (rel === '') whole = true;
    else paths.push(POSIX(statSync(abs).isDirectory() ? rel.replace(/\/+$/, '') : rel));
  }
  return { paths, names, whole };
}

/** The arguments of a target for `p` with the selection words `words`: no flag that names a place. */
export function targetArgs(p: TestArgs, words: readonly string[]): string[] {
  const switches = [...p.bools].filter((name) => !PLACE_FLAGS.has(name)).map((name) => `--${name}`);
  const values = [...p.values].filter(([name]) => !PLACE_FLAGS.has(name)).flatMap(([name, list]) => list.flatMap((value) => [`--${name}`, value]));
  return [...words, ...switches, ...values];
}

/** The flags that name a place, as a command parsed them. */
export interface PlaceFlags {
  local?: boolean;
  devbox?: boolean;
  direct?: boolean;
  target?: string | undefined;
}

/** The flag of a target that has one of its own. */
function flagOf(name: string): string | undefined {
  if (name === 'local') return '--local';
  return name === 'devbox-ssh' ? '--devbox' : undefined;
}

/** The command words that name the target `name`: `--local`, `--devbox` or `--target <name>`. */
export function placeWords(name: string): string[] {
  const flag = flagOf(name);
  return flag === undefined ? ['--target', name] : [flag];
}

/**
 * The target that the flags name, or undefined when they name none. `--direct` names `local`. Two
 * places are a usage error, and so is `--target` with a target that has a flag of its own.
 */
export function placeOf(flags: PlaceFlags): string | undefined {
  const given = (['local', 'devbox', 'direct'] as const).filter((name) => flags[name] === true).map((name) => `--${name}`);
  if (flags.target !== undefined) given.push('--target');
  if (given.length > 1) throw new UsageError(`${given.join(' and ')} name two places; give one`);
  if (given.length === 0) return undefined;
  if (flags.target === undefined) return flags.devbox === true ? 'devbox-ssh' : 'local';
  const own = flagOf(flags.target);
  if (own !== undefined) throw new UsageError(`write ${own}, not --target ${flags.target}`);
  return flags.target;
}
