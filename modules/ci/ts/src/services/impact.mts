// Test impact: which files changed since the base branch, and which gate steps they touch.
import { matchesGlob } from 'node:path';
import { type GateStep, PROCESS_LIMITS, type ProcessLimits } from '../config.mts';
import { capture } from './process.mts';

/**
 * The files that differ from the merge base of HEAD and `base`, plus untracked files that git
 * does not ignore. Paths are relative to `root`, and files outside `root` are left out. Sorted.
 */
export async function changedFiles(root: string, base: string, limits: ProcessLimits = PROCESS_LIMITS): Promise<string[]> {
  const mergeBase = await capture('git', ['merge-base', 'HEAD', base], root, undefined, limits);
  const diff = await capture('git', ['diff', '--name-only', '-z', '--no-renames', '--relative', mergeBase], root, undefined, limits);
  const untracked = await capture('git', ['ls-files', '--others', '--exclude-standard', '-z'], root, undefined, limits);
  return [...new Set([...diff.split('\0'), ...untracked.split('\0')].filter(Boolean))].sort();
}

/** True when a step must run for these changed files: it has no `when`, or a file matches one glob. */
export function touches(step: Pick<GateStep, 'when'>, files: string[]): boolean {
  if (!step.when) return true;
  return files.some((file) => step.when?.some((glob) => matchesGlob(file, glob)));
}
