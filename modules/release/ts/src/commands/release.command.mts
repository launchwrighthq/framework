// `lw release [patch|minor|major|<X.Y.Z>] [--push] [--dry-run]`.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type CommandArgs, parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { type ReleaseConfig, releaseConfig } from '../config.mts';
import { runRelease, type ShellRunner, shellRunnerWithin } from '../services/release.mts';

export interface ReleaseCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections of the project. Section `release` gives the base branch and the verify command. */
  config?: Record<string, unknown>;
  /** The release date. Default: now. */
  now?: Date;
  /** Runs the verify and lockfile commands. Default: a shell. */
  run?: ShellRunner;
}

const USAGE = [
  'usage: lw release [patch|minor|major|<X.Y.Z>] [--push] [--dry-run]',
  '  --push     push the base branch and the tag in one atomic push',
  '  --dry-run  print the plan and the changelog section, and change nothing',
];

function usage(opts: ReleaseCommandOptions, problem: string): number {
  opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

function configOf(raw: unknown): ReleaseConfig {
  const result = releaseConfig.safeParse(raw ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const key = ['release', ...(issue?.path.map(String) ?? [])].join('.');
  throw new LaunchwrightError('release.config.invalid', `config key ${key}: ${issue?.message ?? 'invalid'}`, { cause: result.error, context: { key } });
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const releaseCommand = {
  name: 'release',
  summary: 'Release a new version: VERSION, its copies, CHANGELOG.md, lw verify, the commit and the tag vX.Y.Z',
  async run(args: string[], opts: ReleaseCommandOptions): Promise<number> {
    let parsed: CommandArgs<never, 'push' | 'dry-run', never>;
    try {
      parsed = parseCommandArgs({ switches: ['push', 'dry-run'] }, args);
    } catch (err) {
      if (err instanceof UsageError) return usage(opts, err.message);
      throw err;
    }
    const words = parsed.positionals;
    if (words.length > 1) return usage(opts, `lw release takes one bump, not ${words.join(' ')}`);
    try {
      const config = configOf(opts.config?.release);
      runRelease({
        root: opts.cwd,
        base: config.base,
        verify: config.verify,
        push: parsed.switches.has('push'),
        dryRun: parsed.switches.has('dry-run'),
        now: opts.now ?? systemClock.date(),
        out: opts.out,
        ...(words[0] === undefined ? {} : { bump: words[0] }),
        run: opts.run ?? shellRunnerWithin(config.shellTimeoutMs),
        gitTimeoutMs: config.gitTimeoutMs,
      });
      return 0;
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      opts.err(`release: ${err.code}: ${err.message}`);
      return err.code === 'release.bump' ? 2 : 1;
    }
  },
};

export default releaseCommand;
