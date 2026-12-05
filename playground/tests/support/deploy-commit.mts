// The deploy commit of the playground tests. The playground is a folder of the framework repository,
// so these tests take the tree of that folder at HEAD as the commit: each of its paths is a project path.
import { execGit, type GitResult, type GitRunner } from '@launchwrighthq/deploy';
import { REPO } from './playground.mts';

export interface DeployCommit {
  /** The object id of the tree `playground/` at HEAD. */
  tree: string;
  /**
   * The git of the run. It gives the tree for the commit and reports a clean working tree,
   * because the gate runs on a checkout with edits. The deploy module tests the commit rule.
   */
  git: GitRunner;
}

export async function deployCommit(): Promise<DeployCommit> {
  const repo = execGit(REPO);
  const r = await repo.git(['rev-parse', 'HEAD:playground']);
  if (r.code !== 0) throw new Error(`git rev-parse HEAD:playground exited ${r.code}: ${r.stderr.trim()}`);
  const tree = r.stdout.trim();
  const answer = (stdout: string): Promise<GitResult> => Promise.resolve({ code: 0, stdout, stderr: '' });
  return {
    tree,
    git: {
      git: (args, input) => {
        if (args[0] === 'rev-parse') return answer(`${tree}\n`);
        if (args[0] === 'diff') return answer('');
        return repo.git(args, input);
      },
    },
  };
}
