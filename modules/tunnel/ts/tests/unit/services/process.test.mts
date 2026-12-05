import { describe, expect, it } from 'vitest';
import { LineTail, TAIL_LINES } from '../../../src/services/process.mts';

describe('LineTail', () => {
  it('keeps the last 20 lines', () => {
    const tail = new LineTail([]);
    for (let i = 1; i <= 25; i++) tail.push(`line ${i}`);
    expect(TAIL_LINES).toBe(20);
    expect(tail.lines()).toHaveLength(20);
    expect(tail.lines()[0]).toBe('line 6');
    expect(tail.lines()[19]).toBe('line 25');
  });

  it('drops a blank or a whitespace line', () => {
    const tail = new LineTail([]);
    for (const line of ['', '  ', 'error 501 Not Implemented', '\t']) tail.push(line);
    expect(tail.lines()).toEqual(['error 501 Not Implemented']);
  });

  it('replaces every hidden value with [redacted]', () => {
    const tail = new LineTail(['s3cr3t-value']);
    tail.push('a s3cr3t-value b s3cr3t-value');
    expect(tail.lines()).toEqual(['a [redacted] b [redacted]']);
  });
});
