// `lw lab`: open, list, write, check, run, shoot and close the experiments of `lab/`, and build
// the static Kit frames. Each subcommand calls one service of the module.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { runDrop, runPick, runShip, runUnblind } from './lab-close.mts';
import { type LabCommandOptions, rootFlag } from './lab-context.mts';
import { runKit } from './lab-kit.mts';
import { runCheck, runList, runNew } from './lab-list.mts';
import { runRun, runStop } from './lab-run.mts';
import { runOpen, runShot } from './lab-serve.mts';

export type { LabCommandOptions } from './lab-context.mts';

const USAGE = [
  'usage: lw lab open [slug]           serve the Lab app and print its URL; a unique part of a slug is enough',
  '       lw lab list [--type T] [--status S] [--json]',
  '       lw lab new <slug> --type ui|data|model|review [--spec PATH] [--follows SLUG]',
  '       lw lab check                 fail on a broken experiment, then print a notice per custom page or extension',
  '       lw lab run <slug> [--dry-run] [--allow-network] [--rent] [--max-usd N] [--concurrency 1,8,32] [--baseline RUN]',
  '       lw lab stop <slug>           the newest run stops at its next unit',
  '       lw lab shot <slug>           write one .webp per frame of a ui experiment',
  '       lw lab pick <slug> <variant...> [--note TEXT] [--no-shots]',
  '       lw lab ship <slug> --ref <commit or version>',
  '       lw lab drop <slug> --reason TEXT',
  '       lw lab unblind <slug>        show the results of a blind question before the last answer',
  '       lw lab kit build --kit react|solid [--base PATH] [--out DIR]   the static Kit frames in DIR/~kit/',
  'Each subcommand takes --root DIR: it reads DIR/lab/ with the config of the current project.',
];

type Subcommand = (args: string[], opts: LabCommandOptions) => Promise<number>;

const SUBCOMMANDS: Record<string, Subcommand> = {
  open: runOpen,
  list: runList,
  new: runNew,
  check: runCheck,
  run: runRun,
  stop: runStop,
  shot: runShot,
  pick: runPick,
  ship: runShip,
  drop: runDrop,
  unblind: runUnblind,
  kit: runKit,
};

function usage(opts: LabCommandOptions): number {
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const labCommand = {
  name: 'lab',
  summary: 'Open, list, write, check, run and close the experiments of lab/, and build the static Kit frames',
  subcommands: {
    check: { needs: ['abtestNames'] },
    run: {
      app: 'register' as const,
      optionalModules: ['storage'],
      needs: [{ need: 'envFileValues', as: 'envValues' }, { need: 'storageReader', as: 'readStorage' }],
    },
  },
  async run(args: string[], opts: LabCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    if (subcommand === '--help' || subcommand === 'help') {
      for (const line of USAGE) opts.out(line);
      return 0;
    }
    const run = subcommand === undefined || !Object.hasOwn(SUBCOMMANDS, subcommand) ? undefined : SUBCOMMANDS[subcommand];
    if (run === undefined) return usage(opts);
    try {
      const { args: own, root } = rootFlag(rest);
      return await run(own, root === undefined ? opts : { ...opts, root });
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(error.message);
        return usage(opts);
      }
      if (error instanceof LaunchwrightError) {
        opts.err(`lw lab ${subcommand}: ${error.message}`);
        return 1;
      }
      throw error;
    }
  },
};

export default labCommand;
