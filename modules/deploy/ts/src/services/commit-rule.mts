// The commit rule of `lw deploy run`: one clean commit, which origin holds on the environment branch.
import { execFile } from 'node:child_process';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs git in the project root. Tests pass a fake. */
export interface GitRunner {
  /** `input` goes to the standard input of git, for example the entries of `git mktree`. */
  git(args: string[], input?: string): Promise<GitResult>;
}

/** A runner of the git binary in `root`. A non-zero exit is a result, never a throw. */
export function execGit(root: string): GitRunner {
  return {
    git: (args, input) =>
      new Promise((resolve, reject) => {
        const child = execFile('git', args, { cwd: root, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err && typeof err.code !== 'number') {
            reject(new LaunchwrightError('deploy.run.git', `cannot run git ${args[0] ?? ''} in ${root}: ${err.message}`, { cause: err, context: { root } }));
            return;
          }
          resolve({ code: err ? (err.code as number) : 0, stdout, stderr });
        });
        if (input !== undefined) child.stdin?.end(input);
      }),
  };
}

export interface CommitRuleInput {
  git: GitRunner;
  /** `--commit`, else HEAD. */
  commit?: string;
  /** The environment branch. Without one, origin is not checked. */
  branch?: string;
  allowUnpushed: boolean;
  /** Pathspecs that the dirty check leaves out, such as the release log folder. */
  ignore?: string[];
}

export interface CommitRuleResult {
  /** The full sha. */
  commit: string;
  /** True when `--allow-unpushed` skipped the origin check. */
  allowUnpushed: boolean;
}

async function must(git: GitRunner, args: string[], code: string, message: string): Promise<string> {
  const r = await git.git(args);
  if (r.code !== 0) throw new LaunchwrightError(code, `${message}: ${r.stderr.trim().split('\n')[0] ?? ''}`, { context: { args: args.join(' ') } });
  return r.stdout;
}

/**
 * Checks the commit rule and returns the commit. Codes: `deploy.run.commit` (not a commit),
 * `deploy.run.dirty` (names the changed tracked files), `deploy.run.fetch`, `deploy.run.unpushed`.
 */
export async function checkCommit(input: CommitRuleInput): Promise<CommitRuleResult> {
  const { git } = input;
  const ref = input.commit ?? 'HEAD';
  const sha = (await must(git, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], 'deploy.run.commit', `${ref} is not a commit of this repository`)).trim();
  const excludes = (input.ignore ?? []).map((p) => `:(exclude)${p}`);
  const dirty = (await must(git, ['diff', '--name-only', 'HEAD', '--', '.', ...excludes], 'deploy.run.git', 'cannot list the changed files'))
    .split('\n')
    .filter((l) => l !== '');
  if (dirty.length > 0) {
    throw new LaunchwrightError('deploy.run.dirty', `the working tree differs from HEAD in ${dirty.join(', ')}. Commit or restore them, then run again.`, { context: { files: dirty } });
  }
  if (input.branch === undefined || input.allowUnpushed) return { commit: sha, allowUnpushed: input.allowUnpushed };
  const remote = `refs/remotes/origin/${input.branch}`;
  await must(git, ['fetch', '--quiet', 'origin', `+refs/heads/${input.branch}:${remote}`], 'deploy.run.fetch', `cannot fetch branch ${input.branch} from origin`);
  const on = await git.git(['merge-base', '--is-ancestor', sha, remote]);
  if (on.code === 1) {
    throw new LaunchwrightError('deploy.run.unpushed', `commit ${sha.slice(0, 12)} is not on origin/${input.branch}. Push it, or pass --allow-unpushed.`, { context: { commit: sha, branch: input.branch } });
  }
  if (on.code !== 0) throw new LaunchwrightError('deploy.run.git', `cannot compare ${sha.slice(0, 12)} with origin/${input.branch}: ${on.stderr.trim().split('\n')[0] ?? ''}`, { context: { commit: sha, branch: input.branch } });
  return { commit: sha, allowUnpushed: false };
}
