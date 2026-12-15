import { describe, expect, it } from 'vitest';
import { STEP_LOG_MAX_BYTES, StepLogBuffer } from '../../../src/services/step-log.mts';

describe('StepLogBuffer', () => {
  it('keeps every line under the limit, one newline after each', () => {
    const log = new StepLogBuffer();
    for (const line of ['one', 'two', 'three']) log.add(line);
    expect(log.text()).toBe('one\ntwo\nthree\n');
  });

  it('gives the text once per batch of new lines', () => {
    const log = new StepLogBuffer();
    log.add('one');
    const first = log.takeChanged();
    const none = log.takeChanged();
    log.add('two');
    expect([first, none, log.takeChanged()]).toEqual(['one\n', undefined, 'one\ntwo\n']);
  });

  it('keeps the first and the last 512 KiB past 1 MiB, with one cut line between', () => {
    const log = new StepLogBuffer();
    const line = (i: number): string => `${String(i).padStart(4, '0')}${'x'.repeat(1019)}`;
    for (let i = 0; i < 1100; i++) log.add(line(i));
    const text = log.text();
    const lines = text.split('\n');
    expect(lines[0]).toBe(line(0));
    expect(lines[511]).toBe(line(511));
    expect(lines[512]).toBe(`... ${1100 * 1024 - STEP_LOG_MAX_BYTES} bytes cut ...`);
    expect(lines[513]).toBe(line(588));
    expect(lines.at(-2)).toBe(line(1099));
    expect(Buffer.byteLength(text)).toBe(STEP_LOG_MAX_BYTES + Buffer.byteLength(`${lines[512]}\n`));
  });

  it('cuts inside a line and starts the cut line on a line of its own', () => {
    const log = new StepLogBuffer();
    log.add('a'.repeat(STEP_LOG_MAX_BYTES));
    log.add('end');
    const text = log.text();
    expect(text.startsWith(`${'a'.repeat(STEP_LOG_MAX_BYTES / 2)}\n... `)).toBe(true);
    expect(text.endsWith('\nend\n')).toBe(true);
    // The two lines hold the limit plus 5 bytes: the newline of the long line and `end\n`.
    expect(text).toContain('... 5 bytes cut ...\n');
  });

  it('cuts the head and the tail at a character boundary of multi-byte text', () => {
    // A euro sign is 3 bytes and 512 KiB is no multiple of 3, so both cuts fall inside a character.
    const half = STEP_LOG_MAX_BYTES / 2;
    const n = 400_000;
    const head = Math.floor(half / 3);
    const tail = Math.floor((half - 1) / 3);
    const log = new StepLogBuffer();
    log.add('€'.repeat(n));
    expect(log.text()).toBe(`${'€'.repeat(head)}\n... ${3 * (n - head - tail)} bytes cut ...\n${'€'.repeat(tail)}\n`);
  });
});
