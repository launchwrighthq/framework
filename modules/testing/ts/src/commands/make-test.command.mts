// `lw make:test`, `lw make:contract`, `lw make:fixture`. `lw` carries them, so
// they run in the framework repo and in a project. Each writes nothing when a check fails.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { type Clock, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type CommandArgs, type CommandArgsSpec, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { writeFiles } from '../services/generated.mts';
import { contractFiles, resolveKind } from '../services/make-contract.mts';
import { httpFixtureFile } from '../services/make-fixture.mts';
import { testFileFor } from '../services/make-test.mts';
import { TIERS, type Tier } from '../services/tiers.mts';

export interface MakeOptions {
  /** The framework root or the project root. Generated paths are relative to it. */
  cwd: string;
  /** The folder `lw` ran in: a source path resolves from here. Default: `cwd`. */
  here?: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The clock of the `recorded` date of `make:fixture`. Default: the system clock. */
  clock?: Clock;
}

export interface MakeCommand {
  name: string;
  summary: string;
  run(args: string[], opts: MakeOptions): Promise<number>;
}

/** Runs `body` and turns a `testing.make` error into one `lw <name>: <message>` line and exit code 2. */
function guarded(name: string, body: (args: string[], opts: MakeOptions) => void): MakeCommand['run'] {
  return async (args, opts) => {
    try {
      body(args, opts);
      return 0;
    } catch (error) {
      if (!(error instanceof LaunchwrightError) || error.code !== 'testing.make') throw error;
      opts.err(`lw ${name}: ${error.message}`);
      return 2;
    }
  };
}

function usage(message: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('testing.make', message, cause === undefined ? undefined : { cause });
}

const CONTRACT_USAGE = 'usage: lw make:contract <module>.<kind>, for example lw make:contract mail.transport';

/** `args` parsed with `spec`. A UsageError becomes a `testing.make` error that ends with `usageLine`. */
function parsedArgs<V extends string = never>(args: string[], spec: CommandArgsSpec<V, never, never>, usageLine: string): CommandArgs<V, never, never> {
  try {
    return parseCommandArgs(spec, args);
  } catch (error) {
    if (error instanceof UsageError) throw usage(`${error.message}; ${usageLine}`, error);
    throw error;
  }
}

/** Splits `--tier <t>` and `--tier=<t>` off the words. */
function parseTier(args: string[]): { words: string[]; tier: Tier } {
  const parsed = parsedArgs(args, { values: ['tier'] }, `usage: lw make:test <source> [--tier ${TIERS.join('|')}]`);
  const tier = parsed.values.tier ?? 'unit';
  if (!(TIERS as readonly string[]).includes(tier)) throw usage(`--tier ${tier} is no tier; use ${TIERS.join(', ')}`);
  return { words: parsed.positionals, tier: tier as Tier };
}

/** A path from the root, with `/` separators. Throws for a path outside the root. */
function fromRoot(opts: MakeOptions, path: string): string {
  const rel = relative(opts.cwd, resolve(opts.here ?? opts.cwd, path));
  if (rel.startsWith('..') || isAbsolute(rel)) throw usage(`${path} is outside ${opts.cwd}`);
  return rel.split(sep).join('/');
}

export const makeTestCommand: MakeCommand = {
  name: 'make:test',
  summary: 'Write the test of a source file at its mirror path: lw make:test <source> [--tier unit|contract|integration|guards|e2e|live]',
  run: guarded('make:test', (args, opts) => {
    const { words, tier } = parseTier(args);
    if (words.length !== 1) throw usage(`usage: lw make:test <source file> [--tier ${TIERS.join('|')}]`);
    const file = testFileFor(opts.cwd, fromRoot(opts, words[0] as string), tier);
    writeFiles(opts.cwd, [file], opts.out, 'fill it in or remove it first');
  }),
};

export const makeContractCommand: MakeCommand = {
  name: 'make:contract',
  summary: 'Write the cases file of a driver kind, the TS and Python suites and the fake driver binding: lw make:contract <module>.<kind>',
  run: guarded('make:contract', (args, opts) => {
    const words = parsedArgs(args, {}, CONTRACT_USAGE).positionals;
    if (words.length !== 1) throw usage(CONTRACT_USAGE);
    const kind = resolveKind(opts.cwd, words[0] as string, opts.here ?? opts.cwd);
    writeFiles(opts.cwd, contractFiles(opts.cwd, kind), opts.out, 'add the case to that file');
  }),
};

export const makeFixtureCommand: MakeCommand = {
  name: 'make:fixture',
  summary: 'Write an empty recorded HTTP file: lw make:fixture http <driver> <case>',
  run: guarded('make:fixture', (args, opts) => {
    if (args.length !== 3 || args[0] !== 'http') throw usage('usage: lw make:fixture http <driver> <case>, for example lw make:fixture http stripe refund-partial');
    const file = httpFixtureFile(opts.cwd, opts.here ?? opts.cwd, args[1] as string, args[2] as string, opts.clock ?? systemClock);
    writeFiles(opts.cwd, [file], opts.out, 'pick another case name');
  }),
};

// `lw make:module` and `lw make:driver` of the CLI call the generators through these.
export { camel, type GeneratedFile, pascal, snake, writeFiles } from '../services/generated.mts';
export { type ContractKind, contractFiles, resolveKind } from '../services/make-contract.mts';
export { testFileFor } from '../services/make-test.mts';

/** The three generator commands, in the order of `lw help`. */
export const makeCommands: MakeCommand[] = [makeTestCommand, makeContractCommand, makeFixtureCommand];

export default makeTestCommand;
