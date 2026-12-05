// Git config on start: `lw dev` sets the keys of config `dev.git` in the local git config of the
// checkout (for example `core.hooksPath`), so every clone and worktree runs with the same settings.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { runShortCommand } from './short-command.mts';
import type { RunnerResult } from './compose.mts';

/** Runs `git <args>` in `cwd` and gives the output. Tests give a fake. */
export type GitRunner = (args: string[], cwd: string) => Promise<RunnerResult>;

/** The budget of one git call: a local config read or write. */
const GIT_TIMEOUT_MS = 60_000;

export const runGit: GitRunner = (args, cwd) =>
  runShortCommand('git', args, {
    cwd,
    capture: true,
    timeoutMs: GIT_TIMEOUT_MS,
    startError: (cause) => {
      const missing = cause.code === 'ENOENT';
      return new LaunchwrightError(missing ? 'dev.git.missing' : 'dev.git.failed', missing ? 'git is not on PATH.' : 'Cannot run git.', { cause });
    },
  });

function lastLine(text: string): string {
  return text.trim().split('\n').at(-1) ?? '';
}

/**
 * Sets each key of `settings` in the local config of the checkout at `root`, when its value
 * differs. Gives the keys that changed. Throws `dev.git.config` when git refuses a key.
 */
export async function applyGitConfig(root: string, settings: Readonly<Record<string, string>>, run: GitRunner, log: (line: string) => void): Promise<string[]> {
  const changed: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    const current = await run(['config', '--local', '--get', key], root);
    // Exit code 1 means the key is not set; any other failure is a git error.
    if (current.code !== 0 && current.code !== 1) {
      throw new LaunchwrightError('dev.git.config', `git config --get ${key} failed: ${lastLine(current.stderr)}`, { context: { key } });
    }
    if (current.code === 0 && current.stdout.replace(/\n$/, '') === value) continue;
    const set = await run(['config', '--local', key, value], root);
    if (set.code !== 0) throw new LaunchwrightError('dev.git.config', `git config ${key} failed: ${lastLine(set.stderr)}`, { context: { key } });
    changed.push(key);
    log(`git config ${key} set to ${value}`);
  }
  return changed;
}
