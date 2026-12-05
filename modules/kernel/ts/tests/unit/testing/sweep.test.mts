import { describe, expect, it } from 'vitest';
import { sweep } from '../../../src/testing/sweep.mts';

describe('sweep', () => {
  it('runs every row when all rows pass', async () => {
    const seen: number[] = [];
    await sweep([1, 2, 3], (n) => {
      seen.push(n);
    });
    expect(seen).toEqual([1, 2, 3]);
  });

  it('reports every failing row in one error', async () => {
    const seen: number[] = [];
    let message = '';
    let code = '';
    try {
      await sweep([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }], async ({ n }) => {
        seen.push(n);
        expect(n % 2).toBe(1);
      });
    } catch (err) {
      message = (err as Error).message;
      code = (err as { code: string }).code;
    }
    expect(code).toBe('testing.sweep');
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(message).toContain('2 of 4 rows failed');
    expect(message).toContain('row 1 {"n":2}');
    expect(message).toContain('row 3 {"n":4}');
  });
});
