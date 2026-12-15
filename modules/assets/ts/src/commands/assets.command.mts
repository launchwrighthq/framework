// `lw assets`: move the named sets of folders of `assets.sets` between the checkout and their store.
import { runCommand } from '@launchwrighthq/kernel/args';
import type { AssetsCommandOptions } from './assets-context.mts';
import { runLock, runPull, runPush, runStatus, runVerify } from './assets-run.mts';

export type { AssetsCommandOptions } from './assets-context.mts';

const USAGE = [
  'usage: lw assets status [set ...]                   new, changed, same and conflicting files of each set, both ways',
  '       lw assets pull [set ...] [--apply] [--force]  download what the checkout lacks or holds older',
  '       lw assets push [set ...] [--apply] [--force]  upload what the store lacks or holds older',
  '       lw assets lock [set ...]                     hash the files of each locked set into assets.lock',
  '       lw assets verify [set ...]                   hash each file of each locked set against assets.lock',
  'No set name means every set. pull and push are a dry run until --apply. --force transfers a conflict.',
  'The store keys come from the env file of lw --env <name> (default .env.local). No command deletes.',
];

type Subcommand = (args: string[], opts: AssetsCommandOptions) => Promise<number>;

const SUBCOMMANDS: Record<string, Subcommand> = { status: runStatus, pull: runPull, push: runPush, lock: runLock, verify: runVerify };

/** The needs of a subcommand that opens a store: the values and the name of the env file of `--env`. */
const STORE_NEEDS = { needs: [{ need: 'envFileValues', as: 'envValues' }, 'envFile'] };

/** The command spec. The CLI registers it under its name. `run` returns the exit code: 0, 1 on a problem, 2 on a usage error. */
export const assetsCommand = {
  name: 'assets',
  summary: 'Move the named sets of folders of assets.sets between the checkout and their store',
  subcommands: { status: STORE_NEEDS, pull: STORE_NEEDS, push: STORE_NEEDS },
  async run(args: string[], opts: AssetsCommandOptions): Promise<number> {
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
    return runCommand(() => run(rest, opts), { err: opts.err, lines: USAGE, prefix: `lw assets ${subcommand}: ` });
  },
};

export default assetsCommand;
