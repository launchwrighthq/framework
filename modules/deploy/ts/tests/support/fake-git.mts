import type { GitResult, GitRunner } from '../../src/index.mts';

export const HEAD_SHA = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';

/**
 * A git that answers by the command line. `rev-parse` gives HEAD_SHA, `diff` gives `dirty`, and
 * `merge-base --is-ancestor` exits 0 when `pushed` is true, else 1. `calls` holds each command line.
 */
export function fakeGit(opts: { dirty?: string[]; pushed?: boolean; fetchFails?: boolean } = {}): GitRunner & { calls: string[] } {
  const calls: string[] = [];
  const ok = (stdout = ''): GitResult => ({ code: 0, stdout, stderr: '' });
  return {
    calls,
    async git(args) {
      calls.push(args.join(' '));
      const [verb] = args;
      if (verb === 'rev-parse') return args[3] === 'nope^{commit}' ? { code: 1, stdout: '', stderr: 'fatal: Needed a single revision\n' } : ok(`${HEAD_SHA}\n`);
      if (verb === 'diff') return ok((opts.dirty ?? []).map((f) => `${f}\n`).join(''));
      if (verb === 'fetch') return opts.fetchFails ? { code: 128, stdout: '', stderr: "fatal: couldn't find remote ref main\n" } : ok();
      if (verb === 'merge-base') return { code: opts.pushed === false ? 1 : 0, stdout: '', stderr: '' };
      return { code: 2, stdout: '', stderr: `fake git: no answer for ${args.join(' ')}` };
    },
  };
}
