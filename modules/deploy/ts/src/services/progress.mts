// Milestones of a deploy step: the `lw-progress` line of child output, the step log line and the writer.

/** The most characters of a milestone that the run record keeps. The step log keeps the whole line. */
export const PROGRESS_MAX_CHARS = 200;

/** The start of a milestone line on the screen and in the step log. */
export const MILESTONE_PREFIX = '  > ';

const PROGRESS_LINE = /^lw-progress (.+)$/;

/** The milestone text of a `lw-progress <text>` output line, else undefined. */
export function progressText(line: string): string | undefined {
  return PROGRESS_LINE.exec(line.replace(/\r$/, ''))?.[1];
}

/** The milestones of a text: one per line that is not blank. */
export function milestoneLines(text: string): string[] {
  return text.split(/\r?\n/).filter((l) => l.trim() !== '');
}

/** The first `PROGRESS_MAX_CHARS` characters of a milestone. A cut never splits a character. */
export function recordedMilestone(text: string): string {
  const chars = [...text];
  return chars.length <= PROGRESS_MAX_CHARS ? text : chars.slice(0, PROGRESS_MAX_CHARS).join('');
}

/** The milestones of a stored step log, in order. */
export function logMilestones(log: string): string[] {
  return log
    .split('\n')
    .filter((l) => l.startsWith(MILESTONE_PREFIX))
    .map((l) => l.slice(MILESTONE_PREFIX.length));
}

/**
 * Prints `lw-progress <text>` on stdout, one line per line of `text`. In a deploy run, each line
 * becomes a milestone of the running step. Outside a run, the line prints as it is.
 */
export function deployProgress(text: string): void {
  for (const line of milestoneLines(text)) process.stdout.write(`lw-progress ${line}\n`);
}
