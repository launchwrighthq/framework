// `lw example`: record the API answers of an example app, build its static demo, list the registry.
import { runCommand } from '@launchwrighthq/kernel/args';
import { type ExampleCommandOptions, runBuild, runList, runRecord } from './example-run.mts';

export type { ExampleCommandOptions, ExampleParts } from './example-run.mts';

const USAGE = [
  'usage: lw example record <name> [--check]                  visit each route of the app, write its API answers to the fixtures and a screenshot',
  '       lw example build <name> [--out <dir>] [--base <path>]  build the static demo of the app on the fixtures',
  '       lw example list [--json]                             the examples of config build.examples',
  '--check records and compares the calls and the answer shapes with the committed fixtures, values ignored, and writes nothing.',
  'The build writes dist/examples/<name>/ by default, with base from the entry, and reads no env file.',
];

type Subcommand = (args: string[], opts: ExampleCommandOptions) => Promise<number>;

const SUBCOMMANDS: Record<string, Subcommand> = { record: runRecord, build: runBuild, list: runList };

/** The command spec. The CLI registers it under its name. `run` returns the exit code: 0, 1 on a problem, 2 on a usage error. */
export const exampleCommand = {
  name: 'example',
  summary: 'Record the API answers of an example app, build its static demo and list the examples',
  app: 'none' as const,
  needs: [],
  async run(args: string[], opts: ExampleCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    if (subcommand === '--help' || subcommand === 'help') {
      for (const line of USAGE) opts.out(line);
      return 0;
    }
    const run = subcommand !== undefined && Object.hasOwn(SUBCOMMANDS, subcommand) ? SUBCOMMANDS[subcommand] : undefined;
    if (run === undefined) {
      for (const line of USAGE) opts.err(line);
      return 2;
    }
    return runCommand(() => run(rest, opts), { err: opts.err, lines: USAGE, prefix: `lw example ${subcommand}: ` });
  },
};

export default exampleCommand;
