import { afterEach, describe, expect, it, vi } from 'vitest';
import { deployProgress, PROGRESS_MAX_CHARS } from '../../../src/index.mts';
import { logMilestones, milestoneLines, progressText, recordedMilestone } from '../../../src/services/progress.mts';

describe('deployProgress', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes one lw-progress line per line of the text to stdout', () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk));
      return true;
    });
    deployProgress('Seeded 40 of 120 categories\n\nSeeded 80 of 120 categories');
    expect(written).toEqual(['lw-progress Seeded 40 of 120 categories\n', 'lw-progress Seeded 80 of 120 categories\n']);
  });
});

describe('progressText', () => {
  it('gives the text of a lw-progress line and nothing for another line', () => {
    expect([progressText('lw-progress Seeded 40\r'), progressText('lw-progress'), progressText('note: lw-progress x')]).toEqual(['Seeded 40', undefined, undefined]);
  });
});

describe('milestoneLines', () => {
  it('splits a text into its lines that are not blank', () => {
    expect(milestoneLines('one\r\n  \ntwo\n')).toEqual(['one', 'two']);
  });
});

describe('recordedMilestone', () => {
  it('keeps the first characters of a long milestone without a split character', () => {
    // Each emoji is one character of two UTF-16 units.
    const text = '\u{1F680}'.repeat(PROGRESS_MAX_CHARS + 1);
    expect([...recordedMilestone(text)]).toHaveLength(PROGRESS_MAX_CHARS);
  });
});

describe('logMilestones', () => {
  it('reads the milestone lines of a stored step log in order', () => {
    expect(logMilestones('migrate      started           migrate\n  > applying 0012\nraw output\n  > applied 0012\n')).toEqual(['applying 0012', 'applied 0012']);
  });
});
