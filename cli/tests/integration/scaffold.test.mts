import { describe, expect, it } from 'vitest';
import { runAttached } from '../../src/scaffold.mts';

describe('runAttached', () => {
  it('stops a stuck command when its timeout passes', () => {
    const errors: string[] = [];
    const code = runAttached(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], import.meta.dirname, (line) => errors.push(line), 300);
    expect(code).toBe(1);
    expect(errors).toEqual([`${process.execPath} -e setInterval(() => undefined, 1000) ran longer than 300 ms and was stopped`]);
  });
});
