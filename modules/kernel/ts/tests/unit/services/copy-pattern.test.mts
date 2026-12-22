import { describe, expect, it } from 'vitest';
import { copyPattern } from '../../../src/index.mts';

describe('copyPattern', () => {
  it.each([
    ['*.ts', ['a.ts', '.b.ts'], ['src/a.ts', 'a.tsx']],
    ['src/?.ts', ['src/a.ts'], ['src/ab.ts', 'src//.ts']],
    ['pkg-[ab]', ['pkg-a'], ['pkg-c']],
    ['pkg-[^a]', ['pkg-b'], ['pkg-a']],
    ['pkg-[!a]', ['pkg-a', 'pkg-!'], ['pkg-b']],
    ['x{1,2}.txt', ['x{1,2}.txt'], ['x1.txt']],
    ['a\\*b', ['a*b'], ['aXb']],
    ['**/package.json', ['package.json', 'apps/api/package.json'], ['apps/package.jsonc']],
    ['a/**/d', ['a/d', 'a/b/c/d'], ['d']],
    ['a/**', ['a/b', 'a/b/c'], ['b/a']],
  ])('matches %s as Docker does', (glob, yes, no) => {
    const pattern = copyPattern(glob);
    expect(yes.filter((path) => pattern?.test(path) !== true)).toEqual([]);
    expect(no.filter((path) => pattern?.test(path) === true)).toEqual([]);
  });

  it('gives undefined for a range that Docker refuses', () => {
    expect(copyPattern('[z-a]')).toBeUndefined();
  });
});
