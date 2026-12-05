// Git facts for `lw test`: the changed files since the base branch, the commit
// of a record, and the expect-line check.
import { capture } from './process.mts';

/**
 * The files that differ from the merge base of HEAD and `base`, plus untracked files that git
 * does not ignore. Paths are relative to `root`, with `/`. Sorted.
 */
export async function changedFiles(root: string, base: string): Promise<string[]> {
  const mergeBase = (await capture('git', ['merge-base', 'HEAD', base], root)).trim();
  const diff = await capture('git', ['diff', '--name-only', '-z', '--no-renames', '--relative', mergeBase], root);
  const untracked = await capture('git', ['ls-files', '--others', '--exclude-standard', '-z'], root);
  return [...new Set([...diff.split('\0'), ...untracked.split('\0')].map((f) => f.trim()).filter(Boolean))].sort();
}

/** The commit of HEAD and whether the work tree differs from it. */
export async function gitState(root: string): Promise<{ commit: string; dirty: boolean }> {
  const commit = (await capture('git', ['rev-parse', 'HEAD'], root)).trim();
  const status = await capture('git', ['status', '--porcelain'], root);
  return { commit, dirty: status.trim() !== '' };
}

const EXPECT_LINE = /\bexpect\s*\(|\bassert\b/;
const SOURCE_FILE = /\.(mts|cts|ts|tsx|mjs|cjs|js|jsx|py)$/;

function isTestFile(path: string): boolean {
  return path.startsWith('tests/') || path.includes('/tests/');
}

/**
 * The warnings of the expect-line check for the output of
 * `git log --format=commit %h -p -U0`: one per test file whose `expect` or `assert` line a commit
 * removes or changes when the same commit changes no source line. Added tests are no warning.
 */
export function expectWarnings(log: string): string[] {
  const warnings: string[] = [];
  let sha = '';
  let file = '';
  let expectFiles: string[] = [];
  let source = false;
  // The `---` and `+++` lines name the file only in the header of a diff, before its first hunk.
  let header = false;
  const flush = (): void => {
    if (sha !== '' && !source) for (const f of expectFiles) warnings.push(`commit ${sha} changes an expect line in ${f} and no source line`);
  };
  for (const line of log.split('\n')) {
    const commit = /^commit (\S+)$/.exec(line);
    if (commit) {
      flush();
      sha = commit[1] ?? '';
      file = '';
      expectFiles = [];
      source = false;
      header = false;
    } else if (line.startsWith('diff --git ')) {
      header = true;
      file = '';
    } else if (header && line.startsWith('@@')) {
      header = false;
    } else if (header && line.startsWith('--- a/')) {
      file = line.slice('--- a/'.length);
    } else if (header && line.startsWith('+++ b/')) {
      file = line.slice('+++ b/'.length);
    } else if (!header && (line.startsWith('+') || line.startsWith('-')) && file !== '') {
      if (isTestFile(file)) {
        // Only a removed or changed line weakens a test: a change shows as a `-` and a `+` line.
        if (line.startsWith('-') && EXPECT_LINE.test(line) && !expectFiles.includes(file)) expectFiles.push(file);
      } else if (SOURCE_FILE.test(file)) {
        source = true;
      }
    }
  }
  flush();
  return warnings;
}

/** The expect-line warnings of the commits between the merge base with `base` and HEAD. */
export async function expectLineWarnings(root: string, base: string): Promise<string[]> {
  const mergeBase = (await capture('git', ['merge-base', 'HEAD', base], root)).trim();
  const log = await capture('git', ['log', '--format=commit %h', '-p', '-U0', '--no-renames', '--no-color', '--relative', `${mergeBase}..HEAD`], root);
  return expectWarnings(log);
}
