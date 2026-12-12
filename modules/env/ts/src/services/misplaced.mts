// The env files that git tracks or would add outside the folders that `lw env check` covers.
// The check reads file names from git only, never the text of a file.
import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/**
 * The files under `root` that git tracks, and the untracked files that git does not ignore, as
 * paths from `root` with `/` separators. Undefined when `root` is in no git repository.
 */
export type ProjectFileLister = (root: string) => Promise<string[] | undefined>;

const ENV_FILE = /^\.env/;
// The file list of a large checkout does not fit the default buffer of 1 MiB.
const MAX_BUFFER = 256 * 1024 * 1024;
// A git that waits on a lock stops here.
const GIT_TIMEOUT_MS = 60_000;

// A `.git` folder, or the `.git` file of a worktree, in `dir` or a folder above it. The test of
// the folder entry needs no git message, which git translates.
async function inGitRepository(dir: string): Promise<boolean> {
  for (let at = resolve(dir); ; at = dirname(at)) {
    if (await exists(join(at, '.git'))) return true;
    if (dirname(at) === at) return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new LaunchwrightError('env.git.list', `cannot read ${path}`, { cause: error, context: { path } });
  }
}

/** The project file list from `git ls-files --cached --others --exclude-standard`, run in `root`. */
export const gitProjectFiles: ProjectFileLister = async (root) => (await inGitRepository(root) ? listGitFiles(root) : undefined);

const listGitFiles = (root: string): Promise<string[]> =>
  new Promise((done, fail) => {
    const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
    execFile('git', args, { cwd: root, encoding: 'utf8', maxBuffer: MAX_BUFFER, timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      if (error === null) {
        done([...new Set(stdout.split('\0').filter((path) => path !== ''))]);
      } else if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        fail(new LaunchwrightError('env.git.missing', 'lw env check needs git on PATH to find misplaced env files', { cause: error }));
      } else {
        fail(new LaunchwrightError('env.git.list', `git ls-files failed in ${root}: ${stderr.trim() || error.message}`, { cause: error, context: { root } }));
      }
    });
  });

const shownDir = (root: string, dir: string): string => relative(root, dir) || '.';

/**
 * The finding `env.file.misplaced` for each env file of `files` (paths from `root`) whose folder is
 * none of `covered`. A relative folder of `covered` is resolved against `root`. A message names
 * each folder by its path from `root`, and `.` for `root` itself.
 */
export function misplacedEnvFiles(root: string, covered: string[], files: string[]): string[] {
  const dirs = covered.map((dir) => resolve(root, dir));
  const folders = [...new Set(dirs)].map((dir) => shownDir(root, dir)).join(', ');
  return files
    .filter((path) => ENV_FILE.test(basename(path)) && !dirs.includes(resolve(root, dirname(path))))
    .sort()
    .map((path) => `${path} env.file.misplaced the file is outside the folders that lw env check covers (${folders}); move it into one of them, delete it, or name its folder in lw env check DIR`);
}
